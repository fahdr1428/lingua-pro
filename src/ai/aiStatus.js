// =============================================================================
// aiStatus.js (v121) — is the AI set up on this deployment?
//
// Asked once at start-up by the app shell: while the AI is off, the Missions
// tab and Home's AI-only invitations are hidden rather than leading to a
// greyed-out page (one of five main tabs was a dead end). Small on purpose —
// it is in the first download; the AI client itself (coach.js) is not.
// =============================================================================

const ENDPOINT = "/api/coach";

let probe = null; // cached promise: { configured, model }

/**
 * Is the AI coach available on this deployment? Asked once per page load.
 * Resolves { configured: false } on any failure — a probe that can't complete
 * means the feature can't be offered, which is the same outcome as unconfigured.
 */
export function probeCoach() {
  if (probe) return probe;
  probe = (async () => {
    // v118: "couldn't reach the server" (offline, timed out) is not the same
    // answer as "the server says no". The first isn't kept for the page load
    // and is reported as unreachable, so nobody offline is told the AI
    // "isn't set up".
    let res;
    try {
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), 6000);
      res = await fetch(ENDPOINT, { method: "GET", signal: ctl.signal });
      clearTimeout(t);
    } catch {
      probe = null;
      return { configured: false, unreachable: true };
    }
    if (!res.ok) return { configured: false };
    try {
      const data = await res.json();
      return { configured: !!data.configured, model: data.model || null };
    } catch {
      return { configured: false };
    }
  })();
  return probe;
}
