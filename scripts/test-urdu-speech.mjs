// =============================================================================
// test-urdu-speech.mjs (v122) — Urdu as a Hindi voice says it, and as a Hindi
// recogniser hears it.
//
// Most phones have no Urdu voice and no browser has an Urdu recogniser, so
// Urdu is spoken by a Hindi voice and heard by a Hindi recogniser, both in
// Devanagari (voices.js, speech.js). The Devanagari used to be a letter-by-
// letter conversion of the romanisation, which can't tell a long vowel from a
// short one or خ from کھ — so the voice said the wrong word: dikhana "to show"
// came out दिखना, "to be seen".
//
// Checked here:
//   · every Urdu word in everything the app speaks — the words, their example
//     sentences, the journey's conversations, Conversations, Reading, Grammar,
//     Sentence Lab — has a hand-written spelling (urduDevanagari.js), so no
//     word of it is guessed;
//   · every spelling is Devanagari, and the words the old conversion got wrong
//     are right;
//   · look-alike words (میں "main"/"mein") follow the line's romanisation;
//   · a perfect attempt, as a Hindi recogniser would write it, passes the
//     speaking check for every word.
// It also reports how many words the old conversion said wrong.
// =============================================================================

import { loadPack } from "./lib/inventory.mjs";
import { getStops } from "../src/data/journey.js";
import { CONVERSATIONS } from "../src/data/conversations.js";
import { PASSAGES } from "../src/data/passages.js";
import { GRAMMAR } from "../src/data/grammar.js";
import { SENTENCE_PATTERNS } from "../src/data/sentencePatterns.js";
import { WORDS, BY_ROMAN } from "../src/audio/urduDevanagari.js";
import { registerSpellings, spellFor, normUrdu } from "../src/audio/spellings.js";
import { toDevanagari } from "../src/audio/romanise.js";
import { scoreAttempt } from "../src/audio/speech.js";

let checks = 0;
const problems = [];
const check = (cond, msg) => { checks++; if (!cond) problems.push(msg); };
const URDU = /[؀-ۿ]/;

// ---- everything the app speaks in Urdu ----------------------------------------
const lines = [];   // { native, translit, where }
const pack = loadPack("ur");
for (const v of pack.vocab) {
  lines.push({ native: v.lemma, translit: v.translit, where: v.id });
  for (const e of v.examples || []) lines.push({ native: e.native, translit: e.translit, where: `${v.id} example` });
}
for (const s of getStops("ur")) for (const side of ["they", "you"]) if (s[side]) lines.push({ native: s[side].text, translit: s[side].translit, where: `journey ${s.id}` });
function walk(o, where, depth = 0) {
  if (!o || depth > 8 || typeof o !== "object") return;
  if (Array.isArray(o)) { o.forEach((x) => walk(x, where, depth + 1)); return; }
  const native = [o.native, o.text, o.ur, o.sentence, o.line].find((x) => typeof x === "string" && URDU.test(x));
  const translit = [o.translit, o.roman, o.romanised].find((x) => typeof x === "string") || "";
  if (native) lines.push({ native, translit, where });
  for (const v of Object.values(o)) if (v && typeof v === "object") walk(v, where, depth + 1);
}
walk(CONVERSATIONS.ur, "Conversations"); walk(PASSAGES.ur, "Reading"); walk(GRAMMAR.ur, "Grammar"); walk(SENTENCE_PATTERNS.ur, "Sentence Lab");

// ---- 1. every word is spelled by hand -------------------------------------------
const table = new Set(Object.keys(WORDS).map(normUrdu));
const missing = new Map();
for (const l of lines) {
  for (const w of String(l.native).split(/\s+/)) {
    const core = w.replace(/^[^\p{L}\p{M}\p{N}]+|[^\p{L}\p{M}\p{N}]+$/gu, "");
    if (!URDU.test(core)) continue;
    checks++;
    if (!table.has(normUrdu(core))) missing.set(core, l.where);
  }
}
for (const [w, where] of missing) problems.push(`no Devanagari spelling for “${w}” (first in ${where}) — a Hindi voice would guess it from the romanisation`);

// ---- 2. the spellings are Devanagari, and right where the old conversion wasn't --
for (const [k, v] of Object.entries(WORDS)) check(/^[ऀ-ॿ]+$/.test(v), `“${k}” is spelled “${v}”, which isn't Devanagari`);
for (const [k, m] of Object.entries(BY_ROMAN)) {
  check(table.has(normUrdu(k)), `look-alike “${k}” has no default spelling`);
  for (const v of Object.values(m)) check(/^[ऀ-ॿ]+$/.test(v), `“${k}” → “${v}” isn't Devanagari`);
}
registerSpellings("ur", WORDS, BY_ROMAN);
const must = [
  ["دکھانا", "dikhana", "दिखाना"], ["کھانا", "khana", "खाना"], ["بھائی", "bhai", "भाई"], ["خالہ", "khala", "ख़ाला"],
  ["پریشان", "pareshan", "परेशान"], ["کہاں", "kahan", "कहाँ"], ["گھنٹہ", "ghanta", "घंटा"], ["شکریہ", "shukriya", "शुक्रिया"],
  ["خدا حافظ", "khuda hafiz", "ख़ुदा हाफ़िज़"], ["کیا حال ہے؟", "kya haal hai?", null],
];
for (const [native, tr, want] of must) {
  const got = spellFor("ur", native, tr);
  if (want) check(got === want, `“${native}” (${tr}) is spelled “${got}”, should be “${want}”`);
}
check(spellFor("ur", "میں ٹھیک ہوں", "main theek hoon") === "मैं ठीक हूँ", `“main theek hoon” spelled “${spellFor("ur", "میں ٹھیک ہوں", "main theek hoon")}”`);
check(spellFor("ur", "گھر میں", "ghar mein") === "घर में", `“ghar mein” spelled “${spellFor("ur", "گھر میں", "ghar mein")}”`);
check(spellFor("ur", "سو روپے", "sau rupay") === "सौ रुपये", "“sau rupay” wrong");
check(spellFor("ur", "کیا ہوا؟", "kya hua?") === "क्या हुआ?", `“kya hua?” spelled “${spellFor("ur", "کیا ہوا؟", "kya hua?")}”`);
check(spellFor("ur", "میں جا رہا ہوں۔", "main ja raha hoon.") === "मैं जा रहा हूँ।", "Urdu full stop not turned into ।");

// ---- 3. every line can be spelled ------------------------------------------------
let spelled = 0;
for (const l of lines) { if (spellFor("ur", l.native, l.translit)) spelled++; else problems.push(`can't spell the line “${l.native}” (${l.where})`); checks++; }

// ---- 4. a perfect attempt, heard by a Hindi recogniser, passes ------------------
let passWith = 0, passWithout = 0;
const SPOKEN = pack.vocab;
const heardAs = new Map();   // what a Hindi recogniser writes for a perfect attempt
for (const v of SPOKEN) heardAs.set(v.id, spellFor("ur", v.lemma, v.translit));
for (const v of SPOKEN) {
  const heard = heardAs.get(v.id);
  if (!heard) continue;
  const r = scoreAttempt([heard], { native: v.lemma, translit: v.translit, accept: (v.accept || []).map((a) => a.lemma) });
  if (r.band === "got") passWith++;
  else problems.push(`a perfect “${v.translit}” (${heard}) heard by the Hindi recogniser scores ${r.score.toFixed(2)} — not passed`);
  checks++;
}
registerSpellings("ur", {}, {});   // the speaking check as it was, for the report
for (const v of SPOKEN) {
  const heard = heardAs.get(v.id);
  if (heard && scoreAttempt([heard], { native: v.lemma, translit: v.translit }).band === "got") passWithout++;
}

// ---- 5. playback uses the spellings: a phone with only a Hindi voice --------------
{
  registerSpellings("ur", WORDS, BY_ROMAN);
  const spoken = [];
  const hindi = { name: "Hindi (India)", lang: "hi-IN", voiceURI: "hi", localService: true, default: false };
  globalThis.window = {
    speechSynthesis: {
      getVoices: () => [hindi], cancel() {}, onvoiceschanged: null,
      speak(u) { spoken.push({ text: u.text, lang: u.lang }); setTimeout(() => u.onend?.(), 0); },
    },
  };
  globalThis.SpeechSynthesisUtterance = class { constructor(t) { this.text = t; } };
  const { speak } = await import("../src/audio/tts.js");
  await speak("دکھانا", "ur-PK", { code: "ur", translit: "dikhana" });
  await speak("میں گھر میں ہوں", "ur-PK", { code: "ur", translit: "main ghar mein hoon" });
  await speak("خالہ", "ur-PK", { code: "ur" });   // no romanisation passed: the table still spells it
  check(spoken[0]?.text === "दिखाना" && spoken[0]?.lang === "hi-IN", `the Hindi voice was given “${spoken[0]?.text}” for dikhana (should be दिखाना)`);
  check(spoken[1]?.text === "मैं घर में हूँ", `the Hindi voice was given “${spoken[1]?.text}” for “main ghar mein hoon”`);
  check(spoken[2]?.text === "ख़ाला", `a word with no romanisation passed was given “${spoken[2]?.text}” (should be ख़ाला, not silence)`);
}

// ---- the report: what the old conversion said -----------------------------------
const plain = (s) => String(s || "").replace(/[़ँं]/g, "").replace(/\s+/g, " ").trim();
let wrong = 0; const examples = [];
for (const v of pack.vocab) {
  const right = v.lemma.split(/\s+/).map((w) => WORDS[w]).join(" ");
  const old = toDevanagari(v.translit);
  if (plain(old) !== plain(right)) { wrong++; if (examples.length < 6) examples.push(`${v.translit}: ${old} → ${right}`); }
}

console.log(`test-urdu-speech: ${checks} checks · ${lines.length} lines · ${Object.keys(WORDS).length} spellings · ${spelled}/${lines.length} lines spelled`);
console.log(`  the old letter-by-letter conversion said ${wrong} of ${pack.vocab.length} words differently (ignoring nukta and nasal marks), e.g. ${examples.join("; ")}`);
console.log(`  a perfect attempt heard in Hindi passes for ${passWith}/${SPOKEN.length} words (${passWithout} without the spellings)`);
if (problems.length) {
  for (const p of problems.slice(0, 40)) console.log("  ✗ " + p);
  if (problems.length > 40) console.log(`  … and ${problems.length - 40} more`);
  process.exit(1);
}
console.log("  ✓ all pass");
