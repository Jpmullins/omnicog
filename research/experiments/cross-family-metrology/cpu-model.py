"""Serve the pinned research model on loopback with measured token usage."""

import argparse
import hashlib
import json
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

import torch
import transformers

MODEL = "HuggingFaceTB/SmolLM2-360M-Instruct"
WEIGHTS_SHA256 = "e6bffe7435d7ddc10fd3b9a9efd429dafbacb1cb17015fb5562664e7532bf86e"


def serve(snapshot, port):
    with (snapshot / "model.safetensors").open("rb") as weights:
        if hashlib.file_digest(weights, "sha256").hexdigest() != WEIGHTS_SHA256:
            raise ValueError("Use the registered model weights.")
    torch.set_num_threads(4)
    torch.set_num_interop_threads(1)
    torch.manual_seed(20261202)
    load_options = {"local_files_only": True, "trust_remote_code": False}
    tokenizer = transformers.AutoTokenizer.from_pretrained(snapshot, **load_options)
    model = transformers.AutoModelForCausalLM.from_pretrained(
        snapshot, **load_options, use_safetensors=True, dtype=torch.float32
    ).to("cpu").eval()
    eos = model.generation_config.eos_token_id
    eos_tokens = set(eos if isinstance(eos, list) else [eos])

    class ModelHandler(BaseHTTPRequestHandler):
        call_id = 0

        def log_message(self, fmt, *args):
            pass

        def do_POST(self):
            if self.path != "/v1/chat/completions":
                self.send_error(404)
                return
            try:
                size = int(self.headers.get("Content-Length", "0"))
                if not 0 < size <= 131072:
                    raise ValueError
                self.connection.settimeout(30)
                body = json.loads(self.rfile.read(size))
                messages = body["messages"]
                max_tokens = body["max_tokens"]
                temperature = body.get("temperature", 0.7)
                if (body["model"] != MODEL or not isinstance(messages, list) or len(messages) != 2
                    or [message["role"] for message in messages] != ["system", "user"]
                    or any(not isinstance(message["content"], str) for message in messages)
                    or type(max_tokens) is not int or not 1 <= max_tokens <= 128
                    or type(temperature) not in (float, int) or not 0 < temperature <= 1):
                    raise ValueError
                encoded = tokenizer.apply_chat_template(
                    messages, tokenize=True, add_generation_prompt=True, return_dict=True, return_tensors="pt"
                )
                prompt_tokens = encoded["input_ids"].shape[-1]
                if prompt_tokens > 2048:
                    raise ValueError
            except (KeyError, OSError, TypeError, ValueError):
                self.send_error(400, "Invalid metrology request")
                return
            with torch.inference_mode():
                output = model.generate(
                    **encoded, max_new_tokens=max_tokens, do_sample=True, temperature=temperature,
                    top_p=1.0, top_k=0, repetition_penalty=1.0, pad_token_id=tokenizer.eos_token_id,
                )[0, prompt_tokens:].tolist()
            ModelHandler.call_id += 1
            text = tokenizer.decode(output, skip_special_tokens=True)
            response = json.dumps({
                "id": f"smollm2-cpu-{ModelHandler.call_id}",
                "choices": [{"message": {"content": text}, "finish_reason": "stop" if output[-1] in eos_tokens else "length"}],
                "usage": {"prompt_tokens": prompt_tokens, "completion_tokens": len(output)},
            }).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(response)))
            self.end_headers()
            self.wfile.write(response)

    with HTTPServer(("127.0.0.1", port), ModelHandler) as server:
        print(f"Serving {MODEL} on 127.0.0.1:{port} with torch {torch.__version__} and transformers {transformers.__version__}", flush=True)
        server.serve_forever()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("snapshot", type=Path)
    parser.add_argument("--port", type=int, default=18006)
    args = parser.parse_args()
    serve(args.snapshot, args.port)
