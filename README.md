<h1 align="center">
 Sticker Smith
</h1>

<p align="center">
   Video-sticker fiirst Telegram Sticker management
</p>

<p align="center">
  <a href="https://github.com/7591yj/sticker-smith/releases/latest">
    <img src="https://img.shields.io/github/v/release/7591yj/sticker-smith?display_name=tag" alt="Latest Release" />
  </a>
</p>

Sticker Smith is an Electron desktop app for building Telegram sticker packs
from local image and video assets and converting them to WebM.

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

## Offline emoji review

After importing a folder, open **Review emoji** in the sticker toolbar. The
queue follows the current search and filters and excludes tagged stickers.
Select a suggestion to accept it and advance, choose emoji manually, or skip.
**Fill empty only** stages the first match for each remaining sticker with a
suggestion. Use the dropdown to revisit a choice. **Undo** reverses one step,
including a whole fill. **Save** writes all choices together and checks again
that the stickers are empty. Discarding a review leaves tags untouched.

**Pack aliases and learning** lets you map a filename word to an emoji for
the current pack. Suggestions use original filenames and the bundled catalog.
Learning is off by default. When enabled, it remembers up to 500 saved choices
across packs in local app storage, using sticker IDs, filename words and emoji.
Bulk suggestion fills, skips and discarded choices do not train it. Turning it
off stops collection and use. **Clear history** removes learned choices and
keeps aliases and approved tags. Preferences take effect immediately. Review
does not upload media or require model weights.

See [the offline evaluation guide](scripts/emoji-review.md) for the development
experiment and the creator study still needed before considering downloads.

## Library and recovery

- The app opens version 4 packs. It leaves unsupported and unreadable packs
  on disk, lists the affected folders, and continues loading other packs.
  Use a compatible app for other versions. For a damaged manifest, check
  `pack.json.bak` in a copy of the folder before attempting recovery.
- Deleted projects move to `trash/` in the library root. With the app closed,
  move a project folder back into `packs/` to restore it. Keep only one active
  copy per pack ID. Trash and archived drafts use disk space until removed.
- Sync skips unpublished edits. Signing out archives mirrors in
  `telegram/drafts/<user-id>/`. Sync after signing back into that account
  restores them. If the app cannot identify the user, check `trash/`.
- If an upload stops after creation, retry with the same pack, title, short
  name and media. Keep the hidden `.publish-*.json` receipt with the pack.
  When creation is unconfirmed or the remote pack has changed, check the
  Telegram set before trying again. There is no automatic conflict merge.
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
