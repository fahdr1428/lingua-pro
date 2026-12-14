// The few legal facts the first screen needs — dates, ages, whether the
// operator placeholders are filled in. Kept apart from policies.js (the full
// texts) so the texts load with the Legal screen, not before the first word.
// policies.js re-exports everything here, so there is one source.

// v124: the operator's details filled in; the privacy text brought up to date
// with "Hear yourself" (v123) and the recording studio (v122).
export const LAST_UPDATED = "2026-12-14";

/**
 * Who runs the app. A placeholder in [BRACKETS] is rendered literally and keeps
 * the "not ready to publish" banner up (policiesIncomplete).
 *
 * v124: an individual, contactable by email. No postal address is published:
 * the operator chose email only, which meets UK GDPR's "contact details" for a
 * free app run by one person. `address` stays as a field so one can be added
 * later; empty means "not shown".
 */
export const OPERATOR = {
  entity: "Fahd Raza",
  contactEmail: "fahudraza@gmail.com",
  address: "",
  jurisdiction: "England and Wales",
};

/** True when the operator hasn't filled the placeholders in yet. */
export function policiesIncomplete() {
  return Object.values(OPERATOR).some((v) => /^\[.*\]$/.test(v));
}

/** The id of the AI disclosure policy, for links that open it. */
export const AI_DISCLOSURE_ID = "ai";

// Age gating — see the note in policies.js.
export const AI_MIN_AGE = 16;
export const APP_MIN_AGE = 13;
