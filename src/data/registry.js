// =============================================================================
// LANGUAGE REGISTRY — lazy-loaded language packs.
// =============================================================================
// Each language is a JSON file. Vite's dynamic import + JSON support means
// the pack is only fetched when the user actually picks that language.
// This is what lets the platform scale to 100k+ words per language without
// blowing up the initial bundle.
//
// To add a language:
//   1. Drop a new JSON file in src/data/languages/
//   2. Add an entry to LANGUAGES below
// That's it. No code changes anywhere else.
//
// To load packs from a CDN/API instead of bundling them:
//   - Replace the dynamic import with `fetch('https://cdn.you.com/lang/' + code + '.json')`
// =============================================================================

export const LANGUAGES = {
  // v102 — two more the world ignores, both written in the Latin alphabet and
  // both routinely written WITHOUT the marks that make them readable. That is
  // the thing this app can fix: a learner who has only ever seen unmarked
  // Yoruba or unmarked Vietnamese has been looking at ambiguous text and
  // blaming themselves.
  vi: {
    code: "vi", name: "Vietnamese", nativeName: "Tiếng Việt", flag: "🇻🇳", rtl: false,
    ttsCode: "vi-VN", color: "#c8102e",
    tagline: "Little Saigon, Cabramatta, Prague — and the six tones nobody teaches you",
    niche: true, loader: () => import("./languages/vi.json"),
  },
  yo: {
    code: "yo", name: "Yoruba", nativeName: "Èdè Yorùbá", flag: "🇳🇬", rtl: false,
    ttsCode: "yo-NG", color: "#0a8f3c",
    tagline: "45 million speakers, and no course anywhere worth the name",
    niche: true, loader: () => import("./languages/yo.json"),
  },
  // v89 — three more nobody teaches. Malayalam was asked for by name; Tamil and
  // Somali are the same case: tens of millions of speakers, a diaspora that
  // lives away from where the language is spoken, and no course anywhere.
  ml: {
    code: "ml", name: "Malayalam", nativeName: "മലയാളം", flag: "🇮🇳", rtl: false,
    ttsCode: "ml-IN", color: "#c8501e",
    tagline: "Kerala, and every Gulf city its children grew up in",
    niche: true, loader: () => import("./languages/ml.json"),
  },
  ta: {
    code: "ta", name: "Tamil", nativeName: "தமிழ்", flag: "🇮🇳", rtl: false,
    ttsCode: "ta-IN", color: "#7a1f3d",
    tagline: "One of the oldest living languages, still spoken on four continents",
    niche: true, loader: () => import("./languages/ta.json"),
  },
  so: {
    code: "so", name: "Somali", nativeName: "Soomaali", flag: "🇸🇴", rtl: false,
    ttsCode: "so-SO", color: "#4189dd",
    tagline: "Minneapolis, Birmingham, Oslo — and the Horn of Africa",
    niche: true, loader: () => import("./languages/so.json"),
  },
  // v86 — TWO LANGUAGES DUOLINGO DOES NOT TEACH AT ALL.
  //
  // The strongest form of "better than the big app" is "exists". Tagalog has
  // ~45M speakers and one of the largest diasporas on earth; Persian has ~80M
  // across Iran, Afghanistan and Tajikistan. Neither has a Duolingo course.
  // Both are full of second-generation speakers who understand their parents
  // and cannot answer them, which is exactly who this app is for.
  tl: {
    code: "tl",
    name: "Tagalog",
    nativeName: "Tagalog",
    flag: "🇵🇭",
    rtl: false,
    ttsCode: "fil-PH",
    color: "#0038a8",
    tagline: "Filipino — and the word that makes it polite",
    niche: true,
    loader: () => import("./languages/tl.json"),
  },
  fa: {
    code: "fa",
    name: "Persian",
    nativeName: "فارسی",
    flag: "🇮🇷",
    rtl: true,
    ttsCode: "fa-IR",
    color: "#239f40",
    tagline: "Farsi — poetry, taarof, and eighty million speakers",
    niche: true,
    loader: () => import("./languages/fa.json"),
  },
  ur: {
    code: "ur",
    name: "Urdu",
    nativeName: "اردو",
    flag: "🇵🇰",
    rtl: true,
    ttsCode: "ur-PK",
    color: "#0a7c3e",
    tagline: "The poetic language of South Asia",
    niche: true,
    loader: () => import("./languages/ur.json"),
  },
  es: {
    code: "es",
    name: "Spanish",
    nativeName: "Español",
    flag: "🇪🇸",
    rtl: false,
    ttsCode: "es-ES",
    color: "#c8102e",
    tagline: "500M speakers across 20+ countries",
    niche: false,
    loader: () => import("./languages/es.json"),
  },
  fr: {
    code: "fr",
    name: "French",
    nativeName: "Français",
    flag: "🇫🇷",
    rtl: false,
    ttsCode: "fr-FR",
    color: "#0055a4",
    tagline: "Language of diplomacy and art",
    niche: false,
    loader: () => import("./languages/fr.json"),
  },
  ja: {
    code: "ja",
    name: "Japanese",
    nativeName: "日本語",
    flag: "🇯🇵",
    rtl: false,
    ttsCode: "ja-JP",
    color: "#bc002d",
    tagline: "Three scripts, one beautiful language",
    niche: false,
    loader: () => import("./languages/ja.json"),
  },
  ar: {
    code: "ar",
    name: "Arabic",
    nativeName: "العربية",
    flag: "🇸🇦",
    rtl: true,
    ttsCode: "ar-SA",
    color: "#006c35",
    tagline: "Sacred language of 400M+ speakers",
    niche: false,
    loader: () => import("./languages/ar.json"),
  },
  hi: {
    code: "hi",
    name: "Hindi",
    nativeName: "हिन्दी",
    flag: "🇮🇳",
    rtl: false,
    ttsCode: "hi-IN",
    color: "#ff9933",
    tagline: "India's most spoken language",
    niche: false,
    loader: () => import("./languages/hi.json"),
  },
  bn: {
    code: "bn",
    name: "Bengali",
    nativeName: "বাংলা",
    flag: "🇧🇩",
    rtl: false,
    ttsCode: "bn-IN",
    color: "#006a4e",
    tagline: "230 million speakers, almost no apps teach it",
    niche: true,
    loader: () => import("./languages/bn.json"),
  },
  ko: {
    code: "ko",
    name: "Korean",
    nativeName: "한국어",
    flag: "🇰🇷",
    rtl: false,
    ttsCode: "ko-KR",
    color: "#003478",
    tagline: "The language of K-culture worldwide",
    niche: false,
    loader: () => import("./languages/ko.json"),
  },
  zh: {
    code: "zh",
    name: "Mandarin",
    nativeName: "中文",
    flag: "🇨🇳",
    rtl: false,
    ttsCode: "zh-CN",
    color: "#de2910",
    tagline: "The most spoken language on Earth",
    niche: false,
    loader: () => import("./languages/zh.json"),
  },
  pa: {
    code: "pa",
    name: "Punjabi",
    nativeName: "پنجابی",
    flag: "🇵🇰",
    rtl: true,
    ttsCode: "pa-IN", // Web Speech API uses pa-IN; we render in Shahmukhi script
    color: "#f7a800",
    tagline: "The language of Punjab — Pakistani Shahmukhi script",
    niche: true,
    loader: () => import("./languages/pa.json"),
  },
  id: {
    code: "id",
    name: "Indonesian",
    nativeName: "Bahasa Indonesia",
    flag: "🇮🇩",
    rtl: false,
    ttsCode: "id-ID",
    color: "#cd1126",
    tagline: "One of the world's most learner-friendly languages",
    niche: false,
    loader: () => import("./languages/id.json"),
  },
  pcm: {
    code: "pcm",
    name: "Nigerian Pidgin",
    nativeName: "Naijá",
    flag: "🇳🇬",
    rtl: false,
    ttsCode: "en-NG", // Closest available; falls back to en-US
    color: "#008751",
    tagline: "The lingua franca of West Africa — 100M+ speakers",
    niche: true,
    loader: () => import("./languages/pcm.json"),
  },
  tr: {
    code: "tr",
    name: "Turkish",
    nativeName: "Türkçe",
    flag: "🇹🇷",
    rtl: false,
    ttsCode: "tr-TR",
    color: "#e30a17",
    tagline: "The bridge between Europe and Asia — 80M+ speakers",
    niche: false,
    loader: () => import("./languages/tr.json"),
  },
  de: {
    code: "de",
    name: "German",
    nativeName: "Deutsch",
    flag: "🇩🇪",
    rtl: false,
    ttsCode: "de-DE",
    color: "#1a1a1a",
    tagline: "Europe's most spoken native language — and it's more logical than its reputation",
    niche: false,
    loader: () => import("./languages/de.json"),
  },
};

const cache = new Map();

/** Lazy-load a full language pack. Cached after first load.
 *  Also merges v28 EXTRA_EXAMPLES into vocab so every consumer sees them. */
export async function loadLanguagePack(code) {
  if (cache.has(code)) return cache.get(code);
  const meta = LANGUAGES[code];
  if (!meta) throw new Error(`Unknown language: ${code}`);
  const mod = await meta.loader();
  const pack = { ...meta, ...(mod.default || mod) };

  // v28: merge supplementary example sentences for high-confidence languages.
  // Loaded lazily so other packs aren't penalised; fail-silent if module missing.
  try {
    const { mergeExamples } = await import("./extraExamples.js");
    if (Array.isArray(pack.vocab)) {
      pack.vocab = pack.vocab.map((v) => {
        const merged = mergeExamples(code, v.lemma, v.examples || []);
        return merged === v.examples ? v : { ...v, examples: merged };
      });
    }
  } catch (e) {
    console.warn("extraExamples merge skipped:", e?.message);
  }

  // v122: how a Hindi voice should spell this language's words, for devices
  // with no voice of its own (spellings.js). Loaded with the pack, not the app.
  if (code === "ur") {
    try {
      const [{ WORDS, BY_ROMAN }, { registerSpellings }] = await Promise.all([
        import("../audio/urduDevanagari.js"), import("../audio/spellings.js"),
      ]);
      registerSpellings("ur", WORDS, BY_ROMAN);
    } catch (e) {
      console.warn("Urdu spellings skipped:", e?.message);
    }
  }

  cache.set(code, pack);
  return pack;
}

export function listLanguages() {
  return Object.values(LANGUAGES);
}

// v118 — THE ORDER THE PICKERS SHOW. The registry's own order put Vietnamese
// and Yoruba first — two courses with no grammar lessons yet — and the pitch
// is the heritage languages most apps ignore. Those come first, roughly by how
// many heritage learners each has; the widely taught languages come last.
// Anything not listed keeps its place after these.
export const PICKER_ORDER = ["ur", "pa", "hi", "bn", "ar", "fa", "ta", "ml", "pcm", "so", "yo", "tl", "vi", "id", "tr", "ko", "ja", "zh", "es", "fr", "de"];
export function pickerLanguages() {
  const rank = (c) => { const i = PICKER_ORDER.indexOf(c); return i < 0 ? PICKER_ORDER.length : i; };
  return Object.values(LANGUAGES).slice().sort((a, b) => rank(a.code) - rank(b.code));
}

// =============================================================================
// WHICH LANGUAGES ARE WRITTEN IN LETTERS THE LEARNER ALREADY READS
//
// v92 — this used to be a hand-typed set called NON_LATIN_LANGUAGES, copied into
// Lesson.jsx and Flashcards.jsx. It listed nine languages and was never updated
// when Malayalam and Tamil arrived in v89, so both were treated as Latin-script:
// the lesson made the Malayalam script the hero line instead of the English, and
// InContext gates the romanisation on this flag, so all 249 Malayalam and Tamil
// example romanisations were hidden from the people who needed them most.
//
// It is stated ONCE, here, as the small list rather than the long one — adding a
// language now defaults to "needs help reading it", which is the safe direction
// to be wrong in. Getting it wrong the other way is what v90 and this bug both
// were: telling a heritage learner their script needs no explanation.
//
// Keep in step with LATIN in scripts/validate-alphabets.mjs.
export const LATIN_SCRIPT_LANGUAGES = new Set([
  "es", "fr", "de", "id", "tr", "pcm", "tl", "so",
  // v102 — Vietnamese and Yoruba are Latin-script, so no Chapter 0. Their
  // marks are taught in the letters course instead: the tones and the dotted
  // letters are what a learner is actually missing, not the alphabet.
  "vi", "yo",
]);

/** True when the learner cannot be assumed to read this language's script. */
export function isNonLatinScript(code) {
  return !LATIN_SCRIPT_LANGUAGES.has(code);
}

// The typeface a right-to-left language's script is drawn in. Urdu is read in
// Nastaliq; Arabic, Persian and Shahmukhi Punjabi in Naskh — the split GuideMark,
// Listen and Rush already used. Lesson, Grammar, Reading, Flashcards,
// Conversations, InputStream and the letters course drew EVERY right-to-left
// language in Nastaliq, so Arabic and Persian appeared in Urdu's calligraphic
// style. One function now, so the screens can't disagree again.
export function scriptFont(code, fallback = "inherit") {
  if (code === "ur") return '"Noto Nastaliq Urdu", "Noto Naskh Arabic", serif';
  if (LANGUAGES[code]?.rtl) return '"Noto Naskh Arabic", "Noto Nastaliq Urdu", serif';
  return fallback;
}
