# Evidence and release checks

[Product decision](README.md) · [Raw runs](measurements.csv) · [macOS benchmark](measure.cjs)

## Follow-up

The findings below describe the upstream snapshot before the fixes. See
[implementation and validation](validation.md) for the updated behavior.
The unflagged gallery command requires the original build at `4441727`.

## Scope

- Git fetch and fast-forward check on 12 December 2026 found the worktree at `origin/main`, `4441727e7cb76969314ee71790c7c1c18e0d87b3`. The converter is pinned at [263f5bd](https://github.com/7591yj/tg-webm-converter/tree/263f5bdf9e5279626f665b064c8c6145116a9a26). The [release history](https://github.com/7591yj/sticker-smith/releases) and [beta source](https://github.com/7591yj/sticker-smith/tree/v0.2.1-beta.1) were checked separately.
- M2 Pro, macOS arm64, project Nix shell, Node 24.14.1, pnpm 10.12.1, FFmpeg 8.0.1, Electron 42.2.0. Frozen install, `pnpm build`, `pnpm test` (13 shared and 71 desktop), `pnpm lint` and `pnpm test:python` (41 passed) succeeded. Lint includes three of the Python tests. These are existing suites.
- Production JavaScript was run in the local Electron runtime, with temporary library and user data, generated files, Telegram IPC stubbed and a fixed folder chooser for import tests. Remote experiments used isolated service functions with in-memory fakes. No real account, remote mutation, user library, packaged startup, user telemetry, human usability test or live competitor benchmark was involved.
- **Observed** means a local run or a direct measurement. **Simulated** means real project logic with fake inputs or responses. **Inspection** means reachable code or a risk inferred from it. **Targets** are proposed pass criteria. This is a desktop workload. Browser field vitals, end-to-end interaction latency and an interactive DevTools trace were not collected. Timings below must not be interpreted as those metrics.

## Gallery experiment

**Question.** How much does the idle sticker wall cost if the shell, layout, metadata, process model and sticker count stay fixed?

| Stickers | Running videos | Renderer MiB, current → still | CPU seconds per 3 s, current → still | Grid mount ms, current → still |
| ---: | ---: | ---: | ---: | ---: |
| 12 | 12 → 0 | 242 → 156 | 1.139 → 0.022 | 345 → 361 |
| 60 | 60 → 0 | 555 → 176 | 3.234 → 0.057 | 375 → 388 |
| 120 | 120 → 0 | 877 → 193 | 4.722 → 0.064 | 418 → 424 |

Each entry is the median of three fresh processes per condition. The 120-item condition kept 1,839 DOM elements in both builds. The median increase in the sum of video frame counters over three seconds was 10,288 with autoplay. All 120 video elements reported playing with data. Still frames removed continuous playback and much of the memory burden. They did not improve the measured time to mount. At 120 items about **684 MiB** of renderer working set separated the two conditions.

### How to repeat

From the repository root on macOS with dependencies and the pinned converter checked out, run in the Nix shell.

```sh
pnpm install --frozen-lockfile
pnpm build
node docs/product-review/measure.cjs 3
```

The script reproduces the gallery experiment only. It creates disposable copies of the build and a temporary home per case, substitutes a disconnected state for Telegram IPC, and removes the temporary directory on exit. It expects this snapshot's generated video component and stops if it cannot match it. A single repeat of all six cases verified the cleaned-up script. That smoke run is excluded from the original 18 rows.

- The fixture is a generated 512 × 288, 30 fps, three-second VP9 WebM copied to distinct paths. Each still is the first frame written as a 144-pixel-wide WebP. Both are already on disk. The comparison changes only the preview tag in a copied build. There are no pack thumbnails, selected items or active jobs. It estimates the upper bound of the playback savings, excluding poster generation, cache misses, hover and inspector playback.
- A hidden 1280 × 800 Electron window with background throttling disabled runs each case. After the grid mounts, wait 1.4 s, then sample three seconds. CPU is the change in summed Electron process cumulative CPU time. Multiple cores can exceed three CPU-seconds. Memory is the renderer process working set in KiB divided by 1,024, sampled at the end. It excludes other processes and does not measure unique physical RAM. Mount starts before loading the main bundle and ends when the expected preview elements exist. It excludes initial process launch and final media readiness.
- The sample is small and the run order alternated current then still. Synthetic copies and hidden rendering differ from foreground use. Electron logged macOS sandbox-extension and occasional GPU shared-image warnings. I checked preview counts, frame counters and captured output. Absolute timings, frame pacing and memory still need independent foreground measurement. The order of magnitude and the element counts support prioritizing playback.

**Why it happens.** [StickerBrowser](../../apps/desktop/src/renderer/components/stickerList/StickerBrowser.tsx) mounts every matching card. [FilePreview](../../apps/desktop/src/renderer/components/fileBrowser/filePreview.tsx) requests muted autoplay, looping and cover cropping. The [inspector](../../apps/desktop/src/renderer/components/stickerList/StickerInspectorPreview.tsx) can mount four more. The [preview handler](../../apps/desktop/src/main/index.ts) supports byte ranges and sets `no-store`. Range support helps seeking but does not bound decoding.

**Implementation order.** Cache small stills by media hash and poster recipe. Use lazy images, fixed dimensions and contain sizing. Mount a single video for hover or keyboard focus after a short dwell, with a second only for pinned inspection. Release sources offscreen and when hidden. Honor reduced motion. Cache immutable content-addressed previews only. Keep old and new versions visually distinct after a replacement. Profile selection with stable props and item-level subscriptions. Add virtualization if layout or scrolling still misses budget. It is unnecessary to prove the first improvement.

## Library experiment

**Observed.** The same isolated app made sequential calls through the production preload bridge with 60 metadata entries per pack. Generated directories were named `p000` onwards. One warm-up, then 21 calls per case, no active gallery. The table shows median and nearest-rank p95 milliseconds. These tests read metadata only.

| Packs | First ID | Last ID | List all |
| ---: | ---: | ---: | ---: |
| 1 | 1.4 / 3.2 | 1.0 / 1.2 | 0.7 / 0.8 |
| 25 | 0.7 / 0.9 | 6.3 / 7.4 | 4.0 / 5.2 |
| 100 | 0.8 / 1.6 | 22.2 / 23.7 | 13.8 / 16.2 |
| 250 | 0.8 / 0.9 | 55.7 / 57.5 | 35.3 / 47.6 |

[PackRepository](../../apps/desktop/src/main/services/pack/repository.ts) locates an ID by reading, parsing and validating records in directory order until it finds a match. Listing reads entire records concurrently. [Telegram events](../../apps/desktop/src/renderer/hooks/telegram/events.ts) refresh the full list on pack lifecycle changes and request full selected details on download progress. [Owned set retrieval](../../apps/desktop/src/main/services/telegram/tdlib/stickers.ts) fetches full sets sequentially, [sync](../../apps/desktop/src/main/services/telegram/sync/service.ts) downloads media and the [downloader](../../apps/desktop/src/main/services/telegram/sync/mediaDownloader.ts) iterates items. A single warm read alone understates the repeated work. Actual network delays were not measured.

**Fix and verify.** Build a recoverable index at startup. Read known IDs directly, coalesce simultaneous reads, invalidate only affected summaries and reconcile external changes in the background. Treat progress as transient state keyed by job and item. Persist terminal state or bounded checkpoints. Allow a selected pack to load before fetching all owned media. Test a burst of 100 progress messages. It should cause zero full inventory reads, at most one final detail refresh, and no selection change if the user switches packs.

## Release gate tests

### 1. Open a mixed-version library

**Observed.** I added one empty local pack matching the [beta creator](https://github.com/7591yj/sticker-smith/blob/v0.2.1-beta.1/apps/desktop/src/main/services/libraryService.ts) to two valid current packs. `packs.list` rejected with “Invalid literal value, expected 4” and unrecognized `iconAssetId`, `assets` and `outputs`. The [schema](../../packages/shared/src/schema/base.ts) accepts only version 4. [Repository recovery](../../apps/desktop/src/main/services/pack/repository.ts) handles syntax and missing-path cases differently from schema errors. It can recursively remove a directory named with the `telegram-` prefix on a missing or malformed record. This is distinct from the version error. The old file was not deleted in the mixed-version experiment.

**Pass when** version 3, a version 4 local pack, a mirror, a broken JSON file and a future schema coexist. Healthy packs open. Unsupported items appear in recovery with the original directories intact. A migration copies first, matches old outputs by asset ID and mode, preserves sources, order, emoji, icon and links, and records missing outputs as repairable. Repeating after a simulated crash is safe. Verify a rollback on the copied library. For previous versions, either support the older reader or explain how to recover them.

### 2. Import identical files both ways

**Observed.** With a 512 × 288 PNG and a 3-second H.264 MP4, I invoked the two IPC sequences used by the UI and examined the actual returned paths with ffprobe.

| Input | Sidebar “Import folder as new pack” | Existing pack “Add Folder” followed by conversion |
| --- | --- | --- |
| PNG | PNG, 29,477 bytes, named `.webm` | VP9 WebM, 7,961 bytes, 0.033 s |
| MP4 | H.264 in MP4, 148,386 bytes, named `.webm` | VP9 WebM, 84,657 bytes, 3.000 s |

Both paths recorded transfer state `ready`. Untagged items still appear incomplete in the UI. [Sidebar creation](../../apps/desktop/src/main/ipc.ts) calls [importStickerFile](../../apps/desktop/src/main/services/library/helpers.ts) and returns. [In-pack import](../../apps/desktop/src/renderer/components/packPanel/usePackPanelActions.ts) also calls the converter. [Conversion tasks](../../apps/desktop/src/main/services/converter/conversionTasks.ts) normally use the same working copy for source and output. The [in-place guard](https://github.com/7591yj/tg-webm-converter/blob/263f5bdf9e5279626f665b064c8c6145116a9a26/src/tg_webm_converter/converter.py) safely stages a temporary file, then replaces the library copy on success. The user's external original is untouched. There is no independent managed master as described in the README. The converter can also warn after a still-oversized retry and report success. [Export](../../apps/desktop/src/main/services/shellService.ts) recursively copies the output folder.

**Pass when** all entry points produce equivalent probed media, fail closed on invalid output and preserve every original. Validate container, codec, dimensions, duration, fps, byte limit, absence of audio and decodability against [Telegram's requirements](https://core.telegram.org/stickers/webm-vp9-encoding). Inspect transparency and loop quality separately. Include corrupt, long, oversized, wide, transparent, duplicate, already conforming, cancelled and unsupported files. Generate exports from validated members only. Check for editor leftovers and abandoned cover files. Offer repair of existing mislabeled files from preserved bytes.

### 3. Protect drafts through sync, restart, logout and failed updates

**Inspection and simulation.** Manual refresh in [App](../../apps/desktop/src/renderer/App.tsx) checks pending edits. [Automatic sync](../../apps/desktop/src/renderer/hooks/telegram/autoSync.ts) invokes the sync action directly on connection. [Failure recovery](../../apps/desktop/src/main/services/telegram/pack/updateMetadata.ts) can also sync all owned packs. In a direct [record builder](../../apps/desktop/src/main/services/telegram/mirror/store/recordBuilder.ts) test the old mirror had an edited emoji and a new local-only sticker. Applying the original remote snapshot restored the server emoji and omitted the added sticker from the rebuilt record. The experiment checked membership only. Physical files were outside its scope. [Logout](../../apps/desktop/src/main/services/telegram/auth/actions.ts) explicitly removes all Telegram mirror directories. [Local pack deletion](../../apps/desktop/src/main/services/library/service.ts) is recursive too.

**Pass when** automatic refresh only updates a separate remote snapshot. Drafts survive offline restart, logout, a partial update and account switching without leaking work across accounts. Offer local archive or discard with a clear count. Distinguish “Remove download”, “Delete local project” and “Remove from Telegram”. Give local deletion a recoverable trash period.

### 4. Never infer deletion from an incomplete comparison

**Simulated.** [TDLib permits a page smaller than the requested limit](https://core.telegram.org/tdlib/docs/classtd_1_1td__api_1_1get_owned_sticker_sets.html). [The current pagination](../../apps/desktop/src/main/services/telegram/tdlib/stickers.ts) treats a short page as terminal. With one set returned and a different existing mirror in the fake library, [owned sync](../../apps/desktop/src/main/services/telegram/sync/ownedPackSync.ts) issued a local delete without a second inventory call. Separately, supplying remote A and B but only local A to [the deletion step](https://github.com/7591yj/sticker-smith/blob/4441727/apps/desktop/src/main/services/telegram/pack/updateMutations.ts) requested removal of B. There is no evidence in that input that the user ever saw B. No Telegram item was actually removed.

**Pass when** short, repeated, malformed and interrupted pages cannot trigger deletion. Verify continuation with stable IDs and forward progress. Treat uncertain inventory as incomplete. Detach missing mirrors only after confirmation and retain drafts. A remote addition, deletion or identity change should trigger a new comparison. Only an explicitly deleted, previously verified ID can appear in the removal plan.

### 5. Preserve emoji and distinguish missing media

**Simulated.** [TDLib's sticker set](https://core.telegram.org/tdlib/docs/classtd_1_1td__api_1_1sticker_set.html) has a list of emoji lists aligned to its stickers. The [mapper](../../apps/desktop/src/main/services/telegram/tdlib/stickerMapping.ts) reads each sticker's fixed emoji. A fixture with fixed 🙂 and set-level [🙂, 🙃] yielded only 🙂. The [status function](../../apps/desktop/src/renderer/components/stickerList/stickerStatus.ts) called a missing item “synced” given a constructed absolute path, matching null hashes, one emoji and matching order.

**Pass when** a two-emoji set round-trips unchanged, including compound emoji and variation selectors. Validate against the bundled TDLib version and use the fixed emoji as fallback. Separate local availability, output validation, tag completeness and remote differences. A media-free metadata edit may be possible if the operation explicitly supports it. A missing file never passes an upload check.

### 6. Resume publication from the first acknowledged write

**Simulated.** With two valid files, a fake client acknowledged set creation and failed the following add. The observed sequence was `publish_started → checkStickerSetName → createNewStickerSet → addStickerToSet → publish_failed`. The [adapter](../../apps/desktop/src/main/services/telegram/tdlib/stickers.ts) returns the created ID only after all adds. The [publisher](../../apps/desktop/src/main/services/telegram/pack/publisher.ts) could not use its ID-based recovery branch. In the [updater](../../apps/desktop/src/main/services/telegram/pack/updater.ts), title and ordering changes can run before all per-item emoji and file checks. There are also two overlapping validation implementations in [mutationUtils](https://github.com/7591yj/sticker-smith/blob/4441727/apps/desktop/src/main/services/telegram/pack/mutationUtils.ts) and [updateStickers](../../apps/desktop/src/main/services/telegram/pack/updateStickers.ts).

**Pass when** validation of the whole plan precedes any mutation. Journal the remote set ID before adding item two. Simulate losing the response after a successful write, a mid-batch error and an icon failure. Re-read the affected set, compare each planned change, retry only unconfirmed work and retain the draft. Report partial success accurately. A second execution of a confirmed plan issues zero writes.

### 7. Make progress truthful and bound concurrency

**Inspection.** [The event hook](../../apps/desktop/src/renderer/hooks/useConversionState.ts) retains the latest 50 events. [The progress component](../../apps/desktop/src/renderer/components/ConversionStatus.tsx) finds the total from `job_started` in that window and counts outcomes without filtering by job. With a start and two events per item, completion 25 displaces the start. The UI can lose the denominator or mix successive jobs. [Conversion completion](../../apps/desktop/src/main/services/library/service.ts) also performs a read-modify-write outside the normal pack mutation queue. [The Python driver](https://github.com/7591yj/tg-webm-converter/blob/263f5bdf9e5279626f665b064c8c6145116a9a26/src/tg_webm_converter/gui_api.py) runs tasks serially.

**Pass when** totals are monotonic through 120 files, subsequent jobs start at zero, a stopped worker cannot leave a permanent spinner, skipped files have names and reasons, and late results cannot switch the selected pack. Concurrent emoji edits and conversion results both survive. Maintain keyed job state independent of an optional bounded event log. Prioritize preview work, limit simultaneous encodes and checkpoint results through a single writer.

## Conversion experiment

**Observed, exploratory.** I submitted 12 tasks using the same generated 512 × 288 H.264, 30 fps, 3-second MP4 to the pinned Python GUI entry point. The comparison split those tasks between two concurrent Python processes, six tasks each, writing to separate output directories. It excludes Electron, the pack writer and transfer to Telegram. All 72 resulting files had a single VP9 stream, width 512, duration at most 3 seconds and size at most 256 KiB in ffprobe.

| Pair | One worker, seconds | Two workers, seconds | Run order |
| --- | ---: | ---: | --- |
| 1 | 57.0 | 31.7 | One then two |
| 2 | 143.9 | 84.8 | Two then one |
| 3 | 97.4 | 68.2 | One then two |

The median elapsed time fell from 97.4 to 68.2 seconds. Variation within each configuration was larger than the difference between medians. The machine was shared with other work, including a separate benchmark smoke run during part of the experiment. Thermal state, power mode and other load were uncontrolled. Treat two workers as a candidate for a controlled trial. This is insufficient evidence to choose a universal worker count. A single slow clip does not benefit from a second queue worker.

**Next test.** Use repeated and unique clips, already-conforming WebM, transparent loops and large high-motion files. Hold power mode and background workload constant. Alternate one and two workers. Measure wall time, time to first playable result, responsiveness during work, energy, output size, validation success and visual quality. First eliminate repeated encodes and retain the source. Then compare presets and bounded concurrency with a reserved interactive budget. A fast export with a visibly damaged loop is a failure.

## Before shipping a beta

Run a real packaged smoke test on Linux, Windows and macOS. Include a protected-storage-unavailable case, a non-Latin project name, small window, keyboard-only navigation, no network, reconnect, interrupted job, version upgrade and restart. Confirm the application never opens a real user library in test mode. The [settings service](../../apps/desktop/src/main/services/settingsService.ts) derives its data directory from the OS home. `STICKER_SMITH_ROOT` is for [backend discovery](../../apps/desktop/src/main/services/converter/backendResolver.ts), so setting it alone does not isolate a library. The [fallback store](../../apps/desktop/src/main/services/telegram/secrets/fallbackStore.ts) has a plaintext write path. Surface the storage decision before connection and make it possible to remain entirely local.

Use a deliberately disposable, authorized Telegram set to test multi-emoji round trips, existing-link preservation and recovery after an ambiguous write. Capture the final IDs, tags, cover and order against the intended plan. Local simulations are useful regression fixtures. They cannot establish how a deployed service will respond.
