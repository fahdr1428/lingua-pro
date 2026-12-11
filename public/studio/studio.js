// =============================================================================
// Zaban — Urdu recording studio (v122). A native speaker records the course's
// words one at a time and downloads them as one .zip, which
// scripts/import-urdu-recordings.mjs turns into the app's recordings.
//
// Nothing leaves the device: takes are kept in IndexedDB (so a reload or a
// locked phone doesn't lose them) until the speaker downloads the file. The
// page is plain script (the site's CSP allows no inline script and no other
// origin), with no dependencies: MediaRecorder for the takes, an AnalyserNode
// for the level meter and the "we heard nothing" check, and a small stored
// (uncompressed) zip writer — audio doesn't compress anyway.
// =============================================================================
"use strict";
(() => {
  const $ = (id) => document.getElementById(id);
  const STORE = "zaban-studio-ur";
  const MAX_MS = 5000;   // a word, not a sentence: stop on its own after 5 s
  const MIN_MS = 400;
  const QUIET = 0.02;    // peak amplitude below this: nothing was heard
  const LOUD = 0.98;     // at or above: probably clipped
  const CONSENT = $("consent-text").textContent.trim();

  let words = [];
  let list = [];
  let index = 0;
  const takes = new Map(); // id -> { blob, type, ms, at, peak }
  let meta = { name: "", consent: false, consentAt: null, set: "missing", at: {} };
  let stream = null, recorder = null, chunks = [], recStart = 0, autoStop = 0;
  let ctx = null, analyser = null, peak = 0, raf = 0, player = null, playerUrl = "";

  // ---------------------------------------------------------------- storage --
  const saveMeta = () => { try { localStorage.setItem(STORE, JSON.stringify(meta)); } catch { /* private mode */ } };
  const loadMeta = () => { try { return JSON.parse(localStorage.getItem(STORE) || "null"); } catch { return null; } };
  let dbPromise = null;
  const db = () => (dbPromise ||= new Promise((resolve) => {
    try {
      const req = indexedDB.open(STORE, 1);
      req.onupgradeneeded = () => req.result.createObjectStore("takes");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch { resolve(null); }
  }));
  async function idb(mode, fn) {
    const d = await db();
    if (!d) return null;
    return new Promise((resolve) => {
      try {
        const tx = d.transaction("takes", mode);
        const out = fn(tx.objectStore("takes"));
        tx.oncomplete = () => resolve(out?.result ?? true);
        tx.onerror = tx.onabort = () => resolve(null);
      } catch { resolve(null); }
    });
  }
  async function loadTakes() {
    const d = await db();
    if (!d) return;
    await new Promise((resolve) => {
      try {
        const cur = d.transaction("takes").objectStore("takes").openCursor();
        cur.onsuccess = () => {
          const c = cur.result;
          if (!c) return resolve();
          if (c.value && c.value.blob) takes.set(String(c.key), c.value);
          c.continue();
        };
        cur.onerror = () => resolve();
      } catch { resolve(); }
    });
  }

  // ------------------------------------------------------------------- view --
  function status(text, kind = "") {
    const el = $("status");
    el.textContent = text;
    el.className = "status" + (kind ? " " + kind : "");
  }
  const current = () => list[index];

  function render() {
    const w = current();
    if (!w) return;
    $("word").textContent = w.word;
    $("translit").textContent = w.translit;
    $("meaning").textContent = w.meaning;
    const done = list.filter((x) => takes.has(x.id)).length;
    $("progress-text").textContent = `${done} of ${list.length} recorded`;
    $("position").textContent = `Word ${index + 1} of ${list.length}`;
    $("progress-bar").style.width = `${list.length ? (100 * done) / list.length : 0}%`;
    const has = takes.has(w.id);
    $("play").disabled = !has || !!recorder;
    $("redo").disabled = !has || !!recorder;
    $("prev").disabled = index === 0 || !!recorder;
    $("next").disabled = index >= list.length - 1 || !!recorder;
    $("record").textContent = recorder ? "Stop" : has ? "Record again" : "Record";
    $("record").classList.toggle("on", !!recorder);
    $("record").setAttribute("aria-pressed", recorder ? "true" : "false");
    const n = takes.size;
    $("download").disabled = n === 0 || !!recorder;
    $("download").textContent = n ? `Download ${n} recording${n === 1 ? "" : "s"} (.zip)` : "Download recordings";
    for (const b of $("grid").children) {
      b.classList.toggle("done", takes.has(b.dataset.id));
      b.classList.toggle("here", b.dataset.id === w.id);
    }
  }

  function buildGrid() {
    const g = $("grid");
    g.textContent = "";
    list.forEach((w, i) => {
      const b = document.createElement("button");
      b.type = "button";
      b.dataset.id = w.id;
      const u = document.createElement("span");
      u.className = "u";
      u.lang = "ur";
      u.textContent = w.word;
      b.append(u, document.createTextNode(w.translit));
      b.setAttribute("aria-label", `${w.translit}, ${w.meaning}`);
      b.addEventListener("click", () => go(i));
      g.append(b);
    });
  }

  function go(i) {
    if (recorder) return;
    stopPlayback();
    index = Math.max(0, Math.min(list.length - 1, i));
    meta.at[meta.set] = list[index]?.id;
    saveMeta();
    status(takes.has(current().id) ? "Recorded. Play it back, record it again, or go on." : "");
    render();
  }

  // ------------------------------------------------------------- recording --
  function pickType() {
    if (!window.MediaRecorder) return null;
    for (const t of ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus", "audio/webm"]) {
      try { if (MediaRecorder.isTypeSupported(t)) return t; } catch { /* old Safari */ }
    }
    return "";
  }
  function micMessage(e) {
    if (!navigator.mediaDevices?.getUserMedia) return "This browser can't record here. Open the page in Chrome or Safari.";
    if (e?.name === "NotAllowedError" || e?.name === "SecurityError") return "Zaban needs the microphone to record. Allow it in your browser's settings for this site, then tap Record again.";
    if (e?.name === "NotFoundError") return "No microphone was found on this device.";
    return `The microphone didn't start (${e?.name || "unknown error"}). Close other apps using it and try again.`;
  }

  async function startRecording() {
    if (recorder) return;
    stopPlayback();
    const type = pickType();
    if (type === null) { status("This browser can't record audio. Open the page in Chrome or Safari.", "warn"); return; }
    // The audio context has to be made inside the tap (Safari).
    if (!ctx) { try { ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch { ctx = null; } }
    try {
      if (!stream) {
        stream = await navigator.mediaDevices.getUserMedia({
          // No processing: the importer evens out loudness, and noise
          // suppression smears exactly the sounds a learner needs to hear.
          audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 },
        });
        if (ctx) {
          const src = ctx.createMediaStreamSource(stream);
          analyser = ctx.createAnalyser();
          analyser.fftSize = 1024;
          const mute = ctx.createGain();
          mute.gain.value = 0;
          src.connect(analyser);
          analyser.connect(mute);
          mute.connect(ctx.destination); // some browsers only run a connected graph
        }
      }
    } catch (e) { status(micMessage(e), "warn"); return; }
    try { await ctx?.resume(); } catch { /* the meter is a nicety */ }
    chunks = [];
    peak = 0;
    try { recorder = new MediaRecorder(stream, type ? { mimeType: type } : undefined); } catch { recorder = new MediaRecorder(stream); }
    recorder.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
    recorder.onstop = finishRecording;
    recorder.start();
    recStart = performance.now();
    autoStop = setTimeout(stopRecording, MAX_MS);
    status("Recording… say the word, then tap Stop.");
    meter();
    render();
  }

  function stopRecording() {
    clearTimeout(autoStop);
    if (recorder && recorder.state !== "inactive") recorder.stop();
  }

  function meter() {
    if (!analyser) return;
    const buf = new Float32Array(analyser.fftSize);
    const tick = () => {
      analyser.getFloatTimeDomainData(buf);
      let m = 0;
      for (let i = 0; i < buf.length; i++) { const a = Math.abs(buf[i]); if (a > m) m = a; }
      if (m > peak) peak = m;
      $("meter").style.width = `${Math.min(100, m * 140)}%`;
      raf = requestAnimationFrame(tick);
    };
    tick();
  }

  async function finishRecording() {
    cancelAnimationFrame(raf);
    $("meter").style.width = "0";
    const ms = Math.round(performance.now() - recStart);
    const type = (recorder && recorder.mimeType) || chunks[0]?.type || "audio/webm";
    const blob = new Blob(chunks, { type });
    recorder = null;
    const w = current();
    if (ms < MIN_MS || blob.size < 400) {
      status("That was too short to keep. Tap Record, say the word, then tap Stop.", "warn");
      return render();
    }
    if (analyser && peak < QUIET) {
      status("We couldn't hear anything. Check the microphone isn't muted or covered, then try again.", "warn");
      return render();
    }
    const take = { blob, type, ms, at: new Date().toISOString(), peak: Math.round(peak * 1000) / 1000 };
    takes.set(w.id, take);
    const saved = await idb("readwrite", (st) => st.put(take, w.id));
    if (!saved) status("Recorded, but this browser can't keep it after the page closes. Download before you leave.", "warn");
    else if (analyser && peak >= LOUD) status("Saved, but it was very loud. If it sounds harsh, record it again a little further away.", "warn");
    else status("Saved. Play it back, or go on to the next word.", "good");
    render();
  }

  // -------------------------------------------------------------- playback --
  function stopPlayback() {
    if (player) { player.pause(); player = null; }
    if (playerUrl) { URL.revokeObjectURL(playerUrl); playerUrl = ""; }
  }
  function play() {
    const t = takes.get(current().id);
    if (!t) return;
    stopPlayback();
    playerUrl = URL.createObjectURL(t.blob);
    player = new Audio(playerUrl);
    player.play().catch(() => status("This take won't play here, but it's saved.", "warn"));
  }
  async function deleteTake() {
    const id = current().id;
    stopPlayback();
    takes.delete(id);
    await idb("readwrite", (st) => st.delete(id));
    status("Deleted. Record it again when you're ready.");
    render();
  }

  // ------------------------------------------------------------------- zip --
  const CRC = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
    return t;
  })();
  function crc32(bytes) {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) c = CRC[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }
  /** A stored (uncompressed) zip of [{ name, data: Uint8Array }]. */
  function zip(files) {
    const enc = new TextEncoder();
    const d = new Date();
    const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
    const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    const parts = [];
    const central = [];
    let offset = 0;
    for (const f of files) {
      const name = enc.encode(f.name);
      const crc = crc32(f.data);
      const local = new DataView(new ArrayBuffer(30));
      local.setUint32(0, 0x04034b50, true); local.setUint16(4, 20, true); local.setUint16(6, 0x0800, true);
      local.setUint16(8, 0, true); local.setUint16(10, time, true); local.setUint16(12, date, true);
      local.setUint32(14, crc, true); local.setUint32(18, f.data.length, true); local.setUint32(22, f.data.length, true);
      local.setUint16(26, name.length, true); local.setUint16(28, 0, true);
      parts.push(new Uint8Array(local.buffer), name, f.data);
      const cen = new DataView(new ArrayBuffer(46));
      cen.setUint32(0, 0x02014b50, true); cen.setUint16(4, 20, true); cen.setUint16(6, 20, true); cen.setUint16(8, 0x0800, true);
      cen.setUint16(10, 0, true); cen.setUint16(12, time, true); cen.setUint16(14, date, true);
      cen.setUint32(16, crc, true); cen.setUint32(20, f.data.length, true); cen.setUint32(24, f.data.length, true);
      cen.setUint16(28, name.length, true); cen.setUint32(42, offset, true);
      central.push(new Uint8Array(cen.buffer), name);
      offset += 30 + name.length + f.data.length;
    }
    const size = central.reduce((s, p) => s + p.length, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
    end.setUint32(12, size, true); end.setUint32(16, offset, true);
    return new Blob([...parts, ...central, new Uint8Array(end.buffer)], { type: "application/zip" });
  }
  const extFor = (type) => (/mp4|aac|m4a/.test(type) ? "m4a" : /ogg/.test(type) ? "ogg" : /wav/.test(type) ? "wav" : /mpeg/.test(type) ? "mp3" : "webm");

  async function download() {
    $("download-error").textContent = "";
    try {
      const byId = new Map(words.map((w) => [w.id, w]));
      const files = [];
      const index = [];
      for (const [id, t] of [...takes.entries()].sort(([a], [b]) => a.localeCompare(b))) {
        const name = `${id}.${extFor(t.type)}`;
        files.push({ name, data: new Uint8Array(await t.blob.arrayBuffer()) });
        index.push({ id, file: name, word: byId.get(id)?.word || "", translit: byId.get(id)?.translit || "", type: t.type, ms: t.ms, recordedAt: t.at, peak: t.peak });
      }
      const speaker = {
        format: "zaban-studio/1",
        language: "ur",
        speaker: meta.name,
        consent: { given: meta.consent === true, text: CONSENT, at: meta.consentAt },
        exportedAt: new Date().toISOString(),
        takes: index,
      };
      files.unshift({ name: "speaker.json", data: new TextEncoder().encode(JSON.stringify(speaker, null, 2)) });
      const blob = zip(files);
      const slug = meta.name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "speaker";
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `zaban-urdu-${slug}-${new Date().toISOString().slice(0, 10)}.zip`;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
      $("done-text").textContent = `Downloaded ${files.length - 1} recordings. Send that file back to whoever asked you to record: by email, WhatsApp or Google Drive. You can keep recording and download again; the new file will hold everything.`;
    } catch (e) {
      $("download-error").textContent = `The download didn't work (${e?.message || e}). Your recordings are still here; try again.`;
    }
  }

  // ------------------------------------------------------------------ flow --
  function chooseList() {
    list = meta.set === "all" ? words : words.filter((w) => !w.recorded);
    const at = list.findIndex((w) => w.id === meta.at[meta.set]);
    const firstOpen = list.findIndex((w) => !takes.has(w.id));
    index = at >= 0 ? at : firstOpen >= 0 ? firstOpen : 0;
  }

  function start() {
    const name = $("name").value.trim().replace(/\s+/g, " ");
    const consent = $("consent").checked;
    const err = $("intro-error");
    if (name.length < 2) { err.textContent = "Add your name, so the app can credit you."; $("name").focus(); return; }
    if (!consent) { err.textContent = "Tick the permission box to go on. Without it, the app can't use your recordings."; $("consent").focus(); return; }
    err.textContent = "";
    meta.name = name;
    if (!meta.consent) meta.consentAt = new Date().toISOString();
    meta.consent = true;
    meta.set = document.querySelector("input[name=set]:checked")?.value === "all" ? "all" : "missing";
    saveMeta();
    chooseList();
    buildGrid();
    $("intro").hidden = true;
    $("studio").hidden = false;
    status(takes.size ? `Welcome back. ${takes.size} recordings are saved on this device.` : "Tap Record when you're ready.");
    render();
    window.scrollTo(0, 0);
  }

  function bind() {
    $("start").addEventListener("click", start);
    $("record").addEventListener("click", () => (recorder ? stopRecording() : startRecording()));
    $("play").addEventListener("click", play);
    $("redo").addEventListener("click", deleteTake);
    $("prev").addEventListener("click", () => go(index - 1));
    $("next").addEventListener("click", () => go(index + 1));
    $("download").addEventListener("click", download);
    document.addEventListener("keydown", (e) => {
      if ($("studio").hidden || e.target.closest?.("input, textarea, select") || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === " " && !e.target.closest?.("button")) { e.preventDefault(); recorder ? stopRecording() : startRecording(); }
      else if (e.key === "p" || e.key === "P") play();
      else if (e.key === "ArrowRight") go(index + 1);
      else if (e.key === "ArrowLeft") go(index - 1);
    });
    document.addEventListener("visibilitychange", () => { if (document.hidden && recorder) stopRecording(); });
  }

  async function init() {
    bind();
    const saved = loadMeta();
    if (saved && typeof saved === "object") meta = { ...meta, ...saved, at: saved.at || {} };
    $("name").value = meta.name || "";
    $("consent").checked = meta.consent === true;
    const radio = document.querySelector(`input[name=set][value=${meta.set === "all" ? "all" : "missing"}]`);
    if (radio) radio.checked = true;
    try {
      const res = await fetch("/studio/urdu-words.json", { cache: "no-cache" });
      words = (await res.json()).words;
    } catch {
      $("intro-error").textContent = "The word list didn't load. Check the connection and reload the page.";
      $("start").disabled = true;
      return;
    }
    await loadTakes();
    $("count-missing").textContent = `The ${words.filter((w) => !w.recorded).length} words without a real recording yet`;
    $("count-all").textContent = `All ${words.length} words`;
  }
  init();
})();
