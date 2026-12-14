#!/usr/bin/env node
// =============================================================================
// verify-compare-voice.mjs (v123) — "Hear yourself": after a miss in the
// Speak session, the learner records a take and hears the model, then
// themselves, with both shapes drawn.
//
// A fake microphone (Chromium's test device) and a fake recogniser that
// always mishears, so every prompt is a miss:
//
//   · a miss shows "Hear yourself"; recording stops by itself, then the model
//     plays and then the take (a blob: URL), and "You" can be replayed;
//   · the microphone is released after every take (no stream left live to
//     fight the recogniser on the next attempt);
//   · an Urdu word with a real recording draws the model's shape as well as
//     the learner's; "Say it again" right after still works;
//   · with the microphone refused, it says so instead of failing silently;
//   · no page errors, nothing wider than the phone.
//
//   npx vite preview --port 4173 --strictPort &
//   node scripts/verify-compare-voice.mjs
// =============================================================================

import { LAST_UPDATED } from "../src/legal/basics.js";
import { chromium } from "playwright";
import { readFileSync } from "node:fs";
import { hasRecording } from "../src/data/audioIndex.js";

const BASE = process.env.BASE || "http://localhost:4173";
const problems = [];
const fail = (m) => { console.log("    ✗ " + m); problems.push(m); };
const ok = (m) => console.log("    ✓ " + m);
const expect = (c, good, bad) => (c ? ok(good) : fail(bad));

const pack = JSON.parse(readFileSync("src/data/languages/ur.json", "utf8"));
const recorded = pack.vocab.filter((v) => hasRecording("ur", v.id));
const DAY = 86400000, now = Date.now();
const progress = Object.fromEntries(recorded.map((v) => [v.id, { difficulty: 5, stability: 3, reps: 2, lapses: 0, lastReview: now - 2 * DAY, nextReview: now + DAY, lastRating: 3 }]));
const app = {
  onboarded: true, currentLanguage: "ur", tutorialSeen: true, dailyGoalXp: 35, goalAsked: true, soundEffects: false, sessionSize: 8,
  theme: "ink", themeSettled: true, consent: { terms: true, ageConfirmed: 13, at: 1, policyVersion: LAST_UPDATED },
};

const init = () => {
  // A recogniser that always mishears.
  window.webkitSpeechRecognition = window.SpeechRecognition = class {
    start() {
      setTimeout(() => {
        const r = [{ transcript: "zzzz qqqq" }];
        r.isFinal = true;
        this.onresult?.({ results: [r] });
        this.onend?.();
      }, 250);
    }
    stop() {} abort() {}
  };
  // Every stream the page opens, to check each is closed again.
  window.__streams = [];
  const gum = navigator.mediaDevices?.getUserMedia?.bind(navigator.mediaDevices);
  if (gum) navigator.mediaDevices.getUserMedia = async (c) => { const s = await gum(c); window.__streams.push(s); return s; };
  // What was played, in order.
  window.__played = [];
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () { window.__played.push(this.src); return play.call(this); };
};

async function open(browser, { grant = true } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  if (grant) await ctx.grantPermissions(["microphone"], { origin: BASE });
  await ctx.addInitScript(init);
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("**/api/**", (r) => r.fulfill({ status: 404, body: "" }));
  await page.goto(BASE, { waitUntil: "load" });
  await page.evaluate(([a, p]) => {
    localStorage.clear();
    localStorage.setItem("lingua:app", a);
    localStorage.setItem("lingua:progress", p);
    sessionStorage.setItem("lingua:nav", JSON.stringify({ stack: [{ screen: "home" }, { screen: "speak" }], index: 0 }));
  }, [JSON.stringify(app), JSON.stringify({ ur: progress })]);
  await page.reload({ waitUntil: "load" });
  await page.waitForTimeout(1000);
  await page.evaluate(() => { history.pushState({ linguaIndex: 1 }, ""); history.pushState({ linguaIndex: 99 }, ""); history.back(); });
  await page.waitForTimeout(1400);
  await page.getByRole("button", { name: /Start speaking/i }).click();
  await page.waitForTimeout(900);
  return { ctx, page, errors };
}

async function miss(page) {
  await page.locator(".mic-big").click();
  await page.waitForSelector(".vslim", { timeout: 6000 });
  await page.waitForTimeout(500);
}

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || "/opt/pw-browsers/chromium",
  args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--autoplay-policy=no-user-gesture-required"],
});

console.log("\n  Hear yourself, after a miss");
{
  const { ctx, page, errors } = await open(browser);
  await miss(page);
  const band = (await page.locator(".vslim-band").innerText()).trim();
  expect(/Not yet|Close/.test(band) && await page.locator("[data-testid=compare-voice]").isVisible(),
    `a miss ("${band}") offers "Hear yourself"`, `after a miss ("${band}") there's no Hear yourself`);
  expect(await page.locator("[data-testid=compare-you]").isDisabled(), "\"You\" waits until there's a take", "\"You\" is playable before anything was recorded");

  await page.locator("[data-testid=compare-record]").click();
  await page.waitForTimeout(300);
  const wasRecording = (await page.locator("[data-testid=compare-voice]").getAttribute("data-state")) === "recording";
  // It stops by itself (a pause after speech, or six seconds), then plays model and take.
  await page.waitForFunction(() => document.querySelector("[data-testid=compare-voice]")?.dataset.state !== "recording", null, { timeout: 9000 }).catch(() => {});
  await page.waitForFunction(() => window.__played.some((u) => u.startsWith("blob:")), null, { timeout: 12000 }).catch(() => {});
  await page.waitForFunction(() => document.querySelector("[data-testid=compare-voice]")?.dataset.state === "idle", null, { timeout: 12000 }).catch(() => {});
  const played = await page.evaluate(() => window.__played);
  const live = await page.evaluate(() => window.__streams.filter((s) => s.getTracks().some((t) => t.readyState === "live")).length);
  expect(wasRecording, "Record yourself starts recording", "tapping Record yourself didn't start a recording");
  expect(played.some((u) => u.startsWith("blob:")), "the take stops by itself and plays back (after the model)", `nothing of the take was played: ${JSON.stringify(played)}`);
  expect(await page.locator("[data-testid=compare-you] svg.cmp-wave rect").count() > 3 && !(await page.locator("[data-testid=compare-you]").isDisabled()),
    "the take's shape is drawn, and it can be played again", "no shape for the take, or You can't be replayed");
  expect(live === 0, "the microphone is released after the take", `${live} microphone stream(s) still live after the take`);
  expect((await page.locator("[data-testid=compare-record]").innerText()).includes("Record again"), "and it offers to record again", "no Record again after a take");

  // An Urdu word with a real recording: its shape is drawn too.
  let modelShape = false, word = "";
  for (let i = 0; i < 6 && !modelShape; i++) {
    const native = (await page.locator(".vslim-native").innerText().catch(() => "")).trim();
    const v = recorded.find((x) => x.lemma === native);
    if (v) {
      await page.waitForSelector("[data-testid=compare-model] svg.cmp-wave rect", { timeout: 6000 }).catch(() => {});
      modelShape = await page.locator("[data-testid=compare-model] svg.cmp-wave rect").count() > 3;
      word = v.translit;
      break;
    }
    const next = page.getByRole("button", { name: /^(Move on|Finish)$/ });
    if (!(await next.count())) break;
    await next.click();
    await page.waitForTimeout(900);
    if (!(await page.locator(".mic-big").count())) break;
    await miss(page);
  }
  expect(modelShape, `a word with a real recording (${word || "none reached"}) draws the speaker's shape next to yours`, `no model shape for a recorded word (${word || "none reached"})`);

  // "Say it again" after comparing: the recogniser can still have the mic.
  await page.getByRole("button", { name: "Say it again" }).click();
  await page.waitForTimeout(400);
  await miss(page);
  expect(await page.locator(".vslim").count() > 0, "Say it again still listens afterwards", "the next attempt didn't get a verdict");
  const overflow = await page.evaluate(() => document.scrollingElement.scrollWidth - window.innerWidth);
  expect(overflow <= 1, "nothing wider than the phone", `the page scrolls sideways by ${overflow}px`);
  expect(!errors.length, "no page errors", `page errors: ${errors.join(" | ")}`);
  await ctx.close();
}

console.log("\n  With the microphone refused");
{
  const b2 = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || "/opt/pw-browsers/chromium", args: ["--use-fake-device-for-media-stream"] });
  const { ctx, page, errors } = await open(b2, { grant: false });
  await page.context().clearPermissions();
  await miss(page);
  await page.locator("[data-testid=compare-record]").click();
  await page.waitForFunction(() => /blocked|didn't work|No microphone/i.test(document.querySelector("[data-testid=compare-voice] [role=status]")?.innerText || ""), null, { timeout: 8000 }).catch(() => {});
  const msg = (await page.locator("[data-testid=compare-voice] [role=status]").innerText()).trim();
  expect(/blocked/i.test(msg), `it says so: "${msg}"`, `refused microphone: "${msg}"`);
  expect(!errors.length, "no page errors", `page errors: ${errors.join(" | ")}`);
  await ctx.close();
  await b2.close();
}

await browser.close();
console.log(problems.length ? `\n  ✗ ${problems.length} problems\n` : "\n  ✓ Hear yourself records, plays both voices back, and lets go of the microphone\n");
process.exit(problems.length ? 1 : 0);
