// =============================================================================
// verify-v121.mjs — an outside review of v120, re-walked in a real browser.
//
// Each block is one of the review's findings, checked the way the reviewer
// met it (a fresh browser, a phone-sized screen, the AI not set up):
//   1  one daily-goal list everywhere (sign-up no longer asks; Settings, the
//      results screen and Profile agree)
//   2  sign-up doesn't promise never to ask a name the guide then asks
//   3  the length setting says what it changes
//   4  no "Take … on a plane" where there are no recordings (Persian; Urdu has
//      recordings since v122)
//   6  a lesson's word tiles each say how they're said
//   9  no Missions tab or AI-only invitations while the AI is off — and they
//      come back when it's on
//  10  a new Home doesn't count progress five ways
//  11  for someone who can't read the script, "learn it" is the main button
//  12  the first word in a handful of taps, no tour; Home shorter
//  13  "I have a backup" on the welcome screen restores before sign-up
//  14  Settings: one kind of switch, none of them tiny; no "turn it back on"
//      for something never on
//  15  the welcome screen says who it's for
//  18  the lesson progress bar has a name a screen reader reads
//
//   npx vite preview --port 4173 --strictPort &
//   node scripts/verify-v121.mjs          # ONLY=ai,tiles for some sections
// =============================================================================

import { chromium } from "playwright";
import { LAST_UPDATED } from "../src/legal/basics.js";
import { DAILY_GOALS } from "../src/engine/dailyGoal.js";
import { EXPORT_VERSION } from "../src/legal/exportData.js";
import { loadPack } from "./lib/inventory.mjs";
import { loadCourse } from "../src/engine/guided.js";

const BASE = process.env.BASE || "http://localhost:4173";
// ONLY=welcome,signup,settings,ai,script,tiles runs just those sections.
const want = (k) => !process.env.ONLY || process.env.ONLY.split(",").includes(k);
const PHONE = { width: 390, height: 844 };
const problems = [];
const fail = (m) => { console.log("    ✗ " + m); problems.push(m); };
const ok = (m) => console.log("    ✓ " + m);
const expect = (cond, good, bad) => (cond ? ok(good) : fail(bad));

const consent = { terms: true, ageConfirmed: 13, at: 1, policyVersion: LAST_UPDATED };
const appSeed = (code, extra = {}) => ({
  onboarded: true, currentLanguage: code, tutorialSeen: true, dailyGoalXp: 35, totalXp: 0, streak: 0,
  soundEffects: false, sessionSize: 8, consent, themeSettled: true, theme: "ink", ...extra,
});

/** A browser page. `ai`: "off" (the endpoint answers 404), "on" (configured), or "unreachable". */
async function open(browser, { app = null, ai = "off", viewport = PHONE, stack = null, progress = null } = {}) {
  const ctx = await browser.newContext({ viewport });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  let taps = 0;
  await page.exposeFunction("__tap", () => { taps++; });
  await page.addInitScript(() => document.addEventListener("click", (e) => { if (e.isTrusted) window.__tap?.(); }, true));
  await page.route("**/api/**", (r) => {
    if (ai === "on" && r.request().method() === "GET") return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ configured: true, model: "test" }) });
    if (ai === "unreachable") return r.abort();
    return r.fulfill({ status: 404, body: "" });
  });
  await page.goto(BASE, { waitUntil: "load" });
  await page.evaluate(([a, st, p]) => {
    localStorage.clear();
    if (a) localStorage.setItem("lingua:app", a);
    if (p) localStorage.setItem("lingua:progress", p);
    if (st) sessionStorage.setItem("lingua:nav", JSON.stringify({ stack: JSON.parse(st), index: 0 }));
  }, [app && JSON.stringify(app), stack && JSON.stringify(stack), progress && JSON.stringify(progress)]);
  await page.reload({ waitUntil: "load" });
  await page.waitForTimeout(1500);
  if (stack && stack.length > 1) {
    // The app restores the screen a history entry points at (as verify-audit does).
    await page.evaluate(() => { history.pushState({ linguaIndex: 1 }, ""); history.pushState({ linguaIndex: 99 }, ""); history.back(); });
    await page.waitForTimeout(1600);
  }
  return { ctx, page, errors, taps: () => taps, resetTaps: () => { taps = 0; } };
}
const text = (page, sel = "body") => page.locator(sel).first().innerText().then((t) => t.replace(/\s+/g, " ")).catch(() => "");
const navLabels = (page) => page.evaluate(() => [...document.querySelectorAll(".bottom-nav button, .side-rail button")]
  .filter((b) => b.offsetParent !== null).map((b) => (b.getAttribute("aria-label") || b.innerText || "").trim()));

/** Answer whatever is on screen and move on (the first-day harness, condensed). */
async function step(page) {
  if (await page.locator("text=Something went wrong").count()) return "crash";
  if (await page.locator("[data-testid=lesson-results]").count()) return "done";
  const bank = page.locator("[data-bank] button");
  for (let i = 0, n = await bank.count(); i < n; i++) await bank.nth(0).click({ timeout: 1000 }).catch(() => {});
  for (const l of ["or type it", "or type it instead"]) {
    const b = page.locator(`button:has-text("${l}")`).first();
    if (await b.count() && await b.isVisible().catch(() => false)) { await b.click().catch(() => {}); break; }
  }
  const input = page.locator('#main input[type="text"]:visible, #main input:not([type]):visible');
  if (await input.count()) await input.first().fill("answer").catch(() => {});
  const clicked = await page.evaluate(() => {
    const SKIP = /^(check|continue|next|skip|got it|hear|listen|play|back|close|try again|say it again|or type|✕|report|←|previous|leave|finish|why)/i;
    const bs = [...document.querySelectorAll("#main button")].filter((b) => {
      if (b.disabled || b.closest(".bottom-nav, .side-rail, [data-bank]")) return false;
      const r = b.getBoundingClientRect(); const t = (b.innerText || "").trim();
      return r.width >= 20 && r.height >= 20 && t && !SKIP.test(t) && !/Skip this one/i.test(t);
    });
    bs.slice(0, 8).forEach((b) => b.click());
    return bs.length > 0;
  });
  await page.waitForTimeout(150);
  if (await page.locator("[data-testid=lesson-results]").count()) return "done";
  for (const label of ["Check", "Continue", "Finish", "Next", "Done", "Got it", "I've got these", "skip this one"]) {
    const b = page.locator(`#main button:has-text("${label}")`).first();
    if (await b.count() && await b.isVisible().catch(() => false) && await b.isEnabled().catch(() => false)) { await b.click({ timeout: 2000 }).catch(() => {}); return "step"; }
  }
  // Answering can move the lesson on by itself (no Check button to press).
  return clicked ? "step" : "stuck";
}

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || "/opt/pw-browsers/chromium" });

// ---------------------------------------------------------------------------
if (want("welcome")) {
console.log("\n=== 15, 13 · the welcome screen ===");
  const { ctx, page, errors } = await open(browser);
  const pitch = await text(page, "[data-testid=welcome-pitch]");
  expect(/language your family speaks/i.test(pitch), `the welcome screen says who it's for: "${pitch}"`, `no heritage pitch on the welcome screen (got "${pitch}")`);
  expect(await page.locator("[data-testid=welcome-restore]").isVisible().catch(() => false), "\"I have a backup\" is on the welcome screen", "no way to restore a backup from the welcome screen");

  // A backup from another phone: Hindi, a 12-day streak, 3 words.
  const now = Date.now();
  const backup = {
    app: "Zaban", exportVersion: EXPORT_VERSION, exportedAt: new Date(now).toISOString(),
    data: {
      app: appSeed("hi", { streak: 12, totalXp: 480, lastActiveDate: new Date(now).toDateString() }),
      progress: { hi: Object.fromEntries(["hi_0001", "hi_0002", "hi_0003"].map((id) => [id, { reps: 3, stability: 5, difficulty: 5, lastReview: now - 86400000, nextReview: now + 86400000, lapses: 0 }])) },
    },
  };
  await page.locator("[data-testid=welcome-restore-input]").setInputFiles({ name: "zaban-backup.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(backup)) });
  await page.waitForTimeout(500);
  const confirm = await text(page, "[data-testid=welcome-restore-confirm]");
  expect(/Hindi/.test(confirm), `the backup is described before it's used: "${confirm.slice(0, 90)}"`, `no confirmation describing the backup (got "${confirm.slice(0, 90)}")`);
  await page.locator("[data-testid=welcome-restore-go]").click();
  await page.waitForTimeout(2500);
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("lingua:app") || "{}"));
  expect(saved.currentLanguage === "hi" && saved.streak === 12, "restored: Hindi, 12-day streak, without signing up first", `after restore the save is ${JSON.stringify({ lang: saved.currentLanguage, streak: saved.streak })}`);
  expect(!(await page.locator("button", { hasText: /^Get started$/ }).count()), "the app opens on the restored learner, not the welcome screen", "still on the welcome screen after restoring");

  // A file that isn't a backup says so, and changes nothing.
  const fresh = await open(browser);
  await fresh.page.locator("[data-testid=welcome-restore-input]").setInputFiles({ name: "notes.json", mimeType: "application/json", buffer: Buffer.from('{"hello":1}') });
  await fresh.page.waitForTimeout(400);
  const err = await text(fresh.page, "[data-testid=welcome-restore-error]");
  expect(/isn't a Zaban backup/i.test(err), `a wrong file is refused in words: "${err.slice(0, 70)}"`, `no error for a file that isn't a backup (got "${err}")`);
  expect(errors.length === 0 && fresh.errors.length === 0, "no page errors", `page errors: ${[...errors, ...fresh.errors].join(" | ")}`);
  await fresh.ctx.close();
  await ctx.close();
}

// ---------------------------------------------------------------------------
if (want("signup")) {
console.log("\n=== 1, 2, 12, 10 · sign-up to the first word (Spanish) ===");
  const { ctx, page, errors, taps, resetTaps } = await open(browser);
  resetTaps();
  await page.locator("button", { hasText: /^Get started$/ }).click();
  await page.waitForTimeout(300);
  await page.locator("button").filter({ hasText: "Spanish" }).first().click();
  await page.locator("[data-testid=hears-none]").click();
  await page.locator("button", { hasText: /^Continue$/ }).click();
  await page.waitForTimeout(300);
  const signup = await text(page, "body");   // sign-up isn't inside #main
  expect(!(await page.locator("[data-testid^=goal-]").count()), "sign-up no longer asks for a daily goal", "sign-up still has a goal step");
  expect(/Step 2 of 2/i.test(signup), "two steps, and it says so", `the consent step doesn't say "Step 2 of 2"`);
  expect(!/never ask (for )?your name/i.test(signup), "sign-up doesn't promise never to ask a name", "sign-up still says it never asks your name");
  expect(/what to call you/i.test(signup), "it says the guide will ask what to call you, and that it stays on the device", "sign-up doesn't mention the guide asking a name");
  const boxes = page.locator(".ai-check input");
  await boxes.nth(0).check(); await boxes.nth(1).check();
  await page.locator("button", { hasText: /Start learning/ }).click();
  await page.waitForTimeout(1500);
  expect(await page.locator(".hero-premium").count() > 0, "straight to Home: no tour cards in the way", `after sign-up the screen is "${(await text(page, "#main")).slice(0, 80)}"`);

  // 10 — one way of counting on a new Home.
  const home = await text(page, "#main");
  for (const [re, what] of [[/not started/i, "a \"not started\" word count"], [/0 of \d+ stops/i, "\"Chapter one · 0 of 12 stops\""], [/Missions passed/i, "\"Missions passed\" (the AI is off)"]]) {
    expect(!re.test(home), `a new Home has no ${what}`, `a new Home still shows ${what}`);
  }
  const screens = await page.evaluate(() => document.scrollingElement.scrollHeight / window.innerHeight);
  expect(screens <= 3.5, `Home is ${screens.toFixed(1)} phone screens long`, `Home is ${screens.toFixed(1)} phone screens long (the review measured about 4)`);

  // 12 — the first word.
  await page.locator(".hero-premium [data-testid=hero-go]").first().click();
  await page.waitForTimeout(1200);
  for (let i = 0; i < 6; i++) {
    if (await page.locator("[data-testid=intro-kind], .intro-card, [data-testid=new-word]").count()) break;
    const go = page.locator("#main button", { hasText: /^(Start|Begin|Let's go|Continue)\b/ }).first();
    if (!(await go.count())) break;
    await go.click(); await page.waitForTimeout(500);
  }
  const n = taps();
  const shown = await text(page, "#main");
  expect(n <= 10, `${n} taps from the welcome screen to the lesson's first words`, `${n} taps from the welcome screen to the first word (the review counted 13): "${shown.slice(0, 80)}"`);

  // 1 — the results screen asks for a daily goal once, in minutes, from the one list.
  let r = "step";
  for (let i = 0; i < 160 && r === "step"; i++) { r = await step(page); await page.waitForTimeout(300); }
  expect(r === "done", "the first lesson plays to its results", `the first lesson ended "${r}" — "${(await text(page, "#main")).slice(0, 100)}"`);
  if (r === "done") {
    const ask = page.locator("[data-testid=goal-ask]");
    expect(await ask.count() === 1, "after lesson 1 the guide asks for a daily goal", "no daily-goal question after the first lesson");
    const choices = await page.locator("[data-testid=goal-ask] [data-testid^=goal-]").evaluateAll((bs) => bs.map((b) => b.getAttribute("data-testid")));
    expect(JSON.stringify(choices) === JSON.stringify(DAILY_GOALS.map((g) => `goal-${g.xp}`)), `its choices are the one list: ${choices.join(", ")}`, `its choices are ${choices.join(", ")}`);
    const askText = await text(page, "[data-testid=goal-ask]");
    expect(/\d+ min/i.test(askText), "the goals are given in minutes", `the goal question doesn't mention minutes: "${askText.slice(0, 120)}"`);
    const asked = await page.evaluate(() => JSON.parse(localStorage.getItem("lingua:app") || "{}").goalAsked);
    expect(asked === true, "it's recorded as asked straight away — asked once, not after every lesson", `goalAsked is ${asked} while the question is on screen (it would be asked again next lesson)`);
    await page.locator("[data-testid=goal-70]").click();
    await page.waitForTimeout(300);
    const done = await text(page, "[data-testid=goal-ask-done]");
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("lingua:app") || "{}"));
    expect(saved.dailyGoalXp === 70 && saved.goalAsked === true, `chosen and saved (${done.slice(0, 50)})`, `after choosing, the save has dailyGoalXp=${saved.dailyGoalXp}, goalAsked=${saved.goalAsked}`);
  }
  expect(errors.length === 0, "no page errors", `page errors: ${errors.join(" | ")}`);
  await ctx.close();
}

// ---------------------------------------------------------------------------
if (want("settings")) {
console.log("\n=== 1, 14, 3, 4 · Settings ===");
  // An old save with the old scale (30) reads as the nearest goal on the list.
  const prof = await open(browser, { app: appSeed("ur", { dailyGoalXp: 30, goalAsked: true }), stack: [{ screen: "home" }, { screen: "profile" }] });
  const profile = await text(prof.page, "#main");
  const goalLine = (profile.match(/daily goal \((\d+) XP\)/i) || [])[1];
  expect(goalLine === "35", `Profile's goal is "${goalLine} XP", the same as Home's`, `Profile's goal says ${goalLine} XP for a learner whose goal is 35 ("${profile.slice(0, 80)}")`);
  await prof.ctx.close();
  const { ctx, page, errors } = await open(browser, { app: appSeed("ur", { dailyGoalXp: 30, goalAsked: true }), stack: [{ screen: "home" }, { screen: "settings" }] });
  const goalSel = page.locator("select").filter({ has: page.locator("option[value='35']") }).first();
  if (!(await goalSel.count())) fail("no daily-goal menu in Settings");
  else {
    const opts = await goalSel.locator("option").evaluateAll((os) => os.map((o) => o.value));
    expect(JSON.stringify(opts) === JSON.stringify(DAILY_GOALS.map((g) => String(g.xp))), `Settings offers the one list: ${opts.join("/")} XP`, `Settings offers ${opts.join("/")} XP`);
    expect(await goalSel.inputValue() === "35", "an old 30 XP goal shows as Regular (35)", `an old 30 XP goal shows as ${await goalSel.inputValue()}`);
  }
  const settings = await text(page, "#main");
  expect(/minutes a day/i.test(settings), "the goal is described in minutes", "Settings doesn't say how many minutes the goal is");
  expect(/Course lessons are as long as their words need/i.test(settings), "the length setting says course lessons aren't affected", "the length setting still reads as if it changes every lesson");
  // 14 — one kind of switch, none tiny; no "turn it back on" for something never on.
  const checkboxes = await page.locator("#main input[type=checkbox]:visible").count();
  expect(checkboxes === 0, "no checkboxes left in Settings", `${checkboxes} checkboxes still in Settings`);
  const sw = await page.locator("#main [role=switch]").evaluateAll((els) => els.filter((e) => e.offsetParent).map((e) => { const r = e.getBoundingClientRect(); return [e.getAttribute("aria-label"), Math.round(r.width), Math.round(r.height)]; }));
  expect(sw.length >= 2 && sw.every(([l, w, h]) => l && w >= 36 && h >= 20), `${sw.length} switches, all the same kind, all labelled and at least 36×20`, `switches: ${JSON.stringify(sw)}`);
  expect(!/turn it back on/i.test(settings), "nothing says \"turn it back on\" about an AI that was never on", "Settings still says \"turn it back on\" about the AI");
  // 4 — v122: Urdu has real recordings now (53, from Wikimedia Commons), so it
  // offers the download; a language with none (Persian, below) doesn't.
  expect(/Take Urdu on a plane/i.test(settings), "Urdu, which now has recordings, offers to save them for offline", "Urdu's recordings aren't offered for offline");
  expect(errors.length === 0, "no page errors", `page errors: ${errors.join(" | ")}`);
  await ctx.close();

  const hi = await open(browser, { app: appSeed("hi", { goalAsked: true }), stack: [{ screen: "home" }, { screen: "settings" }] });
  expect(/on a plane/i.test(await text(hi.page, "#main")), "Hindi, which has recordings, still offers the download", "the plane download is gone for Hindi too");
  await hi.ctx.close();
  const fa = await open(browser, { app: appSeed("fa", { goalAsked: true }), stack: [{ screen: "home" }, { screen: "settings" }] });
  expect(!/on a plane/i.test(await text(fa.page, "#main")), "no \"Take Persian on a plane\" (Persian has no recordings)", "Settings offers to take Persian on a plane, with nothing to save");
  await fa.ctx.close();
}

// ---------------------------------------------------------------------------
if (want("ai")) console.log("\n=== 9 · while the AI is off ===");
if (want("ai")) for (const ai of ["off", "on", "unreachable"]) {
  const { ctx, page, errors } = await open(browser, { app: appSeed("es", { goalAsked: true }), ai });
  await page.waitForTimeout(800);
  const nav = await navLabels(page);
  const missions = nav.some((l) => /missions/i.test(l));
  const strip = await page.locator("[data-testid=missions-strip]").count();
  const decode = await page.locator("[data-testid=decode-invite]").count();
  if (ai === "off") {
    expect(!missions, "no Missions tab while the AI isn't set up", `the Missions tab is there with the AI off (${nav.join(", ")})`);
    expect(!strip && !decode, "no \"Missions passed\" or \"Got a message you can't read?\" on Home", `Home still shows ${strip ? "the missions strip " : ""}${decode ? "the decode invitation" : ""}`);
  } else {
    // On — and unreachable (offline): nothing hidden on a guess.
    expect(missions && strip === 1, `AI ${ai}: the Missions tab and Home's strip are there`, `AI ${ai}: Missions tab ${missions}, strip ${strip} (${nav.join(", ")})`);
  }
  expect(errors.length === 0, `AI ${ai}: no page errors`, `AI ${ai}: page errors: ${errors.join(" | ")}`);
  await ctx.close();
}

// ---------------------------------------------------------------------------
if (want("script")) {
console.log("\n=== 11 · someone who can't read the script ===");
  const app = appSeed("ur", { goalAsked: true, startingPoint: { ur: { hears: "none", reads: "no" } } });
  const { ctx, page, errors } = await open(browser, { app });
  const main = page.locator("[data-testid=script-learn-first]");
  const quiet = page.locator("[data-testid=script-test-instead]");
  expect(await main.count() === 1 && /Learn to read/i.test(await main.innerText().catch(() => "")), `the main button is "${(await main.innerText().catch(() => "")).replace(/\s+/g, " ")}"`, "\"Learn to read it\" isn't the main button for someone who can't read the script");
  expect(await quiet.count() === 1 && /2-minute test/.test(await quiet.innerText().catch(() => "")), "the test is the quiet link underneath", "no quiet \"take the test instead\" link");
  if (await main.count() && await quiet.count()) {
    const [a, b] = [await main.boundingBox(), await quiet.boundingBox()];
    expect(a && b && a.height > b.height && a.y < b.y, "and it's bigger, and above it", `sizes/positions: learn ${JSON.stringify(a)}, test ${JSON.stringify(b)}`);
  }
  expect(errors.length === 0, "no page errors", `page errors: ${errors.join(" | ")}`);
  await ctx.close();
}

// ---------------------------------------------------------------------------
if (want("tiles")) {
console.log("\n=== 6, 18 · Urdu lessons: every tile says how it's said; the progress bar has a name ===");
  const urCourse = await loadCourse(loadPack("ur"));
  const lessons = urCourse.modules.flatMap((m) => m.lessons);
  const DAY = 86400000, now = Date.now();
  // Lesson 1, as the reviewer met it; and the first lesson whose words can be
  // built into a sentence (module 4), for a learner who has done every lesson
  // before it — so there ARE word-bank tiles to look at.
  for (const id of ["ur.m01.l1", "ur.m04.l1"]) {
    const at = lessons.findIndex((l) => l.id === id);
    const before = lessons.slice(0, at).filter((l) => l.kind === "words").flatMap((l) => l.items);
    const progress = before.length ? { ur: Object.fromEntries(before.map((w) => [w, { reps: 2, recalls: 1, stability: 4, difficulty: 5, lastReview: now - DAY, nextReview: now + DAY, lastRating: 3, lapses: 0 }])) } : null;
    const { ctx, page, errors } = await open(browser, {
      app: appSeed("ur", { goalAsked: true }), progress,
      stack: [{ screen: "home" }, { screen: "lesson", params: { mode: "guided", filter: { lesson: id } } }],
    });
    const bar = await page.locator("[role=progressbar]").first().evaluate((e) => ({ label: e.getAttribute("aria-label"), text: e.getAttribute("aria-valuetext") })).catch(() => null);
    expect(bar?.label === "Lesson progress", `${id}: the progress bar is announced as "${bar?.label}"${bar?.text ? ` (${bar.text})` : ""}`, `${id}: the lesson progress bar has no name (got ${JSON.stringify(bar)})`);
    let tiles = 0, bare = [], r = "step";
    for (let i = 0; i < 160 && r === "step"; i++) {
      const seen = await page.locator("[data-bank] button").evaluateAll((bs) => bs.map((b) => ({ w: (b.querySelector("span")?.innerText || "").trim(), tl: !!b.querySelector("[data-tile-translit]") })));
      tiles += seen.length;
      bare.push(...seen.filter((t) => !t.tl).map((t) => t.w));
      r = await step(page);
      await page.waitForTimeout(300);
    }
    bare = [...new Set(bare)];
    expect(r === "done", `${id} plays to the end`, `${id} ended "${r}" — "${(await text(page, "#main")).slice(0, 100)}"`);
    if (id !== "ur.m01.l1") expect(tiles > 0, `${id}: ${tiles} word-bank tiles were on screen`, `${id}: no word-bank exercise appeared, so the tiles weren't checked`);
    expect(bare.length === 0, `${id}: every word-bank tile showed its romanisation`, `${id}: tiles in Urdu script with no romanisation: ${bare.join(", ")}`);
    expect(errors.length === 0, `${id}: no page errors`, `${id}: page errors: ${errors.join(" | ")}`);
    await ctx.close();
  }
}

await browser.close();
console.log(problems.length ? `\n  ✗ ${problems.length} problems\n` : "\n  ✓ v121: the review's findings hold up in the browser\n");
process.exit(problems.length ? 1 : 0);
