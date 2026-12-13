"""One offline review session. Only the final classifier changes, in memory."""

import hashlib
import io
import json
import subprocess
import sys
from pathlib import Path

import torch
from torch import nn
from torch.nn import functional as F

CHECKPOINT = "96cfdcd69a96298054dab7cfc8d0a51d250e376dc2dc685d09596de2c2f6e1f0"


# Only the layers in the pinned YOLOv8m classifier are needed. Ignore the
# checkpoint's training transforms and use the same preprocessing as the study.
class Record:
    pass


class Conv(nn.Module):
    def forward(self, x):
        return self.act(self.bn(self.conv(x)))


class Bottleneck(nn.Module):
    def forward(self, x):
        y = self.cv2(self.cv1(x))
        return x + y if self.add else y


class C2f(nn.Module):
    def forward(self, x):
        parts = list(self.cv1(x).chunk(2, 1))
        for layer in self.m:
            parts.append(layer(parts[-1]))
        return self.cv2(torch.cat(parts, 1))


class Classify(nn.Module):
    def forward(self, x):
        return self.pool(self.conv(x)).flatten(1)


def load(path):
    data = Path(path).read_bytes()
    if hashlib.sha256(data).hexdigest() != CHECKPOINT:
        raise ValueError("Unexpected emoji checkpoint")
    allowed = [
        nn.Sequential,
        nn.BatchNorm2d,
        nn.Conv2d,
        nn.ModuleList,
        nn.SiLU,
        nn.AdaptiveAvgPool2d,
        nn.Linear,
        nn.Dropout,
        set,
        (nn.Module, "ultralytics.nn.tasks.ClassificationModel"),
        (Conv, "ultralytics.nn.modules.conv.Conv"),
        (C2f, "ultralytics.nn.modules.block.C2f"),
        (Bottleneck, "ultralytics.nn.modules.block.Bottleneck"),
        (Classify, "ultralytics.nn.modules.head.Classify"),
        (Record, "ultralytics.yolo.utils.loss.v8ClassificationLoss"),
        (Record, "ultralytics.yolo.data.augment.CenterCrop"),
        (Record, "ultralytics.yolo.data.augment.ToTensor"),
        (Record, "torchvision.transforms.transforms.Compose"),
        (Record, "torchvision.transforms.transforms.Normalize"),
    ]
    with torch.serialization.safe_globals(allowed):
        model = torch.load(io.BytesIO(data), map_location="cpu", weights_only=True)[
            "model"
        ]
    labels = [
        chr(int(model.names[i].split("+")[1], 16)) for i in range(len(model.names))
    ]
    return model.model.float().eval().requires_grad_(False), labels


def sample(ffmpeg, path):
    # Limit output to one Telegram sticker plus a frame to detect oversize clips.
    raw = subprocess.run(
        [
            ffmpeg,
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
            path,
            "-vf",
            "format=rgba,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=black@0",
            "-frames:v",
            "91",
            "-fps_mode",
            "passthrough",
            "-threads",
            "1",
            "-f",
            "rawvideo",
            "-",
        ],
        check=True,
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        timeout=15,
    ).stdout
    stride = 512 * 512 * 4
    count, extra = divmod(len(raw), stride)
    if extra or not 1 <= count <= 90:
        return None
    indices = [0] if count == 1 else [count * k // 6 for k in (1, 3, 5)]
    selected = bytearray()
    for index in indices:
        selected.extend(memoryview(raw)[index * stride : (index + 1) * stride])
    frames = torch.frombuffer(selected, dtype=torch.uint8).view(-1, 512, 512, 4)
    rgba = frames.permute(0, 3, 1, 2).float()
    rgb = (255 - (255 - rgba[:, :3]) * rgba[:, 3:] / 255).round()
    if rgb.max() - rgb.min() < 8:
        return None
    return (
        F.interpolate(rgb, (128, 128), mode="bilinear", align_corners=False).round()
        / 255
    )


def fit(head, examples):
    # Each sticker has unit weight, split across its frames and approved emoji.
    features = torch.cat([x for x, _ in examples])
    targets = torch.zeros(len(features), head.out_features)
    offset = 0
    for x, classes in examples:
        targets[offset : offset + len(x), classes] = 1 / (len(x) * len(classes))
        offset += len(x)
    inputs = torch.cat([features / 12, torch.full((len(features), 1), 0.5)], dim=1)
    base = head(features)
    delta = torch.zeros(inputs.size(1), head.out_features, requires_grad=True)
    optimizer = torch.optim.LBFGS(
        [delta], max_iter=24, history_size=4, line_search_fn="strong_wolfe"
    )

    def closure():
        optimizer.zero_grad()
        loss = F.cross_entropy(base + inputs @ delta, targets, reduction="sum")
        loss = loss + 0.125 * delta.square().sum()
        loss.backward()
        return loss

    optimizer.step(closure)
    if not torch.isfinite(delta).all():
        raise ValueError("Non-finite emoji weights")
    with torch.no_grad():
        head.weight.add_(delta[:-1].T / 12)
        head.bias.add_(delta[-1] * 0.5)


def canonical(emoji):
    return emoji.replace("\ufe0f", "").replace("\ufe0e", "")


def predict(model, labels, ffmpeg, request):
    head = model[-1].linear
    lookup = {canonical(e): i for i, e in enumerate(labels) if canonical(e)}
    invalid = [i for i, e in enumerate(labels) if not canonical(e)]

    def extract(path):
        try:
            frames = sample(ffmpeg, path)
        except subprocess.SubprocessError:
            return None
        return None if frames is None else model(frames)

    examples = []
    for item in request["examples"]:
        classes = sorted(
            {lookup[canonical(e)] for e in item["emojis"] if canonical(e) in lookup}
        )
        if classes:
            features = extract(item["path"])
            if features is not None:
                examples.append((features, classes))
    if examples:
        fit(head, examples)

    predictions = []
    for item in request["targets"]:
        features = extract(item["path"])
        if features is None:
            continue
        scores = head(features).softmax(1).mean(0)
        scores[invalid] = 0
        emojis = [labels[i] for i in scores.topk(3).indices]
        predictions.append({"stickerId": item["stickerId"], "emojis": emojis})
    return {"learned": len(examples), "predictions": predictions}


if __name__ == "__main__":
    torch.set_num_threads(2)
    request = json.load(sys.stdin.buffer)
    model, labels = load(sys.argv[1])
    print(json.dumps(predict(model, labels, sys.argv[2], request)))
