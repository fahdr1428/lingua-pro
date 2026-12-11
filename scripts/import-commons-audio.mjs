// =============================================================================
// import-commons-audio.mjs — import REAL human recordings of Urdu words from
// Wikimedia Commons (Lingua Libre + Category:Urdu_pronunciation) for the
// Urdu vocabulary in src/data/languages/ur.json.
//
//   node scripts/import-commons-audio.mjs [--cache <dir>] [--no-convert]
//
// Steps
//   1. List every file in Category:Lingua_Libre_pronunciation-urd (and its
//      per-speaker subcategories, recursively) and the direct files of
//      Category:Urdu_pronunciation; fetch imageinfo (url, size, duration,
//      mime, extmetadata) in batches of 50.
//   2. Match each recording's transcription to vocab lemmas (and accept[]
//      alternatives) after normalisation (NFC, harakat and zero-width chars
//      removed, Arabic yeh/kaf/heh variants folded, spaces collapsed). Where a
//      word has several speakers, prefer the speaker who covers the most words
//      overall; the others are listed as alternatives in the manifest.
//   3. Download the chosen originals and convert with ffmpeg to
//      public/audio/ur/<id>.mp3 (silence trimmed, loudness normalised,
//      24 kHz mono 64 kb/s), then check the duration with ffprobe.
//   4. Write scripts/assets/urdu-commons-manifest.json (every Urdu file found)
//      and docs/URDU_AUDIO_CREDITS.md (attribution for every file used).
//
// Node 22, no dependencies: global fetch + child_process (ffmpeg/ffprobe).
// Requests are paced (one at a time, >= 1.1 s apart) and 429/5xx responses are
// retried after Retry-After. API responses and downloads are cached in the
// cache dir (default: $TMPDIR/urdu-commons-cache) so re-runs are cheap.
//
// This script does NOT rebuild src/data/audioIndex.js; run
// `npm run build-audio-index` separately when integrating the files.
// =============================================================================

import { mkdirSync, existsSync, readFileSync, writeFileSync, readdirSync, unlinkSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";

const API = "https://commons.wikimedia.org/w/api.php";
const UA = "lingua-pro-audio-import/1.0 (language-learning app; contact via GitHub repo)";
const LL_CATEGORY = "Category:Lingua_Libre_pronunciation-urd";
const URDU_CATEGORY = "Category:Urdu_pronunciation";
const VOCAB_FILE = "src/data/languages/ur.json";
const OUT_DIR = "public/audio/ur";
const MANIFEST = "scripts/assets/urdu-commons-manifest.json";
const CREDITS = "docs/URDU_AUDIO_CREDITS.md";
const MIN_DURATION = 0.25;
const MAX_DURATION = 4;
const FFMPEG_FILTER =
  "silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.08," +
  "areverse,silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.08," +
  // asetnsamples: ffmpeg 6.1's loudnorm can deadlock on the frames
  // silenceremove passes on when a take has no silence to remove (a steady
  // 7 s tone hangs it at 0% CPU); fixed-size frames avoid it.
  "areverse,asetnsamples=n=1024,loudnorm=I=-18:TP=-2:LRA=7";

const args = process.argv.slice(2);
const argVal = (name, dflt) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : dflt;
};
const CACHE = argVal("--cache", join(tmpdir(), "urdu-commons-cache"));
const CONVERT = !args.includes("--no-convert");
mkdirSync(join(CACHE, "api"), { recursive: true });
mkdirSync(join(CACHE, "src"), { recursive: true });

// ---------------------------------------------------------------- HTTP --------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let lastRequest = 0;
async function politeFetch(url) {
  for (let attempt = 1; ; attempt++) {
    const wait = lastRequest + 1100 - Date.now();
    if (wait > 0) await sleep(wait);
    lastRequest = Date.now();
    let res;
    try {
      res = await fetch(url, { headers: { "User-Agent": UA, "Api-User-Agent": UA } });
    } catch (e) {
      if (attempt >= 8) throw e;
      await sleep(2000 * attempt);
      continue;
    }
    if (res.ok) return res;
    if ((res.status === 429 || res.status >= 500) && attempt < 10) {
      const ra = Number(res.headers.get("retry-after")) || 5 * attempt;
      console.warn(`  ${res.status} — retrying in ${ra + 1}s (${url.slice(0, 90)}…)`);
      await sleep((ra + 1) * 1000);
      continue;
    }
    throw new Error(`HTTP ${res.status} for ${url}`);
  }
}

async function api(params) {
  const qs = new URLSearchParams({ format: "json", formatversion: "2", ...params });
  const url = `${API}?${qs}`;
  const key = createHash("sha1").update(url).digest("hex");
  const file = join(CACHE, "api", `${key}.json`);
  if (existsSync(file)) return JSON.parse(readFileSync(file, "utf8"));
  const json = await (await politeFetch(url)).json();
  if (json.error) throw new Error(`API error: ${JSON.stringify(json.error)}`);
  writeFileSync(file, JSON.stringify(json));
  return json;
}

async function categoryMembers(cat, type) {
  const out = [];
  let cont = {};
  for (;;) {
    const j = await api({ action: "query", list: "categorymembers", cmtitle: cat, cmtype: type, cmlimit: "500", ...cont });
    out.push(...j.query.categorymembers.map((m) => m.title));
    if (!j.continue) break;
    cont = j.continue;
  }
  return out;
}

// ----------------------------------------------------------- normalise --------
export function norm(s) {
  return String(s)
    .normalize("NFC")
    .replace(/[ً-ٰٟ]/g, "")
    .replace(/[​-‏⁦-⁩﻿]/g, "")
    .replace(/[يىے]$/u, (c) => (c === "ے" ? c : "ی")) // final ي/ى → ی (keep ے)
    .replace(/[يى]/g, "ی") // ي ى → ی
    .replace(/ك/g, "ک") // ك → ک
    .replace(/[هہە]/g, "ہ") // ه / ہ / ە → ہ
    .replace(/ۂ/g, "ہ") // ۂ → ہ (hamza dropped)
    .replace(/ۀ/g, "ہ") // ۀ → ہ
    .replace(/ة/g, "ۃ") // ة → ۃ
    .replace(/ـ/g, "") // tatweel
    .replace(/[،؟۔.,!?؛:"'()\[\]]/g, " ")
    .replace(/[_\s]+/g, " ")
    .trim()
    .toLowerCase();
}

// ------------------------------------------------------ parse file names ------
function parseTitle(title) {
  const name = title.replace(/^File:/, "");
  const ext = (name.match(/\.([a-z0-9]+)$/i) || [])[1]?.toLowerCase() ?? "";
  const base = name.replace(/\.[a-z0-9]+$/i, "");
  let m = base.match(/^LL-(Q\d+) \(([^)]+)\)-(.+)$/);
  if (m) {
    const rest = m[3];
    // Speaker names are Lingua Libre usernames (usually Latin script, may
    // contain hyphens); the transcription is Urdu script. Split at the first
    // hyphen that is followed by a non-Latin character; fall back to the
    // first hyphen.
    let split = -1;
    for (let i = 0; i < rest.length; i++) {
      if (rest[i] === "-" && /[^\u0000-ɏ]/.test(rest[i + 1] ?? "")) { split = i; break; }
    }
    if (split < 0) split = rest.indexOf("-");
    return { kind: "lingualibre", ext, langQid: m[1], speaker: rest.slice(0, split), transcription: rest.slice(split + 1) };
  }
  m = base.match(/^Ur[-_ ](.+)$/i);
  if (m) return { kind: "ur-prefix", ext, speaker: null, transcription: m[1].replace(/_/g, " ") };
  return { kind: "other", ext, speaker: null, transcription: base.replace(/_/g, " ") };
}

const stripHtml = (s) =>
  s == null ? null : String(s).replace(/<[^>]*>/g, "").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();

// --------------------------------------------------------------- main ---------
async function main() {
  // 1. LIST -------------------------------------------------------------------
  console.log("Listing categories…");
  const seenCats = new Set();
  const fileCats = new Map(); // title -> Set(category)
  const subcatsFound = { [LL_CATEGORY]: [], [URDU_CATEGORY]: [] };
  async function walk(cat, root, recurse) {
    cat = cat.replace(/ /g, "_");
    if (seenCats.has(cat)) return;
    seenCats.add(cat);
    for (const t of await categoryMembers(cat, "file")) {
      if (!fileCats.has(t)) fileCats.set(t, new Set());
      fileCats.get(t).add(cat);
    }
    const subs = await categoryMembers(cat, "subcat");
    subcatsFound[root].push(...subs);
    if (recurse) for (const s of subs) await walk(s, root, true);
  }
  await walk(LL_CATEGORY, LL_CATEGORY, true);
  await walk(URDU_CATEGORY, URDU_CATEGORY, false); // direct files only
  const titles = [...fileCats.keys()].sort();
  console.log(`  ${titles.length} files in ${seenCats.size} categories`);

  console.log("Fetching imageinfo…");
  const info = new Map();
  for (let i = 0; i < titles.length; i += 50) {
    const batch = titles.slice(i, i + 50);
    const j = await api({ action: "query", prop: "imageinfo", iiprop: "url|size|mime|extmetadata|user", titles: batch.join("|") });
    const norms = new Map((j.query.normalized || []).map((n) => [n.to, n.from]));
    for (const p of j.query.pages) {
      const t = norms.get(p.title) ?? p.title;
      info.set(t, { page: p, ii: p.imageinfo?.[0] ?? null });
    }
  }

  const records = titles.map((title) => {
    const { page, ii } = info.get(title) ?? {};
    const em = ii?.extmetadata ?? {};
    const parsed = parseTitle(title);
    return {
      title,
      fileUrl: ii?.url ?? null,
      pageUrl: ii?.descriptionurl ?? `https://commons.wikimedia.org/wiki/${encodeURIComponent(title.replace(/ /g, "_"))}`,
      categories: [...fileCats.get(title)].sort(),
      source: parsed.kind,
      transcription: parsed.transcription,
      normalized: norm(parsed.transcription),
      speaker: parsed.speaker ?? stripHtml(em.Artist?.value) ?? ii?.user ?? null,
      author: stripHtml(em.Artist?.value) ?? null,
      uploader: ii?.user ?? null,
      licenseShortName: stripHtml(em.LicenseShortName?.value) ?? null,
      licenseUrl: stripHtml(em.LicenseUrl?.value) ?? null,
      attributionRequired: em.AttributionRequired?.value ?? null,
      mime: ii?.mime ?? null,
      size: ii?.size ?? null,
      duration: ii?.duration ?? null,
      missing: !ii || page?.missing === true,
      matchedVocabId: null,
      matchedVia: null,
      used: false,
      outputFile: null,
      outputDuration: null,
      flags: [],
    };
  });
  for (const r of records) if (r.missing) r.flags.push("imageinfo-unavailable");

  // 2. MATCH ------------------------------------------------------------------
  const vocab = JSON.parse(readFileSync(VOCAB_FILE, "utf8")).vocab;
  const byNorm = new Map(); // norm -> [{id, via}]
  for (const v of vocab) {
    const forms = [{ lemma: v.lemma, via: "lemma" }, ...(v.accept ?? []).map((a) => ({ lemma: a.lemma, via: "accept" }))];
    for (const f of forms) {
      const k = norm(f.lemma);
      if (!byNorm.has(k)) byNorm.set(k, []);
      if (!byNorm.get(k).some((x) => x.id === v.id)) byNorm.get(k).push({ id: v.id, via: f.via, form: f.lemma });
    }
  }
  const candidates = new Map(); // vocab id -> [record]
  for (const r of records) {
    const hits = byNorm.get(r.normalized);
    if (!hits || r.missing) continue;
    // A recording may match several vocab ids (homographs); keep all.
    for (const h of hits) {
      if (!candidates.has(h.id)) candidates.set(h.id, []);
      candidates.get(h.id).push({ r, via: h.via });
    }
    r.matchedVocabId = hits.map((h) => h.id).join(",");
    r.matchedVia = hits.map((h) => h.via).join(",");
    if (hits.length > 1) r.flags.push("matches-multiple-vocab-ids");
  }
  // Speaker coverage: number of distinct vocab ids each speaker covers.
  const coverage = new Map();
  for (const [id, list] of candidates) for (const s of new Set(list.map((c) => c.r.speaker))) {
    if (!coverage.has(s)) coverage.set(s, new Set());
    coverage.get(s).add(id);
  }
  const speakerRank = [...coverage.entries()].sort((a, b) => b[1].size - a[1].size || String(a[0]).localeCompare(String(b[0])));
  const rankOf = new Map(speakerRank.map(([s], i) => [s, i]));
  const choices = new Map(); // id -> {chosen, alternatives}
  for (const [id, list] of candidates) {
    const sorted = [...list].sort(
      (a, b) =>
        rankOf.get(a.r.speaker) - rankOf.get(b.r.speaker) ||
        (a.via === "lemma" ? 0 : 1) - (b.via === "lemma" ? 0 : 1) ||
        (a.r.ext === "wav" || a.r.ext === "flac" ? 0 : 1) - (b.r.ext === "wav" || b.r.ext === "flac" ? 0 : 1) ||
        a.r.title.localeCompare(b.r.title),
    );
    choices.set(id, { chosen: sorted[0], alternatives: sorted.slice(1) });
  }

  // 3. CONVERT ----------------------------------------------------------------
  mkdirSync(OUT_DIR, { recursive: true });
  const used = [];
  // v122: a word a native speaker recorded for Zaban (import-urdu-recordings.mjs)
  // keeps that recording; Commons never overwrites it.
  const RECORDED = "scripts/assets/urdu-recorded-manifest.json";
  const ownIds = new Set(existsSync(RECORDED) ? JSON.parse(readFileSync(RECORDED, "utf8")).recordings.map((r) => r.id) : []);
  const ids = [...choices.keys()].filter((id) => !ownIds.has(id)).sort();
  for (const id of ids) {
    const { chosen } = choices.get(id);
    let r = chosen.r;
    const out = `${OUT_DIR}/${id}.mp3`;
    const tries = [chosen, ...choices.get(id).alternatives];
    let ok = false;
    for (const c of tries) {
      r = c.r;
      if (!CONVERT) { ok = existsSync(out); break; }
      try {
        const src = join(CACHE, "src", createHash("sha1").update(r.fileUrl).digest("hex") + "." + (r.ext || "bin"));
        if (!existsSync(src)) {
          const buf = Buffer.from(await (await politeFetch(r.fileUrl)).arrayBuffer());
          writeFileSync(src, buf);
        }
        execFileSync("ffmpeg", ["-nostdin", "-hide_banner", "-loglevel", "error", "-y", "-i", src, "-af", FFMPEG_FILTER, "-ac", "1", "-ar", "24000", "-b:a", "64k", out], { timeout: 60000 });
        ok = true;
        break;
      } catch (e) {
        r.flags.push(`conversion-failed: ${String(e.message).split("\n")[0]}`);
      }
    }
    if (!ok) continue;
    const dur = Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", out]).toString().trim());
    r.used = true;
    r.usedForVocabId = id;
    r.outputFile = out;
    r.outputDuration = Math.round(dur * 1000) / 1000;
    if (dur < MIN_DURATION) r.flags.push(`output-too-short (${dur.toFixed(2)}s < ${MIN_DURATION}s)`);
    if (dur > MAX_DURATION) r.flags.push(`output-too-long (${dur.toFixed(2)}s > ${MAX_DURATION}s)`);
    used.push({ id, r, alternatives: choices.get(id).alternatives.filter((a) => a.r !== r).map((a) => a.r.title) });
    console.log(`  ${id} ← ${r.title} (${dur.toFixed(2)}s)`);
  }
  // Remove stale mp3s from earlier runs that are no longer chosen.
  if (CONVERT) for (const f of readdirSync(OUT_DIR)) {
    const id = f.replace(/\.mp3$/, "");
    if (f.endsWith(".mp3") && !used.some((u) => u.id === id)) unlinkSync(`${OUT_DIR}/${f}`);
  }

  // 4. WRITE ------------------------------------------------------------------
  const vocabById = new Map(vocab.map((v) => [v.id, v]));
  const unmatched = vocab.filter((v) => !used.some((u) => u.id === v.id)).map((v) => ({ id: v.id, lemma: v.lemma, translit: v.translit, translation: v.translation }));
  const speakers = [...new Set(records.map((r) => r.speaker))];
  const manifest = {
    generatedBy: "scripts/import-commons-audio.mjs",
    generatedAt: new Date().toISOString(),
    sources: { categories: [...seenCats].sort(), subcategories: subcatsFound },
    normalisation:
      "NFC; harakat U+064B–U+065F and U+0670 removed; zero-width/bidi marks removed; ي ى→ی; ك→ک; ه ہ ە→ہ; ۂ→ہ; ة→ۃ; tatweel removed; punctuation→space; spaces collapsed",
    conversion: { ffmpegFilter: FFMPEG_FILTER, channels: 1, sampleRate: 24000, bitrate: "64k", durationFlags: { min: MIN_DURATION, max: MAX_DURATION } },
    summary: {
      filesFound: records.length,
      distinctSpeakers: speakers.length,
      speakerFileCounts: Object.fromEntries(speakers.map((s) => [s, records.filter((r) => r.speaker === s).length])),
      licences: Object.fromEntries([...new Set(records.map((r) => r.licenseShortName))].map((l) => [l, records.filter((r) => r.licenseShortName === l).length])),
      vocabWords: vocab.length,
      vocabWithRecording: used.length,
      speakerCoverageOfVocab: Object.fromEntries(speakerRank.map(([s, set]) => [s, set.size])),
      usedBySpeaker: Object.fromEntries([...new Set(used.map((u) => u.r.speaker))].map((s) => [s, used.filter((u) => u.r.speaker === s).length])),
      flagged: records.filter((r) => r.flags.length).map((r) => ({ title: r.title, vocabId: r.matchedVocabId, flags: r.flags })),
    },
    used: used.map((u) => ({ vocabId: u.id, lemma: vocabById.get(u.id).lemma, file: u.r.title, speaker: u.r.speaker, outputFile: u.r.outputFile, outputDuration: u.r.outputDuration, alternatives: u.alternatives })),
    vocabWithoutRecording: unmatched,
    files: records.map(({ normalized, ...r }) => r),
  };
  mkdirSync("scripts/assets", { recursive: true });
  writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2) + "\n");

  const md = [];
  md.push("# Urdu audio credits", "");
  md.push(
    `The ${used.length} Urdu word recordings in \`public/audio/ur/\` are real human recordings from [Wikimedia Commons](https://commons.wikimedia.org/), most of them made with [Lingua Libre](https://lingualibre.org/). They were imported by \`scripts/import-commons-audio.mjs\`; the full list of Urdu files found on Commons (used or not) is in \`scripts/assets/urdu-commons-manifest.json\`.`,
    "",
    `**Modifications:** each original recording was trimmed of leading and trailing silence, loudness-normalised (EBU R128, −18 LUFS) and converted to MP3 (24 kHz, mono, 64 kb/s). These files are adaptations of the originals and are distributed under the same licence as the original recording listed for each row below (licences of the recordings used: ${[...new Set(used.map((u) => u.r.licenseShortName))].sort().join(", ")}). Any CC BY / CC BY-SA recording requires this attribution to be kept with the file; CC BY-SA adaptations must carry the same licence.`,
    "",
    "| Word | Vocab id | Speaker | Licence | Source |",
    "|---|---|---|---|---|",
  );
  for (const u of used) {
    const v = vocabById.get(u.id);
    const lic = u.r.licenseUrl ? `[${u.r.licenseShortName}](${u.r.licenseUrl})` : (u.r.licenseShortName ?? "unknown");
    const who = u.r.author && u.r.author !== u.r.speaker ? `${u.r.speaker} (author: ${u.r.author})` : u.r.speaker;
    md.push(`| ${v.lemma} (${v.translit}) | ${u.id} | ${who} | ${lic} | [${u.r.title.replace(/\|/g, "\\|")}](${u.r.pageUrl}) |`);
  }
  md.push("");
  writeFileSync(CREDITS, md.join("\n"));

  console.log(`\nFiles: ${records.length}; speakers: ${speakers.length}; vocab with recording: ${used.length}/${vocab.length}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
