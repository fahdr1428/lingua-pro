// =============================================================================
// test-taught-words.mjs (v121) — a sentence is made of words already taught.
//
// An outside review of lesson 1 of Urdu: after eight greetings it asked the
// learner to build "I think so" (mujhe lagta hai haan), put "Thank you very
// much" (bohot shukriya) in order and fix "I don't know" (main nahin jaanta).
// mujhe, lagta, hai and jaanta are in no lesson at all; their tiles came in
// Urdu script with no romanisation; "khuda" and "barah" appeared as tiles on
// their own, split out of phrases. Across the courses with a script, the
// sentences for the first words were mostly built from words taught later or
// never.
//
// For every lesson of every course, built for a learner who has done every
// lesson before it and nothing else, every sentence exercise is checked:
//   · every piece of its sentence is a word taught by then (coverSentence);
//   · a taught phrase ("khuda hafiz") is one tile, never split;
//   · in a script the learner may not read, every tile has a romanisation;
//   · extra tiles in a word bank are taught words too;
//   · the lesson's "Put them into sentences" objective promises a sentence
//     made only of words taught by then.
// Also a smart (non-course) lesson for a new learner.
// =============================================================================

import { LANGUAGES, isNonLatinScript } from "../src/data/registry.js";
import { allCodes, loadPack } from "./lib/inventory.mjs";
import { buildGuidedSession, loadCourse } from "../src/engine/guided.js";
import { taughtThrough, OBJECTIVE } from "../src/engine/curriculum.js";
import { coverSentence, tokensOf, tokenMatches, NO_SPACE } from "../src/engine/segment.js";
import { generateLesson, EXERCISE } from "../src/engine/generator.js";

let checks = 0;
const problems = [];
const check = (cond, msg) => { checks++; if (!cond) problems.push(msg); };
const SENTENCE = new Set([EXERCISE.BUILD_SENTENCE, EXERCISE.TAP_WORDS, EXERCISE.COMPLETE_SENTENCE, EXERCISE.FIX_SENTENCE]);
const DAY = 86400000;

let lessonsSeen = 0, sentenceExercises = 0, lessonsWithSentences = 0, constructObjectives = 0, wordLessons = 0, wordLessonsWithSentences = 0;

for (const code of allCodes()) {
  const pack = loadPack(code); // registry meta + JSON + merged extra examples
  const course = await loadCourse(pack);
  const pool = pack.vocab.filter((v) => !v.custom);
  const nonLatin = isNonLatinScript(code);
  const lessons = course.modules.flatMap((m) => m.lessons.map((l) => ({ m, l })));

  for (const { l } of lessons) {
    // A learner who has done every lesson before this one, and nothing else.
    const taught = taughtThrough(course, l.id);
    const before = new Set();
    for (const x of lessons) { if (x.l.id === l.id) break; if (x.l.kind !== "task") for (const id of x.l.items) before.add(id); }
    const progress = Object.fromEntries([...before].map((id) => [id, { reps: 2, recalls: 1, stability: 4, difficulty: 5, lastReview: Date.now() - DAY, nextReview: Date.now() + DAY, lastRating: 3, lapses: 0 }]));
    const known = pool.filter((v) => taught.has(v.id));
    const where = `${code} ${l.id}`;

    // The objective's promise.
    const construct = l.objectives.find((o) => o.type === OBJECTIVE.CONSTRUCT);
    if (construct) {
      constructObjectives++;
      const pieces = coverSentence(construct.example?.native, known, code);
      check(pieces && pieces.length >= 3, `${where}: "Put them into sentences, like “${construct.example?.translation}”" uses words not taught by then: ${construct.example?.native}`);
    }

    const s = await buildGuidedSession(pack, l.id, { progress, rand: () => 0.42 });
    if (!s) { check(false, `${where}: no session`); continue; }
    lessonsSeen++;
    let any = false;
    const taughtLine = s.exercises.find((e) => e.type === "EXCHANGE")?.exchange?.you?.text || null;
    for (const e of s.exercises) {
      if (!SENTENCE.has(e.type)) continue;
      const native = e.example?.native;
      if (!native) continue;
      any = true; sentenceExercises++;
      const isReply = e.logAs === "dialogue";
      if (e.type === EXERCISE.COMPLETE_SENTENCE) {
        // Fill the gap: the sentence is context (shown with its meaning, and
        // its romanisation in a script) — the CHOICES are taught words.
        for (const o of e.options || []) check(known.some((k) => k.lemma === o), `${where}: fill-the-gap choice “${o}” is not a taught word`);
        check(!!e.translation, `${where}: fill-the-gap sentence shown without its meaning`);
        // The gap is a WORD: filled in, the gapped word is the answer (or the
        // answer with its ending/prefix) — not a piece of another word.
        if (!NO_SPACE.has(code)) {
          const w = (e.sentence || "").split(/\s+/).find((x) => x.includes("____")) || "";
          const filled = tokensOf(w.replace("____", e.answer), code);
          const want = tokensOf(e.answer, code);
          check(filled.length >= 1 && want.length >= 1 && tokenMatches(filled[0], want[0], code),
            `${where}: fill-the-gap blanks “${e.answer}” inside another word: ${e.sentence}`);
        }
        const aligned = !NO_SPACE.has(code) && e.example?.translit && native.split(/\s+/).length === e.example.translit.split(/\s+/).length;
        if (nonLatin && aligned) {
          check(/____/.test(e.sentenceTranslit || ""), `${where}: fill-the-gap sentence in ${LANGUAGES[code].name} script with no romanisation`);
          check(!(e.sentenceTranslit || "").split(/\s+/).includes(e.item?.translit), `${where}: fill-the-gap romanisation gives the answer away: ${e.sentenceTranslit}`);
        }
        continue;
      }
      // A conversation's reply is taught as a phrase, in this lesson's own
      // EXCHANGE step; every other sentence is made of taught words.
      const pieces = isReply ? null : coverSentence(native, known, code);
      if (isReply) check(native === taughtLine, `${where}: "Build your reply" for a line the lesson didn't teach: ${native}`);
      else check(!!pieces, `${where}: ${e.type} uses words not taught by then — ${native} (${e.example?.translit || e.translation || ""})`);
      if (!isReply && !pieces) continue;
      if (e.type === EXERCISE.BUILD_SENTENCE || e.type === EXERCISE.TAP_WORDS) {
        if (!isReply) {
          const answerTiles = pieces.map((p) => p.text);
          check(e.answer === answerTiles.join(" "), `${where}: ${e.type} answer "${e.answer}" isn't the sentence's taught pieces "${answerTiles.join(" | ")}"`);
        }
        // A taught phrase stays one tile.
        for (const k of known) {
          const toks = tokensOf(k.lemma, code);
          if (toks.length < 2) continue;
          const sentenceToks = tokensOf(native, code).join(" ");
          if (!(" " + sentenceToks + " ").includes(" " + toks.join(" ") + " ")) continue;
          check(e.bank.some((t) => tokensOf(t, code).join(" ").includes(toks.join(" "))), `${where}: the phrase “${k.lemma}” is split into tiles: ${JSON.stringify(e.bank)}`);
        }
        for (const t of e.bank) {
          const inAnswer = (" " + e.answer + " ").includes(" " + t + " ");
          check(inAnswer || known.some((k) => k.lemma === t), `${where}: extra tile “${t}” is not a taught word`);
          if (nonLatin) check(!!e.tileTranslit?.[t], `${where}: tile “${t}” has no romanisation (${LANGUAGES[code].name} script)`);
        }
        check(!e.bank.some((t) => !/[\p{L}\p{N}]/u.test(t)), `${where}: a tile with no word in it: ${JSON.stringify(e.bank)}`);
      }
      if (e.type === EXERCISE.FIX_SENTENCE) {
        if (nonLatin) for (const t of e.tiles) check(!!e.tileTranslit?.[t], `${where}: spot-the-mistake tile “${t}” has no romanisation`);
        check(known.some((k) => k.id === e.wrong?.id), `${where}: spot-the-mistake swaps in “${e.wrong?.lemma}”, a word not taught by then`);
      }
    }
    if (any) lessonsWithSentences++;
    if (l.kind === "words") { wordLessons++; if (any) wordLessonsWithSentences++; }
  }

  // A smart lesson for a brand-new learner: sentences only from its own words.
  const queue = pool.slice(0, 6);
  const smart = generateLesson(queue, pool, {}, code);
  for (const e of smart || []) {
    if (!SENTENCE.has(e.type) || !e.example?.native) continue;
    if (e.type === EXERCISE.COMPLETE_SENTENCE) {
      // Fill the gap: the sentence is context; the choices are its own words.
      for (const o of e.options || []) check(queue.some((k) => k.lemma === o), `${code} smart lesson: fill-the-gap choice “${o}” isn't one of the lesson's words`);
      continue;
    }
    check(!!coverSentence(e.example.native, queue, code), `${code} smart lesson: ${e.type} uses words a new learner hasn't met — ${e.example.native}`);
  }
}

// The reviewer's own case, by name.
{
  const pack = loadPack("ur");
  const course = await loadCourse(pack);
  const l1 = course.modules[0].lessons[0];
  const s = await buildGuidedSession(pack, l1.id, { progress: {}, rand: () => 0.42 });
  const said = s.exercises.filter((e) => SENTENCE.has(e.type)).map((e) => e.example?.translit || "").join(" | ");
  for (const w of ["mujhe", "lagta", "jaanta"]) check(!new RegExp(`\\b${w}\\b`).test(said), `Urdu lesson 1 still asks for "${w}": ${said}`);
  check(!l1.objectives.some((o) => o.type === OBJECTIVE.CONSTRUCT && /I think so/.test(o.text)), "Urdu lesson 1 still promises “I think so”");
}

// Taught words only must not mean no sentences: most word lessons still meet
// their words in a sentence (built where possible, a gap to fill otherwise).
check(wordLessonsWithSentences >= 0.8 * wordLessons, `only ${wordLessonsWithSentences} of ${wordLessons} word lessons have any sentence work`);

console.log(`test-taught-words: ${checks} checks · ${lessonsSeen} lessons · ${sentenceExercises} sentence exercises in ${lessonsWithSentences} lessons · ${constructObjectives} sentence objectives · ${wordLessonsWithSentences}/${wordLessons} word lessons with sentence work`);
if (problems.length) {
  for (const p of problems.slice(0, Number(process.env.SHOW || 30))) console.log("  ✗ " + p);
  if (problems.length > 30) console.log(`  … and ${problems.length - 30} more`);
  process.exit(1);
}
console.log("  ✓ all pass");
