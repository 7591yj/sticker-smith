import { appTokens } from "../../theme/appTokens";

export const browserMenuPaperSx = {
  minWidth: appTokens.sizes.menu.contextWide,
} as const;

export const browserMenuTitleSx = {
  opacity: "1 !important",
  fontSize: appTokens.typography.fontSizes.caption,
  color: "text.secondary",
  fontWeight: appTokens.typography.fontWeights.medium,
} as const;

export const browserMenuIconSx = {
  mr: appTokens.layout.spacing.menuIconGap,
  fontSize: appTokens.sizes.icon.action,
} as const;

export function formatCountLabel(count: number, noun: string) {
  return `${count} ${noun}${count !== 1 ? "s" : ""}`;
}
