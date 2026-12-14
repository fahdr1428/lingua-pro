// =============================================================================
// verify-urdu-audio.mjs (v122) — what an Urdu learner hears, in a real browser.
//
// A phone with no Urdu voice (every iPhone) and no recording for the word is
// the case that matters: the app hands the word to a Hindi voice in
// Devanagari. Until v122 that Devanagari was guessed from the romanisation
// and said the wrong word for many of them (dikhana "to show" → दिखना "to be
// seen"). This opens Urdu lessons on such a phone and records exactly what
// the voice is given:
//   · every word read out is the hand-spelled Devanagari (urduDevanagari.js),
//     which loads with the Urdu pack — not the letter-by-letter guess;
//   · the voice used is the Hindi one, and nothing is read in Urdu script
//     (which a Hindi voice would skip or spell out);
//   · a word with a real recording (v122: 53, from Wikimedia Commons) plays
//     the recording, and isn't also handed to the Hindi voice.
//
//   npx vite preview --port 4173 --strictPort &
//   node scripts/verify-urdu-audio.mjs
// =============================================================================

import { chromium } from "playwright";
import { LAST_UPDATED } from "../src/legal/basics.js";
import { WORDS } from "../src/audio/urduDevanagari.js";
import { toDevanagari } from "../src/audio/romanise.js";
import { loadPack } from "./lib/inventory.mjs";
import { loadCourse } from "../src/engine/guided.js";
import { hasRecording } from "../src/data/audioIndex.js";
import { AUDIO_CREDITS } from "../src/legal/audioCredits.js";

const BASE = process.env.BASE || "http://localhost:4173";
const problems = [];
const fail = (m) => { console.log("    ✗ " + m); problems.push(m); };
const ok = (m) => console.log("    ✓ " + m);

const speechStub = () => {
  const voices = [{ name: "Hindi (India)", lang: "hi-IN", localService: true, default: false, voiceURI: "hi" }];
  window.__spoken = [];
  window.SpeechSynthesisUtterance = class { constructor(t) { this.text = t; } };
  Object.defineProperty(window, "speechSynthesis", {
    configurable: true,
    value: {
      getVoices: () => voices,
      speak: (u) => { window.__spoken.push({ text: u.text, lang: u.lang || u.voice?.lang || "" }); setTimeout(() => u.onend && u.onend(), 300); },
      cancel() {}, pause() {}, resume() {}, speaking: false, pending: false, paused: false,
      addEventListener() {}, removeEventListener() {}, onvoiceschanged: null,
    },
  });
};

const consent = { terms: true, ageConfirmed: 13, at: 1, policyVersion: LAST_UPDATED };
const app = { onboarded: true, currentLanguage: "ur", tutorialSeen: true, dailyGoalXp: 35, goalAsked: true, soundEffects: false, sessionSize: 8, consent, themeSettled: true, theme: "ink" };
const pack = loadPack("ur");
const course = await loadCourse(pack);
const lessons = course.modules.flatMap((m) => m.lessons).filter((l) => l.kind === "words").slice(0, 3);

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || "/opt/pw-browsers/chromium" });
const heardAll = [];
for (const l of lessons) {
  const ctx = await browser.newContext({ viewport: { width: 414, height: 860 } });
  await ctx.addInitScript(speechStub);
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const mp3s = [];
  page.on("response", (r) => { const m = r.url().match(/\/audio\/ur\/(ur_\d+)\.mp3/); if (m) mp3s.push({ id: m[1], status: r.status() }); });
  await page.route("**/api/**", (r) => r.fulfill({ status: 404, body: "" }));
  await page.goto(BASE, { waitUntil: "load" });
  await page.evaluate(([a, s]) => { localStorage.clear(); localStorage.setItem("lingua:app", a); sessionStorage.setItem("lingua:nav", JSON.stringify({ stack: JSON.parse(s), index: 0 })); },
    [JSON.stringify(app), JSON.stringify([{ screen: "home" }, { screen: "lesson", params: { mode: "guided", filter: { lesson: l.id } } }])]);
  await page.reload({ waitUntil: "load" });
  await page.waitForTimeout(1200);
  await page.evaluate(() => { history.pushState({ linguaIndex: 1 }, ""); history.pushState({ linguaIndex: 99 }, ""); history.back(); });
  await page.waitForTimeout(1800);
  // The new-word cards read each word as they turn; tap through them, and
  // tap any speaker button on the way.
  for (let i = 0; i < 14; i++) {
    await page.evaluate(() => {
      const b = [...document.querySelectorAll("#main button")].find((x) => /^(Next|Got it|I've got these|Continue|Start)/.test((x.innerText || "").trim()) && !x.disabled);
      const play = document.querySelector('#main button[aria-label*="Play"], #main button[aria-label*="Hear"], #main button[aria-label*="Listen"]');
      play?.click();
      b?.click();
    });
    await page.waitForTimeout(700);
  }
  const spoken = await page.evaluate(() => window.__spoken);
  heardAll.push(...spoken);
  const items = l.items.map((id) => pack.vocab.find((v) => v.id === id)).filter(Boolean);
  const right = new Map(items.map((v) => [v.lemma.split(/\s+/).map((w) => WORDS[w]).join(" "), v]));
  const guessed = new Map(items.map((v) => [toDevanagari(v.translit), v]));
  const said = spoken.map((s) => s.text);
  const rightSaid = said.filter((t) => right.has(t));
  const guessedSaid = said.filter((t) => guessed.has(t) && !right.has(t));
  const urduScript = said.filter((t) => /[؀-ۿ]/.test(t));
  if (!said.length) fail(`${l.id}: nothing was read aloud`);
  else if (guessedSaid.length) fail(`${l.id}: the Hindi voice was given the old guessed spelling: ${guessedSaid.join(", ")}`);
  else if (urduScript.length) fail(`${l.id}: the Hindi voice was given Urdu script it can't read: ${urduScript.join(", ")}`);
  else if (!rightSaid.length) fail(`${l.id}: none of the ${said.length} things read was a lesson word's hand spelling: ${said.slice(0, 5).join(", ")}`);
  else ok(`${l.id}: ${rightSaid.length} words read as spelled by hand (${rightSaid.slice(0, 4).join(", ")}…), all to the Hindi voice`);
  // v122: words with a real recording (Wikimedia Commons) play it — and the
  // Hindi voice isn't also given them.
  const recorded = items.filter((v) => hasRecording("ur", v.id));
  if (recorded.length) {
    const fetched = new Set(mp3s.filter((m) => m.status === 200 || m.status === 206 || m.status === 304).map((m) => m.id));
    const played = recorded.filter((v) => fetched.has(v.id));
    const alsoSpoken = recorded.filter((v) => said.includes(v.lemma.split(/\s+/).map((w) => WORDS[w]).join(" ")));
    if (!played.length) fail(`${l.id}: none of its ${recorded.length} recorded words (${recorded.map((v) => v.translit).join(", ")}) fetched its recording`);
    else if (alsoSpoken.length) fail(`${l.id}: recorded words also went to the Hindi voice: ${alsoSpoken.map((v) => v.translit).join(", ")}`);
    else ok(`${l.id}: real recordings played for ${played.map((v) => v.translit).join(", ")}, not the Hindi voice`);
  }
  if (spoken.some((s) => s.lang && !/^hi/.test(s.lang))) fail(`${l.id}: something was spoken with a non-Hindi voice: ${JSON.stringify(spoken.find((s) => !/^hi/.test(s.lang)))}`);
  if (errors.length) fail(`${l.id}: page errors: ${errors.join(" | ")}`);
  await ctx.close();
}
// v122: Settings → Credits names the speaker and licence of every recording.
{
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("**/api/**", (r) => r.fulfill({ status: 404, body: "" }));
  await page.goto(BASE, { waitUntil: "load" });
  await page.evaluate(([a, s]) => { localStorage.clear(); localStorage.setItem("lingua:app", a); sessionStorage.setItem("lingua:nav", JSON.stringify({ stack: JSON.parse(s), index: 0 })); },
    [JSON.stringify(app), JSON.stringify([{ screen: "home" }, { screen: "settings" }])]);
  await page.reload({ waitUntil: "load" });
  await page.waitForTimeout(1200);
  await page.evaluate(() => { history.pushState({ linguaIndex: 1 }, ""); history.pushState({ linguaIndex: 99 }, ""); history.back(); });
  await page.waitForTimeout(1400);
  const chip = page.locator("[data-testid=open-credits]");
  if (!(await chip.count())) fail("Settings has no Credits button");
  else {
    await chip.click();
    await page.waitForTimeout(900);
    const rows = page.locator("[data-testid^=credits-ur] .credit-row");
    const n = await rows.count();
    const onDisk = AUDIO_CREDITS.ur.rows.length;
    const body = (await page.locator("#main").innerText()).replace(/\s+/g, " ");
    const fromCommons = AUDIO_CREDITS.ur.rows.filter((r) => r.origin === "commons").length;
    const links = await page.locator("[data-testid^=credits-ur] a").evaluateAll((as) => as.map((a) => ({ href: a.href, target: a.target, rel: a.rel })));
    const bad = links.filter((a) => !/^https:\/\/(commons\.wikimedia\.org|creativecommons\.org)\//.test(a.href) || a.target !== "_blank" || !/noopener/.test(a.rel));
    if (n !== onDisk) fail(`Credits lists ${n} Urdu recordings, but ${onDisk} are in the app`);
    else if (links.length < 2 * fromCommons) fail(`Credits has ${links.length} links for ${fromCommons} Commons recordings (each needs its licence and its original)`);
    else if (bad.length) fail(`Credits links that aren't Commons/Creative Commons in a new tab: ${JSON.stringify(bad.slice(0, 2))}`);
    else if (/draft/i.test(body)) fail("the Credits page carries the policies' Draft warning");
    else if (!/Google Cloud/i.test(body) || !/Hindi/i.test(body)) fail("Credits doesn't say where the other voices come from (Google Cloud TTS, the Hindi fallback)");
    else ok(`Settings → Credits: ${n} Urdu recordings, each with its speaker, licence and original; the other voices explained`);
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT, fullPage: false });
  }
  if (errors.length) fail(`Credits: page errors: ${errors.join(" | ")}`);
  await ctx.close();
}
await browser.close();
console.log(problems.length ? `\n  ✗ ${problems.length} problems\n` : `\n  ✓ Urdu read to a Hindi voice is spelled by hand (${heardAll.length} things read)\n`);
process.exit(problems.length ? 1 : 0);
