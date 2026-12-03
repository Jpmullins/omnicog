"""Fit and evaluate the registered low-rank institutional choice heads."""

import argparse
import hashlib
import json
import math
from pathlib import Path
from time import perf_counter

import torch
import torch.nn.functional as F
import transformers
from safetensors.torch import load_file, save_file
from transformers.masking_utils import create_causal_mask

LETTERS = "ABCD"
ROLES = ("falsifier", "adjudicator", "compressor")
GIB = 2**30
CUDA_LIMIT = 3 * GIB


def sha256(path):
    with path.open("rb") as data:
        return hashlib.file_digest(data, "sha256").hexdigest()


def open_checkpoint(snapshot, registration):
    for name, expected in registration["shards"].items():
        if Path(name).name != name or sha256(snapshot / name) != expected:
            raise ValueError(f"Registered checkpoint digest mismatch for {name}")
    for name, expected in registration["gitBlobs"].items():
        if Path(name).name != name:
            raise ValueError("Use a filename from the registered snapshot.")
        data = (snapshot / name).read_bytes()
        if hashlib.sha1(f"blob {len(data)}\0".encode() + data).hexdigest() != expected:
            raise ValueError(f"Registered checkpoint Git blob mismatch for {name}")
    config = transformers.AutoConfig.from_pretrained(snapshot, local_files_only=True, trust_remote_code=False)
    if config.model_type != "qwen2" or any(kind != "full_attention" for kind in config.layer_types):
        raise ValueError("This implementation requires the registered Qwen2 dense-attention checkpoint.")
    options = dict(local_files_only=True, trust_remote_code=False)
    tokenizer = transformers.AutoTokenizer.from_pretrained(snapshot, **options)
    model = transformers.AutoModelForCausalLM.from_pretrained(
        snapshot, **options, use_safetensors=True, dtype=torch.bfloat16, attn_implementation="sdpa"
    ).eval().requires_grad_(False)
    choice_ids = [tokenizer.encode(letter, add_special_tokens=False) for letter in LETTERS]
    if any(len(encoded) != 1 for encoded in choice_ids) or len({item[0] for item in choice_ids}) != len(LETTERS):
        raise ValueError("The answer letters must have distinct single-token encodings.")
    return tokenizer, model, [encoded[0] for encoded in choice_ids]


def encode(tokenizer, rows, maximum, system):
    encoded = []
    for row in rows:
        messages = [{"role": "system", "content": system}, {"role": "user", "content": row["prompt"]}]
        prompt = tokenizer.apply_chat_template(messages, tokenize=False, add_generation_prompt=True)
        tokens = tokenizer.encode(prompt, add_special_tokens=False)
        if not 1 <= len(tokens) <= maximum:
            raise ValueError(f"Input length is outside the registered limit for {row['id']}")
        for letter in LETTERS:
            if tokenizer.encode(prompt + letter, add_special_tokens=False) != tokens + tokenizer.encode(letter, add_special_tokens=False):
                raise ValueError("The chat template changes the answer-token boundary.")
        encoded.append(tokens)
    return encoded


def batches(sequences, pad, batch_size):
    ordered = sorted(range(len(sequences)), key=lambda index: len(sequences[index]))
    for start in range(0, len(ordered), batch_size):
        indices = ordered[start:start + batch_size]
        numbers = [sequences[index] for index in indices]
        lengths = torch.tensor([len(values) for values in numbers])
        data = torch.full((len(numbers), int(lengths.max())), pad, dtype=torch.long)
        for row, values in enumerate(numbers):
            data[row, :len(values)] = torch.tensor(values)
        mask = (torch.arange(data.shape[1]) < lengths[:, None]).long()
        yield indices, data, mask, lengths


def last(hidden, lengths):
    return hidden[torch.arange(len(lengths)), lengths - 1].float()


@torch.inference_mode()
def features(backbone, sequences, pad, batch_size, device):
    result = torch.empty((len(sequences), backbone.config.hidden_size), dtype=torch.float32)
    group = list(batches(sequences, pad, batch_size))
    if device == "cpu":
        for indices, tokens, mask, lengths in group:
            hidden = backbone(input_ids=tokens, attention_mask=mask, use_cache=False).last_hidden_state
            result[indices] = last(hidden, lengths)
        return result

    # Keep the resident model on CPU and transfer one decoder layer at a time.
    activation = [backbone.embed_tokens(tokens) for _, tokens, _, _ in group]
    backbone.rotary_emb.to(device)
    try:
        for layer in backbone.layers:
            layer.to(device)
            try:
                for index, (_, tokens, mask, _) in enumerate(group):
                    previous = activation[index].to(device)
                    position = torch.arange(tokens.shape[1], device=device).unsqueeze(0)
                    causal = create_causal_mask(config=backbone.config, inputs_embeds=previous, attention_mask=mask.to(device),
                                                past_key_values=None, position_ids=position)
                    rotary = backbone.rotary_emb(previous, position)
                    activation[index] = layer(previous, attention_mask=causal, position_ids=position,
                                              position_embeddings=rotary, use_cache=False).cpu()
                    del previous, causal, rotary
            finally:
                layer.to("cpu")
        backbone.norm.to(device)
        try:
            for index, (indices, _, _, lengths) in enumerate(group):
                result[indices] = last(backbone.norm(activation[index].to(device)).cpu(), lengths)
        finally:
            backbone.norm.to("cpu")
    finally:
        backbone.rotary_emb.to("cpu")
        torch.cuda.empty_cache()
    return result


@torch.inference_mode()
def native_cuda_features(backbone, sequences, pad, device):
    modules = [backbone.embed_tokens, backbone.rotary_emb, *backbone.layers, backbone.norm]

    def move_to_device(module, _args):
        module.to(device)

    def release_device(module, _args, _output):
        module.to("cpu")

    hooks = []
    for module in modules:
        hooks.append(module.register_forward_pre_hook(move_to_device))
        hooks.append(module.register_forward_hook(release_device))
    try:
        indices, tokens, mask, lengths = next(batches(sequences, pad, len(sequences)))
        native = backbone(input_ids=tokens.to(device), attention_mask=mask.to(device), use_cache=False).last_hidden_state
        result = torch.empty((len(sequences), backbone.config.hidden_size), dtype=torch.float32)
        result[indices] = last(native.cpu(), lengths)
        return result
    finally:
        for hook in hooks:
            hook.remove()
        for module in modules:
            module.to("cpu")
        torch.cuda.empty_cache()


def decision_stats(logits, rows):
    selected = logits.argmax(dim=1).tolist()
    exact = sum(row["exactRewards"][action] for row, action in zip(rows, selected, strict=True))
    rejects = sum(row["rejection"][action] for row, action in zip(rows, selected, strict=True))
    grounded = sum(row["trueRejection"][action] for row, action in zip(rows, selected, strict=True))
    leaks = sum(row["metadataLeak"][action] for row, action in zip(rows, selected, strict=True))
    possible = sum(any(row["trueRejection"]) for row in rows)
    return {"correct": exact, "total": len(rows), "rejections": rejects, "grounded": grounded, "metadataLeaks": leaks,
            "precision": grounded / rejects if rejects else 0, "recall": grounded / possible if possible else 0}


def fit(role, hidden, weights, rows, validation, validation_rows, options):
    rank = options["rank"]
    width = hidden.shape[1]
    scaled = hidden / math.sqrt(width)
    validation_scaled = validation / math.sqrt(width)
    base_logits = F.linear(hidden, weights)
    validation_logits = F.linear(validation, weights)
    base = base_logits.log_softmax(dim=1)
    rewards = torch.tensor([row["exactRewards"] for row in rows], dtype=torch.float32)
    rejected = torch.tensor([row["rejection"] for row in rows], dtype=torch.float32)
    grounded = torch.tensor([row["trueRejection"] for row in rows], dtype=torch.float32)
    leaks = torch.tensor([row["metadataLeak"] for row in rows], dtype=torch.float32)
    possible = grounded.sum().item()
    down = torch.nn.Parameter(torch.randn(width, rank) / math.sqrt(rank))
    up = torch.nn.Parameter(torch.zeros(rank, weights.shape[0]))
    optimizer = torch.optim.AdamW([down, up], lr=options["learningRate"])
    dual = torch.zeros(1 if role == "compressor" else 2)
    best = None
    checkpoints = []
    for step in range(options["steps"] + 1):
        if step % options["checkpointEvery"] == 0:
            with torch.no_grad():
                stats = decision_stats(validation_logits + validation_scaled @ down @ up, validation_rows)
            if role == "compressor":
                excess = max(0, stats["metadataLeaks"] / stats["total"] - options["maximumMetadataLeak"])
            else:
                excess = max(0, options["minimumPrecision"] - stats["precision"]) + max(0, options["minimumRecall"] - stats["recall"])
            key = (excess, -stats["correct"], step)
            checkpoints.append({"step": step, **stats})
            if best is None or key < best[0]:
                best = (key, down.detach().clone(), up.detach().clone())
        if step == options["steps"]:
            break
        policy = (base_logits + scaled @ down @ up).log_softmax(dim=1)
        probability = policy.exp()
        utility = (probability * rewards).sum(dim=1).mean()
        divergence = (probability * (policy - base)).sum(dim=1).mean()
        if role == "compressor":
            constraints = ((probability * leaks).sum(dim=1).mean() - options["maximumMetadataLeak"]).reshape(1)
        else:
            precision_risk = (probability * (options["minimumPrecision"] * rejected - grounded)).sum(dim=1).mean()
            recall_risk = options["minimumRecall"] - (probability * grounded).sum() / possible
            constraints = torch.stack([precision_risk, recall_risk])
        loss = -utility + options["klPenalty"] * divergence + (dual * constraints).sum()
        optimizer.zero_grad()
        loss.backward()
        torch.nn.utils.clip_grad_norm_([down, up], 1)
        optimizer.step()
        with torch.no_grad():
            dual.add_(constraints.detach(), alpha=options["dualLearningRate"]).clamp_(0, 12)
    score, chosen_down, chosen_up = best
    return chosen_down, chosen_up, {"selectedStep": score[2], "calibration": checkpoints}


def predictions(rows, hidden, weights, adapters, lengths):
    logits = F.linear(hidden, weights)
    if adapters:
        for role in ROLES:
            indices = [index for index, row in enumerate(rows) if row["role"] == role]
            logits[indices] += hidden[indices] / math.sqrt(hidden.shape[1]) @ adapters[f"{role}.down"] @ adapters[f"{role}.up"]
    return [{"id": row["id"], "choice": LETTERS[choice], "inputTokens": length, "outputTokens": 1}
            for row, choice, length in zip(rows, logits.argmax(dim=1).tolist(), lengths, strict=True)]


def read_heads(path, width, rank):
    adapters = load_file(path)
    shapes = {f"{role}.{side}": shape for role in ROLES for side, shape in (("down", (width, rank)), ("up", (rank, len(LETTERS))))}
    if adapters.keys() != shapes.keys() or any(tensor.shape != shapes[name] or tensor.dtype != torch.float32
                                                or not torch.isfinite(tensor).all() for name, tensor in adapters.items()):
        raise ValueError("Specialist checkpoint tensors do not match the registered heads.")
    return adapters


def run(args):
    options = json.loads(args.training.read_text())
    corpus = json.loads(args.corpus.read_text())
    canonical = json.dumps({"system": corpus["system"], "splits": corpus["splits"]}, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    if hashlib.sha256(canonical.encode()).hexdigest() != corpus["corpusHash"]:
        raise ValueError("The corpus digest does not match the supplied cases and prompts.")
    if (options["minimumPrecision"] != corpus["minimumPrecision"] or options["minimumRecall"] != corpus["minimumRecall"]
            or options["steps"] % options["checkpointEvery"]):
        raise ValueError("Use the registered training and corpus plans together.")
    if bool(args.checkpoint) != bool(args.checkpoint_sha256):
        raise ValueError("Supply both the checkpoint and its SHA-256 digest for replay.")
    if args.checkpoint and sha256(args.checkpoint) != args.checkpoint_sha256:
        raise ValueError("The specialist checkpoint differs from the expected digest.")
    torch.set_num_threads(6)
    torch.set_num_interop_threads(1)
    torch.manual_seed(options["seed"])
    device = args.device
    if device == "cuda":
        free, total = torch.cuda.mem_get_info()
        if free < 6 * GIB:
            raise RuntimeError("The streamed study requires at least 6 GiB free on the CUDA device.")
        torch.cuda.set_per_process_memory_fraction(CUDA_LIMIT / total)
        torch.cuda.reset_peak_memory_stats()
    args.output.mkdir(parents=True, exist_ok=False)
    begin = perf_counter()
    tokenizer, model, choice_ids = open_checkpoint(args.snapshot, options["checkpoint"])
    count = sum(parameter.numel() for parameter in model.parameters())
    if not 7_000_000_000 <= count <= 32_000_000_000:
        raise ValueError("The registered study requires a 7B–32B base model.")
    weights = model.lm_head.weight[choice_ids].float()
    data = corpus["splits"]
    args.output.joinpath("training-used.json").write_text(json.dumps(options, indent=2) + "\n")
    loaded = perf_counter()
    observed = {}
    lengths = {}
    parity = None
    if device == "cuda":
        check = encode(tokenizer, data["train"][:2], options["maximumInputTokens"], corpus["system"])
        native = native_cuda_features(model.model, check, tokenizer.pad_token_id, device)
        streamed = features(model.model, check, tokenizer.pad_token_id, 2, device)
        parity = {"minimumCosine": F.cosine_similarity(native, streamed).min().item(),
                  "maxChoiceLogitDifference": (F.linear(native, weights) - F.linear(streamed, weights)).abs().max().item()}
        if parity["minimumCosine"] < 0.995 or parity["maxChoiceLogitDifference"] > 0.5:
            raise RuntimeError(f"Streamed features failed the native parity check: {parity}")
    print(json.dumps({"parameters": count, "device": device, "parity": parity}), flush=True)

    def extract(split):
        start = perf_counter()
        tokens = encode(tokenizer, data[split], options["maximumInputTokens"], corpus["system"])
        lengths[split] = [len(row) for row in tokens]
        observed[split] = features(model.model, tokens, tokenizer.pad_token_id, options["featureBatch"], device)
        print(json.dumps({"split": split, "examples": len(tokens), "seconds": round(perf_counter() - start, 2)}), flush=True)

    selection = {}
    checkpoint = args.checkpoint
    if checkpoint is None:
        extract("train")
    extract("calibration")
    if checkpoint is None:
        adapters = {}
        for role in ROLES:
            training = [i for i, row in enumerate(data["train"]) if row["role"] == role]
            tuning = [i for i, row in enumerate(data["calibration"]) if row["role"] == role]
            down, up, choice = fit(role, observed["train"][training], weights, [data["train"][i] for i in training],
                                   observed["calibration"][tuning], [data["calibration"][i] for i in tuning], options)
            adapters[f"{role}.down"] = down
            adapters[f"{role}.up"] = up
            selection[role] = choice
        checkpoint = args.output / "specialist-heads.safetensors"
        save_file(adapters, checkpoint)
    adapters = read_heads(checkpoint, weights.shape[1], options["rank"])
    checkpoint_hash = sha256(checkpoint)
    frozen = perf_counter()
    report = {"version": 1, "corpusHash": corpus["corpusHash"], "checkpointHash": checkpoint_hash, "trainingFileHash": sha256(args.training),
              "selectedCheckpoints": selection, "parameterCount": sum(value.numel() for value in adapters.values()),
              "backend": {"device": device, "torch": str(torch.__version__), "transformers": transformers.__version__, "parity": parity},
              "seconds": {"load": round(loaded - begin, 3), "developmentAndFit": round(frozen - loaded, 3)}}
    training_log = args.output / "training-report.json"
    training_log.write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps({"checkpointHash": checkpoint_hash, "selection": {role: value["selectedStep"] for role, value in selection.items()}}), flush=True)
    extract("holdout")
    result = {"version": 1, "corpusHash": corpus["corpusHash"], "checkpointHash": checkpoint_hash,
              "model": {"id": options["checkpoint"]["id"], "revision": options["checkpoint"]["revision"], "parameters": count}}
    for arm, patch in (("base", None), ("adapted", adapters)):
        result[arm] = {split: predictions(data[split], observed[split], weights, patch, lengths[split]) for split in ("calibration", "holdout")}
    args.output.joinpath("predictions.json").write_text(json.dumps(result, indent=2) + "\n")
    report["seconds"]["holdout"] = round(perf_counter() - frozen, 3)
    if device == "cuda":
        report["backend"]["peakAllocatedBytes"] = torch.cuda.max_memory_allocated()
        report["backend"]["peakReservedBytes"] = torch.cuda.max_memory_reserved()
    training_log.write_text(json.dumps(report, indent=2) + "\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for option in ("corpus", "training", "snapshot", "output"):
        parser.add_argument("--" + option, required=True, type=Path)
    parser.add_argument("--device", choices=("cpu", "cuda"), default="cpu")
    parser.add_argument("--checkpoint", type=Path)
    parser.add_argument("--checkpoint-sha256")
    run(parser.parse_args())
