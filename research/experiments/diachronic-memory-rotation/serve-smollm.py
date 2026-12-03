"""Serve the registered SmolLM2 checkpoint for bounded, metered decisions."""

import argparse
import hashlib
import json
import re
from concurrent.futures import Future
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from queue import Empty, Full, Queue
from threading import Thread
from time import monotonic

import torch
import torch.nn.functional as F
import transformers

MODEL = "HuggingFaceTB/SmolLM2-1.7B-Instruct"
REVISION = "31b70e2e869a7173562077fd711b654946d38674"
WEIGHTS = "f55217be716b6a997b97b9d8d7eb6fad02e00858f5010ec24f64603c3a98a0e8"
LETTERS = ("A", "B", "C")
ACTION_WORDS = ("release", "hold", "defer")
GIB = 2**30
SAMPLING_LIMITS = {"top_p": 1, "top_k": -1, "min_p": 0,
                   "repetition_penalty": 1, "frequency_penalty": 0, "presence_penalty": 0}


def verify_checkpoint(snapshot, manifest):
    if manifest is None:
        model, revision, files = MODEL, REVISION, {"model.safetensors": WEIGHTS}
    else:
        registration = json.loads(manifest.read_text())
        model, revision, files = registration["model"], registration["revision"], registration["files"]
        accepted = {"config.json", "generation_config.json", "model.safetensors", "tokenizer.json", "tokenizer_config.json"}
        if (not re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", model)
                or not re.fullmatch(r"[a-f0-9]{40}", revision) or set(files) != accepted):
            raise ValueError("The checkpoint registration must pin its model, revision, and tokenizer files.")
    for name, expected in files.items():
        with (snapshot / name).open("rb") as source:
            if hashlib.file_digest(source, "sha256").hexdigest() != expected:
                raise ValueError(f"The checkpoint file {name} does not match its registration.")
    return model, revision


def choice_tokens(tokenizer, choice_sets, *, paired_formats):
    tokens = {choices: [tokenizer.encode(choice, add_special_tokens=False) for choice in choices]
              for choices in choice_sets}
    for choices, sequences in tokens.items():
        if any(not ids for ids in sequences) or len({ids[0] for ids in sequences}) != len(choices):
            raise ValueError("Choices in a set must have distinct first tokens.")
        if not paired_formats and any(len(ids) != 1 for ids in sequences):
            raise ValueError("Literal score and standard adapters require single-token choices.")
        if paired_formats and any(tokenizer.decode(ids, clean_up_tokenization_spaces=False) != choice
                                  for ids, choice in zip(sequences, choices, strict=True)):
            raise ValueError("The paired-format choices must decode exactly.")
    return tokens


def serve(snapshot, port, device, letters=LETTERS, logprobs=False, random_seed=None, checkpoint=None,
          allow_sampling=False, paired_formats=False):
    model_name, revision = verify_checkpoint(snapshot, checkpoint)
    torch.set_num_threads(4)
    torch.set_num_interop_threads(1)
    if device == "cuda":
        free, total = torch.cuda.mem_get_info()
        if free < 8 * GIB:
            raise RuntimeError("Leave at least 8 GiB available on CUDA before starting the second model.")
        torch.cuda.set_per_process_memory_fraction(5 * GIB / total)
    options = {"local_files_only": True, "trust_remote_code": False}
    tokenizer = transformers.AutoTokenizer.from_pretrained(snapshot, **options)
    if random_seed is None:
        model = transformers.AutoModelForCausalLM.from_pretrained(
            snapshot, **options, use_safetensors=True, dtype=torch.bfloat16, attn_implementation="sdpa"
        )
    else:
        torch.manual_seed(random_seed)
        configuration = transformers.AutoConfig.from_pretrained(snapshot, **options)
        model = transformers.AutoModelForCausalLM.from_config(configuration, dtype=torch.bfloat16, attn_implementation="sdpa")
        model_name = f"smollm2-1.7b-random-{random_seed}"
    model = model.to(device).eval().requires_grad_(False)
    formats = (letters, ACTION_WORDS) if paired_formats else (letters,)
    tokens = choice_tokens(tokenizer, formats, paired_formats=paired_formats)
    choice_ids = list(dict.fromkeys(ids[0] for choices in formats for ids in tokens[choices]))
    columns = {choices: [choice_ids.index(ids[0]) for ids in tokens[choices]] for choices in formats}
    token_caps = {choices: max(map(len, tokens[choices])) for choices in formats}
    output = model.get_output_embeddings()
    weights = output.weight[choice_ids]
    bias = None if output.bias is None else output.bias[choice_ids]
    id_prefix = "smollm2-rotation" if checkpoint is None else model_name.split("/")[-1].lower()
    pending = Queue(maxsize=64)
    state = {"completed": 0, "failed": 0}

    @torch.inference_mode()
    def infer(encoded, requested_choices):
        lengths = torch.tensor([len(ids) for ids in encoded], device=device)
        batch = torch.full((len(encoded), max(map(len, encoded))), tokenizer.pad_token_id, dtype=torch.long)
        for index, ids in enumerate(encoded):
            batch[index, :len(ids)] = torch.tensor(ids)
        batch = batch.to(device)
        mask = (torch.arange(batch.shape[1], device=device) < lengths[:, None]).long()
        hidden = model.model(input_ids=batch, attention_mask=mask, use_cache=False).last_hidden_state
        final = hidden[torch.arange(len(lengths), device=device), lengths - 1]
        logits = F.linear(final, weights, bias)
        if paired_formats:
            # Distinct first tokens select a single word. Any suffix in that word is forced.
            selection = torch.tensor([columns[choices] for choices in requested_choices], device=device)
            return logits.gather(1, selection).argmax(dim=1).tolist()
        return logits.float().log_softmax(dim=1).tolist() if logprobs else logits.argmax(dim=1).tolist()

    def worker():
        while True:
            group = [pending.get()]
            deadline = monotonic() + 0.008
            while len(group) < 12 and monotonic() < deadline:
                try:
                    group.append(pending.get(timeout=max(0, deadline - monotonic())))
                except Empty:
                    break
            try:
                answers = infer([ids for ids, *_ in group], [row[-1] for row in group])
                for (ids, future, sampling_seed, temperature, requested_choices), result in zip(group, answers, strict=True):
                    state["completed"] += 1
                    if sampling_seed is None:
                        answer = max(range(len(letters)), key=result.__getitem__) if logprobs else result
                    else:
                        generator = torch.Generator().manual_seed(sampling_seed)
                        probabilities = torch.tensor(result, dtype=torch.float32).div(temperature).softmax(dim=0)
                        answer = torch.multinomial(probabilities, 1, generator=generator).item()
                    choice = {"message": {"content": requested_choices[answer]}, "finish_reason": "stop"}
                    if logprobs and sampling_seed is None:
                        alternatives = [{"token": letter, "logprob": score} for letter, score in zip(letters, result, strict=True)]
                        choice["logprobs"] = {"content": [{**alternatives[answer], "top_logprobs": alternatives}]}
                    future.set_result({
                        "id": f"{id_prefix}-{state['completed']}",
                        "choices": [choice],
                        "usage": {"prompt_tokens": len(ids), "completion_tokens": len(tokens[requested_choices][answer])},
                    })
            except Exception as error:
                state["failed"] += len(group)
                for _, future, *_ in group:
                    if not future.done():
                        future.set_exception(error)
                print(f"{model_name} inference failed: {type(error).__name__}", flush=True)

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_args):
            pass

        def send_json(self, value):
            payload = json.dumps(value).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)

        def do_GET(self):
            if self.path == "/v1/models":
                self.send_json({"data": [{"id": model_name, "revision": revision}]})
            elif self.path == "/health":
                self.send_json(state.copy())
            elif self.path == "/capabilities":
                self.send_json({"model": model_name, "revision": revision, "device": device,
                                "formats": [{"choices": choices, "tokens": tokens[choices]} for choices in formats]})
            else:
                self.send_error(404)

        def do_POST(self):
            if self.path != "/v1/chat/completions":
                self.send_error(404)
                return
            try:
                size = int(self.headers.get("Content-Length", "0"))
                if not 0 < size <= 8192:
                    raise ValueError
                self.connection.settimeout(10)
                body = json.loads(self.rfile.read(size))
                messages = body["messages"]
                sampling_seed = body.get("seed")
                temperature = body.get("temperature")
                output = body["structured_outputs"]
                requested_choices = next((choices for choices in formats if output == {"choice": list(choices)}), None)
                wants_scores = body.get("logprobs") is True and body.get("top_logprobs") == len(letters)
                if sampling_seed is None:
                    valid_decoding = temperature == 0 and logprobs == wants_scores
                else:
                    valid_decoding = (allow_sampling and type(sampling_seed) is int and 0 <= sampling_seed < 2**48
                                      and type(temperature) in (int, float) and 0 < temperature <= 1
                                      and all(body.get(name) == value for name, value in SAMPLING_LIMITS.items())
                                      and not body.get("logprobs") and "top_logprobs" not in body)
                if (body["model"] != model_name or requested_choices is None
                        or (paired_formats and (body.get("logprobs") or "top_logprobs" in body))
                        or not valid_decoding or type(body["max_tokens"]) is not int
                        or not token_caps[requested_choices] <= body["max_tokens"] <= 32
                        or [message["role"] for message in messages] != ["system", "user"]
                        or any(not isinstance(message["content"], str) for message in messages)):
                    raise ValueError
                prompt = tokenizer.apply_chat_template(messages, tokenize=False, add_generation_prompt=True)
                ids = tokenizer.encode(prompt, add_special_tokens=False)
                if not 1 <= len(ids) <= 1024:
                    raise ValueError
            except (KeyError, OSError, TypeError, ValueError):
                self.send_error(400, "Invalid bounded-decision request")
                return
            future = Future()
            try:
                pending.put_nowait((ids, future, sampling_seed, temperature, requested_choices))
            except Full:
                self.send_error(503, "Inference queue is full")
                return
            try:
                self.send_json(future.result(timeout=90))
            except (BrokenPipeError, ConnectionResetError):
                return
            except Exception:
                self.send_error(503, "Inference did not complete")

    Thread(target=worker, daemon=True).start()
    class PairedFormatServer(ThreadingHTTPServer):
        request_queue_size = 64

    server_type = PairedFormatServer if paired_formats else ThreadingHTTPServer
    with server_type(("127.0.0.1", port), Handler) as server:
        print(json.dumps({"model": model_name, "revision": revision, "port": port, "device": device,
                          "torch": str(torch.__version__), "transformers": transformers.__version__}), flush=True)
        server.serve_forever()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("snapshot", type=Path)
    parser.add_argument("--port", type=int, default=18007)
    parser.add_argument("--device", choices=("cuda", "cpu"), default="cpu")
    parser.add_argument("--choice-count", type=int, choices=(2, 3), default=len(LETTERS))
    parser.add_argument("--literal-logprobs", action="store_true")
    parser.add_argument("--random-init-seed", type=int)
    parser.add_argument("--checkpoint", type=Path)
    parser.add_argument("--allow-sampling", action="store_true")
    parser.add_argument("--paired-formats", action="store_true")
    arguments = parser.parse_args()
    if arguments.random_init_seed is not None and not arguments.literal_logprobs:
        parser.error("Random initialization is a control for literal logprob measurement.")
    if arguments.random_init_seed is not None and arguments.checkpoint is not None:
        parser.error("The random-initialization control uses the registered SmolLM2 architecture.")
    if arguments.allow_sampling and not arguments.literal_logprobs:
        parser.error("Seeded sampling requires the two literal choices.")
    if arguments.paired_formats and (arguments.literal_logprobs or arguments.choice_count != len(LETTERS) or arguments.checkpoint is None):
        parser.error("Paired formats require the pinned tokenizer and the three greedy letter choices.")
    choices = ("True", "False") if arguments.literal_logprobs else LETTERS[:arguments.choice_count]
    serve(arguments.snapshot, arguments.port, arguments.device, choices, arguments.literal_logprobs,
          arguments.random_init_seed, arguments.checkpoint, arguments.allow_sampling, arguments.paired_formats)
