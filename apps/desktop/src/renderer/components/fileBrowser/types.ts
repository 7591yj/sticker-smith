import type { DownloadState } from "@sticker-smith/shared";

export interface PreviewProps {
  absolutePath: string | null;
  relativePath: string;
  kind?: string;
  downloadState?: DownloadState;
  embedded?: boolean;
  placeholderLabel?: string;
}
