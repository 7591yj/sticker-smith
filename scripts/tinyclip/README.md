# TinyCLIP emoji prototype

This developer experiment uses [TinyCLIP ViT-8M/16 with the 3M text encoder](https://huggingface.co/wkcn/TinyCLIP-ViT-8M-16-Text-3M-YFCC15M).
No model or inference runtime is included in the desktop build. Run the
commands from the repository root with Python 3.12 and FFmpeg with libvpx.

## Try the local model

Import a test pack, wait for conversion, and close the app. If the ONNX
file is missing, run the one-time export below first. Use one pack's final
trimmed **VP9 WebMs**, keeping the default unique filenames.

```sh
predictions=$(.venv/bin/python scripts/tinyclip/predict.py /path/to/pack/webm/*.webm) &&
  VITE_EMOJI_STUDY="$predictions" pnpm dev
```

Open **Review emoji** for that pack. The usual ranker has priority. TinyCLIP
fills spare slots up to three distinct emoji and labels them **TinyCLIP**.
This makes the comparison with the Apple Vision experiment consistent.
Predictions are keyed by output basename. Restart without the variable for
the baseline, and regenerate predictions after changing a clip. The process
finishes before the app starts, so inference cannot stall preview playback.
The development environment receives only basenames and emoji. No media
leaves the computer.

## One-time developer export

Only this setup needs network access. The explicit download retrieves the
pinned checkpoint and metadata into the ignored worktree cache. The exporter
checks the weights' SHA-256 and loads local files only.

```sh
python3.12 -m venv .venv
.venv/bin/python -m pip install -r scripts/tinyclip/requirements-export.txt
repo=https://huggingface.co/wkcn/TinyCLIP-ViT-8M-16-Text-3M-YFCC15M
revision=a2a8c6eaa2549ad66eb7c31b85022bf58273a26c
mkdir -p .cache/tinyclip/source
for file in config.json preprocessor_config.json tokenizer.json model.safetensors; do
  curl -fL "$repo/resolve/$revision/$file" -o ".cache/tinyclip/source/$file" || break
done
.venv/bin/python scripts/tinyclip/export_model.py
.venv/bin/python -m unittest discover -s scripts/tinyclip -v
```

The exporter averages normalized text embeddings from three prompt templates
for each of the 64 [descriptions](prompts.json). It embeds these vectors and
the corresponding emoji in the ONNX graph and dynamically quantizes matrix
multiplications with constant weights to INT8. Re-export after changing the
descriptions. Offline inference needs only `.cache/tinyclip/tinyclip.onnx`,
FFmpeg and the packages in `requirements.txt`. It needs neither the text
encoder nor the original checkpoint.

## Scoring and limitations

The tool decodes one clip at a time, rejecting clips outside 3–90 frames.
It takes the midpoint of each third by frame index, fits the whole frame
inside 224 × 224, and composites transparency on white. At least two samples
must have visible contrast. For each emoji it averages cosine similarity over
the usable samples. It returns up to three scores within 0.035 of the best,
at least 0.20 and at least 0.01 above the median. These are experimental
cutoffs, not calibrated probabilities.

On the six [synthetic fixtures](../emoji-review.md#fixture-check-only), banana
and pizza ranked first, cat and heart ranked second, and both facial expressions
missed the top three. Quantization preserved the first choice in all six cases
and changed one lower-ranked list. This is a pipeline check only. Follow the
[creator study](../emoji-review.md#evidence-needed) before considering downloads.
Use TinyCLIP alone for the vision condition in a given study and track its
preparation time separately.
