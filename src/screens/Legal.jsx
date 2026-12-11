// =============================================================================
// LEGAL (v77) — the policies, in the app, readable.
//
// App stores require a privacy policy URL and reviewers open it. More usefully,
// a policy nobody can find is a policy that protects nobody: this is reachable
// from Settings, from onboarding, and from the AI consent gate, and it's written
// to be read rather than to be survived.
// =============================================================================

import React, { useState } from "react";
import { POLICIES, getPolicy, LAST_UPDATED, policiesIncomplete } from "../legal/policies.js";
import { AUDIO_CREDITS } from "../legal/audioCredits.js";

// v122 — the real voices in the app and where they came from. The Urdu word
// recordings are volunteers' recordings from Wikimedia Commons (some CC BY 4.0,
// which asks for the speaker, the licence and the changes to be stated where
// the recording is used), and any words native speakers recorded for Zaban.
// Generated: scripts/build-audio-credits.mjs.
function Credits() {
  const ur = AUDIO_CREDITS.ur;
  return (
    <>
      <p className="policy-summary">The real voices in this app, and where they came from.</p>
      {ur.groups.map((g) => {
        const rows = ur.rows.filter((r) => r.origin === g.origin);
        const speakers = [...new Set(rows.map((r) => r.speaker))];
        return (
          <section key={g.origin} className="policy-section" data-testid={`credits-ur-${g.origin}`}>
            <h3 className="policy-heading">{g.heading}</h3>
            <p className="policy-para">
              {rows.length} {g.intro} Thank you to {speakers.map((s, i) => (
                <span key={s}>{i ? (i === speakers.length - 1 ? " and " : ", ") : ""}<bdi>{s}</bdi></span>
              ))}.
            </p>
            <p className="policy-para">{g.changes}</p>
            <ul className="credit-list">
              {rows.map((r) => (
                <li key={r.id} className="credit-row">
                  <span className="credit-word" lang="ur" dir="rtl">{r.word}</span>
                  <span className="credit-translit">{r.translit}</span>
                  <span className="credit-by">
                    <bdi>{r.speaker}</bdi> · {r.licenceUrl
                      ? <a href={r.licenceUrl} target="_blank" rel="noopener noreferrer">{r.licence}</a>
                      : r.licence}
                    {r.source && <> · <a href={r.source} target="_blank" rel="noopener noreferrer">original</a></>}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
      <section className="policy-section">
        <h3 className="policy-heading">Other voices</h3>
        <p className="policy-para">
          The recorded words in the other languages are computer voices (Google Cloud Text-to-Speech).
          A word with no recording is spoken by your device's own voice. On a device with no Urdu
          voice, a Hindi voice reads Urdu words, spelled in Devanagari so it says the right word.
        </p>
      </section>
    </>
  );
}

export function Legal({ params, onNavigate }) {
  const [id, setId] = useState(params?.policy || "privacy");
  const isCredits = id === "credits";
  const policy = getPolicy(id);
  const tabs = [...POLICIES, { id: "credits", title: "Credits" }];

  return (
    <div className="speak-screen">
      <header className="speak-bar">
        <button onClick={() => onNavigate(params?.back || "settings")} className="speak-close" aria-label="Back">←</button>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="eyebrow">Legal</div>
          <div className="speak-title">{isCredits ? "Credits" : policy.title}</div>
        </div>
      </header>

      <div className="speak-body">
        <div className="chip-row">
          {tabs.map((p) => (
            <button key={p.id} className={`chip${id === p.id ? " chip-on" : ""}`} onClick={() => setId(p.id)}>
              {p.title}
            </button>
          ))}
        </div>

        {isCredits && <Credits />}

        {!isCredits && policiesIncomplete() && (
          <div className="legal-warn">
            <b>Draft.</b> The name, contact address and jurisdiction of whoever
            runs this copy of the app haven't been filled in yet, so they show
            in square brackets below. Everything else applies as written.
          </div>
        )}

        {!isCredits && <p className="policy-summary">{policy.summary}</p>}

        {!isCredits && policy.sections.map((s, i) => (
          <section className="policy-section" key={i}>
            <h3 className="policy-heading">{s.heading}</h3>
            {s.body.map((para, j) => <p className="policy-para" key={j}>{para}</p>)}
          </section>
        ))}

        {!isCredits && <p className="policy-updated">Last updated {LAST_UPDATED}.</p>}
      </div>
    </div>
  );
}
