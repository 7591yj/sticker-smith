# Evaluating offline emoji review

The default app uses the lightweight ranker. Choose one visual model per
study. The [TinyCLIP prototype](tinyclip/README.md) uses a locally exported
ONNX scorer. The commands below use macOS Vision. Both run in a separate
process before review. Sticker Smith neither bundles nor fetches weights.

## Optional on-device pack personalization

The desktop can use a locally provided [Telegram emoji classifier](https://huggingface.co/nyuuzyou/stickers/tree/41c1d7af1d1336b7b49c8293879e89160ab7be54)
with the SHA-256 digest in [personalize.py](../apps/desktop/scripts/personalize.py).
No checkpoint, Torch runtime or model downloader is bundled. Set
`STICKER_SMITH_EMOJI_MODEL` to the absolute path of the existing checkpoint
and `STICKER_SMITH_EMOJI_PYTHON` to an interpreter with PyTorch (tested with
Python 3.12 and PyTorch 2.7.1). In development the defaults are
`.cache/emoji-model/telegram.pt` and the project `.venv` interpreter. Packaged
defaults are `emoji-model/telegram.pt` and the `.venv` interpreter under
Electron's user data directory. The helper uses the desktop FFmpeg resolver.
No configuration is required for filename and repeated-emoji suggestions.

With **Local** selected in **Review emoji**, enable **Personalize this pack**, save individual choices,
then reopen review. The helper runs separately, fitting a regularized linear
classifier update in memory on each review. Each sticker has equal weight,
divided over sampled frames and supported labels. Stills use one frame,
animations use the midpoints of thirds, and probabilities are averaged per
sticker. Only the saved examples that still match the pack participate.
The original model stays unchanged. No weights, frames or features are
written by the helper. Closing review or switching to Manual cancels the job. Pausing or resetting
learning restarts local inference without the saved examples.
If the helper is unavailable, review continues with local suggestions.
For a local end-to-end fixture check with weights already installed, run
`STICKER_SMITH_MODEL_TESTS=1 pnpm --dir apps/desktop test tests/personalize.test.ts`.
This tests the integration and supplies no creator performance data.

## Running the three conditions

Run each command separately from the repository root. Use a fresh test pack
per session. For Vision, point the glob at one imported pack's **converted
WebM** directory, so the classifier sees exactly the intended sticker trim.
Use the default unique output filenames. The development environment receives
the output basenames and candidate emoji only. Restart between conditions.

```sh
VITE_EMOJI_STUDY=manual pnpm dev
STICKER_SMITH_EMOJI_MODEL=/nonexistent/telegram.pt pnpm dev
predictions=$(swift scripts/emoji-vision.swift /path/to/pack/webm/*.webm) &&
  VITE_EMOJI_STUDY="$predictions" pnpm dev
```

Open **Review emoji** and select **Local** in each session. Keep agent
sharing off. The manual study setting hides suggestions. The baseline study
uses the production ranker without the optional model. To test the text
baseline without the vision worker, point `STICKER_SMITH_EMOJI_MODEL` to
a nonexistent path. Vision fills unused slots after baseline matches,
with the same three-emoji cap. The Swift tool needs macOS, Swift and FFmpeg.
It samples the midpoint of each third by frame index, averages confidence
over three frames and matches labels to exact Unicode catalog names. Only the
top five labels at confidence 0.1 or higher per frame contribute. Clips outside
3–90 frames or without a match contribute no candidates. If the classifier is
unavailable, use the baseline command and record the failed experiment separately.

## Evidence needed

Recruit consenting creators with three comparable held-out packs each. Keep
entire packs and near-duplicates out of tuning, aliases and training history.
Rotate condition order and pack assignment across creators. Keep device,
review UI and starting preferences consistent. Disable learning during trials
to avoid carryover. Keep all source material on the creator's device.

Record local session totals in a CSV with this header. Use anonymous creator
and globally unique pack codes. The app collects no study telemetry.

```csv
creator,pack,arm,active_seconds,reviewed,corrected,skipped
```

- Use one row per creator per arm (`manual`, `baseline`, `vision`). Time from
  first preview through save, excluding breaks and background time. Record
  preparation latency and playback stalls separately.
- Count all reviewed stickers including skips. In a follow-up pass with
  suggestions hidden, count tagged stickers whose saved emoji the creator
  changes, once each. Correction rate divides this by non-skipped stickers.
- Run `python3 scripts/compare-emoji-review.py < sessions.csv` for medians and
  paired differences. Report sample size, variability, skips and playback
  regressions alongside time and corrections. Set a meaningful improvement
  threshold before trials. Keep downloads out unless results show a repeatable
  benefit over the lightweight approach without sacrificing quality.

## Fixture check only

The initial smoke test used six synthetic two-second, 15 fps VP9 WebMs with
a slowly zooming system emoji on white (🍌, 🍕, 🐈, 😭, 😄, ❤️). The classifier
sampled frames 5, 15 and 25. Only the banana produced a matching candidate.
This checks decoding and classification. It supplies no creator review times,
correction rates or evidence for model downloads.
