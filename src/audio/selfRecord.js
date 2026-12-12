// =============================================================================
// selfRecord.js (v123) — record the learner saying something, on the device,
// so they can hear themselves next to the native model.
//
// Speech recognition says WHETHER you were understood; it can't tell you what
// you sound like. Hearing your own voice straight after the model's is how
// people actually fix pronunciation (the classic "language lab" loop), and it
// works in every language — including the ones no browser can recognise.
//
// Deliberately separate from recognition: it records AFTER an attempt, never
// during one. On Android, Chrome's recogniser and a second microphone stream
// fight over the mic (the recogniser fails with "audio-capture"), so the two
// never overlap, and the stream is closed the moment a take ends.
//
// Nothing leaves the device: the take is an object URL in memory, revoked
// when the component that made it goes away.
// =============================================================================

const QUIET = 0.04;        // level (0..1) below which a frame counts as silence
const SPOKE = 0.08;        // a frame this loud means they've started talking
const FRAME_MS = 50;       // one envelope sample per 50 ms

export function selfRecordSupported() {
  return typeof window !== "undefined"
    && typeof window.MediaRecorder === "function"
    && !!navigator?.mediaDevices?.getUserMedia;
}

function pickType() {
  for (const t of ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus", "audio/webm"]) {
    try { if (window.MediaRecorder.isTypeSupported?.(t)) return t; } catch { /* old Safari */ }
  }
  return "";
}

/** Trim the quiet ends of an envelope (keeping a frame either side). */
export function trimEnvelope(levels, quiet = QUIET) {
  let a = 0, b = levels.length - 1;
  while (a < b && levels[a] < quiet) a++;
  while (b > a && levels[b] < quiet) b--;
  return levels.slice(Math.max(0, a - 1), Math.min(levels.length, b + 2));
}

/** Scale an envelope so its loudest frame is 1 (shape, not volume, is what to compare). */
export function normaliseEnvelope(levels) {
  const max = Math.max(0, ...levels);
  return max > 0 ? levels.map((v) => v / max) : levels.map(() => 0);
}

/**
 * Record one take. Returns { stop(), cancel(), done } — `done` resolves with
 * { url, blob, ms, envelope } (envelope: one 0..1 level per 50 ms, quiet ends
 * trimmed) or rejects with { code } (`unsupported`, `denied`, `no-mic`,
 * `silent`, `cancelled`, `failed`).
 *
 * It stops by itself `trailMs` after the learner stops talking, or at `maxMs`.
 * `onLevel(0..1)` is called about 20 times a second while recording.
 */
export function recordTake({ maxMs = 6000, trailMs = 900, onLevel } = {}) {
  let stream = null, recorder = null, ctx = null, timer = 0, cap = 0;
  let cancelled = false, stopRequested = false;
  const levels = [];
  const chunks = [];

  const release = () => {
    clearInterval(timer);
    clearTimeout(cap);
    try { stream?.getTracks().forEach((t) => t.stop()); } catch { /* already gone */ }
    // close() returns a promise that rejects if it's already closed (release
    // runs from both stop and cancel), so catch that rather than throw.
    const c = ctx;
    ctx = null;
    try { if (c && c.state !== "closed") c.close().catch(() => {}); } catch { /* already closed */ }
    stream = null;
  };

  const stop = () => {
    stopRequested = true;
    try { if (recorder && recorder.state !== "inactive") recorder.stop(); } catch { release(); }
  };

  const done = new Promise((resolve, reject) => {
    if (!selfRecordSupported()) { reject({ code: "unsupported" }); return; }
    // The audio context has to be made inside the tap that started this (Safari).
    try { ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch { ctx = null; }
    navigator.mediaDevices.getUserMedia({
      // No processing: noise suppression and auto-gain smear exactly the
      // sounds a learner is trying to compare.
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    }).then((s) => {
      if (cancelled) { s.getTracks().forEach((t) => t.stop()); reject({ code: "cancelled" }); return; }
      stream = s;
      let analyser = null, buf = null;
      if (ctx) {
        try {
          const src = ctx.createMediaStreamSource(stream);
          analyser = ctx.createAnalyser();
          analyser.fftSize = 1024;
          const mute = ctx.createGain();
          mute.gain.value = 0;
          src.connect(analyser);
          analyser.connect(mute);
          mute.connect(ctx.destination); // some browsers only run a connected graph
          buf = new Float32Array(analyser.fftSize);
          ctx.resume?.().catch(() => {});
        } catch { analyser = null; }
      }
      const type = pickType();
      try { recorder = new window.MediaRecorder(stream, type ? { mimeType: type } : undefined); } catch { recorder = new window.MediaRecorder(stream); }
      recorder.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
      const startedAt = Date.now();
      recorder.onstop = () => {
        const ms = Date.now() - startedAt;
        release();
        if (cancelled) { reject({ code: "cancelled" }); return; }
        const peak = Math.max(0, ...levels);
        if (analyser && peak < SPOKE) { reject({ code: "silent" }); return; }
        const blob = new Blob(chunks, { type: recorder.mimeType || type || "audio/webm" });
        if (!blob.size) { reject({ code: "failed" }); return; }
        resolve({ url: URL.createObjectURL(blob), blob, ms, envelope: normaliseEnvelope(trimEnvelope(levels)) });
      };
      recorder.onerror = () => { release(); reject({ code: "failed" }); };
      recorder.start();
      if (stopRequested) { stop(); return; }

      let spoke = false, quietFor = 0;
      timer = setInterval(() => {
        let level = 0;
        if (analyser) {
          analyser.getFloatTimeDomainData(buf);
          let sum = 0;
          for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
          level = Math.min(1, Math.sqrt(sum / buf.length) * 4);
        }
        levels.push(level);
        onLevel?.(level);
        if (level >= SPOKE) { spoke = true; quietFor = 0; }
        else if (spoke && level < QUIET) {
          quietFor += FRAME_MS;
          if (quietFor >= trailMs) stop();
        }
      }, FRAME_MS);
      cap = setTimeout(stop, maxMs);
    }).catch((e) => {
      release();
      const name = e?.name || "";
      reject({ code: name === "NotAllowedError" || name === "SecurityError" ? "denied" : name === "NotFoundError" ? "no-mic" : "failed" });
    });
  });

  return {
    done,
    stop,
    cancel() { cancelled = true; stop(); release(); },
  };
}

/**
 * The loudness envelope of a recording at `url` (one level per 50 ms, quiet
 * ends trimmed, scaled to 1) — the model's shape, drawn next to the learner's.
 * Resolves null when it can't be decoded.
 */
export async function envelopeOf(url) {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const data = await res.arrayBuffer();
    const AC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    if (!AC) return null;
    const ctx = new AC(1, 1, 44100);
    const audio = await new Promise((resolve, reject) => {
      const p = ctx.decodeAudioData(data, resolve, reject);
      if (p?.then) p.then(resolve, reject);
    });
    const ch = audio.getChannelData(0);
    const step = Math.max(1, Math.round(audio.sampleRate * (FRAME_MS / 1000)));
    const levels = [];
    for (let i = 0; i < ch.length; i += step) {
      let sum = 0;
      const end = Math.min(ch.length, i + step);
      for (let j = i; j < end; j++) sum += ch[j] * ch[j];
      levels.push(Math.min(1, Math.sqrt(sum / (end - i)) * 4));
    }
    return normaliseEnvelope(trimEnvelope(levels));
  } catch {
    return null;
  }
}
