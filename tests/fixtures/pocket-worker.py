import argparse
import io
import json
import os
import sys
import struct
import time
import wave
from pathlib import Path

parser = argparse.ArgumentParser()
parser.add_argument("--model", type=Path, required=True)
parser.add_argument("--engine", choices=["libra", "tiny-voca", "paradee"])
args = parser.parse_args()
(args.model / "worker.pid").write_text(str(os.getpid()))
assert os.environ["HF_HUB_OFFLINE"] == "1"
assert os.environ["TRANSFORMERS_OFFLINE"] == "1"
assert "OPENAI_API_KEY" not in os.environ
output = io.BytesIO()
with wave.open(output, "wb") as audio:
    audio.setnchannels(1)
    audio.setsampwidth(2)
    audio.setframerate(24000)
    audio.writeframes(b"\x01\x00" * 2400)
audio = output.getvalue()
for line in sys.stdin:
    request = json.loads(line)
    if args.engine == "libra":
        (args.model / "request.json").write_text(json.dumps(request))
    if request.get("stream"):
        if request["chunks"][0] == "invalid-stream":
            sys.stdout.buffer.write(struct.pack("<I", 3))
            sys.stdout.buffer.flush()
            continue
        for part in [audio[44:244], audio[244:]]:
            sys.stdout.buffer.write(struct.pack("<I", len(part)) + part)
            sys.stdout.buffer.flush()
            if request["chunks"][0] == "hang-stream":
                time.sleep(60)
            time.sleep(0.1)
        sys.stdout.buffer.write(b"\x00" * 4)
        sys.stdout.buffer.flush()
        continue
    if args.engine == "libra":
        (args.model / "style.txt").write_text(request.get("style", ""))
        (args.model / "voice.txt").write_text(request.get("voice", ""))
    mode = "warm" if request.get("warm") else request["chunks"][0]
    if mode == "warm":
        time.sleep(0.1)
    if mode == "hang":
        time.sleep(60)
    if mode == "slow":
        time.sleep(0.25)
    if mode == "fail":
        print("POCKET_ERROR: falha sintética", file=sys.stderr)
        sys.exit(1)
    if mode == "invalid":
        sys.stdout.buffer.write(struct.pack("<I", 100) + b"x" * 100)
        sys.stdout.buffer.flush()
        continue
    if mode == "oversized":
        sys.stdout.buffer.write(struct.pack("<I", 129 * 1024 * 1024))
        sys.stdout.buffer.flush()
        continue
    if mode == "truncated":
        sys.stdout.buffer.write(struct.pack("<I", len(audio)) + audio[:20])
        sys.exit(0)
    if mode == "exit":
        sys.exit(0)
    header = struct.pack("<I", len(audio))
    if mode == "fragmented":
        for part in [header[:1], header[1:3], header[3:], audio[:20], audio[20:]]:
            sys.stdout.buffer.write(part)
            sys.stdout.buffer.flush()
            time.sleep(0.01)
        continue
    sys.stdout.buffer.write(header + audio)
    sys.stdout.buffer.flush()
