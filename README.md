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

Use `direnv allow` or `nix develop` on Nix.

Outside Nix, install:

- `pnpm`
- `node`
- `python3`
- `poetry`
- `ffmpeg`
- `ffprobe`

Packaged desktop builds bundle the backend plus `ffmpeg` and `ffprobe`.
Development mode prefers the bundled backend in `tg-webm-converter/dist/backend`
and falls back to Python source mode if that bundle is missing.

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

Telegram secrets prefer the OS keychain. If the keychain and Electron
`safeStorage` are both unavailable, Sticker Smith falls back to plaintext
storage in `telegram/secrets.json` under the library root. This is a common
Linux/Nix development-shell case when no desktop secret service is available.

## Library and recovery

- Opening a beta v3 project reads the old metadata in memory. The first edit
  keeps `pack.json.v3` alongside the upgraded manifest. To roll back, quit
  the app, copy the entire pack folder, and restore that file as `pack.json`
  in the copy. Later edits only exist in the newer manifest.
- An unreadable pack stays on disk. The app lists the affected folders and
  continues loading other packs. Check `pack.json.bak` in a copy before
  attempting recovery. Future schemas need a compatible app.
- Deleted projects move to `trash/` in the library root. With the app closed,
  move a project folder back into `packs/` to restore it. Keep only one active
  copy per pack ID. Trash and archived drafts use disk space until removed.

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

- Development mode prefers `tg-webm-converter/dist/backend/gui-api`
- Packaged builds use the bundled backend from Electron resources
- The backend reads a JSON job from stdin and emits newline-delimited JSON
  events on stdout
- Conversion completion updates pack metadata through `LibraryService`
