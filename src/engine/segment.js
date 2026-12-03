// =============================================================================
// SEGMENT — split a sentence into the tiles a learner arranges.
//
// Most languages here put spaces between words, so a sentence's tiles are its
// space-separated words. Chinese and Japanese don't. Splitting on spaces gave
// every Mandarin example sentence ONE tile, so Mandarin learners never got a
// sentence to build: the builders saw "too short" and fell back to an easier
// question (measured: 0 of 262 Mandarin examples had a space, 33 of 258
// Japanese ones).
//
// For those two, the sentence is split into words the pack TEACHES, longest
// first (plus Japanese particles as their own tiles). If any part of the
// sentence isn't a taught word, the answer is null: no tiles at all is better
// than a guessed word boundary that teaches the wrong thing.
// =============================================================================

/** Languages written without spaces between words. */
export const NO_SPACE = new Set(["zh", "ja"]);

export const PUNCT = /[.,!?;:¿¡"“”‘’«»()[\]{}…—–\-،؛؟۔।॥、。，！？；：「」『』（）]/g;

// Particles and the copula's polite endings, which follow a word in Japanese.
// Only used to split; nothing is taught from this list.
const JA_PARTICLES = ["です", "ます", "は", "が", "を", "に", "で", "と", "も", "の", "へ", "か", "ね", "よ"];

/** The lemmas a no-space language may be split into (taught words only). */
export function lemmaSet(vocab) {
  const set = new Set();
  for (const v of vocab || []) {
    if (!v?.lemma || v.custom) continue;
    const l = String(v.lemma).replace(PUNCT, "").replace(/\s+/g, "");
    if (l) set.add(l);
  }
  return set;
}

/**
 * Tiles for a sentence, or null when it can't be split safely (or is a single
 * tile, which is nothing to arrange).
 */
export function segment(text, code, lemmas) {
  if (!NO_SPACE.has(code)) {
    const parts = String(text || "").split(/\s+/).filter(Boolean);
    return parts.length >= 2 ? parts : null;
  }
  const s = String(text || "").replace(PUNCT, "").replace(/\s+/g, "");
  if (!s) return null;
  const dict = lemmas instanceof Set ? lemmas : new Set(lemmas || []);
  const extra = code === "ja" ? JA_PARTICLES : [];
  let maxLen = 1;
  for (const l of dict) maxLen = Math.max(maxLen, [...l].length);
  const chars = [...s];
  const out = [];
  let i = 0;
  while (i < chars.length) {
    let hit = null;
    for (let len = Math.min(maxLen, chars.length - i); len >= 1; len--) {
      const piece = chars.slice(i, i + len).join("");
      if (dict.has(piece) || extra.includes(piece)) { hit = piece; break; }
    }
    if (!hit) return null;
    out.push(hit);
    i += [...hit].length;
  }
  return out.length >= 2 ? out : null;
}

// -----------------------------------------------------------------------------
// v121 — WORDS THE LEARNER HAS BEEN TAUGHT.
//
// An outside review found lesson 1 of Urdu asking the learner to build "I think
// so" (mujhe lagta hai haan) and fix "I don't know" (main nahin jaanta) after
// teaching eight greetings: mujhe, lagta, hai and jaanta are not in the course
// at all, and their tiles came in Urdu script with no romanisation, to someone
// who had said they can't read it. Phrases were split too: "khuda" and
// "barah" turned up as tiles of their own.
//
// coverSentence answers one question: can this sentence be made, end to end,
// from words the learner has been taught? Longest phrase first, so
// "khuda hafiz" is one piece. Each piece knows its word (and so its
// romanisation). Null if any part of the sentence isn't a taught word.
// -----------------------------------------------------------------------------
// Languages that attach suffixes to the word (case, particles, possession), so a
// taught word can appear with an ending: Turkish evde, Korean 물을, Tamil
// வீட்டில, Somali gurigu, Bengali বাড়িতে.
const SUFFIXING = new Set(["tr", "ko", "ta", "ml", "so", "bn", "fa"]);
// Arabic attaches prefixes: و (and), ال (the), ب (with/in), ل (for), ف, ك.
const AR_PREFIX = /^(?:و|ف)?(?:ب|ل|ك)?(?:ال)?/;

/** Lowercase (Turkish-aware), NFC, punctuation removed, spaces collapsed. */
export function normalise(text, code = "") {
  const t = String(text || "").normalize("NFC");
  const lower = code === "tr" ? t.toLocaleLowerCase("tr") : t.toLowerCase();
  return lower.replace(PUNCT, " ").replace(/\s+/g, " ").trim();
}

/** Space-separated tokens of a sentence. */
export function tokensOf(text, code = "") {
  const n = normalise(text, code);
  return n ? n.split(" ") : [];
}

export function tokenMatches(token, lemmaToken, code) {
  if (token === lemmaToken) return true;
  if (code === "ar") {
    const bare = token.replace(AR_PREFIX, "");
    if (bare === lemmaToken || bare === lemmaToken.replace(/^ال/, "")) return true;
  }
  if (SUFFIXING.has(code) && [...lemmaToken].length >= 2 && token.startsWith(lemmaToken)) return true;
  return false;
}

/**
 * @param {string} text   the sentence
 * @param {object[]} known  vocabulary items the learner has been taught
 * @param {string} code
 * @returns {{ text: string, item: object, exact: boolean }[] | null}
 */
export function coverSentence(text, known = [], code = "") {
  if (!text || !known?.length) return null;
  if (NO_SPACE.has(code)) {
    const byLemma = new Map();
    for (const v of known) {
      const l = String(v?.lemma || "").replace(PUNCT, "").replace(/\s+/g, "");
      if (l && !byLemma.has(l)) byLemma.set(l, v);
    }
    const tiles = segment(text, code, new Set(byLemma.keys()));
    if (!tiles) return null;
    const out = [];
    for (const t of tiles) {
      const v = byLemma.get(t);
      if (!v) {
        // A Japanese particle (segment's own list) rides with the word before it.
        if (!out.length) return null;
        out[out.length - 1] = { ...out[out.length - 1], text: out[out.length - 1].text + t, exact: false };
        continue;
      }
      out.push({ text: t, item: v, exact: true });
    }
    return out.length >= 2 ? out : null;
  }

  // Spaced scripts: the sentence's own words, each with its normalised tokens.
  const words = String(text).split(/\s+/).filter(Boolean);
  const seq = [];          // { tok, w } — a normalised token and the word it came from
  words.forEach((w, wi) => { for (const tok of tokensOf(w, code)) seq.push({ tok, w: wi }); });
  if (!seq.length) return null;
  const cands = known
    .map((v) => ({ v, toks: tokensOf(v?.lemma, code) }))
    .filter((c) => c.toks.length)
    .sort((a, b) => b.toks.length - a.toks.length);
  const out = [];
  let i = 0;
  while (i < seq.length) {
    let hit = null;
    for (const c of cands) {
      const n = c.toks.length;
      if (i + n > seq.length) continue;
      let ok = true;
      for (let j = 0; j < n && ok; j++) ok = tokenMatches(seq[i + j].tok, c.toks[j], code);
      if (!ok) continue;
      // A piece is whole words of the sentence: it can't start or end mid-word.
      const first = seq[i].w, last = seq[i + n - 1].w;
      if ((i > 0 && seq[i - 1].w === first) || (i + n < seq.length && seq[i + n].w === last)) continue;
      hit = { c, n, first, last };
      break;
    }
    if (!hit) return null;
    const surface = words.slice(hit.first, hit.last + 1).join(" ");
    const exact = seq.slice(i, i + hit.n).map((x) => x.tok).join(" ") === hit.c.toks.join(" ");
    out.push({ text: surface, item: hit.c.v, exact });
    i += hit.n;
  }
  return out.length >= 2 ? out : null;
}

// -----------------------------------------------------------------------------
// v121 — HOW TO SAY EACH TILE.
//
// A learner who said they can't read the script got Urdu tiles with no
// romanisation. Each tile now carries how it's said, taken from the sentence's
// own romanisation where the two line up (so an inflected word — Arabic
// الرجل, "ar-rajul" — reads as it does in THAT sentence), from the word's own
// entry where the tile is a taught word, and nowhere else: no guessing.
// -----------------------------------------------------------------------------
const JA_PARTICLE_ROMAN = { "です": "desu", "ます": "masu", "は": "wa", "が": "ga", "を": "o", "に": "ni", "で": "de", "と": "to", "も": "mo", "の": "no", "へ": "e", "か": "ka", "ね": "ne", "よ": "yo" };
const EDGE_PUNCT = /^[\s.,!?;:¿¡"“”‘’«»()[\]{}—–،؛؟۔।॥、。，！？；：「」『』（）]+|[\s.,!?;:¿¡"“”‘’«»()[\]{}—–،؛؟۔।॥、。，！？；：「」『』（）]+$/g;
const HAN = /\p{Script=Han}/u;
const PUNCT_ONE = new RegExp(PUNCT.source);   // PUNCT is global: .test() on it keeps state

// Pinyin, toneless, one syllable: an optional initial and a final.
const PY_INITIAL = "(?:zh|ch|sh|[bpmfdtnlgkhjqxrzcsyw])";
const PY_FINAL = "(?:iang|iong|uang|ueng|ang|eng|ing|ong|ian|iao|uai|uan|van|ai|ei|ao|ou|an|en|in|un|vn|ia|ie|iu|ua|uo|ui|ue|ve|er|a|o|e|i|u|v|n|ng|m)";
const PY_SYLLABLE = new RegExp(`^${PY_INITIAL}?${PY_FINAL}$`);
const PY_NO_INITIAL_OK = new Set(["a", "o", "e", "ai", "ei", "ao", "ou", "an", "en", "ang", "eng", "er"]);

/** One base letter per character of a pinyin string (tones off, ü → v). */
function pinyinBase(s) {
  return [...s].map((ch) => {
    const d = ch.normalize("NFD");
    if (/[̈]/.test(d)) return "v";
    return d[0].toLowerCase();
  }).join("");
}

/**
 * Split a pinyin line into exactly `n` syllables, never across a word
 * boundary. Prefers syllables with an initial ("kě néng", not "kěn éng").
 * Returns [{ text, word }] (original spelling, tones kept) or null.
 */
function pinyinSyllables(line, n) {
  const words = String(line || "").split(/[\s'’\-]+/).map((w) => w.replace(EDGE_PUNCT, "")).filter(Boolean);
  if (!words.length || words.some((w) => /[^\p{L}]/u.test(w))) return null;
  const chars = [];               // [{ ch, base, word }]
  words.forEach((w, wi) => { const b = pinyinBase(w); [...w].forEach((ch, i) => chars.push({ ch, base: b[i], word: wi })); });
  const L = chars.length;
  // best[i][k] = min penalty to split chars[0..i) into k syllables.
  const INF = 1e9;
  const best = Array.from({ length: L + 1 }, () => new Array(n + 1).fill(INF));
  const from = Array.from({ length: L + 1 }, () => new Array(n + 1).fill(-1));
  best[0][0] = 0;
  for (let i = 0; i < L; i++) {
    for (let k = 0; k < n; k++) {
      if (best[i][k] >= INF) continue;
      let base = "";
      for (let j = i; j < L && j - i < 6; j++) {
        if (j > i && chars[j].word !== chars[i].word) break;
        base += chars[j].base;
        if (!PY_SYLLABLE.test(base)) continue;
        const noInitial = !/^(?:zh|ch|sh|[bpmfdtnlgkhjqxrzcsyw])/.test(base);
        const penalty = noInitial ? (PY_NO_INITIAL_OK.has(base) ? 1 : 5) : 0;
        const cost = best[i][k] + penalty;
        if (cost < best[j + 1][k + 1]) { best[j + 1][k + 1] = cost; from[j + 1][k + 1] = i; }
      }
    }
  }
  if (best[L][n] >= INF) return null;
  const out = [];
  for (let i = L, k = n; k > 0; k--) {
    const s = from[i][k];
    out.unshift({ text: chars.slice(s, i).map((c) => c.ch).join(""), word: chars[s].word });
    i = s;
  }
  return out;
}

/** Japanese: a tile read as taught words and particles, end to end. */
function readJapanese(tile, roman) {
  const s = String(tile).replace(PUNCT, "");
  const chars = [...s];
  const out = [];
  let i = 0;
  while (i < chars.length) {
    let hit = null;
    for (let len = Math.min(12, chars.length - i); len >= 1; len--) {
      const piece = chars.slice(i, i + len).join("");
      const r = roman.get(piece) || JA_PARTICLE_ROMAN[piece];
      if (r) { hit = { len, r }; break; }
    }
    if (!hit) return null;
    out.push(hit.r);
    i += hit.len;
  }
  return out.length ? out.join(" ") : null;
}

/**
 * @param {string[]} tiles   in sentence order
 * @param {object}   o       { native, translit, vocab, code, prefer: "lemma"|"line" }
 * @returns {Record<string,string>}  tile → how it's said (only tiles we know)
 */
export function romaniseTiles(tiles, { native = "", translit = "", vocab = [], code = "", prefer = "lemma" } = {}) {
  const out = {};
  const list = (tiles || []).filter(Boolean);
  if (!list.length) return out;
  const byLemma = new Map();
  for (const v of vocab || []) {
    if (!v?.lemma || !v.translit) continue;
    const k = NO_SPACE.has(code) ? String(v.lemma).replace(PUNCT, "").replace(/\s+/g, "") : normalise(v.lemma, code);
    if (k && !byLemma.has(k)) byLemma.set(k, v.translit);
  }
  const lemmaOf = (t) => byLemma.get(NO_SPACE.has(code) ? String(t).replace(PUNCT, "").replace(/\s+/g, "") : normalise(t, code));

  // From the line's own romanisation.
  const fromLine = {};
  if (translit) {
    if (code === "zh") {
      const hanOf = (t) => [...String(t)].filter((c) => HAN.test(c)).length;
      const lineHan = [...String(native)].filter((c) => !PUNCT_ONE.test(c) && !/\s/.test(c));
      if (lineHan.length && lineHan.every((c) => HAN.test(c))) {
        const syl = pinyinSyllables(translit, lineHan.length);
        if (syl) {
          let at = 0;
          for (const t of list) {
            const n = hanOf(t);
            if (!n) continue;
            const part = syl.slice(at, at + n);
            at += n;
            fromLine[t] = part.map((p, i) => (i > 0 && part[i - 1].word !== p.word ? " " : "") + p.text).join("");
          }
        }
      }
    } else if (!NO_SPACE.has(code)) {
      const words = String(native).split(/\s+/).filter(Boolean);
      const roman = String(translit).split(/\s+/).filter(Boolean);
      if (words.length && words.length === roman.length) {
        const used = new Set();
        for (const t of list) {
          const tw = String(t).split(/\s+/).filter(Boolean);
          for (let k = 0; k + tw.length <= words.length; k++) {
            if (used.has(k)) continue;
            if (words.slice(k, k + tw.length).join(" ") !== tw.join(" ")) continue;
            for (let j = 0; j < tw.length; j++) used.add(k + j);
            const r = roman.slice(k, k + tw.length).join(" ").replace(EDGE_PUNCT, "");
            if (r) fromLine[t] = r;
            break;
          }
        }
      }
    }
  }

  for (const t of list) {
    const lemma = lemmaOf(t);
    const ja = code === "ja" && !lemma ? readJapanese(t, byLemma) : null;
    const pick = prefer === "line" ? (fromLine[t] || lemma || ja) : (lemma || fromLine[t] || ja);
    if (pick) out[t] = pick;
  }
  return out;
}

/**
 * Tiles for a line, keeping a taught phrase in one piece: "khuda hafiz" is
 * one tile, not "khuda" and "hafiz". Spaced scripts only; for Chinese and
 * Japanese `segment` already matches whole lemmas, longest first.
 */
export function phraseTiles(text, vocab, code) {
  if (NO_SPACE.has(code)) return segment(text, code, lemmaSet(vocab));
  const words = String(text || "").split(/\s+/).filter(Boolean);
  if (words.length < 2) return null;
  const phrases = new Set();
  let longest = 1;
  for (const v of vocab || []) {
    const toks = tokensOf(v?.lemma, code);
    if (toks.length > 1) { phrases.add(toks.join(" ")); longest = Math.max(longest, toks.length); }
  }
  const out = [];
  for (let i = 0; i < words.length;) {
    let n = 1;
    for (let len = Math.min(longest, words.length - i); len > 1; len--) {
      if (phrases.has(tokensOf(words.slice(i, i + len).join(" "), code).join(" "))) { n = len; break; }
    }
    out.push(words.slice(i, i + n).join(" "));
    i += n;
  }
  return out.length >= 2 ? out : null;
}

/**
 * Blank `lemma` out of a sentence AS A WORD, for fill-the-gap. The old way,
 * native.replace(lemma, "____"), blanked the first match anywhere: Bengali
 * মা ("mother") inside আমার ("my"), so "আমার মা" became "আ____র মা". A word
 * counts when it IS the lemma, or — where the language attaches endings or
 * prefixes (see tokenMatches) — is the lemma with them. Chinese and Japanese
 * have no word spaces, so there it's the first occurrence, as before.
 *
 * @returns {{ sentence: string, translit: string|null } | null}
 *   null when the lemma isn't in the sentence as a word.
 */
export function gapSentence(native, translit, lemma, code) {
  const text = String(native || ""), l = String(lemma || "").trim();
  if (!text || !l) return null;
  if (NO_SPACE.has(code)) {
    return text.includes(l) ? { sentence: text.replace(l, "____"), translit: null } : null;
  }
  const words = text.split(/\s+/).filter(Boolean);
  const lt = tokensOf(l, code);
  const n = l.split(/\s+/).filter(Boolean).length;
  if (!lt.length) return null;
  for (let k = 0; k + n <= words.length; k++) {
    const span = words.slice(k, k + n).join(" ");
    const st = tokensOf(span, code);
    if (st.length !== lt.length || !st.every((t, j) => tokenMatches(t, lt[j], code))) continue;
    if (!span.includes(l)) continue;           // matched through a spelling the blank can't cut
    const sentence = [...words.slice(0, k), span.replace(l, "____"), ...words.slice(k + n)].join(" ");
    let tl = null;
    const roman = String(translit || "").split(/\s+/).filter(Boolean);
    if (roman.length === words.length) {
      // Punctuation stuck to the word stays where it was ("____," not "____").
      const tail = (roman[k + n - 1].match(/[.,!?;:؟،…]+$/) || [""])[0];
      tl = [...roman.slice(0, k), "____" + tail, ...roman.slice(k + n)].join(" ");
    }
    return { sentence, translit: tl };
  }
  return null;
}
