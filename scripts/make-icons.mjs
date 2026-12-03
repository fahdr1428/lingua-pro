// =============================================================================
// make-icons.mjs — every icon the app ships, from one source mark.
//
// v78: the small marks the UI renders, as WebP at the sizes the CSS asks for
// (the app was shipping a 48KB PNG to draw a 22px logo).
//
// v121, after an outside review of the installed app:
//   · The Z ran edge to edge, so Android's round mask cut its corners off.
//     A maskable icon keeps everything inside the central circle (the "safe
//     zone": a circle 80% of the icon's width), so the mark is drawn at 56%.
//   · A stray sliver of the "zaban" wordmark sat along the bottom edge of the
//     source art. It's cut off here: everything below the first clear band of
//     empty rows under the mark.
//   · The icons were navy on cream — the old theme — so an installed app
//     opened on a cream flash before turning dark. They're the app's own dark
//     ground now, the Z in its ivory text colour and the roots in its gold.
//
// Run: node scripts/make-icons.mjs   (needs sharp, a dev dependency)
// =============================================================================

import sharp from "sharp";
import { statSync, writeFileSync } from "node:fs";

const SOURCE = "public/zaban-mark-transparent.png";
// The app's dark theme (src/index.css): ground, text, accent.
const BG = "#0d1211", BG_LIFT = "#17201d";
const IVORY = [236, 230, 216];   // --text  #ece6d8
const GOLD = [196, 161, 103];    // --accent #c4a167

/** The mark's pixels, with the stray wordmark sliver below it removed. */
async function cleanMark() {
  const { data, info } = await sharp(SOURCE).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width: W, height: H } = info;
  const ink = (i) => data[i + 3] > 40 && (data[i] + data[i + 1] + data[i + 2]) / 3 < 200;
  const rowInk = Array.from({ length: H }, (_, y) => {
    let n = 0;
    for (let x = 0; x < W; x++) if (ink((y * W + x) * 4)) n++;
    return n;
  });
  const top = rowInk.findIndex((n) => n > 0);
  // The mark ends at the first band of 8+ empty rows after it starts.
  let bottom = H - 1;
  for (let y = top, empty = 0; y < H; y++) {
    if (rowInk[y] === 0) { empty++; if (empty >= 8) { bottom = y - empty; break; } } else empty = 0;
  }
  let left = W, right = 0;
  for (let y = top; y <= bottom; y++) for (let x = 0; x < W; x++) if (ink((y * W + x) * 4)) { left = Math.min(left, x); right = Math.max(right, x); }
  return { data, W, H, box: { left, top, width: right - left + 1, height: bottom - top + 1 } };
}

/** The mark cropped to its box: as drawn (for the in-app marks), or recoloured for a dark ground. */
async function markImage({ data, W, box }, recolour) {
  const out = Buffer.alloc(box.width * box.height * 4);
  for (let y = 0; y < box.height; y++) {
    for (let x = 0; x < box.width; x++) {
      const i = ((box.top + y) * W + (box.left + x)) * 4, o = (y * box.width + x) * 4;
      const [r, g, b, a] = [data[i], data[i + 1], data[i + 2], data[i + 3]];
      if (!recolour) { out[o] = r; out[o + 1] = g; out[o + 2] = b; out[o + 3] = a; continue; }
      const lum = (r + g + b) / 3;
      // Near-white is the source's halo, not the mark: fade it out.
      const alpha = lum > 200 ? Math.round(a * Math.max(0, (245 - lum) / 45)) : a;
      // Navy (blue over red) becomes ivory; the brown leaf and roots become gold.
      const t = Math.max(0, Math.min(1, (r - b + 10) / 50));
      for (let c = 0; c < 3; c++) out[o + c] = Math.round(IVORY[c] * (1 - t) + GOLD[c] * t);
      out[o + 3] = alpha;
    }
  }
  return sharp(out, { raw: { width: box.width, height: box.height, channels: 4 } }).png().toBuffer();
}

/** A square icon: the dark ground, softly lit in the middle, the mark at `scale` of its width. */
async function icon(mark, size, scale, file) {
  const ground = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">
      <defs><radialGradient id="g" cx="50%" cy="45%" r="60%">
        <stop offset="0%" stop-color="${BG_LIFT}"/><stop offset="100%" stop-color="${BG}"/>
      </radialGradient></defs>
      <rect width="100%" height="100%" fill="url(#g)"/>
    </svg>`
  );
  const side = Math.round(size * scale);
  const m = await sharp(mark).resize({ width: side, height: side, fit: "inside" }).toBuffer();
  await sharp(ground).composite([{ input: m, gravity: "center" }]).png({ compressionLevel: 9 }).toFile(file);
  console.log(`${file.padEnd(32)} ${String(size).padStart(4)}px  mark ${Math.round(scale * 100)}%  ${(statSync(file).size / 1024).toFixed(1)}KB`);
}

const src = await cleanMark();
const asDrawn = await markImage(src, false);
const onDark = await markImage(src, true);

// The in-app marks (a CSS filter colours them per theme) — 2× the CSS size.
for (const [out, size] of [["public/mark-64.webp", 64], ["public/mark-160.webp", 160]]) {
  await sharp(asDrawn).resize({ width: size, height: size, fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } }).webp({ quality: 88 }).toFile(out);
  console.log(`${out.padEnd(32)} ${String(size).padStart(4)}px  ${(statSync(out).size / 1024).toFixed(1)}KB`);
}
await sharp("public/zaban-logo.png").resize({ width: 560, withoutEnlargement: true }).webp({ quality: 88 }).toFile("public/logo-560.webp");

// Installed-app and browser icons.
await icon(onDark, 512, 0.68, "public/icon-512.png");          // "any": shown as drawn
await icon(onDark, 512, 0.56, "public/icon-maskable-512.png"); // Android: inside the safe circle
await icon(onDark, 192, 0.56, "public/icon-maskable-192.png");
await icon(onDark, 180, 0.64, "public/icon-180.png");          // iOS rounds the corners itself
await icon(onDark, 32, 0.84, "public/icon-32.png");            // a favicon has no room to spare

// The transparent mark, recoloured, for the share image (make-share-image.mjs).
writeFileSync("scripts/assets/mark-on-dark.png", await sharp(onDark).resize({ width: 480, height: 480, fit: "inside" }).png().toBuffer());
console.log("scripts/assets/mark-on-dark.png");
