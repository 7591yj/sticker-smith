import { useCallback, useEffect, useState } from "react";
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  FormControlLabel,
  Stack,
  Switch,
  Typography,
} from "@mui/material";
import type {
  ReleaseReview,
  ReviewApi,
  ReviewConnection,
  ReviewState,
  StickerPack,
} from "@sticker-smith/shared";
import LinkOutlined from "@mui/icons-material/LinkOutlined";
import { agentCommand, agentLabel } from "../../shortcuts";
import { useCommands } from "./CommandCenter";
import { emojiRequest } from "./emojiReview/agentRequest";
import { toFileUrl } from "../utils/fileUrl";

type Plan = ReviewState["plans"][number];

function ReleaseDiff({ plan, review }: { plan: Plan; review: ReleaseReview }) {
  return (
    <Stack spacing={1.5} sx={{ overflowWrap: "anywhere" }}>
      <Typography>
        Telegram account · <bdi>{review.account}</bdi>
      </Typography>
      <Typography>
        {review.operation} · t.me/addstickers/{plan.shortName}
        {review.setId && ` (set ${review.setId})`}
      </Typography>
      <Typography>
        Title ·{" "}
        {review.previousTitle && review.previousTitle !== plan.title && (
          <>
            <del>
              <bdi>{review.previousTitle}</bdi>
            </del>{" "}
            →{" "}
          </>
        )}
        <strong>
          <bdi>{plan.title}</bdi>
        </strong>
      </Typography>
      <Stack direction="row" alignItems="center" spacing={2}>
        <Typography>Cover · {review.cover}</Typography>
        {review.coverPath && (
          <video
            aria-label="New cover"
            muted
            controls
            width={100}
            height={100}
            src={toFileUrl(review.coverPath) + "&sha256=" + review.coverHash}
          />
        )}
      </Stack>
      {review.removals.map((item) => (
        <Typography color="error" key={item.id}>
          Remove #{item.position} · {item.emojis.join(" ")} · {item.id}
        </Typography>
      ))}
      <Typography variant="subtitle2">
        Final order · {review.stickers.length} stickers
      </Typography>
      <Stack divider={<Divider />}>
        {review.stickers.map(({ path, hash, action, emojis, before }, i) => {
          const changed =
            before && before.emojis.join(" ") !== emojis.join(" ");
          const moved = before && before.position !== i + 1;
          return (
            <Stack
              direction="row"
              alignItems="center"
              key={path + i}
              spacing={2}
              py={1}
            >
              <video
                aria-label={`Sticker ${i + 1}`}
                muted
                controls
                preload="metadata"
                width={108}
                height={82}
                src={toFileUrl(path) + "&sha256=" + hash}
              />
              <Box>
                <Typography
                  color={
                    moved || changed || action !== "Keep"
                      ? "primary"
                      : "text.secondary"
                  }
                >
                  {action} media · {moved && `#${before.position} → `}#{i + 1}
                </Typography>
                <Typography>
                  {changed && (
                    <>
                      <del>{before.emojis.join(" ")}</del> →{" "}
                    </>
                  )}
                  {emojis.join(" ")}
                </Typography>
                <Typography
                  variant="caption"
                  color="text.secondary"
                  title={hash}
                >
                  {before && `Telegram ${before.id} · `}SHA-256{" "}
                  {hash.slice(0, 12)}
                </Typography>
              </Box>
            </Stack>
          );
        })}
      </Stack>
    </Stack>
  );
}

function ConnectAgent({ api }: { api: ReviewApi }) {
  const [config, setConfig] = useState("");
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");
  async function show() {
    setCopied(false);
    setError("");
    try {
      const server = await api.launchConfig();
      setConfig(
        JSON.stringify({ mcpServers: { "sticker-smith": server } }, null, 2),
      );
    } catch {
      setError("Could not load the MCP settings.");
    }
  }
  function close() {
    setConfig("");
    setError("");
  }
  useCommands("Workspace", [
    { label: agentLabel(false), menuId: agentCommand, run: show },
  ]);
  return (
    <Dialog open={!!config || !!error} onClose={close} fullWidth maxWidth="sm">
      <DialogTitle>Connect an agent with MCP</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={1.5}>
          {error && <Alert severity="error">{error}</Alert>}
          <Typography variant="body2">
            Add this local stdio server in your agent’s MCP settings. If you
            already have servers, add the Sticker Smith entry alongside them.
          </Typography>
          <Box
            component="pre"
            sx={{
              m: 0,
              p: 1.5,
              bgcolor: "action.hover",
              borderRadius: 1,
              whiteSpace: "pre-wrap",
              overflowWrap: "anywhere",
              userSelect: "text",
            }}
          >
            {config}
          </Box>
          <Typography variant="body2">
            Start the server in your agent. When it connects, open Agent access
            and choose a pack. For emoji suggestions, use an agent that can view
            images. Nothing is shared until you grant access.
          </Typography>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={close}>Close</Button>
        <Button
          variant="contained"
          disabled={!config}
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(config);
              setCopied(true);
              setError("");
            } catch {
              setError("Select and copy the settings above.");
            }
          }}
        >
          {copied ? "Copied" : "Copy MCP settings"}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

export function AgentAccess({
  api,
  packs,
}: {
  api: ReviewApi;
  packs: StickerPack[];
}) {
  const [state, setState] = useState<ReviewConnection | null>(null);
  const refresh = useCallback(async () => setState(await api.state()), [api]);
  useEffect(() => {
    const unsubscribe = api.subscribe(refresh);
    void refresh();
    return unsubscribe;
  }, [api, refresh]);

  if (!state) return <ConnectAgent api={api} />;
  return (
    <ConnectedAgent
      key={state.connectionId}
      api={api}
      packs={packs}
      state={state}
      refresh={refresh}
    />
  );
}

function ConnectedAgent({
  api,
  packs,
  state,
  refresh,
}: {
  api: ReviewApi;
  packs: StickerPack[];
  state: ReviewConnection;
  refresh: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<{
    planId: string;
    review: ReleaseReview;
  }>();
  const [copied, setCopied] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useCommands("Workspace", [
    { label: agentLabel(true), menuId: agentCommand, run: () => setOpen(true) },
  ]);
  const pending = state.plans.filter((p) => p.status === "pending");
  const active = pending.find((p) => p.planId === selected?.planId);
  useEffect(() => {
    if (!pending.length) return;
    const next = Math.min(...pending.map((p) => p.expiresAt));
    const timer = setTimeout(
      () => void refresh(),
      Math.max(0, next - Date.now()) + 10,
    );
    return () => clearTimeout(timer);
  }, [state, refresh]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message.replace(/^.*?Error: /, "")
          : "Could not complete the request.",
      );
    } finally {
      await refresh();
      setBusy(false);
    }
  }

  const close = () => {
    setOpen(false);
    setSelected(undefined);
    setError("");
  };
  return (
    <>
      <button
        className="agent-access"
        data-pending={!!pending.length}
        onClick={() => setOpen(true)}
      >
        <LinkOutlined />
        {pending.length
          ? `Review releases (${pending.length})`
          : `Agent access · ${state.grants.length} shared`}
      </button>
      <Dialog open={open} fullWidth maxWidth="sm" onClose={close}>
        <DialogTitle>
          {active ? "Review Telegram changes" : "Agent access"}
        </DialogTitle>
        <DialogContent dividers>
          {error && (
            <Alert severity="error" sx={{ mb: 2 }}>
              {error}
            </Alert>
          )}
          {active && selected ? (
            <ReleaseDiff plan={active} review={selected.review} />
          ) : (
            <Stack spacing={2}>
              {state.plans
                .slice()
                .reverse()
                .map((plan) => (
                  <Stack
                    key={plan.planId}
                    direction="row"
                    spacing={1}
                    alignItems="center"
                  >
                    <Box sx={{ flex: 1, overflowWrap: "anywhere" }}>
                      <Typography>
                        <bdi>{plan.title}</bdi> · {plan.shortName}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {plan.status === "pending"
                          ? `Expires at ${new Date(plan.expiresAt).toLocaleTimeString()}`
                          : plan.status}
                        {plan.status === "failed" &&
                          " · Check Telegram before requesting a new review."}
                      </Typography>
                    </Box>
                    {plan.status === "pending" && (
                      <>
                        <Button
                          disabled={busy}
                          onClick={() =>
                            run(() => api.decline({ planId: plan.planId }))
                          }
                        >
                          Decline
                        </Button>
                        <Button
                          variant="outlined"
                          disabled={busy}
                          onClick={() =>
                            run(async () => {
                              const review = await api.inspect({
                                planId: plan.planId,
                              });
                              setSelected({ planId: plan.planId, review });
                            })
                          }
                        >
                          Review
                        </Button>
                      </>
                    )}
                  </Stack>
                ))}
              <Typography variant="body2">
                Connected client · <bdi>{state.client}</bdi>
              </Typography>
              <Typography variant="body2">
                Share projects for this session. Suggestion access allows
                metadata and image previews. Draft access allows edits to
                titles, emoji and order, and file import requests. Only you can
                approve Telegram changes. Your agent may send shared images to
                its provider.
              </Typography>
              {!packs.length && (
                <Typography>Create or sync a project to share it.</Typography>
              )}
              {packs.map((pack) => {
                const grant = state.grants.find((g) => g.packId === pack.id);
                const set = (
                  access: Exclude<
                    ReviewState["grants"][number]["access"],
                    "selected"
                  >,
                ) =>
                  run(() =>
                    api.setAccess({
                      connectionId: state.connectionId,
                      packId: pack.id,
                      access,
                    }),
                  );
                if (grant?.access === "selected") {
                  return (
                    <Box key={pack.id}>
                      <Typography variant="body2">
                        <bdi>{pack.name}</bdi> · {grant.stickerIds.length}{" "}
                        selected previews
                      </Typography>
                      <Button size="small" onClick={() => set("none")}>
                        Stop sharing
                      </Button>
                    </Box>
                  );
                }
                return (
                  <Box key={pack.id}>
                    <Typography variant="body2" fontWeight={600}>
                      <bdi>{pack.name}</bdi> · {pack.source}
                    </Typography>
                    {grant?.access !== "suggest" && (
                      <FormControlLabel
                        control={
                          <Switch
                            checked={!!grant}
                            onChange={(_, checked) =>
                              set(checked ? "draft" : "none")
                            }
                          />
                        }
                        label="Allow draft edits"
                      />
                    )}
                    {(!grant || grant.access === "suggest") && (
                      <FormControlLabel
                        control={
                          <Switch
                            checked={grant?.access === "suggest"}
                            onChange={(_, checked) =>
                              set(checked ? "suggest" : "none")
                            }
                          />
                        }
                        label="Emoji suggestions only · share all pack previews"
                      />
                    )}
                    {grant && grant.access !== "suggest" && (
                      <FormControlLabel
                        control={
                          <Checkbox
                            checked={grant.access === "media"}
                            onChange={(_, checked) =>
                              set(checked ? "media" : "draft")
                            }
                          />
                        }
                        label="Allow the agent to read converted WebMs and image previews"
                      />
                    )}
                    {(grant?.access === "suggest" ||
                      grant?.access === "media") && (
                      <Box>
                        <Button
                          size="small"
                          disabled={busy}
                          onClick={() =>
                            run(async () => {
                              await navigator.clipboard.writeText(
                                emojiRequest(pack.id),
                              );
                              setCopied(pack.id);
                            })
                          }
                        >
                          {copied === pack.id
                            ? "Copied · paste into your agent"
                            : "Copy emoji request"}
                        </Button>
                        <Typography variant="caption" display="block">
                          Paste the request into your agent, then open Review
                          emoji to check its suggestions before saving.
                        </Typography>
                      </Box>
                    )}
                  </Box>
                );
              })}
            </Stack>
          )}
        </DialogContent>
        <DialogActions>
          {active && selected ? (
            <>
              <Button onClick={() => setSelected(undefined)}>Back</Button>
              <Button
                disabled={busy}
                variant="contained"
                onClick={() =>
                  run(async () => {
                    await api.approve({
                      planId: active.planId,
                      reviewId: selected.review.reviewId,
                    });
                    setSelected(undefined);
                  })
                }
              >
                Approve and send to Telegram
              </Button>
            </>
          ) : (
            <>
              {state.attached && (
                <Button
                  color="error"
                  sx={{ mr: "auto" }}
                  onClick={() =>
                    run(() =>
                      api.disconnect({ connectionId: state.connectionId }),
                    )
                  }
                >
                  Disconnect agent
                </Button>
              )}
              <Button onClick={close}>Close</Button>
            </>
          )}
        </DialogActions>
      </Dialog>
    </>
  );
}
