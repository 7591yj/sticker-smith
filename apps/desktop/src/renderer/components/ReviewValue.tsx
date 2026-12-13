import emoji from "unicode-emoji-json/data-by-emoji.json";
import components from "unicode-emoji-json/data-emoji-components.json";

const names = new Map(
  Object.entries(emoji).map(([glyph, data]) => [
    glyph.replaceAll("\ufe0f", ""),
    data.name,
  ]),
);
const modifiers = new Map(
  Object.entries(components).map(([name, glyph]) => [
    glyph,
    name.replaceAll("_", " "),
  ]),
);

export function emojiName(token: string) {
  const base = token.replace(/[\ufe0f\p{Emoji_Modifier}]/gu, "");
  const name = names.get(base);
  if (!name) return;
  const tones = token.match(/\p{Emoji_Modifier}/gu) ?? [];
  return [name, ...tones.map((tone) => modifiers.get(tone))].join(", ");
}

export function ReviewValue({ value }: { value: string }) {
  return (
    <span className="review-value">
      {value.split(" ").map((token, index) => {
        const name =
          /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3/u.test(token)
            ? emojiName(token)
            : undefined;
        return (
          <span key={index}>
            {index > 0 && " "}
            {name ? (
              <>
                <span className="review-glyph" role="img" aria-label={name}>
                  {token}
                </span>
              </>
            ) : (
              token
            )}
          </span>
        );
      })}
    </span>
  );
}
