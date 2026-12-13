# Sticker Smith • Product and engineering review

12 December 2026 · [main at 4441727](https://github.com/7591yj/sticker-smith/tree/4441727e7cb76969314ee71790c7c1c18e0d87b3) · [Measurements and reproduction](evidence.md) · [Interactive design study](concept.html)

[Follow-up fixes and validation](validation.md)

## Decision

**Keep the project for one focused beta. Redesign the workflow, keep Electron for now, and make publishing an update to an existing pack the test of whether the product deserves to exist.** Hold the current main branch out of distribution until upgrade, import and sync failures are addressed.

A creator has 48 clips on disk. They need to fix the loop on four, tag twelve, replace three in a published pack, and keep the sticker someone added from a phone yesterday. Today they must decide which copy to edit, whether conversion really finished, and what Update will overwrite. The valuable result is a reviewed change to the **same pack and share link**, with every original recoverable.

This also gives the three expansion ideas a common purpose. Suggest emoji locally to cut review time. Let an agent prepare a draft using the same operations as the UI. Generate a different output from the original for each service. Each investment pays off even if the others never ship.

| Decision | Reason |
| --- | --- |
| Build now | Make reading an old library safe, preserve originals, fix import parity, stop unattended destructive reconciliation and cap active previews. |
| Prove next | One project with a local draft, visible destination, reviewable changes, resumable publish and a verified receipt. Include a lightweight emoji assistant. |
| Prototype after that | A local MCP server for draft preparation, and Discord file export. Try WhatsApp handoff with real phones before promising it. |
| Defer | A new native shell, a general video editor, automatic publishing, a hosted media service, a social catalog and universal two-way sync. Each introduces a second product or a substantial maintenance obligation. |

## What exists today

The [latest downloadable prerelease](https://github.com/7591yj/sticker-smith/releases/tag/v0.2.1-beta.1) is dated March 18. Main is 112 commits ahead and still reports that version. The [release workflow](../../.github/workflows/release.yml) and assets cover Linux, macOS and Windows. I examined main on an Apple M2 Pro and compared the release source and artifact metadata. I did not test those packaged binaries or sign into a live account.

The [README](../../README.md) describes a video-first local pack builder. The code now also tries to be a desktop client for editing Telegram packs you already own. Those are different promises.

- **Local work** includes recursive folder import, conversion of common image and video formats to VP9, icon handling, search by original name or emoji, status filters, sorting, range selection, bulk emoji replacement, deletion, folder reveal and export. The release notes describe drag ordering, but the current gallery passes no drag handlers and the renderer does not call the reorder bridge. Sorting the view is different from changing the published order.
- **Connected work** uses a Telegram user session, discovers owned sets, downloads media and tracks remote identity, hashes and positions. New publication and mirror updates are separate paths. Only all-video mirrors are editable. A PNG input becomes video in the normal conversion flow. Native static packs, TGS authoring and custom emoji publishing are outside the current workflow.
- **Distribution** is still experimental. The five installer/archive assets on the latest release showed a combined 37 downloads when inspected, including 29 AppImages. These counts can include repeated or automated downloads. There is no basis here for estimating active users, retention or platform share. Keep Linux in the test matrix. Label the next release distinctly, link directly to its beta, and document actual storage and upgrade behavior.

### Who should use it

| Audience hypothesis | Task and friction | Recommendation |
| --- | --- | --- |
| Returning creator, animator or community pack maintainer | Repeated batches of renders, painstaking emoji entry, occasional fixes from another device, an existing audience using the pack link | Primary. Win on the second visit and on interruption recovery. |
| Artist handing work to a client or community admin | Wants to proof loops, supply correctly named assets and deliver without sharing a login | Support with a local export, contact sheet and manifest. Test whether handoff matters more than direct login. |
| Community admin or automation-heavy creator | Wants the same artwork across services, a folder watched by an agent, reliable reruns | Secondary. Start with a destination preview and explicit draft operations. |
| Someone making one sticker from a photo in a chat | Already has the image and Telegram open on a phone | Recommend the built-in editor. Installation, API credentials and a library are a poor trade here. |
| Collector moving other people's packs between messengers | Needs broad format and service coverage | Existing converters are a better fit. Keep creation and maintenance of owned work as the central use case. |

These are hypotheses drawn from the workflows. Public examples of [one-at-a-time upload frustration](https://www.reddit.com/r/Telegram/comments/1emhh3g) and [stickers appearing as files](https://www.reddit.com/r/Telegram/comments/1riavs6/stickers_not_uploading_properly_and_sending_as/) suggest useful interview questions. They establish neither prevalence nor a diagnosis of Sticker Smith.

## What a creator could use instead

Comparison based on published workflows, API references and project documentation. Third-party feature claims are attributed to their maintainers. I have no comparative latency or success-rate measurements for these products.

| Alternative | Where it wins | What Sticker Smith can offer |
| --- | --- | --- |
| [Telegram's in-chat editor](https://telegram.org/blog/sticker-maker) | Photo cutout, drawing, text, suggested emoji, creating and adding to sets in the chat context. Zero extra setup. | A visible folder-sized batch, filename search and simultaneous edits across selected stickers. Emoji suggestions alone will only reach parity. |
| [Official @Stickers mini app](https://core.telegram.org/stickers) and [in-app management](https://core.telegram.org/api/stickers) | First-party trust, usage statistics, stickers and emoji, multiple media formats and set editing. Telegram's creator page also lists bot commands, while the developer page deprecates the legacy bot editing route. | Batch conversion, offline preparation, local file inspection and a retained revision history if built. Link out for statistics. Avoid depending on chat command automation. |
| [Telegram import API](https://core.telegram.org/import-stickers) and [Weejistick](https://weejistick.com/) | A mobile app can hand an entire set to Telegram. Weejistick advertises on-device crop, loop modes, captions and pack ordering. | Telegram says each import creates a new set. Maintaining the same existing set gives the user-session integration a real purpose. Local processing is already available elsewhere. |
| [Bot API](https://core.telegram.org/bots/api#addstickertoset) and [fStik](https://github.com/LyoSU/fStikBot) | Bots can streamline chat-based creation. fStik advertises co-editing, copying, discovery and multiple sticker types. | Bot API operations such as adding and changing emoji are scoped to sets that bot created. TDLib can [enumerate the user's owned sets](https://core.telegram.org/tdlib/docs/classtd_1_1td__api_1_1get_owned_sticker_sets.html) and [edit their emoji](https://core.telegram.org/tdlib/docs/classtd_1_1td__api_1_1set_sticker_emojis.html). This distinction matters when a creator already has a public pack. |
| [sticker-convert](https://github.com/laggykiller/sticker-convert) and its [Telegram guide](https://github.com/laggykiller/sticker-convert/blob/master/docs/en_US/guide_telegram.md) | Strongest broad substitute. GUI, CLI, many services, compression presets, download and upload, custom emoji, bot and Telethon routes. | The current visual inspector, editable selection and owned-set library form a coherent maintenance surface. Prove it saves work on revisions. User login, conversion and platform count are weak differentiators. |
| [Sticker Forge](https://github.com/annashumate1/Telegram-Sticker-Maker) | Documents folder processing, tracking, automatic framing and bot upload. A much closer substitute for batch video than a generic photo editor. | Review of existing packs, mixed local input, bulk metadata and preservation of remote identity. For footage that needs reframing, Smith currently loses. |
| [vidsticker](https://vidsticker.com/) | Browser access, links, background removal and quick downloads. Its page discloses uploaded media retention for up to seven days. | Local preparation keeps unreleased artwork on the creator's machine before publication. A credible advantage for client work, conditional on transparent storage and agent behavior. |
| [FFmpeg or an editing suite](https://core.telegram.org/stickers/webm-vp9-encoding) followed by official upload | Highest creative control, repeatable scripts, existing tools and no second Telegram login. Often sufficient for expert users. | A single place to see rejected files, emoji, order and update intent. Offer a high-quality export to this workflow even if users decline direct publication. |
| [WhatsApp's own pack features](https://about.fb.com/news/2025/01/introducing-fun-new-ways-to-chat-on-whatsapp/), [Discord server settings](https://support.discord.com/hc/en-us/articles/4402687377815-Tips-for-Sticker-Creators-FAQ) and [Signal Desktop](https://support.signal.org/hc/en-us/articles/360031836512-Stickers) | Native distribution inside the community that will use the artwork. | Reuse a source, chosen trim and reviewed metadata across destinations. Every connector needs to outperform manual file preparation to justify upkeep. |

**A clear advantage today.** A desktop creator can search a folder by source names, select a range of ten clips, apply one emoji list and inspect the output without first uploading those files to a third-party service. A bot tied to its own sets cannot simply inherit arbitrary owned packs. **Open questions.** Can Smith beat a converter plus Telegram on time to publish? Can it preserve every change on a round trip? Will enough creators return to justify maintaining a standalone app?

## The path a user should see

[Open the interactive study](concept.html) and try **Review update** with three suggestions outstanding. Change a suggestion, undo it, accept the rest, and review an addition made on another device. Switch the same project to Discord or WhatsApp. The study uses hand-authored sample artwork and scripted outcomes. It runs offline and writes nothing. It exercises the riskiest decisions in one screen. A production editor still needs multi-emoji entry, motion playback and real job handling.

1. **Start with work.** On first launch show “Drop files or a folder”, “Open a project” and “Connect Telegram”. Offer a sample pack. Afterward reopen the last project with its row visible. The current sidebar defaults to Telegram even when the selected pack is local. In the observed disconnected view it asked me to connect while displaying 60 local items. Replace the two icon-only filters with one searchable library, with source and pending changes on each row.
2. **Make import immediately useful.** Populate rows as files are discovered. Show original names, grouping, duplicates, skipped file reasons and reversible defaults. Keep originals immutable. A progress row says “18 of 48 converted · 2 need attention” with pause, cancel and retry failed. A long clip asks which three seconds to keep. Preview the crop, loop seam, first frame, alpha on light and dark and legibility at chat size.
3. **Review exceptions.** Show a still contact sheet. Play one on hover, focus or Space and pin playback in the inspector. Use contain sizing so a wide sticker is visible in full. Replace the empty inspector with the next unresolved item. Put “Needs review” ahead of a wall of zero-count badges. Keep search, selection, range and select-all. Add arrow navigation, accessible names, focus indication, reduced motion, undo and a compact inspector drawer below desktop widths.
4. **Tag and order without losing context.** Keep a searchable full picker alongside three suggested choices. Support 1–3 to choose, Enter to accept and advance, skip and undo. Bulk actions explicitly offer “Add”, “Replace” or “Only fill empty”. Show which tags would disappear. Enable drag and keyboard move only in manual order, with a visible explanation when a search or sort masks positions. Separate the pack cover from the set membership count.
5. **Choose the destination.** Export is a first-class option while signed out. Show an example folder with stable friendly filenames, emoji and order manifest, cover and validation report. A direct Telegram connection explains why the current API ID, hash, phone, code and optional two-step password are requested, what is stored and how to disconnect. Keep local work possible without credentials. Avoid silent plaintext persistence. Offer session-only access or stay in export mode if protected storage is unavailable.
6. **Review changes before sending.** Use “Publish new pack” for a new destination, “Review update” for a linked one. Name the account, pack, link, additions, replacements, emoji changes, moves and removals. Compare last verified, current remote and draft. Preserve remote additions by default and require an explicit choice for conflicting edits. Show a receipt with a share link and verified counts. The same project stays selected.
7. **Make recovery a normal state.** If 13 of 30 changes succeeded, say exactly that. Offer “Check Telegram and resume” and “Keep draft”. If the user logs out, explain which cache is discarded and retain unpublished work separately. Never imply that local undo can recall a change already visible in someone else's chat.

### Release blockers and priorities

The [engineering appendix](evidence.md) records reproduction steps, evidence type, file links and acceptance checks. These problems are independent of the visual design.

| Priority | Failure someone will encounter | First fix |
| --- | --- | --- |
| P0 | A single version 3 pack can prevent the entire library from loading. | Read legacy versions, migrate a copy, isolate unknown records and show a recovery screen. Never delete directories while listing. |
| P0 | Folder-as-pack can produce PNG and MP4 bytes under WebM filenames. A path and an emoji can look ready even when media is missing. | One ingest pipeline, original plus derived files, validated outputs only, separate transfer and publication state. |
| P0 | Refresh, logout or a short inventory can discard local edits. Update can remove a sticker added elsewhere. | Suspend destructive cleanup. Keep local drafts independent, require explicit deletion intent and recheck the remote version before applying. |
| P0 for direct publish | An interrupted first upload can create a partial remote set without a usable resume point. | Save identity immediately, checkpoint each operation and compare remote state before retry. Disable direct writes in a beta until this works. |
| P1 | A full gallery constantly decodes video. Switching packs becomes slower with library size. Progress can lose its denominator. | Still previews, bounded playback, indexed reads, job-scoped progress and targeted updates. |
| P1 | Two copies, manual refresh, hidden export, unclear delete scope and API setup obscure the next action. | Combine the project view, distinguish local removal from remote intent and surface offline export. |

## How far to rebuild

**Keep the shell and change the parts that determine correctness and perceived speed.** In the 120-sticker experiment the same React layout with precomputed stills used about 193 MiB of renderer working set versus 877 MiB, and 0.064 versus 4.72 CPU-seconds in three seconds at rest. Median time to mount the grid was 424 versus 418 ms. This isolates a large steady-state cost. It provides no evidence of a startup win. The experiment excludes generating the posters and playing the focused item. [Full results and controls](evidence.md#gallery-experiment).

Two other waits need their own fixes. In a library of 250 packs, the first ID took 0.8 ms to fetch and the last took 55.7 ms at the median. A 12-clip conversion took 97 seconds with one worker and 68 with two at the median, with high variability. Index pack lookups, reuse valid renditions and test a bounded worker pool while measuring UI responsiveness. [Library test](evidence.md#library-experiment) and [conversion trial](evidence.md#conversion-experiment).

| Layer | Current design | Proposed boundary |
| --- | --- | --- |
| Desktop | Electron 42, React 19, MUI 7, Emotion, Vite, TypeScript, preload IPC, Tailwind plugin | Retain window, native file dialogs, packaging and IPC. Rebuild the workspace screen around task state. Preserve useful selection behavior. One playback controller, small per-item subscriptions and job progress outside the grid. |
| Domain | pnpm workspace, shared Zod schemas and types, logic spread over hooks and main services | Put validated commands, read models and a pure change planner behind one application service. UI, CLI tests and MCP call it. No second writer to pack files. |
| Persistence | One strict JSON file per pack, backups, local files, per-pack mutation queue | First build an ID-to-path index and cached summaries. Give media stable IDs and immutable sources. Serialize all writers, refresh under lock and stage outputs. If multi-project search, crash recovery and job journaling demand transactions, move metadata to SQLite with a tested importer and portable export. Keep media on disk. |
| Media | Python submodule via JSON lines, PyInstaller, FFmpeg and ffprobe | Retain the process boundary. Model work as probe, poster, encode, validate, commit. Deduplicate by source hash, edit recipe, target profile and encoder version. Bypass re-encode for verified conforming inputs without edits. Retry from source. |
| Services | TDLib through tdl and prebuilt-tdlib, owned mirrors, OS storage with fallback | Keep the user-account adapter. Separate connection, inventory, draft and last verified snapshot. Expose per-target capabilities and limitations. One planner and one receipt format. |

**One project, multiple destinations.** Persist the source hash and path, trim, crop, intended order, user-approved emoji, aliases, cover and attribution. Each destination owns its account or server, remote IDs, last verified state, overrides and export history. Generated files are disposable only when a real source exists. An old WebM-only item is a preserved master of limited quality. Never imply that the original can be recovered from it.

When a destination is linked, store a verified base snapshot. Compare it with today's remote state and the intended draft by stable ID. If the base contained A and B, the draft changes A and the phone adds C, the plan keeps B and C and changes only A. If both edited A's emoji, show both sets and offer a merge. A deletion requires an explicit record of intent against a known base. Block missing IDs, incomplete inventory and unexplained remote replacements. Recheck before applying, journal results and verify again after writes. Remote calls cannot be assumed atomic.

| Option | What it solves | Cost and decision |
| --- | --- | --- |
| Repair the current screens alone | Fast relief for gallery load, upgrade and import | Necessary start. Still leaves two editable copies and weak publication guarantees. |
| Replace the workspace incrementally over the same services | Can validate one workflow at a time and keep the conversion and account integration working | Recommended. Start with the read-only contact sheet, then local drafts, then remote plans. Back out a screen without downgrading stored data. |
| Tauri, native UI or a new web stack | Could improve startup footprint, packaging or OS integration | Reopens cross-platform WebM/alpha playback, media bridging, native TDLib, signing and storage work. It would inherit the same conversion and sync problems. Consider a time-boxed shell comparison only if a profiled, still-first build misses agreed cold-start or idle budgets on representative machines. Use identical files, playback policy and tasks. |
| Headless converter plus companion UI | Lower upkeep if most users only want files or agents do the work | Preferred fallback if the linked-update experiment fails. Retain batch tagging and a reviewable manifest. A general converter duplicating sticker-convert has little justification. |

## Three bets, in sequence

### 1. Preselect emoji locally

A useful first release can work without shipping model weights. Read the original filename, folder aliases and existing approved labels. Split creator naming conventions such as `happy_cry_03`, consult the [existing Unicode catalog](../../packages/shared/src/emojiCatalog.ts) and the creator's own mapping of phrases to reactions. Exact copies can reuse a prior **suggestion**. Preserve all explicit assignments and all tags read from the service. Allow per-pack rules such as “for this character, the teacup means awkward silence”.

Then compare that baseline against an optional local image/text model. [SigLIP 2](https://huggingface.co/google/siglip2-base-patch16-224) is a plausible evaluation reference for zero-shot classification. Its published tasks do not establish sticker accuracy, download suitability or latency on this hardware. Benchmark a small quantized alternative before bundling anything.

- Sample three useful frames from the chosen trim, skip blank frames, composite transparent artwork against light and dark and compare with short reaction phrases. Rank reactions such as “relieved”, “celebrating” and “awkward laugh”, then map to valid emoji. A depicted dog is often less useful than the reaction it conveys. Motion, sarcasm, inside jokes and text-heavy memes are explicit abstention cases.
- Compute once per source, edit and model version in a low-priority worker. Pause for playback or a saturated encode queue. The editor works with the model disabled or missing. Keep feedback local and resettable. Avoid sending samples to a hosted model by default.
- Keep suggestions separate from assigned tags. Show the top three and a plain reason. A high-confidence first choice can be preselected. The creator confirms or changes it. Allow “accept suggested for empty items” with a review count and one undo. Never submit ambiguous guesses automatically.
- Test on at least 300 creator-approved samples with a holdout split by creator and pack. Compare manual entry, filename/history and vision-assisted review in randomized order. Record active seconds per accepted sticker, top-three acceptability, changes after acceptance, abstention rate, peak memory and impact on UI responsiveness. Suggested gate for a model download is at least **25% less review time than the lightweight baseline**, no increase in corrections and no material UI regression. If the baseline wins, ship it alone.

### 2. Make MCP a way to prepare work

An existing [sticker MCP project](https://github.com/yanyan1115/telegram-sticker-mcp) already demonstrates agent-side download and preview. Smith's valuable job would be more specific. “Prepare this week's renders, reuse the tags I approved, show me only ambiguous choices, and prepare the update to Orbit Club.”

Start with an opt-in local [stdio transport](https://modelcontextprotocol.io/specification/latest/basic/transports) over the same service as the desktop. A small bridge connects to the running app or an exclusive headless owner. Keep one writer. Use a user-chosen project and import directory. Return compact structured results by default. A local MCP server can still return data to an externally hosted agent, so media previews and identifying paths should be explicit choices.

| Proposed call | Useful result | Boundary |
| --- | --- | --- |
| `list_projects`, `inspect_pack` | Project IDs, version, item counts and issues | Only permitted projects. No account material. |
| `stage_import`, `get_job`, `cancel_job` | Deduplicated draft, per-item outcomes and retryable failures | Use an approved folder handle, destination profile and request ID. A repeated request returns the original job. |
| `suggest_emojis`, `edit_draft` | Ranked suggestions or reversible edits against an expected revision | Reject stale revisions and preserve manual tags by default. |
| `validate_pack`, `plan_release` | Blockers, remote changes and exact operations with a plan ID | Read-only with respect to the destination. Mark plans based on stale or incomplete inventories. |
| `request_review`, `get_receipt` | Open the app at the exact diff and report verified results afterward | The agent cannot approve its own plan. In the first release the app performs all remote writes. |

Later, permit an agent to execute an already approved plan if users need unattended completion. Bind approval to the exact project revision, account, destination, remote snapshot and operation list. Invalidate on drift, expire approvals, keep deletion separately visible, and stop on uncertain responses. Follow [MCP's human review guidance](https://modelcontextprotocol.io/specification/latest/server/tools). Do not expose unrestricted file access, shell commands or a generic TDLib passthrough. A short CLI that can replay a plan is the cheapest integration test. If creators never repeat a workflow, keep the CLI and skip maintaining another interface.

### 3. Publish or export to other services

**Ship service-specific proofs before service-specific accounts.** An asset can be ready for one target and blocked for another. Separate `validate`, `export`, `handoff`, `publish` and `update` capabilities. Never label a local file export “Published”.

| Destination | Contract and product consequence | Smallest useful release |
| --- | --- | --- |
| [Telegram video](https://core.telegram.org/stickers/webm-vp9-encoding) | VP9 WebM, no audio, at most 3 seconds and 30 fps, one edge exactly 512, other at most 512, target 256 KB or smaller. Loop quality is a creative check. [TDLib input stickers](https://core.telegram.org/tdlib/docs/classtd_1_1td__api_1_1input_sticker.html) take 1–20 emoji. | Validated export plus updates to the same owned video set. Consider [static WebP or PNG](https://core.telegram.org/stickers) next if unsupported packs dominate user libraries. TGS and custom emoji have separate rules. |
| [Discord guild stickers](https://docs.discord.com/developers/resources/sticker) | Server-scoped stickers with names, tags, permissions and available slots. API accepts PNG, APNG, GIF or Lottie JSON up to 512 KiB. [Creator guidance](https://support.discord.com/hc/en-us/articles/4402687377815-Tips-for-Sticker-Creators-FAQ) specifies 320 × 320. The modify endpoint edits metadata. Treat replacing artwork as a distinct, potentially destructive action. | Export PNG/APNG with names and tags for manual server upload. Then test a connector with guild selection, permission and slot checks, and explicit item selection when only five slots are free. Preserve the existing artifact until a replacement is confirmed. |
| [WhatsApp third-party packs](https://github.com/WhatsApp/stickers) | The [Android guide](https://github.com/WhatsApp/stickers/blob/main/Android/README.md) specifies 3–30 per pack, static and animated separate, transparent 512 × 512 WebP, 100/500 KB respectively, a 96 × 96 tray image and up to three emoji. Animated duration at most 10 seconds. Mobile user action is part of the documented path. | Generate validated groups and metadata. Rebalance 31 animations into 28 + 3 instead of 30 + 1. Test actual handoff with one compatible Android and one iOS flow before advertising support. Budget a companion or partner integration only if this is a repeated need. |
| [Signal](https://support.signal.org/hc/en-us/articles/360031836512-Stickers) and others | Existing first-party tools provide a reference path. More destinations multiply tests and format maintenance. | Start with portable originals, metadata and a contact sheet. Add another profile only for observed repeat work. |

**Cross-service test case.** A 6-second wide video should keep its master, use the creator's selected 3 seconds for Telegram, allow a longer WhatsApp rendition if it fits, and generate a padded Discord version. Choosing a fourth emoji must leave Telegram intact and ask which three travel to WhatsApp. A pack cover must never silently remove a sticker. Re-export with no changes should reuse prior artifacts.

## Investment plan and stopping rule

These experiments and acceptance criteria are proposals. Demand remains unmeasured. Run discovery alongside the integrity fixes. A small solo project should stop after any stage that fails its gate.

| Stage | Deliverable | Gate to continue |
| --- | --- | --- |
| 0 · protect existing work | Test the beta migration, stage originals, unify imports, isolate unsafe refresh and deletion, disable unsafe remote writes. | Old and new projects coexist, bad records are recoverable, a simulated interruption loses zero drafts, and both import commands produce probe-verified assets. |
| 1 · make local work fast | Poster cache, one active preview, indexed reads, truthful progress, failed-item retry and portable export. | On the reference fixture, ≤250 MiB renderer at 120 stills and <0.25 CPU-seconds per three idle seconds. Measure visible p95 selection below 100 ms, last-pack read below 10 ms at 250 packs and first useful preview below one second on defined reference hardware. Repeat on a less powerful Linux machine. |
| 2 · prove the second visit | New workspace, linked destination, change review, interrupted-publish recovery and filename-assisted emoji entry. | A test creator publishes once, changes three stickers elsewhere and locally, then resumes an interrupted update without duplicates, unintended removal or a new link. Verify in an authorized disposable account before rolling out. |
| 3 · expand selectively | Compare local vision with the baseline. Pilot draft MCP with repeat users. Test Discord export and WhatsApp handoff. | Pick the single improvement that removes the most observed repeated work. No connector ships on export screenshots alone. |

**Validation study.** Recruit eight people who actually shipped and revised a pack recently, including two who already use a converter and two who publish across services. Watch each do the same representative tasks with their normal workflow and Smith, counterbalancing order. Use their own permitted media or a common set with a long clip, duplicate, bad file, multilingual names and a remote-only addition. Separate active work, waiting, connection abandonment, corrections and mistakes. Ask them to come back for a real revision within four weeks. Collect task outcomes by consent, without storing artwork.

- **Continue the full product** if at least five of eight complete a second revision unassisted, median active time drops at least 30% versus their own workflow and there are zero unintended remote changes or lost drafts. Use this small pilot to decide what to fund next. It cannot establish market size.
- **Narrow to local tooling** if people value tagging and export but reject account setup or rarely update the same set. Ship a batch compiler, CLI and optional review surface. Package the resulting files for official tools.
- **Stop or contribute upstream** if creators prefer sticker-convert plus native publishing even after the local workflow is fast, or maintaining client integrations costs more than the recurring time saved. An excellent personal tool can still justify a low-maintenance release.

The next demonstration should be one person revising a real pack twice with the same link. A new framework, model or connector earns its place by making that demonstration faster or safer.
