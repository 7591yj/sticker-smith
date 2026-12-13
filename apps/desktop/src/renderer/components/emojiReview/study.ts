import { emojiListSchema } from "@sticker-smith/shared";
import type { createRanker } from "../../../emojiSuggestions";

// Development sessions only. Inference runs separately, before playback.
export function studyRanker(
  baseline: ReturnType<typeof createRanker>,
  input?: string,
) {
  if (!input) return baseline;
  if (input === "manual") return () => [];
  let data: unknown;
  try {
    data = JSON.parse(input);
  } catch {
    return baseline;
  }
  if (!data || typeof data !== "object") return baseline;
  const clips = "tinyclip" in data ? data.tinyclip : data;
  if (!clips || typeof clips !== "object") return baseline;
  const predictions = new Map<string, string[]>();
  for (const [file, values] of Object.entries(clips)) {
    const parsed = emojiListSchema.safeParse(values);
    if (parsed.success) predictions.set(file, parsed.data);
  }
  return (name: string | null, path: string) => {
    const choices = baseline(name);
    const file = path.split(/[\\/]/).pop()!;
    for (const emoji of predictions.get(file) ?? []) {
      if (choices.length >= 3) break;
      if (!choices.some((choice) => choice.emoji === emoji)) {
        choices.push({
          emoji,
          reason: clips === data ? "Vision" : "TinyCLIP",
          score: 0,
        });
      }
    }
    return choices;
  };
}
