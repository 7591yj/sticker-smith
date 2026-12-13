"""Build one local ONNX image scorer from the pinned TinyCLIP checkpoint."""

import hashlib
import json
import tempfile
from pathlib import Path

import onnx
import torch
from onnxruntime.quantization import QuantType, quantize_dynamic
from torch.nn.functional import normalize
from transformers import CLIPModel, CLIPTokenizerFast

ROOT = Path(__file__).resolve().parents[2]
CACHE = ROOT / ".cache/tinyclip"
SOURCE = CACHE / "source"
WEIGHTS_SHA256 = "9339ee3d736344d0ddcaa6c03edc9f89688f08caaea5401220885233da726fcc"


class StickerScorer(torch.nn.Module):
    def __init__(self, model, vectors, config):
        super().__init__()
        self.vision = model.vision_model
        self.project = model.visual_projection
        self.register_buffer("vectors", vectors.T)
        self.register_buffer("mean", torch.tensor(config["image_mean"]))
        self.register_buffer("std", torch.tensor(config["image_std"]))

    def forward(self, frames):
        # Composite transparent stickers on white before CLIP normalization.
        rgba = frames.float() / 255
        rgb = 1 - (1 - rgba[..., :3]) * rgba[..., 3:]
        pixels = ((rgb - self.mean) / self.std).permute(0, 3, 1, 2)
        features = self.project(self.vision(pixels).pooler_output)
        return normalize(features) @ self.vectors


@torch.no_grad()
def export():
    with (SOURCE / "model.safetensors").open("rb") as weights:
        if hashlib.file_digest(weights, "sha256").hexdigest() != WEIGHTS_SHA256:
            raise SystemExit(
                "Unexpected TinyCLIP checkpoint. Check the pinned revision."
            )
    prompts = json.loads(
        Path(__file__).with_name("prompts.json").read_text(encoding="utf8")
    )
    config = json.loads((SOURCE / "preprocessor_config.json").read_text())
    tokenizer = CLIPTokenizerFast.from_pretrained(SOURCE, local_files_only=True)
    model = CLIPModel.from_pretrained(
        SOURCE, local_files_only=True, use_safetensors=True, attn_implementation="eager"
    ).eval()
    vectors = []
    for prefix in ("a sticker of ", "a cartoon of ", "an emoji of "):
        tokens = tokenizer(
            [prefix + text for text in prompts.values()],
            padding=True,
            return_tensors="pt",
        )
        vectors.append(normalize(model.get_text_features(**tokens)))
    scorer = StickerScorer(
        model, normalize(torch.stack(vectors).mean(0)), config
    ).eval()

    with tempfile.TemporaryDirectory(dir=CACHE) as temp:
        original = Path(temp) / "image.onnx"
        quantized = Path(temp) / "int8.onnx"
        torch.onnx.export(
            scorer,
            torch.zeros(3, 224, 224, 4, dtype=torch.uint8),
            original,
            input_names=["frames"],
            output_names=["similarity"],
            opset_version=17,
        )
        quantize_dynamic(
            original,
            quantized,
            weight_type=QuantType.QInt8,
            op_types_to_quantize=["MatMul"],
            per_channel=True,
        )
        graph = onnx.load(quantized)
        onnx.helper.set_model_props(graph, {"emoji": json.dumps(list(prompts))})
        onnx.checker.check_model(graph)
        onnx.save(graph, quantized)
        quantized.replace(CACHE / "tinyclip.onnx")


if __name__ == "__main__":
    export()
