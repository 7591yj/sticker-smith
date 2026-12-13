# Should Sticker Smith switch converters?

12 December 2026 · [Measurements](converter-runs.csv) · [Release checks](validation.md)

**Keep tg-webm-converter for Telegram.** The existing Python code with different packaging, FFmpeg 9.0.2 and VP9 speed setting `-cpu-used 4` matched [sticker-convert v2.22.0.1](https://github.com/laggykiller/sticker-convert/releases/tag/v2.22.0.1) on real animations and used less memory. Keep sticker-convert on the shortlist for Discord and WhatsApp export. The table records the original experiment at `263f5bd`. See the [packaged follow-up](validation.md#packaged-converter) for the implemented changes.

## Results

Each cell shows seconds from worker launch to exit, peak worker memory in MiB, and the number of files accepted by Sticker Smith. The validator checks container, video stream, decoded frames, dimensions, duration, rate and byte limit. A failed task still contributes to wall time. Compare speed only when success counts agree.

| Job | Existing build | sticker-convert | Tuned existing engine |
| --- | ---: | ---: | ---: |
| 12 animated [Noto emoji](https://googlefonts.github.io/noto-emoji-animation/), two workers | 21.84 / 408 / 6 of 12 | 10.78 / 841 / 12 of 12 | 10.78 / 382 / 12 of 12 |
| Six mixed files, two workers | 7.39 / 347 / 5 of 6 | 2.11 / 646 / 6 of 6 | 1.95 / 379 / 6 of 6 |
| 24 copies of one PNG, two workers | 4.12 / 320 / 24 of 24 | 0.57 / 534 / 24 of 24 | 1.50 / 310 / 24 of 24 |
| 1080p, 3 s at 30 fps | 7.69 / 275 / 1 of 1 | 6.62 / 1,048 / 1 of 1 | 1.46 / 241 / 1 of 1 |
| Two simultaneous 1080p clips | 6.91 / 550 / 2 of 2 | 6.85 / 1,869 / 2 of 2 | 1.51 / 483 / 2 of 2 |
| 4K, 0.8 s at 30 fps | 3.40 / 554 / 1 of 1 | 5.25 / 1,163 / 1 of 1 | 0.53 / 458 / 1 of 1 |
| 720p, 9 s at 30 fps | 7.21 / 220 / 1 of 1 | 7.62 / 1,197 / 1 of 1 | 1.49 / 197 / 1 of 1 |

Mixed and single 1080p results are medians of three fresh launches per configuration. Other rows are single measurements. The mixed job uses a transparent PNG, a GIF, an animated WebP, an MP4 with audio and two covers. The Noto job uses six GIFs and six WebPs. All twelve retained motion and transparent backgrounds with both successful configurations.

## What changed the decision

- **Packaging matters.** The existing build embeds dependencies in the executable and also collects them in a directory. A conventional PyInstaller directory build of the same source cut the median single-PNG job from 3.29 s to 0.19 s and the 1080p job from 7.69 s to 4.89 s. The toolchain also changed from Python 3.13 / PyInstaller 6.19 to 3.12 / 6.22.3, so this measures the combined effect. The first launch of the directory build took 5.41 s. Measure first use independently.
- **Animated WebP is a version issue here.** With FFmpeg 8.0.1 the current converter failed on all six animated WebPs. [FFmpeg 9 added animated WebP decoding](https://github.com/FFmpeg/FFmpeg/blob/n9.0/Changelog). The unmodified converter with FFmpeg 9.0.2 handled all twelve animations in 31.82 s. Adding `-cpu-used 4` brought it to 10.78 s.
- **The candidate adds substantial weight.** Regular files in the local bundles totaled 27.6 MiB for the current build, 21.7 MiB for the directory control and 90.2 MiB for the candidate. ZIP sizes were 15.0, 8.4 and 39.4 MiB. The candidate used PyAV, NumPy, Pillow, rlottie-python, requests and websocket-client plus transitive dependencies, omitting the full GUI and service clients. The same FFmpeg and ffprobe binaries were included. These figures exclude external Nix libraries, installer overhead and optional export dependencies.
- **The candidate retains decoded frames.** Its [converter](https://github.com/laggykiller/sticker-convert/blob/v2.22.0.1/src/sticker_convert/converter.py) collects RGBA frames before resizing. A separate trial used FFmpeg to trim and downscale video into a temporary FFV1 file first. Median 1080p use fell to 354 MiB and 2.44 s. This introduces a second video pipeline, temporary disk writes and a transparency problem with the tested YUV intermediate. The tuned existing engine still won on that workload.
- **Multi-service export is the strongest reason to revisit it.** Using [upstream presets](https://github.com/laggykiller/sticker-convert/blob/v2.22.0.1/src/sticker_convert/resources/compression.json) with audio disabled, the candidate produced four WhatsApp WebPs and four Discord PNG/APNGs from a PNG, MP4, GIF and animated WebP. All eight passed local dimensions, byte limit and decode checks. All moving inputs remained animated. This separate Python trial added APNGAsm, imagequant and pyoxipng. No live upload or phone handoff was attempted.

## Validation and visual checks

| Observation | Recommended handling |
| --- | --- |
| A three-color 1 fps MP4 became one still frame with sticker-convert. The app accepted it. The candidate also copied a square WebM with audio and a square VP8 file. The app rejected both copies. | Compare source and output motion for animated inputs. Permit byte reuse only after the existing validator passes. Force a real encode on an invalid copy. |
| A four-second clip changed from red to blue only in its final second. The current encoder cut at three seconds. The candidate accelerated it and showed blue. Both passed. | Keep trimming as the default for existing projects. Make speed changes an explicit choice and show the final loop. |
| The existing cover path turned a square into a 34 × 50 rectangle. The candidate gave 34 × 33. The current encoder and FFV1 trial also lost transparency when re-encoding a small alpha WebM. | Aspect-preserving scaling with transparent padding gave 34 × 34 in a separate FFmpeg test. Selecting the libvpx VP9 decoder for VP9 alpha input retained a transparent background. Both test files passed the app validator. |
| Neither primary worker delivered a valid 256 KiB sticker from a three-second full-frame noise clip. The candidate fit a 32 KiB cover by dropping to 1 fps. | Enforce final size independently and flag severe frame-rate loss. A size retry can sacrifice motion. |
| The direct candidate and tuned existing engine scored 29.87 and 30.73 dB on the 1080p clip. First-frame alpha errors on the twelve animations both averaged 0.06 on a 0–255 scale. | RGB PSNR used all 90 frames against a Lanczos 512 × 288 reference with transparent padding cropped off. These diagnostics cannot establish perceptual quality on every clip. |

## Method and limitations

81 jobs and 358 task attempts on an Apple M2 Pro with 16 GiB RAM, macOS arm64 and Sticker Smith 3db4cba. The harness launched packaged workers using the app's JSON interface and round-robin assignment. It summed sampled resident memory of each worker and all children including FFmpeg, with a 12 ms pause between samples. Shared pages may count twice and short peaks can be missed. This excludes Electron, post-conversion validation and time to commit files. Some diagnostics ran alongside other work. Treat small timing differences as inconclusive.

The candidate used a conversion-only wrapper with WebM forced for stills, 512 or 100 pixel bounds, a first encode without size search, and the preset's 16-step search only for oversized results. No upstream source edits were required. The earlier six-file experiment excluded packaging and used different inputs.

In the CSV, `current` and `candidate` are the two packaged workers. `control` uses the current source in the matched directory layout. `tuned` adds the speed setting with FFmpeg 8. `ff9` changes only the FFmpeg version from the control. `ff9speed` combines the directory layout, FFmpeg 9 and the speed setting. `bounded` is the FFV1 trial. `completed` is the worker's claim and `valid` counts only completed outputs accepted by the application. The recovery job intentionally starts with a corrupt file. Both workers processed the next file.

All 11 conversion and simulated Telegram publication tests passed against both the candidate and the tuned FFmpeg 9 control. That experiment excluded installers and live Telegram. It did not measure long-term memory use or human judgment of loop quality.
