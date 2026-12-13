import { isVideoPath } from "./pathDisplay";

export function toFileUrl(filePath: string) {
  return `stickersmith-media://preview?path=${encodeURIComponent(filePath)}`;
}

export function packThumbnailMediaProps(name: string, thumbnailPath: string) {
  return {
    component: "img",
    loading: "lazy",
    src:
      toFileUrl(thumbnailPath) + (isVideoPath(thumbnailPath) ? "&poster" : ""),
    alt: `${name} icon preview`,
  } as const;
}
