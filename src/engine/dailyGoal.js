// =============================================================================
// dailyGoal.js (v121) — the one list of daily goals.
//
// There were three: sign-up offered 20/35/70/140 XP, Settings 10/30/60/120,
// and Profile's "Earn 30 XP" ignored both — so a learner who picked Regular
// (35) saw "10 XP" selected beside "35 XP per day". One list now, labelled by
// the thing a new learner can picture (minutes), with XP — what the ring
// counts — beside it. The minutes are an estimate: a lesson of about 35-40
// XP takes about 10 minutes.
// =============================================================================

export const DAILY_GOALS = [
  { xp: 20, label: "Casual", mins: 5 },
  { xp: 35, label: "Regular", mins: 10 },
  { xp: 70, label: "Serious", mins: 20 },
  { xp: 140, label: "Intense", mins: 40 },
];

export const DEFAULT_GOAL_XP = 35;

/** The goal from the list closest to a stored value (old saves used 10/30/60/120). */
export function goalFor(xp) {
  const n = Number(xp);
  if (!Number.isFinite(n) || n <= 0) return DAILY_GOALS.find((g) => g.xp === DEFAULT_GOAL_XP);
  return DAILY_GOALS.reduce((best, g) => (Math.abs(g.xp - n) < Math.abs(best.xp - n) ? g : best), DAILY_GOALS[0]);
}

/** "About 10 minutes a day" */
export function goalMinutesLabel(xp) {
  return `About ${goalFor(xp).mins} minutes a day`;
}
