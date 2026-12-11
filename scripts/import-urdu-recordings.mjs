#!/usr/bin/env node
// =============================================================================
// import-urdu-recordings.mjs (v122) — turn a native speaker's recordings into
// the app's Urdu word audio.
//
//   node scripts/import-urdu-recordings.mjs <studio.zip | folder> [options]
//
// The usual input is the .zip the recording studio (public/studio/urdu.html,
// https://<site>/studio/urdu.html) downloads: speaker.json (their name and the
// permission they ticked) plus one file per word, named by its id
// (ur_0001.webm, ur_0002.m4a, …). A folder of files named the same way works
// too, with --speaker "Name" --consent (only if they really gave permission).
//
// Each take is checked (it must exist as a word, hold sound, and be a word's
// length once its silence is trimmed), then converted exactly as the Commons
// recordings were — silence trimmed at both ends, loudness-normalised to
// −18 LUFS, 24 kHz mono MP3 — to public/audio/ur/<id>.mp3, and listed with its
// speaker in scripts/assets/urdu-recorded-manifest.json. Then the audio index,
// the Credits page, the studio's word list and the inventory are rebuilt.
//
// Options
//   --replace        also replace words that already have a recording (from
//                    Commons, or from another speaker). Default: keep them.
//   --speaker NAME   for a folder without speaker.json
//   --consent        for a folder: the speaker gave permission to use them
//   --dry-run        check and report; write nothing
//   --out-dir DIR    (tests) where the MP3s go          [public/audio/ur]
//   --manifest FILE  (tests) the manifest to update     [scripts/assets/urdu-recorded-manifest.json]
//   --no-rebuild     don't rebuild the index, credits, studio list and inventory
// =============================================================================

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";

const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const val = (n, d) => { const i = args.indexOf(n); return i >= 0 && args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : d; };
const input = args.find((a, i) => !a.startsWith("--") && !["--speaker", "--out-dir", "--manifest"].includes(args[i - 1]));
const REPLACE = flag("--replace");
const DRY = flag("--dry-run");
const OUT_DIR = val("--out-dir", "public/audio/ur");
const MANIFEST = val("--manifest", "scripts/assets/urdu-recorded-manifest.json");
const REBUILD = !flag("--no-rebuild") && !DRY && OUT_DIR === "public/audio/ur";
// The same processing as scripts/import-commons-audio.mjs, so every voice in
// the app sits at the same loudness.
const FILTER =
  "silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.08," +
  "areverse,silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.08," +
  // asetnsamples: ffmpeg 6.1's loudnorm can deadlock on the frames
  // silenceremove passes on when a take has no silence to remove (a steady
  // 7 s tone hangs it at 0% CPU); fixed-size frames avoid it.
  "areverse,asetnsamples=n=1024,loudnorm=I=-18:TP=-2:LRA=7";
const MIN_S = 0.25, MAX_S = 4, SILENT_DB = -40;
const AUDIO = /^(ur_\d{4})\.(webm|m4a|mp4|ogg|opus|wav|mp3|aac|flac|caf|3gp|amr)$/i;

const die = (m) => { console.log(`\n  ✗ ${m}\n`); process.exit(1); };
if (!input) die("usage: node scripts/import-urdu-recordings.mjs <studio.zip | folder> [--replace] [--dry-run]");
if (!fs.existsSync(input)) die(`${input} doesn't exist`);
for (const tool of ["ffmpeg", "ffprobe"]) if (spawnSync(tool, ["-version"]).status !== 0) die(`${tool} isn't installed`);

// ---------------------------------------------------------------- unpack --
let dir = input;
let tmp = null;
if (fs.statSync(input).isFile()) {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "zaban-takes-"));
  // unzip refuses entries that climb out of the folder (../), so a hostile zip
  // can't write outside tmp.
  const r = spawnSync("unzip", ["-q", "-o", input, "-d", tmp]);
  if (r.status !== 0 && r.status !== 1) die(`couldn't open ${input} as a zip: ${String(r.stderr).trim()}`);
  dir = tmp;
}
const all = [];
(function walk(d, depth) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory() && depth < 2 && !e.name.startsWith("__MACOSX")) walk(p, depth + 1);
    else if (e.isFile()) all.push(p);
  }
})(dir, 0);

// --------------------------------------------------------------- speaker --
const speakerFile = all.find((p) => path.basename(p) === "speaker.json");
let speaker, consent, takeInfo = new Map();
if (speakerFile) {
  let s;
  try { s = JSON.parse(fs.readFileSync(speakerFile, "utf8")); } catch { die("speaker.json isn't valid JSON"); }
  if (s.format !== "zaban-studio/1" || s.language !== "ur") die(`speaker.json is ${s.format}/${s.language}, not a Zaban Urdu studio export`);
  speaker = String(s.speaker || "").trim().replace(/\s+/g, " ");
  consent = s.consent || {};
  for (const t of s.takes || []) takeInfo.set(t.id, t);
} else {
  speaker = String(val("--speaker", "")).trim().replace(/\s+/g, " ");
  consent = flag("--consent") ? { given: true, text: "Permission confirmed by the importer (--consent).", at: new Date().toISOString() } : {};
  if (!speaker) die("no speaker.json here: say who recorded these with --speaker \"Name\"");
}
if (speaker.length < 2 || speaker.length > 60) die(`the speaker's name "${speaker}" should be 2–60 characters`);
if (consent.given !== true) die(`${speaker} hasn't given permission to use these recordings (no consent in speaker.json, or no --consent)`);

// ------------------------------------------------------------ what exists --
const vocab = JSON.parse(fs.readFileSync("src/data/languages/ur.json", "utf8")).vocab;
const byId = new Map(vocab.map((v) => [v.id, v]));
const commons = new Set(JSON.parse(fs.readFileSync("scripts/assets/urdu-commons-manifest.json", "utf8")).used.map((u) => u.vocabId));
const manifest = fs.existsSync(MANIFEST) ? JSON.parse(fs.readFileSync(MANIFEST, "utf8")) : { about: "", consents: [], recordings: [] };
manifest.about = "Urdu words recorded for Zaban by native speakers (scripts/import-urdu-recordings.mjs). Each speaker's permission is in consents.";
const mine = new Map(manifest.recordings.map((r) => [r.id, r]));

const takes = all.map((p) => ({ p, m: path.basename(p).match(AUDIO) })).filter((t) => t.m);
const ignored = all.filter((p) => path.basename(p) !== "speaker.json" && !AUDIO.test(path.basename(p)) && !path.basename(p).startsWith("."));
if (!takes.length) die(`no recordings here (expected files named like ur_0001.webm)`);
const seen = new Set();

const report = { imported: [], kept: [], rejected: [] };
const probe = (f) => Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", f], { timeout: 30000 }).toString().trim());
const maxVolume = (f) => {
  const r = spawnSync("ffmpeg", ["-nostdin", "-hide_banner", "-nostats", "-i", f, "-af", "volumedetect", "-f", "null", "-"], { timeout: 60000 });
  const m = String(r.stderr).match(/max_volume:\s*(-?[\d.]+|-inf) dB/);
  return m ? (m[1] === "-inf" ? -Infinity : Number(m[1])) : null;
};
if (!DRY) fs.mkdirSync(OUT_DIR, { recursive: true });
const work = fs.mkdtempSync(path.join(os.tmpdir(), "zaban-convert-"));

for (const { p, m } of takes.sort((a, b) => a.m[1].localeCompare(b.m[1]))) {
  const id = m[1].toLowerCase();
  const v = byId.get(id);
  const label = v ? `${id} ${v.translit}` : id;
  if (!v) { report.rejected.push(`${label}: not an Urdu word in the course`); continue; }
  if (seen.has(id)) { report.rejected.push(`${label}: two takes for one word (${path.basename(p)}); kept the first`); continue; }
  seen.add(id);
  const prev = mine.get(id);
  if (!REPLACE && commons.has(id) && !prev) { report.kept.push(`${label}: already has a Commons recording (use --replace to swap it)`); continue; }
  if (!REPLACE && prev && prev.speaker !== speaker) { report.kept.push(`${label}: already recorded by ${prev.speaker} (use --replace)`); continue; }
  const vol = maxVolume(p);
  if (vol === null) { report.rejected.push(`${label}: not a sound file ffmpeg can read`); continue; }
  if (vol < SILENT_DB) { report.rejected.push(`${label}: almost silent (peak ${vol} dB) — nothing to hear`); continue; }
  const out = path.join(work, `${id}.mp3`);
  try {
    execFileSync("ffmpeg", ["-nostdin", "-hide_banner", "-loglevel", "error", "-y", "-i", p, "-af", FILTER, "-ac", "1", "-ar", "24000", "-b:a", "64k", out], { timeout: 60000, stdio: ["ignore", "pipe", "pipe"] });
  } catch (e) { report.rejected.push(`${label}: conversion failed (${String(e.message).split("\n")[0]})`); continue; }
  let dur = 0;
  try { dur = probe(out); } catch { dur = 0; }
  if (!(dur >= MIN_S)) { report.rejected.push(`${label}: only ${dur.toFixed(2)} s of sound once the silence is trimmed — too short for a word`); continue; }
  if (dur > MAX_S) { report.rejected.push(`${label}: ${dur.toFixed(2)} s of sound once trimmed — longer than a word (background noise, or more than the word?)`); continue; }
  const sha256 = createHash("sha256").update(fs.readFileSync(p)).digest("hex");
  const info = takeInfo.get(id) || {};
  const entry = {
    id, word: v.lemma, translit: v.translit, speaker,
    original: { file: path.basename(p), sha256, type: info.type || path.extname(p).slice(1) },
    recordedAt: info.recordedAt || null, importedAt: new Date().toISOString(), duration: Math.round(dur * 1000) / 1000,
  };
  const replaced = fs.existsSync(path.join(OUT_DIR, `${id}.mp3`));
  if (!DRY) {
    fs.copyFileSync(out, path.join(OUT_DIR, `${id}.mp3`));
    mine.set(id, entry);
  }
  report.imported.push(`${label}: ${entry.duration.toFixed(2)} s${replaced ? " (replaces the earlier recording)" : ""}`);
}
fs.rmSync(work, { recursive: true, force: true });
if (tmp) fs.rmSync(tmp, { recursive: true, force: true });

if (!DRY && report.imported.length) {
  if (!manifest.consents.some((c) => c.speaker === speaker && c.given === true)) {
    manifest.consents.push({ speaker, given: true, text: consent.text || "", at: consent.at || null });
  }
  manifest.recordings = [...mine.values()].sort((a, b) => a.id.localeCompare(b.id));
  fs.mkdirSync(path.dirname(MANIFEST), { recursive: true });
  fs.writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2) + "\n");
}

console.log(`\n  ${DRY ? "Would import" : "Imported"} ${report.imported.length} recording${report.imported.length === 1 ? "" : "s"} by ${speaker}`);
for (const l of report.imported) console.log(`    ✓ ${l}`);
if (report.kept.length) { console.log(`  Kept the existing recording for ${report.kept.length}:`); for (const l of report.kept) console.log(`    · ${l}`); }
if (report.rejected.length) { console.log(`  Rejected ${report.rejected.length} (ask for these again):`); for (const l of report.rejected) console.log(`    ✗ ${l}`); }
if (ignored.length) console.log(`  Ignored ${ignored.length} other file${ignored.length === 1 ? "" : "s"}: ${ignored.map((p) => path.basename(p)).slice(0, 5).join(", ")}${ignored.length > 5 ? "…" : ""}`);
if (report.imported.some((l) => l.includes("replaces"))) {
  console.log("  Note: a device that already saved the old recording keeps playing it (the service worker's\n" +
    "  audio cache doesn't expire). To refresh everyone, rename AUDIO in public/sw.js.");
}

if (REBUILD && report.imported.length) {
  for (const s of ["build-audio-index.mjs", "build-audio-credits.mjs", "build-urdu-studio.mjs", "build-inventory.mjs"]) {
    const f = fs.existsSync(`scripts/${s}`) ? `scripts/${s}` : null;
    if (!f) continue;
    const r = spawnSync(process.execPath, [f], { stdio: "inherit" });
    if (r.status !== 0) die(`${s} failed — fix that, then run it again`);
  }
  console.log("\n  Next: npm run check, listen to a few in the app, then commit public/audio/ur and the manifest.\n");
} else console.log("");
process.exit(report.imported.length || DRY ? 0 : 1);
