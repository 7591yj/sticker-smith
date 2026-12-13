import { emojiListSchema } from "@sticker-smith/shared";
import type { createRanker } from "./suggestions";

// Development sessions only. Inference runs separately, before playback.
export function studyRanker(
  baseline: ReturnType<typeof createRanker>,
  input?: string,
) {
  if (!input) return baseline;
  if (input === "manual") return () => [];
  const predictions = new Map<string, string[]>();
  for (const [file, values] of Object.entries(JSON.parse(input))) {
    predictions.set(file, emojiListSchema.parse(values));
  }
  return (name: string | null, path: string) => {
    const choices = baseline(name);
    const file = path.split(/[\\/]/).pop()!;
    for (const emoji of predictions.get(file) ?? []) {
      if (choices.length >= 3) break;
      if (!choices.some((choice) => choice.emoji === emoji)) {
        choices.push({ emoji, reason: "Vision", score: 0 });
      }
    }
    return choices;
  };
}
