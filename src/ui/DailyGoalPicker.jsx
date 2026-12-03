// =============================================================================
// DailyGoalPicker (v121) — the one list of daily goals (engine/dailyGoal.js),
// asked after the first lesson rather than before the first word: by then a
// learner knows what ten minutes of this feels like.
// =============================================================================

import React from "react";
import { DAILY_GOALS } from "../engine/dailyGoal.js";

export function DailyGoalPicker({ value, onPick }) {
  return (
    <div className="goal-grid" role="group" aria-label="Daily goal">
      {DAILY_GOALS.map((g) => (
        <button key={g.xp} type="button" className={`goal-opt${value === g.xp ? " goal-opt-on" : ""}`}
          aria-pressed={value === g.xp} data-testid={`goal-${g.xp}`} onClick={() => onPick(g.xp)}>
          <span className="goal-opt-mins">{g.mins} min</span>
          <span className="goal-opt-label">{g.label}</span>
          <span className="goal-opt-xp">{g.xp} XP</span>
        </button>
      ))}
    </div>
  );
}
