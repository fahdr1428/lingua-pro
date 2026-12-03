#!/usr/bin/env node
/**
 * validate-vocab.mjs — check every language file for the mistakes that actually
 * happen when content is added in bulk.
 *
 *   npm run validate-vocab            # all languages
 *   npm run validate-vocab -- ur pa   # just these
 *
 * Run it before every push. It exits non-zero on errors, so it can also sit in
 * CI later. This is content QA, not code QA — the render tests cover the app,
 * this covers the words.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { REGIONS } from "../src/data/personas.js";
import { LATIN_SCRIPT_LANGUAGES } from "../src/data/registry.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LANG_DIR = path.resolve(__dirname, "..", "src", "data", "languages");

const SCRIPTS = {
  ur: { name: "Urdu (Arabic script)", re: /[\u0600-\u06FF\u0750-\u077F]/ },
  pa: { name: "Punjabi (Shahmukhi)", re: /[\u0600-\u06FF\u0750-\u077F]/ },
  ar: { name: "Arabic", re: /[\u0600-\u06FF\u0750-\u077F]/ },
  hi: { name: "Hindi (Devanagari)", re: /[\u0900-\u097F]/ },
  bn: { name: "Bengali", re: /[\u0980-\u09FF]/ },
  ja: { name: "Japanese", re: /[\u3040-\u30FF\u4E00-\u9FFF]/ },
  ko: { name: "Korean (Hangul)", re: /[\uAC00-\uD7AF\u1100-\u11FF]/ },
  zh: { name: "Chinese", re: /[\u4E00-\u9FFF]/ },
  fa: { name: "Persian (Arabic script)", re: /[\u0600-\u06FF\u0750-\u077F]/ },
  ml: { name: "Malayalam", re: /[\u0D00-\u0D7F]/ },
  ta: { name: "Tamil", re: /[\u0B80-\u0BFF]/ },
};
// The Latin-script list lives in ONE place: src/data/registry.js. It used to be
// copied into six scripts, which had already drifted apart — import-vocab,
// measure-input and validate-journey never learned about de, tl or so, and none
// of them learned about vi or yo. That is the v92 bug (nine copies of the same
// set in src/) repeating itself in scripts/, so the fix is the same one.
const LATIN = LATIN_SCRIPT_LANGUAGES;

// v109 — the meanings in a gloss, for telling a homograph (खाना "food" and
// खाना "to eat": two words) from the same word entered twice. Commas inside
// parentheses don't split, and a leading to/the/a/an doesn't count.
const meanings = (t) => String(t || "").replace(/\([^)]*\)/g, " ").split(/[,;/]| or /)
  .map((m) => m.toLowerCase().replace(/\s+/g, " ").trim().replace(/^(to|the|a|an) /, "")).filter(Boolean);
// Arabic-script vowel marks don't make a different word: جوعان and جَوعان are one.
const HARAKAT = /[\u064B-\u065F\u0670]/g;
// v121 — nor does a nukta: Hindi had खुश and ख़ुश ("happy") as two words. The
// dot is a spelling choice for a borrowed sound, not a different word. (Only
// the nukta: Vietnamese and Yoruba tone marks DO make different words.)
const NUKTA = /[\u093C\u09BC\u0A3C\u0ABC\u0B3C]/g;
const bareLemma = (l) => String(l).normalize("NFD").replace(NUKTA, "").normalize("NFC").replace(HARAKAT, "").trim();
const tokensOfLemma = (l) => bareLemma(l).toLowerCase().replace(/[.,!?¿¡؟،]/g, " ").split(/\s+/).filter(Boolean);
const sameGloss = (a, b) => meanings(a).join("|") === meanings(b).join("|");

// v109 — a word filed under ANOTHER topic's unit. The v86 kinship batch went
// into "Numbers 1-10" in nine packs (it meant the Family unit and wrote u4),
// so a learner met their four uncles in the counting lesson; tired, sad and
// worried went into "Food & Drink". Only these named topics are checked —
// verbs are spread across units on purpose, so each has something to make
// sentences with — and hungry/thirsty belong with food.
// Languages whose every word has a "say it like" guide. Add a language here
// once it's complete, so it can't slip back.
const SAY_IT_LIKE_COMPLETE = new Set(["ur"]);

const TOPIC_UNIT = { Family: /family/i, Feelings: /feeling/i, Numbers: /number/i, Weather: /weather/i, Food: /food/i, Colors: /colou?r/i, Body: /body/i, Time: /\btime\b/i };
const FITS_ELSEWHERE = { Feelings: { Food: /hung|thirst/i } };

function checkLanguage(code) {
  const file = path.join(LANG_DIR, `${code}.json`);
  const d = JSON.parse(fs.readFileSync(file, "utf8"));
  const errors = [], warnings = [];
  const script = SCRIPTS[code];
  const unitIds = new Set((d.units || []).map((u) => u.id));
  const ids = new Set(), lemmas = new Map();

  // v121 — a word and a phrase built on it, glossed the same, are one thing
  // taught twice: Urdu had تھکا and تھکا ہوا, both just "tired". (A phrase that
  // means something more — مہربانی "please, kindness" and مہربانی کرکے
  // "please" — has a gloss of its own and is not reported.)
  {
    const words = (d.vocab || []).filter((w) => w.lemma && w.translation && !w.custom);
    for (const a of words) {
      const ta = tokensOfLemma(a.lemma);
      for (const b of words) {
        if (a === b) continue;
        const tb = tokensOfLemma(b.lemma);
        if (tb.length <= ta.length || !ta.every((t, i) => tb[i] === t)) continue;
        if (sameGloss(a.translation, b.translation)) {
          errors.push(`${b.id} "${b.lemma}" is ${a.id} "${a.lemma}" with more words and the same meaning ("${a.translation}") — the same thing taught twice`);
        }
      }
    }
  }

  for (const w of d.vocab || []) {
    const at = w.id || w.lemma || "(unknown)";

    if (!w.id) errors.push(`${at}: missing id`);
    else if (ids.has(w.id)) errors.push(`${w.id}: duplicate id`);
    else ids.add(w.id);

    if (!w.lemma) errors.push(`${at}: missing lemma`);
    if (!w.translation) errors.push(`${at}: missing translation`);

    // A learner who can't read the script yet relies entirely on this.
    if (!LATIN.has(code) && !w.translit) errors.push(`${at}: missing translit`);

    // Content in the wrong script fails silently in the UI — catch it here.
    if (script && w.lemma && !script.re.test(w.lemma)) {
      errors.push(`${at} ("${w.lemma}"): not in ${script.name}`);
    }

    // v121 — Urdu's "say it like" guide is complete (an outside review found
    // 105 of 264 missing, 17 of the 27 family words among them); keep it so.
    if (SAY_IT_LIKE_COMPLETE.has(code) && !w.pronunciation) errors.push(`${at} "${w.translit || w.lemma}": no "say it like" guide (pronunciation) — ${code} has one for every word`);

    if (!w.unit) errors.push(`${at}: missing unit`);
    else if (unitIds.size && !unitIds.has(w.unit)) {
      warnings.push(`${at}: unit "${w.unit}" not defined in units[]`);
    }

    if (w.lemma) {
      // German is the one language here where capitalisation is lexically
      // contrastive: Essen (food) and essen (to eat) are different words, as
      // are Sie (you, formal) and sie (she). Folding case would report both
      // pairs as duplicates and be wrong about it.
      const bare = bareLemma(w.lemma);
      const k = code === "de" ? bare : bare.toLowerCase();
      const other = lemmas.get(k);
      if (other) {
        // Same spelling and a shared meaning is the same word taught twice —
        // two cards, two sets of reviews, and two right answers in a quiz.
        const shared = meanings(w.translation).filter((m) => meanings(other.translation).includes(m));
        if (shared.length) errors.push(`${at} "${w.lemma}" is ${other.id} "${other.lemma}" again (both "${shared[0]}") — the same word taught twice`);
        else warnings.push(`${at}: lemma "${w.lemma}" also on ${other.id}`);
      } else lemmas.set(k, w);
    }

    const own = TOPIC_UNIT[w.category];
    const unitTitle = (d.units || []).find((u) => u.id === w.unit)?.title || "";
    if (own && unitTitle && !own.test(unitTitle) && (d.units || []).some((u) => own.test(u.title || ""))) {
      const [otherTopic] = Object.entries(TOPIC_UNIT).find(([c, re]) => c !== w.category && re.test(unitTitle)) || [];
      if (otherTopic && !FITS_ELSEWHERE[w.category]?.[otherTopic]?.test(w.translation)) {
        const home = (d.units || []).find((u) => own.test(u.title || ""));
        errors.push(`${at} "${w.translation}" (${w.category}) is filed under ${w.unit} "${unitTitle}" — it belongs in ${home.id} "${home.title}"`);
      }
    }

    for (const ex of w.examples || []) {
      if (!ex.native) errors.push(`${at}: example missing native text`);
      if (!ex.translation) warnings.push(`${at}: example missing translation`);
    }

    // v76 DIALECT FORMS. A wrong region id fails silently in the UI — the form
    // simply never shows — so it's checked here where it's loud.
    if (w.dialects) {
      const valid = new Set((REGIONS[code] || []).map((r) => r.id));
      for (const [regionId, form] of Object.entries(w.dialects)) {
        if (!valid.has(regionId)) {
          errors.push(`${at}: dialect "${regionId}" is not a variety of ${code} (have: ${[...valid].join(", ") || "none"})`);
        }
        if (!form?.lemma) errors.push(`${at}: dialect ${regionId} has no lemma`);
        if (!form?.translit) warnings.push(`${at}: dialect ${regionId} has no transliteration`);
        // A "dialect form" identical to the standard one teaches nothing and
        // makes the drill ask a question with two identical answers.
        if (form?.lemma && form.lemma === w.lemma) {
          errors.push(`${at}: dialect ${regionId} is identical to the standard form — drop it rather than implying a difference`);
        }
        if (script && form?.lemma && !script.re.test(form.lemma)) {
          errors.push(`${at}: dialect ${regionId} ("${form.lemma}") is not in ${script.name}`);
        }
      }
    }
  }

  // A unit with too few words produces thin, repetitive lessons.
  const perUnit = {};
  for (const w of d.vocab || []) perUnit[w.unit] = (perUnit[w.unit] || 0) + 1;
  for (const [u, n] of Object.entries(perUnit)) {
    if (n < 4) warnings.push(`unit ${u} has only ${n} word${n === 1 ? "" : "s"} — lessons will be thin`);
  }

  const dialectWords = (d.vocab || []).filter((w) => w.dialects && Object.keys(w.dialects).length).length;
  return { code, count: (d.vocab || []).length, dialectWords, errors, warnings };
}

const only = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const codes = (only.length ? only : fs.readdirSync(LANG_DIR)
  .filter((f) => f.endsWith(".json"))
  .map((f) => f.replace(/\.json$/, ""))).sort();

let totalErrors = 0, totalWarnings = 0, totalWords = 0;
console.log("");
for (const code of codes) {
  const r = checkLanguage(code);
  totalErrors += r.errors.length;
  totalWarnings += r.warnings.length;
  totalWords += r.count;
  const mark = r.errors.length ? "x" : r.warnings.length ? "!" : "ok";
  console.log(`  [${mark}] ${code}  ${String(r.count).padStart(4)} words` +
    (r.dialectWords ? `  ${r.dialectWords} with dialects` : "") +
    (r.errors.length ? `  ${r.errors.length} error(s)` : "") +
    (r.warnings.length ? `  ${r.warnings.length} warning(s)` : ""));
  r.errors.slice(0, 10).forEach((e) => console.log(`        x ${e}`));
  if (r.errors.length > 10) console.log(`        x …and ${r.errors.length - 10} more`);
  r.warnings.slice(0, 4).forEach((w) => console.log(`        ! ${w}`));
  if (r.warnings.length > 4) console.log(`        ! …and ${r.warnings.length - 4} more`);
}
console.log(`\n  ${codes.length} languages · ${totalWords} words · ${totalErrors} errors · ${totalWarnings} warnings\n`);
process.exit(totalErrors ? 1 : 0);
