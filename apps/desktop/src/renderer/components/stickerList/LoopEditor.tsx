import { useEffect, useRef, useState } from "react";
import { Alert, Button, Slider, TextField } from "@mui/material";
import PlayArrow from "@mui/icons-material/PlayArrow";
import Pause from "@mui/icons-material/Pause";
import SkipPrevious from "@mui/icons-material/SkipPrevious";
import SkipNext from "@mui/icons-material/SkipNext";
import ContentCut from "@mui/icons-material/ContentCut";
import type { StickerItem, Trim } from "@sticker-smith/shared";
import { toFileUrl } from "../../utils/fileUrl";

// Sample the source only during trimming. Keep decoding independent of playback.
function Filmstrip({ src, duration }: { src: string; duration: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!duration) return;
    const ctx = canvas.current?.getContext("2d");
    if (!ctx) return;
    const clip = document.createElement("video");
    clip.muted = true;
    clip.preload = "auto";
    let i = 0;
    const seek = () => {
      clip.currentTime = (duration * (i + 0.5)) / 8;
    };
    clip.onloadedmetadata = seek;
    clip.onseeked = () => {
      const scale = 64 / Math.max(clip.videoWidth, clip.videoHeight);
      const w = clip.videoWidth * scale,
        h = clip.videoHeight * scale;
      ctx.drawImage(clip, i * 64 + (64 - w) / 2, (64 - h) / 2, w, h);
      if (++i < 8) seek();
    };
    clip.src = src;
    return () => {
      clip.onloadedmetadata = null;
      clip.onseeked = null;
      clip.removeAttribute("src");
      clip.load();
    };
  }, [src, duration]);
  return <canvas ref={canvas} aria-hidden="true" width="512" height="64" />;
}

export function LoopEditor({
  sticker,
  rootPath,
  onTrim,
  canTrim,
}: {
  canTrim: boolean;
  sticker: StickerItem;
  rootPath: string;
  onTrim: (trim: Trim | null) => Promise<void>;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [editing, setEditing] = useState(false);
  const [duration, setDuration] = useState(0);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [backdrop, setBackdrop] = useState("checker");
  const [range, setRange] = useState(sticker.trim ?? { start: 0, end: 3 });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const source = sticker.sourceRelativePath
    ? rootPath + "/source/" + sticker.sourceRelativePath
    : sticker.absolutePath;
  const src = toFileUrl(editing ? source : sticker.absolutePath);
  const length = range.end - range.start;
  const valid =
    range.start >= 0 &&
    range.end <= duration &&
    length >= 0.09999 &&
    length <= 3.000001;
  useEffect(() => {
    const clip = video.current;
    if (!clip || !playing) return;
    let frame: number;
    let previous = 0;
    const check = (now: number) => {
      if (
        editing &&
        valid &&
        (clip.currentTime >= range.end || clip.currentTime < range.start - 0.03)
      )
        clip.currentTime = range.start;
      if (now - previous >= 33) {
        setTime(clip.currentTime);
        previous = now;
      }
      frame = requestAnimationFrame(check);
    };
    frame = requestAnimationFrame(check);
    return () => cancelAnimationFrame(frame);
  }, [playing, editing, valid, range]);
  function seek(value: number) {
    if (!video.current) return;
    const position = Math.max(0, Math.min(value, duration));
    video.current.currentTime = position;
    setTime(position);
  }
  function play() {
    const clip = video.current;
    if (!clip) return;
    if (clip.paused)
      void clip.play().catch(() => setError("Could not play this file."));
    else clip.pause();
  }
  function switchSource(next: boolean) {
    setDuration(0);
    setTime(0);
    setError("");
    setPlaying(false);
    setEditing(next);
  }
  async function save(trim: Trim | null) {
    setBusy(true);
    setError("");
    try {
      await onTrim(trim);
      switchSource(false);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="loop">
      <div className="viewer" data-background={backdrop}>
        <video
          key={editing ? "original" : "webm"}
          ref={video}
          aria-label={editing ? "Original clip" : "Sticker loop"}
          src={src}
          muted
          loop
          playsInline
          preload="auto"
          autoPlay={
            !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
          }
          onClick={play}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onLoadedMetadata={(e) => {
            const seconds = e.currentTarget.duration;
            if (!Number.isFinite(seconds)) return;
            setDuration(seconds);
            if (editing) {
              setRange(sticker.trim ?? { start: 0, end: Math.min(3, seconds) });
              e.currentTarget.currentTime = sticker.trim?.start ?? 0;
            }
          }}
          onError={() =>
            setError("Could not play this file. Check the original video.")
          }
        />
        <div className="swatches">
          {["checker", "light", "dark"].map((bg) => (
            <button
              key={bg}
              aria-label={bg + " background"}
              title={bg + " background"}
              data-background={bg}
              aria-pressed={backdrop === bg}
              onClick={() => setBackdrop(bg)}
            />
          ))}
        </div>
      </div>
      <div className="transport">
        <span>{time.toFixed(2)} s</span>
        <button
          className="icon-tool"
          aria-label="Step back"
          onClick={() => {
            video.current?.pause();
            seek(time - 1 / 30);
          }}
        >
          <SkipPrevious />
        </button>
        <button
          className="icon-tool"
          aria-label={playing ? "Pause loop" : "Play loop"}
          onClick={play}
        >
          {playing ? <Pause /> : <PlayArrow />}
        </button>
        <button
          className="icon-tool"
          aria-label="Step forward"
          onClick={() => {
            video.current?.pause();
            seek(time + 1 / 30);
          }}
        >
          <SkipNext />
        </button>
        <span>{duration.toFixed(2)} s</span>
      </div>
      {editing ? (
        <>
          <div className="timeline">
            <Filmstrip src={src} duration={duration} />
            {!!duration && (
              <Slider
                value={[range.start, range.end]}
                min={0}
                max={duration}
                step={0.01}
                disableSwap
                getAriaLabel={(i) => (i ? "Loop end" : "Loop start")}
                onChange={(_, values, thumb) => {
                  if (!Array.isArray(values)) return;
                  const [start, end] = values;
                  setRange({ start, end });
                  seek(thumb === 0 ? start : Math.max(start, end - 0.25));
                }}
              />
            )}
          </div>
          <div className="trim-fields">
            {(["start", "end"] as const).map((field) => (
              <TextField
                key={field}
                type="number"
                label={field === "start" ? "Start (s)" : "End (s)"}
                size="small"
                value={range[field]}
                slotProps={{ htmlInput: { min: 0, max: duration, step: 0.01 } }}
                onChange={(e) => {
                  const value = Number(e.target.value);
                  setRange({ ...range, [field]: value });
                  seek(field === "start" ? value : range.start);
                }}
              />
            ))}
          </div>
          <p className={valid ? "" : "attention"}>
            {valid
              ? "Loop length " + length.toFixed(2) + " s"
              : "Choose 0.1–3 seconds within the source."}
          </p>
          <div className="actions">
            <Button
              color="inherit"
              disabled={busy}
              onClick={() => switchSource(false)}
            >
              Cancel
            </Button>
            <Button
              variant="contained"
              disabled={!valid || busy}
              onClick={() => save(range)}
            >
              {busy ? "Trimming…" : "Apply trim"}
            </Button>
          </div>
        </>
      ) : (
        <>
          <input
            type="range"
            aria-label="Scrub loop"
            min={0}
            max={duration}
            step={0.01}
            value={time}
            onChange={(event) => seek(event.currentTarget.valueAsNumber)}
          />
          <div className="actions">
            {canTrim && /\.(webm|mp4)$/i.test(source) && (
              <Button
                startIcon={<ContentCut />}
                onClick={() => switchSource(true)}
              >
                Trim video
              </Button>
            )}
            {sticker.trim && (
              <Button
                color="inherit"
                disabled={busy}
                onClick={() => save(null)}
              >
                Reset trim
              </Button>
            )}
          </div>
        </>
      )}
      {error && <Alert severity="error">{error}</Alert>}
    </section>
  );
}
