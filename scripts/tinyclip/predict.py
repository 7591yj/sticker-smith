"""Score finished sticker WebMs locally. Stdout is reserved for VITE_EMOJI_STUDY."""

import json
import subprocess
import sys
from pathlib import Path

import numpy as np
import onnxruntime as ort

MODEL = Path(__file__).resolve().parents[2] / ".cache/tinyclip/tinyclip.onnx"


def sample(path):
    # Bound decoding to one sticker plus one frame to detect oversize inputs.
    data = subprocess.run(
        [
            "ffmpeg",
            "-nostdin",
            "-v",
            "error",
            "-protocol_whitelist",
            "file",
            "-f",
            "webm",
            "-c:v",
            "libvpx-vp9",
            "-threads",
            "1",
            "-i",
            str(path.resolve()),
            "-vf",
            "scale=224:224:force_original_aspect_ratio=decrease:flags=bicubic,"
            "format=rgba,pad=224:224:(ow-iw)/2:(oh-ih)/2:color=black@0",
            "-fps_mode",
            "passthrough",
            "-frames:v",
            "91",
            "-f",
            "rawvideo",
            "-",
        ],
        check=True,
        stdout=subprocess.PIPE,
        timeout=15,
    ).stdout
    frames = np.frombuffer(data, dtype=np.uint8).reshape(-1, 224, 224, 4)
    if not 3 <= len(frames) <= 90:
        return None
    return frames[[len(frames) * part // 6 for part in (1, 3, 5)]]


def visible_frames(frames):
    # Measure contrast after compositing on white, ignoring hidden RGB values.
    ink = (255 - frames[..., :3]).astype(np.uint16) * frames[..., 3:]
    return np.ptp(ink, axis=(1, 2)).max(axis=1) > 8 * 255


def rank(scores, labels):
    # Cosine similarities, not probabilities. Leave weak or unrelated slots empty.
    mean = scores.mean(axis=0)
    threshold = max(0.20, mean.max() - 0.035, np.median(mean) + 0.01)
    return [
        labels[i] for i in np.argsort(-mean, kind="stable")[:3] if mean[i] >= threshold
    ]


def predict(paths):
    options = ort.SessionOptions()
    options.intra_op_num_threads = 2
    session = ort.InferenceSession(
        str(MODEL), options, providers=["CPUExecutionProvider"]
    )
    labels = json.loads(session.get_modelmeta().custom_metadata_map["emoji"])
    results = {}
    for path in paths:
        if path.name in results:
            raise SystemExit("Duplicate WebM filename. Evaluate one pack at a time.")
        results[path.name] = []
        try:
            frames = sample(path)
        except subprocess.SubprocessError:
            frames = None
        if frames is None:
            print(f"Skipping invalid or untrimmed clip {path.name}", file=sys.stderr)
            continue
        visible = visible_frames(frames)
        if visible.sum() < 2:
            continue
        (scores,) = session.run(None, {"frames": frames})
        results[path.name] = rank(scores[visible], labels)
    return results


if __name__ == "__main__":
    if not sys.argv[1:] or not MODEL.is_file():
        raise SystemExit("Export TinyCLIP first, then pass the pack's converted WebMs.")
    print(
        json.dumps({"tinyclip": predict(map(Path, sys.argv[1:]))}, ensure_ascii=False)
    )
