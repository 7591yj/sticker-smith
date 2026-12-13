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

  return (
    state && (
      <ConnectedAgent
        key={state.connectionId}
        api={api}
        packs={packs}
        state={state}
        refresh={refresh}
      />
    )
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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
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
      <Button
        onClick={() => setOpen(true)}
        sx={{ textTransform: "none", my: 0.5 }}
      >
        {pending.length
          ? `Review releases (${pending.length})`
          : `Agent access · ${state.grants.length} shared`}
      </Button>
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
                Share projects for this session. The agent can read metadata,
                edit titles, emoji and order, and ask you to choose files. Only
                you can approve Telegram changes.
              </Typography>
              {!packs.length && (
                <Typography>Create or sync a project to share it.</Typography>
              )}
              {packs.map((pack) => {
                const grant = state.grants.find((g) => g.packId === pack.id);
                const set = (access: "none" | "draft" | "media") =>
                  run(() =>
                    api.setAccess({
                      connectionId: state.connectionId,
                      packId: pack.id,
                      access,
                    }),
                  );
                return (
                  <Box key={pack.id}>
                    <FormControlLabel
                      control={
                        <Switch
                          checked={!!grant}
                          onChange={(_, checked) =>
                            set(checked ? "draft" : "none")
                          }
                        />
                      }
                      label={
                        <>
                          <bdi>{pack.name}</bdi> · {pack.source}
                        </>
                      }
                    />
                    {grant && (
                      <Box ml={4}>
                        <FormControlLabel
                          control={
                            <Checkbox
                              checked={grant.access === "media"}
                              onChange={(_, checked) =>
                                set(checked ? "media" : "draft")
                              }
                            />
                          }
                          label="Allow the agent to read converted WebM files"
                        />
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
