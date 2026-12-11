#!/usr/bin/env node
// =============================================================================
// verify-urdu-studio.mjs (v122) — the Urdu recording studio, end to end, the
// way a native speaker and then the maintainer would use it:
//
//   · the page works under the site's real security headers (vercel.json's
//     CSP and Permissions-Policy, applied here because vite preview has none);
//   · it won't start without a name and the permission box;
//   · it starts at the first word with no real recording, records takes from a
//     (fake) microphone, keeps them across a reload, and downloads one .zip
//     holding speaker.json (name + permission) and one file per word;
//   · scripts/import-urdu-recordings.mjs turns that zip into MP3s of a word's
//     length and a manifest naming the speaker — and refuses a zip without
//     permission, a silent take, a take far longer than a word, and (without
//     --replace) a word that already has a Commons recording;
//   · the service worker leaves /studio/ alone, so visiting the studio can't
//     make it the offline copy of the app.
//
//   npx vite preview --port 4173 --strictPort &
//   node scripts/verify-urdu-studio.mjs
// =============================================================================

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync, execFileSync } from "node:child_process";
import { chromium } from "playwright";

const BASE = process.env.BASE || "http://localhost:4173";
const problems = [];
const fail = (m) => { console.log("    ✗ " + m); problems.push(m); };
const ok = (m) => console.log("    ✓ " + m);
const expect = (c, good, bad) => (c ? ok(good) : fail(bad));

const vercel = JSON.parse(fs.readFileSync("vercel.json", "utf8"));
const prodHeaders = Object.fromEntries((vercel.headers.find((h) => h.source === "/(.*)")?.headers || []).map((h) => [h.key, h.value]));
const words = JSON.parse(fs.readFileSync("public/studio/urdu-words.json", "utf8")).words;
const missing = words.filter((w) => !w.recorded);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "zaban-studio-test-"));

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || "/opt/pw-browsers/chromium",
  args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--autoplay-policy=no-user-gesture-required"],
});
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, acceptDownloads: true });
await ctx.grantPermissions(["microphone"], { origin: BASE });
const page = await ctx.newPage();
const errors = [];
const cspViolations = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => { if (/Content Security Policy|Refused to/i.test(m.text())) cspViolations.push(m.text()); });
// Serve every response with the production headers.
await page.route("**/*", async (route) => {
  const res = await route.fetch();
  await route.fulfill({ response: res, headers: { ...res.headers(), ...prodHeaders } });
});

const text = (sel) => page.locator(sel).innerText().then((t) => t.replace(/\s+/g, " ").trim());
const open = async () => { await page.goto(`${BASE}/studio/urdu.html`, { waitUntil: "load" }); await page.waitForTimeout(600); };
async function record(ms = 1600) {
  await page.click("#record");
  await page.waitForTimeout(ms);
  await page.click("#record");
  await page.waitForFunction(() => !document.querySelector("#record").classList.contains("on"));
  await page.waitForTimeout(300);
  return text("#status");
}

// ---------------------------------------------------------------- the page --
console.log("\n  The recording page");
await open();
expect(prodHeaders["Content-Security-Policy"] && /microphone=\(self\)/.test(prodHeaders["Permissions-Policy"] || ""),
  "served with the site's CSP, and a Permissions-Policy that lets the site use the microphone",
  "vercel.json's headers aren't what this test expects (CSP, microphone=(self))");
expect((await text("#count-missing")).includes(`${missing.length} words`), `offers the ${missing.length} words without a real recording yet`, `the word count reads "${await text("#count-missing")}"`);
await page.click("#start");
expect(/name/i.test(await text("#intro-error")) && await page.locator("#intro").isVisible(), "won't start without a name", "started without a name");
await page.fill("#name", "Test Speaker");
await page.click("#start");
expect(/permission/i.test(await text("#intro-error")) && await page.locator("#intro").isVisible(), "won't start without the permission box ticked", "started without permission");
await page.check("#consent");
await page.click("#start");
expect(await page.locator("#studio").isVisible(), "starts once both are given", "didn't start with a name and permission");
expect((await text("#word")) === missing[0].word && (await text("#translit")) === missing[0].translit,
  `opens at the first word the course teaches that has no real recording (${missing[0].translit})`, `opened at "${await text("#translit")}"`);

const statuses = [];
for (let i = 0; i < 3; i++) {
  statuses.push(await record());
  if (i < 2) await page.click("#next");
}
expect(statuses.every((s) => /^Saved/.test(s)), "three takes recorded from the microphone and saved", `takes weren't saved: ${statuses.join(" | ")}`);
expect((await text("#progress-text")) === `3 of ${missing.length} recorded`, `progress reads "3 of ${missing.length} recorded"`, `progress reads "${await text("#progress-text")}"`);
const playable = await page.evaluate(() => !document.querySelector("#play").disabled);
expect(playable, "the take can be played back", "Play back is disabled after recording");
const short = await (async () => { await page.click("#next"); return record(150); })();
expect(/too short/i.test(short), "a tap-tap with nothing said isn't kept", `a 0.15 s take was answered "${short}"`);

await page.reload({ waitUntil: "load" });
await page.waitForTimeout(700);
expect((await page.inputValue("#name")) === "Test Speaker" && await page.isChecked("#consent"), "after a reload, the name and permission are remembered", "the name or permission was forgotten on reload");
await page.click("#start");
await page.waitForTimeout(300);
expect((await text("#progress-text")) === `3 of ${missing.length} recorded` && /Welcome back\. 3 recordings/.test(await text("#status")),
  "and the three takes are still there", `after reload: "${await text("#progress-text")}", "${await text("#status")}"`);

const [download] = await Promise.all([page.waitForEvent("download"), page.click("#download")]);
const zipPath = path.join(tmp, download.suggestedFilename());
await download.saveAs(zipPath);
const listing = execFileSync("unzip", ["-Z1", zipPath]).toString().trim().split("\n");
const speaker = JSON.parse(execFileSync("unzip", ["-p", zipPath, "speaker.json"]).toString());
const ids = missing.slice(0, 3).map((w) => w.id);
expect(/^zaban-urdu-test-speaker-\d{4}-\d{2}-\d{2}\.zip$/.test(download.suggestedFilename()), `downloads ${download.suggestedFilename()}`, `the download is named ${download.suggestedFilename()}`);
expect(listing.length === 4 && listing.includes("speaker.json") && ids.every((id) => listing.some((n) => n.startsWith(id + "."))),
  `the zip holds speaker.json and ${ids.join(", ")}`, `the zip holds: ${listing.join(", ")}`);
expect(speaker.speaker === "Test Speaker" && speaker.consent?.given === true && /permission/.test(speaker.consent.text) && speaker.takes.length === 3,
  "speaker.json carries the name, the permission they ticked (its words and time) and the three takes", `speaker.json: ${JSON.stringify(speaker).slice(0, 200)}`);
expect(!cspViolations.length, "nothing blocked by the site's security policy", `CSP violations: ${cspViolations.slice(0, 2).join(" | ")}`);
expect(!errors.length, "no page errors", `page errors: ${errors.join(" | ")}`);

// ---------------------------------------------------------------- import --
console.log("\n  Importing what the studio downloads");
const outDir = path.join(tmp, "out");
const man = path.join(tmp, "manifest.json");
const run = (...a) => spawnSync(process.execPath, ["scripts/import-urdu-recordings.mjs", ...a, "--out-dir", outDir, "--manifest", man, "--no-rebuild"], { encoding: "utf8", timeout: 180000 });
let r = run(zipPath);
const made = fs.existsSync(outDir) ? fs.readdirSync(outDir).sort() : [];
const durs = made.map((f) => Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", path.join(outDir, f)]).toString()));
const m = fs.existsSync(man) ? JSON.parse(fs.readFileSync(man, "utf8")) : null;
expect(r.status === 0 && made.join() === ids.map((id) => id + ".mp3").sort().join(), `the importer made ${made.join(", ")}`, `importer exit ${r.status}, made [${made.join(", ")}]\n${r.stdout}${r.stderr}`);
expect(durs.length === 3 && durs.every((d) => d >= 0.25 && d <= 4), `each a word's length once trimmed (${durs.map((d) => d.toFixed(2)).join(", ")} s)`, `durations: ${durs.join(", ")}`);
expect(m?.recordings.length === 3 && m.recordings.every((x) => x.speaker === "Test Speaker" && x.original.sha256) && m.consents.some((c) => c.speaker === "Test Speaker" && c.given),
  "the manifest names the speaker for each, with the original's checksum, and keeps their permission", `manifest: ${JSON.stringify(m).slice(0, 240)}`);

// A zip without permission.
const noConsent = path.join(tmp, "no-consent");
fs.mkdirSync(noConsent);
execFileSync("unzip", ["-q", zipPath, "-d", noConsent]);
const sj = JSON.parse(fs.readFileSync(path.join(noConsent, "speaker.json"), "utf8"));
sj.consent.given = false;
fs.writeFileSync(path.join(noConsent, "speaker.json"), JSON.stringify(sj));
r = run(noConsent, "--dry-run");
expect(r.status !== 0 && /permission/i.test(r.stdout), "refuses recordings whose speaker didn't give permission", `no-consent import: exit ${r.status} ${r.stdout}`);

// Silent, far too long, and a word Commons already covers.
const bad = path.join(tmp, "bad");
fs.mkdirSync(bad);
const commonsWord = words.find((w) => w.recorded === "commons");
const ff = (...a) => execFileSync("ffmpeg", ["-nostdin", "-hide_banner", "-loglevel", "error", "-y", ...a], { timeout: 60000 });
ff("-f", "lavfi", "-i", "anullsrc=r=48000:cl=mono", "-t", "1.5", path.join(bad, `${missing[5].id}.wav`));
ff("-f", "lavfi", "-i", "sine=frequency=220:sample_rate=48000", "-t", "7", "-af", "volume=0.5", path.join(bad, `${missing[6].id}.wav`));
ff("-f", "lavfi", "-i", "sine=frequency=330:sample_rate=48000", "-t", "0.8", "-af", "volume=0.5", path.join(bad, `${commonsWord.id}.wav`));
r = run(bad, "--speaker", "Test Speaker", "--consent", "--dry-run");
expect(new RegExp(`${missing[5].id}[^\\n]*silent`).test(r.stdout), "rejects a silent take", `silent take not rejected:\n${r.stdout}`);
expect(new RegExp(`${missing[6].id}[^\\n]*longer than a word`).test(r.stdout), "rejects a take far longer than a word", `7 s take not rejected:\n${r.stdout}`);
expect(new RegExp(`${commonsWord.id}[^\\n]*Commons`).test(r.stdout), `keeps the Commons recording of ${commonsWord.translit} unless told --replace`, `Commons word not kept:\n${r.stdout}`);
r = run(bad, "--speaker", "Test Speaker", "--consent", "--dry-run", "--replace");
expect(new RegExp(`✓ ${commonsWord.id}`).test(r.stdout), "and swaps it with --replace", `--replace didn't take the Commons word:\n${r.stdout}`);
r = run(bad, "--speaker", "Test Speaker", "--dry-run");
expect(r.status !== 0 && /permission/i.test(r.stdout), "a folder needs --consent too", `folder without --consent: exit ${r.status}`);

// ---------------------------------------------------------- service worker --
console.log("\n  The offline app");
const ctx2 = await browser.newContext({ viewport: { width: 390, height: 844 } });
const p2 = await ctx2.newPage();
await p2.goto(BASE, { waitUntil: "load" });
await p2.evaluate(() => navigator.serviceWorker?.ready);
await p2.reload({ waitUntil: "load" });
await p2.waitForTimeout(800);
const controlled = await p2.evaluate(() => !!navigator.serviceWorker?.controller);
await p2.goto(`${BASE}/studio/urdu.html`, { waitUntil: "load" });
await p2.waitForTimeout(800);
const shells = await p2.evaluate(async () => {
  const out = [];
  for (const k of await caches.keys()) {
    if (!k.startsWith("zaban-shell")) continue;
    const res = await (await caches.open(k)).match("/");
    out.push({ k, html: res ? await res.text() : "" });
  }
  return out;
});
expect(controlled, "the service worker is running", "the service worker never took control (can't test the shell)");
expect(shells.length && shells.every((s) => s.html && !/recording studio/i.test(s.html) && /id="root"/.test(s.html)),
  "after visiting the studio, the offline copy of the app is still the app", `the offline shell after the studio: ${shells.map((s) => `${s.k}: ${s.html.slice(0, 120)}`).join(" | ")}`);
await ctx2.close();

await browser.close();
fs.rmSync(tmp, { recursive: true, force: true });
console.log(problems.length ? `\n  ✗ ${problems.length} problems\n` : "\n  ✓ the Urdu recording studio records, keeps, downloads and imports\n");
process.exit(problems.length ? 1 : 0);
