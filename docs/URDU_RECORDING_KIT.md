# Getting real Urdu recordings

Zaban plays a real person saying an Urdu word whenever it has a recording of one. Today
53 of the 263 words have one: volunteers' recordings from Wikimedia Commons, credited in the app
(Settings → Credits). Every other word is spoken by the device's own voice. An iPhone has no
Urdu voice, so it uses a Hindi voice reading hand-checked Devanagari spellings
(`src/audio/urduDevanagari.js`). That says the right word, but with a Hindi accent.

The fix is a native speaker. Recording the 210 missing words takes about an hour on a phone.

## 1. Send the studio link

Send the speaker **https://lingua-pro-six.vercel.app/studio/urdu.html** (on a custom domain,
the same path). It works in Chrome on Android and Safari on
iPhone. It is not linked from the app, and search engines are told not to index it.

The speaker:

1. types their name as it should appear in the credits, and ticks the permission box. The page
   won't start without both. Their name and the permission's exact words and time go into the
   file they send back;
2. sees one word at a time, in the order the course teaches them: Urdu script, romanisation and
   meaning;
3. taps **Record**, says the word, and taps **Stop**. Then they listen back and redo it if needed.
   The page rejects a take that is too short or silent, and warns when a take is clipped;
4. stops whenever they like. Takes are kept on their phone, even after a reload or a locked
   screen, until they tap **Download recordings**. That gives one `.zip`, which they send back by
   email, WhatsApp or Google Drive.

Good recordings: a quiet room (no fan, TV or traffic), the phone a hand's length away, the same
distance each time, and the word said once, naturally, as at home. Standard Pakistani Urdu suits
this course best, since the course teaches Urdu as spoken in Pakistan.

## 2. Import the zip

```sh
npm run import-urdu-recordings -- ~/Downloads/zaban-urdu-ayesha-siddiqui-2026-12-11.zip
```

The importer:

- checks that the speaker gave permission. Without it, nothing is imported;
- checks each take is a course word, holds sound, and is a word's length (0.25–4 s) once its
  silence is trimmed. It lists any take it refuses, so you can ask for those words again;
- converts each take as the Commons recordings were converted: silence trimmed, loudness
  normalised to −18 LUFS, 24 kHz mono MP3. The result goes to `public/audio/ur/<id>.mp3`, and
  the speaker is added to `scripts/assets/urdu-recorded-manifest.json`;
- leaves a word that already has a Commons recording alone, unless you add `--replace`;
- rebuilds the audio index, the Credits page, the studio's word list (so the next speaker isn't
  asked for the same words) and the language inventory.

Then run `npm run check`, listen to a few words in the app, and commit `public/audio/ur`
and the manifest.

A folder of files named by word id (`ur_0001.m4a`, …), for example from a phone's voice-memo
app, works too:
`npm run import-urdu-recordings -- ./takes --speaker "Name" --consent`. Use `--consent` only if
the speaker really agreed.

## 3. Or: Lingua Libre

A speaker who would rather publish their voice openly can record the words on
[Lingua Libre](https://lingualibre.org). Their recordings go to Wikimedia Commons under a free
licence, and `scripts/import-commons-audio.mjs` picks them up the next time it runs. Commons
never replaces a word a speaker recorded for Zaban.

## What is still missing

- **Sentences.** The app plays recordings for words only. Example sentences and conversation lines
  are always spoken by the device's voice.
- **A review.** Nobody fluent has listened to the 53 Commons recordings yet. One of them,
  `ur_0027` (chaar), has audible background noise. With the studio, choose "All 263 words" to
  re-record any of them.
