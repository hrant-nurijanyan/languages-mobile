# Language mobile reader

Expo Router / React Native client for published text and audio lessons. Authentication, profile, settings, native projects, and EAS configuration are retained; the legacy task runner and spelling-based vocabulary implementation have been replaced by `src/features/reader`.

## Local development

Use Node 22 or newer and the committed npm lockfile:

```sh
npm ci
EXPO_PUBLIC_API_BASE_URL=http://YOUR_COMPUTER_LAN_IP:4000/api npm run web
```

Use `npm start` for Expo device development. The API URL must be reachable from the device. Add the actual web origin to the local backend CORS allowlist. Never put provider keys in `EXPO_PUBLIC_*` variables. Existing `.env` files and EAS production configuration are not changed by the reader refactor.

The backend needs the reader publication, text-authoring and standalone-vocabulary migrations. In admin, save a text, explicitly generate narration, select learning occurrences, add Armenian translations, prepare word audio, and **Publish**. Audio preparation reuses saved recordings and generates missing words separately. Publishing makes the complete lesson available to mobile.

## Reader behavior

- Admin controls lesson-only English/Armenian font files, sizes, line heights, translation-to-English gap and wrapped-row gap. Reopen the lesson after saving appearance in admin.
- Selected font files load through the authenticated API, deduplicate by immutable identity and cache on native devices. If loading fails, reading continues with a system font and a visible notice. Translation fitting uses measured glyph widths and accessibility font scaling, keeping the complete translation on one line above its English word. Exceptionally long labels can shrink below the preferred minimum to fit the available row. Vocabulary and other app screens retain their own styles.
- Lessons list only explicitly published manifests; `/runner/[lessonId]` is the single reader.
- Sentences retain punctuation and use real narration sample boundaries. New `narrationSource: "SENTENCES"` publications use full recorded sentence bounds for replay and drill handoffs; older publications retain their existing fallback. Selected occurrences open contextual meanings and saved vocabulary recordings.
- **Mark all as unknown** selects all unmarked admin learning words and phrases across the lesson and adds them to Library. Existing learned words are preserved. Individual word controls work normally afterward; removed words are not automatically selected again. This bulk action requires a connection and syncs queued individual choices first.
- The mode picker uses the names, order and enabled state from admin. Reopen the lesson to load changes. Listen (`introduction`) plays continuous narration. Read (`deep_learning`) plays a tapped word's sentence or saved unknown-word clip and preserves narration progress. Deep Learning (`teaching`) adds word practice.
- Listen and Deep Learning each use the selected unknown-word effect. Color Change turns the spoken word and translation red. Heartbeat pulses the translation. Missing or unsupported effect IDs use Color Change in Listen and Heartbeat in Deep Learning. Read retains its tap feedback.
- Words are heard naturally in context first, followed by the configured number of extra practice plays. The configured pause applies after that natural occurrence, between every practice play, and before narration continues after the word. A visible counter shows the active practice play, and pausing retains the exact track position.
- Words use text release and occurrence IDs, so equal spellings remain independent. Saved states are New, Learning, and Learned.
- One playback controller owns a player for the prepared continuous track and cancels playback on mode changes, navigation, and backgrounding.
- Asset downloads are authenticated. Cache identity includes API environment, user, publication, asset ID, and server content hash. Downloads check size and MIME type; native writes use a temporary file before promotion. Logout clears private audio caches. The client does not independently compute file hashes.
- Progress and word-state changes persist per account and API environment, coalesce by identity, and retry. Server writes reject older timestamps. Reader sessions pin a publication; later drafts cannot alter its translations or clips.

Modules separate DTOs, rendering/playback rules, audio cache, queued state, playback lifecycle, and the three screens (Lessons, Reader, Words). Authenticated learner endpoints live under `/api/learner`; admin audio routes remain restricted to admins.

## Verification

See [the 10–11 November 2026 session notes](docs/session-2026-11-11.md) for the sentence-audio, translation, mode-name and font-cache checks, including native-device limitations.

```sh
npm test
npx tsc --noEmit
npm run lint
npx expo export --platform web --output-dir /tmp/languages-reader-web
```

The former legacy tests were retired with their features. New tests cover occurrence identity, exact timing/punctuation, reading modes, private cache isolation, download cancellation/deduplication, queued retries, and account isolation. Browser QA also exercises the real locally published narration and clips.

Native iOS/Android audio, interrupted downloads, background transitions, and device accessibility still require device QA. Queued writes survive disconnection, but a cold offline start does not yet restore a cached lesson manifest. Existing admin analytics still report legacy learner activity. There is no legacy vocabulary backfill or automatic progress transfer between regenerated releases.

## Builds

Existing `build:android:production`, `build:ios:production`, and EAS submit scripts are retained. Production EAS points at the deployed API; local development does not deploy this backend contract. Coordinate backend migration, reader publication, and native QA before a release.

## Smooth repetition playback

With **Word practice first**, Deep Learning plays each selected word in context,
repeats it the configured number of times, then continues from that word.
**Sentence first** adds one uninterrupted pass before this practice for each
sentence with a selected unknown word. Sentences without selected words play once.

In either order, **Repeat the sentence after word practice** adds the configured
number of complete replays when the sentence meets the minimum unknown-word
count. Each selected occurrence counts once. These replays contain no drills.
Older settings with only a word count retain word-only practice.

The player prepares continuous PCM audio from the authenticated publication
assets. Sentence-based publications use the original recorded sentence for
practice. With a single narration file, words marked `clipSource: "VOCABULARY"`
use the complete saved standalone recording.

Historical word practice pauses at the selected word's published clip end, keeping speech
tails that extend beyond its character timestamp. Repeats use the
canonical narration from the previous occurrence's end through the published
clip's end, preserving the full onset even when character timestamps begin late.
After the repeats, narration resumes at that same clip boundary, retaining the
following word's lead-in without reading the selected word in context again.
Highlighting uses the original character timestamps.

Admin **Settings → Word repetition timing** controls `wordRepetitionPauseMs`
(0–3000 ms). The 400 ms preset matches the approximate rhythm of the supplied
reference. Save settings and reopen the lesson to apply changes. Existing global
settings are preserved; only the isolated local preview was set to 400 ms.

`playback-track.ts` removes only very quiet outer margins at intentional word
pauses, using actual PCM samples and an amplitude-relative safeguard for quiet
recordings. It preserves up to 6 ms of edge padding, subtracts that padding from
the inserted silence, and applies 2 ms de-click ramps at discontinuous joins.
Natural pauses inside narration remain intact. No crossfade overlaps speech and
no speech timings are inferred from text length. The settings value specifies the
quiet gap, with perception dependent on the original recording's breath/noise.

Sample spans map the prepared track back to the original narration for progress,
highlighting and repetition counters. Pause/resume retains the exact track
position, including remaining silence. Native output uses bounded file writes;
web uses Blob parts. Tracks are released on completion, replacement and unmount.
While playback is active, tapping any word jumps backward or forward to its
sentence's published start and continues in the selected reading mode. This also
works during repetitions and loading; the latest tap cancels any previous jump.
While paused, word taps retain vocabulary selection and translation feedback.
Native files live inside the private cache cleared on logout. Preparation rejects
tracks larger than 128 MiB (about 46 minutes at mono 24 kHz) with an actionable
message rather than allocating an unbounded audio buffer.

Verification on 2026-10-15: mobile unit tests, lint and TypeScript; admin tests,
lint, production build and TypeScript; browser reference-audio playback and
pause/resume. Rendering the provided real speech excerpt through the mobile
renderer produced measured internal gaps of 200.0, 400.0 and 800.0 ms for those
settings. Native file creation, size verification, cancellation and cleanup have
unit coverage; physical-device listening still needs verification.

The disposable preview now contains **A Different Way Home**, a 448-word story
with 14 Armenian vocabulary entries and real ElevenLabs narration/alignment.
The old short test fixtures were backed up and removed at the user's request.
One live narration request was explicitly approved and completed on 2026-10-15;
the boundary correction reuses that recording without further provider requests.

## Library review

Open a text in Library to review up to ten unknown words at a time. Tap an English word to hear it, hold it for the complete sentence, or tap the covered Armenian meaning to reveal it manually.

- **Remember** plays the word and a one-second chime. The meaning appears after a 500 ms delay and a 250 ms fade by default. Confirm with **Sure?** to mark the word learned, including matching occurrences in this text.
- **Forgot** plays the word, optionally followed by the sentence, then advances. Missed words stay in the Library.
- Admins control the reveal delay, fade duration, and automatic sentence playback after a miss or long press in **App Settings → Library review**. Both playback options default to on. Long press always opens the sentence for manual playback.
- The app fetches shared settings when the Library opens. Deploy the backend with its Library settings migration before enabling the controls in Admin. Older API responses use the defaults above.
