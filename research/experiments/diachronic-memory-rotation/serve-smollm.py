"""Serve the registered SmolLM2 checkpoint for bounded, metered decisions."""

import argparse
import hashlib
import json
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
GIB = 2**30


def serve(snapshot, port, device, letters=LETTERS):
    with (snapshot / "model.safetensors").open("rb") as source:
        if hashlib.file_digest(source, "sha256").hexdigest() != WEIGHTS:
            raise ValueError("Use the registered SmolLM2 weights.")
    torch.set_num_threads(4)
    torch.set_num_interop_threads(1)
    if device == "cuda":
        free, total = torch.cuda.mem_get_info()
        if free < 8 * GIB:
            raise RuntimeError("Leave at least 8 GiB available on CUDA before starting the second model.")
        torch.cuda.set_per_process_memory_fraction(5 * GIB / total)
    options = {"local_files_only": True, "trust_remote_code": False}
    tokenizer = transformers.AutoTokenizer.from_pretrained(snapshot, **options)
    model = transformers.AutoModelForCausalLM.from_pretrained(
        snapshot, **options, use_safetensors=True, dtype=torch.bfloat16, attn_implementation="sdpa"
    ).to(device).eval().requires_grad_(False)
    choices = [tokenizer.encode(letter, add_special_tokens=False) for letter in letters]
    if any(len(ids) != 1 for ids in choices) or len({ids[0] for ids in choices}) != len(letters):
        raise ValueError("The registered letters must be distinct single tokens.")
    weights = model.get_output_embeddings().weight[[ids[0] for ids in choices]]
    pending = Queue(maxsize=64)
    state = {"completed": 0, "failed": 0}

    @torch.inference_mode()
    def infer(encoded):
        lengths = torch.tensor([len(ids) for ids in encoded], device=device)
        batch = torch.full((len(encoded), max(map(len, encoded))), tokenizer.pad_token_id, dtype=torch.long)
        for index, ids in enumerate(encoded):
            batch[index, :len(ids)] = torch.tensor(ids)
        batch = batch.to(device)
        mask = (torch.arange(batch.shape[1], device=device) < lengths[:, None]).long()
        hidden = model.model(input_ids=batch, attention_mask=mask, use_cache=False).last_hidden_state
        final = hidden[torch.arange(len(lengths), device=device), lengths - 1]
        return F.linear(final, weights).argmax(dim=1).tolist()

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
                answers = infer([ids for ids, _ in group])
                for (ids, future), answer in zip(group, answers, strict=True):
                    state["completed"] += 1
                    future.set_result({
                        "id": f"smollm2-rotation-{state['completed']}",
                        "choices": [{"message": {"content": letters[answer]}, "finish_reason": "stop"}],
                        "usage": {"prompt_tokens": len(ids), "completion_tokens": 1},
                    })
            except Exception as error:
                state["failed"] += len(group)
                for _, future in group:
                    if not future.done():
                        future.set_exception(error)
                print(f"SmolLM2 inference failed: {type(error).__name__}", flush=True)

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
                self.send_json({"data": [{"id": MODEL, "revision": REVISION}]})
            elif self.path == "/health":
                self.send_json(state.copy())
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
                if (body["model"] != MODEL or body["structured_outputs"] != {"choice": list(letters)}
                        or body.get("temperature") != 0 or type(body["max_tokens"]) is not int
                        or not 1 <= body["max_tokens"] <= 32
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
                pending.put_nowait((ids, future))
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
    with ThreadingHTTPServer(("127.0.0.1", port), Handler) as server:
        print(json.dumps({"model": MODEL, "revision": REVISION, "port": port, "device": device,
                          "torch": str(torch.__version__), "transformers": transformers.__version__}), flush=True)
        server.serve_forever()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("snapshot", type=Path)
    parser.add_argument("--port", type=int, default=18007)
    parser.add_argument("--device", choices=("cuda", "cpu"), default="cpu")
    parser.add_argument("--choice-count", type=int, choices=(2, 3), default=len(LETTERS))
    arguments = parser.parse_args()
    serve(arguments.snapshot, arguments.port, arguments.device, LETTERS[:arguments.choice_count])
