// =============================================================================
// LESSON — the core learning loop. Generates a session via engine.generateSession,
// renders one exercise at a time, submits answers via engine.submitAnswer.
// =============================================================================

import React, { useState, useEffect, useRef, useMemo } from "react";
import { Button, Card, ProgressBar, Container, Icon } from "../ui/primitives.jsx";
import { LANGUAGES, isNonLatinScript, scriptFont } from "../data/registry.js";
import { speak, hasVoiceFor, hasAudioFor, stopSpeaking, recordingUrl } from "../audio/tts.js";
import { playCorrect, playWrong, playLessonComplete } from "../audio/sfx.js";
import { EXERCISE, generateLesson, buildRecoveryRound, reshapeExercise } from "../engine/generator.js";
import { recallHint } from "../engine/recall.js";
import { afterAnswer } from "../engine/challenge.js";
import { SPEAK_MODE, speakingLevel } from "../engine/speaking.js";
import { sayNow, speakingSummary, crossedMilestone, milestoneLine, memoryLine } from "../engine/encourage.js";
import { reviewForecast, forecastLine, guessLine } from "../engine/guideLines.js";
import { dialectForm, acceptedForms, regionLabel } from "../data/dialects.js";
// v121 — explanations (24KB) and fun facts (11KB) load with a lesson, not with
// the app: the "Why?" card opens only when tapped, and a fact only shows on the
// results screen. Kept out of the first download (validate-content-index).
let explainModule = null;
const loadExplain = () => import("../engine/explain.js").then((m) => (explainModule = m)).catch(() => null);
const loadFunFacts = () => import("../data/funFacts.js").catch(() => null);
import { getCharacter, getCelebration } from "../data/characters.js";
import { GuideSays } from "../ui/GuideMark.jsx";
import { DailyGoalPicker } from "../ui/DailyGoalPicker.jsx";
import { goalFor, goalMinutesLabel } from "../engine/dailyGoal.js";
import { InContext } from "../ui/InContext.jsx";
import { isRecognitionSupported, startListening, judge, displayScore, BAND } from "../audio/speech.js";
import { goalCategoryOrder } from "../data/goals.js";

// Zaban — the pieces only a structured lesson ("guided" mode) shows. They load
// with the first such lesson, not with the app.
const guidedParts = () => import("./GuidedParts.jsx");
const ObjectivesCard = React.lazy(() => guidedParts().then((m) => ({ default: m.ObjectivesCard })));
const ExchangeCard = React.lazy(() => guidedParts().then((m) => ({ default: m.ExchangeCard })));
const ContextBubble = React.lazy(() => guidedParts().then((m) => ({ default: m.ContextBubble })));
const PhaseStrip = React.lazy(() => guidedParts().then((m) => ({ default: m.PhaseStrip })));
const ObjectiveResults = React.lazy(() => guidedParts().then((m) => ({ default: m.ObjectiveResults })));

// v123: "Hear yourself" (record a take, hear it next to the model) appears
// only after a speaking attempt, and this screen is in the first-load bundle,
// so it arrives on first use.
const CompareVoice = React.lazy(() => import("../ui/CompareVoice.jsx"));

// Languages that don't use the Latin alphabet — for these, romanization is the
// hero (so beginners can read it) and the native script is a smaller reference.
// v92: this was a hand-typed set here and a second copy in Flashcards.jsx, and
// neither learned about Malayalam or Tamil when they shipped. One source now.

// v84 — autoFocus, but only where a keyboard is already on screen.
//
// Focusing this input on a phone opens the software keyboard immediately, which
// slides up over the question the learner is being asked to answer. On a desktop
// it saves a click and costs nothing. The Web Interface Guidelines put it well:
// autoFocus is a desktop affordance for a single primary input.
//
// Read once at module scope — it cannot change without a new device.
const HAS_KEYBOARD =
  typeof window !== "undefined" &&
  typeof window.matchMedia === "function" &&
  window.matchMedia("(hover: hover) and (pointer: fine)").matches;

// v113: the first line after a from-memory answer, by what the grader made of it.
function recallTitle(r, idx) {
  if (!r) return "";
  if (r.verdict === "gave-up") return "Here it is";
  if (r.verdict === "other-word") return "That's a real word — just a different one";
  if (!r.correct) return ["Not this one — here's the word", "Have a good look at this one", "This is the one to remember"][idx % 3];
  if (r.verdict === "alternative") return "✓ Also right";
  if (r.verdict === "close") return "✓ Right word — one small thing";
  if (r.hints > 0) return "✓ Got it, with a hint";
  return ["✓ From memory — nicely done", "✓ You remembered it", "✓ Straight from memory"][idx % 3];
}

// v113: sessions whose difficulty must stay as built. Exams and checkpoints
// measure, so they never coach; a "make it yours" session exists to prove
// words from memory, so it is never stepped down to choosing.
// v117: a second pass and a skill drill are made of fixed exercise types on
// purpose (adapt.js) — stepping them up or down would undo what they are.
const FIXED_DIFFICULTY = new Set(["exam", "chapter_exam", "checkpoint", "recall", "second", "skill"]);

export function Lesson({ engine, pack, appState, setAppState, params, onNavigate, refreshStats, profile }) {
  const lang = LANGUAGES[pack.code];
  const isNonLatin = isNonLatinScript(pack.code);
  const character = getCharacter(pack.code);

  // v113: the supplementary romanisations (layer 2 below) load with the lesson
  // rather than in the first download — every language's table, for the one
  // being learned. Until they arrive, layer 1 covers every taught word.
  const [suppPron, setSuppPron] = useState(null);
  useEffect(() => {
    let live = true;
    import("../data/wordPronunciation.js")
      .then((m) => { if (live) setSuppPron(m.WORD_PRONUNCIATION[pack.code] || {}); })
      .catch(() => {});
    return () => { live = false; };
  }, [pack.code]);

  // Map each individual native word → its romanization, so word-bank tiles
  // (TAP_WORDS / BUILD_SENTENCE) can show pronunciation. This is a READING
  // AID only — it never reveals meaning. Built by zipping each lemma's
  // space-separated native words with its space-separated translit.
  const wordTranslit = useMemo(() => {
    const m = {};
    // Layer 1: derive from vocab lemma/translit pairs
    for (const v of pack.vocab || []) {
      if (!v.lemma || !v.translit) continue;
      const nativeWords = String(v.lemma).split(/\s+/).filter(Boolean);
      const translitWords = String(v.translit).split(/\s+/).filter(Boolean);
      if (nativeWords.length === translitWords.length) {
        nativeWords.forEach((nw, i) => { if (!m[nw]) m[nw] = translitWords[i]; });
      } else {
        if (!m[v.lemma]) m[v.lemma] = v.translit;
      }
    }
    // Layer 2: supplementary hand-written dictionary for sentence words that
    // aren't standalone vocab (example sentences carry no pronunciation field).
    const supp = suppPron || {};
    for (const [w, p] of Object.entries(supp)) {
      if (!m[w]) m[w] = p;
    }
    return m;
  }, [pack.vocab, pack.code, suppPron]);

  const [session, setSession] = useState(null);
  const [idx, setIdx] = useState(0);
  const [picked, setPicked] = useState(null);
  const [typed, setTyped] = useState("");
  const [tapped, setTapped] = useState([]);
  const [matchedPairs, setMatchedPairs] = useState([]); // v35: MATCH_PAIRS matched pairs
  const [matchSelection, setMatchSelection] = useState(null); // v35: currently-selected left item
  const [feedback, setFeedback] = useState(null); // 'correct' | 'wrong'
  const [combo, setCombo] = useState(0); // v62: consecutive correct answers
  const [recoveryDone, setRecoveryDone] = useState(false); // v63: supportive re-ask round appended once
  const [inRecovery, setInRecovery] = useState(false); // v63: currently in the "let's nail these" round
  const [reaction, setReaction] = useState(null);  // tutor's in-lesson interjection
  const [showExplain, setShowExplain] = useState(false);
  const [explainLoaded, setExplainLoaded] = useState(!!explainModule);
  useEffect(() => { if (!explainModule) loadExplain().then((m) => m && setExplainLoaded(true)); }, []);
  const [correctCount, setCorrectCount] = useState(0);
  const [missedItems, setMissedItems] = useState([]); // items answered wrong (for review)
  const [streakInLesson, setStreakInLesson] = useState(0); // consecutive correct in this lesson
  const [hintActive, setHintActive] = useState(false);     // user accepted the hint offer
  const [hintOffered, setHintOffered] = useState(false);   // 60s passed → "Need a hint?" fades in
  // v79: read-only now. Nothing in a lesson spends a heart any more — see the
  // note in check(). Kept because a clean run still tops one up.
  const hearts = appState.hearts;
  const [done, setDone] = useState(false);
  const [resultData, setResultData] = useState(null);
  const startedAt = useRef(Date.now());
  // v111: what the results screen can honestly point at (engine/encourage.js).
  const producedIds = useRef(new Set());           // v113: words PRODUCED this lesson — written or said from memory, unaided
  const spoken = useRef({ passes: 0, attempts: 0, said: 0 }); // speaking this lesson: graded attempts, passes, and "I said it"s
  const learnedBefore = useRef(null);              // known words when the lesson began
  const speakingStart = useRef(0);                 // speaking passes when the lesson began
  // v113: writing from memory, and keeping the lesson at the right difficulty.
  const [recallHints, setRecallHints] = useState(0);   // hint level used on this from-memory question (0–2)
  const [fixTile, setFixTile] = useState(null);         // v116: spot the mistake — the word the learner says is wrong
  const [lastResult, setLastResult] = useState(null);  // the grader's verdict on the last answer
  const fromMemory = useRef({ asked: 0, right: 0, words: [] }); // from-memory answers this lesson
  const challenge = useRef({ results: [], quietUntil: 0 });     // challenge.js state
  const progressAtStart = useRef({});                           // which words were met before this lesson
  // Zaban: every answer in a structured lesson, with its phase and objective —
  // what the per-objective feedback is computed from (guided.js scoreObjectives).
  const answersLog = useRef([]);

  // v104.2 — EVERY PER-SESSION PIECE OF STATE, RESET IN ONE PLACE.
  //
  // Found while investigating the transition work: "Retake Chapter 1 exam",
  // on the FAIL screen, calls onNavigate("lesson", { …the same chapter… }).
  // Because it is the SAME screen ("lesson"), React does not remount this
  // component — key={screen} in App.jsx only changes when the SCREEN NAME
  // does — so none of this state was ever cleared. `done` stayed true, so
  // `if (done) return <Result …/>` kept rendering the OLD fail screen with
  // the OLD score forever, no matter how many times "Retake" was pressed.
  // (A companion bug in the nav stack made it worse — see navigation.js —
  // but even with that fixed, a fresh session would have built silently
  // behind a Result screen that never agreed to get out of the way.)
  //
  // `reviewMistakes()` below already had to solve exactly this problem for
  // its own case (finishing a lesson, then reviewing what you missed without
  // leaving the screen), and had its own hand-written list of setters — which
  // had quietly gone stale itself: match-pairs, the combo counter, the
  // recovery round and the hint flags were all added to this component after
  // that list was written, and none of them were ever added to it. One
  // function, used everywhere a session restarts in place, so there is one
  // list to keep in sync rather than two drifting apart.
  function resetSessionState() {
    // Cleared here too, not just by whoever calls this. Between this running
    // and the real session arriving there would otherwise be a gap where
    // `done` has already flipped false but `session` still holds the
    // PREVIOUS params' exercises — exercise 0 of the wrong lesson, for a
    // frame or two. React 18 batches synchronous setState calls, so a caller
    // that immediately follows this with its own setSession(...) (reviewMistakes
    // does) never actually paints the null in between — only the params
    // effect, which has to wait on an async call, shows the loading state
    // this produces, which is what it already has for the very first mount.
    setSession(null);
    setIdx(0);
    setPicked(null);
    setTyped("");
    setTapped([]);
    setMatchedPairs([]);
    setMatchSelection(null);
    setFeedback(null);
    setCombo(0);
    setRecoveryDone(false);
    setInRecovery(false);
    setReaction(null);
    setShowExplain(false);
    setCorrectCount(0);
    setMissedItems([]);
    setStreakInLesson(0);
    setHintActive(false);
    setHintOffered(false);
    setDone(false);
    setResultData(null);
    startedAt.current = Date.now();
    producedIds.current = new Set();
    spoken.current = { passes: 0, attempts: 0, said: 0 };
    learnedBefore.current = null;
    setRecallHints(0);
    setLastResult(null);
    fromMemory.current = { asked: 0, right: 0, words: [] };
    challenge.current = { results: [], quietUntil: 0 };
    progressAtStart.current = {};
    answersLog.current = [];
  }

  // Build session on mount — and on every later params change, which is a
  // real thing that happens: "Retake Chapter 1 exam" on the fail screen calls
  // onNavigate("lesson", { …that chapter again… }) without ever leaving the
  // "lesson" screen, so this component does not remount. Without the reset
  // below, `done` stayed true from the FAILED attempt and
  // `if (done) return <Result …/>` (line ~258) kept showing that same old
  // fail screen forever — Retake looked like it did nothing, because visually
  // it did. resetSessionState() (and its own setSession(null)) run before
  // the async call below can be reasoned about the same way as a fresh mount.
  useEffect(() => {
    resetSessionState();
    let cancelled = false;
    engine
      .generateSession({
        mode: params?.mode || "smart",
        filter: params?.filter || null,
        sessionSize: params?.sessionSize || appState?.sessionSize || 6,
        newPerSession: Math.max(2, Math.round((appState?.sessionSize || 6) / 2)),
        goalCategories: goalCategoryOrder(appState?.learningGoal?.[pack.code]),
        // v76: exercise types the learner turned off in Settings.
        disabledExercises: appState?.disabledExercises || null,
        // v110: how far up the speaking ladder this learner is (speaking.js).
        speakingPasses: appState?.speaking?.[pack.code]?.passes || 0,
        // v116: dictation only for words that can actually be heard here.
        canHear: (v) => { try { return hasAudioFor(lang.ttsCode, v.id); } catch { return false; } },
      })
      .then(async (s) => {
        if (cancelled) return;
        // v111: the starting point the results screen measures from.
        speakingStart.current = appState?.speaking?.[pack.code]?.passes || 0;
        engine.getStats().then((st) => { if (!cancelled) learnedBefore.current = st?.learned ?? null; }).catch(() => {});
        engine.getProgress().then((p) => { if (!cancelled) progressAtStart.current = p || {}; }).catch(() => {});
        // v24: weave grammar INTO the lesson, a little at a time. Pick the
        // next unseen grammar lesson for this language and insert one short
        // "grammar moment" right after the intro batch (so: new words first,
        // then one bite of grammar in context, then practice). Skipped for
        // review/mistake sessions — those aren't the place to teach new theory.
        try {
          // v85.1: "chapter_exam" was missing from this list, so a gated exam
          // opened with a grammar LESSON in the middle of it — new theory
          // taught during the test that decides whether you may move on.
          // Every other guard in this file names chapter_exam explicitly (the
          // mistake-recovery round at the end, the flawless-lesson bonus heart,
          // the lesson counter); this one was written before chapter exams
          // existed and never updated, and nothing failed loudly when they
          // arrived. Listed from the mode constants rather than typed out again
          // so the next mode that needs excluding is a one-line change.
          // v105: "topic" too — someone who picked Numbers came to drill numbers,
          // and a grammar lesson about word order in the middle is off-topic.
          // v113: "recall" too — a session of proving words from memory.
          // Zaban: "guided" too — a structured lesson teaches its own module's grammar
          // in its Teaching phase (guided.js), so nothing is spliced in here.
          // v117: "second" and "skill" too — a second pass is those words and
          // nothing else, and a writing drill that opened on a grammar card
          // wasn't a writing drill (verify-adaptive caught exactly that).
          const NO_TEACHING = new Set(["due", "review", "checkpoint", "exam", "chapter_exam", "topic", "words", "speak", "recall", "guided", "second", "skill"]);
          const isReviewish = NO_TEACHING.has(params?.mode) || s.mode === "review";
          if (!isReviewish) {
            // v107: every language's grammar lessons are ~95KB of source; loaded
            // here, when a lesson is being built, rather than in the bundle every
            // learner downloads before their first word.
            const { getGrammar } = await import("../data/grammar.js");
            if (cancelled) return;
            const allGrammar = getGrammar(pack.code);
            const seen = (appState?.grammarSeen?.[pack.code]) || [];
            const nextG = allGrammar.find((g) => !seen.includes(g.id))
              // if all seen, gently cycle back to the first (spaced refresher)
              || (allGrammar.length ? allGrammar[(seen.length) % allGrammar.length] : null);
            if (nextG) {
              const exercises = [...s.exercises];
              // Find insertion point: right after the last intro/intro_batch
              let insertAt = 0;
              for (let i = 0; i < exercises.length; i++) {
                const t = exercises[i].type;
                // v110: the echo belongs with the introduction — it's the new
                // word said back while its sound is fresh — so grammar goes after it.
                const echo = t === EXERCISE.SPEAK_PROMPT && exercises[i].mode === SPEAK_MODE.ECHO;
                if (t === EXERCISE.INTRODUCE || t === EXERCISE.INTRODUCE_BATCH || echo) insertAt = i + 1;
                else break;
              }
              exercises.splice(insertAt, 0, { type: "GRAMMAR_MOMENT", grammar: nextG });
              s = { ...s, exercises, grammarShownId: nextG.id };
            }
          }
        } catch (e) {
          // Grammar injection must NEVER break a lesson — fail silent.
          console.warn("grammar moment injection skipped:", e);
        }
        setSession(s);
      });
    return () => { cancelled = true; };
  }, [engine, params]);

  // v117 — KEYBOARD ANSWERS. On a laptop every answer needed the mouse: 1–9
  // now choose an option, and Enter does what the button at the foot does
  // (Check, then Continue). It presses the real buttons, so it can never do
  // something the screen doesn't offer; it stays out of the way while typing,
  // and when a button already has focus (Enter is that button's own).
  useEffect(() => {
    const onKey = (e) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
      const root = document.getElementById("main");
      if (!root) return;
      const el = document.activeElement;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable)) return;
      if (/^[1-9]$/.test(e.key)) {
        const b = root.querySelectorAll(".opt-btn")[Number(e.key) - 1];
        if (b && !b.disabled) { e.preventDefault(); b.click(); }
        return;
      }
      if (e.key !== "Enter") return;
      if (el && (el.tagName === "BUTTON" || el.tagName === "A")) return;
      // v118: the cards that only teach ("Got it", "Start", "I'm ready") too —
      // Enter stopped dead at the first one.
      const go = [...root.querySelectorAll("button")].find((b) => !b.disabled && /^(Check|Continue|Finish|Got it( →| — continue →)?|Next →|Start|Start practice|I'm ready)$/.test((b.innerText || "").trim()));
      if (go) { e.preventDefault(); go.click(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Auto-play audio for listening exercises — must be at top with other hooks
  const exercise = session?.exercises?.[idx];
  useEffect(() => {
    if (exercise?.playAudio) speak(exercise.item.lemma, lang.ttsCode, { audioId: exercise.item.id, code: pack.code, translit: exercise.item.translit });
  }, [exercise, lang.ttsCode]);

  // After 60s of being stuck on a question (no answer submitted yet), quietly
  // fade in a "Need a hint?" offer. It is OFFERED, not forced — a user who is
  // just being careful or got distracted can ignore it; a genuinely stuck user
  // sees a lifeline appear exactly when they need it. Resets every question.
  useEffect(() => {
    setHintOffered(false);
    setHintActive(false);
    if (!exercise || feedback) return;
    if (exercise.type === EXERCISE.INTRODUCE || exercise.type === EXERCISE.INTRODUCE_BATCH || exercise.type === "GRAMMAR_MOMENT") return;
    const t = setTimeout(() => setHintOffered(true), 60000);
    return () => clearTimeout(t);
  }, [idx, exercise, feedback]);

  if (!session) {
    return <Container><div style={{ textAlign: "center", padding: 60, color: "var(--text-dim)" }}>Building your lesson…</div></Container>;
  }

  if (session.exercises.length === 0) {
    return (
      <Container style={{ textAlign: "center", paddingTop: 60 }}>
        {params?.mode === "second" ? (
          <>
            <h2>Nothing left for a second pass</h2>
            <p style={{ color: "var(--text-dim)" }}>Those words have come from memory since. On to the next lesson.</p>
          </>
        ) : params?.mode === "skill" ? (
          <>
            <h2>Not enough words for this drill yet</h2>
            <p style={{ color: "var(--text-dim)" }}>A drill is built from words you've already met. A lesson or two more and there'll be enough.</p>
          </>
        ) : (
          <>
            <h2>Nothing due right now</h2>
            <p style={{ color: "var(--text-dim)" }}>Every word you've met is up to date. Start a new lesson, or come back later for review.</p>
          </>
        )}
        <Button style={{ marginTop: 20 }} onClick={() => onNavigate("home")}>Back home</Button>
      </Container>
    );
  }

  // Rebuild the lesson using ONLY the words the user got wrong. Defined HERE
  // in Lesson (not Result) because all the state setters live in this scope —
  // putting it in Result was the bug that crashed the result screen.
  function reviewMistakes() {
    if (missedItems.length === 0) return;
    const pool = pack.vocab || [];
    const exercises = generateLesson(missedItems, pool, {});
    // v104.2: was its own hand-written list here — see resetSessionState.
    // Called BEFORE setSession so the real session is the one that ends up
    // rendered — resetSessionState's own setSession(null) and this one are
    // batched into a single React update, never a visible blank frame.
    resetSessionState();
    setSession({ exercises, mode: "review" });
  }

  if (done) {
    return (
      <Result
        data={resultData}
        pack={pack}
        appState={appState}
        setAppState={setAppState}
        onNavigate={onNavigate}
        missedItems={missedItems}
        onReviewMistakes={reviewMistakes}
        isExam={params?.mode === "exam"}
        isChapterExam={params?.mode === "chapter_exam"}
        chapterNum={params?.chapter}
        passThreshold={70}
        topic={params?.mode === "topic" ? params?.topic || params?.filter?.category : null}
      />
    );
  }

  function reset() {
    setPicked(null);
    setTyped("");
    setTapped([]);
    setMatchedPairs([]);
    setMatchSelection(null);
    setFeedback(null);
    setReaction(null);
    setShowExplain(false);
    setHintActive(false);
    setHintOffered(false);
    setRecallHints(0);
    setFixTile(null);
    setLastResult(null);
  }

  // `opts.gaveUp`: "Show me" on a from-memory question. (Called as an onClick
  // handler too, where opts is the click event — hence the strict === true.)
  async function check(opts) {
    let given;
    if (exercise.type === EXERCISE.TAP_WORDS || exercise.type === EXERCISE.BUILD_SENTENCE) given = tapped.join(" ");
    else if (exercise.type === EXERCISE.LETTER_SCRAMBLE) given = tapped.join(""); // v59: letters join with no space
    else if (exercise.type === EXERCISE.TYPE_TRANSLATION) given = typed;
    else if (exercise.type === EXERCISE.RECALL_WRITE) given = { text: typed, hints: recallHints, gaveUp: opts?.gaveUp === true };
    else if (exercise.type === EXERCISE.FIX_SENTENCE) given = { tile: fixTile, fix: picked };
    else if (exercise.type === EXERCISE.MATCH_PAIRS) {
      // Build the id:meaning|... string from matched pairs, sorted, to compare
      // against the exercise's canonical answer.
      given = matchedPairs.map((p) => `${p.id}:${p.meaning}`).sort().join("|");
    }
    else given = picked;

    let result;
    try {
      result = await engine.submitAnswer(exercise, given);
    } catch (e) {
      // If grading fails for any reason, fall back to a local check so the
      // user can still progress instead of the question freezing.
      console.warn("submitAnswer failed, using local fallback:", e);
      const norm = (s) => String(s || "").trim().toLowerCase();
      const text = given && typeof given === "object" ? (given.gaveUp ? "" : given.text) : given;
      const isCorrect = norm(text) === norm(exercise.answer);
      result = { correct: isCorrect, intro: false };
    }

    // INTRODUCE is informational — don't count it in correct/total
    if (result.intro) return;

    if (session?.guided && exercise.phase) {
      answersLog.current.push({
        phase: exercise.phase, t: exercise.logAs || exercise.type, ok: !!result.correct,
        h: result.hints || 0, id: exercise.item?.id, objective: exercise.objective || null,
      });
    }

    setLastResult(result);
    setFeedback(result.correct ? "correct" : "wrong");
    // v79: a wrong answer opens its own explanation. It used to sit behind a
    // "Why?" chip, which meant the one moment a learner is most willing to be
    // taught — they've just been surprised, and they want to know — passed in
    // silence unless they went looking. Getting it right still leaves the
    // explanation collapsed: they don't need it, and stopping to read one
    // after every correct answer makes a six-question lesson feel like twelve.
    // v116: spot the mistake explains itself in the feedback card (the word,
    // what it means, the sentence put right), so nothing opens on top of it.
    if (!result.correct && !result.intro && exercise.type !== EXERCISE.FIX_SENTENCE) setShowExplain(true);
    setCombo((c) => (result.correct ? c + 1 : 0));
    // v30: play a short positive/negative chime (honours user setting)
    if (appState.soundEffects !== false) {
      try { result.correct ? playCorrect() : playWrong(); } catch {}
    }
    // Pick a short, varied tutor reaction so the character feels present
    // during the lesson, not just at the end. Streak reaction if on a roll.
    // v120: a question on a word not taught yet is a guess — "Almost!" is the
    // wrong thing to say to it. The guide says why guessing first helps.
    if (exercise.pretest) {
      setReaction(guessLine(!!result.correct));
    } else if (character?.reactions) {
      const pool = result.correct
        ? (streakInLesson >= 2 && character.reactions.streak?.length
            ? character.reactions.streak
            : character.reactions.correct)
        : character.reactions.wrong;
      if (pool?.length) setReaction(pool[Math.floor(Math.random() * pool.length)]);
    }
    // v113: what the results screen can say about writing from memory —
    // counted only when it came with no hint.
    // v116: not dictation — the word was heard, not remembered.
    if (exercise.type === EXERCISE.RECALL_WRITE && exercise.cue !== "audio") {
      const m = fromMemory.current, clean = result.correct && !result.hints;
      // A synonym is listed as the word they actually wrote.
      const wrote = result.verdict === "alternative" && result.other ? { ...result.other, id: `${exercise.item.id}~alt` } : exercise.item;
      // v118 — COUNTED BY WORD, NOT BY QUESTION. A word asked from memory
      // twice (the lesson steps questions up, and re-asks a miss) was listed
      // twice, and "9 of 11" counted questions beside a list of words. A word
      // counts once: asked, and written cleanly at least once or not.
      const got = { ...(m.got || {}) };
      got[exercise.item.id] = !!got[exercise.item.id] || clean;
      const words = clean && !m.words.some((w) => String(w.id).split("~")[0] === exercise.item.id) ? [...m.words, wrote] : m.words;
      fromMemory.current = { asked: Object.keys(got).length, right: Object.values(got).filter(Boolean).length, words, got };
      if (clean && result.verdict !== "alternative") producedIds.current.add(exercise.item.id);
    }
    // v113 — KEEP THE LESSON AT THE DIFFICULTY WHERE PEOPLE LEARN (challenge.js).
    // Breezing through: the next choose-from-options question about a word
    // they've met becomes from-memory. Struggling: the next from-memory question
    // becomes a choice, so they get a win to rebuild from. Never in an exam,
    // never on a guess before teaching, never in the gentle second-chance round.
    // Zaban: never in a structured lesson's assessment (no help means no help),
    // and never on a conversation exercise (it isn't one word to reshape).
    if (!exercise.pretest && !exercise.practice && !exercise.assess && !exercise.noSchedule && !inRecovery && !FIXED_DIFFICULTY.has(params?.mode)) {
      const { state, change } = afterAnswer(challenge.current, result.correct, session.exercises, idx, {
        progress: progressAtStart.current, disabled: appState?.disabledExercises,
      });
      challenge.current = state;
      // Zaban: the question being reshaped is a LATER one. A structured lesson's
      // assessment is "no options, no hints" by definition, and a conversation
      // exercise isn't one word — neither is ever stepped up or down.
      const target = change ? session.exercises[change.index] : null;
      const swapped = change && !target?.assess && !target?.noSchedule && !target?.phase?.startsWith?.("assess")
        && target?.type !== EXERCISE.FIX_SENTENCE
        && reshapeExercise(target, change.to, pack.vocab || [], progressAtStart.current);
      if (swapped) {
        setSession((prev) => {
          const exercises = [...prev.exercises];
          exercises[change.index] = { ...swapped, challenge: change.direction };
          return { ...prev, exercises };
        });
      }
    }
    if (result.correct) {
      if (!exercise.pretest) setCorrectCount((c) => c + 1);
      setStreakInLesson((s) => s + 1);
    } else if (exercise.pretest) {
      // v68: a wrong guess on a word we haven't taught yet is expected — it's
      // the mechanism, not a failure. No heart, no combo break, and it isn't
      // added to missed items (the word is about to be introduced anyway).
      setStreakInLesson((s) => s);
    } else {
      setStreakInLesson(0);
      // Record the missed item so we can offer a focused review at the end.
      // Not a conversation reply: it isn't a word, and must never get a card.
      if (exercise.item && !exercise.noSchedule) {
        setMissedItems((prev) =>
          prev.find((m) => m.id === exercise.item.id) ? prev : [...prev, exercise.item]
        );
      }
      // v79 — NO HEART IS TAKEN FOR GETTING SOMETHING WRONG.
      //
      // A wrong answer is not a failure state. It is the mechanism: retrieval
      // that fails, followed by the correct answer, is what moves a word into
      // memory. Charging the learner for the one behaviour the whole app
      // depends on teaches them to attempt less — to skip the words they're
      // unsure of, which are exactly the words they need.
      //
      // And it was doing that for nothing. Hearts gated no lesson, blocked no
      // screen, and unlocked nothing when spent: the counter went down, turned
      // red, and had no mechanic behind it at all. All of the discouragement,
      // none of the design. Hearts now only ever go up, as a small thank-you
      // for a clean run, and the counter is gone from the lesson.
    }
  }

  // Skip ONLY used when audio fails on a listening exercise. This forgives a
  // technical problem (broken audio) the user can't control — NOT a difficulty
  // problem. The reason is logged so the founder can see how often audio fails
  // and for which languages. No heart penalty.
  function skipForAudio() {
    try {
      setAppState((s) => ({
        ...s,
        skipLog: [
          ...(s.skipLog || []).slice(-199), // keep last 200
          {
            ts: Date.now(),
            lang: pack.code,
            reason: "audio_not_working",
            exerciseType: exercise?.type || "unknown",
            wordId: exercise?.item?.id || null,
          },
        ],
      }));
    } catch {}
    // Through advance(), not a bare increment: skipping the LAST exercise
    // because its audio wouldn't play must still end the lesson properly.
    advance();
  }

  async function next() {
    // v63 SUPPORTIVE RECOVERY ROUND — a lesson shouldn't end while words are
    // still shaky. Instead of a blunt re-test, we append a short warm round
    // that RE-TEACHES each missed word (INTRODUCE) and then asks it again in an
    // easier recognition format. Happens once, only in normal lessons (never in
    // exams, which must measure honestly), and only for real misses.
    if (
      idx + 1 >= session.exercises.length &&
      !recoveryDone &&
      missedItems.length > 0 &&
      params?.mode !== "exam" &&
      params?.mode !== "chapter_exam" &&
      // v117: a second pass IS the re-teach-and-ask-again round, so another
      // one on top would be a third pass in one sitting; and a skill drill is
      // only its skill's questions. What's still missed goes to Your mistakes
      // and to review.
      params?.mode !== "second" &&
      params?.mode !== "skill" &&
      params?.milestone == null
    ) {
      try {
        // Re-teach each missed word, then ask it back — built by the generator
        // (buildRecoveryRound) so it's shaped like every other question.
        const extra = buildRecoveryRound(missedItems, pack.vocab || []);
        if (extra.length > 0) {
          setSession((prev) => ({ ...prev, exercises: [...prev.exercises, ...extra] }));
          setRecoveryDone(true);
          setInRecovery(true);
          setMissedItems([]); // cleared: they get a genuine second chance
          reset();
          setIdx((i) => i + 1);
          return;
        }
      } catch {}
    }

    if (idx + 1 >= session.exercises.length) {
      finishSession();
      return;
    }
    reset();
    setIdx((i) => i + 1);
  }

  // The end-of-lesson routine: grading, XP, streak, storage, results screen.
  // Called from next() and from advance(), so no exercise type can reach the end
  // of a lesson without it running.
  async function finishSession() {
    {
      // Session complete — only count testable exercises (skip INTRODUCE)
      const testable = session.exercises.filter((e) => e.type !== EXERCISE.INTRODUCE && e.type !== EXERCISE.INTRODUCE_BATCH && e.type !== "GRAMMAR_MOMENT" && !e.pretest && !e.practice).length;
      const total = testable || session.exercises.length; // fallback in edge case
      const accuracy = total > 0 ? correctCount / total : 1;
      // v36: rebalanced XP economy. Previously 10 XP/correct meant a ~17-exercise
      // lesson awarded 170+ XP, blowing past even the 120 "Intense" daily goal in
      // a fraction of one lesson (user feedback: "reached daily goal after one
      // exercise"). Now 2 XP/correct + 5 perfect-bonus, so a full ~17-question
      // lesson is ~35-40 XP — roughly one "Regular" (35) daily goal.
      // v111: a good spoken attempt earns XP too — practice rungs sit outside
      // accuracy, but saying it out loud is effort worth paying for.
      const xpEarned = correctCount * 2 + (accuracy === 1 && correctCount > 0 ? 5 : 0) + spoken.current.passes * 2;
      const today = new Date().toDateString();
      const wasYesterday = appState.lastStudyDate === new Date(Date.now() - 86400000).toDateString();
      const newStreak = appState.lastStudyDate === today ? appState.streak : wasYesterday ? appState.streak + 1 : 1;

      // CRITICAL: ending the lesson must NEVER fail. If storage or the engine
      // throws (quota, corrupt data, slow promise), we still show the result
      // screen so the user is never trapped on the final question.
      let sessions = appState.sessions || [];
      try {
        await engine.logSession({ correct: correctCount, total, xp: xpEarned, durationMs: Date.now() - startedAt.current, mode: params?.mode || "unit" });
        sessions = await engine.getSessions();
      } catch (e) {
        // Soft-fail: keep going with existing sessions. Better a slightly
        // stale stat than a stuck lesson.
        console.warn("logSession failed, continuing anyway:", e);
      }

      try {
        const shownG = session?.grammarShownId;
        const isCheckpoint = params?.mode === "checkpoint";
        const isExam = params?.mode === "exam";
        const isMilestoneExam = isExam && params?.milestone != null;
        const isChapterExam = params?.mode === "chapter_exam";
        // v44: chapter exam pass/fail. accuracy is 0-1; PASS at >= 0.7.
        const chapterExamPassed = isChapterExam && accuracy >= 0.7;
        setAppState((s) => {
          const next = {
            ...s,
            totalXp: (s.totalXp || 0) + xpEarned,
            streak: newStreak,
            lastStudyDate: today,
            gems: (s.gems || 0) + Math.floor(xpEarned / 10),
            // v62: flawless lesson earns a bonus heart (capped at 5)
            hearts: accuracy >= 1 && !isExam && !isChapterExam && !s.isPremium
              ? Math.min(5, hearts + 1) : hearts,
            sessions,
          };
          // Mark the grammar moment from this lesson as seen, so the next
          // lesson rotates to a new one instead of repeating it.
          if (shownG) {
            const gs = { ...(s.grammarSeen || {}) };
            const arr = gs[pack.code] || [];
            if (!arr.includes(shownG)) gs[pack.code] = [...arr, shownG];
            next.grammarSeen = gs;
          }
          // v39: only NORMAL lessons increment the lesson counter that drives
          // the every-3-lessons milestone. Exams and checkpoints don't count.
          // v111: a speaking session isn't a curriculum lesson either — it
          // re-uses known words, and shouldn't bring a milestone exam closer.
          // v113: nor is proving known words from memory ("recall").
          if (!isCheckpoint && !isExam && !isChapterExam && params?.mode !== "speak" && params?.mode !== "recall") {
            const lc = { ...(s.lessonsCompleted || {}) };
            lc[pack.code] = (lc[pack.code] || 0) + 1;
            next.lessonsCompleted = lc;
          } else if (isCheckpoint || isMilestoneExam) {
            const cp = { ...(s.lastCheckpointAt || {}) };
            cp[pack.code] = (s.lessonsCompleted?.[pack.code]) || 0;
            next.lastCheckpointAt = cp;
          }
          // v44: record a passed chapter exam → unlocks the next chapter.
          if (chapterExamPassed && params?.chapter != null) {
            const cp = { ...(s.chaptersPassed || {}) };
            const arr = cp[pack.code] || [];
            if (!arr.includes(params.chapter)) {
              cp[pack.code] = [...arr, params.chapter];
            }
            next.chaptersPassed = cp;
          }
          return next;
        });
      } catch (e) {
        console.warn("setAppState failed:", e);
      }

      try {
        await refreshStats();
      } catch (e) {
        console.warn("refreshStats failed:", e);
      }

      // These two ALWAYS run no matter what failed above — the user sees
      // their result and is never stuck.
      // v111: the specific, true things to say about this lesson.
      let encourage = null;
      try {
        const items = [];
        const introduced = new Set();
        for (const ex of session?.exercises || []) {
          if (ex.type === EXERCISE.INTRODUCE_BATCH) for (const it of ex.items || []) { items.push(it); introduced.add(it.id); }
          else if (ex.item) items.push(ex.item);
        }
        let learnedAfter = null;
        try { learnedAfter = (await engine.getStats())?.learned ?? null; } catch {}
        const before = learnedBefore.current;
        encourage = {
          // v113: only words PRODUCED this lesson. "Now you can say" used to
          // follow any right answer — a lucky guess among four options
          // included — and listed two sentences after an 18% lesson.
          sayNow: sayNow(items, producedIds.current, { introducedIds: introduced }),
          speaking: spoken.current.attempts + spoken.current.said
            ? { ...speakingSummary(speakingStart.current, spoken.current.passes, spoken.current.attempts), said: spoken.current.said }
            : null,
          milestone: before != null && learnedAfter != null ? crossedMilestone(before, learnedAfter) : null,
          learned: learnedAfter,
          // v113: words written from memory, with no hint.
          memory: fromMemory.current.asked ? { ...fromMemory.current } : null,
        };
      } catch (e) {
        console.warn("encouragement skipped:", e);
      }
      // Zaban — a structured lesson's feedback phase: what the answers say about
      // each objective, the words coming back for review, and the record that
      // the lesson (and, if its conversation was produced, the exchange) is done.
      let guided = null;
      if (session?.guided) {
        try {
          const { scoreObjectives, toRevise, loadCourse } = await import("../engine/guided.js");
          const { nextLesson } = await import("../engine/curriculum.js");
          const results = scoreObjectives(session.guided, answersLog.current);
          const useMet = session.guided.objectives.some((o) => o.type === "use" && results[o.id]?.status === "met");
          const state = await engine.saveLessonResult(session.guided.lessonId, {
            objectives: results,
            exchange: useMet ? session.guided.stop : null,
          });
          const course = await loadCourse(pack);
          const progressNow = await engine.getProgress();
          const nx = nextLesson(course, state || {}, progressNow);
          // v117 (adapt.js): the words didn't come from memory — a second
          // pass on exactly those is the next step, ahead of the next lesson.
          const { secondPass } = await import("../engine/adapt.js");
          const sp = secondPass(course, state || {}, progressNow);
          guided = {
            ...session.guided, results, revise: toRevise(answersLog.current),
            next: nx ? { id: nx.lesson.id, title: nx.lesson.title } : null,
            second: sp ? { lessonId: sp.lesson.id, count: sp.ids.length } : null,
          };
        } catch (e) {
          console.warn("structured lesson feedback skipped:", e);
        }
      }
      // v117: a second pass is recorded as soon as it is finished, however it
      // went — it is offered once. What comes next is the course's next lesson.
      let after = null;
      if (session?.secondPass) {
        try {
          const state = await engine.saveSecondPass(session.secondPass.lessonId);
          const [{ loadCourse }, { nextLesson }] = await Promise.all([import("../engine/guided.js"), import("../engine/curriculum.js")]);
          const nx = nextLesson(await loadCourse(pack), state || {}, await engine.getProgress());
          after = { title: session.secondPass.title, next: nx ? { id: nx.lesson.id, title: nx.lesson.title } : null };
        } catch (e) {
          console.warn("second pass not recorded:", e);
        }
      }
      // v120 — when this lesson's words come back for review, read from the
      // schedule the answers just wrote. The guide says it on the results.
      let forecast = null;
      try {
        const ids = [];
        for (const e of session.exercises) {
          if (e.item?.id) ids.push(e.item.id);
          for (const it of e.items || []) if (it?.id) ids.push(it.id);
        }
        forecast = reviewForecast(await engine.getProgress(), ids, Date.now());
      } catch (e) {
        console.warn("review forecast skipped:", e);
      }
      setResultData({ correct: correctCount, total, xp: xpEarned, accuracy: Math.round(accuracy * 100), examVocabIds: params?.filter?.vocabIds || [], examSize: params?.sessionSize || 8, encourage, guided, after, forecast });
      setDone(true);
      // v30: celebratory chime on lesson completion (if sound effects on)
      if (appState.soundEffects !== false) {
        try { playLessonComplete(); } catch {}
      }
    }
  }

  // v75 — THE ONE WAY TO MOVE FORWARD.
  //
  // THE BUG THIS FIXES: the exercises that aren't part of the check/answer state
  // machine — the speaking prompt, the grammar moment, the intro flashcards —
  // each advanced with a bare `setIdx(i => i + 1)`, skipping the end-of-lesson
  // check that lives in next(). Since v70 the generator appends the SPEAKING
  // PROMPT LAST, so finishing it stepped `idx` past the final exercise, the
  // renderer got `undefined`, and the learner saw "Hmm, something odd happened"
  // instead of their results — no summary, no XP, no streak. It reproduced in 20
  // of the 56 language/progress combinations the browser harness plays.
  //
  // Everything that moves the lesson on now goes through here.
  function advance() {
    reset();
    if (idx + 1 >= (session?.exercises?.length || 0)) finishSession();
    else setIdx((i) => i + 1);
  }

  const wordStyle = {
    fontSize: lang.rtl ? 42 : 38,
    fontWeight: 800,
    lineHeight: lang.rtl ? 1.5 : 1.2,
    direction: lang.rtl ? "rtl" : "ltr",
    fontFamily: scriptFont(lang.code),
    margin: "20px 0 12px",
  };

  // The lesson's top bar: the way out, how far along, and what kind of round
  // this is. v113: on EVERY step — the grammar moment and the speaking steps
  // used to return their own screens without it, so a lesson with three
  // speaking steps in it lost its progress bar and its ✕ three times.
  const topBar = (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        padding: "16px 20px",
        background: "var(--bg-alt)",
        borderBottom: "1px solid var(--border)",
        position: "sticky",
        top: 0,
        zIndex: 10,
      }}
    >
      <button onClick={() => onNavigate("home")} aria-label="Leave the lesson" style={{ background: "transparent", border: "none", color: "var(--text-dim)", fontSize: 22, cursor: "pointer" }}>✕</button>
      <div style={{ flex: 1, margin: "0 16px" }}>
        <ProgressBar value={idx + (feedback ? 1 : 0)} max={session.exercises.length} label="Lesson progress" />
        {session.guided && exercise?.phase && (
          <React.Suspense fallback={null}>
            <PhaseStrip phases={session.guided.phases} current={exercise.phase} />
          </React.Suspense>
        )}
        {/* v63: warm framing for the recovery round — never punitive */}
        {/* v68: pretest framing — makes the guess feel purposeful, not like a trap */}
        {exercise?.pretest && (
          <div style={{
            marginTop: 10, background: "var(--surface-hi)", border: "1px solid var(--border)",
            borderRadius: 12, padding: "10px 14px", fontSize: 13, color: "var(--text-dim)",
            textAlign: "center", lineHeight: 1.5,
          }}>
            You haven't learnt this one yet — have a guess anyway.
            <span style={{ color: "var(--text-mute)" }}> Guessing first makes it stick better.</span>
          </div>
        )}

        {inRecovery && (
          <div style={{
            marginTop: 10, background: "var(--primary-soft)", border: "1px solid var(--primary)",
            borderRadius: 12, padding: "10px 14px", fontSize: 13, color: "var(--primary-dark)",
            fontWeight: 700, textAlign: "center",
          }}>
            One more look at the ones that were tricky
          </div>
        )}
      </div>
      {streakInLesson >= 3 && (
        <div
          className="pop"
          key={streakInLesson}
          style={{
            color: "var(--accent-text)",
            fontWeight: 800,
            fontSize: 13,
            marginRight: 10,
            whiteSpace: "nowrap",
          }}
        >
          {streakInLesson} in a row
        </div>
      )}
      {/* v79: the heart counter is gone from the lesson. A number in danger
          red, counting down while you work, is a running commentary on how
          badly you're doing — and it never gated anything. What replaced it
          is the progress bar to the left, which counts up. */}
    </div>
  );

  // GRAMMAR MOMENT — a short in-lesson teaching card (v24). Handled BEFORE the
  // item guard below because it intentionally has no `.item`. One concept,
  // its examples, and one optional check, then continue. Never blocks.
  if (exercise?.type === "GRAMMAR_MOMENT") {
    const g = exercise.grammar;
    return (
      <div>
        {topBar}
        <GrammarMoment
          g={g}
          lang={lang}
          isNonLatin={isNonLatin}
          voiceAvailable={hasVoiceFor(lang.ttsCode)}
          onContinue={() => {
            if (exercise.objective) answersLog.current.push({ phase: exercise.phase, t: "grammar", ok: true, objective: exercise.objective });
            advance();
          }}
        />
      </div>
    );
  }

  // Zaban — a structured lesson's Introduction (its objectives) and a module
  // task's Teaching (the conversation). Like the grammar moment, no `.item`.
  if (exercise?.type === "OBJECTIVES" || exercise?.type === "EXCHANGE") {
    return (
      <div>
        {topBar}
        <Container style={{ paddingBottom: 120 }}>
          <React.Suspense fallback={<div style={{ padding: 40, textAlign: "center", color: "var(--text-dim)" }}>…</div>}>
            {exercise.type === "OBJECTIVES"
              ? <ObjectivesCard ex={exercise} code={pack.code} onContinue={advance}
                  steps={session.exercises.length} firstEver={!(appState?.lessonsCompleted?.[pack.code] > 0)} />
              : <ExchangeCard ex={exercise} code={pack.code} onContinue={advance} />}
          </React.Suspense>
        </Container>
      </div>
    );
  }

  // SPEAK IT OUT LOUD (v70) — handled here, before the shared exercise state
  // machine, for the same reason GRAMMAR_MOMENT is: it's graded by ear rather
  // than by string equality, so it has nothing to gain from picked/typed/tapped
  // and everything to lose from being wired into them.
  //
  // It still feeds SRS. The lenient grader returns a band, and we submit the
  // canonical answer on a pass or an explicit miss marker on a fail, so the card
  // is rescheduled exactly as any other exercise would reschedule it.
  if (exercise?.type === EXERCISE.SPEAK_PROMPT && exercise.item) {
    return (
      <div>
      {topBar}
      <SpeakMoment
        // v110: a lesson can now have two speaking steps in a row (shadow,
        // then recall). Without a key React reuses the component, and the
        // first step's verdict and mic state leak into the second.
        key={`speak-${idx}`}
        item={exercise.item}
        // v76: a learner who answers in the dialect they chose is RIGHT. Marking
        // them wrong for it is the fastest way to make the setting feel like a lie.
        accept={acceptedForms(exercise.item, profile?.region)}
        lang={lang}
        langCode={pack.code}
        isNonLatin={isNonLatin}
        character={character}
        mode={exercise.mode || SPEAK_MODE.RECALL}
        sentence={exercise.sentence || null}
        speakingPasses={appState?.speaking?.[pack.code]?.passes || 0}
        onDone={async (band) => {
          const passed = band === BAND.GOT || band === BAND.CLOSE;
          // v110: practice rungs (echo, shadow, build) don't move the schedule
          // and sit outside the lesson's accuracy — see speaking.js.
          if (!exercise.practice) {
            if (session?.guided && exercise.phase) {
              answersLog.current.push({ phase: exercise.phase, t: exercise.type, ok: passed, h: 0, id: exercise.item?.id, objective: exercise.objective || null });
            }
            try {
              await engine.submitAnswer(exercise, passed ? exercise.answer : "\u0000speak-miss");
            } catch (e) {
              console.warn("speak grading not recorded:", e);
            }
            if (passed) setCorrectCount((c) => c + 1);
          }
          // Every graded attempt counts toward the speaking ladder; a good one
          // moves the learner up it. band is null for "I said it" (no mic).
          if (!band) spoken.current = { ...spoken.current, said: spoken.current.said + 1 };
          if (band) {
            spoken.current = { ...spoken.current, passes: spoken.current.passes + (passed ? 1 : 0), attempts: spoken.current.attempts + 1 };
            // Said from memory (the recall rung), not echoed or shadowed after a model.
            if (passed && !exercise.practice && exercise.item?.id) producedIds.current.add(exercise.item.id);
            setAppState((st) => {
              const cur = st?.speaking?.[pack.code] || { passes: 0, attempts: 0 };
              return { ...st, speaking: { ...(st?.speaking || {}), [pack.code]: { passes: cur.passes + (passed ? 1 : 0), attempts: cur.attempts + 1 } } };
            });
          }
          advance();
        }}
        onSkip={advance}
      />
      </div>
    );
  }

  // Safety: if exercise is malformed, skip it.
  // INTRODUCE_BATCH uses `items`, MATCH_PAIRS uses `pairs`, ODD_ONE_OUT uses
  // `options` — none of these have a single `item`, so they need their own checks.
  // v76: the spoken form for the learner's chosen variety, when this word differs.
  const localForm = dialectForm(exercise?.item, profile?.region);
  const regionName = regionLabel(pack.code, profile?.region);

  const isBatch = exercise?.type === EXERCISE.INTRODUCE_BATCH;
  const isMatchPairs = exercise?.type === EXERCISE.MATCH_PAIRS;
  const isOddOneOut = exercise?.type === EXERCISE.ODD_ONE_OUT;
  const malformed =
    !exercise ||
    !exercise.type ||
    (isBatch && !exercise.items?.length) ||
    (isMatchPairs && !exercise.pairs?.length) ||
    (isOddOneOut && !exercise.options?.length) ||
    (!isBatch && !isMatchPairs && !isOddOneOut && !exercise.item);
  if (malformed) {
    return (
      <Container style={{ textAlign: "center", paddingTop: 60 }}>
        <h2>This exercise didn't load</h2>
        <p style={{ color: "var(--text-dim)", marginBottom: 20 }}>Something in it was missing, so it can't be shown. Skip to the next one — nothing is lost.</p>
        <Button onClick={() => { reset(); setIdx(i => i + 1); }}>Skip & continue</Button>
        <Button variant="ghost" style={{ marginTop: 12 }} onClick={() => onNavigate("home")}>Back home</Button>
      </Container>
    );
  }

  const canCheck =
    exercise.type === EXERCISE.INTRODUCE ||
    exercise.type === EXERCISE.INTRODUCE_BATCH ||
    (exercise.type.includes("pick") && picked) ||
    (exercise.type === EXERCISE.TYPE_TRANSLATION && typed.trim()) ||
    (exercise.type === EXERCISE.RECALL_WRITE && typed.trim()) ||
    (exercise.type === EXERCISE.TAP_WORDS && tapped.length > 0) ||
    (exercise.type === EXERCISE.BUILD_SENTENCE && tapped.length > 0) ||
    (exercise.type === EXERCISE.COMPLETE_SENTENCE && picked) ||
    (exercise.type === EXERCISE.FIX_SENTENCE && fixTile !== null && picked) ||
    (exercise.type === EXERCISE.LISTEN_PICK && picked) ||
    // v34c CRITICAL FIX: CONJUGATE and CONJUGATE_TENSE were missing from this
    // list, meaning the Check button stayed disabled even when the user picked
    // an answer. This bug has been live since v29 and is the screenshot bug.
    (exercise.type === EXERCISE.CONJUGATE && picked) ||
    (exercise.type === EXERCISE.CONJUGATE_TENSE && picked) ||
    // v35: new formats
    (exercise.type === EXERCISE.ODD_ONE_OUT && picked) ||
    (exercise.type === EXERCISE.MATCH_PAIRS && exercise.pairs && matchedPairs.length === exercise.pairs.length) ||
    // v59: new formats
    (exercise.type === EXERCISE.LETTER_SCRAMBLE && tapped.length > 0) ||
    (exercise.type === EXERCISE.TRUE_FALSE && picked);

  const voiceAvailable = hasVoiceFor(lang.ttsCode);

  return (
    <div>
      {topBar}

      <Container style={{ paddingBottom: 200 }}>
        <div className="slide-up" key={idx}>
          {exercise.type !== EXERCISE.INTRODUCE && exercise.type !== EXERCISE.INTRODUCE_BATCH && exercise.type !== EXERCISE.RECALL_WRITE && (
            <div style={{ fontSize: 12, color: "var(--text-dim)", fontWeight: 700, textTransform: "uppercase", letterSpacing: 1 }}>
              {exercise.prompt}
            </div>
          )}
          {/* Zaban: a conversation exercise shows what was said to you. */}
          {exercise.context && (
            <React.Suspense fallback={null}>
              <ContextBubble context={exercise.context} code={pack.code} />
            </React.Suspense>
          )}

          {/* INTRODUCE_BATCH — flashcard carousel: see all new words first, then test */}
          {exercise.type === EXERCISE.INTRODUCE_BATCH && (
            <IntroBatchCards
              items={exercise.items}
              again={!!exercise.again}
              lang={lang}
              isNonLatin={isNonLatin}
              voiceAvailable={voiceAvailable}
              onComplete={advance}
            />
          )}

          {/* INTRODUCE — full word card with meaning, example, hear button.
              For non-Latin scripts, romanization is the HERO so beginners can read it. */}
          {exercise.type === EXERCISE.INTRODUCE && (
            <div className="pop" style={{ textAlign: "center", marginTop: 20 }}>
              {/* v118: only a word not met before is "new". The round that
                  re-teaches a miss showed "New word" over words just studied. */}
              <div className="eyebrow" data-testid="intro-kind" style={{ color: "var(--accent-text)", marginBottom: 12 }}>
                {inRecovery || (progressAtStart.current?.[exercise.item.id]?.reps || 0) > 0 ? "Look again" : "New word"}
              </div>

              {isNonLatin ? (
                <>
                  {/* HERO: romanization (readable!) */}
                  <div style={{ fontSize: 48, fontWeight: 900, marginTop: 16, color: "var(--text)", letterSpacing: -0.5 }}>
                    {exercise.item.translit}
                  </div>
                  {/* Pronunciation hint */}
                  {exercise.item.pronunciation && (
                    <div style={{ fontSize: 15, color: "var(--text-dim)", marginTop: 4, fontStyle: "italic" }}>
                      say it like: <span style={{ color: "var(--accent-text)", fontWeight: 700 }}>{exercise.item.pronunciation}</span>
                    </div>
                  )}
                  {/* Meaning */}
                  <div style={{ fontSize: 22, fontWeight: 700, color: "var(--primary-text)", marginTop: 16, marginBottom: 8 }}>
                    = {exercise.item.translation}
                  </div>
                  {/* Native script as REFERENCE, smaller */}
                  <div style={{
                    fontSize: lang.rtl ? 32 : 28,
                    lineHeight: 1.4,
                    direction: lang.rtl ? "rtl" : "ltr",
                    fontFamily: scriptFont(lang.code),
                    color: "var(--text-dim)",
                    marginTop: 8,
                    marginBottom: 8,
                    paddingTop: 4,
                    paddingBottom: 4,
                  }}>
                    {exercise.item.lemma}
                  </div>
                  <div style={{ fontSize: 11, color: "var(--text-mute)", textTransform: "uppercase", letterSpacing: 1 }}>
                    {pack.code === "zh" ? "Chinese characters" : pack.code === "ja" ? "Japanese script" : pack.code === "ko" ? "Korean script" : "Native script"}
                  </div>
                </>
              ) : (
                <>
                  {/* Latin scripts: native script IS the hero */}
                  <div style={{ ...wordStyle, fontSize: 50, marginTop: 16 }}>
                    {exercise.item.lemma}
                  </div>
                  {exercise.item.pronunciation && appState.showRomanization !== false && (
                    <div style={{ fontSize: 15, color: "var(--text-dim)", marginTop: 4, fontStyle: "italic" }}>
                      say it like: <span style={{ color: "var(--accent-text)", fontWeight: 700 }}>{exercise.item.pronunciation}</span>
                    </div>
                  )}
                  <div style={{ fontSize: 22, fontWeight: 700, color: "var(--primary-text)", marginTop: 12, marginBottom: 16 }}>
                    = {exercise.item.translation}
                  </div>
                </>
              )}

              {voiceAvailable && (
                <Button
                  variant="secondary"
                  style={{ marginTop: 12, marginBottom: 16, width: "auto", padding: "12px 24px" }}
                  onClick={() => speak(exercise.item.lemma, lang.ttsCode, { audioId: exercise.item.id, code: pack.code, translit: exercise.item.translit })}
                >
                  <Icon name="speaker" size={17} style={{ marginRight: 8, verticalAlign: "-3px" }} />Hear it again
                </Button>
              )}

              {/* v76 — what people actually say. Learning ماذا and then hearing
                  إيه in Cairo is the moment a learner decides the app taught them
                  nothing useful. If they've picked a variety and this word
                  differs in it, they see both, here, the first time they meet it. */}
              {localForm && (
                <div className="local-form">
                  <div className="eyebrow">In {regionName} they say</div>
                  <div className="local-form-row">
                    <span className="local-form-native" dir={lang.rtl ? "rtl" : "ltr"} lang={pack.code}>{localForm.lemma}</span>
                    <span className="local-form-tl">{localForm.translit}</span>
                    <button
                      className="xchg-play"
                      onClick={() => speak(localForm.lemma, lang.ttsCode, { code: pack.code, translit: localForm.translit })}
                      aria-label="Hear the local form"
                    >
                      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                        <path d="M15.5 8.5a5 5 0 0 1 0 7" />
                      </svg>
                    </button>
                  </div>
                  <div className="local-form-note">Both are right. This is the one you'll hear.</div>
                </div>
              )}

              {exercise.item.examples?.[0] && (
                <Card style={{ background: "var(--surface-hi)", marginTop: 12, textAlign: "left" }}>
                  <div style={{ fontSize: 11, color: "var(--text-dim)", fontWeight: 700, letterSpacing: 1, marginBottom: 8 }}>
                    USED IN A SENTENCE
                  </div>
                  {isNonLatin ? (
                    <>
                      {/* English meaning is the readable line, native script as reference */}
                      <div style={{ fontSize: 19, fontWeight: 700, color: "var(--primary-text)", marginBottom: 8 }}>
                        "{exercise.item.examples[0].translation}"
                      </div>
                      <div style={{
                        fontSize: 18,
                        direction: lang.rtl ? "rtl" : "ltr",
                        fontFamily: scriptFont(lang.code),
                        color: "var(--text-dim)",
                      }}>
                        {exercise.item.examples[0].native}
                      </div>
                      {/* v92 — THIS LINE WAS MISSING ENTIRELY.
                          The card showed a sentence in a script the learner is
                          here precisely because they cannot read, and gave them
                          no way to say it. The romanisation was already in the
                          data for 587 of these sentences and was rendered by
                          Reading and by the explanations, but never here — on
                          the surface a learner sees most often. */}
                      {exercise.item.examples[0].translit && appState.showRomanization !== false && (
                        <div style={{
                          fontSize: 14,
                          color: "var(--accent-text)",
                          fontStyle: "italic",
                          marginTop: 6,
                          direction: "ltr",
                        }}>
                          {exercise.item.examples[0].translit}
                        </div>
                      )}
                    </>
                  ) : (
                    <>
                      <div style={{ fontSize: 22, fontWeight: 700, marginBottom: 6 }}>
                        {exercise.item.examples[0].native}
                      </div>
                      <div style={{ fontSize: 14, color: "var(--text-dim)", fontStyle: "italic" }}>
                        "{exercise.item.examples[0].translation}"
                      </div>
                    </>
                  )}
                </Card>
              )}
            </div>
          )}

          {exercise.showWord && exercise.type !== EXERCISE.INTRODUCE && (
            <div style={{ textAlign: "center" }}>
              {isNonLatin ? (
                <>
                  {/* Hero: romanization */}
                  <div style={{ fontSize: 38, fontWeight: 800, marginTop: 12, color: "var(--text)" }}>
                    {exercise.item.translit}
                  </div>
                  {/* Native script smaller, as reference */}
                  <div style={{
                    fontSize: lang.rtl ? 24 : 22,
                    direction: lang.rtl ? "rtl" : "ltr",
                    fontFamily: scriptFont(lang.code),
                    color: "var(--text-dim)",
                    marginTop: 4,
                  }}>
                    {exercise.item.lemma}
                  </div>
                </>
              ) : (
                <div style={wordStyle}>{exercise.item.lemma}</div>
              )}
              {voiceAvailable && (
                <Button
                  variant="ghost"
                  style={{ marginTop: 8, fontSize: 18 }}
                  onClick={() => speak(exercise.item.lemma, lang.ttsCode, { audioId: exercise.item.id, code: pack.code, translit: exercise.item.translit })}
                >
                  <Icon name="speaker" size={17} style={{ marginRight: 8, verticalAlign: "-3px" }} />Listen
                </Button>
              )}
            </div>
          )}

          {exercise.type === EXERCISE.LISTEN_PICK && (
            <div style={{ textAlign: "center", margin: "20px 0" }}>
              <button
                onClick={() => speak(exercise.item.lemma, lang.ttsCode, { audioId: exercise.item.id, code: pack.code, translit: exercise.item.translit })}
                aria-label="Play the word again"
                style={{
                  background: "var(--ink-solid)",
                  color: "var(--ink-on)",
                  border: "none",
                  borderRadius: "50%",
                  width: 96,
                  height: 96,
                  cursor: "pointer",
                  display: "inline-flex", alignItems: "center", justifyContent: "center",
                  boxShadow: "var(--shadow-deep)",
                }}
              >
                <Icon name="speaker" size={38} />
              </button>
              <div style={{ marginTop: 8, fontSize: 13, color: "var(--text-dim)" }}>Tap to play again</div>
            </div>
          )}

          {/* Sentence with blank */}
          {/* v116 — SPOT THE MISTAKE (teach.js). Tap the word that breaks the
              meaning, then choose the word that belongs. Nothing on screen
              says which word is wrong until Check. */}
          {exercise.type === EXERCISE.FIX_SENTENCE && (
            <div className="fix" data-testid="fix-sentence">
              <div className="fix-meaning">
                <div className="eyebrow">It should mean</div>
                <div className="fix-en">“{exercise.translation}”</div>
              </div>
              <div className="fix-label">{feedback ? "The sentence" : "1 · Tap the word that's wrong"}</div>
              <div className="fix-tiles" dir={lang.rtl ? "rtl" : "ltr"} lang={pack.code}>
                {exercise.tiles.map((t, i) => {
                  const chosen = fixTile === i;
                  const isWrong = feedback && i === exercise.wrongIndex;
                  const tl = isNonLatin ? (exercise.tileTranslit?.[t] || wordTranslit[t] || wordTranslit[t.replace(/^[\p{P}\p{S}]+|[\p{P}\p{S}]+$/gu, "")]) : null;
                  return (
                    <button key={i} type="button"
                      className={`fix-tile${chosen ? " fix-tile-on" : ""}${isWrong ? " fix-tile-wrong" : ""}`}
                      aria-pressed={chosen}
                      disabled={!!feedback}
                      onClick={() => !feedback && setFixTile(chosen ? null : i)}>
                      <span className="fix-tile-native" style={{ fontFamily: scriptFont(lang.code, undefined) }}>{t}</span>
                      {tl && <span className="fix-tile-tl">{tl}</span>}
                    </button>
                  );
                })}
              </div>
              <div className="fix-label">{feedback ? "The word that belongs" : "2 · Choose the word that belongs there"}</div>
              <div className="fix-options">
                {exercise.options.map((o) => {
                  const on = picked === o;
                  const right = feedback && o === exercise.answer;
                  return (
                    <button key={o} type="button"
                      className={`fix-option${on ? " fix-option-on" : ""}${right ? " fix-option-right" : ""}`}
                      aria-pressed={on}
                      disabled={!!feedback}
                      onClick={() => !feedback && setPicked(on ? null : o)}>
                      <span className="fix-option-native" dir={lang.rtl ? "rtl" : "ltr"} lang={pack.code}
                        style={{ fontFamily: scriptFont(lang.code, undefined) }}>{o}</span>
                      {isNonLatin && exercise.optionTranslit?.[o] && <span className="fix-option-tl">{exercise.optionTranslit[o]}</span>}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {exercise.type === EXERCISE.COMPLETE_SENTENCE && (
            <div style={{ marginTop: 20 }}>
              <div
                style={{
                  fontSize: 24,
                  fontWeight: 700,
                  direction: lang.rtl ? "rtl" : "ltr",
                  fontFamily: scriptFont(lang.code),
                  padding: "16px",
                  background: "var(--surface)",
                  border: "2px dashed var(--border)",
                  borderRadius: "var(--radius)",
                }}
              >
                {exercise.sentence}
              </div>
              {/* Pronunciation of the prompt words (READING AID — no meaning).
                  Helps learners who can't yet read the script know what they
                  are being asked to complete. The blank stays a blank. */}
              {isNonLatin && exercise.sentenceTranslit && (
                <div style={{ fontSize: 14, color: "var(--accent-text)", fontStyle: "italic", marginTop: 8, direction: "ltr" }} data-testid="gap-translit">
                  {exercise.sentenceTranslit}
                </div>
              )}
              {isNonLatin && !exercise.sentenceTranslit && (() => {
                const parts = String(exercise.sentence).split(/\s+/).filter(Boolean);
                const pron = parts
                  .map((p) => (p.includes("____") ? "____" : (wordTranslit[p] || null)))
                  .filter(Boolean);
                // Only show if we actually have pronunciations (not just blanks)
                if (pron.filter((x) => x !== "____").length === 0) return null;
                return (
                  <div style={{ fontSize: 14, color: "var(--accent-text)", fontStyle: "italic", marginTop: 8, direction: "ltr" }}>
                    {pron.join(" ")}
                  </div>
                );
              })()}
              <div style={{ fontSize: 13, color: "var(--text-dim)", marginTop: 8 }}>"{exercise.translation}"</div>
            </div>
          )}

          {/* v35 ODD_ONE_OUT — pick the word that doesn't belong. */}
          {exercise.type === EXERCISE.ODD_ONE_OUT && (
            <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 12 }}>
              {exercise.options.map((opt, i) => {
                const isAnswer = feedback && opt.lemma === exercise.answer;
                const isWrong = feedback && opt.lemma === picked && opt.lemma !== exercise.answer;
                const isPicked = picked === opt.lemma;
                return (
                  <button
                    key={i}
                    onClick={() => !feedback && setPicked(opt.lemma)}
                    className="opt-btn"
                    style={{
                      background: isAnswer ? "var(--primary-dark)" : isWrong ? "var(--miss)" : isPicked ? "var(--surface-hi)" : "var(--surface)",
                      border: `2px solid ${isAnswer ? "var(--primary)" : isWrong ? "var(--miss)" : isPicked ? "var(--primary)" : "var(--border)"}`,
                      borderRadius: 12, padding: 16,
                      color: isAnswer ? "var(--on-primary-dark)" : isWrong ? "var(--on-miss)" : "var(--text)",
                      cursor: feedback ? "default" : "pointer", textAlign: "center",
                    }}
                  >
                    {isNonLatin && opt.translit ? (
                      <>
                        <div style={{ fontSize: 20, fontWeight: 800 }}>{opt.translit}</div>
                        <div style={{ fontSize: 16, opacity: isAnswer || isWrong ? 0.95 : 0.7, marginTop: 2,
                          direction: lang.rtl ? "rtl" : "ltr",
                          fontFamily: scriptFont(lang.code) }}>
                          {opt.lemma}
                        </div>
                      </>
                    ) : (
                      <div style={{ fontSize: 18, fontWeight: 700 }}>{opt.lemma}</div>
                    )}
                    <div style={{ fontSize: 12, opacity: isAnswer || isWrong ? 0.95 : 0.7, marginTop: 4 }}>{opt.meaning}</div>
                  </button>
                );
              })}
            </div>
          )}

          {/* v35 MATCH_PAIRS — tap a word on the left, then its meaning on the
              right, to form a pair. All pairs matched → Check enabled. */}
          {exercise.type === EXERCISE.MATCH_PAIRS && (() => {
            const matchedIds = new Set(matchedPairs.map((p) => p.id));
            const matchedMeanings = new Set(matchedPairs.map((p) => p.meaning));
            // Stable shuffled meaning column (compute once per exercise via idx seed)
            const meanings = exercise.pairs.map((p) => p.meaning);
            return (
              <div style={{ marginTop: 12, display: "flex", gap: 10 }}>
                {/* Left: words */}
                <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 8 }}>
                  {exercise.pairs.map((p, i) => {
                    const isMatched = matchedIds.has(p.id);
                    const isSelected = matchSelection?.id === p.id;
                    return (
                      <button
                        key={i}
                        disabled={isMatched || !!feedback}
                        onClick={() => { if (!feedback && !isMatched) setMatchSelection(p); }}
                        style={{
                          background: isMatched ? "var(--primary-dark)" : isSelected ? "var(--surface-hi)" : "var(--surface)",
                          border: `2px solid ${isMatched ? "var(--primary)" : isSelected ? "var(--primary)" : "var(--border)"}`,
                          borderRadius: 10, padding: 12, opacity: isMatched ? 0.6 : 1,
                          color: isMatched ? "var(--on-primary-dark)" : "var(--text)",
                          cursor: isMatched ? "default" : "pointer",
                          direction: lang.rtl ? "rtl" : "ltr",
                          fontFamily: scriptFont(lang.code),
                          fontWeight: 700,
                        }}
                      >
                        {isNonLatin && p.translit ? `${p.translit}` : p.lemma}
                      </button>
                    );
                  })}
                </div>
                {/* Right: meanings */}
                <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 8 }}>
                  {meanings.map((m, i) => {
                    const isMatched = matchedMeanings.has(m);
                    return (
                      <button
                        key={i}
                        disabled={isMatched || !!feedback}
                        onClick={() => {
                          if (feedback || isMatched || !matchSelection) return;
                          // Match current selection's word to this meaning.
                          // Correct only if they actually belong together.
                          if (matchSelection.meaning === m) {
                            setMatchedPairs((prev) => [...prev, { id: matchSelection.id, meaning: m }]);
                            setMatchSelection(null);
                          } else {
                            // Wrong pairing — flash by clearing selection (gentle)
                            setMatchSelection(null);
                          }
                        }}
                        style={{
                          background: isMatched ? "var(--primary-dark)" : "var(--surface)",
                          border: `2px solid ${isMatched ? "var(--primary)" : "var(--border)"}`,
                          borderRadius: 10, padding: 12, opacity: isMatched ? 0.6 : 1,
                          color: isMatched ? "var(--on-primary-dark)" : "var(--text)",
                          cursor: isMatched ? "default" : "pointer", fontWeight: 600,
                        }}
                      >
                        {m}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })()}

          {/* PICK options */}
          {/* v29 CONJUGATE — pick the right conjugated form for a given person.
              Options are objects { form, translit } instead of plain strings.
              Surfaces the language's note about how conjugation works. */}
          {(exercise.type === EXERCISE.CONJUGATE || exercise.type === EXERCISE.CONJUGATE_TENSE) && (
            <div style={{ marginTop: 12 }}>
              {/* v34b: tense badge — show "PAST" / "FUTURE" prominently for tense exercises */}
              {exercise.type === EXERCISE.CONJUGATE_TENSE && exercise.tenseName && (
                <div style={{
                  display: "inline-block",
                  fontSize: 11, fontWeight: 800, letterSpacing: 1,
                  background: exercise.tense === "past" ? "#66578a" : "#3f6a8c",
                  color: "#fff", padding: "4px 10px", borderRadius: 999,
                  marginBottom: 10, textTransform: "uppercase",
                }}>
                  {exercise.tense === "past" ? "⏪ past" : "⏩ future"} · {exercise.tenseName}
                </div>
              )}
              {exercise.note && (
                <div style={{
                  fontSize: 12, color: "var(--text-dim)", lineHeight: 1.5,
                  background: "var(--surface)", borderRadius: 10, padding: 10,
                  marginBottom: 12, fontStyle: "italic",
                }}>
                  {exercise.note}
                </div>
              )}
              <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 12 }}>
                {exercise.options.map((opt, i) => {
                  const isAnswer = feedback && opt.form === exercise.answer;
                  const isWrong = feedback && opt.form === picked && opt.form !== exercise.answer;
                  const isPicked = picked === opt.form;
                  return (
                    <button
                      key={i}
                      onClick={() => !feedback && setPicked(opt.form)}
                    className="opt-btn"
                      style={{
                        background: isAnswer ? "var(--primary-dark)" : isWrong ? "var(--miss)" : isPicked ? "var(--surface-hi)" : "var(--surface)",
                        border: `2px solid ${isAnswer ? "var(--primary)" : isWrong ? "var(--miss)" : isPicked ? "var(--primary)" : "var(--border)"}`,
                        borderRadius: 12,
                        padding: 16,
                        color: isAnswer ? "var(--on-primary-dark)" : isWrong ? "var(--on-miss)" : "var(--text)",
                        cursor: feedback ? "default" : "pointer",
                        textAlign: "center",
                        transition: "all 0.15s",
                      }}
                    >
                      {isNonLatin && opt.translit ? (
                        <>
                          <div style={{ fontSize: 22, fontWeight: 800, marginBottom: 2 }}>{opt.translit}</div>
                          <div style={{
                            fontSize: 17, opacity: 0.7,
                            direction: lang.rtl ? "rtl" : "ltr",
                            fontFamily: scriptFont(lang.code),
                          }}>
                            {opt.form}
                          </div>
                        </>
                      ) : (
                        <div style={{ fontSize: 20, fontWeight: 700 }}>{opt.form}</div>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {(exercise.type === EXERCISE.PICK_MEANING ||
            exercise.type === EXERCISE.PICK_WORD ||
            exercise.type === EXERCISE.LISTEN_PICK ||
            exercise.type === EXERCISE.TRUE_FALSE ||
            exercise.type === EXERCISE.COMPLETE_SENTENCE) && (
            <div style={{ marginTop: 24, display: "flex", flexDirection: "column", gap: 10 }}>
              {exercise.options.map((opt, i) => {
                const isAnswer = feedback && opt === exercise.answer;
                const isWrong = feedback && opt === picked && opt !== exercise.answer;
                const isPicked = picked === opt;
                // HINT: when active, eliminate the first half of the wrong
                // options (deterministic by option order, so it's stable
                // across re-renders). Narrows difficulty without revealing.
                const hiddenByHint = (() => {
                  if (feedback || !hintActive) return [];
                  const wrongs = exercise.options.filter((o) => o !== exercise.answer);
                  return wrongs.slice(0, Math.ceil(wrongs.length / 2));
                })();
                const isHinted = hiddenByHint.includes(opt);
                const showNative = exercise.type === EXERCISE.PICK_WORD || exercise.type === EXERCISE.COMPLETE_SENTENCE;

                // PRINCIPLE: pronunciation/transliteration is a READING AID —
                // it helps decode the script without revealing meaning, so it's
                // always shown for non-Latin scripts. The English MEANING is
                // the ANSWER on every recall exercise (PICK_WORD asks you to
                // recall the word for a meaning; COMPLETE_SENTENCE asks you to
                // recall which word fits) — so it is NEVER shown on the options
                // here. (PICK_MEANING is different: its options ARE English by
                // design, handled in its own branch.)
                let optTranslit = null;
                const optMeaning = null; // intentionally never set in this block
                if (showNative && isNonLatin) {
                  const matchingItem = pack.vocab.find((v) => v.lemma === opt);
                  // A whole reply (structured lessons) carries its own romanisation.
                  optTranslit = matchingItem?.translit || exercise.optionTranslit?.[opt];
                }

                return (
                  <button
                    key={i}
                    onClick={() => !feedback && !isHinted && setPicked(opt)}
                    className="opt-btn"
                    style={{
                      background: isAnswer ? "var(--primary-dark)" : isWrong ? "var(--miss)" : isPicked ? "var(--surface-hi)" : "var(--surface)",
                      border: `2px solid ${isAnswer ? "var(--primary)" : isWrong ? "var(--miss)" : isPicked ? "var(--primary)" : "var(--border)"}`,
                      borderRadius: 12,
                      padding: 16,
                      color: isAnswer ? "var(--on-primary-dark)" : isWrong ? "var(--on-miss)" : "var(--text)",
                      fontSize: showNative ? 18 : 16,
                      fontWeight: 700,
                      cursor: feedback || isHinted ? "default" : "pointer",
                      textAlign: "center",
                      lineHeight: 1.3,
                      opacity: isHinted ? 0.3 : 1,
                      textDecoration: isHinted ? "line-through" : "none",
                      transition: "opacity 0.3s",
                    }}
                  >
                    {showNative && isNonLatin && optTranslit ? (
                      <>
                        {/* Romanization HUGE so beginners can read */}
                        <div style={{ fontSize: 22, fontWeight: 800, marginBottom: 4 }}>
                          {optTranslit}
                        </div>
                        {/* Native script smaller below */}
                        <div style={{
                          fontSize: 16,
                          direction: lang.rtl ? "rtl" : "ltr",
                          fontFamily: scriptFont(lang.code),
                          opacity: 0.75,
                          fontWeight: 500,
                        }}>
                          {opt}
                        </div>
                        {/* English meaning — PICK_WORD only (helps recall);
                            never on COMPLETE_SENTENCE where it spoils it */}
                        {optMeaning && (
                          <div style={{
                            fontSize: 13,
                            opacity: 0.7,
                            fontWeight: 600,
                            marginTop: 4,
                          }}>
                            {optMeaning}
                          </div>
                        )}
                      </>
                    ) : showNative ? (
                      <div style={{
                        fontSize: 22,
                        direction: lang.rtl ? "rtl" : "ltr",
                        fontFamily: scriptFont(lang.code),
                      }}>
                        {opt}
                      </div>
                    ) : (
                      opt
                    )}
                  </button>
                );
              })}
            </div>
          )}

          {/* TYPE */}
          {exercise.type === EXERCISE.TYPE_TRANSLATION && (
            <input
              value={typed}
              onChange={(e) => !feedback && setTyped(e.target.value)}
              // v113: Enter checks, and Enter again moves on — type, read, go.
              onKeyDown={(e) => { if (e.key !== "Enter") return; if (feedback) next(); else if (canCheck) check(); }}
              placeholder="Type your answer…"
              aria-label="Type your answer"
              autoFocus={HAS_KEYBOARD}
              style={{
                width: "100%",
                padding: 16,
                borderRadius: 12,
                background: "var(--surface-hi)",
                border: "2px solid var(--border)",
                color: "var(--text)",
                fontSize: 18,
                marginTop: 24,
                boxSizing: "border-box",
              }}
            />
          )}

          {/* v113 — WRITE IT FROM MEMORY. The meaning, an empty box, nothing to
              choose from: the question that proves a word can be produced, not
              just recognised. Script or romanisation both count (recall.js), so
              nobody needs an Urdu keyboard to answer an Urdu question. The hint
              gives a letter, then about half — never the word — and "Show me"
              is an honest way out that beats a wild guess. */}
          {exercise.type === EXERCISE.RECALL_WRITE && (() => {
            const item = exercise.item;
            // "First time" only if it is: a lesson going well may already have
            // asked this word from memory (challenge.js steps questions up).
            const firstTime = exercise.firstRecall &&
              !session.exercises.slice(0, idx).some((x) => x.type === EXERCISE.RECALL_WRITE && x.item?.id === item.id);
            const hint = recallHints > 0 ? recallHint(item, recallHints, { vocab: pack.vocab }) : null;
            const canHint = (() => { const h = recallHint(item, 1, { vocab: pack.vocab }); return !!(h.native || h.translit); })();
            // v116: dictation (teach.js) — the word is heard, not shown.
            const dictation = exercise.cue === "audio";
            return (
              <div className="recall" data-testid={dictation ? "dictation" : "recall"}>
                {exercise.challenge === "up" && !feedback && (
                  <div className="challenge-chip" data-testid="challenge-up">You're on a roll — no options on this one</div>
                )}
                <div className="recall-ask">
                  <div className="eyebrow">{dictation ? "Dictation" : firstTime ? "First time from memory" : "From memory"}</div>
                  {dictation ? (
                    <button type="button" className="dictation-play" aria-label="Play the word again"
                      onClick={() => speak(item.lemma, lang.ttsCode, { audioId: item.id, code: pack.code, translit: item.translit })}>
                      <Icon name="speaker" size={30} />
                    </button>
                  ) : (
                    <div className="recall-meaning">“{item.translation}”</div>
                  )}
                  <div className="recall-how">
                    {dictation
                      ? (isNonLatin ? "Write the word you hear — in the script, or as it sounds in English letters" : "Write the word you hear")
                      : isNonLatin ? `Write it in ${lang.name} — the script, or how it sounds in English letters` : `Write it in ${lang.name}`}
                  </div>
                  {firstTime && !dictation && !feedback && (
                    <div className="recall-why">You met it a few minutes ago. Bring it back without looking.</div>
                  )}
                </div>
                <input
                  className="recall-input"
                  type="text"
                  value={typed}
                  onChange={(e) => !feedback && setTyped(e.target.value)}
                  onKeyDown={(e) => { if (e.key !== "Enter") return; if (feedback) next(); else if (canCheck) check(); }}
                  readOnly={!!feedback}
                  placeholder={isNonLatin ? "Script or as it sounds…" : `Type it in ${lang.name}…`}
                  aria-label={dictation ? `Write the ${lang.name} word you heard` : `Write the ${lang.name} for “${item.translation}”`}
                  autoFocus={HAS_KEYBOARD}
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  enterKeyHint="done"
                  dir="auto"
                />
                {hint && !feedback && (
                  <div className="recall-hint" aria-live="polite" data-testid="recall-hint">
                    Starts{" "}
                    {hint.native && (
                      <span className="recall-hint-native" dir={lang.rtl ? "rtl" : "ltr"} lang={pack.code}
                        style={{ fontFamily: scriptFont(lang.code, undefined) }}>
                        {hint.native}
                      </span>
                    )}
                    {isNonLatin && hint.translit && <>{hint.native ? " · " : ""}<span className="recall-hint-tl">{hint.translit}</span></>}
                  </div>
                )}
                {!feedback && (
                  <div className="recall-tools">
                    {/* Zaban: no hints in a structured lesson's assessment. */}
                    {canHint && !exercise.assess && (
                      <button className="recall-tool" onClick={() => setRecallHints((h) => Math.min(2, h + 1))} disabled={recallHints >= 2}>
                        {recallHints === 0 ? "Hint" : recallHints === 1 ? "A bit more" : "That's all the hint"}
                      </button>
                    )}
                    <button className="recall-tool" onClick={() => check({ gaveUp: true })}>Show me</button>
                  </div>
                )}
              </div>
            );
          })()}

          {/* TAP WORDS, BUILD SENTENCE, or LETTER SCRAMBLE — all use the bank UI */}
          {(exercise.type === EXERCISE.TAP_WORDS || exercise.type === EXERCISE.BUILD_SENTENCE || exercise.type === EXERCISE.LETTER_SCRAMBLE) && (
            <div style={{ marginTop: 24 }}>
              {exercise.type === EXERCISE.BUILD_SENTENCE || exercise.type === EXERCISE.LETTER_SCRAMBLE ? (
                <Card style={{ background: "var(--surface-hi)", marginBottom: 16, padding: 18, textAlign: "center" }}>
                  <div style={{ fontSize: 11, color: "var(--text-dim)", textTransform: "uppercase", letterSpacing: 1, marginBottom: 8 }}>
                    {exercise.type === EXERCISE.LETTER_SCRAMBLE ? "Spell the word for" : "Translate this"}
                  </div>
                  <div style={{ fontSize: 22, fontWeight: 800, color: "var(--primary-text)" }}>
                    "{exercise.translation}"
                  </div>
                </Card>
              ) : (
                <div style={{ color: "var(--text-dim)", fontSize: 14, marginBottom: 12 }}>"{exercise.translation}"</div>
              )}
              <div
                style={{
                  minHeight: 70,
                  background: "var(--surface)",
                  border: "2px dashed var(--border)",
                  borderRadius: 12,
                  padding: 12,
                  display: "flex",
                  flexWrap: "wrap",
                  gap: 8,
                  direction: lang.rtl ? "rtl" : "ltr",
                }}
              >
                {tapped.map((w, i) => (
                  <button
                    key={i}
                    onClick={() => !feedback && setTapped((t) => t.filter((_, j) => j !== i))}
                    style={{
                      background: "var(--surface-hi)",
                      color: "var(--text)",
                      border: "1px solid var(--border)",
                      borderRadius: 8,
                      padding: "8px 14px",
                      cursor: "pointer",
                      display: "flex",
                      flexDirection: "column",
                      alignItems: "center",
                      gap: 2,
                    }}
                  >
                    <span style={{ fontSize: 18, fontFamily: lang.rtl ? '"Noto Naskh Arabic", serif' : "inherit" }}>{w}</span>
                    {/* v121: the exercise's own romanisation per tile first — whole
                        phrases ("khuda hafiz") are one tile now. */}
                    {isNonLatin && (exercise.tileTranslit?.[w] || wordTranslit[w]) && (
                      <span style={{ fontSize: 11, color: "var(--text-dim)", fontWeight: 600 }}>{exercise.tileTranslit?.[w] || wordTranslit[w]}</span>
                    )}
                  </button>
                ))}
              </div>
              <div data-bank="" style={{ marginTop: 16, display: "flex", flexWrap: "wrap", gap: 8, direction: lang.rtl ? "rtl" : "ltr" }}>
                {exercise.bank.map((w, i) => {
                  // Hide bank items already used (handle duplicates by index)
                  const usedIndices = [];
                  for (let j = 0; j < tapped.length; j++) {
                    const matchIdx = exercise.bank.findIndex((bw, bi) => bw === tapped[j] && !usedIndices.includes(bi));
                    if (matchIdx >= 0) usedIndices.push(matchIdx);
                  }
                  if (usedIndices.includes(i)) return null;
                  return (
                    <button
                      key={i}
                      onClick={() => !feedback && setTapped((t) => [...t, w])}
                      style={{
                        background: "var(--primary)",
                        color: "var(--on-primary)",
                        border: "none",
                        borderRadius: 8,
                        padding: "10px 14px",
                        cursor: "pointer",
                        display: "flex",
                        flexDirection: "column",
                        alignItems: "center",
                        gap: 2,
                      }}
                    >
                      <span style={{ fontSize: 18, fontWeight: 700, fontFamily: lang.rtl ? '"Noto Naskh Arabic", serif' : "inherit" }}>{w}</span>
                      {isNonLatin && (exercise.tileTranslit?.[w] || wordTranslit[w]) && (
                        <span data-tile-translit="" style={{ fontSize: 11, opacity: 0.85, fontWeight: 600 }}>{exercise.tileTranslit?.[w] || wordTranslit[w]}</span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Feedback */}
          {feedback && (
            <>
              {/* v84: role="status" makes this a polite live region, so a screen
                  reader announces whether the answer was right. Without it the
                  single most important moment in a lesson happened silently —
                  the card appeared, and someone not looking at the screen was
                  told nothing at all. */}
              <Card
                role="status"
                data-testid="answer-feedback"
                data-result={feedback}
                style={{
                  marginTop: 24,
                  // v79: a missed answer is no longer alarm-red. The learner
                  // still needs to know unambiguously which it was — that's
                  // information they can't do without — but red is the colour of
                  // an error, and this isn't one. Amber says "look here", which
                  // is the actual instruction.
                  background: feedback === "correct" ? "rgba(34,197,94,0.15)" : "rgba(217,119,6,0.13)",
                  border: `2px solid ${feedback === "correct" ? "var(--primary)" : "var(--miss)"}`,
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <div style={{ fontWeight: 800, fontSize: 18, color: feedback === "correct" ? "var(--primary-text)" : "var(--miss)" }}>
                    {/* v62: varied coach reactions (stable per exercise via idx) */}
                    {exercise?.pretest
                      ? (feedback === "correct"
                          ? "✓ Good instinct — you guessed it"
                          : "That's the one to remember — now let's learn it")
                      : exercise.type === EXERCISE.RECALL_WRITE
                      ? recallTitle(lastResult, idx)
                      : feedback === "correct"
                      ? ["✓ Correct", "✓ That's it", "✓ Clean", "✓ Exactly right", "✓ Right"][idx % 5]
                      /* v79: no ✗. A cross is a mark on schoolwork — it says
                         "you failed" and stops there. What a learner needs at
                         this exact moment is to look at the right answer, which
                         is now sitting open underneath, so the line's job is to
                         point at it rather than to score them. */
                      : ["Not this one — here's why", "Have a look at this one", "This one's worth a second look"][idx % 3]}
                    {feedback === "correct" && combo >= 2 && (
                      <span className="pop" style={{ marginLeft: 10, fontSize: 14, background: "var(--accent-soft)", color: "var(--accent-text)", borderRadius: 999, padding: "3px 10px", verticalAlign: "middle" }}>
                        {combo} in a row
                      </span>
                    )}
                    {/* v82: reclaiming a word you keep losing is the best thing
                        that happens in a lesson, and it was going unremarked.
                        The generator flags these (see markStruggling); the
                        matching line for getting one WRONG lives in the
                        explanation card, which opens by itself on a miss. This
                        one has to be here, because nobody taps "Why?" after
                        getting something right. */}
                    {feedback === "correct" && exercise?.struggling && (
                      <div style={{ marginTop: 6, fontSize: 13, fontWeight: 600, color: "var(--text-dim)" }}>
                        That's the one that keeps slipping away from you.
                      </div>
                    )}
                  </div>
                  {/* Why? button — only shown if not already expanded */}
                  {!showExplain && exercise.type !== EXERCISE.FIX_SENTENCE && (
                    <button
                      onClick={() => setShowExplain(true)}
                      style={{
                        background: "var(--surface)",
                        border: "1px solid var(--border)",
                        borderRadius: 999,
                        padding: "6px 14px",
                        fontSize: 12,
                        fontWeight: 800,
                        color: "var(--text-dim)",
                        cursor: "pointer",
                      }}
                    >
                      Why?
                    </button>
                  )}
                </div>
                {/* The guide reacts — v119: their face, pleased or encouraging,
                    instead of a 22px initial beside an italic line. Keyed by
                    the question so the reaction plays for each answer. */}
                {reaction && character && (
                  <GuideSays
                    key={`react-${idx}`}
                    code={pack.code}
                    size={40}
                    // A guess that missed isn't a mistake: calm, not consoling.
                    mood={feedback === "correct" ? "happy" : exercise.pretest ? "idle" : "encourage"}
                    testid="guide-reaction"
                    className={`guide-says-sm lesson-guide-react${exercise.pretest ? " is-guess" : ""}`}
                  >
                    {reaction}
                  </GuideSays>
                )}
                {exercise.type === EXERCISE.FIX_SENTENCE && (
                  <div className="fix-why" data-testid="fix-why">
                    {feedback === "wrong" && lastResult && !lastResult.foundIt && (
                      <div>The word that breaks it is <strong dir="auto">{exercise.wrong.lemma}</strong>{isNonLatin && exercise.wrong.translit ? ` (${exercise.wrong.translit})` : ""}.</div>
                    )}
                    <div>
                      <strong dir="auto">{exercise.wrong.lemma}</strong>{isNonLatin && exercise.wrong.translit ? ` (${exercise.wrong.translit})` : ""} means “{exercise.wrong.translation}”.
                      {" "}The sentence needs <strong dir="auto">{exercise.answer}</strong>{isNonLatin && exercise.item.translit ? ` (${exercise.item.translit})` : ""}, “{exercise.item.translation}”.
                    </div>
                  </div>
                )}
                {feedback === "wrong" && exercise.type !== EXERCISE.RECALL_WRITE && exercise.type !== EXERCISE.FIX_SENTENCE && (
                  <div style={{ marginTop: 8 }}>
                    Correct answer: <strong>{exercise.answer}</strong>
                  </div>
                )}
                {exercise.type === EXERCISE.RECALL_WRITE && (
                  <>
                    <div className="recall-answer" data-testid="recall-answer">
                      <div style={{ minWidth: 0 }}>
                        <div className="recall-answer-native" dir={lang.rtl ? "rtl" : "ltr"} lang={pack.code}
                          style={{ fontFamily: scriptFont(lang.code, undefined) }}>
                          {exercise.item.lemma}
                        </div>
                        {isNonLatin && exercise.item.translit && <div className="recall-answer-tl">{exercise.item.translit}</div>}
                        {exercise.cue === "audio" && <div className="recall-answer-en">“{exercise.item.translation}”</div>}
                      </div>
                      {voiceAvailable && (
                        <button className="xchg-play" aria-label={`Hear ${exercise.item.translit || exercise.item.lemma}`}
                          onClick={() => speak(exercise.item.lemma, lang.ttsCode, { audioId: exercise.item.id, code: pack.code, translit: exercise.item.translit })}>
                          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                            <path d="M15.5 8.5a5 5 0 0 1 0 7" />
                          </svg>
                        </button>
                      )}
                    </div>
                    {(lastResult?.note || (lastResult?.correct && lastResult?.hints > 0)) && (
                      <div className="recall-note" data-testid="recall-note">
                        {lastResult.note || "Next time, try it without the hint — that's when it's yours."}
                      </div>
                    )}
                  </>
                )}
                {/* v103 — THE LINE EVERY LEARNER SEES MOST.
                    This rendered `<em>{native}</em> — {translation}` with no
                    romanisation, no dir and no lang. In eleven languages that
                    meant the moment after every single answer showed a line of
                    script the learner came here unable to read, with the
                    romanisation sitting unused in the same object; and in
                    Arabic, Urdu and Persian the missing dir let the bidi
                    algorithm pull the em-dash and the English gloss into the
                    right-to-left run, so the line came out in a jumbled order.
                    It is the v92 bug — 587 romanisations in the data and none
                    on screen — on the busiest surface in the app.

                    InContext is the component the new-word card already uses:
                    dir, lang, the romanisation, the word picked out inside its
                    own sentence, and tap-to-hear.

                    It also shows `exercise.example` — the sentence the question
                    was actually built from. 1,193 words now carry a second
                    frame, and the generator picks between them by which words
                    the learner already knows, so pinning this to examples[0]
                    showed a different sentence from the one just answered. */}
                {(exercise.example || exercise.item?.examples?.[0]) && !showExplain && (
                  <div className="answer-frame" style={{ marginTop: 10 }}>
                    <InContext
                      example={exercise.example || exercise.item.examples[0]}
                      lemma={exercise.item?.lemma}
                      lang={lang}
                      isNonLatin={isNonLatin}
                      voiceAvailable={voiceAvailable}
                    />
                  </div>
                )}
              </Card>

              {/* Expanded explanation card */}
              {showExplain && explainLoaded && explainModule && (() => {
                const userGiven = exercise.type === EXERCISE.TAP_WORDS || exercise.type === EXERCISE.BUILD_SENTENCE
                  ? tapped.join(" ")
                  : exercise.type === EXERCISE.TYPE_TRANSLATION || exercise.type === EXERCISE.RECALL_WRITE
                  ? typed
                  : picked;
                const exp = explainModule.explainAnswer(exercise, userGiven, pack.code, {
                  correct: feedback === "correct",
                  options: exercise.options || null,
                  vocab: pack.vocab,
                  result: lastResult,
                });
                return (
                  <Card
                    className="slide-up"
                    style={{
                      marginTop: 12,
                      background: exp.special ? "var(--accent-soft)" : "var(--surface-hi)",
                      border: `2px solid ${exp.special ? "var(--accent)" : "var(--border)"}`,
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
                      <div style={{
                        fontSize: 11,
                        color: exp.special ? "var(--accent)" : "var(--text-dim)",
                        fontWeight: 800,
                        letterSpacing: 1,
                        textTransform: "uppercase",
                      }}>
                        {exp.special ? "Worth knowing" : "Why"}
                      </div>
                    </div>
                    <div style={{ fontSize: 15, fontWeight: 800, marginBottom: 8 }}>{exp.title}</div>
                    <div style={{ fontSize: 14, color: "var(--text)", lineHeight: 1.55 }}>
                      {/* Render simple **bold** and *italic* markdown. SPECIAL_CASES
                          entries in explain.js (e.g. "Soy→Estoy", "Le→La") use *italic*
                          for the same reason grammar_part*.js does — setting off an
                          embedded example inline — and it rendered with literal
                          asterisks left on before this matched it too. */}
                      {exp.body.split(/(\*\*[^*]+\*\*|\*[^*]+\*)/g).map((part, i) => {
                        if (part.startsWith("**") && part.endsWith("**")) {
                          return <strong key={i} style={{ color: exp.special ? "var(--accent)" : "var(--primary)" }}>{part.slice(2, -2)}</strong>;
                        }
                        if (part.startsWith("*") && part.endsWith("*")) {
                          return <em key={i}>{part.slice(1, -1)}</em>;
                        }
                        return <React.Fragment key={i}>{part}</React.Fragment>;
                      })}
                    </div>

                    {/* v79 — THE WORD IN A REAL SENTENCE.
                        This used to be rendered as English only: "Used in a
                        sentence: 'My father is a doctor'", with the actual
                        target-language sentence dropped on the floor. Seeing the
                        word doing a job in a real sentence is most of what makes
                        it stick, and it's tappable so it can be heard as well as
                        read. Kept structured rather than spliced into the
                        paragraph so RTL scripts render correctly. */}
                    {exp.sentence && (
                      <button
                        className="explain-sentence"
                        onClick={() => speak(exp.sentence.native, lang.ttsCode, { code: pack.code, translit: exp.sentence.translit })}
                        aria-label="Hear this sentence"
                      >
                        <span className="explain-sentence-tag">seen in the wild ▸ tap to hear</span>
                        <span className="explain-sentence-native" dir={lang.rtl ? "rtl" : "ltr"} lang={pack.code}>
                          {exp.sentence.native}
                        </span>
                        {isNonLatin && exp.sentence.translit && (
                          <span className="explain-sentence-tl">{exp.sentence.translit}</span>
                        )}
                        <span className="explain-sentence-en">{exp.sentence.translation}</span>
                      </button>
                    )}
                  </Card>
                );
              })()}
            </>
          )}
        </div>
      </Container>

      {/* Sticky footer button.
          v113: not drawn at all under the new-word cards, which have their own
          buttons — it was an empty bar along the bottom of the screen. */}
      {exercise.type !== EXERCISE.INTRODUCE_BATCH && (
      <div
        style={{
          position: "fixed",
          bottom: 0,
          left: 0,
          right: 0,
          padding: 16,
          background: "var(--bg-alt)",
          borderTop: "1px solid var(--border)",
        }}
      >
        <div style={{ maxWidth: 720, margin: "0 auto", display: "flex", alignItems: "center", gap: 12 }}>
          {/* v115 — the guide no longer bounces beside the button: a mascot
              reacting to each answer is a game's device, and the feedback
              card above already says what happened. */}
          <div style={{ flex: 1, minWidth: 0 }}>
          {exercise.type === EXERCISE.INTRODUCE ? (
            <Button onClick={async () => { await check(); next(); }}>Got it →</Button>
          ) : !feedback ? (
            <>
              {/* "Need a hint?" — fades in only after 60s stuck, and only if
                  the exercise type supports the narrowing hint. Offered, not
                  forced: a careful or distracted user can simply ignore it. */}
              {hintOffered && !hintActive &&
                (exercise.type === EXERCISE.PICK_MEANING ||
                  exercise.type === EXERCISE.PICK_WORD ||
                  exercise.type === EXERCISE.LISTEN_PICK ||
                  exercise.type === EXERCISE.COMPLETE_SENTENCE) && (
                  <div className="slide-up" style={{ textAlign: "center", marginBottom: 12 }}>
                    <button
                      onClick={() => setHintActive(true)}
                      style={{
                        background: "transparent",
                        border: "none",
                        color: "var(--accent-text)",
                        fontSize: 14,
                        fontWeight: 800,
                        cursor: "pointer",
                        textDecoration: "underline",
                      }}
                    >
                      Stuck? Tap for a hint
                    </button>
                  </div>
                )}

              {hintActive && (
                <div style={{ textAlign: "center", marginBottom: 12, fontSize: 12, color: "var(--text-dim)" }}>
                  Two wrong answers removed.
                </div>
              )}

              <Button style={{ opacity: canCheck ? 1 : 0.4 }} disabled={!canCheck} onClick={check}>
                Check
              </Button>

              {/* Audio-failure escape hatch — ONLY on listening exercises.
                  Not a general skip; it forgives broken audio, not difficulty. */}
              {(exercise.type === EXERCISE.LISTEN_PICK || exercise.cue === "audio") && (
                <button
                  onClick={skipForAudio}
                  style={{
                    width: "100%",
                    marginTop: 10,
                    background: "transparent",
                    border: "1px solid var(--border)",
                    borderRadius: 10,
                    padding: "10px 12px",
                    fontSize: 13,
                    fontWeight: 700,
                    color: "var(--text-dim)",
                    cursor: "pointer",
                  }}
                >
                  Can't hear it? Skip this one
                </button>
              )}
            </>
          ) : (
            <Button onClick={next}>{idx + 1 >= session.exercises.length ? "Finish" : "Continue"}</Button>
          )}
          </div>
        </div>
      </div>
      )}
    </div>
  );
}

// =============================================================================
// RESULT — designed to feel rewarding + screenshot-worthy for sharing
// =============================================================================

function Result({ data, pack, appState, setAppState, onNavigate, missedItems = [], onReviewMistakes, isExam = false, isChapterExam = false, chapterNum = null, passThreshold = 70, topic = null }) {
  const lang = LANGUAGES[pack.code];
  const framework = pack.frameworks?.[Math.floor(Math.random() * (pack.frameworks?.length || 1))];

  // v44: chapter exam pass/fail state
  const chapterPassed = isChapterExam && data.accuracy >= passThreshold;

  // v27: pick a culturally true fun fact, stable across re-renders.
  // Avoids facts shown in recent lessons so it feels fresh.
  const [funFact, setFunFact] = useState(null);
  useEffect(() => {
    let live = true;
    loadFunFacts().then((m) => {
      if (!live || !m) return;
      try {
        const recent = (appState?.recentFunFacts?.[pack.code]) || [];
        setFunFact(m.pickFunFact(pack.code, recent));
      } catch { /* no fact is fine */ }
    });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pack.code]);

  // Record the shown fact so future result screens rotate past it.
  // Keep only last 4 per language to allow eventual recycling.
  useEffect(() => {
    if (!funFact || !setAppState) return;
    try {
      setAppState((s) => {
        const next = { ...(s.recentFunFacts || {}) };
        const arr = next[pack.code] || [];
        if (arr.includes(funFact.idx)) return s; // already recorded — no-op
        next[pack.code] = [...arr, funFact.idx].slice(-4);
        return { ...s, recentFunFacts: next };
      });
    } catch {}
  }, [funFact, pack.code, setAppState]);

  // Pick celebration based on performance
  const tier = data.accuracy === 100 ? "perfect" : data.accuracy >= 80 ? "great" : data.accuracy >= 60 ? "good" : "keep_going";
  // v38: exams get a letter grade + exam-flavoured messaging instead of the
  // normal lesson celebration.
  const examGrade =
    data.accuracy >= 95 ? "A+" : data.accuracy >= 90 ? "A" : data.accuracy >= 80 ? "B" :
    data.accuracy >= 70 ? "C" : data.accuracy >= 60 ? "D" : "Keep practising";
  // v115: what the screen says is a plain statement of the result — no
  // trophies, no "PERFECT!", no claims the session can't back up.
  const examCelebrations = {
    perfect: { title: `Grade ${examGrade}`, subtitle: "Every one right." },
    great:   { title: `Grade ${examGrade}`, subtitle: "Strong across the words this covered." },
    good:    { title: `Grade ${examGrade}`, subtitle: "Solid. A few to firm up — they're listed below." },
    keep_going: { title: `Grade ${examGrade}`, subtitle: "An honest checkpoint: now you know what to review." },
  };
  const celebrations = isExam ? examCelebrations : {
    perfect: { title: "Every answer right", subtitle: "Not one missed." },
    great: { title: "A strong session", subtitle: "Most of this is sticking. What you missed comes back in review." },
    good: { title: "Done for now", subtitle: "What you missed comes back in review, a little sooner than the rest." },
    keep_going: { title: "Done for now", subtitle: "These were hard. The ones you missed come back soon — that's how they stick." },
  };
  const celeb = celebrations[tier];
  const guideLine = getCelebration(pack.code, tier);
  const [goalJustSet, setGoalJustSet] = useState(false);
  // Asked ONCE: shown on this results screen, and recorded as asked whether or
  // not a goal is picked — Regular stands until they choose (Settings too).
  const [askingGoal] = useState(() => !appState.goalAsked && !isExam);
  useEffect(() => {
    if (askingGoal && setAppState) setAppState((s) => (s.goalAsked ? s : { ...s, goalAsked: true }));
  }, [askingGoal, setAppState]);
  const [shareNote, setShareNote] = useState("");

  async function shareResult() {
    const text = `${data.correct} of ${data.total} right in a ${lang.name} lesson on Zaban (${data.accuracy}%). ${appState.streak} ${appState.streak === 1 ? "day" : "days"} in a row.`;
    if (navigator.share) {
      try {
        await navigator.share({ title: "Zaban", text });
      } catch {}
    } else {
      try {
        await navigator.clipboard.writeText(text);
        setShareNote("Copied");
      } catch {
        setShareNote("Couldn't copy");
      }
    }
  }

  return (
    <div style={{ minHeight: "100vh" }} data-testid="lesson-results">
      <Container style={{ textAlign: "center", paddingTop: 44, paddingBottom: 120 }}>
        <div className="results-head slide-up">
          <div className="eyebrow">{isExam ? "Checkpoint" : "Lesson complete"}</div>
          <div className="results-score">
            <span className="results-num">{data.correct}</span>
            <span className="results-of"> of {data.total} right</span>
          </div>
          <h1 className="results-title">{celeb.title}</h1>
          <p className="results-sub">{celeb.subtitle}</p>
        </div>

        {/* v119: the guide's word on how it went — pleased, or encouraging. */}
        {(guideLine || (data.forecast && forecastLine(data.forecast))) && (
          <GuideSays
            code={pack.code}
            size={56}
            mood={tier === "keep_going" ? "encourage" : tier === "good" ? "idle" : "happy"}
            testid="results-guide"
            className="results-guide"
          >
            <div className="guide-bubble-who">{getCharacter(pack.code)?.name}</div>
            {guideLine && <div>{guideLine}</div>}
            {/* v120: and when to come back. */}
            {data.forecast && forecastLine(data.forecast) && (
              <div className="guide-bubble-next" data-testid="review-forecast">{forecastLine(data.forecast)}</div>
            )}
          </GuideSays>
        )}

        {/* v121 — the daily goal, asked once, after the first lesson (it used
            to be a sign-up step before the learner had seen a single word). */}
        {askingGoal && (
          <div className="g-card goal-ask" data-testid="goal-ask">
            <GuideSays code={pack.code} size={40} mood="happy" className="guide-says-sm">
              How much time a day would you like to give this? Until you choose, it's about {goalFor(appState.dailyGoalXp).mins} minutes. You can change it any time in Settings.
            </GuideSays>
            <DailyGoalPicker value={goalFor(appState.dailyGoalXp).xp} onPick={(xp) => {
              setGoalJustSet(true);
              setAppState((s) => ({ ...s, dailyGoalXp: xp, goalAsked: true }));
            }} />
            {goalJustSet && <div className="goal-ask-done" data-testid="goal-ask-done">{goalMinutesLabel(appState.dailyGoalXp)}. Home's ring counts towards it.</div>}
          </div>
        )}

        {/* Zaban — feedback on each of the lesson's objectives. */}
        {data.guided && (
          <React.Suspense fallback={null}>
            <ObjectiveResults
              guided={data.guided}
              results={data.guided.results}
              revise={data.guided.revise}
              pack={pack}
              next={data.guided.next}
              onNext={() => onNavigate("lesson", { mode: "guided", filter: { lesson: data.guided.next.id } })}
              second={data.guided.second}
              onSecond={() => onNavigate("lesson", { mode: "second", filter: { lesson: data.guided.second.lessonId } })}
            />
          </React.Suspense>
        )}

        {/* v117: after a second pass — what it was for, and the way on. */}
        {data.after && (
          <div className="g-card" data-testid="second-done" style={{ textAlign: "left", marginBottom: 24 }}>
            <div className="g-eyebrow">Second pass · {data.after.title}</div>
            <p style={{ margin: "6px 0 12px", fontSize: 14.5, lineHeight: 1.55, color: "var(--text-dim)" }}>
              Anything that still didn't come from memory is in Your mistakes and will come back in review.
            </p>
            {data.after.next && (
              <Button onClick={() => onNavigate("lesson", { mode: "guided", filter: { lesson: data.after.next.id } })} data-testid="second-next">
                Next lesson: {data.after.next.title}
              </Button>
            )}
          </div>
        )}

        {/* v44: CHAPTER EXAM gate result — clear pass/fail with the threshold. */}
        {isChapterExam && (
          <div style={{
            background: chapterPassed ? "var(--primary-dark)" : "var(--surface)",
            border: `2px solid ${chapterPassed ? "var(--primary)" : "var(--danger)"}`,
            borderRadius: 16, padding: 20, marginBottom: 24,
          }}>
            <div style={{ fontFamily: '"Fraunces", Georgia, serif', fontSize: 22, fontWeight: 500, color: chapterPassed ? "var(--on-primary-dark)" : "var(--text)" }}>
              {chapterPassed ? `Chapter ${chapterNum} passed` : "Not this time — and you can take it as many times as you like"}
            </div>
            <div style={{ fontSize: 15, color: chapterPassed ? "var(--on-primary-dark)" : "var(--text-dim)", opacity: chapterPassed ? 0.85 : 1, marginTop: 6, lineHeight: 1.5 }}>
              {chapterPassed
                ? `You scored ${data.accuracy}%. The next chapter is open.`
                : `${data.accuracy}%, and the bar is ${passThreshold}% — the words below are the ones between you and it. Have a look at those and come back; there is no limit on retakes and nothing is lost by trying.`}
            </div>
            {!chapterPassed && (
              <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 16 }}>
                {missedItems.length > 0 && (
                  <Button onClick={() => onReviewMistakes && onReviewMistakes()}>
                    Review the {missedItems.length} I missed
                  </Button>
                )}
                <Button
                  variant={missedItems.length > 0 ? "secondary" : "primary"}
                  onClick={() => onNavigate("lesson", { mode: "chapter_exam", chapter: chapterNum, filter: { vocabIds: data.examVocabIds || [] }, sessionSize: data.examSize || 8 })}
                >
                  Retake Chapter {chapterNum} exam
                </Button>
              </div>
            )}
            {chapterPassed && (
              <Button style={{ marginTop: 16 }} onClick={() => onNavigate("home")}>
                Continue to next chapter →
              </Button>
            )}
          </div>
        )}

        {/* v111 — encouragement that points at something true (engine/encourage.js). */}
        {data.encourage?.milestone && (
          <div className="enc-milestone" role="status" data-testid="enc-milestone">
            <div className="enc-milestone-num">{data.encourage.milestone}</div>
            <div style={{ textAlign: "left" }}>{milestoneLine(data.encourage.milestone, lang.name)}</div>
          </div>
        )}
        {data.encourage?.sayNow?.length > 0 && (
          <div className="enc-card" data-testid="enc-saynow">
            <div className="eyebrow" style={{ color: "var(--primary-text)" }}>Now you can say</div>
            {data.encourage.sayNow.map(({ item, sentence }) => (
              <div key={item.id} className="enc-line">
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="enc-native" dir={lang.rtl ? "rtl" : "ltr"} lang={pack.code}
                    style={{ fontFamily: scriptFont(lang.code, undefined) }}>
                    {sentence.native}
                  </div>
                  {sentence.translit && <div className="enc-tl">{sentence.translit}</div>}
                  <div className="enc-en">“{sentence.translation}”</div>
                </div>
                <button className="xchg-play enc-play" aria-label={`Hear “${sentence.translation}”`}
                  onClick={() => { try { speak(sentence.native, lang.ttsCode, { code: pack.code, translit: sentence.translit }); } catch {} }}>
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                    <path d="M15.5 8.5a5 5 0 0 1 0 7" />
                  </svg>
                </button>
              </div>
            ))}
            <div className="enc-foot">Say them out loud once more — it's the cheapest practice there is.</div>
          </div>
        )}
        {/* v113: words written from memory — no options, no hint. */}
        {data.encourage?.memory && (() => {
          const m = data.encourage.memory;
          return (
            <div className="enc-card" data-testid="enc-memory">
              <div className="eyebrow" style={{ color: "var(--primary-text)" }}>From memory</div>
              <div style={{ fontSize: 15, fontWeight: 700, margin: "4px 0 8px", textAlign: "left" }}>{memoryLine(m.right, m.asked)}</div>
              {m.words.length > 0 && (
                <div className="enc-words">
                  {m.words.slice(0, 8).map((w) => (
                    <span key={w.id} className="enc-word">
                      <span dir={lang.rtl ? "rtl" : "ltr"} lang={pack.code} className="enc-word-native">{w.lemma}</span>
                      <span className="enc-word-en">{w.translation}</span>
                    </span>
                  ))}
                </div>
              )}
            </div>
          );
        })()}
        {data.encourage?.speaking && (() => {
          const sp = data.encourage.speaking;
          const lv = sp.level;
          const span = lv.next ? lv.next.at - lv.at : 1;
          const pct = lv.next ? Math.round(((lv.passes - lv.at) / span) * 100) : 100;
          return (
            <div className="enc-card" data-testid="enc-speaking">
              <div className="eyebrow" style={{ color: "var(--accent-text)" }}>Speaking</div>
              <div style={{ fontSize: 15, fontWeight: 700, margin: "4px 0 8px", textAlign: "left" }}>
                You spoke {sp.attempts + (sp.said || 0)} {sp.attempts + (sp.said || 0) === 1 ? "time" : "times"}.
                {sp.attempts > 0 && <> {sp.passed} of the {sp.attempts} I could check landed.</>}
                {sp.levelUp && <> New level: <strong>{lv.name}</strong>.</>}
              </div>
              <div className="enc-bar" aria-hidden="true"><span style={{ transform: `scaleX(${Math.max(4, pct) / 100})` }} /></div>
              <div className="enc-foot" style={{ textAlign: "left" }}>
                Speaking level {lv.level} · {lv.name}{lv.next ? ` — ${lv.toNext} more to ${lv.next.name}: ${lv.next.can}` : " — the top of the ladder"}
              </div>
            </div>
          );
        })()}
        {/* Big highlight stats.
            v113: minmax(0, 1fr), lighter padding and a size that scales —
            at 320px the Streak card stuck 17px off the screen ("100%" alone
            is wider than a third of it at 32px). It had always been cut off;
            `contain: layout` on <main> hid it from the sideways scroll. */}
        <dl className="result-stats">
          <div>
            <dt>Accuracy</dt>
            <dd>{data.accuracy}%</dd>
          </div>
          <div>
            <dt>Days in a row</dt>
            <dd>{appState.streak}</dd>
          </div>
        </dl>

        {/* v113: before the reading below — it's the one thing here to DO. */}
        {missedItems.length > 0 && onReviewMistakes && (
          <Card style={{ background: "var(--surface-hi)", border: "1px solid var(--accent)", marginTop: 8, textAlign: "left" }}>
            <div style={{ fontSize: 14, fontWeight: 800, marginBottom: 4 }}>
              You missed {missedItems.length} word{missedItems.length === 1 ? "" : "s"}
            </div>
            <div style={{ fontSize: 13, color: "var(--text-dim)", marginBottom: 12 }}>
              Reviewing mistakes right away is the fastest way to lock them in.
            </div>
            <Button onClick={onReviewMistakes}>
              Review my mistakes
            </Button>
            <button type="button" className="text-link" onClick={() => onNavigate("mistakes")} style={{ marginTop: 12 }}>
              All the words you keep missing →
            </button>
          </Card>
        )}

        {framework && (
          <Card style={{ textAlign: "left", background: "var(--surface)", border: "1px solid var(--border)" }}>
            <div className="eyebrow" style={{ color: "var(--accent-text)", marginBottom: 6 }}>
              How {lang.name} works
            </div>
            <div style={{ fontFamily: '"Fraunces", Georgia, serif', fontSize: 18, fontWeight: 500, marginBottom: 6 }}>{framework.title}</div>
            <div style={{ fontSize: 14, color: "var(--text-dim)", lineHeight: 1.5 }}>{framework.body}</div>
          </Card>
        )}

        {/* v27: a warm cultural fact about the language. Encouraging, never
            childish, never a made-up statistic. */}
        {funFact && (
          <Card style={{
            textAlign: "left",
            background: "var(--surface)",
            border: "1px solid var(--border)",
            marginTop: 12,
          }}>
            <div className="eyebrow" style={{ color: "var(--text-mute)", marginBottom: 6 }}>
              About {lang.name}
            </div>
            <div style={{ fontSize: 14, lineHeight: 1.6, color: "var(--text)" }}>
              {funFact.fact}
            </div>
          </Card>
        )}

        {/* v105: a topic session is one the learner chose; offer the same
            again (a fresh mix from that topic) and the way back to the list. */}
        {topic && (
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginTop: 24 }}>
            <Button variant="secondary" onClick={() => onNavigate("topics")}>Other topics</Button>
            <Button onClick={() => onNavigate("lesson", { mode: "topic", filter: { category: topic }, sessionSize: data.examSize || 8, topic })}>
              Another round of {topic}
            </Button>
          </div>
        )}

      </Container>
      {/* v113 — THE WAY ON, ALWAYS ON SCREEN. It sat at the foot of the page,
          under the stats, the insight and the fun fact: two screens of
          scrolling on a phone at the end of every lesson. */}
      <div className="result-bar">
        <div style={{ maxWidth: 720, margin: "0 auto", display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
          <Button variant="secondary" onClick={shareResult} aria-live="polite">
            <Icon name="share" size={17} style={{ marginRight: 8, verticalAlign: "-3px" }} />{shareNote || "Share"}
          </Button>
          <Button variant={topic ? "secondary" : undefined} onClick={() => onNavigate("home")}>Continue</Button>
        </div>
      </div>
    </div>
  );
}

// =============================================================================
// IntroBatchCards — flashcard carousel shown at the start of a lesson when
// there are new words. User flips each card and swipes through. After the last
// card, "Start practice" appears. This batch-introduction is much better
// pedagogy than testing each word right after introducing it.
//
// v113: the last card's own button IS "Start practice". It used to say "Done",
// which only revealed a second button saying "Start practice" underneath — two
// presses, and a moment of "did that work?", between the words and using them.
// =============================================================================

function IntroBatchCards({ items, again = false, lang, isNonLatin, voiceAvailable, onComplete }) {
  const [idx, setIdx] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [seenAll, setSeenAll] = useState(false);
  const touchStart = useRef(null);

  const card = items[idx];
  const isLast = idx === items.length - 1;

  // Auto-play audio when a new card appears
  useEffect(() => {
    if (card && voiceAvailable) {
      // Small delay so it doesn't feel jarring
      const t = setTimeout(() => speak(card.lemma, lang.ttsCode, { audioId: card.id, code: lang.code, translit: card.translit }), 250);
      return () => clearTimeout(t);
    }
  }, [card?.id, voiceAvailable, lang.ttsCode]);

  // Having reached the last card, the way into practice stays open from any card.
  useEffect(() => { if (isLast) setSeenAll(true); }, [isLast]);

  function next() {
    if (isLast) {
      onComplete();
      return;
    }
    setIdx(idx + 1);
    setFlipped(false);
  }

  function prev() {
    if (idx === 0) return;
    setIdx(idx - 1);
    setFlipped(false);
  }

  // v30: keyboard nav — arrow keys + space to flip
  useEffect(() => {
    function onKey(e) {
      // v94: arrows still move between cards, but Space/Enter are NOT handled
      // here any more. The card is a real focusable control now and handles
      // them itself; leaving this in meant one keypress fired both handlers and
      // the card flipped twice, landing exactly where it started.
      if (e.key === "ArrowRight") { e.preventDefault(); next(); }
      else if (e.key === "ArrowLeft") { e.preventDefault(); prev(); }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idx, isLast]);

  // v30: touch swipe — left/right on mobile
  function onTouchStart(e) {
    touchStart.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
  }
  function onTouchEnd(e) {
    if (!touchStart.current) return;
    const dx = e.changedTouches[0].clientX - touchStart.current.x;
    const dy = e.changedTouches[0].clientY - touchStart.current.y;
    touchStart.current = null;
    // Threshold: horizontal swipe must be at least 40px AND more horizontal than vertical
    if (Math.abs(dx) < 40 || Math.abs(dx) < Math.abs(dy)) return;
    if (dx < 0) next(); // swipe left → next
    else prev();        // swipe right → prev
  }

  if (!card) return null;

  return (
    <div className="slide-up" style={{ marginTop: 12 }}>
      <div style={{ textAlign: "center", marginBottom: 12 }}>
        <div style={{ fontSize: 11, color: "var(--accent-text)", fontWeight: 800, letterSpacing: 2, marginBottom: 4 }}>
          {again ? "Look again · tap to flip" : "New words · tap to flip"}
        </div>
        <div style={{ fontSize: 12, color: "var(--text-dim)" }}>
          Card {idx + 1} of {items.length}
        </div>
      </div>

      {/* The card */}
      <div className="flip-scene">
      <div
        onClick={() => setFlipped(!flipped)}
        key={`${idx}-${flipped}`}
        className="card-turn"
        role="button"
        tabIndex={0}
        aria-pressed={flipped}
        aria-label={flipped ? "Card showing the meaning — activate to see the word" : "Card showing the word — activate to see the meaning"}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setFlipped(!flipped); }
        }}
        style={{
          background: flipped ? "var(--primary-soft)" : "var(--surface)",
          border: `2px solid ${flipped ? "var(--primary)" : "var(--border)"}`,
          borderRadius: "var(--radius-lg)",
          minHeight: 280,
          padding: 28,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          textAlign: "center",
          cursor: "pointer",
          marginBottom: 14,
          boxShadow: "var(--shadow-card)",
        }}
      >
        {!flipped ? (
          // FRONT: word
          <>
            {isNonLatin ? (
              <>
                <div style={{ fontSize: 44, fontWeight: 900, marginBottom: 8 }}>
                  {card.translit}
                </div>
                {card.pronunciation && (
                  <div style={{ fontSize: 14, color: "var(--text-dim)", fontStyle: "italic", marginBottom: 12 }}>
                    say it like: <span style={{ color: "var(--accent-text)", fontWeight: 700 }}>{card.pronunciation}</span>
                  </div>
                )}
                <div style={{
                  fontSize: lang.rtl ? 30 : 26,
                  lineHeight: 1.4,
                  direction: lang.rtl ? "rtl" : "ltr",
                  fontFamily: scriptFont(lang.code),
                  color: "var(--text-dim)",
                  paddingTop: 4,
                  paddingBottom: 4,
                }}>
                  {card.lemma}
                </div>
              </>
            ) : (
              <div style={{ fontSize: 44, fontWeight: 900 }}>{card.lemma}</div>
            )}
            <div style={{ marginTop: 20, fontSize: 11, color: "var(--text-mute)", textTransform: "uppercase", letterSpacing: 1 }}>
              Tap to reveal meaning
            </div>
          </>
        ) : (
          // BACK: meaning + example
          <>
            <div style={{ fontSize: 12, color: "var(--text-dim)", textTransform: "uppercase", letterSpacing: 1, marginBottom: 8 }}>
              Meaning
            </div>
            <div style={{ fontSize: 28, fontWeight: 800, color: "var(--primary-text)", marginBottom: 16 }}>
              {card.translation}
            </div>

            {/* v79 — THE WORD DOING A JOB.
                This card used to show the example sentence's English gloss and
                throw the sentence itself away, so the first time anyone met a
                new Urdu word they were shown the word, its English meaning, and
                an English sentence. Nothing about how the word behaves in Urdu.
                Every one of the 2,235 words in this app carries a real example
                sentence and we were discarding it at the exact moment it was
                worth most. It's here now, with the word picked out inside it. */}
            {card.examples?.[0]?.native && (
              <InContext
                example={card.examples[0]}
                lemma={card.lemma}
                lang={lang}
                isNonLatin={isNonLatin}
                voiceAvailable={voiceAvailable}
              />
            )}
          </>
        )}
      </div>
      </div>

      {/* Listen button */}
      {voiceAvailable && (
        <Button
          variant="secondary"
          style={{ marginBottom: 12 }}
          onClick={(e) => { e.stopPropagation(); speak(card.lemma, lang.ttsCode, { audioId: card.id, code: lang.code, translit: card.translit }); }}
        >
          <Icon name="speaker" size={17} style={{ marginRight: 8, verticalAlign: "-3px" }} />Hear it again
        </Button>
      )}

      {/* Navigation */}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginBottom: 8 }}>
        <Button
          variant="secondary"
          onClick={prev}
          style={{ opacity: idx === 0 ? 0.4 : 1 }}
          disabled={idx === 0}
        >
          ← Previous
        </Button>
        <Button onClick={next}>
          {isLast ? "Start practice" : "Next →"}
        </Button>
      </div>

      {/* Paged back after seeing them all: the way on is still one tap. */}
      {seenAll && !isLast && (
        <Button
          style={{ marginTop: 16 }}
          onClick={onComplete}
        >
          Start practice
        </Button>
      )}
    </div>
  );
}

// =============================================================================
// GRAMMAR MOMENT — a single in-lesson grammar teaching card (v24).
// Concept + worked examples + one optional check. Light, skippable, in-context.
// =============================================================================
function GrammarMoment({ g, lang, isNonLatin, voiceAvailable, onContinue }) {
  const [checkAnswered, setCheckAnswered] = React.useState(null);
  const check = g.checks && g.checks[0];

  // v104.4 — grammar concept text is hand-authored prose (grammar_part*.js)
  // that uses both **bold** and *italic* for exactly the reason a writer
  // reaches for either: **bold** to name the grammatical point, *italic* to
  // set off an embedded native-script or romanised example inline in an
  // English sentence. This only ever implemented **bold** — every *italic*
  // span (39 of them, across German, Turkish, Persian, Punjabi, Tamil,
  // Malayalam, Somali, Indonesian, Tagalog, Nigerian Pidgin) rendered with
  // its asterisks left on, literally, in production: "*میں روٹی کھاندا آں*"
  // with the stars still there. The alternation tries **bold** first at each
  // position, so a run of four asterisks is never mistaken for two italics.
  function boldify(text) {
    const esc = String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    return esc.replace(/\*\*(.+?)\*\*|\*(.+?)\*/g, (m, bold, italic) =>
      bold !== undefined ? `<strong>${bold}</strong>` : `<em>${italic}</em>`
    );
  }

  return (
    <Container style={{ paddingBottom: 140 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 8, marginBottom: 4 }}>
        <span style={{ fontSize: 12, fontWeight: 800, color: "var(--accent-text)", textTransform: "uppercase", letterSpacing: 1 }}>
          Grammar moment
        </span>
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 14 }}>
        <h1 style={{ fontSize: 26, margin: 0 }}>{g.title}</h1>
      </div>

      <Card style={{ padding: 18, marginBottom: 14 }}>
        <div
          style={{ fontSize: 14, lineHeight: 1.65 }}
          dangerouslySetInnerHTML={{ __html: boldify(g.concept) }}
        />
      </Card>

      <div style={{ fontSize: 11, fontWeight: 800, color: "var(--text-dim)", textTransform: "uppercase", letterSpacing: 1, marginBottom: 8 }}>
        Examples
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 18 }}>
        {(g.examples || []).map((ex, i) => (
          <div
            key={i}
            onClick={() => voiceAvailable && speak(ex.native, lang.ttsCode, { code: lang.code, translit: ex.translit })}
            role={voiceAvailable ? "button" : undefined}
            tabIndex={voiceAvailable ? 0 : undefined}
            aria-label={voiceAvailable ? "Hear this line" : undefined}
            onKeyDown={voiceAvailable ? (e) => {
              if (e.key === "Enter" || e.key === " ") { e.preventDefault(); speak(ex.native, lang.ttsCode, { code: lang.code, translit: ex.translit }); }
            } : undefined}
            style={{ background: "var(--surface)", borderRadius: 10, padding: 12, cursor: voiceAvailable ? "pointer" : "default" }}
          >
            <div style={{
              fontSize: isNonLatin && lang.rtl ? 20 : 17, fontWeight: 700,
              direction: lang.rtl ? "rtl" : "ltr",
              fontFamily: scriptFont(lang.code),
            }}>
              {ex.native}
              {voiceAvailable && <Icon name="speaker" size={13} style={{ opacity: 0.45, marginInlineStart: 8, verticalAlign: "-1px" }} />}
            </div>
            <div style={{ fontSize: 13, color: "var(--accent-text)", fontStyle: "italic", marginTop: 3 }}>{ex.translit}</div>
            <div style={{ fontSize: 13, color: "var(--text-dim)", marginTop: 2 }}>{ex.gloss}</div>
          </div>
        ))}
      </div>

      {check && (
        <>
          <div style={{ fontSize: 11, fontWeight: 800, color: "var(--text-dim)", textTransform: "uppercase", letterSpacing: 1, marginBottom: 8 }}>
            Quick check
          </div>
          <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 8 }}>{check.q}</div>
          <div style={{ display: "flex", flexDirection: "column", gap: 6, marginBottom: 14 }}>
            {check.options.map((opt, oi) => {
              const answered = checkAnswered != null;
              const isChosen = checkAnswered === opt;
              const isCorrect = opt === check.answer;
              let bg = "var(--surface)", border = "var(--border)";
              if (answered) {
                if (isCorrect) { bg = "rgba(34,197,94,0.15)"; border = "var(--primary)"; }
                else if (isChosen) { bg = "rgba(239,68,68,0.15)"; border = "var(--danger)"; }
              }
              return (
                <button
                  key={oi}
                  onClick={() => checkAnswered == null && setCheckAnswered(opt)}
                  style={{
                    background: bg, border: `2px solid ${border}`, color: "var(--text)",
                    borderRadius: 10, padding: "10px 12px", fontSize: 13, fontWeight: 700,
                    cursor: answered ? "default" : "pointer", textAlign: "left",
                  }}
                >
                  {opt}{answered && isCorrect ? "  ✓" : ""}
                </button>
              );
            })}
          </div>
          {checkAnswered != null && (
            <div style={{
              fontSize: 13, color: "var(--text-dim)", marginBottom: 8,
              background: "var(--surface-hi)", borderRadius: 8, padding: "8px 10px", lineHeight: 1.5,
            }}>
              {check.explain}
            </div>
          )}
        </>
      )}

      <div style={{ position: "fixed", bottom: 0, left: 0, right: 0, padding: 16, background: "var(--bg-alt)", borderTop: "1px solid var(--border)" }}>
        <div style={{ maxWidth: 720, margin: "0 auto" }}>
          <Button onClick={onContinue}>Got it — continue →</Button>
        </div>
      </div>
    </Container>
  );
}


// =============================================================================
// SPEAK MOMENT (v70) — the in-lesson "say it out loud" exercise.
//
// The prompt is the MEANING, never the word: the learner has to produce the
// target from memory, which is the point. Graded by audio/speech.js, leniently —
// an accent is not an error. A microphone failure costs nothing (no heart, no
// accuracy hit) because it isn't the learner's fault, which is the same principle
// as skipForAudio() above.
// =============================================================================
function SpeakMoment({ item, lang, langCode, isNonLatin, character, onDone, onSkip, accept = [], mode = SPEAK_MODE.RECALL, sentence = null, speakingPasses = 0 }) {
  const micSupported = isRecognitionSupported();
  // v110: which rung of the speaking ladder this is (engine/speaking.js).
  const isSentence = (mode === SPEAK_MODE.SHADOW || mode === SPEAK_MODE.SENTENCE) && !!sentence;
  const imitation = mode === SPEAK_MODE.ECHO || mode === SPEAK_MODE.SHADOW; // there's a model to copy
  const [state, setState] = useState("idle");   // idle | listening | judging
  const [heard, setHeard] = useState("");
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  // Typing is a fair stand-in for producing a word or a sentence from memory,
  // but not for copying a sound: without a microphone the imitation rungs ask
  // the learner to say it aloud and tell us they did.
  const [typing, setTyping] = useState(!micSupported && !imitation);
  const [typed, setTyped] = useState("");
  const handle = useRef(null);
  const settled = useRef(false);
  const heardRef = useRef("");

  useEffect(() => () => { try { handle.current?.abort(); } catch {} }, []);

  const playModel = () => {
    try {
      if (isSentence) speak(sentence.native, lang.ttsCode, { code: lang.code, translit: sentence.translit });
      else speak(item.lemma, lang.ttsCode, { audioId: item.id, code: lang.code, translit: item.translit });
    } catch {}
  };
  // The imitation rungs start with the model: hear it, then say it.
  useEffect(() => {
    if (!imitation) return undefined;
    const t = setTimeout(playModel, 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const target = isSentence
    ? { native: sentence.native, translit: sentence.translit, accept: [sentence.translit].filter(Boolean) }
    : {
        native: item.lemma,
        translit: item.translit,
        // `accept` carries the learner's chosen dialect form when the word differs,
        // so saying إيه instead of ماذا passes rather than failing.
        accept: [...new Set([item.translit, item.lemma, ...accept])].filter(Boolean),
      };

  const lvl = speakingLevel(speakingPasses);
  const passedNow = result && result.band !== BAND.MISS;
  const levelUp = passedNow && lvl.next && speakingPasses + 1 >= lvl.next.at ? lvl.next : null;

  async function grade(transcripts) {
    if (settled.current) return;
    settled.current = true;
    setState("judging");
    const r = await judge(transcripts, target, { guideName: character?.name });
    setState("idle");
    setResult(r);
    if (r.band !== BAND.MISS) {
      try { playCorrect(); } catch {}
    }
  }

  function listen() {
    setError(null);
    setHeard("");
    heardRef.current = "";
    settled.current = false;
    stopSpeaking();
    setState("listening");
    handle.current = startListening({
      langCode,
      ttsCode: lang.ttsCode,
      onResult: ({ transcripts, isFinal }) => {
        setHeard(transcripts[0] || "");
        heardRef.current = transcripts[0] || "";
        if (isFinal) grade(transcripts);
      },
      onError: (e) => {
        setState("idle");
        setError(e.message);
        if (e.code === "not-allowed" || e.code === "service-not-allowed" || e.code === "unsupported") {
          setTyping(true);
        }
      },
      onEnd: () => {
        setState((s) => (s === "listening" ? "idle" : s));
        if (!settled.current && heardRef.current) grade([heardRef.current]);
      },
    });
    if (!handle.current) { setState("idle"); setTyping(true); }
  }

  const eyebrow = {
    [SPEAK_MODE.ECHO]: "Say it after me",
    [SPEAK_MODE.RECALL]: "Say it out loud",
    [SPEAK_MODE.SHADOW]: "Say the whole sentence",
    [SPEAK_MODE.SENTENCE]: `Say it in ${lang.name}`,
  }[mode] || "Say it out loud";
  const hint = {
    [SPEAK_MODE.ECHO]: "Listen, then say it back. Copy the sound, not the spelling.",
    [SPEAK_MODE.RECALL]: "From memory — no hint until you've had a go.",
    [SPEAK_MODE.SHADOW]: "Play it, say it along with the voice, then say it on your own. Match the rhythm.",
    [SPEAK_MODE.SENTENCE]: null,
  }[mode];
  // No microphone (or it was refused) on an imitation rung: say it aloud anyway.
  const typedFallbackOnly = imitation && (!micSupported || typing);
  const nativeFont = { fontFamily: scriptFont(lang.code, undefined) };
  // v123: a browser that can't recognise speech can often still record it
  // (Firefox, for one), and hearing yourself next to the model is the useful
  // half of imitation anyway. Inlined rather than imported from
  // selfRecord.js, which loads with "Hear yourself", not with the app.
  const canRecord = typeof window !== "undefined" && typeof window.MediaRecorder === "function" && !!navigator?.mediaDevices?.getUserMedia;
  const compare = (
    <React.Suspense fallback={null}>
      <CompareVoice
        guideName={character?.name || "Model"}
        playModel={() => (isSentence
          ? speak(sentence.native, lang.ttsCode, { code: lang.code, translit: sentence.translit })
          : speak(item.lemma, lang.ttsCode, { audioId: item.id, code: lang.code, translit: item.translit }))}
        modelUrl={isSentence ? null : recordingUrl(item.id)}
      />
    </React.Suspense>
  );

  const PlayButton = ({ label = "Listen" }) => (
    <button className="xchg-play" onClick={playModel} aria-label={label}>
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
        <path d="M15.5 8.5a5 5 0 0 1 0 7" />
      </svg>
    </button>
  );

  return (
    <Container style={{ maxWidth: 520, paddingTop: 28, paddingBottom: 60 }}>
      <div style={{ textAlign: "center" }}>
        <div className="eyebrow" style={{ color: "var(--accent-text)" }}>{eyebrow}</div>
        <div className="speak-level" data-testid="speak-level" data-mode={mode}>
          Speaking level {lvl.level} · {lvl.name}
          {lvl.next && <span> — {lvl.toNext} more good {lvl.toNext === 1 ? "try" : "tries"} to unlock {lvl.next.name}</span>}
        </div>

        {mode === SPEAK_MODE.RECALL && (
          <div style={{ fontFamily: '"Fraunces", Georgia, serif', fontSize: 27, fontWeight: 600, color: "var(--ink)", margin: "10px 0 0", lineHeight: 1.25 }}>
            How do you say “{item.translation}”?
          </div>
        )}

        {mode === SPEAK_MODE.ECHO && (
          <div className="speak-model" data-testid="speak-model">
            <div className="speak-model-native" dir={lang.rtl ? "rtl" : "ltr"} lang={langCode} style={nativeFont}>{item.lemma}</div>
            {item.translit && <div className="speak-model-tl">{item.translit}</div>}
            <div className="speak-model-en">“{item.translation}”</div>
            <PlayButton label="Hear it again" />
          </div>
        )}

        {mode === SPEAK_MODE.SHADOW && isSentence && (
          <div className="speak-model" data-testid="speak-model">
            <div className="speak-model-native speak-model-sentence" dir={lang.rtl ? "rtl" : "ltr"} lang={langCode} style={nativeFont}>{sentence.native}</div>
            {sentence.translit && <div className="speak-model-tl">{sentence.translit}</div>}
            <div className="speak-model-en">“{sentence.translation}”</div>
            <PlayButton label="Hear the sentence again" />
          </div>
        )}

        {mode === SPEAK_MODE.SENTENCE && isSentence && (
          <>
            <div style={{ fontFamily: '"Fraunces", Georgia, serif', fontSize: 24, fontWeight: 600, color: "var(--ink)", margin: "10px 0 0", lineHeight: 1.3 }} data-testid="speak-meaning">
              “{sentence.translation}”
            </div>
            {!result && (
              <div className="speak-hint" data-testid="speak-hint">
                Use <strong dir={lang.rtl ? "rtl" : "ltr"} lang={langCode} style={nativeFont}>{item.lemma}</strong>
                {item.translit ? <> ({item.translit})</> : null} — “{item.translation}”
              </div>
            )}
          </>
        )}

        {!result && hint && (
          <div style={{ fontSize: 12.5, color: "var(--text-mute)", marginTop: 10, lineHeight: 1.5 }}>{hint}</div>
        )}
      </div>

      {!result ? (
        <div className="pad">
          {typedFallbackOnly ? (
            <div className="type-pad">
              <div style={{ fontSize: 14, color: "var(--text-dim)", textAlign: "center", lineHeight: 1.5, marginBottom: 10 }} data-testid="speak-on-trust">
                {canRecord
                  ? "This browser can't check speech, so say it out loud, then carry on. Record yourself to hear how close you are."
                  : "No microphone here — say it out loud anyway, then carry on. Your mouth learns it even when nobody's listening."}
              </div>
              {canRecord && compare}
              <button className="type-submit" onClick={() => onDone(null)} style={canRecord ? { marginTop: 12 } : undefined}>I said it</button>
              <button className="quiet-link" onClick={onSkip}>skip this one</button>
            </div>
          ) : !typing ? (
            <>
              <button
                className={`mic mic-${state}`}
                onClick={state === "listening" ? () => { try { handle.current?.stop(); } catch {} setState("idle"); } : listen}
                disabled={state === "judging"}
                aria-label={state === "listening" ? "Stop" : "Speak"}
              >
                <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
                  <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
                  <line x1="12" x2="12" y1="19" y2="22" />
                </svg>
              </button>
              <div className="mic-state">
                {state === "listening"
                  ? heard ? `“${heard}”` : "Listening…"
                  : state === "judging" ? "One moment…" : "Tap, then say it"}
              </div>
              {error && <div className="mic-error">{error}</div>}
              {!imitation && <button className="quiet-link" onClick={() => setTyping(true)}>or type it</button>}
              <button className="quiet-link" onClick={onSkip} style={{ marginTop: 4 }}>
                skip this one
              </button>
            </>
          ) : (
            <div className="type-pad">
              <input
                className="type-input"
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter" && typed.trim()) grade([typed]); }}
                placeholder={isSentence ? "Type the sentence…" : isNonLatin ? "Type it in either script…" : "Type the word…"}
                aria-label={isSentence ? "Type the sentence" : isNonLatin ? "Type it in either script" : "Type the word"}
                autoComplete="off" autoCorrect="off" spellCheck={false}
              />
              <button className="type-submit" disabled={!typed.trim()} onClick={() => grade([typed])}>
                Check
              </button>
              <button className="quiet-link" onClick={onSkip}>skip this one</button>
            </div>
          )}
        </div>
      ) : (
        <div className={`verdict verdict-${result.band}`} style={{ marginTop: 22 }} data-testid="speak-verdict">
          <div className="verdict-head">
            <span className="verdict-word">
              {result.band === BAND.GOT ? "Got it" : result.band === BAND.CLOSE ? "Close" : "Not yet"}
            </span>
            <span className="verdict-score">{displayScore(result)}%</span>
          </div>
          <div className="verdict-feedback">{result.feedback}</div>

          <div className="verdict-answer">
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="eyebrow">{isSentence ? "The sentence" : "The word"}</div>
              <div className="verdict-native" dir={lang.rtl ? "rtl" : "ltr"} lang={langCode} style={nativeFont}>{isSentence ? sentence.native : item.lemma}</div>
              <div className="verdict-tl">{isSentence ? sentence.translit : item.translit}</div>
              {!isSentence && item.pronunciation && <div className="verdict-pron">say it like: {item.pronunciation}</div>}
            </div>
            <PlayButton />
          </div>

          {compare}

          {levelUp && (
            <div className="speak-levelup" role="status" data-testid="speak-levelup">
              Speaking level {levelUp.level} · {levelUp.name} — from now on you'll {levelUp.can}.
            </div>
          )}

          <div className="verdict-actions">
            <button className="station-go" onClick={() => onDone(result.band)}>Continue</button>
            {result.band === BAND.MISS && (
              <button className="station-speak" onClick={() => { setResult(null); settled.current = false; }}>
                Try again
              </button>
            )}
          </div>
        </div>
      )}
    </Container>
  );
}
