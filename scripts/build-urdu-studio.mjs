#!/usr/bin/env node
// =============================================================================
// build-urdu-studio.mjs (v122) — the word list for the Urdu recording studio
// (public/studio/urdu.html): every Urdu word in the order the course teaches
// it, and whether a real person's recording of it is already in the app.
//
// The studio is how a native speaker gives Zaban their voice: one word at a
// time on a phone, then one .zip back, which scripts/import-urdu-recordings.mjs
// turns into the app's recordings. Words the first lessons teach come first,
// so even a short sitting improves what every new learner hears.
//
//   node scripts/build-urdu-studio.mjs          # write public/studio/urdu-words.json
//   node scripts/build-urdu-studio.mjs --check  # fail if out of date (npm run check)
// =============================================================================

import fs from "node:fs";
import { loadPack } from "./lib/inventory.mjs";
import { loadCourse } from "../src/engine/guided.js";
import { AUDIO_CREDITS } from "../src/legal/audioCredits.js";

const OUT = "public/studio/urdu-words.json";
const pack = loadPack("ur");
const course = await loadCourse(pack);
const byId = new Map(pack.vocab.map((v) => [v.id, v]));
const human = new Map(AUDIO_CREDITS.ur.rows.map((r) => [r.id, r.origin]));

// Course order: each word at its first lesson; anything no lesson teaches last.
const order = [];
const lessonOf = new Map();
course.modules.forEach((m, mi) => m.lessons.forEach((l) => {
  for (const id of l.items || []) {
    if (byId.has(id) && !lessonOf.has(id)) { lessonOf.set(id, `${mi + 1}`); order.push(id); }
  }
}));
for (const v of pack.vocab) if (!lessonOf.has(v.id)) order.push(v.id);

const words = order.map((id) => {
  const v = byId.get(id);
  return {
    id,
    word: v.lemma,
    translit: v.translit || "",
    meaning: v.translation || "",
    ...(lessonOf.has(id) ? { module: Number(lessonOf.get(id)) } : {}),
    ...(human.has(id) ? { recorded: human.get(id) } : {}),
  };
});

const problems = [];
if (new Set(words.map((w) => w.id)).size !== pack.vocab.length) problems.push("the list doesn't hold every Urdu word exactly once");
for (const w of words) if (!w.word || !w.translit || !w.meaning) problems.push(`${w.id}: missing its word, romanisation or meaning`);
if (problems.length) { for (const p of problems) console.log("  ✗ " + p); process.exit(1); }

const body = JSON.stringify({ language: "ur", generatedBy: "scripts/build-urdu-studio.mjs", words }, null, 1) + "\n";
const missing = words.filter((w) => !w.recorded).length;
if (process.argv.includes("--check")) {
  const now = fs.existsSync(OUT) ? fs.readFileSync(OUT, "utf8") : "";
  if (now !== body) { console.log(`  ✗ ${OUT} is out of date — run node scripts/build-urdu-studio.mjs`); process.exit(1); }
  console.log(`  ✓ recording studio word list up to date (${words.length} words, ${missing} still without a real recording)`);
} else {
  fs.mkdirSync("public/studio", { recursive: true });
  fs.writeFileSync(OUT, body);
  console.log(`  wrote ${OUT} (${words.length} words, ${missing} still without a real recording)`);
}
