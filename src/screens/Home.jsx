// =============================================================================
// HOME (v58) — "one action per screen".
//
// v57 gave Zaban a coach; v58 gives it calm. The screen is four quiet blocks:
//
//   1. Greeting + one coach sentence (typed, state-driven — no card, no box)
//   2. UP NEXT — the single hero action. The coach picks ONE thing using a
//      strict priority: milestone exam → review backlog → sentence drop →
//      current lesson. Big serif title, daily-goal ring, one big button.
//   3. A slim stat strip — streak · level · today's XP. Retention mechanics
//      visible at a glance, never shouting.
//   4. Your path — the compact journey (real-life goals + chapter exams).
//
// Everything else (flashcards, grammar, letters, big exam, focus picker,
// words) lives behind the Practice tab. Premium comes from restraint:
// whitespace, hairline borders, one serif headline, almost no emoji.
// =============================================================================

import React, { useState, useEffect, useMemo, useRef } from "react";
import { TopBar, Container, Icon } from "../ui/primitives.jsx";
import { KeepSafeNote } from "../ui/KeepSafe.jsx";
import { LANGUAGES, scriptFont, isNonLatinScript } from "../data/registry.js";
// The journey content (every language's exchanges) loads with Home rather
// than in the first download; the map's grouping helpers are small and eager.
import { reachedOf } from "../data/journeyChapters.js";
import { getCharacter } from "../data/characters.js";
import { GuideSays, useGuideVoice } from "../ui/GuideMark.jsx";
import { splitSkill, firstSentences } from "../ui/textShape.js";
import { comebackLine } from "../engine/guideLines.js";
import { JourneyMap } from "./JourneyMap.jsx";

// Zaban — the course panel (structure, skills, focus) loads after Home paints.
const CoursePanel = React.lazy(() => import("./CoursePanel.jsx").then((m) => ({ default: m.CoursePanel })));
// v103 — these two used to be `getConversations` from conversations.js (75KB
// of source) and `PASSAGES` from passages.js (29KB), imported into the eager
// bundle so that one line below could ask whether either had anything in it.
// The screens that show that content are both lazy; only the availability
// question was holding 104KB in the payload every learner downloads before
// their first word. contentIndex.js is the answer to that question and nothing
// else, and it is generated, so it cannot drift from the libraries it counts.
import { hasConversations, hasPassages, hasCulture, hasSentencePatterns, patternSkillForDrop, MISSION_COUNT } from "../data/contentIndex.js";
import { isRecognitionSupported } from "../audio/speech.js";
import { getLevel } from "../engine/gamification.js";
import { speakingLevel } from "../engine/speaking.js";
import { organisePractice, markVisited } from "../engine/explore.js";
import { computeFluency } from "../engine/fluency.js";
import { hasDialectData, regionLabel } from "../data/dialects.js";
import { LEARNING_GOALS, getGoal } from "../data/goals.js";
import {
  UNITS_PER_CHAPTER, computeUnlocks, isChapterExamAvailable,
  hasPassedChapter, chapterOfUnitIndex, chapterVocabIds,
} from "../data/chapters.js";
import { hasScriptCourse, scriptStops, hasPassedScript, hasAttemptedScript } from "../data/scriptCourse.js";
import {
  todayKey, weakestWords, nextMilestone, coachLine, daypart,
  goalLabel, estMinutes, isOwned, unitToMakeYours,
} from "../engine/coach.js";

// =============================================================================
// HOME
// =============================================================================

// v60 — SceneBand: the language's cultural place, embedded as a living hero.
// Random scene pick per visit + slow Ken Burns drift (alive, never static).
// Loads /scenes/{code}-{1..3}.jpg; falls back to -1, then hides entirely —
// languages without images keep the clean minimal layout.
//
// v78: `public/scenes/` does not exist and never has. Every home render fired
// two image requests that 404'd before the band hid itself — wasted round trips
// on the critical path, and 404s in the console of anyone who opened dev tools.
// The component is kept, because the idea is good and the images may yet be
// made, but it now checks whether the file is there before rendering anything,
// and stays silent when it isn't.
//
// v107: "checks whether the file is there" was itself a request for the file —
// an Image() probe that 404'd, twice, on every cold visit to Home in every
// language, and put two red "Failed to load resource" lines in the console
// (verify-browser has been failing on them). The directory still doesn't
// exist, so the honest check is a list of what does: add a language's code
// and how many scenes it has here when the images are added to
// public/scenes/{code}-{n}.jpg, and nothing is requested until then.
const SCENES = {}; // e.g. { ur: 3 }
const sceneCache = new Map(); // code → Promise<string|null>

function findScene(code) {
  if (!SCENES[code]) return Promise.resolve(null);
  if (sceneCache.has(code)) return sceneCache.get(code);
  const p = new Promise((resolve) => {
    const idx = 1 + Math.floor(Math.random() * SCENES[code]);
    const tryLoad = (n, fallback) => {
      const img = new Image();
      img.onload = () => resolve(`/scenes/${code}-${n}.jpg`);
      img.onerror = () => (fallback ? tryLoad(1, false) : resolve(null));
      img.src = `/scenes/${code}-${n}.jpg`;
    };
    tryLoad(idx, idx !== 1);
  });
  sceneCache.set(code, p);
  return p;
}

function SceneBand({ code, name }) {
  const [src, setSrc] = useState(null);
  const kb = useMemo(() => (Math.random() < 0.5 ? "kb-a" : "kb-b"), []);

  useEffect(() => {
    let live = true;
    findScene(code).then((s) => { if (live) setSrc(s); });
    return () => { live = false; };
  }, [code]);

  if (!src) return null;
  return (
    <div className={`scene-band ${kb}`}>
      <img src={src} alt="" width="880" height="344" />
      <div className="scene-veil" />
      <div className="scene-cap">{name}</div>
    </div>
  );
}


// ---------------------------------------------------------------------------
// v65 SMART LAYER — reads signals the app already tracks (no AI backend, no
// API cost, no latency, and it can never invent a wrong statistic). Every
// number shown to the learner comes from their real progress data.
// ---------------------------------------------------------------------------
function useLearnerSignals(appState, stats, langCode) {
  return useMemo(() => {
    const today = new Date().toDateString();
    const last = appState?.lastStudyDate || null;
    // Days since last study (0 = today, 1 = yesterday, …)
    let daysIdle = 0;
    if (last && last !== today) {
      const diff = Math.floor((Date.now() - new Date(last).getTime()) / 86400000);
      daysIdle = Math.max(1, isNaN(diff) ? 1 : diff);
    }
    // Recent accuracy from the last few sessions (if recorded)
    const sessions = Array.isArray(appState?.sessions) ? appState.sessions.slice(-5) : [];
    const withAcc = sessions.filter((x) => typeof x?.accuracy === "number");
    const recentAccuracy = withAcc.length
      ? withAcc.reduce((a, b) => a + b.accuracy, 0) / withAcc.length
      : null;
    const lessonsDone = appState?.lessonsCompleted?.[langCode] || 0;
    return {
      daysIdle,
      isComeback: daysIdle >= 2,
      isFirstEver: lessonsDone === 0,
      recentAccuracy,          // 0–1 or null when unknown
      struggling: recentAccuracy !== null && recentAccuracy < 0.6,
      confident: recentAccuracy !== null && recentAccuracy >= 0.9,
      streak: appState?.streak || 0,
      due: stats?.due || 0,
    };
  }, [appState, stats, langCode]);
}

// Context-aware phrasing. A written pool chosen by real signals — same warmth
// as generated copy, but deterministic and honest.
function adaptCopy(plan, sig) {
  if (!plan) return plan;
  const p = { ...plan };
  if (sig.isComeback && (p.kind === "review" || p.kind === "lesson")) {
    p.eyebrow = "Welcome back";
    p.title = sig.due > 0
      ? `Quick comeback — bring back ${sig.due} words`
      : "Quick comeback session";
    // v120: the guide's greeting says how long it's been; this says what to do.
    p.sub = p.kind === "review"
      ? "The words that faded first — two minutes, and you're back where you were."
      : "A short one picks the thread back up.";
    p.mins = Math.min(p.mins || 3, 2);
  } else if (p.kind === "review" && sig.struggling) {
    p.eyebrow = "Shore up";
    p.sub = "These are the ones slipping — a few minutes here pays off more than new words.";
  } else if (p.kind === "lesson" && sig.confident) {
    p.eyebrow = "You're on a roll";
    p.sub = p.sub || "";
    p.sub = "Recent recall has been strong — good moment to take on new ground.";
  } else if (p.kind === "lesson" && sig.isFirstEver) {
    p.eyebrow = "Start here";
    p.sub = "Your first few words — we'll quiz them gently until they stick.";
  }
  return p;
}

// v118: the hero's button says what it opens. Only a lesson is "Continue"
// (or "Keep going" once the day's goal is met): a test, a review or a round of
// letters is named, so nobody taps "Keep going" and lands in a test.
export function heroVerb(kind, goalMet) {
  switch (kind) {
    case "script": return "Take the reading test";
    case "script-learn": return "Learn these letters";
    case "place": return "Find my level";
    case "second": return "Start the second pass";
    case "exam": return "Take the exam";
    case "review": return "Review them";
    case "recall": return "Write them from memory";
    case "lab": return "Build the sentence";
    default: return goalMet ? "Keep going" : "Continue";
  }
}

export function Home({ engine, pack, stats, appState, setAppState, onNavigate, onPickLanguage, profile, aiReady = null }) {
  // v121: false only when the deployment has said the AI isn't set up.
  const aiOff = aiReady === false;
  const lang = LANGUAGES[pack.code];
  const [unitProgress, setUnitProgress] = useState([]);
  const [loadingUnits, setLoadingUnits] = useState(true);
  const [weakList, setWeakList] = useState([]);
  // Zaban — the journey content and the structured course, both loaded here.
  const [journey, setJourney] = useState(null);
  const [course, setCourse] = useState(null);

  useEffect(() => {
    let live = true;
    import("../data/journey.js")
      .then((m) => { if (live) setJourney(m); })
      .catch(() => { if (live) setJourney({ hasJourney: () => false, getStops: () => [], getChapterTitle: () => null }); });
    return () => { live = false; };
  }, []);

  // The course (curriculum.js), what's been done in it, and the next lesson.
  // Recomputed when stats change, i.e. after every lesson.
  useEffect(() => {
    let live = true;
    Promise.all([import("../engine/guided.js"), import("../engine/curriculum.js"), engine.getCourseState(), engine.getProgress(), import("../engine/adapt.js")])
      .then(async ([g, c, state, progress, a]) => {
        const full = await g.loadCourse(pack);
        if (!live) return;
        const next = c.nextLesson(full, state, progress);
        const standing = c.moduleStanding(full, state, progress);
        // v117 (adapt.js): the lesson just finished didn't come from memory —
        // a second pass on its words comes before the next lesson. And whether
        // there is a level to find at all (a chapter big enough to probe).
        const second = a.secondPass(full, state, progress);
        const canPlace = a.placementStages(pack).length > 0;
        setCourse({ full, state, progress, next, standing, second, canPlace });
      })
      .catch((e) => {
        console.warn("course unavailable:", e);
        if (live) setCourse({ failed: true, state: { exchanges: {} } });
      });
    return () => { live = false; };
  }, [engine, stats, pack]);

  // Character intro bookkeeping — the guide introduces itself once.
  useEffect(() => {
    const met = appState.metCharacters || [];
    if (getCharacter(pack.code) && !met.includes(pack.code)) {
      const t = setTimeout(() => {
        setAppState((s) => ({
          ...s,
          metCharacters: [...(s.metCharacters || []), pack.code],
        }));
      }, 5000);
      return () => clearTimeout(t);
    }
  }, [pack.code]);

  const todayXp = useMemo(() => {
    const today = todayKey();
    return (appState.sessions || [])
      .filter((s) => new Date(s.ts).toDateString() === today && s.language === pack.code)
      .reduce((sum, s) => sum + (s.xp || 0), 0);
  }, [appState.sessions, pack.code]);

  useEffect(() => {
    let cancelled = false;
    engine.getUnitProgress().then((up) => {
      if (cancelled) return;
      const unlocks = computeUnlocks(up, appState, pack.code);
      setUnitProgress(up.map((u, i) => ({ ...u, unlocked: unlocks[i] })));
      setLoadingUnits(false);
    });
    return () => { cancelled = true; };
  }, [engine, stats, appState, pack.code]);

  useEffect(() => {
    let cancelled = false;
    engine.getProgress().then((progress) => {
      if (cancelled) return;
      setWeakList(weakestWords(pack.vocab || [], progress, 3));
    });
    return () => { cancelled = true; };
  }, [engine, stats, pack.code]);

  const currentUnit = unitProgress.find((u) => u.unlocked && u.pct < 1) || unitProgress[0];

  // ---------------------------------------------------------------------------
  // THE one next action — strict priority, no competing cards.
  // ---------------------------------------------------------------------------
  const nextAction = useMemo(() => {
    const done = appState?.lessonsCompleted?.[pack.code] || 0;

    // 0. CHAPTER 0 — can they read the script at all? (v99)
    //
    // Ahead of everything else, and only at the very start: the first lessons
    // put the language in its own script in front of someone we have never
    // asked whether they can read it. Offered for the first two lessons and
    // then it stops nagging — a learner who has decided to muddle through with
    // romanisation is allowed to, and Chapter 0 stays on the route for
    // whenever they change their mind.
    // v118 — WHAT SIGN-UP WAS TOLD (screens.jsx Onboarding). Someone who said
    // they can't read the script isn't tested on it first — two minutes spent
    // failing — they start lesson 1 with romanisation, and the letters course
    // is offered on that card. Someone who understands the language when they
    // hear it is offered Find your level before lesson 1.
    const start = appState?.startingPoint?.[pack.code] || null;
    const startedNew = start?.reads === "no";
    const placeFirst = !!start && (start.hears === "some" || start.hears === "lots") && !appState?.placementDone?.[pack.code];
    // The course's next lesson when it has loaded; a plain lesson until then.
    const firstLesson = () => (course?.next
      ? onNavigate("lesson", { mode: "guided", filter: { lesson: course.next.lesson.id } })
      : onNavigate("lesson", { mode: "smart" }));
    // v118 — FIND YOUR LEVEL FIRST, for someone who said they understand the
    // language: ahead of the reading test too (its questions show romanisation,
    // so it needs no reading), because a heritage speaker's first question is
    // "where do I start", not "can I read". Once: finishing it, or choosing
    // the beginning, records it. Shown while the course is still loading
    // (canPlace is only false for a language with no chapter big enough to
    // test), so the card doesn't change under the learner's thumb.
    if (placeFirst && done === 0 && course?.canPlace !== false && !course?.failed) {
      return {
        kind: "place",
        eyebrow: "Before your first lesson",
        title: `Find where to start in ${lang.name}`,
        sub: start.hears === "lots"
          ? "You said you can hold a conversation. A few questions per chapter move you past what you already know."
          : "You said you understand some when you hear it. A few questions per chapter move you past what you already know.",
        mins: 3,
        go: () => onNavigate("placement"),
        alt: {
          label: "or start at the very beginning",
          go: () => {
            setAppState((s) => ({ ...s, placementDone: { ...(s.placementDone || {}), [pack.code]: Date.now() } }));
            firstLesson();
          },
        },
      };
    }

    if (hasScriptCourse(pack) && !hasPassedScript(appState, pack.code) && done < 2 && !startedNew) {
      // v107: tried the test and didn't pass — the next step is learning to
      // read, one stop at a time, not the same test again. And a way into
      // Chapter 1 with romanisation, for whoever would rather start there.
      if (hasAttemptedScript(appState, pack.code)) {
        const stopsAll = scriptStops(pack);
        let visited = {};
        try { visited = (JSON.parse(localStorage.getItem("alphabet_progress") || "{}"))[pack.code] || {}; } catch {}
        const next = stopsAll.find((s) => !visited[s.id]);
        const doneStops = stopsAll.filter((s) => visited[s.id]).length;
        const skip = { label: "or start Chapter 1 with romanisation", go: firstLesson };
        if (next) {
          return {
            kind: "script-learn",
            eyebrow: `Chapter 0 · learning to read · ${doneStops} of ${stopsAll.length}`,
            title: next.title,
            sub: next.sub,
            mins: 3,
            go: () => onNavigate("alphabet", { lesson: next.id }),
            alt: skip,
          };
        }
        return {
          kind: "script",
          eyebrow: "Chapter 0 · all the letters done",
          title: `Try the ${lang.name} reading test again`,
          sub: "You've been through every stop. Two minutes — see how much of it reads now.",
          mins: 2,
          go: () => onNavigate("scriptexam"),
          alt: skip,
        };
      }
      return {
        kind: "script",
        eyebrow: "Chapter 0 · before words",
        title: `Can you read ${lang.name}?`,
        sub: "Two minutes. Pass and you skip straight to the lessons; don't and we'll teach you the script first.",
        mins: 2,
        go: () => onNavigate("scriptexam"),
        // v118: the first lesson is always one tap away.
        alt: { label: "or start the first lesson now, with romanisation", go: firstLesson },
      };
    }

    // 0b. v117 — SECOND PASS (adapt.js). The lesson just finished went badly:
    // its words didn't come from memory. Ahead of an exam, a review or new
    // words, because all three assume those words; a short round on exactly
    // them is the step that helps. Offered once, and it can be declined.
    if (course?.second) {
      const { lesson: l, ids } = course.second;
      const n = ids.length;
      const onward = course.next && course.next.lesson.id !== l.id ? course.next.lesson : null;
      return {
        kind: "second",
        eyebrow: `Second pass · ${l.title}`,
        title: n === 1 ? "One word that didn't come from memory" : `${n} words that didn't come from memory`,
        sub: `A short round on just ${n === 1 ? "that one" : "those"}: look again, find ${n === 1 ? "it" : "them"}, then write ${n === 1 ? "it" : "them"}. Then on to the next lesson.`,
        mins: Math.max(2, Math.round((n * 2 + 1) / 3)),
        go: () => onNavigate("lesson", { mode: "second", filter: { lesson: l.id } }),
        alt: {
          label: onward ? "or go on to the next lesson" : "or leave these for review",
          go: async () => {
            try { await engine.saveSecondPass(l.id, { declined: true }); } catch {}
            if (onward) onNavigate("lesson", { mode: "guided", filter: { lesson: onward.id } });
            else setCourse((c) => (c ? { ...c, second: null } : c));
          },
        },
      };
    }

    // 1. Milestone exam due (every 3 lessons)
    const lastCleared = appState?.lastCheckpointAt?.[pack.code] ?? -1;
    if (done >= 3 && done % 3 === 0 && lastCleared !== done && (stats.learned || 0) >= 6) {
      const examSize = Math.min(15, Math.max(6, stats.learned));
      return {
        kind: "exam",
        eyebrow: "Milestone exam",
        title: `Prove your first ${done} lessons`,
        sub: `${examSize} questions — recall, listening, gaps. Pass it and you'll know it stuck.`,
        mins: estMinutes(examSize),
        go: () => onNavigate("lesson", { mode: "exam", sessionSize: examSize, milestone: done }),
      };
    }
    // 2. Review backlog
    if ((stats.due || 0) >= 4) {
      return {
        kind: "review",
        eyebrow: "Review",
        title: `Bring back ${stats.due} words`,
        sub: "Quick recall before they fade — this is where fluency is made.",
        mins: estMinutes(Math.min(stats.due, 8)),
        go: () => onNavigate("lesson", { mode: "due" }),
      };
    }
    // 2b. v113 — MAKE IT YOURS. A unit walked past whose words can't yet be
    // produced from memory. Before new words: these are half learned, and one
    // round of bringing them back is what turns "seen" into "can say".
    const recentModes = (appState.sessions || []).filter((x) => x.language === pack.code).map((x) => x.mode);
    const toOwn = unitToMakeYours(unitProgress, { currentUnitId: currentUnit?.id, recentModes });
    if (toOwn) {
      const left = (toOwn.learned || 0) - (toOwn.recalled || 0);
      return {
        kind: "recall",
        eyebrow: "Make it yours",
        title: goalLabel(toOwn),
        sub: `You've met these words, and ${left} of them haven't come from memory yet. Write them without options and they're yours.`,
        mins: estMinutes(Math.min(left, 8)),
        progress: { value: toOwn.recalled || 0, max: toOwn.total || 1, label: "from memory" },
        go: () => onNavigate("lesson", { mode: "recall", filter: { unit: toOwn.id } }),
      };
    }
    // 3. Sentence Lab drop earned
    if (hasSentencePatterns(pack.code)) {
      const dropsDone = appState?.sentenceDropsDone?.[pack.code] || 0;
      const nextDrop = dropsDone + 1;
      if (Math.floor(done / 2) >= nextDrop) {
        // v107: only the drop's title lives in the eager bundle (contentIndex);
        // the Sentence Lab screen loads the pattern itself from dropNumber.
        const skill = patternSkillForDrop(pack.code, nextDrop);
        if (skill) {
          return {
            kind: "lab",
            eyebrow: "Sentence Lab",
            // v119: "Subject + Verb (note: verb comes LAST in Urdu)" was the
            // whole title. The note is the useful part — it goes underneath.
            title: `Build: ${splitSkill(skill).head}`,
            sub: splitSkill(skill).note
              ? `${splitSkill(skill).note}. Built one piece at a time.`
              : "Construct a real sentence, one piece at a time.",
            mins: 2,
            go: () => onNavigate("sentencelab", { dropNumber: nextDrop }),
          };
        }
      }
    }
    // 4. The course's next structured lesson (curriculum.js): its module, its
    // title, what it will let you do. The unit lesson stays as the fallback
    // while the course loads or if it can't be built.
    if (course?.next) {
      const { module: m, lesson: l } = course.next;
      const st = course.standing?.[m.index];
      return {
        kind: "lesson",
        guided: true,
        eyebrow: `Module ${m.index + 1} · ${m.title}`,
        title: l.title,
        sub: l.objectives.find((o) => o.type !== "recognise")?.text || l.objectives[0]?.text || m.description,
        mins: Math.max(3, Math.round((l.items.length * 4 + 4) / 3)),
        progress: st ? { value: st.complete, max: st.total, noun: "lessons", label: "in this module" } : null,
        // A conversation task shows ITS exchange (Yoruba's Greetings has two).
        // v118: only above the lesson that PRACTISES the conversation. Shown
        // above a word lesson it promised what that lesson doesn't teach:
        // "assalam-o-alaikum / wa alaikum assalam" over a lesson of yes, no,
        // please and thank you.
        exchange: (() => {
          const ex = l.kind === "task" ? ((m.exchanges || []).find((e) => e.id === l.stop) || m.exchange) : null;
          return ex ? { they: ex.they, you: ex.you } : null;
        })(),
        go: () => onNavigate("lesson", { mode: "guided", filter: { lesson: l.id } }),
        // v117: someone opening the course's very first lesson may not be a
        // beginner. One line under the button, and only then.
        alt: startedNew && hasScriptCourse(pack) && !hasPassedScript(appState, pack.code) && done < 3
          ? { label: `or learn to read the ${lang.name} script first`, go: () => onNavigate("alphabet") }
          : !startedNew && !appState?.placementDone?.[pack.code] && done === 0 && m.index === 0 && l === m.lessons[0] && (stats.learned || 0) === 0 && course.canPlace
          ? { label: `Already know some ${lang.name}? Find your level`, go: () => onNavigate("placement") }
          : undefined,
      };
    }
    // 4b. The current unit lesson
    if (currentUnit) {
      return {
        kind: "lesson",
        eyebrow: "Next lesson",
        title: goalLabel(currentUnit),
        sub: currentUnit.description || "A few new words, quizzed until they stick.",
        mins: estMinutes(appState.sessionSize || 6),
        progress: { value: currentUnit.learned || 0, max: currentUnit.total || 1 },
        go: () => onNavigate("lesson", { mode: "unit", filter: { unit: currentUnit.id } }),
      };
    }
    return null;
  }, [appState, pack, pack.code, lang, stats, currentUnit, unitProgress, course]);

  // v65: adapt the chosen plan's wording to the learner's current situation.
  const signals = useLearnerSignals(appState, stats, pack.code);

  // v66 JOURNEY — capability stops for languages that have verified content.
  // Languages without it keep the existing unit path untouched.
  const stops = journey?.hasJourney(pack.code) ? journey.getStops(pack.code) : [];
  const reached = stops.length ? reachedOf(stops, unitProgress) : 0;
  const smartAction = useMemo(() => adaptCopy(nextAction, signals), [nextAction, signals]);

  // ---------------------------------------------------------------------------
  // The coach line
  // ---------------------------------------------------------------------------
  const character = getCharacter(pack.code);
  // v119: the guide talks. Tapping their face plays their own line in their
  // voice (the mouth moves while it plays); while the greeting is being
  // written out, the mouth moves too.
  const [talking, say] = useGuideVoice(pack.code, lang.ttsCode);
  const [typing, setTyping] = useState(true);
  const [heard, setHeard] = useState(false);
  async function sayHello() {
    const sig = character?.signature;
    if (!sig) return;
    setHeard(true);
    await say(sig.text, sig.translit);
  }
  // v119: whether the guide had been met when this visit began. Home records
  // the meeting after 5 seconds, and reading it live swapped the introduction
  // for another line mid-sentence while it was being read.
  const hasMet = useMemo(
    () => (appState.metCharacters || []).includes(pack.code),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pack.code]
  );
  const milestone = nextMilestone(appState, pack.code);
  const goalMet = todayXp >= (appState.dailyGoalXp || 35);
  const weakWord = weakList.length ? weakList[0].word : null;
  const line = character && !hasMet
    ? firstSentences(character.intro)
    : signals.isComeback
    ? comebackLine(signals.daysIdle)
    : coachLine({
        langName: lang.name,
        due: stats.due || 0,
        weakWord,
        streak: appState.streak || 0,
        milestone,
        planDoneCount: goalMet ? 4 : 0,
        planTotal: 4,
      });

  const lv = getLevel(appState.totalXp || 0);
  const dailyPct = Math.min(1, todayXp / (appState.dailyGoalXp || 35));

  // v70: tied to the unit they're actually on, so the note is contextual rather
  // than trivia — etiquette for the greetings unit, register for pronouns, etc.
  //
  // v107: loaded on demand. culture.js is every language's notes — 68KB of
  // source — and Home shows one of them, well below the fold. It used to be in
  // the bundle every learner downloads before their first word.
  const [cultureNote, setCultureNote] = useState(null);
  const [cultureLib, setCultureLib] = useState(null);
  useEffect(() => {
    if (!hasCulture(pack.code)) { setCultureNote(null); return; }
    let live = true;
    import("../data/culture.js").then((m) => {
      if (!live) return;
      setCultureLib(m);
      setCultureNote(m.cultureOfTheDay(pack.code, { unit: currentUnit?.id, category: currentUnit?.title }));
    }).catch(() => {});
    return () => { live = false; };
  }, [pack.code, currentUnit?.id, currentUnit?.title]);

  return (
    <div className="home-wash">
      <TopBar
        streak={appState.streak}
        gems={appState.gems}
        hearts={appState.hearts}
        totalXp={appState.totalXp}
        premium={appState.isPremium}
        currentLang={pack.code}
        onPickLanguage={onPickLanguage}
      />
      <Container className="home-container">

        <SceneBand code={pack.code} name={lang.name} />

        <div className="home-cols">
        <div>

        {/* ===== 1 · GREETING + COACH LINE =====
            v78: this block was 291px — a 30px two-line headline, a typewriter
            line, a byline and a name field — which pushed the one thing on this
            screen you can actually press below the fold on a phone. It's now a
            single compact row. The headline earns its place at the top of a
            marketing page; on the screen you open every day to do a lesson, the
            lesson is what should be visible. */}
        {/* v119: the guide, drawn, saying hello in a speech bubble. The seal
            that was here — an initial in a ring — said nothing to anyone who
            can't read the script yet. */}
        {character ? (
          <GuideSays
            code={pack.code}
            size={56}
            mood={heard && !talking ? "happy" : "idle"}
            // Typing only counts while the typed line is showing: tapping the
            // face mid-greeting replaces it, and its "done" never comes.
            speaking={talking || (typing && !heard)}
            onFace={sayHello}
            faceLabel={`Hear ${character.name} say “${character.signature?.en || "hello"}”`}
            testid="home-guide"
            className="home-guide"
          >
            <div className="guide-bubble-who">
              {daypart()}{appState.userName ? `, ${appState.userName}` : ""} · {character.name}, {character.city}
            </div>
            {heard && character.signature ? (
              <div data-testid="home-guide-said">
                <div className="guide-bubble-said" dir={lang.rtl ? "rtl" : "ltr"} lang={pack.code} style={{ fontFamily: scriptFont(pack.code) }}>
                  {character.signature.text}
                </div>
                <div className="guide-bubble-gloss">
                  {isNonLatinScript(pack.code) && character.signature.translit ? <>{character.signature.translit} · </> : null}
                  “{character.signature.en}”
                </div>
              </div>
            ) : (
              <Typewriter key={line} text={line} onDone={() => setTyping(false)} onStart={() => setTyping(true)} style={{
                fontSize: 14.5, color: "var(--text-dim)", lineHeight: 1.45, minHeight: 21,
              }} />
            )}
          </GuideSays>
        ) : (
          <div className="home-greet">
            <div className="eyebrow" style={{ marginBottom: 2 }}>
              {daypart()}{appState.userName ? `, ${appState.userName}` : ""}
            </div>
          </div>
        )}
        {!appState.userName && (
          <NameCapture onSave={(n) => setAppState((s) => ({ ...s, userName: n }))} />
        )}

        {/* ===== 2 · UP NEXT — the one action ===== */}
        {/* v120: the comeback nudge (v65) was a banner of its own, saying what
            the hero card said underneath it. The guide says it now, in the
            greeting (guideLines.comebackLine). */}

        {smartAction && (
          <div className="hero-premium">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 16 }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                {/* v118: the eyebrow always names the step. "Daily goal met"
                    used to replace it, and the button said "Keep going" — over
                    a reading test. The ring beside it says the goal is met. */}
                <div className="eyebrow" style={{ color: "var(--root)" }} data-testid="hero-eyebrow">
                  {smartAction.eyebrow}
                </div>
                <div style={{
                  fontFamily: '"Fraunces", Georgia, serif',
                  fontSize: 25, fontWeight: 600, marginTop: 6, lineHeight: 1.2, color: "var(--ink)",
                }}>
                  {smartAction.title}
                </div>
                <div style={{ fontSize: 14, color: "var(--text-dim)", marginTop: 8, lineHeight: 1.5 }}>
                  {smartAction.sub}
                </div>
              </div>
              <DailyRing pct={dailyPct} met={goalMet} today={todayXp} goal={appState.dailyGoalXp || 35} />
            </div>

            {/* v66: the conversation this stop unlocks — shown on lesson steps */}
            {(() => {
              // v118: only the conversation the next lesson actually practises.
              const ex = smartAction.kind === "lesson" ? smartAction.exchange : null;
              if (!ex) return null;
              return (
                <div className="exchange">
                  <div>
                    <div className="exchange-label">They say</div>
                    <div className="exchange-line" dir={lang.rtl ? "rtl" : "ltr"} lang={pack.code} style={{ fontFamily: scriptFont(pack.code) }}>{ex.they.text}</div>
                    <div className="exchange-en">{ex.they.translit} — {ex.they.en}</div>
                  </div>
                  <div>
                    <div className="exchange-label">You answer</div>
                    <div className="exchange-line" dir={lang.rtl ? "rtl" : "ltr"} lang={pack.code} style={{ fontFamily: scriptFont(pack.code) }}>{ex.you.text}</div>
                    <div className="exchange-en">{ex.you.translit} — {ex.you.en}</div>
                  </div>
                </div>
              );
            })()}

            {smartAction.progress && (
              <div style={{ marginTop: 16 }}>
                <div className="hairline-bar">
                  <div className="hairline-fill progress-fill" style={{ "--fill": `${Math.round((smartAction.progress.value / smartAction.progress.max) * 100)}%` }} />
                </div>
                <div style={{ fontSize: 12, color: "var(--text-mute)", marginTop: 6 }}>
                  {smartAction.progress.value} of {smartAction.progress.max} {smartAction.progress.noun || "words"}{smartAction.progress.label ? ` ${smartAction.progress.label}` : ""}
                </div>
              </div>
            )}

            <button className="btn-premium" data-testid="hero-go" onClick={smartAction.go}>
              {heroVerb(smartAction.kind, goalMet)} · ~{smartAction.mins} min
            </button>

            {smartAction.alt && (
              <button className="quiet-link" onClick={smartAction.alt.go}>
                {smartAction.alt.label}
              </button>
            )}

            {weakWord && smartAction.kind !== "review" && !smartAction.alt && (
              <button
                className="quiet-link"
                onClick={() => onNavigate("lesson", { mode: "weak", sessionSize: 4 })}
              >
                or a 2-minute fix for “{weakWord.translit || weakWord.lemma}”
              </button>
            )}
          </div>
        )}

        {/* v118: on iPhone in Safari, once there's progress to lose (ui/KeepSafe.jsx). */}
        <KeepSafeNote appState={appState} setAppState={setAppState} code={pack.code} />

        {/* ===== Zaban · YOUR COURSE — the structure, your skills, what to work on ===== */}
        {course && !course.failed && (
          <React.Suspense fallback={null}>
            <CoursePanel course={course} engine={engine} pack={pack} stats={stats} onNavigate={onNavigate} aiOff={aiOff} />
          </React.Suspense>
        )}

        {/* v121: the stat strip (days in a row · Level · XP today) is gone. The
            streak is in the top bar and today's XP in the ring on the lesson
            card; Level was one more way of counting, and lives on Profile. */}

        {/* ===== LEVEL 2 · WHERE AM I GOING — the route, as a map (v70) =====
            Moved directly under the hero in v85. It used to sit below the
            practice doors and the progress numbers, so "where am I in this
            language?" — the question a returning learner actually opens the app
            with — was three scrolls down, under things they had not asked for
            yet. The order of this page is now the order of the questions:
            what do I do now → where am I → what else can I practise → how am I
            doing overall. */}
        <h3 className="home-section-head">Your route</h3>

        {/* v99 — CHAPTER 0. The script course used to be a tile in "more ways to
            practise", below the fold, next to flashcards; the route opened on
            Introductions and handed the learner ഞാൻ on the assumption they
            could read it. For a heritage learner that assumption is often
            exactly backwards. It is the first thing on the route now, and it
            ends in an exam so anyone who already reads can prove it in two
            minutes and go straight to Chapter 1. */}
        <ScriptChapterZero
          pack={pack}
          lang={lang}
          appState={appState}
          onNavigate={onNavigate}
        />

        {loadingUnits || !journey || !course ? (
          <div style={{ textAlign: "center", padding: 40, color: "var(--text-dim)" }}>Loading…</div>
        ) : stops.length > 0 ? (
          <JourneyMap
            langCode={pack.code}
            lang={lang}
            stops={stops}
            reached={reached}
            unitProgress={unitProgress}
            appState={appState}
            pack={pack}
            onNavigate={onNavigate}
            exchanges={course.state?.exchanges || {}}
          />
        ) : (
          <div className="journey-row stagger">
            {unitProgress.map((unit, i) => {
              const rows = [
                <UnitNode
                  key={unit.id}
                  unit={unit}
                  index={i}
                  isCurrent={currentUnit?.id === unit.id}
                  onTap={() => unit.unlocked && onNavigate("lesson", { mode: "unit", filter: { unit: unit.id } })}
                  onTestOut={() => onNavigate("testout", { fromUnit: unit.id })}
                  onMakeYours={() => onNavigate("lesson", { mode: "recall", filter: { unit: unit.id } })}
                />,
              ];
              const isChapterEnd = (i + 1) % UNITS_PER_CHAPTER === 0;
              const chapterNum = chapterOfUnitIndex(i);
              const hasNextChapter = unitProgress.length > (i + 1);
              if (isChapterEnd && hasNextChapter) {
                const available = isChapterExamAvailable(unitProgress, chapterNum);
                const passed = hasPassedChapter(appState, pack.code, chapterNum);
                const vocabIds = chapterVocabIds(pack.vocab, chapterNum);
                const examSize = Math.min(10, Math.max(6, vocabIds.length));
                rows.push(
                  <ChapterExamCard
                    key={`exam-${chapterNum}`}
                    chapterNum={chapterNum}
                    available={available}
                    passed={passed}
                    onStart={() =>
                      onNavigate("lesson", {
                        mode: "chapter_exam",
                        chapter: chapterNum,
                        filter: { vocabIds },
                        sessionSize: examSize,
                      })
                    }
                  />
                );
              }
              return rows;
            })}
          </div>
        )}

        {/* ===== LEVEL 3 · WHAT ELSE CAN I PRACTISE =====
            These were scattered: the speaking door sat above the fluency
            numbers, the decode and skip-ahead doors were wedged between the
            route heading and the route itself. Individually each is a good
            card; at the same visual weight and in no particular order they
            competed with the one action the page is actually recommending.
            Grouped under a heading they read as a menu you consult when you
            want something else, which is what they are. */}
        <h3 className="home-section-head">Practise something real</h3>
        <div className="practise-grid">
        {/* v78 — the door to real life. Placed above the route, because for the
            audience this app is actually for, the message they can't read is a
            more urgent problem than lesson four. */}
        {/* v121: it reads the message with the AI — hidden while that's off. */}
        {!aiOff && <button className="skip-invite skip-invite-lead" onClick={() => onNavigate("decode")} data-testid="decode-invite">
          <span style={{ flex: 1, minWidth: 0 }}>
            <span className="speak-invite-title">Got a message you can't read?</span>
            <span className="speak-invite-sub">
              Paste any real {lang.name} — a text from family, a sign, a song.
              See what it says, and how much of it you already knew.
            </span>
          </span>
          <span className="speak-invite-arrow" aria-hidden="true">→</span>
        </button>}

        {/* ===== 3b · SPEAK IT — the app can finally listen (v70) ===== */}
        {(stats.learned || 0) >= 3 && (
          <button className="speak-invite" onClick={() => onNavigate("speak")}>
            <span className="speak-invite-icon" aria-hidden="true">
              <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
                <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
                <line x1="12" x2="12" y1="19" y2="22" />
              </svg>
            </span>
            <span style={{ flex: 1, minWidth: 0 }}>
              <span className="speak-invite-title">Say it out loud</span>
              <span className="speak-invite-sub">
                {isRecognitionSupported()
                  ? "I'll listen and tell you honestly — accents welcome"
                  : "Practise producing it from memory"}
              </span>
              {/* v110: the in-lesson speaking ladder, so the growth is visible. */}
              {(() => {
                const sl = speakingLevel(appState?.speaking?.[pack.code]?.passes || 0);
                return (
                  <span className="speak-invite-sub" data-testid="home-speaking-level" style={{ fontWeight: 700 }}>
                    Speaking level {sl.level} · {sl.name}{sl.next ? ` — ${sl.toNext} more to ${sl.next.name}` : " — top level"}
                  </span>
                );
              })()}
            </span>
            <span className="speak-invite-arrow" aria-hidden="true">→</span>
          </button>
        )}

        {/* v76 — the words that differ where they're going. Only shown when the
            language actually has dialect data, so it never appears as an empty
            promise. */}
        {hasDialectData(pack.vocab) && (
          <button className="skip-invite" onClick={() => onNavigate("dialect")}>
            <span style={{ flex: 1, minWidth: 0 }}>
              <span className="speak-invite-title">
                {profile?.region
                  ? `What they actually say in ${regionLabel(pack.code, profile.region)}`
                  : `${lang.name} isn't one language`}
              </span>
              <span className="speak-invite-sub">
                {profile?.region
                  ? "Drill the words that change — the ones that'd leave you stuck"
                  : "Pick the variety you're learning for and drill what differs"}
              </span>
            </span>
            <span className="speak-invite-arrow" aria-hidden="true">→</span>
          </button>
        )}

        {/* v75 — for anyone who already knows a chunk of this. Grinding "hello"
            when you grew up hearing the language is why people leave on day one. */}
        <button className="skip-invite" onClick={() => onNavigate("skipahead")}>
          <span style={{ flex: 1, minWidth: 0 }}>
            <span className="speak-invite-title">Already know some {lang.name}?</span>
            <span className="speak-invite-sub">Take a chapter test and skip straight past it</span>
          </span>
          <span className="speak-invite-arrow" aria-hidden="true">→</span>
        </button>

          <button className="skip-invite" onClick={() => onNavigate("hub")}>
            <span style={{ flex: 1, minWidth: 0 }}>
              <span className="speak-invite-title">Everything else</span>
              <span className="speak-invite-sub">Flashcards, reading, grammar, the alphabet course</span>
            </span>
            <span className="speak-invite-arrow" aria-hidden="true">→</span>
          </button>
        </div>

        {/* ===== LEVEL 4 · HOW AM I DOING OVERALL =====
            Last on purpose. Progress figures are what you check when you are
            already here and already learning; leading with them answers a
            question nobody arrived with. */}
        {!(aiOff && computeFluency(profile).overall === null) && <h3 className="home-section-head">How you're doing</h3>}
        {/* ===== 3c · WHERE YOU ACTUALLY ARE (v73) =====
            The fluency number and the missions entry, side by side. This is the
            answer to "no outcome": a figure that moves when you speak, and a list
            of conversations you can now get through. Both show the truth when
            there isn't one yet — a dash, not a flattering placeholder. */}
        {/* v121: a dash and "speak once and this starts" was one more empty
            counter on a new learner's Home. It appears once there's a number. */}
        <FluencyStrip profile={profile} lang={lang} onNavigate={onNavigate} aiOff={aiOff} />

        </div>

        <aside className="reach-rail">
          {/* v121: nothing to review and nothing yet to say — for someone who
              hasn't learned a word, this panel was two empty states. */}
          {(stats.learned || 0) > 0 && <ReachPanel
            stops={stops}
            reached={reached}
            // v118: "What you can already say" by the map's own rule — the
            // stop's words produced from memory AND its conversation
            // practised. It used to list every stop REACHED, so after one
            // lesson of yes/no/please it claimed "You can greet someone
            // properly — wa alaikum assalam", a phrase never taught.
            held={stops.filter((st, i) => i < reached && isOwned(unitProgress[st.unitIndex]) && !!course?.state?.exchanges?.[st.id])}
            chapterTitle={journey?.getChapterTitle(pack.code) || null}
            due={stats.due || 0}
            onReview={() => onNavigate("lesson", { mode: "due" })}
          />}

          {/* v70: one cultural note a day — the "why it's said that way" layer
              that a word list can't give you. Rotates daily, deterministic so
              it doesn't flicker between renders. */}
          {cultureNote && (
            <div className="culture-note" style={{ marginTop: 22 }}>
              <div className="culture-tag">{cultureLib?.tagLabel(cultureNote.tag)}</div>
              <div className="culture-title">{cultureNote.title}</div>
              <div className="culture-body">{cultureNote.body}</div>
            </div>
          )}
        </aside>
        </div>
      </Container>
    </div>
  );
}

// =============================================================================
// DAILY RING — the daily goal, drawn as a fine ring. Fills as XP comes in.
// =============================================================================
// v85 — "0% OF WHAT?"
//
// This showed a bare percentage in the corner of the hero card, next to a title
// like "Build: Subject + Verb". Every reasonable reading of that is wrong: it
// looks like 0% of the lesson, or 0% of the words remembered, or 0% of the
// chapter. It is the share of today's XP goal, and nothing on screen said so.
//
// A number nobody can interpret is worse than no number, and on a first session
// it is actively discouraging — a big fat 0% for someone who has done nothing
// wrong. It now shows the XP itself with the goal spelled out underneath, which
// is the same information and needs no decoding.
function DailyRing({ pct = 0, met = false, today = 0, goal = 0 }) {
  const R = 24, C = 2 * Math.PI * R;
  return (
    <div className="daily-ring">
      <svg
        width="60" height="60" viewBox="0 0 60 60" style={{ flexShrink: 0 }}
        role="img"
        aria-label={met ? `Daily goal met — ${today} XP` : `${today} of ${goal} XP today`}
      >
        <circle cx="30" cy="30" r={R} fill="none" stroke="var(--border)" strokeWidth="3.5" />
        <circle
          cx="30" cy="30" r={R} fill="none"
          stroke={met ? "var(--primary)" : "var(--root)"} strokeWidth="3.5"
          strokeLinecap="round" strokeDasharray={C}
          strokeDashoffset={C * (1 - pct)}
          transform="rotate(-90 30 30)"
          style={{ transition: "stroke-dashoffset 700ms cubic-bezier(0.16,1,0.3,1)" }}
        />
        <text x="30" y="36" textAnchor="middle" fill="var(--ink)" fontSize={met ? "17" : "16"} fontWeight="800">
          {met ? "✓" : today}
        </text>
      </svg>
      {/* v123: "today" — beside an exam card, a bare "of 35 XP" read as the exam's score. */}
      <span className="daily-ring-cap">{met ? "goal met" : <>of {goal} XP<br />today</>}</span>
    </div>
  );
}

// =============================================================================
// TYPEWRITER — the coach "thinks and types". Respects reduced motion.
// =============================================================================
function Typewriter({ text, style, onStart, onDone }) {
  const reduced = useMemo(
    () => typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches,
    []
  );
  const [shown, setShown] = useState(reduced ? text : "");
  // v119: the guide's mouth moves while the line is written out.
  const cb = useRef({ onStart, onDone });
  cb.current = { onStart, onDone };

  useEffect(() => {
    if (reduced) { setShown(text); cb.current.onDone?.(); return; }
    setShown("");
    cb.current.onStart?.();
    let i = 0;
    const id = setInterval(() => {
      i += 2;
      setShown(text.slice(0, i));
      if (i >= text.length) { clearInterval(id); cb.current.onDone?.(); }
    }, 24);
    return () => clearInterval(id);
  }, [text, reduced]);

  const typing = shown.length < text.length;
  return (
    <div style={style} aria-label={text}>
      {shown}
      {typing && <span className="type-caret" aria-hidden="true">▍</span>}
    </div>
  );
}

// =============================================================================
// NAME CAPTURE — one-time, inline
// =============================================================================
function NameCapture({ onSave }) {
  const [name, setName] = useState("");
  return (
    <div data-testid="name-capture" style={{
      display: "flex", gap: 8, alignItems: "center", marginTop: 4, marginBottom: 16,
      background: "var(--surface)", border: "1px solid var(--border)",
      borderRadius: 999, padding: "5px 6px 5px 16px", maxWidth: 380,
    }}>
      <span style={{ fontSize: 13, color: "var(--text-dim)", fontWeight: 600, whiteSpace: "nowrap" }}>
        What should I call you?
      </span>
      <input
        value={name}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter" && name.trim()) onSave(name.trim()); }}
        placeholder="Your name"
        aria-label="Your name"
        autoComplete="given-name"
        style={{
          flex: 1, minWidth: 60, border: "none", background: "transparent",
          fontSize: 14, fontWeight: 600, outline: "none", padding: "6px 0",
        }}
      />
      <button
        onClick={() => name.trim() && onSave(name.trim())}
        disabled={!name.trim()}
        style={{
          background: name.trim() ? "var(--ink-solid)" : "var(--surface-hi)",
          color: name.trim() ? "var(--ink-on)" : "var(--text-mute)",
          border: "none", borderRadius: 999, padding: "8px 16px",
          fontSize: 13, fontWeight: 700, cursor: name.trim() ? "pointer" : "default",
        }}
      >
        Save
      </button>
    </div>
  );
}

// =============================================================================
// PRACTICE HUB — everything else lives here. Also holds the focus picker.
// =============================================================================
export function PracticeHub({ pack, stats, appState, setAppState, onNavigate }) {
  const lang = LANGUAGES[pack.code];
  const [pickingFocus, setPickingFocus] = useState(false);

  // v111: every door says which section it belongs to and has a stable id, so
  // the tab can be grouped and remember what's been opened (engine/explore.js).
  // The comments on individual doors below are their history, kept.
  const learnedN = stats.learned || 0;
  const sl = speakingLevel(appState?.speaking?.[pack.code]?.passes || 0);
  const doors = [
    // v111: a whole session out loud, easy to hard, on words already known.
    ...(learnedN >= 3 ? [{ id: "speak-session", section: "speak", icon: "mic", title: "Speaking session", sub: `Six tasks out loud, easy to hard · level ${sl.level} ${sl.name}`, go: () => onNavigate("lesson", { mode: "speak" }), highlight: true }] : []),
    // v106: the one drill that needs neither eyes nor thumbs.
    { id: "listen", section: "speak", icon: "speaker", title: "Listen and repeat", sub: "Hands-free — hear it, say it, hear the meaning", go: () => onNavigate("listen") },
    ...(learnedN >= 3 ? [{ id: "speak-screen", section: "speak", icon: "chat", title: "Say whole conversations", sub: "Real exchanges, line by line — I'll listen", go: () => onNavigate("speak") }] : []),
    // v105: drill one topic by choice — the curriculum picks every other session.
    { id: "topics", section: "words", icon: "grid", title: "Practise a topic", sub: "Numbers, food, family — drill just one", go: () => onNavigate("topics") },
    // v109: a game — fast recall against a clock, with the misses turned into a lesson.
    { id: "rush", section: "words", icon: "bolt", title: "Word Rush", sub: appState?.gameBest?.[pack.code]?.["rush-meaning"] ? `60 seconds · your best is ${appState.gameBest[pack.code]["rush-meaning"]}` : "60 seconds — how many words can you match?", go: () => onNavigate("rush") },
    { id: "flashcards", section: "words", icon: "cards", title: "Flashcards", sub: "Flip through your words at your own pace", go: () => onNavigate("flashcards") },
    { id: "vocab", section: "words", icon: "list", title: "My words", sub: `${learnedN} learned · ${stats.mastered || 0} mastered`, go: () => onNavigate("vocab") },
    // v70: the mic moved to the bottom nav's Speak tab, so reading and
    // conversations — which used to live behind that tab — get a door here.
    // v79: reading gets its own door; connected text you can mostly
    // understand is the best-evidenced way anyone learns a language.
    // v83: the sentence stream is several times the passages in every
    // language, so it gets its own door rather than living behind the one
    // that runs out fastest.
    { id: "stream", section: "read", icon: "book", title: `${lang.name} you can read`, sub: "Real sentences, at exactly your level", go: () => onNavigate("stream"), highlight: learnedN >= 15 },
    { id: "grammar", section: "understand", icon: "compass", title: "Grammar", sub: `How ${lang.name} actually fits together`, go: () => onNavigate("grammar") },
  ];
  // v95/v107: only offer a door if there is something behind it — an honest
  // empty state is better than a crash, and not offering an empty room is
  // better than both.
  if (hasPassages(pack.code)) {
    doors.push({ id: "reading", section: "read", icon: "book", title: `Read some ${lang.name}`, sub: "Short pieces built only from words you've met", go: () => onNavigate("reading"), highlight: learnedN >= 10 });
  }
  if (hasConversations(pack.code) || hasPassages(pack.code)) {
    doors.push({ id: "conversations", section: "read", icon: "speaker", title: "Listen & follow", sub: "Scripted conversations, with subtitles", go: () => onNavigate("practice") });
  }
  if (pack.alphabet?.length > 0) {
    doors.push({ id: "alphabet", section: "understand", icon: "type", title: "Letters & sounds", sub: "Learn to read the script itself", go: () => onNavigate("alphabet") });
  }
  if (hasCulture(pack.code)) {
    doors.push({ id: "culture", section: "understand", icon: "globe", title: `Inside ${lang.name}`, sub: "Etiquette, register, and what natives notice", go: () => onNavigate("culture") });
  }
  if (learnedN >= 15) {
    doors.push({ id: "exam", section: "test", icon: "pen", title: "Big exam", sub: "Everything you know, tested every way", go: () => onNavigate("lesson", { mode: "exam", sessionSize: Math.min(25, learnedN) }) });
  }
  // v116 — the words this learner keeps missing, until they're put right.
  // Always there: the first miss can come in the first lesson.
  doors.push({ id: "mistakes", section: "words", icon: "pen", title: "Your mistakes", sub: "The words you keep missing, with the right answer — until they stick", go: () => onNavigate("mistakes") });
  if ((stats.due || 0) > 0) {
    doors.push({ id: "due", section: "review", icon: "refresh", title: `Review ${stats.due} due words`, sub: "Spaced repetition — keep them alive", go: () => onNavigate("lesson", { mode: "due" }), highlight: true });
  }
  const visited = appState?.doorsVisited?.[pack.code] || [];
  const practice = organisePractice(doors, visited);
  const open = (d) => {
    try { setAppState((st) => markVisited(st, pack.code, d.id)); } catch {}
    d.go();
  };

  const lessonsDone = appState?.lessonsCompleted?.[pack.code] || 0;
  const currentGoal = getGoal(appState?.learningGoal?.[pack.code]);

  return (
    <Container style={{ maxWidth: 560 }}>
      <h2 style={{ fontSize: 26, marginTop: 12, marginBottom: 4 }}>Practice</h2>
      <p style={{ color: "var(--text-dim)", marginBottom: 20, fontSize: 14 }}>
        Every drill in one place. Dip in wherever you like — none of this is graded.
      </p>

      {/* Focus — moved here from Home (v58) so the home stays a single action */}
      {lessonsDone >= 2 && (
        pickingFocus || !currentGoal ? (
          <div style={{ marginBottom: 14 }}>
            <PathChooser
              onPick={(goalId) => {
                setAppState((s) => ({ ...s, learningGoal: { ...(s.learningGoal || {}), [pack.code]: goalId } }));
                setPickingFocus(false);
              }}
            />
          </div>
        ) : (
          <div style={{
            background: "var(--surface)", borderRadius: "var(--radius-lg)", padding: 14,
            border: "1px solid var(--border)", display: "flex", alignItems: "center", gap: 12, marginBottom: 14,
          }}>
            <div style={{ flex: 1 }}>
              <div className="eyebrow">Your focus</div>
              <div style={{ fontSize: 15, fontWeight: 800, color: "var(--text)" }}>{currentGoal.title}</div>
            </div>
            <button
              onClick={() => setPickingFocus(true)}
              style={{
                background: "var(--surface-hi)", border: "1px solid var(--border)",
                borderRadius: 8, padding: "6px 12px", color: "var(--text-dim)",
                fontSize: 13, fontWeight: 700, cursor: "pointer",
              }}
            >
              Change
            </button>
          </div>
        )
      )}

      {/* v111: how much of the tab they've explored, and one thing to try. */}
      {practice.total > 0 && (
        <div className="explore-head" data-testid="explore-head">
          <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, fontWeight: 700, color: "var(--text-dim)" }}>
            <span>You've tried {practice.explored} of {practice.total} ways to practise</span>
            <span>{Math.round((practice.explored / practice.total) * 100)}%</span>
          </div>
          <div className="enc-bar" style={{ marginTop: 6 }} aria-hidden="true">
            <span style={{ transform: `scaleX(${Math.max(3, Math.round((practice.explored / practice.total) * 100)) / 100})` }} />
          </div>
        </div>
      )}
      {practice.suggestion && (
        <button className="explore-next card-lift" data-testid="explore-next" onClick={() => open(practice.suggestion)}>
          <span className="eyebrow" style={{ color: "var(--accent-text)" }}>Try next</span>
          <span style={{ display: "flex", alignItems: "center", gap: 12, marginTop: 6 }}>
            <span style={{ color: "var(--accent-text)", display: "flex" }} aria-hidden="true"><Icon name={practice.suggestion.icon} size={22} /></span>
            <span style={{ flex: 1, minWidth: 0, textAlign: "left" }}>
              <span style={{ display: "block", fontSize: 16, fontWeight: 800, color: "var(--text)" }}>{practice.suggestion.title}</span>
              <span style={{ display: "block", fontSize: 13, color: "var(--text-dim)", marginTop: 2 }}>{practice.suggestion.sub}</span>
            </span>
            <span style={{ fontSize: 18, color: "var(--text-mute)" }} aria-hidden="true">→</span>
          </span>
        </button>
      )}

      {practice.sections.map((sec) => (
        <section key={sec.id} className="practice-section" data-section={sec.id}>
          <h3 className="practice-section-title">{sec.title}</h3>
          {sec.blurb && <p className="practice-section-blurb">{sec.blurb}</p>}
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {sec.doors.map((d) => (
              <button
                key={d.id}
                data-door={d.id}
                onClick={() => open(d)}
                className="card-lift"
                style={{
                  display: "flex", alignItems: "center", gap: 14, textAlign: "left",
                  background: "var(--surface)", borderRadius: "var(--radius-lg)",
                  border: d.highlight ? "2px solid var(--primary)" : "1px solid var(--border)",
                  padding: 16, cursor: "pointer", boxShadow: "var(--shadow-card)",
                }}
              >
                <div aria-hidden="true" style={{
                  width: 44, height: 44, borderRadius: 12, flexShrink: 0, color: "var(--accent-text)",
                  background: "var(--surface-hi)", display: "flex", alignItems: "center", justifyContent: "center",
                }}>
                  <Icon name={d.icon} size={20} />
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 16, fontWeight: 800, color: "var(--text)" }}>
                    {d.title}
                    {/* Only once they've opened something — before that, every door is new and the pill is noise. */}
                    {d.isNew && practice.explored > 0 && <span className="new-pill">Not tried yet</span>}
                  </div>
                  <div style={{ fontSize: 13, color: "var(--text-dim)", marginTop: 2 }}>{d.sub}</div>
                </div>
                <div style={{ fontSize: 18, color: "var(--text-mute)" }}>→</div>
              </button>
            ))}
          </div>
        </section>
      ))}
    </Container>
  );
}

// =============================================================================
// UNIT NODE — compact, quiet journey card (v58)
// =============================================================================


// v66 — "Your reach": the widening circle of conversations you can hold.
// Reads from real unit progress, so it can never overstate what someone knows.
// =============================================================================
// THE TODAY PANEL (v85, was ReachPanel)
//
// The review that prompted this said the right-hand column "feels almost like
// another website has been placed next to the dashboard", and that was fair.
// It held three unrelated things in no particular order: a list of phrases you
// can already say, a chapter counter, a review button, and — rendered
// separately, outside this component entirely — a card about pronunciation.
// Four pieces of information, no hierarchy, nothing tying them together.
//
// They are all about TODAY, so the panel now says so and orders them by what
// the learner can act on:
//
//   1. what is waiting for you    — the only thing here with a button
//   2. where you are              — one line, no ceremony
//   3. what you can already say   — the reward, and it reads as a reward when
//                                   it is not competing with the other two
//
// The pronunciation note stays outside the component (it rotates daily and has
// nothing to do with progress) but now sits under the same heading, so the
// column reads as one panel rather than as two.
// =============================================================================
export function ReachPanel({ stops = [], reached = 0, held = [], chapterTitle, due = 0, onReview }) {
  return (
    <div>
      <h3 className="eyebrow" style={{ margin: "0 0 12px" }}>Today</h3>

      {/* 1 — the one actionable thing in this column. */}
      {due > 0 ? (
        <button className="today-due" onClick={onReview}>
          <span className="today-due-n">{due}</span>
          <span style={{ minWidth: 0 }}>
            <span className="today-due-title">
              {due === 1 ? "word is ready to come back" : "words are ready to come back"}
            </span>
            <span className="today-due-sub">A few minutes keeps them yours</span>
          </span>
        </button>
      ) : (
        <div className="today-clear">
          Nothing waiting to be reviewed — you're clear.
        </div>
      )}

      {/* v121: "Chapter one · Meeting people · 0 of 12 stops" was the route's
          own count again, in different words, on the same screen. Gone. */}

      {/* 3 — what that work has bought them so far. */}
      {stops.length > 0 && (
        <>
          <div className="today-sub-head">
            {held.length === 0 ? "What you'll be able to say" : "What you can already say"}
          </div>
          {held.length === 0 ? (
            <div className="today-empty" data-testid="held-empty">
              A stop joins this list once you've written its words from memory and
              practised its conversation. It's the list you'll want to look at on a hard day.
            </div>
          ) : (
            <div className="today-held" data-testid="held-list">
              {held.map((st, i) => (
                <div key={st.id} className="today-held-row">
                  <span className="today-held-tick" aria-hidden="true">✓</span>
                  <div style={{ minWidth: 0 }}>
                    <div className="today-held-what">{st.done}</div>
                    <div className="today-held-say">{st.you.translit}</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

// v66 — the journey spine. Vertical, scrollable, and every stop states a
// CONVERSATION rather than a unit number. Chapter exams sit inline on the same
// line, and any units past the written stops still render as unit nodes, so
// nothing in the curriculum becomes unreachable.
// =============================================================================
// CHAPTER 0 — how this language is written, on the route, before introductions.
//
// Renders nothing at all for a Latin-script language: a Spanish learner can
// already read "hola", and a collapsed "Chapter 0 (not applicable)" row would be
// worse than absent. The gate is the pack's own alphabet data — see
// hasScriptCourse — so a language that gains letters gains the chapter.
//
// Once the reading exam is passed the whole chapter collapses to a single quiet
// line. It stays on the route rather than disappearing, because "I did that" is
// information, and because the letter lessons remain worth revisiting.
// =============================================================================
function ScriptChapterZero({ pack, lang, appState, onNavigate }) {
  // v107: after a failed attempt the letter lessons ARE the chapter, so they
  // start open, and the test stops being the first thing it says.
  const attempted = hasAttemptedScript(appState, pack.code);
  // v121: someone who told sign-up they can't read the script is led to the
  // letters, not offered "Already read it?" as the big button.
  const cantRead = appState?.startingPoint?.[pack.code]?.reads === "no";
  const [open, setOpen] = useState(attempted);
  if (!hasScriptCourse(pack)) return null;

  const passed = hasPassedScript(appState, pack.code);
  const stops = scriptStops(pack);

  // Which stops the learner has worked through, read from the alphabet screen's
  // own store rather than a second copy that could drift out of step with it.
  let visited = {};
  try { visited = (JSON.parse(localStorage.getItem("alphabet_progress") || "{}"))[pack.code] || {}; } catch {}
  const doneCount = stops.filter((s) => visited[s.id]).length;

  if (passed) {
    return (
      <div className="stop-row" style={{ marginBottom: 4 }}>
        <div className="stop-gutter">
          <div className="stop-dot stop-dot-done">✓</div>
          <div className="stop-line stop-line-done" />
        </div>
        <button
          onClick={() => onNavigate("alphabet")}
          style={{
            flex: 1, textAlign: "left", background: "none", border: "none",
            padding: "0 0 16px", cursor: "pointer", opacity: 0.72, minWidth: 0,
          }}
        >
          <div style={{ fontSize: 14.5, color: "var(--text)", lineHeight: 1.4 }}>
            Chapter 0 — you can read {lang.name}
          </div>
          <div style={{ fontSize: 12, color: "var(--text-mute)", marginTop: 3 }}>
            Reading test passed · the letters are still here if you want them
          </div>
        </button>
      </div>
    );
  }

  return (
    <div className="chapter-zero" style={{
      border: "1px solid var(--border)", borderRadius: 14, padding: 14,
      marginBottom: 16, background: "var(--surface)",
    }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12 }}>
        <div style={{ minWidth: 0 }}>
          {/* Just "Chapter 0" — the hero directly above already says
              "Chapter 0 · before words", and the same eyebrow twice on one
              screen reads as a rendering bug rather than emphasis. */}
          <div className="eyebrow" style={{ color: "var(--accent-text)" }}>Chapter 0</div>
          <div style={{ fontSize: 17, fontWeight: 800, marginTop: 4, lineHeight: 1.3 }}>
            How {lang.name} is written
          </div>
          <div style={{ fontSize: 13, color: "var(--text-dim)", marginTop: 6, lineHeight: 1.5 }}>
            The lessons ahead show you {lang.name} in {lang.name} script. This is where that stops being
            a wall — what kind of system it is, the letters, and the marks that turn letters into words.
          </div>
        </div>
        <div style={{ color: "var(--accent-text)", display: "flex" }} aria-hidden="true"><Icon name="type" size={26} /></div>
      </div>

      {/* The exam first, and said plainly. Someone who reads already should not
          have to scroll past six letter lessons to find the way out.
          v121: unless they've said they can't read it — then the letters come
          first, and the test is the small way out. */}
      {cantRead && !attempted ? (
        <>
          <button
            className="btn-premium"
            style={{ marginTop: 14 }}
            data-testid="script-learn-first"
            onClick={() => {
              const next = stops.find((st) => !visited[st.id]) || stops[0];
              onNavigate("alphabet", next ? { lesson: next.id } : undefined);
            }}
          >
            {doneCount ? `Carry on learning the letters · ${doneCount} of ${stops.length}` : `Learn to read it · ${stops.length} short step${stops.length === 1 ? "" : "s"}`}
          </button>
          <button className="quiet-link" style={{ display: "block", margin: "10px auto 0" }} data-testid="script-test-instead"
            onClick={() => onNavigate("scriptexam")}>
            Already read it? Take the 2-minute test
          </button>
        </>
      ) : (
        <button
          className="btn-premium"
          style={{ marginTop: 14 }}
          onClick={() => onNavigate("scriptexam")}
        >
          {attempted ? "Take the reading test again →" : "Already read it? Take the 2-minute test →"}
        </button>
      )}

      <button
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        style={{
          marginTop: 10, width: "100%", background: "none", border: "none",
          color: "var(--text-dim)", fontSize: 13, cursor: "pointer", padding: "6px 0",
          textAlign: "center",
        }}
      >
        {open ? "Hide" : cantRead ? "Show the steps" : "Or learn it"} · {stops.length} step{stops.length === 1 ? "" : "s"}
        {doneCount ? ` · ${doneCount} done` : ""} {open ? "▲" : "▼"}
      </button>

      {open && (
        <div style={{ marginTop: 6 }}>
          {stops.map((s, i) => (
            <div className="stop-row" key={s.id}>
              <div className="stop-gutter">
                <div className={`stop-dot ${visited[s.id] ? "stop-dot-done" : "stop-dot-todo"}`}>
                  {visited[s.id] ? "✓" : ""}
                </div>
                {i < stops.length - 1 && <div className={`stop-line ${visited[s.id] ? "stop-line-done" : ""}`} />}
              </div>
              <button
                onClick={() => onNavigate("alphabet", { lesson: s.id })}
                style={{
                  flex: 1, textAlign: "left", background: "none", border: "none",
                  padding: "0 0 14px", cursor: "pointer", minWidth: 0,
                  opacity: visited[s.id] ? 0.72 : 1,
                }}
              >
                <div style={{ fontSize: 14.5, color: "var(--text)", lineHeight: 1.4 }}>{s.title}</div>
                <div style={{ fontSize: 12, color: "var(--text-mute)", marginTop: 3 }}>{s.sub}</div>
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function JourneySpine({ stops, reached, unitProgress, appState, pack, onNavigate }) {
  const rows = [];

  stops.forEach((st, i) => {
    const isDone = i < reached;
    const isNow = i === reached;
    const unit = unitProgress[st.unitIndex];
    const label = isDone ? st.done : isNow ? `Next — ${st.next}` : `Then ${st.next}`;
    const last = i === stops.length - 1;

    rows.push(
      <div className="stop-row" key={st.id}>
        <div className="stop-gutter">
          <div className={`stop-dot ${isDone ? "stop-dot-done" : isNow ? "stop-dot-now" : "stop-dot-todo"}`}>
            {isDone ? "✓" : ""}
          </div>
          {!last && <div className={`stop-line ${isDone ? "stop-line-done" : ""}`} />}
        </div>
        <button
          data-unit={unit?.id}
          onClick={() => unit && unit.unlocked && onNavigate("lesson", { mode: "unit", filter: { unit: unit.id } })}
          disabled={!unit || !unit.unlocked}
          style={{
            flex: 1, textAlign: "left", background: "none", border: "none",
            padding: "0 0 16px", cursor: unit?.unlocked ? "pointer" : "default",
            opacity: isDone ? 0.72 : unit?.unlocked ? 1 : 0.5, minWidth: 0,
          }}
        >
          <div style={{ fontSize: 14.5, color: "var(--text)", lineHeight: 1.4, fontWeight: isNow ? 700 : 400 }}>
            {label}
          </div>
          <div style={{ fontSize: 12, color: "var(--text-mute)", marginTop: 3 }}>
            {isDone ? st.you.translit : `${st.they.translit} → ${st.you.translit}`}
          </div>
        </button>
      </div>
    );

    // Chapter exam sits on the spine wherever a chapter closes.
    const unitIdx = st.unitIndex;
    const isChapterEnd = (unitIdx + 1) % UNITS_PER_CHAPTER === 0;
    if (isChapterEnd && unitProgress.length > unitIdx + 1) {
      const chapterNum = chapterOfUnitIndex(unitIdx);
      const vocabIds = chapterVocabIds(pack.vocab, chapterNum);
      rows.push(
        <div className="stop-row" key={`exam-${chapterNum}`}>
          <div className="stop-gutter">
            <div className="stop-dot stop-dot-todo" style={{ borderRadius: 3 }} />
            <div className="stop-line" />
          </div>
          <div style={{ flex: 1, paddingBottom: 16, minWidth: 0 }}>
            <ChapterExamCard
              chapterNum={chapterNum}
              available={isChapterExamAvailable(unitProgress, chapterNum)}
              passed={hasPassedChapter(appState, pack.code, chapterNum)}
              onStart={() =>
                onNavigate("lesson", {
                  mode: "chapter_exam",
                  chapter: chapterNum,
                  filter: { vocabIds },
                  sessionSize: Math.min(10, Math.max(6, vocabIds.length)),
                })
              }
            />
          </div>
        </div>
      );
    }
  });

  // Units beyond the written stops keep their existing cards — the curriculum
  // stays fully reachable while capability content is still being written.
  const firstUnwritten = stops.length ? Math.max(...stops.map((s) => s.unitIndex)) + 1 : 0;
  const rest = unitProgress.slice(firstUnwritten);
  if (rest.length > 0) {
    rows.push(
      <div key="rest" style={{ marginTop: 6 }}>
        <div className="eyebrow" style={{ marginBottom: 10 }}>Further on</div>
        <div className="journey-row">
          {rest.map((unit, j) => (
            <UnitNode
              key={unit.id}
              unit={unit}
              index={firstUnwritten + j}
              isCurrent={false}
              onTap={() => unit.unlocked && onNavigate("lesson", { mode: "unit", filter: { unit: unit.id } })}
              onTestOut={() => onNavigate("testout", { fromUnit: unit.id })}
            />
          ))}
        </div>
      </div>
    );
  }

  return <div className="stagger">{rows}</div>;
}

function UnitNode({ unit, index, isCurrent, onTap, onTestOut, onMakeYours }) {
  const isComplete = unit.pct >= 1;
  const isLocked = !unit.unlocked;
  // v113: walked past (most words met) but not yet from memory — see coach.js.
  const owned = isOwned(unit);
  const almost = !isLocked && unit.pct >= 0.6 && !owned && (unit.learned || 0) > (unit.recalled || 0);

  let bg, fg, border;
  if (isLocked) {
    bg = "var(--surface)"; fg = "var(--text-mute)"; border = "var(--border)";
  } else if (isComplete) {
    bg = "var(--primary-soft)"; fg = "var(--primary-dark)"; border = "var(--border)";
  } else if (isCurrent) {
    bg = "var(--ink-solid)"; fg = "var(--ink-on)"; border = "var(--ink-solid)";
  } else {
    bg = "var(--surface)"; fg = "var(--text)"; border = "var(--border)";
  }

  return (
    <div
      style={{
        background: bg,
        border: `1px solid ${border}`,
        borderRadius: "var(--radius-lg)",
        color: fg,
        opacity: isLocked ? 0.7 : 1,
        boxShadow: isCurrent ? "var(--shadow-deep)" : "none",
        overflow: "hidden",
      }}
    >
      <button
        onClick={onTap}
        disabled={isLocked}
        data-unit={unit.id}
        aria-label={`${unit.title}${isLocked ? " — locked" : isComplete ? " — complete" : ""}`}
        style={{
          width: "100%", background: "transparent", border: "none", padding: 14,
          color: "inherit", cursor: isLocked ? "not-allowed" : "pointer",
          textAlign: "left", display: "flex", alignItems: "center", gap: 12,
        }}
      >
        <div
          style={{
            width: 46, height: 46, borderRadius: "50%",
            background: isLocked ? "var(--surface-hi)" : isCurrent ? "color-mix(in srgb, currentColor 10%, transparent)" : "var(--surface-hi)",
            display: "flex", alignItems: "center", justifyContent: "center",
            fontSize: 22, flexShrink: 0, position: "relative",
          }}
        >
          {isLocked ? <Icon name="lock" size={17} /> : isComplete && owned ? "✓" : <span className="unit-num">{index + 1}</span>}
          {!isLocked && !isComplete && unit.pct > 0 && (
            <svg style={{ position: "absolute", inset: 0, transform: "rotate(-90deg)" }} width="46" height="46">
              <circle cx="23" cy="23" r="21" fill="none" stroke={isCurrent ? "color-mix(in srgb, currentColor 22%, transparent)" : "var(--border)"} strokeWidth="2.5" />
              <circle cx="23" cy="23" r="21" fill="none" stroke={isCurrent ? "currentColor" : "var(--root)"} strokeWidth="2.5"
                strokeDasharray={`${unit.pct * 132} 132`} strokeLinecap="round" />
            </svg>
          )}
        </div>

        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="eyebrow" style={{ color: "inherit", opacity: 0.6 }}>
            Goal {index + 1}
          </div>
          <div style={{ fontSize: 15, fontWeight: 800, marginTop: 1 }}>{goalLabel(unit)}</div>
          <div style={{ fontSize: 12, opacity: 0.7, marginTop: 2 }}>
            {isLocked
              ? "Finish the previous goal"
              : isComplete && owned
              ? `Done · ${unit.mastered} mastered`
              : isComplete
              ? `All met · ${unit.recalled || 0} / ${unit.total} from memory`
              : `${unit.learned} / ${unit.total} words`}
          </div>
        </div>

        {!isLocked && (
          <div style={{ fontSize: 16, opacity: 0.7, flexShrink: 0 }}>→</div>
        )}
      </button>

      {almost && onMakeYours && (
        <div className="unit-own-row">
          <span style={{ fontSize: 12, color: isCurrent ? "inherit" : "var(--text-dim)", opacity: isCurrent ? 0.8 : 1 }}>
            {unit.recalled || 0} of {unit.total} from memory
          </span>
          <button className="unit-own-btn" data-recall={unit.id} onClick={(e) => { e.stopPropagation(); onMakeYours(); }}>
            Make it yours
          </button>
        </div>
      )}

      {isLocked && onTestOut && index > 0 && (
        <div
          style={{
            borderTop: "1px dashed var(--border)", padding: "9px 14px",
            display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10,
          }}
        >
          <span style={{ fontSize: 12, color: "var(--text-dim)" }}>
            Already know this?
          </span>
          <button
            onClick={(e) => { e.stopPropagation(); onTestOut(); }}
            style={{
              background: "transparent", color: "var(--ink)", border: "1px solid var(--border)",
              borderRadius: 999, padding: "5px 13px", fontSize: 12, fontWeight: 700,
              cursor: "pointer", whiteSpace: "nowrap",
            }}
          >
            Test out
          </button>
        </div>
      )}
    </div>
  );
}

// =============================================================================
// CHAPTER EXAM CARD — quiet (v58)
// =============================================================================
function ChapterExamCard({ chapterNum, available, passed, onStart }) {
  return (
    <div
      onClick={() => available && !passed && onStart()}
      role="button"
      tabIndex={available && !passed ? 0 : -1}
      aria-disabled={!available || passed}
      onKeyDown={(e) => {
        if ((e.key === "Enter" || e.key === " ") && available && !passed) { e.preventDefault(); onStart(); }
      }}
      style={{
        background: passed ? "var(--primary-soft)" : "var(--surface)",
        border: `1px solid ${passed ? "var(--border)" : available ? "var(--ink)" : "var(--border)"}`,
        borderRadius: "var(--radius-lg)",
        padding: 16,
        cursor: available && !passed ? "pointer" : "default",
        opacity: !available && !passed ? 0.6 : 1,
        marginTop: 4, marginBottom: 4,
        boxShadow: available && !passed ? "var(--shadow-deep)" : "none",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
        <div style={{ color: passed ? "var(--primary-text)" : "var(--accent-text)", display: "flex" }} aria-hidden="true"><Icon name={passed ? "check" : available ? "pen" : "lock"} size={22} /></div>
        <div style={{ flex: 1 }}>
          <div className="eyebrow">Chapter {chapterNum} exam</div>
          <div style={{ fontSize: 15, fontWeight: 800, color: passed ? "var(--primary-dark)" : "var(--text)", marginTop: 1 }}>
            {passed ? "Passed" : available ? "Ready — unlocks the next chapter" : "Finish this chapter first"}
          </div>
          <div style={{ fontSize: 12, color: "var(--text-dim)", marginTop: 2 }}>
            {passed ? "Retake any time to refresh" : "3 rounds · 70% to pass · unlimited retries"}
          </div>
        </div>
        {available && !passed && <div style={{ fontSize: 18, color: "var(--ink)" }}>→</div>}
      </div>
    </div>
  );
}

// =============================================================================
// PATH CHOOSER (v41 mechanics)
// =============================================================================
function PathChooser({ onPick }) {
  return (
    <div style={{
      background: "var(--surface)", borderRadius: "var(--radius-lg)",
      padding: 18, border: "1px solid var(--border)", boxShadow: "var(--shadow-card)",
    }}>
      <div style={{ fontSize: 17, fontWeight: 800, marginBottom: 4 }}>
        Choose your focus
      </div>
      <div style={{ fontSize: 13, color: "var(--text-dim)", marginBottom: 16, lineHeight: 1.5 }}>
        Your lessons will prioritise the words that matter for your goal. Change it any time.
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        {LEARNING_GOALS.map((g) => (
          <button
            key={g.id}
            onClick={() => onPick(g.id)}
            style={{
              display: "flex", alignItems: "center", gap: 14,
              background: "var(--bg)", border: "1px solid var(--border)",
              borderRadius: 12, padding: 13, cursor: "pointer", textAlign: "left",
            }}
          >
            <div style={{ flex: 1 }}>
              <div style={{ fontWeight: 800, fontSize: 15, color: "var(--text)" }}>{g.title}</div>
              <div style={{ fontSize: 13, color: "var(--text-dim)", marginTop: 2, lineHeight: 1.4 }}>{g.blurb}</div>
            </div>
            <div style={{ fontSize: 18, color: "var(--text-mute)" }}>→</div>
          </button>
        ))}
      </div>
    </div>
  );
}


// ---------------------------------------------------------------------------
// v73 — the fluency score and the missions door, on the home screen where the
// learner can see whether any of this is working.
// ---------------------------------------------------------------------------
function FluencyStrip({ profile, lang, onNavigate, aiOff = false }) {
  const f = computeFluency(profile);
  const passed = Object.values(profile?.missions || {}).filter((m) => m.passed).length;
  // v121: with the AI off there's no missions card, and with no score yet the
  // fluency card is an empty counter — then there's nothing to show.
  if (f.overall === null && aiOff) return null;

  return (
    <div className={`home-strip${aiOff ? " home-strip-one" : ""}`}>
      <button className="strip-card" onClick={() => onNavigate("fluency")}>
        <span className="strip-value">
          {f.overall === null ? "—" : f.overall}
          {f.overall !== null && <span className="strip-of">/100</span>}
        </span>
        <span className="strip-label">Fluency</span>
        <span className="strip-sub">
          {f.overall === null
            ? "Speak once and this starts"
            : f.provisional ? `Early — ${f.evidence.turns} attempts in` : "Tap to see the working"}
        </span>
      </button>

      {/* v121: missions are AI role-plays — no "0/10" while the AI is off. */}
      {!aiOff && <button className="strip-card" onClick={() => onNavigate("missions")} data-testid="missions-strip">
        <span className="strip-value">{passed}<span className="strip-of">/{MISSION_COUNT}</span></span>
        <span className="strip-label">Missions passed</span>
        <span className="strip-sub">
          {passed === 0
            ? `Real situations, in ${lang.name}, with a pass mark`
            : "Conversations you can now get through"}
        </span>
      </button>}
    </div>
  );
}
