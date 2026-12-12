// =============================================================================
// CompareVoice (v123) — hear yourself next to the native model.
//
// After an attempt, the learner records a take (it stops by itself once they
// pause), then hears the model and themselves back to back, with the shape of
// each drawn on the same time scale: a word said too long, a syllable dropped
// or a stress in the wrong place is visible as well as audible.
//
// The model's shape is drawn only when it is a real recording (an MP3 the app
// ships); a device voice has no audio the page can read. The learner's take
// never leaves the device (src/audio/selfRecord.js).
//
// Renders nothing where recording isn't possible (no MediaRecorder).
// =============================================================================

import React, { useEffect, useRef, useState } from "react";
import { recordTake, envelopeOf, selfRecordSupported } from "../audio/selfRecord.js";
import { stopSpeaking } from "../audio/tts.js";
import { cancelVoice } from "../audio/voice.js";
import "./CompareVoice.css";

const MESSAGES = {
  denied: "The microphone is blocked for this site. Allow it in your browser's settings to hear yourself.",
  "no-mic": "No microphone was found on this device.",
  silent: "I didn't hear anything. Try again, a little closer to the microphone.",
  unsupported: "This browser can't record audio.",
  failed: "Recording didn't work on this device.",
};
const BAR = 4;          // viewBox units per 50 ms frame
const MAX_FRAMES = 80;  // four seconds; anything longer is squeezed to fit

function resample(env, n) {
  if (env.length <= n) return env;
  const out = [];
  for (let i = 0; i < n; i++) {
    const a = Math.floor((i * env.length) / n), b = Math.max(a + 1, Math.floor(((i + 1) * env.length) / n));
    out.push(Math.max(...env.slice(a, b)));
  }
  return out;
}

/**
 * One voice's shape, on a time scale shared with the other: both are drawn
 * in a box `frames` long (the longer of the two), so a take twice as long as
 * the model's is twice as wide. Past four seconds both are squeezed equally.
 */
function Wave({ env, frames, playing }) {
  const total = Math.min(Math.max(frames, 1), MAX_FRAMES);
  const scale = total / Math.max(frames, 1);
  const bars = resample(env, Math.max(1, Math.round(env.length * scale)));
  return (
    <svg className={`cmp-wave${playing ? " cmp-wave-live" : ""}`} viewBox={`0 0 ${total * BAR} 28`} preserveAspectRatio="none" aria-hidden="true">
      {bars.map((v, i) => {
        const h = Math.max(2, Math.round(v * 26));
        return <rect key={i} x={i * BAR} y={14 - h / 2} width={BAR - 1.5} height={h} rx="1" />;
      })}
    </svg>
  );
}

export function CompareVoice({ guideName = "Model", playModel, modelUrl = null }) {
  const [state, setState] = useState("idle"); // idle | recording | model | you
  const [take, setTake] = useState(null);     // { url, ms, envelope }
  const [modelEnv, setModelEnv] = useState(null);
  const [level, setLevel] = useState(0);
  const [error, setError] = useState("");
  const rec = useRef(null);
  const player = useRef(null);
  const alive = useRef(true);
  const takeRef = useRef(null);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      try { rec.current?.cancel(); } catch { /* nothing recording */ }
      try { player.current?.pause(); } catch { /* nothing playing */ }
      if (takeRef.current?.url) URL.revokeObjectURL(takeRef.current.url);
    };
  }, []);

  useEffect(() => {
    let off = false;
    setModelEnv(null);
    if (modelUrl) envelopeOf(modelUrl).then((e) => { if (!off && alive.current) setModelEnv(e); });
    return () => { off = true; };
  }, [modelUrl]);

  if (!selfRecordSupported()) return null;

  const quiet = () => {
    try { player.current?.pause(); } catch { /* fine */ }
    try { stopSpeaking(); } catch { /* fine */ }
    try { cancelVoice(); } catch { /* fine */ }
  };

  async function playTheModel() {
    quiet();
    setState("model");
    try { await playModel?.(); } catch { /* the model's own fallbacks handle this */ }
    if (alive.current) setState((s) => (s === "model" ? "idle" : s));
  }

  async function playYou(t = takeRef.current) {
    if (!t) return;
    quiet();
    const a = new Audio(t.url);
    player.current = a;
    setState("you");
    await new Promise((resolve) => {
      a.onended = resolve;
      a.onpause = resolve;
      a.onerror = resolve;
      a.play().catch(resolve);
    });
    if (alive.current && player.current === a) setState("idle");
  }

  async function record() {
    setError("");
    quiet();
    setLevel(0);
    setState("recording");
    const r = recordTake({ onLevel: (l) => { if (alive.current) setLevel(l); } });
    rec.current = r;
    let t;
    try {
      t = await r.done;
    } catch (e) {
      if (!alive.current || e?.code === "cancelled") return;
      setState("idle");
      setError(MESSAGES[e?.code] || MESSAGES.failed);
      return;
    }
    if (!alive.current) { URL.revokeObjectURL(t.url); return; }
    if (takeRef.current?.url) URL.revokeObjectURL(takeRef.current.url);
    takeRef.current = t;
    setTake(t);
    setState("idle");
    // The comparison itself: the model, a breath, then you.
    await playTheModel();
    if (!alive.current) return;
    await new Promise((res) => setTimeout(res, 250));
    if (alive.current && takeRef.current === t) await playYou(t);
  }

  const frames = Math.max(modelEnv?.length || 0, take?.envelope?.length || 0, 20);
  const recording = state === "recording";
  const status = error
    || (recording ? "Listening… say it, then pause."
      : state === "model" ? `${guideName}…`
      : state === "you" ? "…and you."
      : take ? "Listen for what's different: length, stress, the vowels." : "");

  return (
    <div className="cmp" data-testid="compare-voice" data-state={state}>
      <div className="cmp-head">
        <span className="cmp-title">Hear yourself</span>
        <span className="cmp-note">Stays on this device</span>
      </div>
      <div className="cmp-rows">
        <button type="button" className={`cmp-row${state === "model" ? " cmp-row-live" : ""}`} onClick={playTheModel} disabled={recording} aria-label={`Play ${guideName}`} data-testid="compare-model">
          <span className="cmp-who">{guideName}</span>
          {modelEnv ? <Wave env={modelEnv} frames={frames} playing={state === "model"} /> : <span className="cmp-empty">tap to hear</span>}
        </button>
        <button type="button" className={`cmp-row cmp-row-you${state === "you" ? " cmp-row-live" : ""}`} onClick={() => playYou()} disabled={!take || recording} aria-label="Play your recording" data-testid="compare-you">
          <span className="cmp-who">You</span>
          {take ? <Wave env={take.envelope} frames={frames} playing={state === "you"} /> : <span className="cmp-empty">not recorded yet</span>}
        </button>
      </div>
      <button
        type="button"
        className={`cmp-rec${recording ? " cmp-rec-on" : ""}`}
        onClick={recording ? () => rec.current?.stop() : record}
        aria-pressed={recording}
        data-testid="compare-record"
      >
        <span className="cmp-dot" aria-hidden="true" style={recording ? { transform: `scale(${1 + Math.min(level, 1) * 0.9})` } : undefined} />
        {recording ? "Stop" : take ? "Record again" : "Record yourself"}
      </button>
      <div className={`cmp-status${error ? " cmp-status-error" : ""}`} role="status" aria-live="polite">{status}</div>
    </div>
  );
}

export default CompareVoice;
