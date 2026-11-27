// =============================================================================
// guideLines.js (v120) — what the guide says at the moments that shape study.
//
// v119 gave the guides faces. A face that only says "Shabaash!" is a mascot;
// a guide is someone who tells you what's coming and when to come back. These
// are those lines — built from the lesson and the learner's own review
// schedule, so each one is specific and true:
//
//   OPENING   what this lesson teaches (by meaning, not by word count), the
//             warm-up on earlier words if there is one, and roughly how long.
//   FORECAST  when this lesson's words come back for review: later today,
//             tomorrow, or in N days — read from the schedule, not guessed.
//             Knowing when to return is what lets spacing do its work.
//   GUESS     a question on a word not taught yet is a guess. Getting it
//             "wrong" is the point (a guess first makes the answer stick), so
//             the guide doesn't say "Almost!" to it.
//   COMEBACK  after days away: a short session, and why that's enough.
//
// Plain JS, no React: test-guides.mjs checks the lines; Home and the lesson
// screen show them in the guide's speech bubble.
// =============================================================================

const DAY = 86400000;

function listOf(words) {
  const w = words.filter(Boolean);
  if (w.length <= 1) return w[0] || "";
  return `${w.slice(0, -1).join(", ")} and ${w[w.length - 1]}`;
}
const quote = (s) => `“${s}”`;
const plural = (n, one, many = `${one}s`) => `${n === 1 ? "one" : n} ${n === 1 ? one : many}`;

/** Roughly how long a lesson of this many steps takes: ~20 seconds a step. */
export function lessonMinutes(steps = 0) {
  return Math.max(2, Math.round((steps * 20) / 60));
}

/**
 * The guide's opening to a structured lesson.
 * @param {object} o
 * @param {"words"|"task"} o.kind
 * @param {string[]} o.meanings   meanings of the words this lesson teaches (first sense)
 * @param {number} o.newWords     how many of them are new to the learner
 * @param {string} o.outcome      a task lesson's goal ("Greet someone politely")
 * @param {number} o.warmup       earlier words asked first
 * @param {number} o.steps        exercises in the session
 * @param {boolean} o.firstEver   the learner's first lesson in this language
 */
export function openingLine({ kind = "words", meanings = [], newWords = 0, outcome = "", warmup = 0, steps = 0, firstEver = false } = {}) {
  const mins = lessonMinutes(steps);
  const parts = [];
  if (firstEver) parts.push("Your first lesson — welcome.");
  if (warmup > 0) parts.push(`First, ${plural(warmup, "word")} from before, to bring ${warmup === 1 ? "it" : "them"} back.`);
  if (kind === "task") {
    const goal = outcome ? outcome.charAt(0).toLowerCase() + outcome.slice(1) : "the conversation this module was for";
    parts.push(`Today you put the words to work: ${goal}, in about ${mins} minutes.`);
  } else if (meanings.length) {
    const shown = meanings.slice(0, 3).map(quote);
    // "“yes”, “no”, “hello” and 5 more" — one "and", wherever the list ends.
    const list = meanings.length > 3 ? `${shown.join(", ")} and ${meanings.length - 3} more` : listOf(shown);
    const fresh = newWords > 0 && newWords < meanings.length ? ` (${newWords} new to you)` : "";
    parts.push(`Today: ${list}${fresh}, in about ${mins} minutes.`);
  } else {
    parts.push(`About ${mins} minutes.`);
  }
  return parts.join(" ");
}

/**
 * When these words come back for review, from their schedule.
 * @param {object} progress  id → card ({ reps, nextReview })
 * @param {string[]} ids     the words this lesson practised
 * @param {number} now
 * @returns {{ today: number, tomorrow: number, later: number, laterDays: number|null }}
 */
export function reviewForecast(progress = {}, ids = [], now = Date.now()) {
  const endOfToday = new Date(now); endOfToday.setHours(23, 59, 59, 999);
  const endToday = endOfToday.getTime(), endTomorrow = endToday + DAY;
  let today = 0, tomorrow = 0, later = 0, soonest = null;
  for (const id of new Set(ids)) {
    const c = progress[id];
    if (!c || !(c.reps > 0) || !Number.isFinite(c.nextReview)) continue;
    if (c.nextReview <= endToday) today++;
    else if (c.nextReview <= endTomorrow) tomorrow++;
    else { later++; soonest = soonest == null ? c.nextReview : Math.min(soonest, c.nextReview); }
  }
  return { today, tomorrow, later, laterDays: soonest == null ? null : Math.max(2, Math.ceil((soonest - now) / DAY)) };
}

/** The guide's word on when to come back, or null if there's nothing scheduled. */
export function forecastLine({ today = 0, tomorrow = 0, later = 0, laterDays = null } = {}) {
  const why = "A review just as a word starts to fade is what makes it stay.";
  const n = (k) => (k === 1 ? "One" : String(k));
  if (today && tomorrow) {
    return `${n(today)} of this lesson's words ${today === 1 ? "comes" : "come"} back for review later today, and ${tomorrow} tomorrow. ${why}`;
  }
  if (today) return `${n(today)} of this lesson's words ${today === 1 ? "comes" : "come"} back for review later today. ${why}`;
  if (tomorrow) return `${n(tomorrow)} of this lesson's words ${tomorrow === 1 ? "comes" : "come"} back for review tomorrow — see you then. ${why}`;
  if (later && laterDays) return `This lesson's words come back for review in about ${laterDays} days. ${why}`;
  return null;
}

/** A guess on a word that hasn't been taught yet. */
export function guessLine(correct) {
  return correct
    ? "Good guess — and now you know it."
    : "Guessing first makes the answer stick. Now you've seen it.";
}

/** After two or more days away. */
export function comebackLine(daysIdle = 2) {
  const when = daysIdle >= 7 ? "a while" : `${daysIdle} days`;
  return `Good to see you back — it's been ${when}. A short session is enough today: a word learned once comes back faster the second time.`;
}
