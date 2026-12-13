import { useState } from "react";
import { emojiSchema } from "@sticker-smith/shared";
import Alert from "@mui/material/Alert";
import Button from "@mui/material/Button";
import Chip from "@mui/material/Chip";
import FormControlLabel from "@mui/material/FormControlLabel";
import Stack from "@mui/material/Stack";
import Switch from "@mui/material/Switch";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import {
  readAliases,
  readHistory,
  readLearning,
  storeLearning,
  storeAliases,
  storeHistory,
} from "./preferences";
import { wordsIn } from "../../../emojiSuggestions";

type Aliases = ReturnType<typeof readAliases>;
type Learning = ReturnType<typeof readLearning>;
type History = ReturnType<typeof readHistory>;

export function ReviewPreferences({
  packId,
  history,
  learning,
  setLearning,
  aliases,
  setHistory,
  setAliases,
}: {
  packId: string;
  history: History;
  learning: Learning;
  setLearning: (learning: Learning) => void;
  aliases: Aliases;
  setHistory: (history: History) => void;
  setAliases: (aliases: Aliases) => void;
}) {
  const [label, setLabel] = useState("");
  const [symbol, setSymbol] = useState("");
  const [error, setError] = useState(false);
  const [word, extra] = wordsIn(label);
  const emoji = emojiSchema.safeParse(symbol).data;

  function saveLearning(next: Learning) {
    try {
      storeLearning(packId, next);
      setLearning(next);
      setError(false);
    } catch {
      setError(true);
    }
  }

  function save(next: History | Aliases) {
    try {
      if (Array.isArray(next)) {
        storeAliases(packId, next);
        setAliases(next);
        setLabel("");
        setSymbol("");
      } else {
        storeHistory(next);
        setHistory(next);
      }
      setError(false);
    } catch {
      setError(true);
    }
  }

  return (
    <details>
      <Typography
        component="summary"
        variant="body2"
        sx={{ cursor: "pointer" }}
      >
        Pack aliases and learning ·{" "}
        {history.enabled || learning.enabled ? "On" : "Off"}
      </Typography>
      <Stack spacing={1} sx={{ pt: 1 }}>
        <Typography variant="caption">
          Match one filename word in this pack. Preferences save immediately on
          this device.
        </Typography>
        <Stack direction="row" spacing={1}>
          <TextField
            size="small"
            label="Word"
            value={label}
            onChange={(event) => setLabel(event.target.value)}
          />
          <TextField
            size="small"
            label="Emoji"
            value={symbol}
            onChange={(event) => setSymbol(event.target.value)}
            sx={{ width: 100 }}
          />
          <Button
            disabled={!word || !!extra || !emoji}
            onClick={() =>
              emoji &&
              save([
                ...aliases.filter((item) => item.word !== word),
                { word, emoji },
              ])
            }
          >
            Set alias
          </Button>
        </Stack>
        <Stack direction="row" useFlexGap flexWrap="wrap" spacing={0.5}>
          {aliases.map((item) => (
            <Chip
              key={item.word}
              label={`${item.word} → ${item.emoji}`}
              onDelete={() => save(aliases.filter((alias) => alias !== item))}
            />
          ))}
        </Stack>
        <Stack direction="row" justifyContent="space-between">
          <FormControlLabel
            label="Learn filename words across packs"
            control={
              <Switch
                checked={history.enabled}
                onChange={(_, enabled) => save({ ...history, enabled })}
              />
            }
          />
          <Button
            disabled={!history.examples.length}
            onClick={() => save({ ...history, examples: [] })}
          >
            Clear history
          </Button>
        </Stack>
        <Typography variant="caption" color="text.secondary">
          Uses filename words and emoji across packs. Turning this off pauses
          collection and use. Clearing history keeps aliases and tags.
        </Typography>
        <Stack direction="row" justifyContent="space-between">
          <FormControlLabel
            label="Personalize this pack"
            control={
              <Switch
                checked={learning.enabled}
                onChange={(_, enabled) =>
                  saveLearning({ ...learning, enabled })
                }
              />
            }
          />
          <Button
            disabled={!learning.examples.length}
            onClick={() => saveLearning({ ...learning, examples: [] })}
          >
            Reset pack learning
          </Button>
        </Stack>
        <Typography variant="caption" color="text.secondary">
          Learns from up to 50 saved choices in this pack for your next review (
          {learning.examples.length} remembered). Uses repeated emoji and, if
          installed, a local vision model. Turning this off pauses learning and
          use. Reset keeps your tags and aliases.
        </Typography>
        {error && (
          <Alert severity="error">
            Could not save preferences on this device.
          </Alert>
        )}
      </Stack>
    </details>
  );
}
