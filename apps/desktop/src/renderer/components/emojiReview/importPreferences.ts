import { directAgentSchema } from "@sticker-smith/shared";
import { z } from "zod";

const key = "emoji-review.after-import.v1";
const preference = z.discriminatedUnion("source", [
  z.object({ source: z.literal("off") }),
  z.object({ source: z.literal("local") }),
  z.object({ source: directAgentSchema, sharePreviews: z.literal(true) }),
  z.object({
    source: z.literal("mcp"),
    connectionId: z.string().min(1),
    client: z.string().min(1),
  }),
]);
export type ImportPreference = z.infer<typeof preference>;

export function readImportPreference() {
  try {
    return preference.parse(JSON.parse(localStorage.getItem(key) ?? "null"));
  } catch {
    return { source: "off" } as const;
  }
}

// The storage event does not fire in the window that saved the preference.
const listeners = new Set<() => void>();

export function onImportSourceChange(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function storeImportPreference(value: ImportPreference) {
  const previous = readImportPreference();
  localStorage.setItem(key, JSON.stringify(value));
  if (
    previous.source !== value.source ||
    (previous.source === "mcp" &&
      value.source === "mcp" &&
      previous.connectionId !== value.connectionId)
  ) {
    for (const listener of listeners) listener();
  }
}
