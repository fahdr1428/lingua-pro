// =============================================================================
// SCREENS — thin React components. They consume useEngine and call engine
// methods. No business logic lives here.
// =============================================================================

import React, { useState, useEffect, useMemo } from "react";
import { Button, Card, ProgressBar, TopBar, Container, Icon, NativeName } from "../ui/primitives.jsx";
import { pickerLanguages, LANGUAGES, scriptFont, isNonLatinScript } from "../data/registry.js";
import { speak } from "../audio/tts.js";
import { HeroBackdrop } from "../ui/HeroBackdrop.jsx";
import { masteryLevel, retrievability } from "../engine/srs.js";
import { THEMES, resolveTheme } from "../ui/themes.js";
// v120: the voice and dialect panels load with Settings, not in everyone's
// first download (17KB of source, with the voice code they bring).
const voicePanels = () => import("./VoiceSettings.jsx");
const VoiceSettings = React.lazy(() => voicePanels().then((m) => ({ default: m.VoiceSettings })));
const DialectSettings = React.lazy(() => voicePanels().then((m) => ({ default: m.DialectSettings })));
import { ExerciseSettings } from "./ExerciseSettings.jsx";
import { getCharacter, getGreeting } from "../data/characters.js";
import { DAILY_GOALS, goalFor, goalMinutesLabel } from "../engine/dailyGoal.js";
import { GuideMark, GuideSays } from "../ui/GuideMark.jsx";
import { getLevel, earnedBadges, BADGES, getDailyMissions, getProgressionMilestones, countPassagesRead } from "../engine/gamification.js";
import { LEARNING_GOALS, getGoal } from "../data/goals.js";
import { foldForSearch } from "../data/searchText.js";
import { UNITS_PER_CHAPTER, computeUnlocks, isChapterExamAvailable, hasPassedChapter, chapterOfUnitIndex, chapterVocabIds } from "../data/chapters.js";
import { APP_MIN_AGE, AI_MIN_AGE, LAST_UPDATED, policiesIncomplete } from "../legal/basics.js";
// v104 — LAZY, because App.jsx already declares it lazy and this static
// import was quietly cancelling that. Rollup says so out loud:
//
//   (!) Legal.jsx is dynamically imported by App.jsx but also statically
//       imported by screens.jsx, dynamic import will not move module into
//       another chunk.
//
// So the three policies rode in the eager bundle for everyone — which is
// precisely what v78 split them out to stop: "a learner opening the app to do
// a lesson downloaded the mission engine, the fluency dial, the dialect drill
// and three legal policies before the first word appeared." The split was
// written; one ordinary-looking import undid it and the build had been saying
// so ever since.
//
// Onboarding needs the reader inline (a link that leaves the flow loses the
// answers), so it gets its own lazy handle and its own Suspense.
const LegalReader = React.lazy(() => import("./Legal.jsx").then((m) => ({ default: m.Legal })));
import { aiAccepted, aiDeclined } from "../ui/AiDisclosure.jsx";
import { getStorage } from "../storage/index.js";
import { DownloadLanguage } from "../ui/Offline.jsx";
import { goBack } from "../ui/navigation.js";

// =============================================================================
// ONBOARDING — language picker + daily goal
// =============================================================================

// v69 (ui-ux-pro-max premium pass): onboarding is the first thing anyone sees,
// so it now shares the "luxury is restraint" language the rest of the app
// settled into — home-wash backdrop, eyebrow step counters, quiet ink-tinted
// selection states instead of a wall of saturated per-language brand colors.
/** One answer to a sign-up question. Module-level so a re-render keeps keyboard focus on it. */
function StartChoice({ value, current, set, label, testid }) {
  return (
    <button type="button" className={`start-choice${current === value ? " start-choice-on" : ""}`}
      aria-pressed={current === value} data-testid={testid} onClick={() => set(value)}>{label}</button>
  );
}

export function Onboarding({ onComplete }) {
  const [step, setStep] = useState(0);
  const [language, setLanguage] = useState(null);
  // v121: no goal step — the daily goal is asked after the first lesson
  // (DailyGoalPicker on the results), when it means something.
  // "I have a backup": restore before sign-up, on a new phone.
  const [backup, setBackup] = useState(null);   // { ok, data, summary } | { ok:false, reason }
  const [restoring, setRestoring] = useState(false);
  // v118 — WHERE TO START. The question that matters most for someone coming
  // back to a family language, and sign-up never asked it: do you understand
  // it when you hear it, and can you read its script? The answers decide the
  // first card on Home (Home.jsx): find your level, the reading test, or
  // lesson 1 with romanisation.
  const [hears, setHears] = useState(null);   // "none" | "some" | "lots"
  const [reads, setReads] = useState(null);   // "no" | "little" | "yes" (non-Latin scripts only)
  // v119: the questions appear under all 21 cards — off screen on a phone.
  // Picking a language brings them (and the guide asking them) into view.
  useEffect(() => {
    if (step !== 1 || !language) return;
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    const id = requestAnimationFrame(() => {
      document.querySelector("[data-testid=start-questions]")?.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
    });
    return () => cancelAnimationFrame(id);
  }, [language, step]);
  // v77 — the two things we have to establish before anyone starts, and a
  // reader for the policies so "I accept" isn't a claim about something the
  // person had no way of seeing.
  const [ageOk, setAgeOk] = useState(false);
  const [terms, setTerms] = useState(false);
  const [reading, setReading] = useState(null); // policy id, or null
  // Zaban — each course's script (and its direction) on the picker. The
  // profiles load with this screen rather than with the app.
  const [courseInfo, setCourseInfo] = useState(null);
  useEffect(() => {
    let live = true;
    import("../data/courses.js").then((m) => { if (live) setCourseInfo(m); }).catch(() => {});
    return () => { live = false; };
  }, []);

  // The router doesn't exist yet at onboarding, so the policy reader is shown
  // inline. Better than a link that leaves the flow and loses the answers.
  if (reading) {
    return (
      <React.Suspense fallback={<Container style={{ paddingTop: 80, textAlign: "center", color: "var(--text-dim)" }}>Loading…</Container>}>
        <LegalReader params={{ policy: reading }} onNavigate={() => setReading(null)} />
      </React.Suspense>
    );
  }

  if (step === 0) {
    return (
      <div className="home-wash">
        <Container style={{ paddingTop: "14vh", textAlign: "center" }}>
          <img
            className="brand-mark"
            src="/logo-560.webp"
            alt="Zaban"
            width="551"
            height="527"
            fetchPriority="high"
            style={{ width: "min(260px, 66vw)", height: "auto", margin: "0 auto 8px", display: "block" }}
          />
          {/* v121: the heritage pitch is back on the welcome screen — it had
              survived only in the page search engines see. */}
          <h1 className="welcome-pitch" data-testid="welcome-pitch">Learn the language your family speaks</h1>
          <p style={{ fontSize: 17, color: "var(--text-dim)", maxWidth: 380, margin: "0 auto 36px", lineHeight: 1.6 }}>
            Twenty-one languages, from the first words to a real conversation. Words come back just before you'd forget them. Free, and it works offline.
          </p>
          <Button onClick={() => setStep(1)}>Get started</Button>
          {/* v121: a new phone starts here, not in Settings after a fresh sign-up. */}
          {!backup?.ok && (
            <label className="welcome-restore" data-testid="welcome-restore">
              <input type="file" accept="application/json,.json" data-testid="welcome-restore-input"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (!file) return;
                  try { const { readBackup } = await import("../legal/importData.js"); setBackup(readBackup(await file.text())); }
                  catch { setBackup({ ok: false, reason: "That file couldn't be read." }); }
                }} />
              I have a backup file
            </label>
          )}
          {backup && !backup.ok && (
            <div role="alert" data-testid="welcome-restore-error" style={{ fontSize: 13, color: "var(--danger-text)", marginTop: 12 }}>{backup.reason}</div>
          )}
          {backup?.ok && (
            <div className="welcome-restore-card" data-testid="welcome-restore-confirm">
              <div style={{ fontWeight: 700, marginBottom: 6 }}>Restore this backup?</div>
              <div style={{ fontSize: 13.5, color: "var(--text-dim)", lineHeight: 1.55, marginBottom: 12 }}>
                {backup.summary.exportedAt ? <>Saved on {new Date(backup.summary.exportedAt).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" })}. </> : null}
                {backup.summary.languages.length > 0
                  ? <>It holds {backup.summary.languages.map((l) => `${LANGUAGES[l.code]?.name || l.code} (${l.words} word${l.words === 1 ? "" : "s"})`).join(", ")}{backup.summary.streak ? `, and a ${backup.summary.streak}-day streak` : ""}.</>
                  : <>It holds a learner with no words learned yet.</>}
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                <Button variant="secondary" onClick={() => setBackup(null)} disabled={restoring}>Cancel</Button>
                <Button data-testid="welcome-restore-go" disabled={restoring} onClick={async () => {
                  setRestoring(true);
                  try {
                    const { restoreBackup } = await import("../legal/importData.js");
                    await restoreBackup(backup.data, getStorage());
                    window.location.reload();
                  } catch {
                    setRestoring(false);
                    setBackup({ ok: false, reason: "The backup couldn't be written. If you're in private browsing, storage may be blocked." });
                  }
                }}>{restoring ? "Restoring…" : "Restore"}</Button>
              </div>
            </div>
          )}
        </Container>
      </div>
    );
  }

  if (step === 1) {
    return (
      <div className="home-wash">
        <Container>
          <div className="eyebrow" style={{ marginTop: 24 }}>Step 1 of 2</div>
          <h2 style={{ fontSize: 27, marginTop: 6, marginBottom: 4 }}>Pick a language</h2>
          <p style={{ color: "var(--text-dim)", marginBottom: 22, fontSize: 14 }}>Start with one. Add more later.</p>
          <div className="stagger" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
            {pickerLanguages().map((lang) => {
              const selected = language === lang.code;
              return (
                <button
                  key={lang.code}
                  onClick={() => setLanguage(lang.code)}
                  className="card-lift"
                  style={{
                    background: selected ? "var(--primary-soft)" : "var(--surface)",
                    border: `1.5px solid ${selected ? "var(--ink)" : "var(--border)"}`,
                    borderRadius: "var(--radius-lg)",
                    padding: 16,
                    cursor: "pointer",
                    color: "var(--text)",
                    textAlign: "left",
                    boxShadow: selected ? "var(--shadow-deep)" : "var(--shadow-card)",
                  }}
                >
                  {/* The language's own name, in its own script, is the picture —
                      not a flag: Urdu, Arabic, Tamil and Punjabi are each the
                      language of more than one country. */}
                  <div className="lang-native" lang={lang.code} dir={lang.rtl ? "rtl" : "ltr"} style={{ fontFamily: scriptFont(lang.code, '"Fraunces", Georgia, serif'), textAlign: lang.rtl ? "right" : "left" }}>{lang.nativeName}</div>
                  <div style={{ fontWeight: 600, fontSize: 14.5, color: "var(--text)", marginTop: 6 }}>{lang.name}</div>
                  {courseInfo?.COURSES?.[lang.code] && (
                    <div className="lang-script" style={{ fontSize: 11.5, color: "var(--text-mute)", marginTop: 4, lineHeight: 1.35 }}>
                      {courseInfo.SCRIPTS[courseInfo.COURSES[lang.code].script]?.name}{lang.rtl ? " · right to left" : ""}
                    </div>
                  )}
                  {/* v119: who teaches it — the guide's face and name. */}
                  {getCharacter(lang.code) && (
                    <div className="lang-guide" data-testid={`lang-guide-${lang.code}`}>
                      <GuideMark code={lang.code} size={26} blink={false} />
                      <span>with {getCharacter(lang.code).name}</span>
                    </div>
                  )}
                  {lang.niche && (
                    <div
                      style={{
                        display: "inline-block",
                        marginTop: 8,
                        fontSize: 10.5,
                        padding: "3px 9px",
                        borderRadius: 999,
                        background: "var(--accent-soft)",
                        color: "var(--accent-text)",
                        fontWeight: 800,
                      }}
                    >
                      Rarely taught
                    </div>
                  )}
                </button>
              );
            })}
          </div>
          <p style={{ color: "var(--text-mute)", fontSize: 12.5, lineHeight: 1.5, marginTop: 16 }}>
            Every course follows the same lesson structure, built from its own words, grammar and
            conversations. None has been reviewed by a qualified teacher yet; each course's page says
            what it covers and what's missing.
          </p>
          {language && (() => {
            const name = LANGUAGES[language]?.name || "it";
            const scriptName = courseInfo?.SCRIPTS?.[courseInfo?.COURSES?.[language]?.script]?.name || `${name} script`;
            const askRead = isNonLatinScript(language);
            return (
              <div className="start-q" data-testid="start-questions">
                {/* v119: the guide asks — the first time the learner meets them. */}
                {getCharacter(language) && (
                  <GuideSays key={language} code={language} size={52} mood="happy" testid="start-guide" className="start-guide">
                    <div className="guide-bubble-who">{getCharacter(language).name} · {getCharacter(language).city}</div>
                    I'll be teaching you {name}. First, two questions, so we start in the right place.
                  </GuideSays>
                )}
                <h3 className="start-q-head">How much {name} do you understand?</h3>
                <div className="start-choices" role="group" aria-label={`How much ${name} do you understand?`}>
                  <StartChoice value="none" current={hears} set={setHears} label="None yet" testid="hears-none" />
                  <StartChoice value="some" current={hears} set={setHears} label="Some, when I hear it" testid="hears-some" />
                  <StartChoice value="lots" current={hears} set={setHears} label="I can hold a conversation" testid="hears-lots" />
                </div>
                {askRead && (
                  <>
                    <h3 className="start-q-head">Can you read the {scriptName}?</h3>
                    <div className="start-choices" role="group" aria-label={`Can you read the ${scriptName}?`}>
                      <StartChoice value="no" current={reads} set={setReads} label="No" testid="reads-no" />
                      <StartChoice value="little" current={reads} set={setReads} label="A little" testid="reads-little" />
                      <StartChoice value="yes" current={reads} set={setReads} label="Yes" testid="reads-yes" />
                    </div>
                  </>
                )}
              </div>
            );
          })()}
          <div style={{ marginTop: 22, paddingBottom: 24 }}>
            {(() => {
              const ready = !!language && !!hears && (!isNonLatinScript(language) || !!reads);
              return (
                <Button style={{ opacity: ready ? 1 : 0.4 }} disabled={!ready} onClick={() => setStep(3)}>
                  Continue
                </Button>
              );
            })()}
          </div>
        </Container>
      </div>
    );
  }

  // Step 3 — the bit every consumer app has to have and most bury. Kept short,
  // in plain words, and with the policies one tap away rather than a URL that
  // opens somewhere else. Neither box is pre-ticked: a pre-ticked consent box is
  // not consent, and that is settled law in the EU (Planet49).
  if (step >= 2) {
    return (
      <div className="home-wash">
        <Container>
          <div className="eyebrow" style={{ marginTop: 24 }}>Step 2 of 2</div>
          <h2 style={{ fontSize: 27, marginTop: 6, marginBottom: 4 }}>Before you start</h2>
          <p style={{ color: "var(--text-dim)", marginBottom: 20, fontSize: 14, lineHeight: 1.6 }}>
            Two quick things. Your progress is stored on this device only — there's
            no account and no email address, and we don't have a copy of it. (Your
            guide will ask what to call you; that stays on this device too.) The
            only feature that sends anything anywhere is the AI
            conversation, and that one asks you separately, later.
          </p>

          {policiesIncomplete() && (
            <div className="legal-warn" style={{ marginBottom: 16 }}>
              <b>Draft policies.</b> The name and contact details of whoever
              runs this copy of the app haven't been filled in yet. Everything
              else in them applies as written.
            </div>
          )}

          <label className="ai-check">
            <input type="checkbox" checked={ageOk} onChange={(e) => setAgeOk(e.target.checked)} />
            <span>I'm {APP_MIN_AGE} or older. <span style={{ color: "var(--text-mute)" }}>(The AI conversation features need {AI_MIN_AGE}+ and ask again.)</span></span>
          </label>
          <label className="ai-check">
            <input type="checkbox" checked={terms} onChange={(e) => setTerms(e.target.checked)} />
            <span>I've read and accept the terms and the privacy policy.</span>
          </label>

          <div className="chip-row" style={{ marginTop: 4, marginBottom: 18 }}>
            <button className="chip" onClick={() => setReading("privacy")}>Read the privacy policy</button>
            <button className="chip" onClick={() => setReading("terms")}>Read the terms</button>
            <button className="chip" onClick={() => setReading("ai")}>About the AI</button>
          </div>

          <div style={{ paddingBottom: 24 }}>
            <Button
              style={{ opacity: ageOk && terms ? 1 : 0.4 }}
              disabled={!ageOk || !terms}
              onClick={() =>
                onComplete({
                  language,
                  consent: { ageConfirmed: APP_MIN_AGE, terms: true, at: Date.now(), policyVersion: LAST_UPDATED },
                  start: { hears, reads: isNonLatinScript(language) ? reads : "yes" },
                })
              }
            >
              Start learning
            </Button>
            <p style={{ fontSize: 12, color: "var(--text-mute)", marginTop: 12, textAlign: "center" }}>
              Under {APP_MIN_AGE}? This app isn't for you yet — please don't tick the box.
            </p>
          </div>
        </Container>
      </div>
    );
  }

  // v121: there is no goal step any more (the daily goal is asked after the
  // first lesson); step 1 leads straight to the last step, above.
  return null;
}


// =============================================================================
// HOME — v57 coach flow. Lives in its own file now: Home.jsx
// =============================================================================
export { Home, PracticeHub } from "./Home.jsx";

// =============================================================================
// LETTERS
// =============================================================================

export function Letters({ pack, appState, onNavigate }) {
  const lang = LANGUAGES[pack.code];
  const letters = pack.alphabet || [];
  const [selected, setSelected] = useState(null);

  return (
    <div>
      <TopBar streak={appState.streak} gems={appState.gems} hearts={appState.hearts} totalXp={appState.totalXp} premium={appState.isPremium} />
      <Container>
        <Button variant="ghost" onClick={() => goBack(onNavigate, "home")}>← Back</Button>
        <h2 style={{ fontSize: 28, margin: "8px 0 4px" }}>Letters & Sounds</h2>
        <p style={{ color: "var(--text-dim)", marginBottom: 20 }}>
          Tap any letter to hear it. Listen, repeat, master the sounds before words.
        </p>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(95px, 1fr))", gap: 10 }}>
          {letters.map((l, i) => (
            <button
              key={i}
              onClick={() => { setSelected(l); speak(l.char, lang.ttsCode, { code: pack.code, translit: l.name }); }}
              style={{
                background: selected?.char === l.char ? "var(--primary-dark)" : "var(--surface)",
                border: `2px solid ${selected?.char === l.char ? "var(--primary)" : "var(--border)"}`,
                borderRadius: "var(--radius)",
                padding: 16,
                color: "var(--text)",
                cursor: "pointer",
                textAlign: "center",
              }}
            >
              <div
                style={{
                  fontSize: 36,
                  fontWeight: 700,
                  direction: lang.rtl ? "rtl" : "ltr",
                  fontFamily: lang.rtl ? '"Noto Naskh Arabic", serif' : "inherit",
                }}
              >
                {l.char}
              </div>
              <div style={{ fontSize: 11, color: "var(--text-dim)", marginTop: 4 }}>{l.name}</div>
            </button>
          ))}
        </div>
        {selected && (
          <Card style={{ marginTop: 20, background: "var(--surface-hi)" }}>
            <div style={{ fontSize: 14, color: "var(--text-dim)" }}>Letter</div>
            <div style={{ fontSize: 22, fontWeight: 800 }}>{selected.name} ({selected.char})</div>
            <div style={{ marginTop: 8, fontSize: 14 }}><strong>Sound:</strong> {selected.sound}</div>
            <Button style={{ marginTop: 14 }} onClick={() => speak(selected.char, lang.ttsCode, { code: pack.code, translit: selected.name })}>
              <Icon name="speaker" /> Hear again
            </Button>
          </Card>
        )}
      </Container>
    </div>
  );
}

// =============================================================================
// VOCAB BROWSER
// =============================================================================

export function Vocab({ engine, pack, appState, onNavigate }) {
  const lang = LANGUAGES[pack.code];
  const all = pack.vocab || [];
  const categories = ["All", ...pack.categories];
  const [filter, setFilter] = useState("All");
  const [search, setSearch] = useState("");
  const [progress, setProgress] = useState({});

  useEffect(() => {
    engine.getProgress().then(setProgress);
  }, [engine]);

  // v104 — THE SEARCH BOX CRASHED THE SCREEN IN TEN LANGUAGES.
  //
  // It was:
  //
  //   !v.translation.toLowerCase().includes(q) && !v.translit.toLowerCase().includes(q)
  //
  // `translit` is absent on every Latin-script word — 612 of them, and in
  // Vietnamese, Yoruba, Somali and Tagalog that is the ENTIRE pack. So the
  // moment a query failed to match a translation, `.toLowerCase()` ran on
  // undefined and the whole screen fell through to the error boundary:
  //
  //   😵 Something went wrong — Cannot read properties of undefined (reading 'toLowerCase')
  //
  // In those four languages that was the first keystroke, every time.
  //
  // It also never looked at the word itself. You could not search a Spanish
  // pack for "hola", only for "hello" — on the screen called "My words".
  //
  // And it matched literally, which is the wrong bar for a learner on an
  // English keyboard: nobody hunting for "chào" is going to type the grave
  // accent, and in Yoruba they would need three dead keys and a sub-dot. The
  // query and the text are both folded to bare letters before comparing, so
  // "chao" finds "chào" and "gbogbo" finds "gbogbo" however it was typed —
  // while an exactly-typed query still matches, because folding is applied to
  // both sides.
  const q = foldForSearch(search);
  const filtered = all.filter((v) => {
    if (filter !== "All" && v.category !== filter) return false;
    if (!q) return true;
    return (
      foldForSearch(v.lemma).includes(q) ||
      foldForSearch(v.translation).includes(q) ||
      foldForSearch(v.translit).includes(q)
    );
  });

  // v69: group into category sections instead of one flat 150+-item scroll.
  // Each row is compact (no per-word Card chrome) — the mastery dots and
  // speak button stay, but padding drops from a full card to a hairline row.
  const grouped = useMemo(() => {
    const byCat = new Map();
    for (const v of filtered) {
      if (!byCat.has(v.category)) byCat.set(v.category, []);
      byCat.get(v.category).push(v);
    }
    return [...byCat.entries()];
  }, [filtered]);

  return (
    <div>
      <TopBar streak={appState.streak} gems={appState.gems} hearts={appState.hearts} totalXp={appState.totalXp} premium={appState.isPremium} />
      <Container style={{ maxWidth: 560 }}>
        <h2 style={{ fontSize: 26, marginTop: 8, marginBottom: 2 }}>Vocabulary</h2>
        <p style={{ fontSize: 13, color: "var(--text-dim)", marginBottom: 16 }}>{all.length} words · {filtered.length} shown</p>
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search…"
          aria-label="Search your words"
          type="search"
          style={{
            width: "100%",
            padding: 13,
            borderRadius: 14,
            background: "var(--surface)",
            border: "1px solid var(--border)",
            color: "var(--text)",
            fontSize: 15,
            boxSizing: "border-box",
            marginBottom: 12,
          }}
        />
        <div style={{ display: "flex", gap: 8, overflowX: "auto", paddingBottom: 8, marginBottom: 6 }}>
          {categories.map((c) => (
            <button
              key={c}
              onClick={() => setFilter(c)}
              style={{
                background: filter === c ? "var(--ink-solid)" : "var(--surface)",
                color: filter === c ? "var(--ink-on)" : "var(--text-dim)",
                border: `1px solid ${filter === c ? "var(--ink-solid)" : "var(--border)"}`,
                borderRadius: 999,
                padding: "7px 15px",
                fontSize: 12.5,
                fontWeight: 700,
                whiteSpace: "nowrap",
                flexShrink: 0,
                cursor: "pointer",
              }}
            >
              {c}
            </button>
          ))}
        </div>

        {grouped.map(([cat, words]) => (
          <div key={cat} style={{ marginTop: 20 }}>
            <div className="eyebrow" style={{ marginBottom: 8 }}>{cat} · {words.length}</div>
            <div style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: "var(--radius-lg)", boxShadow: "var(--shadow-card)", overflow: "hidden" }}>
              {words.map((v, i) => {
                const card = progress[v.id];
                const m = card ? masteryLevel(card) : 0;
                return (
                  <div
                    key={v.id}
                    style={{
                      display: "flex", alignItems: "center", gap: 12, padding: "11px 14px",
                      borderBottom: i < words.length - 1 ? "1px solid var(--surface-hi)" : "none",
                    }}
                  >
                    <button
                      onClick={() => speak(v.lemma, lang.ttsCode, { audioId: v.id, code: lang.code, translit: v.translit })}
                      aria-label={`Hear ${v.lemma}`}
                      style={{
                        background: "var(--surface-hi)", border: "none", borderRadius: "50%",
                        width: 34, height: 34, fontSize: 15, cursor: "pointer", color: "var(--text-dim)",
                        flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center",
                      }}
                    >
                      <Icon name="speaker" size={16} />
                    </button>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ display: "flex", alignItems: "baseline", gap: 8, flexWrap: "wrap" }}>
                        <span
                          style={{
                            fontSize: 16, fontWeight: 800, color: "var(--ink)",
                            direction: lang.rtl ? "rtl" : "ltr",
                            fontFamily: lang.rtl ? '"Noto Naskh Arabic", serif' : "inherit",
                          }}
                        >
                          {v.lemma}
                        </span>
                        <span style={{ fontSize: 12, color: "var(--text-mute)", fontStyle: "italic" }}>{v.translit}</span>
                      </div>
                      <div style={{ fontSize: 13, color: "var(--text-dim)", marginTop: 1 }}>{v.translation}</div>
                    </div>
                    <div style={{ display: "flex", gap: 3, flexShrink: 0, width: 44 }}>
                      {[0, 1, 2, 3, 4].map((di) => (
                        <div
                          key={di}
                          style={{
                            flex: 1, height: 4, borderRadius: 999,
                            background: di < m ? "var(--primary)" : "var(--surface-hi)",
                          }}
                        />
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ))}

        {grouped.length === 0 && (
          <div style={{ textAlign: "center", padding: 40, color: "var(--text-dim)", fontSize: 14 }}>
            No words match “{search}”.
          </div>
        )}
      </Container>
    </div>
  );
}

// =============================================================================
// PROFILE
// =============================================================================

export function Profile({ engine, pack, stats, appState, onNavigate, onSwitchLanguage }) {
  const lang = LANGUAGES[pack.code];
  const [unitProgress, setUnitProgress] = useState([]);
  const [masteryBreakdown, setMasteryBreakdown] = useState({ new: 0, learning: 0, familiar: 0, mastered: 0 });

  const last7Days = useMemo(() => {
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(Date.now() - (6 - i) * 86400000);
      const xp = (appState.sessions || [])
        .filter((s) => new Date(s.ts).toDateString() === d.toDateString())
        .reduce((sum, s) => sum + (s.xp || 0), 0);
      return { day: d.toLocaleDateString("en", { weekday: "short" })[0], xp, isToday: i === 6 };
    });
  }, [appState.sessions]);
  const maxXp = Math.max(...last7Days.map((d) => d.xp), 30);

  // Words learned this week
  const wordsThisWeek = useMemo(() => {
    const sevenDaysAgo = Date.now() - 7 * 86400000;
    return (appState.sessions || [])
      .filter((s) => new Date(s.ts).getTime() >= sevenDaysAgo)
      .reduce((sum, s) => sum + (s.correct || 0), 0);
  }, [appState.sessions]);

  // Total study time this week (minutes)
  const studyMinsThisWeek = useMemo(() => {
    const sevenDaysAgo = Date.now() - 7 * 86400000;
    const ms = (appState.sessions || [])
      .filter((s) => new Date(s.ts).getTime() >= sevenDaysAgo)
      .reduce((sum, s) => sum + (s.durationMs || 0), 0);
    return Math.round(ms / 60000);
  }, [appState.sessions]);

  // Load unit + mastery breakdown from engine
  useEffect(() => {
    if (!engine) return;
    let cancelled = false;
    Promise.all([engine.getUnitProgress(), engine.getProgress()]).then(([units, progress]) => {
      if (cancelled) return;
      setUnitProgress(units);
      // Bucket each word by mastery level
      const breakdown = { new: 0, learning: 0, familiar: 0, mastered: 0 };
      for (const v of pack.vocab || []) {
        const card = progress[v.id];
        if (!card || card.reps === 0) breakdown.new++;
        else if (card.reps < 3) breakdown.learning++;
        else if (masteryLevel(card) >= 4) breakdown.mastered++;
        else breakdown.familiar++;
      }
      setMasteryBreakdown(breakdown);
    });
    return () => { cancelled = true; };
  }, [engine, pack.vocab, stats]);

  const totalWords = pack.vocab?.length || 0;
  const masteryTotal = Math.max(1, totalWords);

  return (
    <div>
      <TopBar streak={appState.streak} gems={appState.gems} hearts={appState.hearts} totalXp={appState.totalXp} premium={appState.isPremium} />
      <Container>
        <div className="hero-premium" style={{ textAlign: "center", position: "relative" }}>
          {/* v57: Settings moved off the bottom nav — it lives here now */}
          <button
            onClick={() => onNavigate("settings")}
            aria-label="Settings"
            style={{
              position: "absolute", top: 14, right: 14,
              background: "var(--surface-hi)", border: "1px solid var(--border)",
              borderRadius: 999, width: 44, height: 44, cursor: "pointer", color: "var(--text-dim)",
              display: "flex", alignItems: "center", justifyContent: "center",
            }}
          >
            <Icon name="settings" size={18} />
          </button>
          <div className="profile-native" lang={pack.code} dir={lang.rtl ? "rtl" : "ltr"} style={{ fontFamily: scriptFont(pack.code, '"Fraunces", Georgia, serif') }}>{lang.nativeName}</div>
          <div style={{ fontFamily: '"Fraunces", Georgia, serif', fontSize: 20, fontWeight: 500, marginTop: 8, color: "var(--ink)" }}>Learning {lang.name}</div>
          <div style={{ color: "var(--text-dim)", fontSize: 13.5, marginTop: 2 }}>{lang.tagline}</div>
        </div>

        {/* This week summary */}
        <h3 className="eyebrow" style={{ marginTop: 22, marginBottom: 10 }}>This week</h3>
        <div className="stat-strip" style={{ marginBottom: 18 }}>
          <div className="stat-cell">
            <div className="stat-value">{wordsThisWeek}</div>
            <div className="stat-label">Words</div>
          </div>
          <div className="stat-cell">
            <div className="stat-value">{studyMinsThisWeek}</div>
            <div className="stat-label">Minutes</div>
          </div>
          <div className="stat-cell">
            <div className="stat-value">{appState.streak}</div>
            <div className="stat-label">Day streak</div>
          </div>
        </div>

        {/* 7-day chart */}
        <Card>
          <div style={{ fontSize: 14, fontWeight: 800, marginBottom: 16 }}>XP earned (last 7 days)</div>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "end", gap: 8, height: 100 }}>
            {last7Days.map((d, i) => (
              <div key={i} style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", gap: 6 }}>
                <div style={{ fontSize: 11, color: "var(--text-dim)" }}>{d.xp || ""}</div>
                {/* v107: scaled, not resized — animating `height` re-runs layout
                    every frame (the rule audit-motion enforces for the CSS file;
                    inline styles slipped past it). */}
                <div
                  style={{
                    width: "100%",
                    height: 80,
                    background: d.xp > 0 ? (d.isToday ? "var(--accent)" : "var(--primary)") : "var(--surface-hi)",
                    borderRadius: 6,
                    transformOrigin: "bottom",
                    transform: `scaleY(${Math.max(4, (d.xp / maxXp) * 80) / 80})`,
                    transition: "transform 0.4s",
                  }}
                />
                <div style={{ fontSize: 11, color: d.isToday ? "var(--accent)" : "var(--text-dim)", fontWeight: 700 }}>{d.day}</div>
              </div>
            ))}
          </div>
          {/* An all-empty chart said nothing at all; say what it's waiting for. */}
          {last7Days.every((d) => !d.xp) && (
            <div style={{ fontSize: 12, color: "var(--text-dim)", textAlign: "center", marginTop: 10 }}>
              No XP yet this week — one lesson starts the chart.
            </div>
          )}
        </Card>

        {/* Mastery breakdown */}
        <Card>
          <div style={{ fontSize: 14, fontWeight: 800, marginBottom: 12 }}>
            Word mastery <span style={{ color: "var(--text-dim)", fontWeight: 400 }}>({totalWords} total)</span>
          </div>
          <div style={{ display: "flex", height: 14, borderRadius: 999, overflow: "hidden", marginBottom: 12 }}>
            <div style={{ width: `${(masteryBreakdown.mastered / masteryTotal) * 100}%`, background: "var(--purple)" }} />
            <div style={{ width: `${(masteryBreakdown.familiar / masteryTotal) * 100}%`, background: "var(--primary)" }} />
            <div style={{ width: `${(masteryBreakdown.learning / masteryTotal) * 100}%`, background: "var(--accent)" }} />
            <div style={{ width: `${(masteryBreakdown.new / masteryTotal) * 100}%`, background: "var(--surface-hi)" }} />
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px 28px", fontSize: 12 }}>
            <MasteryRow color="var(--purple)" label="Mastered" count={masteryBreakdown.mastered} />
            <MasteryRow color="var(--primary)" label="Familiar" count={masteryBreakdown.familiar} />
            <MasteryRow color="var(--accent)" label="Learning" count={masteryBreakdown.learning} />
            <MasteryRow color="var(--surface-hi)" label="Not seen" count={masteryBreakdown.new} />
          </div>
        </Card>

        {/* Per-unit progress */}
        {unitProgress.length > 0 && (
          <Card>
            <div style={{ fontSize: 14, fontWeight: 800, marginBottom: 14 }}>Unit progress</div>
            {unitProgress.map((u) => (
              <div key={u.id} style={{ marginBottom: 10 }}>
                <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}>
                  <div style={{ fontSize: 13, fontWeight: 700 }}>
                    {u.title}
                  </div>
                  <div style={{ fontSize: 12, color: "var(--text-dim)" }}>
                    {u.learned}/{u.total}
                  </div>
                </div>
                {/* v107: the shared ProgressBar slides a full-width fill into
                    place (composited) instead of animating width. */}
                <ProgressBar value={u.learned} max={u.total || 1} height={6} color={u.pct >= 1 ? "var(--accent)" : "var(--primary)"} />
              </div>
            ))}
          </Card>
        )}

        {/* LEVEL — capability ladder, derived from real XP */}
        {(() => {
          const lv = getLevel(appState.totalXp || 0);
          return (
            <Card>
              <div style={{ display: "flex", alignItems: "center", gap: 14, marginBottom: 12 }}>
                <div className="level-numeral" aria-hidden="true">{lv.level}</div>
                <div style={{ flex: 1 }}>
                  <div className="eyebrow">Level {lv.level}</div>
                  <div style={{ fontSize: 20, fontWeight: 800, color: "var(--ink)" }}>{lv.name}</div>
                </div>
              </div>
              {lv.next ? (
                <>
                  <ProgressBar value={Math.round(lv.progressPct * 100)} max={100} height={8} color="var(--accent)" />
                  <div style={{ fontSize: 12, color: "var(--text-dim)", marginTop: 6 }}>
                    {lv.xpToNext} XP to <strong>{lv.next.name}</strong>
                  </div>
                </>
              ) : (
                <div style={{ fontSize: 13, color: "var(--accent-text)", fontWeight: 700 }}>
                  The top of the ladder.
                </div>
              )}
            </Card>
          );
        })()}

        {/* TODAY'S MISSIONS — small purposeful goals */}
        {/* v118: "goals", not "missions" — Missions is the AI role-play tab. */}
        <h3 className="eyebrow" style={{ marginTop: 8, marginBottom: 12 }}>Today's goals</h3>
        <Card>
          {getDailyMissions(appState, pack).map((m, i, arr) => (
            <div key={m.id} style={{
              display: "flex",
              alignItems: "center",
              gap: 12,
              padding: "10px 0",
              borderBottom: i < arr.length - 1 ? "1px solid var(--border)" : "none",
              opacity: m.done ? 0.6 : 1,
            }}>
              <div style={{ width: 22, display: "flex", justifyContent: "center", color: m.done ? "var(--primary-text)" : "var(--text-mute)" }}>{m.done ? <Icon name="check" size={18} /> : <Icon name="dot" size={14} />}</div>
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: 14, fontWeight: 700, textDecoration: m.done ? "line-through" : "none" }}>
                  {m.label}
                </div>
                <div style={{ height: 5, background: "var(--surface-hi)", borderRadius: 999, marginTop: 5, overflow: "hidden" }}>
                  <div style={{ width: `${(m.progress / m.target) * 100}%`, height: "100%", background: m.done ? "var(--primary)" : "var(--accent)" }} />
                </div>
              </div>
              <div style={{ fontSize: 12, color: "var(--text-dim)", fontWeight: 700, minWidth: 36, textAlign: "right" }}>
                {m.progress}/{m.target}
              </div>
            </div>
          ))}
        </Card>

        {/* BADGES — real capabilities & honest consistency */}
        <h3 className="eyebrow" style={{ marginTop: 8, marginBottom: 12 }}>Milestones</h3>
        <Card style={{ padding: "4px 16px" }}>
          {(() => {
            const ctx = { stats, appState, pack };
            const earned = new Set(earnedBadges(ctx).map((b) => b.id));
            return BADGES.map((b, i) => {
              const has = earned.has(b.id);
              return (
                <div key={b.id} style={{
                  display: "flex", alignItems: "center", gap: 12, padding: "11px 0",
                  borderBottom: i < BADGES.length - 1 ? "1px solid var(--border)" : "none",
                }}>
                  <div style={{ width: 22, display: "flex", justifyContent: "center", color: has ? "var(--accent-text)" : "var(--text-mute)" }}>
                    {has ? <Icon name="check" size={18} /> : <Icon name="dot" size={14} />}
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 14, fontWeight: 700, color: has ? "var(--text)" : "var(--text-dim)" }}>{b.name}</div>
                    <div style={{ fontSize: 12.5, color: "var(--text-mute)", marginTop: 2, lineHeight: 1.4 }}>{b.desc}</div>
                  </div>
                  <span className="sr-only">{has ? "done" : "not yet"}</span>
                </div>
              );
            });
          })()}
        </Card>

        {/* PROGRESSION PATH — capability journey, not just numbers.
            Shows what the learner can now actually DO. Healthy motivation. */}
        <h3 className="eyebrow" style={{ marginTop: 24, marginBottom: 12 }}>Your journey</h3>
        <Card style={{ padding: 0, overflow: "hidden" }}>
          {(() => {
            // Build milestone context from available data
            let alphabetDone = false;
            try {
              const ap = JSON.parse(localStorage.getItem("alphabet_progress") || "{}");
              alphabetDone = Object.keys(ap[pack.code] || {}).length > 0;
            } catch {}
            // v103 — this counted sessions of type "reading", and nothing in
            // the app writes one, so "First real text" could never be reached.
            // countPassagesRead reads the record that does exist.
            const passagesRead = countPassagesRead(appState);
            const daysStudied = new Set(
              (appState.sessions || []).map((s) => new Date(s.ts).toDateString())
            ).size;
            const mctx = {
              learned: stats.learned || 0,
              mastered: stats.mastered || 0,
              alphabetDone,
              passagesRead,
              daysStudied,
            };
            const milestones = getProgressionMilestones(mctx);
            return milestones.map((m, i) => {
              const isLast = i === milestones.length - 1;
              return (
                <div
                  key={m.id}
                  style={{
                    display: "flex",
                    gap: 14,
                    padding: "14px 16px",
                    borderBottom: isLast ? "none" : "1px solid var(--border)",
                    opacity: m.reached ? 1 : 0.45,
                  }}
                >
                  <div style={{
                    width: 38,
                    height: 38,
                    borderRadius: "50%",
                    flexShrink: 0,
                    background: m.reached ? "var(--primary-soft)" : "var(--surface-hi)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    fontSize: 20,
                    filter: m.reached ? "none" : "grayscale(1)",
                  }}>
                    {m.reached ? <Icon name="check" size={18} /> : <Icon name="lock" size={16} />}
                  </div>
                  <div style={{ flex: 1 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <span style={{ fontSize: 14, fontWeight: 800 }}>{m.label}</span>
                      {m.reached && (
                        <span style={{ fontSize: 11, color: "var(--primary-text)", fontWeight: 600 }}>reached</span>
                      )}
                    </div>
                    <div style={{ fontSize: 12, color: "var(--text-dim)", marginTop: 2, lineHeight: 1.4 }}>
                      {m.capability}
                    </div>
                  </div>
                </div>
              );
            });
          })()}
        </Card>

        <Button variant="secondary" style={{ marginTop: 16 }} onClick={onSwitchLanguage}>
          Switch language
        </Button>

      </Container>
    </div>
  );
}

function MasteryRow({ color, label, count }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
      <div style={{ width: 10, height: 10, borderRadius: 999, background: color, flexShrink: 0 }} />
      <div style={{ fontSize: 12, color: "var(--text-dim)" }}>{label}</div>
      <div style={{ fontSize: 12, fontWeight: 700, marginLeft: "auto" }}>{count}</div>
    </div>
  );
}

// =============================================================================
// SETTINGS
// =============================================================================

export function Settings({ appState, setAppState, onResetAll, onNavigate, pack, profile, mutateProfile }) {
  return (
    <div>
      <TopBar streak={appState.streak} gems={appState.gems} hearts={appState.hearts} totalXp={appState.totalXp} premium={appState.isPremium} />
      <Container>
        <h2 style={{ fontSize: 26, marginTop: 8 }}>Settings</h2>
        <Card>
          {/* v121: the one list (engine/dailyGoal.js) — the same as sign-up. */}
          <Row
            label="Daily goal"
            sub={`${goalMinutesLabel(appState.dailyGoalXp)} · ${goalFor(appState.dailyGoalXp).xp} XP`}
            control={
              <select
                aria-label="Daily goal"
                value={goalFor(appState.dailyGoalXp).xp}
                onChange={(e) => setAppState((s) => ({ ...s, dailyGoalXp: parseInt(e.target.value) }))}
                style={{
                  background: "var(--surface-hi)",
                  color: "var(--text)",
                  border: "1px solid var(--border)",
                  borderRadius: 8,
                  padding: 8,
                }}
              >
                {DAILY_GOALS.map((g) => (
                  <option key={g.xp} value={g.xp}>{g.label} · {g.mins} min</option>
                ))}
              </select>
            }
          />
          {/* v121: it never applied to course lessons, which are built around
              their words (the guide says how long each takes). Say so. */}
          <Row
            label="Practice length"
            sub={`${appState.sessionSize || 6} questions in reviews and practice. Course lessons are as long as their words need.`}
            control={
              <select
                aria-label="Questions per practice session"
                value={appState.sessionSize || 6}
                onChange={(e) => setAppState((s) => ({ ...s, sessionSize: parseInt(e.target.value) }))}
                style={{
                  background: "var(--surface-hi)",
                  color: "var(--text)",
                  border: "1px solid var(--border)",
                  borderRadius: 8,
                  padding: 8,
                }}
              >
                <option value={4}>Short (4)</option>
                <option value={6}>Normal (6)</option>
                <option value={10}>Long (10)</option>
                <option value={15}>Marathon (15)</option>
              </select>
            }
          />
          <Row
            label="Show pronunciation hints"
            sub="The 'say it like' phonetic guide under words (turn off if you prefer audio only)"
            control={
              <Switch label="Show pronunciation hints" on={appState.showRomanization !== false}
                onChange={(v) => setAppState((s) => ({ ...s, showRomanization: v }))} />
            }
          />
          <Row
            label="Sound effects"
            sub="Chimes when you get answers right or wrong"
            control={
              <Switch label="Sound effects" on={appState.soundEffects !== false}
                onChange={(v) => setAppState((s) => ({ ...s, soundEffects: v }))} />
            }
          />
        </Card>

        {/* v74 — the voice the learner actually hears, and their choice of it. */}
        <ExerciseSettings appState={appState} setAppState={setAppState} />
        <React.Suspense fallback={<div className="voice-panels-wait" aria-hidden="true" />}>
          <DialectSettings langCode={pack?.code || appState.currentLanguage} profile={profile} mutateProfile={mutateProfile} />
          <VoiceSettings appState={appState} setAppState={setAppState} langCode={pack?.code || appState.currentLanguage} />
        </React.Suspense>

        {/* Theme picker */}
        <h3 className="eyebrow" style={{ marginTop: 24, marginBottom: 12 }}>Theme</h3>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 10, marginBottom: 16 }}>
          {Object.entries(THEMES).map(([key, theme]) => {
            const isSelected = resolveTheme(appState.theme) === key;
            return (
              <button
                key={key}
                aria-pressed={isSelected}
                onClick={() => setAppState((s) => ({ ...s, theme: key, themeSettled: true }))}
                style={{
                  background: theme.vars["--surface"],
                  border: `1.5px solid ${isSelected ? theme.vars["--primary"] : theme.vars["--border"]}`,
                  borderRadius: "var(--radius-lg)",
                  padding: 14,
                  cursor: "pointer",
                  textAlign: "center",
                  color: theme.vars["--text"],
                  position: "relative",
                  minHeight: 110,
                  boxShadow: isSelected ? theme.vars["--shadow-deep"] || "var(--shadow-card)" : "none",
                }}
              >
                {/* The palette itself, not a picture of a mood: ground, surface, accent. */}
                <div aria-hidden="true" style={{ display: "flex", justifyContent: "center", gap: 4, marginBottom: 8 }}>
                  {["--bg", "--surface-hi", "--accent"].map((v) => (
                    <span key={v} style={{ width: 18, height: 18, borderRadius: 6, background: theme.vars[v], border: `1px solid ${theme.vars["--border"]}` }} />
                  ))}
                </div>
                <div style={{ fontSize: 13, fontWeight: 800, marginBottom: 2 }}>{theme.name}</div>
                <div style={{ fontSize: 10, opacity: 0.7, lineHeight: 1.3 }}>{theme.description}</div>
                {isSelected && (
                  <div style={{
                    position: "absolute",
                    top: 6,
                    right: 6,
                    background: theme.vars["--primary"],
                    color: theme.vars["--on-primary"],
                    borderRadius: "50%",
                    width: 20,
                    height: 20,
                    fontSize: 12,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    fontWeight: 800,
                  }}>
                    <Icon name="check" size={13} />
                  </div>
                )}
              </button>
            );
          })}
        </div>

        <Button
          variant="secondary"
          style={{ marginBottom: 12 }}
          onClick={() => setAppState((s) => ({ ...s, tutorialSeen: false }))}
        >
          Show the tutorial again
        </Button>

        <Button
          variant="secondary"
          style={{ marginBottom: 12 }}
          onClick={() => onNavigate && onNavigate("testout")}
        >
          Test out (skip ahead if you already know it)
        </Button>

        {/* v81 — offline. The course is already local; this makes the audio local
            too, for someone who knows they're about to lose signal. */}
        <h3 className="eyebrow" style={{ marginTop: 26, marginBottom: 10 }}>Offline</h3>
        <DownloadLanguage pack={pack} langName={LANGUAGES[pack?.code]?.name || "this language"} />

        {/* v77 — privacy, AI and the law, in the app rather than on a website
            nobody visits. Grouped together because that's how people look for
            them, and because a reviewer opening the app needs to find them
            without a tour. */}
        <PrivacyAndAi appState={appState} setAppState={setAppState} onNavigate={onNavigate} onResetAll={onResetAll} />
        <Card style={{ marginTop: 16, fontSize: 12, color: "var(--text-mute)", textAlign: "center" }}>
          <img className="brand-mark" src="/mark-160.webp" alt="Zaban" width="48" height="48" style={{ width: 48, height: 48, objectFit: "contain", margin: "0 auto 8px", display: "block", opacity: 0.85 }} />
          <div style={{ fontWeight: 800, fontSize: 15, color: "var(--text-dim)", marginBottom: 2 }}>Zaban</div>
          Built with love for the languages the world forgets.
          <div style={{ marginTop: 4, fontStyle: "italic" }}>Language connects us.</div>
        </Card>
      </Container>
    </div>
  );
}

// =============================================================================
// PRIVACY, AI AND YOUR DATA (v77)
//
// The three things a person is entitled to be able to do without asking anyone:
// read what the app does, take their data with them, and destroy it. Plus the
// one switch that turns the AI off after they've already said yes — consent you
// can't withdraw isn't consent.
// =============================================================================
function PrivacyAndAi({ appState, setAppState, onNavigate, onResetAll }) {
  const [exported, setExported] = useState(null);
  const [busy, setBusy] = useState(false);
  const reports = appState?.aiReports || [];
  const on = aiAccepted(appState);

  // v118 — restore from a backup file (importData.js). The file is read and
  // checked first and shown to the learner; storage is only touched on confirm.
  const [backup, setBackup] = useState(null);   // { ok, data, summary } | { ok: false, reason }
  const [restoring, setRestoring] = useState(false);
  const [protectedStore, setProtectedStore] = useState(null);
  useEffect(() => {
    let live = true;
    try { navigator.storage?.persisted?.().then((p) => { if (live) setProtectedStore(!!p); }).catch(() => {}); } catch {}
    return () => { live = false; };
  }, []);
  async function pickBackup(e) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    // v119: loaded when used — it's in nobody's first download.
    try { const { readBackup } = await import("../legal/importData.js"); setBackup(readBackup(await file.text())); }
    catch { setBackup({ ok: false, reason: "That file couldn't be read." }); }
  }
  async function doRestore() {
    if (!backup?.ok) return;
    setRestoring(true);
    try {
      const { restoreBackup } = await import("../legal/importData.js");
      await restoreBackup(backup.data, getStorage());
      // Reload so every screen reads the restored state through the normal loader.
      window.location.reload();
    } catch {
      setRestoring(false);
      setBackup({ ok: false, reason: "The backup couldn't be written. If you're in private browsing, storage may be blocked." });
    }
  }

  async function doExport() {
    setBusy(true);
    try {
      const { downloadExport } = await import("../legal/exportData.js");
      const n = await downloadExport();
      setExported(n);
    } catch {
      setExported(-1);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <h3 className="eyebrow" style={{ marginTop: 26, marginBottom: 10 }}>Privacy, AI and your data</h3>

      <Card style={{ marginBottom: 12 }}>
        <Row
          label="AI conversation features"
          sub={
            on
              ? "On. Your text and a short summary of your practice record go to Anthropic when you use them."
              : aiDeclined(appState)
              ? "Off. Everything else in the app works exactly as it does now."
              : `Not set up yet. You'll be asked the first time you open a conversation. Needs ${AI_MIN_AGE}+.`
          }
          // v121: a switch only while it's on — this is where it's turned OFF.
          // Turning it on needs the full disclosure, which comes with the
          // first conversation; a switch that could only ever be off read as
          // broken, and its note said "turn it back on" to people for whom it
          // had never been on.
          control={on ? (
            <Switch label="AI conversation features" on
              onChange={() => setAppState((s) => ({ ...s, aiConsent: { accepted: false, at: Date.now(), version: 1 } }))} />
          ) : null}
        />
        {!on && aiDeclined(appState) && (
          <div style={{ fontSize: 12, color: "var(--text-mute)", marginTop: -8 }} data-testid="ai-turn-on-note">
            You turned this off. To turn it on again, open Speak and start a
            conversation — the disclosure comes with it.
          </div>
        )}
      </Card>

      <div className="chip-row" style={{ marginBottom: 14 }}>
        <button className="chip" onClick={() => onNavigate?.("legal", { policy: "privacy" })}>Privacy policy</button>
        <button className="chip" onClick={() => onNavigate?.("legal", { policy: "ai" })}>About the AI</button>
        <button className="chip" onClick={() => onNavigate?.("legal", { policy: "terms" })}>Terms</button>
        <button className="chip" onClick={() => onNavigate?.("legal", { policy: "credits" })} data-testid="open-credits">Credits</button>
      </div>

      <Button variant="secondary" style={{ marginBottom: 12 }} disabled={busy} onClick={doExport}>
        {busy ? "Building your file…" : "Export everything the app holds about you (a backup file)"}
      </Button>
      {exported !== null && (
        <div style={{ fontSize: 12.5, color: exported < 0 ? "var(--danger)" : "var(--text-dim)", marginTop: -6, marginBottom: 12 }}>
          {exported < 0
            ? "Couldn't build the file. If you're in private browsing, storage may be blocked."
            : `Saved — ${exported} record${exported === 1 ? "" : "s"}, as JSON. That's the whole of it; there's no copy anywhere else.`}
        </div>
      )}

      {/* v118 — and the way back. */}
      <label className="restore-pick" data-testid="restore-pick">
        <input type="file" accept="application/json,.json" onChange={pickBackup} data-testid="restore-input" />
        <span>Restore from a backup file</span>
      </label>
      <div style={{ fontSize: 12.5, color: "var(--text-mute)", margin: "6px 0 12px", lineHeight: 1.5 }} data-testid="storage-note">
        Your progress lives only in this browser.{" "}
        {protectedStore === true
          ? "The browser has agreed to keep it."
          : "A browser can clear a site's saved data, so a backup file now and then is worth having."}
      </div>
      {backup && !backup.ok && (
        <div role="alert" data-testid="restore-error" style={{ fontSize: 13, color: "var(--danger-text)", marginBottom: 12 }}>{backup.reason}</div>
      )}
      {backup?.ok && (
        <Card style={{ marginBottom: 12, borderColor: "var(--accent)" }} data-testid="restore-confirm">
          <div style={{ fontWeight: 700, marginBottom: 6 }}>Restore this backup?</div>
          <div style={{ fontSize: 13.5, color: "var(--text-dim)", lineHeight: 1.55, marginBottom: 10 }}>
            {backup.summary.exportedAt ? <>Saved on {new Date(backup.summary.exportedAt).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" })}. </> : null}
            {backup.summary.languages.length > 0
              ? <>It holds {backup.summary.languages.map((l) => `${LANGUAGES[l.code]?.name || l.code} (${l.words} word${l.words === 1 ? "" : "s"})`).join(", ")}{backup.summary.streak ? `, and a ${backup.summary.streak}-day streak` : ""}.</>
              : <>It holds a learner with no words learned yet.</>}
          </div>
          <div style={{ fontSize: 13.5, color: "var(--text)", lineHeight: 1.55, marginBottom: 12 }}>
            It <strong>replaces</strong> everything on this device: what's here now will be gone. Download a backup of this device first if you might want it.
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
            <Button variant="secondary" onClick={() => setBackup(null)} disabled={restoring}>Cancel</Button>
            <Button onClick={doRestore} disabled={restoring} data-testid="restore-go">{restoring ? "Restoring…" : "Replace and restore"}</Button>
          </div>
        </Card>
      )}

      {reports.length > 0 && (
        <Card style={{ marginBottom: 12 }}>
          <div style={{ fontWeight: 700, marginBottom: 4 }}>
            AI replies you flagged ({reports.length})
          </div>
          <div style={{ fontSize: 12.5, color: "var(--text-dim)", marginBottom: 10 }}>
            Held on this device — this app has no reporting server, and saying a
            report had been filed when it hadn't would be worse than saying so.
            They go out with your export.
          </div>
          {reports.slice(-5).reverse().map((r, i) => (
            <div key={i} style={{ fontSize: 12, color: "var(--text-mute)", borderTop: "1px solid var(--border)", padding: "8px 0" }}>
              <span style={{ opacity: 0.7 }}>{new Date(r.ts).toLocaleDateString()} · {r.context?.where || "conversation"} — </span>
              {String(r.text || "").slice(0, 120)}
            </div>
          ))}
          <button
            className="quiet-link"
            onClick={() => setAppState((s) => ({ ...s, aiReports: [] }))}
          >
            clear the list
          </button>
        </Card>
      )}

      <Button
        variant="secondary"
        style={{ color: "var(--danger)", borderColor: "var(--danger)" }}
        onClick={() => {
          if (confirm("Delete everything? Your progress, streak, review schedule and settings all go, permanently. There is no copy anywhere else, so this cannot be undone.")) onResetAll();
        }}
      >
        Delete all my data
      </Button>
      <div style={{ fontSize: 12, color: "var(--text-mute)", marginTop: 6, marginBottom: 4 }}>
        Erases everything on this device. Export first if you want to keep it.
      </div>
    </>
  );
}

// v121: one kind of on/off control in Settings (the exercise toggles' look).
function Switch({ label, on, onChange }) {
  return (
    <button type="button" className={`ex-toggle${on ? " ex-on" : ""}`} role="switch" aria-checked={!!on}
      aria-label={label} onClick={() => onChange(!on)}>
      <span className="ex-knob" />
    </button>
  );
}

function Row({ label, sub, control }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 14, marginBottom: 16 }}>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontWeight: 700 }}>{label}</div>
        <div style={{ fontSize: 13, color: "var(--text-dim)" }}>{sub}</div>
      </div>
      {control}
    </div>
  );
}

// =============================================================================
// UPGRADE
// =============================================================================

export function Upgrade({ appState, onNavigate }) {
  // v115 — THIS SCREEN USED TO SELL THINGS THAT DON'T EXIST. Its price buttons
  // set isPremium without taking a payment, under "Unlimited hearts — never get
  // blocked mid-lesson" (hearts block nothing), "No ads" (there are none),
  // "Advanced stats" and "Custom study lists" (neither exists). There is no paid
  // plan, so the screen says so, and what is true instead.
  return (
    <div>
      <TopBar streak={appState.streak} />
      <Container>
        <Button variant="ghost" onClick={() => goBack(onNavigate, "profile")}>← Back</Button>
        <div style={{ marginTop: 24, maxWidth: 560 }}>
          <div className="eyebrow">Zaban</div>
          <h1 style={{ fontSize: 32, margin: "8px 0 12px", lineHeight: 1.15 }}>Everything here is free</h1>
          <p style={{ color: "var(--text-dim)", lineHeight: 1.6 }}>
            There's no paid plan. Every course, lesson and exercise is open, works offline, and nothing is
            taken away for a wrong answer. The AI conversations depend on whether this deployment has them
            switched on; where it does, they're free too.
          </p>
        </div>
      </Container>
    </div>
  );
}
