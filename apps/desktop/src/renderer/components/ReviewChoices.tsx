import type { ResolveReviewInput, TelegramReview } from "@sticker-smith/shared";
import { toFileUrl } from "../utils/fileUrl";
import { ReviewValue } from "./ReviewValue";

type Props = {
  conflicts: TelegramReview["rows"];
  choices: ResolveReviewInput["choices"];
  onChange: (choices: ResolveReviewInput["choices"]) => void;
  busy: boolean;
};

export function ReviewChoices({ conflicts, choices, onChange, busy }: Props) {
  return (
    <>
      <h2>Choose what to keep</h2>
      <p className="review-summary">
        These items changed both here and on Telegram. Pick one version for
        each. Your choices update this draft only.
      </p>
      {conflicts.map((row) => (
        <section
          className="version-choice"
          key={row.key}
          aria-label={row.label}
        >
          <header>
            {row.preview && (
              <img
                width="48"
                height="48"
                alt=""
                loading="lazy"
                src={toFileUrl(row.preview) + "&poster"}
              />
            )}
            <div>
              <strong>{row.label}</strong>
              <p>
                Last matching version · <ReviewValue value={row.verified} />
              </p>
            </div>
          </header>
          <div role="radiogroup" aria-label={"Version for " + row.label}>
            {(["project", "telegram"] as const).map((version) => {
              const selected = choices[row.key] === version;
              const local = version === "project";
              return (
                <label key={version}>
                  <strong>
                    <input
                      type="radio"
                      name={"version-" + row.key}
                      value={version}
                      checked={selected}
                      disabled={busy}
                      onChange={() =>
                        onChange({ ...choices, [row.key]: version })
                      }
                    />
                    {local ? "Use local" : "Use Telegram"}
                  </strong>
                  <ReviewValue value={local ? row.source : row.live} />
                </label>
              );
            })}
          </div>
        </section>
      ))}
    </>
  );
}
