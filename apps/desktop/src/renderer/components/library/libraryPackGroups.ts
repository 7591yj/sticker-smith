import type { StickerPack } from "@sticker-smith/shared";

export function getLibraryPackGroups(packs: StickerPack[]) {
  const localPacks = packs.filter((pack) => !pack.telegram);
  const telegramPacks = packs.filter(
    (pack) => !!pack.telegram && pack.telegram.syncState !== "unsupported",
  );
  const unsupportedTelegramPacks = packs.filter(
    (pack) => pack.telegram?.syncState === "unsupported",
  );
  return { localPacks, telegramPacks, unsupportedTelegramPacks };
}

export function filterPacks(
  packs: StickerPack[],
  query: string,
  stars: Set<string>,
) {
  const matches = packMatcher(query);
  return packs
    .filter(matches)
    .sort(
      (a, b) =>
        Number(stars.has(b.id)) - Number(stars.has(a.id)) ||
        a.name.localeCompare(b.name, undefined, { numeric: true }),
    );
}

export function packMatcher(query: string) {
  const input = query.trim().toLowerCase();
  const link = input.match(
    /^(?:https?:\/\/)?t\.me\/addstickers\/([^/?#]+)/,
  )?.[1];
  return (pack: StickerPack) => {
    const slug =
      pack.telegram?.shortName ??
      pack.publication?.shortName ??
      pack.telegramShortName;
    if (link) return slug?.toLowerCase() === link;
    return [pack.name, pack.telegramTitle, slug, pack.telegram?.title].some(
      (value) => value?.toLowerCase().includes(input),
    );
  };
}
