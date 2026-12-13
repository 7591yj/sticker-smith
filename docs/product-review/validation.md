# Follow-up fixes and validation

13 December 2026 · [Review of 4441727](README.md) · [Recovery instructions](../../README.md#library-and-recovery) · [Converter benchmarks](converter-benchmark.md)

## What changed

The desktop app still uses Electron, React, TDLib and the pinned Python converter. The fixes cover the release risks in the [original review](evidence.md). The feature work is tracked separately.

| Area | Behavior to check |
| --- | --- |
| Gallery | The grid requests still frames near the viewport and caches up to 1,024 in memory. A disk cache survives restarts and trims to 1,024 entries on first use and every 64 writes. Only the active preview plays. Hover or focus briefly, use Space for manual playback and move away to stop. Reduced motion suppresses automatic playback. |
| Library | The pack list caches summaries by file metadata. A known ID resolves directly to its folder. A file change invalidates the cached manifest. Unreadable folders are reported and retained. The first beta-format edit keeps a permanent metadata copy. |
| Import | Both entry points preserve sources. WebM that passes validation can bypass encoding. One Python worker handles up to eight conversions and limits large or unknown inputs to two. The app stages outputs and flushes results under the pack lock every 24 items or about 250 ms. Retry failed outputs with **Repair media**. The progress denominator survives the 50-event history limit. |
| Export and upload | Check the file, byte count, WebM header, VP9 video, stream count, dimensions, frame rate, duration, decoded frames and recorded hash. Export only current members. Validate the entire pack and all required emoji before remote writes. |
| Telegram sync | Continue short pages, stop repeated pages, reject malformed results and preserve local packs absent from the inventory. Skip drafts on sync and archive by account on logout. Include set-level emoji and use file identity instead of list position as a fallback. |
| Telegram update | Compare known identities, title, order and emoji against the server. Only previously recorded user removals can delete remote stickers. Recheck after structural changes, checkpoint confirmed progress and require the expected draft revision before refreshing the mirror. |
| Telegram publication | Send all stickers in [one set creation request](https://core.telegram.org/tdlib/docs/classtd_1_1td__api_1_1create_new_sticker_set.html). Save the returned ID and content signature before setting a cover. Re-read the set and check the name, title, count and emoji sequence on retry. |
| Account storage | New Telegram connections require an OS keychain or protected Electron storage. Existing legacy records remain readable. Local projects work without Telegram. |

## Validation and preview measurements

[Raw runs](workflow-runs.csv) compare the earlier two-worker desktop build with the revised services. Both made real decoding checks. The revised validator feeds libvpx the bytes it hashed and shares successful checks by SHA-256 and conversion mode. An intermediate version that only inspected WebM headers accepted corrupt frames and is excluded.

| 48 distinct WebM clips | Earlier build | Revised services |
| --- | ---: | ---: |
| First validation | 229.3 ms | 123.2 ms |
| Repeat validation | 11.0 ms | 2.3 ms |
| First preview load | 188.7 ms | 68.2 ms |
| Preview load with fresh service | 190.5 ms | 17.3 ms |

Medians of three local runs with 512 × 288 VP9 test clips, 12 frames each at 30 fps. Each run started with an empty cache. The final column of the CSV measures a fresh module instance using the same cache directory. These are service calls, excluding the time to launch Electron or paint the gallery.

An eight-job stress test used the same 26 KiB 4K H.264 clip for each task. Scheduling by compressed size allowed all eight decodes and peaked at 1,626 MiB of summed FFmpeg RSS in one run. The revised worker limited this to two concurrent decodes and peaked at 244, 242 and 242 MiB in three runs. Sampling every 8 ms excludes Python, FFprobe and Electron.

## Production measurements

The following gallery and library measurements cover the initial playback and indexing changes, before the final cache and batching revisions.

On the M2 Pro macOS fixture, three fresh processes with 120 generated stickers each gave these medians.

| Metric | Original snapshot | Updated build |
| --- | ---: | ---: |
| Playing videos at rest | 120 | 0 |
| Renderer working set | 877 MiB | 184 MiB |
| Electron CPU seconds in a 3-second sample | 4.722 | 0.025 |
| Time to mount gallery elements | 418 ms | 355 ms |

The clearest gain is in the open gallery. The mount time varied between batches. An earlier build measured 544 ms, so these runs alone do not establish a startup improvement. Each final 120-item run loaded 35 posters by the 1.4-second sample with no visible image still pending. There were zero video frames during the idle sample. The original snapshot and follow-up ran at different times on a shared machine. The sample covers Electron processes and excludes external FFmpeg CPU. It measures a hidden 1280 × 800 window with throttling disabled. The render count and startup time do not measure scrolling or user-perceived interactivity.

In the 250-pack metadata fixture the last pack took 0.8 ms at the median and 0.9 ms at p95. Listing all packs took 3.0 ms at the median and 3.6 ms at p95. These are warm production preload calls, with 60 metadata entries per pack, a warm-up and 21 samples. They exclude thumbnail downloads, conversion and Telegram latency.

[Original runs](measurements.csv) · [Updated gallery runs](gallery-after.csv) · [Updated library runs](library-after.csv)

## Packaged converter

The installer measurements below used FFmpeg 9.0.2, libvpx VP9 with
`-cpu-used 4` and a PyInstaller directory bundle. The later converter
revision uses `-cpu-used 8` for the first pass and 4 for a size retry.
The installer results predate this revision. Covers fit inside a transparent 100 × 100
canvas. VP8 and VP9 inputs use libvpx to retain alpha, including during a size
retry. A failed size retry reports failure. If an animation-capable input
produces a single frame, the desktop validator checks the first two source
packets before accepting it. This catches a collapse to one frame. It cannot
detect every repeated-frame freeze.

### Worker measurements

[Raw runs](release-runs.csv) compare the previous packaged backend at
`263f5bd` with `3b04617` from the verified arm64 DMG. On the same M2 Pro,
the harness alternated the workers and used three fresh launches each.
Values are medians. Time runs from spawning the worker to its exit. Memory
is the sampled sum of resident memory across the worker and its children.
Both builds passed validation on all nine timed inputs. Electron, validation
and library writes are outside the timing. The desktop can reuse a valid
WebM without running either worker.

| Input | Previous time | DMG time | Previous peak | DMG peak |
| --- | ---: | ---: | ---: | ---: |
| Transparent PNG | 2.890 s | 0.083 s | 158 MiB | 133 MiB |
| 1080p, 3 seconds | 7.255 s | 0.530 s | 275 MiB | 219 MiB |
| 4K, 0.8 seconds | 3.592 s | 0.244 s | 554 MiB | 433 MiB |

The builds also differ in Python, PyInstaller and library linkage. The
previous bundle used 27.6 MiB of regular files and depended on Nix libraries
installed elsewhere. The new bundle uses 52.5 MiB with the media codecs
included. The first recorded PNG runs took 6.721 s and 0.145 s respectively.
Both builds had already run on this machine.

Of 53 attempts with the DMG worker, 51 passed validation. The corrupt PNG
failed without blocking the next file. Full-frame noise exceeded 256 KiB
after the retry and was rejected. The 12 animated Noto emoji took 3.538 s in
one two-worker batch. All 12 had changing pixels and transparent backgrounds.
The one-frame-per-second clip retained all three colors, the 1080p clip had
90 frames and the square in the test cover measured 34 × 34.

### Installer checks

On an M2 Pro, verify the DMG checksum and mount it read-only. Copy its app and
extract the ZIP into different directories. For each copy, verify the signature
with `codesign --verify --deep --strict` and launch the packaged executable
with a fresh home, a separate Electron profile and only system directories
on PATH. The local check used Electron through Playwright, the production
preload API and a simulated native file picker.

Both packages passed on macOS 27.2.1. The app declared macOS 26.0 as its minimum
and both media executables targeted 26.0. The checks loaded the keychain and
TDLib modules without connecting to an account. A folder with Korean text and
an emoji in its name contained 12 files including APNG, GIF, animated WebP,
VP8, transparent VP9, video with audio, 1 fps, 1080p and 4K inputs. All 12
converted or passed through. The compliant WebM stayed byte-identical. The app
returned a PNG preview, preserved an emoji edit and cover through a restart,
and exported all 13 current files byte-for-byte.

The Linux x64 AppImage and Debian package passed the same offline checks under
Xvfb in an emulated Debian 12 container. The AppImage ran from its extracted
AppDir with `APPDIR` supplied. APT installed the Debian package before launch.
The container disallowed `unshare` and Electron ran with the sandbox disabled
for the test. A normal desktop session, FUSE mounting and OS integration still
need verification. The Linux packaged backend also passed all 102 application
tests.

## Reproduction

Run from the repo root with the submodule, dependencies, FFmpeg, ffprobe and Python installed. The Electron measurement script targets macOS, uses disposable home and user-data directories, and stubs Telegram.

```sh
pnpm lint
pnpm test:python
pnpm build
STICKER_SMITH_MEDIA_TESTS=1 pnpm test
bash scripts/build-media.sh
MEDIA_TOOLS_DIR="$PWD/dist/media" pnpm package:backend
STICKER_SMITH_BACKEND_DIR="$PWD/tg-webm-converter/dist/backend" STICKER_SMITH_MEDIA_TESTS=1 pnpm test
node docs/product-review/measure.cjs 3 --live
node docs/product-review/measure.cjs 1 --library
```

The earlier installer check passed 89 desktop, 13 shared and 44 Python tests. The later combined branch was checked separately with the packaged backend and simulated Telegram responses.

## Release boundaries

- Real generated files exercised conversion, validation, still extraction, byte-for-byte source retention, WebM reuse, repair and export. The tests also cover silent versus audio-bearing media, size, duration, dimensions, corruption and an interrupted worker result. Visual loop and transparency quality still need human review.
- A failed batch write rolls back file changes. A forced process exit during replacement can leave backups next to the outputs. Check those files against the saved manifest before retrying.
- The Telegram tests simulate responses. They cover short pages, missing and changed stickers, account restoration, lost removal acknowledgement, interrupted additions and an interrupted cover. A real disposable account and set are still needed to verify TDLib, server normalization, covers, retention of the public link and resume behavior end to end.
- There is no distributed transaction with Telegram. If creation succeeds but the response is lost before a receipt exists, check the owned sets first. On an ambiguous addition or divergent remote state, the app keeps the draft and stops. It cannot automatically merge the two versions. A lost cover acknowledgement can require setting the same cover again.
- The release workflow runs media tests against the backend inside the packaged app. Developer ID signing, notarization, first launch on macOS 26, Windows installation and upgrades on other machines remain unverified.

## Feature backlog

[Local emoji suggestions #13](https://github.com/7591yj/sticker-smith/issues/13) · [MCP #14](https://github.com/7591yj/sticker-smith/issues/14) · [Discord #15](https://github.com/7591yj/sticker-smith/issues/15) · [WhatsApp #16](https://github.com/7591yj/sticker-smith/issues/16) · [Workspace redesign #17](https://github.com/7591yj/sticker-smith/issues/17)
