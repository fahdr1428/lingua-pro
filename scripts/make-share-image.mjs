// =============================================================================
// make-share-image.mjs (v121) — the wide link preview, public/og-image.png.
//
// A shared link showed the small square icon: WhatsApp, iMessage and the rest
// draw a 1200×630 image as a big card and a square one as a thumbnail. This
// draws the card in the app's own type (Fraunces, Instrument Sans, and Noto
// Nastaliq for the Urdu), on its dark ground, with the mark from
// make-icons.mjs — so run that first.
//
// Run: node scripts/make-share-image.mjs   (uses the preinstalled Chromium)
// =============================================================================

import { chromium } from "playwright";
import { readFileSync, statSync } from "node:fs";
import path from "node:path";

const font = (file) => `url(data:font/woff2;base64,${readFileSync(path.join("public/fonts", file)).toString("base64")}) format("woff2")`;
const mark = `data:image/png;base64,${readFileSync("scripts/assets/mark-on-dark.png").toString("base64")}`;

const html = `<!doctype html><html><head><meta charset="utf-8"><style>
@font-face { font-family: Fraunces; font-weight: 600; src: ${font("Fraunces-600-latin.woff2")}; }
@font-face { font-family: Instrument; font-weight: 400; src: ${font("InstrumentSans-400-latin.woff2")}; }
@font-face { font-family: Instrument; font-weight: 600; src: ${font("InstrumentSans-600-latin.woff2")}; }
@font-face { font-family: Nastaliq; font-weight: 400; src: ${font("NotoNastaliqUrdu-400-arabic.woff2")}; }
html, body { margin: 0; width: 1200px; height: 630px; }
body {
  background: radial-gradient(ellipse 70% 90% at 22% 45%, #1a2420 0%, #0d1211 70%);
  color: #ece6d8; font-family: Instrument, sans-serif;
  display: grid; grid-template-columns: 430px 1fr; align-items: center; overflow: hidden;
}
.mark { width: 340px; height: 340px; justify-self: center; object-fit: contain; }
.copy { padding-right: 84px; }
.name { font: 600 30px/1 Instrument, sans-serif; letter-spacing: 0.32em; text-transform: uppercase; color: #c4a167; margin-bottom: 26px; }
h1 { font: 600 66px/1.06 Fraunces, Georgia, serif; letter-spacing: -0.015em; margin: 0 0 26px; text-wrap: balance; }
.langs { font-size: 27px; line-height: 1.4; color: #b9b2a3; margin: 0 0 30px; text-wrap: pretty; }
.facts { font: 600 22px/1 Instrument, sans-serif; color: #d4b47a; }
.urdu { position: absolute; right: 70px; top: 46px; font: 400 34px/1.9 Nastaliq, serif; color: #ece6d8; opacity: 0.22; direction: rtl; }
</style></head><body>
  <img class="mark" src="${mark}" alt="">
  <div class="copy">
    <div class="name">Zaban</div>
    <h1>Learn the language your family speaks</h1>
    <p class="langs">Urdu, Punjabi, Bengali, Arabic, Yoruba and 16 more.</p>
    <div class="facts">Free · Short lessons · Your progress stays on your device</div>
  </div>
  <div class="urdu">زبان</div>
</body></html>`;

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || "/opt/pw-browsers/chromium" });
const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
await page.setContent(html, { waitUntil: "load" });
await page.evaluate(() => document.fonts.ready);
const loaded = await page.evaluate(() => [...document.fonts].filter((f) => f.status === "loaded").map((f) => f.family));
await page.screenshot({ path: "public/og-image.png", type: "png" });
await browser.close();
console.log(`public/og-image.png 1200×630  ${(statSync("public/og-image.png").size / 1024).toFixed(0)}KB  fonts: ${[...new Set(loaded)].join(", ")}`);
