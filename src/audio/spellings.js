// =============================================================================
// spellings.js (v122) — a language's words spelled for a near-language voice.
//
// Urdu has no voice on most phones, so a Hindi voice speaks it (voices.js
// SPEECH_FALLBACK), and a Hindi voice needs Devanagari. Converting the Latin
// romanisation letter by letter said the wrong word a fifth of the time
// (urduDevanagari.js has the examples). A language that has a hand-spelled
// table registers it here when its pack loads; tts.js and the speaking check
// ask for a line, word by word, and fall back to the old conversion only for
// a word the table doesn't have.
//
// Small and eager on purpose: the tables themselves load with their pack.
// =============================================================================

import { toDevanagari } from "./romanise.js";

const BOOKS = new Map();   // code → { words: Map, byRoman: Map }

/** Urdu-script text as the tables key it: no vowel marks, one form of ی ک ہ. */
export function normUrdu(s) {
  return String(s || "")
    .normalize("NFC")
    .replace(/[ً-ٰٟ‌-‏]/g, "")
    .replace(/[يى]/g, "ی")
    .replace(/ك/g, "ک")
    .replace(/ه/g, "ہ");
}

export function registerSpellings(code, words = {}, byRoman = {}) {
  BOOKS.set(code, {
    words: new Map(Object.entries(words).map(([k, v]) => [normUrdu(k), v])),
    byRoman: new Map(Object.entries(byRoman).map(([k, v]) => [normUrdu(k), v])),
  });
}

export function hasSpellings(code) {
  return BOOKS.has(code);
}

const PUNCT = { "۔": "।", "؟": "?", "،": ",", "؛": ";" };
const mapPunct = (s) => [...String(s || "")].map((c) => PUNCT[c] ?? c).join("");

/**
 * A whole line spelled for the near-language voice, or null when the table
 * can't spell every word of it (the caller then uses the old conversion).
 * `translit` resolves look-alike words (میں "main"/"mein") when its words line
 * up one-for-one with the line's.
 */
export function spellFor(code, text, translit) {
  const book = BOOKS.get(code);
  if (!book || !text) return null;
  const natives = String(text).split(/\s+/).filter(Boolean);
  const romans = String(translit || "").split(/\s+/).filter(Boolean);
  const aligned = natives.length === romans.length;
  const out = [];
  for (let i = 0; i < natives.length; i++) {
    const m = natives[i].match(/^([^\p{L}\p{M}\p{N}]*)(.*?)([^\p{L}\p{M}\p{N}]*)$/u);
    const [, lead, core, tail] = m || ["", "", natives[i], ""];
    if (!core) { out.push(mapPunct(natives[i])); continue; }
    // Not in the language's script (a digit, a Latin name): leave it be.
    if (!/[؀-ۿ]/.test(core)) { out.push(mapPunct(lead) + core + mapPunct(tail)); continue; }
    const key = normUrdu(core);
    const roman = aligned ? romans[i].toLowerCase().replace(/[^a-z']/g, "") : "";
    let word = (roman && book.byRoman.get(key)?.[roman]) || book.words.get(key);
    if (!word && roman) word = toDevanagari(romans[i]);
    if (!word) return null;
    out.push(mapPunct(lead) + word + mapPunct(tail));
  }
  return out.join(" ") || null;
}

/** The same, from whichever registered table can spell it (the speaking check doesn't know the language). */
export function spellInAnyBook(text, translit) {
  for (const code of BOOKS.keys()) {
    const s = spellFor(code, text, translit);
    if (s) return s;
  }
  return null;
}
