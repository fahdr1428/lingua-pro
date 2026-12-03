// =============================================================================
// test-install-assets.mjs (v121) — what an installed app and a shared link show.
//
// An outside review of the installed app:
//   · Android's round icon cut the Z off: it ran edge to edge, and the
//     "maskable" icon was the same file as the plain one.
//   · A stray piece of the "zaban" wordmark sat along the icon's bottom edge.
//   · The manifest still had the old cream and navy colours, so the app opened
//     on a cream flash before turning dark.
//   · A shared link showed the small square icon, not a wide card.
// Each is checked here from the files themselves.
// =============================================================================

import fs from "node:fs";
import sharp from "sharp";

let checks = 0;
const problems = [];
const check = (cond, msg) => { checks++; if (!cond) problems.push(msg); };

const manifest = JSON.parse(fs.readFileSync("public/manifest.webmanifest", "utf8"));
const html = fs.readFileSync("index.html", "utf8");
const css = fs.readFileSync("src/index.css", "utf8");
const bg = (css.match(/--bg:\s*(#[0-9a-f]{6})/i) || [])[1]?.toLowerCase();

// ---- colours: the app's own ground, from the first frame --------------------
check(!!bg, "couldn't read --bg from src/index.css");
check(manifest.background_color?.toLowerCase() === bg, `manifest background_color ${manifest.background_color} isn't the app's background ${bg} — an installed app opens on a flash of the wrong colour`);
check(manifest.theme_color?.toLowerCase() === bg, `manifest theme_color ${manifest.theme_color} isn't the app's background ${bg}`);
const metaTheme = (html.match(/<meta name="theme-color" content="([^"]+)"/) || [])[1];
check(metaTheme?.toLowerCase() === bg, `index.html theme-color ${metaTheme} isn't the app's background ${bg}`);

// ---- icons -------------------------------------------------------------------
const lumOf = (d, i) => (d[i] + d[i + 1] + d[i + 2]) / 3;
async function inspect(file) {
  const { data, info } = await sharp(file).raw().toBuffer({ resolveWithObject: true });
  const { width: W, height: H, channels: C } = info;
  const corner = lumOf(data, 0);
  let maxR = 0, edgeInk = 0;
  const band = Math.max(1, Math.round(W * 0.03));   // the outer 3%: 15px of a 512 icon, 1px of a favicon
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * C;
    if (Math.abs(lumOf(data, i) - corner) < 45) continue;    // the ground
    maxR = Math.max(maxR, Math.hypot(x + 0.5 - W / 2, y + 0.5 - H / 2) / W);
    if (y < band || y >= H - band || x < band || x >= W - band) edgeInk++;
  }
  return { W, H, maxR, edgeInk, corner, alpha: info.channels === 4 };
}

const maskable = (manifest.icons || []).filter((i) => (i.purpose || "").split(/\s+/).includes("maskable"));
const plain = (manifest.icons || []).filter((i) => !(i.purpose || "any").split(/\s+/).includes("maskable") || (i.purpose || "").includes("any"));
check(maskable.length >= 1, "no maskable icon in the manifest");
check(maskable.some((i) => i.sizes === "512x512"), "no 512×512 maskable icon");
for (const i of maskable) {
  check(!plain.some((p) => p.src === i.src), `${i.src} is both the plain icon and the maskable one — a mask cuts the plain icon's edges off`);
}
for (const i of manifest.icons || []) {
  const file = `public${i.src}`;
  check(fs.existsSync(file), `${i.src} is in the manifest but not in public/`);
  if (!fs.existsSync(file)) continue;
  const m = await inspect(file);
  check(`${m.W}x${m.H}` === i.sizes, `${i.src} is ${m.W}×${m.H}, the manifest says ${i.sizes}`);
  check(m.edgeInk === 0, `${i.src}: ${m.edgeInk} pixels of the mark touch the edge (a stray piece, or a mark that runs edge to edge)`);
  check(Math.abs(m.corner - 18) < 20, `${i.src}: the ground isn't the dark theme (corner brightness ${m.corner.toFixed(0)})`);
  if ((i.purpose || "").includes("maskable")) {
    // The safe zone: a circle 80% of the icon's width (W3C "maskable" icons).
    check(m.maxR <= 0.4, `${i.src}: the mark reaches ${(m.maxR * 100).toFixed(1)}% from the centre — outside the 40% safe circle, so a round mask cuts it`);
  }
}
for (const f of ["public/icon-32.png", "public/icon-180.png"]) {
  const m = await inspect(f);
  check(m.edgeInk === 0, `${f}: the mark touches the edge`);
  check(Math.abs(m.corner - 18) < 20, `${f}: the ground isn't the dark theme`);
}
const touch = (html.match(/<link rel="apple-touch-icon" href="([^"]+)"/) || [])[1];
check(touch === "/icon-180.png", `apple-touch-icon is ${touch}`);

// ---- the shared link ------------------------------------------------------------
const meta = (prop) => (html.match(new RegExp(`<meta (?:property|name)="${prop}" content="([^"]+)"`)) || [])[1];
const og = meta("og:image");
check(/^https:\/\//.test(og || ""), `og:image ${og} isn't an absolute https URL (crawlers need one)`);
const ogFile = og ? `public${new URL(og).pathname}` : "";
check(fs.existsSync(ogFile), `og:image ${og} isn't a file in public/`);
if (fs.existsSync(ogFile)) {
  const { width, height } = await sharp(ogFile).metadata();
  check(width === 1200 && height === 630, `the share image is ${width}×${height}, not 1200×630 — a square one is drawn as a small thumbnail`);
  check(meta("og:image:width") === String(width) && meta("og:image:height") === String(height), `og:image:width/height (${meta("og:image:width")}×${meta("og:image:height")}) don't match the image (${width}×${height})`);
}
check(meta("twitter:card") === "summary_large_image", `twitter:card is ${meta("twitter:card")}, not summary_large_image`);
check(meta("twitter:image") === og, "twitter:image isn't the same image as og:image");

console.log(`test-install-assets: ${checks} checks`);
if (problems.length) {
  for (const p of problems) console.log("  ✗ " + p);
  process.exit(1);
}
console.log("  ✓ all pass");
