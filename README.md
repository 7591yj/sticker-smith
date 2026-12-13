<h1 align="center">
 Sticker Smith
</h1>

<p align="center">
   Create, review and update Telegram video stickers
</p>

<p align="center">
  <a href="https://github.com/7591yj/sticker-smith/releases/latest">
    <img src="https://img.shields.io/github/v/release/7591yj/sticker-smith?display_name=tag" alt="Latest Release" />
  </a>
</p>

Sticker Smith is an Electron desktop app for building Telegram sticker packs
from local image and video assets and converting them to WebM.

## Working with packs

1. Use **New pack** to choose files, import a folder or start with an empty pack. For an existing Telegram video pack, connect your account and import your packs. The sidebar groups linked packs under **Telegram** and unpublished packs under **Local drafts**. Star a pack to keep it at the top of its group. The app remembers stars and the last open pack on this computer.
2. Press Command or Ctrl + K to find a pack by name or paste its Telegram link. Press Enter to open the first match. Select a sticker in the grid to preview its loop in the inspector. The background swatches help check transparency. Use **Trim video** to preview and apply a 0.1–3 second loop from the original. Shift-click selects a range. Use Ctrl or Command to pick individual stickers. Arrow keys move the selection and Shift extends it.
3. Click **+ Emoji** or replace emoji for a selection. Select **Incomplete** to find missing tags or media. Clear filters and use **Pack order** to drag stickers or move them with Alt and the arrow keys. **Undo** covers up to 20 edits per pack in this session, including emoji changes, reordering, deletion, pack renames and title changes. Background sticker conversion preserves history. Importing more files, changing a cover or synchronizing a pack can clear it. Removed media can still occupy disk space.
4. **Export WebM** saves validated copies offline. Folder and numbering preferences belong to this project. **Open on phone** displays a QR code for the published version. Neither action sends draft changes to Telegram.
5. **Review for Telegram** lets you set a separate Telegram title and choose the initial link. After publishing, **Review update** compares the local project, last verified version and live Telegram pack. Resolve phone edits individually and apply your choices to the draft. Check the result before choosing **Update this link**. The receipt shows the verified link. A later review checks for changes again.

### Reviewing and recovering uploads

The first publish review shows file sizes and emoji. Click the emoji next to a sticker to edit it before sending. **Show first affected sticker** opens the grid on a problem, and the **Too large** filter finds other files over their limit.

If an upload stops, open **Resume upload** on the original pack. Sign in with the same account. Sticker Smith checks what reached Telegram before retrying. For an interrupted first publish, **Check and unlock draft** returns to editing only if Telegram confirms that the link is unused. If the link already exists, resume the original upload to finish verification.

For updates, resolve any phone conflicts in the draft first. **Send on update** marks changes that need no further choice. Review the resulting draft before sending it to the existing link.

See the [creator validation protocol](docs/creator-validation.md) for the second-revision and recovery exercises.

### Keyboard shortcuts

Use Command on macOS or Ctrl on Windows and Linux. Press **Command/Ctrl + K** to search available actions and packs locally. Type a pack name or paste a Telegram link, then use the arrow keys and Enter. Press the shortcut again or Escape to close the palette.

| With Command or Ctrl | Action |
| --- | --- |
| B / I | Toggle the sidebar / inspector |
| Shift + F / F | Find a pack / find a sticker |
| N / O | Create a pack / add files to the active pack |
| A / E | Select all visible stickers / edit the selection’s emoji |
| Shift + E | Export WebM |
| Z / Shift + Z | Undo / redo a pack edit |

Press **?** outside text fields or open **Help → Keyboard shortcuts** for the full guide. In the grid, **E** edits emoji, **I** toggles the inspector and **/** focuses sticker search. Press Enter in search to select the first match.

Tab enters the grid once. Use arrows to move, Shift with arrows to extend the selection, and Enter to inspect. Alt with arrows reorders stickers in the unfiltered **Pack order** view. Escape clears the selection. Delete or Backspace asks for confirmation before removing stickers.

While typing, undo and redo apply to the text field. A new pack edit clears redo history.

## Workspace

- `apps/desktop`: Electron app, renderer, preload bridge, and packaging config
- `packages/shared`: shared types and Zod schemas used by the desktop app
- `tg-webm-converter`: Python conversion backend bundled into packaged builds

## Requirements

The macOS build requires macOS 26 or later. Use `direnv allow` or `nix develop`
on Nix. The first shell setup can take several minutes to compile FFmpeg 9.

Outside Nix, install:

- `pnpm`
- `node`
- `python3`
- `poetry`
- FFmpeg 9 and ffprobe with libvpx support

Development runs the Python module from the checkout by default. Set
`STICKER_SMITH_BACKEND_DIR` to test a particular packaged backend.

## Common Commands

- `nix develop`
- `pnpm install`
- `pnpm dev`
- `pnpm build`
- `pnpm test`
- `pnpm lint`
- `pnpm package:backend`
- `pnpm package:linux`

## Development Notes

The desktop app persists data under:

- Linux: `~/.local/share/StickerSmith`
- macOS: `~/Library/Application Support/StickerSmith`
- Windows: `%APPDATA%/StickerSmith`

New Telegram connections require the OS keychain or protected Electron
`safeStorage`. On Linux, unlock a desktop keyring before connecting.
Local editing and export work offline. Older plaintext fallback entries can
still be read. Signing out clears the saved account secrets.

For macOS smoke tests, pass `--use-mock-keychain` to Electron with a disposable
profile and library. Development builds also enable it automatically when
`HOME` is a temporary home at or under `TMPDIR` and `--user-data-dir` points
inside that home. This avoids macOS keychain prompts. Telegram credential
storage is disabled during these tests.

## Automatic emoji selection after import

Open **Settings** from the application menu on macOS (⌘,) or the File menu
on Windows or Linux (Ctrl+,). **Emoji settings** in the **Add stickers**
dropdown and command palette opens the same window.
Automatic selection starts off. Choose a source and save the setting once
for all packs on this device.

- **Local model** uses the [optional vision model](scripts/emoji-review.md)
  on this device. If it is unavailable, the app checks filenames, aliases
  and enabled learning preferences.
- **Codex** or **Claude Code** sends previews of new stickers on every
  import using the signed-in CLI and your provider allowance. Codex uses
  GPT-6.3 Astra and Claude Code uses its default model.
- **MCP** sends numbered previews to the selected connection if the client
  supports image sampling. The client may ask for approval, forward images
  to its provider or charge for use. This setting grants no project access.
  After reconnecting, select the new connection in **Emoji settings**.

Import files or a folder into a new or existing pack. After conversion,
the gallery stays open while Sticker Smith saves the first match for each
new, untagged sticker. Stickers with no match stay blank. Click an emoji
under a sticker to change it, or use **Undo** to reverse the automatic
batch. Stickers you tag or replace while the model runs keep your changes.
**Cancel** stops remaining requests. Images already sent cannot be recalled.

Switch the setting to **Off** to stop automatic selection. You can still use
**Review emoji** and **Auto-fill emoji** from the gallery.

## Offline emoji review

After importing a folder, open **Review emoji** in the sticker toolbar. The
queue follows the current search and filters and excludes tagged stickers.
**Local** is the default. It uses on-device suggestions, including a compatible
vision model if installed. **Manual** stops inference, hides suggestions and
pauses learning in review. The app remembers your choice of Local or Manual.
**Agent-assisted** is temporary and requires a separate sharing decision.

Select a suggestion to accept it and advance, choose emoji manually, or skip.
**Fill empty only** stages local matches and skips stickers with agent
proposals in Agent-assisted mode. Select a thumbnail to revisit a choice.
**Undo** reverses one step, including a whole fill. **Save** writes all choices together and checks again
that the stickers are empty. Discarding a review leaves tags untouched.

**Pack aliases and learning** lets you map a filename word to an emoji for
the current pack. Suggestions use original filenames and the bundled catalog.
Learning is off by default. When enabled, it remembers up to 500 saved choices
across packs in local app storage, using sticker IDs, filename words and emoji.
Bulk suggestion fills, skips and discarded choices do not train it. Turning it
off stops collection and use. **Clear history** removes learned choices and
keeps aliases and approved tags. Preferences take effect immediately. Local
review does not upload media or require model weights.

**Personalize this pack** is a separate opt-in under **Pack aliases and
learning**. It keeps up to 50 confirmed sticker IDs and their emoji on
this device. It works with numbered filenames. On your next review,
repeated choices can fill unused suggestion slots. A compatible local
vision model, when available, learns from the converted artwork and saved
choices in this pack. Existing imported tags are never enrolled automatically.
Turning the switch off pauses collection and use. **Reset pack learning**
forgets the examples and keeps saved tags, aliases and other packs intact.

See [the offline evaluation guide](scripts/emoji-review.md) for the development
experiment and the creator study still needed before considering downloads.

## Auto-fill selected stickers

Select stickers in the gallery and open **Auto-fill emoji**. Only converted,
untagged stickers are eligible. Each new request starts with **Local** and
one emoji per sticker. Expand **Emoji per sticker** to save up to two or three
different matches in ranked order.

- **Local** runs on this device. Choose **Auto-fill locally** to use the
  same filename, alias, learning and optional vision suggestions as review.
  Without model weights, the app uses local text suggestions. It never
  switches to a remote model automatically.
- **Codex** and **Claude Code** run directly from Sticker Smith with your
  signed-in CLI. Codex starts with GPT-6.3 Astra at medium reasoning. Claude
  Code starts with its default model. Expand **Model** to enter another
  vision model ID or clear the field to use the CLI default. Switching
  agents resets the model field.
- Choose **Send to Codex & fill** or **Send to Claude Code & fill** to share
  the selected previews with OpenAI or Anthropic respectively. This uses
  your account allowance. Neither option needs MCP or a clipboard step.
  Cancel stops remaining work but cannot recall images already sent.
  A failed request never switches providers.
- **MCP** uses an already connected agent and its copied prompt, described
  below. You can also skip auto-fill and edit emoji directly on any card.

The app saves a completed fill in one operation and shows the requested
stickers in the gallery. Click an emoji to correct it in the usual picker.
The correction count compares current tags with the automatic choices for
this batch and stays on this device. **Undo fill** removes unchanged automatic
tags and preserves corrections. **Done** restores the previous view and ends
batch undo. Automatic choices never train local learning. Skips stay empty.

### Direct agent setup

Install the CLI for your chosen agent and sign in with `codex login` or
`claude auth login`. Sticker Smith looks for `codex` and `claude` on the
executable path. To use another installation, set `STICKER_SMITH_CODEX`
or `STICKER_SMITH_CLAUDE` to the absolute executable path when launching
the app. Use a native executable on Windows. Tested on macOS with Codex
CLI 0.177.3 and Claude Code 2.1.346.

Each request uses up to six PNG previews with up to three frames each.
The prompt omits pack names, original paths, saved tags and learning
examples. Codex receives numbered files in a temporary directory and runs
an ephemeral, read-only session with user configuration, shell tools, hooks,
apps and web search disabled. Claude Code receives images over standard
input in safe and restricted modes with session persistence, built-in tools
and external MCP servers disabled. Organization-managed policies may still
apply. Sticker Smith removes the temporary directory after each call.
A failed batch, invalid structured response or changed draft prevents the
entire fill from being saved.

## Ask a connected agent to suggest emoji

Choose **Connect agent** from the application menu on macOS or the File
menu on Windows and Linux. You can also press **⌘K** or **Ctrl+K** and search
for **Connect agent**. Copy the MCP settings into a client that supports image
results. Start the server in your client. While connected, **Agent access**
appears in the sidebar and replaces **Connect agent** in the menu and palette.
Connecting alone shares no stickers. Your agent may send images to its provider.

Select stickers and choose **Auto-fill emoji → MCP**. Check the connected
client, selection and emoji limit. Choose **Share previews & auto-fill**,
paste the copied request into the agent and keep the dialog open. The agent
receives the pack name, selected IDs and up to three preview frames per
sticker. Selection access does not allow reading WebMs, inspecting other
stickers, directly editing the draft or requesting a release. Completion or
closing the dialog ends access. Sent images cannot be recalled.

For individual approval before saving, use **Review emoji → Agent-assisted**
instead. You can share the selection or, with no selection, the current
sticker. Accept, skip or undo each suggestion before saving. Only individually
confirmed choices can train enabled learning. Leaving this mode ends the
temporary share. Changing the draft or disconnecting invalidates pending
requests in either flow.

For a whole pack, **Agent access → Emoji suggestions only** separately permits
all sticker previews and metadata for the session. Use **Copy emoji request**
and check the results in **Review emoji → Agent-assisted**. Whole-pack grants
remain active when you switch review modes. Stop any existing pack share
before granting access to a smaller selection.

The MCP client calls `inspect_project`, then `preview_stickers` with the
pack ID, revision and up to six allowed sticker IDs. It can call
`suggest_emojis` with that revision, a fresh request ID and up to 100
`{stickerId, emojis}` entries of one to three ranked emoji per sticker.
For auto-fill, send `complete: true` on the final batch, including an empty
final batch if necessary. Receiving results for every selected sticker also
completes the request. Only the desktop can apply the approved selection.

## Local MCP draft preparation

You can leave Sticker Smith open. Configure your MCP client to run the
desktop executable with `--mcp` over stdio. For example, on macOS:

```json
{
  "mcpServers": {
    "sticker-smith": {
      "command": "/Applications/Sticker Smith.app/Contents/MacOS/Sticker Smith",
      "args": ["--mcp"]
    }
  }
}
```

For a checkout, run `pnpm build` first. Set the command to the absolute path
of the Electron executable and pass the absolute path of `apps/desktop` as
the first argument, before `--mcp`. Use the same installation and desktop
profile for both launches.

- When the app is open, the command forwards stdio to the running app over
  a one-use local pipe. No network port is opened. The desktop remains the
  only library writer. Only one MCP client can connect at a time.
- Use **Agent access → Disconnect agent** or stop the client to detach.
  The open app stays running. Disconnecting revokes access to projects,
  media and jobs, and expires pending approvals. Draft edits stay on disk.
  Reconnect and share projects again to continue.
- When the app is closed, `--mcp` starts it directly. In this mode the app
  quits when the client closes stdin.

1. After the client connects, open **Agent access** in the sidebar.
   Check the client name. Enable **Allow draft edits** only on projects you
   want the connected client to inspect and edit. This permits metadata and
   draft changes. A separate checkbox permits `read_media` to return validated
   converted WebMs, including future conversions in that project. Importing
   uses a desktop file picker. The client cannot supply a path or read originals.
2. Use `list_projects` and `inspect_project` for IDs and the current `revision`.
   Pass `packId`, `revision` and a unique `requestId` to `stage_import`,
   `rename_draft`, `set_emojis`, `reorder_sticker` and `prepare_release`.
   Retry an identical call with the same ID. After a conflict, inspect again
   and use a new ID. Poll `check_job` with the returned `jobId` and inspect
   after conversion. If interrupted, check the saved draft and use **Repair
   media** for unfinished conversions. Job and request IDs are session-local.
3. `validate_draft` and `prepare_release` work offline. Supply the current
   revision and a Telegram `shortName` for a local pack without one. Mirrors
   use their existing destination. The draft name becomes the title.
4. Connect Telegram and open **Review releases**. Review checks the current
   destination and displays the account, title, cover, ordered media, emoji
   and removals. Only **Approve and send to Telegram** can execute a plan.
   Approval is single-use. Plans expire after 15 minutes, on changed access
   or draft changes. A changed account or remote set requires fresh review.
   Revoke access in the sidebar. Revocation stops subsequent writes and reads,
   but cannot recall files already shared or a request already sent.

Approval receipts live in the pack folder as `.review-<plan-id>.json`.
After an interruption, inspect the draft and request a fresh review. A
confirmed creation resumes from the existing `.publish-*.json` receipt.
A `.review-*.pending` marker means an upload may have reached Telegram
without a local checkpoint. Further reviewed uploads to that destination
are blocked. Check the set on Telegram before proceeding. If it succeeded,
sync and reconcile the draft. Only move the marker aside with the app closed
after confirming the upload did not happen or reconciling it. Keep the
publication receipt.

### Try it with Codex CLI

From the checkout root in a development shell, build once and start a
Codex session with Sticker Smith enabled for that session only.

```sh
pnpm build
electron="$(cd apps/desktop && node -p "require('electron')")"
codex -c "mcp_servers.sticker_smith.command=\"$electron\"" \
      -c "mcp_servers.sticker_smith.args=[\"$PWD/apps/desktop\",\"--mcp\"]"
```

Leave the desktop open if it is already running from this checkout. Ask
Codex to use `sticker_smith.list_projects` and approve the tool call if
prompted. The first result should be empty. In **Agent access**, look for
`codex-mcp-client`. Share a disposable local project named **Matcha Club**
with one converted sticker and an emoji. Leave WebM access unchecked.
Then try this prompt in the same session.

> Use only the Sticker Smith MCP tools. List shared projects, inspect
> Matcha Club, and rename its draft to Codex Tea Break. Validate it with
> the short name CodexTeaDemo and prepare a release for desktop review.
> Stop there. Do not publish anything.

Keep the session open to see **Review releases**. Disconnecting clears
the pending review and keeps the draft rename. For a persistent setup,
run `codex mcp add sticker_smith -- "$electron" "$PWD/apps/desktop" --mcp`
instead of passing the two session options. This can launch the desktop
when Codex starts. Run `codex mcp remove sticker_smith` to unregister it.

## Library and recovery

- The app opens version 4 packs. It leaves unsupported and unreadable packs
  on disk, lists the affected folders, and continues loading other packs.
  Use a compatible app for other versions. For a damaged manifest, check
  `pack.json.bak` in a copy of the folder before attempting recovery.
- Deleted projects move to `trash/` in the library root. With the app closed,
  move a project folder back into `packs/` to restore it. Keep only one active
  copy per pack ID. Trash and archived drafts use disk space until removed.
- Sync flags differences without replacing video projects. Signing out archives
  imported Telegram projects in `telegram/drafts/<user-id>/`. Signing back in and
  syncing restores them. Locally created projects remain on this computer.
  Earlier releases may have created both a draft and a separate linked copy.
  Open the linked row for updates. Projects are never merged by name.
- If publishing stops, reopen the project marked **Resume upload**. Keep the original
  account, title, short name, files and hidden `.publish-*.json` receipt.
  Sticker Smith checks the existing set before retrying. If the pack changed
  before the first verification and its contents cannot be confirmed, check
  the link in Telegram before proceeding. After a cover interruption, use
  **Review update** on the linked pack.
- New fields are optional on existing version 4 manifests. Older builds with
  strict readers may reject a project once the new fields have been saved.
  Keep a backup before switching builds.
- Imports keep originals and derived WebM files separately. **Repair media**
  retries failed conversions and saves the available bytes before fixing a
  mislabeled early-v4 file. Reimport an original if the managed file is gone.
  Export writes validated members to a new folder. Choose a different
  destination if an export with that name already exists.

Pack data layout:

- Source assets live under `packs/<slug>-<uuid>/source`
- Converted outputs live under `packs/<slug>-<uuid>/webm`
- `pack.json` is the source of truth for each pack

## Architecture

- `apps/desktop/src/main`: Electron main process, IPC handlers, filesystem
  services, converter orchestration
- `apps/desktop/src/preload`: `window.stickerSmith` bridge exposed to the
  renderer
- `apps/desktop/src/renderer`: React UI
- `packages/shared/src/bridge.ts`: preload contract
- `packages/shared/src/types.ts`: shared domain types
- `packages/shared/src/schema.ts`: IPC validation schemas

## Backend Behavior

- Development mode runs the Python module from the checkout unless
  `STICKER_SMITH_BACKEND_DIR` points to a bundled converter
- Packaged builds use the bundled backend from Electron resources
- The backend reads a JSON job from stdin and emits newline-delimited JSON
  events on stdout
- Conversion completion updates pack metadata through `LibraryService`
- Run `STICKER_SMITH_MEDIA_TESTS=1 pnpm test` with FFmpeg, ffprobe and Python
  available for media integration tests. To exercise the packaged converter,
  run `pnpm package:backend` first and also set `STICKER_SMITH_BACKEND_DIR`
  to the absolute path of `tg-webm-converter/dist/backend`.

## Building portable media tools

A local `pnpm package:backend` copies the FFmpeg tools on your PATH. These
may depend on Nix, Homebrew or other libraries absent from the target machine.
For a release, follow [the release workflow](.github/workflows/release.yml).
Use a native compiler, make, pkg-config, zlib headers and NASM on x86. The host
also needs a full FFmpeg installation for generating test fixtures.

```sh
bash scripts/build-media.sh
MEDIA_TOOLS_DIR="$PWD/dist/media" pnpm package:backend
pnpm build
# On macOS
bash apps/desktop/scripts/package-mac.sh
# On Linux or Windows
pnpm --dir apps/desktop exec electron-builder --publish never
```

The media build verifies the source archives for FFmpeg 9.0.2 and libvpx
1.17.0, links libvpx statically and disables network protocols. Its output
includes license files. The macOS packaging script verifies the signature
and applies an ad hoc signature for local builds without a signing identity.
Public macOS distribution still needs Developer ID signing and notarization.
