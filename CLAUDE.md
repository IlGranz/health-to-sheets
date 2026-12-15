# health-to-sheets: project memory

Read this whole file first, every session. It is the only record of what was decided. The chat where the project started is not available to you.

## What the project is

An Android app with one button, "Sincronizza". It reads the owner's Samsung Health data through Health Connect and writes it to a Google Sheet through a Google Apps Script web app bound to that Sheet. It is meant to be published on GitHub for other people to use.

Why it exists: the owner uses "Health Data Export" (`com.teqxnology.healthdataexport`). That app is closed source: its GitHub repo, teqxnology/healthexport, holds only a README. So it cannot be fixed or forked. The owner's complaints (2026-12-14), which are this project's requirements:

1. **Wrong numbers.** Steps and food (kcal and macros) in its Sheet are often buggy or wrong, and the owner has to type them in by hand.
2. **No resting heart rate.** Only the minimum heart rate is there.
3. **Automatic periodic export is behind a paywall** (premium). The owner wants it without having to sync by hand.

## Where we are

| Step | Status |
|---|---|
| 1. Feasibility check | **Done** (2026-12-14). Report: [docs/feasibility.md](docs/feasibility.md). Rerunnable checks: [tools/feasibility-checks.ps1](tools/feasibility-checks.ps1) |
| 2. Decisions (where it runs, language, name, license) | **Done** (2026-12-14): see "Decisions" |
| 3. Project folder and this memory file | **Done** (2026-12-14) |
| 4. Quick prototype ("rush v1" to learn what works) | **Done** (2026-12-14). Built: reading data, the diagnostic view, the Sync button, the Apps Script, the gap flags. Tested end to end on the owner's phone and Sheet |
| 5. Automatic daily sync | **Built and tested with a forced run** (2026-12-14). Waiting for the owner's check after the first real night. Committed (d0f79fa) |
| 6. Own look (Quiete theme `health`, three pages) | **Done and approved by the owner** (2026-12-14). Quiete v0.4.2 published; the app's changes are committed. Recolored to the dark "Fondale" palette on 2026-12-15 (Quiete v0.5.0) |

**Next step**: the owner checks the first night of automatic sync (see "Automatic daily sync" below). Everything so far is committed and pushed to github.com/IlGranz/health-to-sheets (public).

Owner-specific findings, with real values, dates and the owner's own Sheets, are in `CLAUDE.local.md`. Claude Code loads it automatically; it is gitignored because this repo is public. Read it too.

### What the prototype taught (2026-12-14, from the owner's phone)

- **Food: Samsung Health writes some meals twice into Health Connect.** Same app, same time, same name, same values; only the record id and a few milliseconds of start time differ. Health Connect's own total counts both. `dedupeFood()` in `src/lib/health.ts` sums food from raw records and keeps one of each identical group. Key: app, name, kcal and macros, with start times less than 60 s apart (since 2026-12-15; before, the start minute, which missed a pair on either side of a minute). The owner confirmed the result against Samsung Health. The diagnostic view marks discarded duplicates.
- **Steps: two sources.** Samsung Health writes **one step record per day** (00:00 to 23:59) holding the day's total; the phone's own step counter (`com.android.healthconnect.phone.…`) also writes many small records. Health Connect's aggregate picks Samsung's; summing raw records would inflate steps. Use the aggregate.
- **Samsung Health sometimes stops writing to Health Connect for hours or days and never fills the hole in.** Then steps (stale or missing daily record), food, heart rate and sleep are all short for that stretch. The app reproduces Health Connect exactly, so no reader of Health Connect can be right there. No documented way to make Samsung rewrite a period was found.
  - **A checked day stays checked (2026-12-15, owner's report):** the owner verifies a flagged day and sets its Stato to "completo" by hand; the old script set it back on the next sync. Now `Code.gs` replaces Stato and "Perché da controllare" only when the cell holds a value the app writes and may change ("da controllare", "giornata in corso" or empty). "completo" or anything typed by hand (e.g. "verificato") is kept. Safe because data in Health Connect only grows, so a complete day never becomes incomplete.
  - **Values corrected by hand are never overwritten (2026-12-15, owner's report):** a simple `onEdit` trigger in `Code.gs` sets Stato to "verificato" when the owner changes any value of a `Giorni` row by hand (edits to Stato or Aggiornato, the header and other tabs do not count; the script's own writes do not fire it). A row whose Stato is not one the app writes ("completo", "da controllare", "giornata in corso", empty), such as "verificato" or any word of the owner's, is skipped entirely by the upsert. To let the app write that day again, empty its Stato. "completo" typed by hand only protects Stato and its reason, because the app writes "completo" too and late data must still update those days.
  - **Same protection in every tab, and nothing of the owner's is ever lost (2026-12-15):** `Sonno` got a `Stato` column (second, after ID; the app never fills it), and `onEdit` works for every tab in `TABS`. Columns the owner adds (notes) are kept, stay on their row through the sort (the sort covers the whole row) and through a layout change (`align()` keeps unknown columns after the app's). The upsert reads the tab again just before writing: a row changed by hand meanwhile is kept and marked "verificato"; a change of row count or layout restarts it (3 tries, then an error the app retries). Deleting a row is not a lock: the next sync writes it again; a word in Stato (e.g. "escluso") is.
  - **Decided by the owner: flag those days.** `findGaps()` in `src/lib/health.ts` fills two `Giorni` columns. "Stato" is "completo", "da controllare" or "giornata in corso". "Perché da controllare" lists every stretch of 2 hours or more without heart-rate samples (the watch measures all day), and a missing Samsung daily step record (past days only).
- **Resting heart rate is not in Health Connect.** Zero `RestingHeartRate` records in the owner's whole history, with the permission granted. Samsung Health shows it but does not write it (public reports agree). The `Giorni` column was removed; the diagnostic view still looks for it. Getting it would need the Samsung Health Data SDK (feasibility A8); not verified that it exposes it. Never estimate it without the owner's OK.
- **Minimum heart rate** is the minimum of the day's samples. Since 2026-12-15 it is computed from the same samples `findGaps()` reads (one read per day instead of two); it equals Health Connect's `BPM_MIN`.
- **Sleep:** each session's stages (awake, light, deep, REM) add up exactly to the session's length. "Dormito (min)" = light + deep + REM (owner's decision, 2026-12-15); a session written without stages counts whole.
- **Columns the app cannot read are left out of the row** (no Health Connect permission for that type), and `Code.gs` keeps the cell it already has. `null` means "no data that day" and empties the cell. So revoking a permission never blanks values synced earlier. Needs the 2026-12-15 `Code.gs` pasted into the Sheet; an older script blanks them as before.
- **When Samsung writes:** sleep within minutes of waking; most other data the same day; about 1.5% of records after 04:00 of the next day, a few more than 24 h later. Food logged later for an earlier day gets a fixed time of that day (for example 20:00 for "Spuntino serale"), so it lands on the right day.
- **The Sheet layout:**
  - `Giorni`: Data, Stato, Passi, Kcal, Carboidrati, Grassi, Proteine, FC minima, Sonno, Perché da controllare, Aggiornato. The macro order is the owner's request.
  - `Code.gs` `readAligned()` realigns an existing tab to the current columns by header name, so a layout change no longer needs the tabs deleted. Tested with a mock in node.
- **Automatic daily sync (built 2026-12-14, `src/lib/autosync.ts`):** see the section below.
- **Raw dump for debugging:** removed on 2026-12-15 (`src/lib/rawdump.ts` and the dev-only card). It is in git history before that date if it is ever needed again.
- **Tests (2026-12-15):** `npm test` (Jest, `jest-expo` preset). `src/lib/__tests__/` covers the day helpers, the link parser, food duplicates, the daily rows, sleep and gap flags (Health Connect replaced by an in-memory list of records) and the automatic sync's timing. `apps-script/__tests__/Code.test.ts` runs `Code.gs` against an in-memory Sheet (upsert, kept columns, realigned tabs). Run them with lint and typecheck.

### Automatic daily sync (2026-12-14)

- **What the owner asked:** once a day, without opening the app, send the last 3 complete days (3 days ago to yesterday, not today) with the button's upsert. The owner said an exact 04:00 is not needed: within about 30 minutes of waking up and using the phone is fine.
- **Mechanism:** `expo-background-task` (WorkManager, MIT). Chosen over an exact AlarmManager alarm (needs `SCHEDULE_EXACT_ALARM`, denied by default since Android 14, plus Kotlin) and over a Kotlin worker (would duplicate the reading logic). The task runs about every 30 minutes; each run exits at once unless it is past 04:00 and today's sync has not worked yet. During Doze, Android holds jobs until a maintenance window or until the phone is used.
- **Retries:** after a failure, at most one try per hour. Opening the app clears that wait, because the owner may just have fixed the cause.
- **Status** is in SecureStore key `autoSync`: the last outcome with an Italian reason, and the times of the last 12 runs. No health values. The app's "Sincronizzazione automatica" card shows it.
- **Permissions:** `READ_HEALTH_DATA_IN_BACKGROUND` is asked in the same Health Connect dialog as the others, when `getFeatureStatus` says it is available. `REQUEST_IGNORE_BATTERY_OPTIMIZATIONS` lets the battery button open the system dialog. Google Play forbids it for most apps; that only matters if the app ever goes to the Play Store.
- **Lessons from the tests on the owner's phone:**
  - The release crashed at launch: Room 2.6.1 (pulled in by WorkManager 2.10.5) ships `-keep class * extends androidx.room.RoomDatabase` without members, and R8 full mode then drops the constructor that WorkManager calls by reflection. Fixed with `extraProguardRules` in `app.json` (expo-build-properties).
  - In the background, `expo-network` reported no network while the job had one (`ConnectivityManager.activeNetwork` is null for a background app). So the app never checks the network before sending; it asks only after a failed send, to choose between "niente rete" and "Foglio non raggiungibile".
  - Samsung's "App mai in sospensione" picker did not list the release app once it was excluded from battery optimization. Its standby bucket was then 5 (EXEMPTED). Whether Samsung still puts it to sleep after days unused is not verified yet.
- **Testing from adb (release build):** put the app in the background, then `adb shell dumpsys jobscheduler | grep "androidx.work.systemjobscheduler:u0a"` to find the job id, then `adb shell cmd jobscheduler run -f -n androidx.work.systemjobscheduler io.github.ilgranz.healthtosheets <id>`. A run after a success on the same day only records the run time.
- `Code.gs` did not change.

### First page: data date, last send, haptics (2026-12-15, Quiete phase 3)

- The headline is "Dati fino a ieri/oggi/al 14 dic": the last day the Sheet holds (`lastSync`). "Ultimo invio: oggi alle 04:12, automatico" is when the last successful send happened (SecureStore `lastSent`, written by the button and by the automatic sync). They differ: after the 04:12 automatic sync the Sheet covers until yesterday. `src/lib/freshness.ts` builds both texts.
- Both lines are `QNumber mode="fade"` and are drawn only once the stored dates are read, so they fade only when a successful sync changes them, never at start.
- The old "Tutto a posto" is now "Configurazione a posto" and is not the headline: warnings and errors ("Da sistemare", "Da controllare") stay in front in their color; with everything fine the three technical rows fold into one line ("Mostra i dettagli").
- Haptics: a manual sync that works plays a soft one (`successHaptic="light"`); the automatic sync never vibrates (it does not touch Quiete; a test guards it). Impostazioni has a "Vibrazione" switch (SecureStore `haptics`) and `QHapticTester` to feel the intensities.
- Quiete is pinned to a commit (no tag yet): `QNumber`, `QHapticTester` and the `QLoadingButton` haptic props are under "Unreleased" in its CHANGELOG.

### Prototype layout (2026-12-14)

- `src/App.tsx`: one screen with three pages under Quiete's floating tab bar (icons only, lucide-react-native) and the page title in the `QTopBar` oval:
  - Sincronizza: the Sheet's state with a colored status word ("Tutto a posto", "Da sistemare", "Da controllare"), the Sincronizza button (or the link field when no Sheet is linked), and a "Stato" summary of Health Connect, the automatic sync and the battery;
  - Impostazioni: Health Connect permissions, the automatic sync, the battery (the Samsung steps fold out) and unlinking the Sheet;
  - Diagnosi: the diagnostic view, plus the dev-only raw dump card.
  - Every part of a card that can appear, go or change height is wrapped in `Pezzo` (Quiete's `QUnfold`), so cards grow and shrink smoothly. This is a Quiete rule.
- `src/lib/health.ts`:
  - permissions;
  - daily rows from aggregate reads;
  - sleep sessions from raw records, a night belonging to the day it ends;
  - `diagnose()`, raw records per source app.
- `src/lib/sheet.ts`: the link (parsed like meals-and-groceries) kept in expo-secure-store, and the POST to the script, in blocks of 7 days with their nights (since 2026-12-15), so each request stays well inside the 60 s timeout. `readRange()` reads 3 days from Health Connect at a time.
- `src/lib/days.ts`: local-day helpers.
- `src/lib/autosync.ts`: the automatic daily sync (background task, retries, status). `index.js` imports it before the screen, because the task must be defined in the global scope.
- `apps-script/Code.gs`: `impostaCodice`, and `doPost`, which upserts the `Giorni` tab (key: date) and the `Sonno` tab (key: Health Connect record id). This Sheet layout is **provisional**.
- Sync range: the first sync sends 30 days; later syncs go from 2 days before the last synced day to today.
- Daily sleep: if Samsung Health wrote a session that night, only its sessions count. Otherwise all sources count.
- Theme: Quiete's own `health` theme. First version (Quiete v0.4.2, 2026-12-14): light, misty grey-green, teal accent #2e6e69. On 2026-12-15 the owner kept the teal but found the other colors too close to Pasti e spesa, and chose "Fondale" among three palettes: dark, deep sea green-black `#0d1514`, light teal accent `#6cc3b8`, pastel status colors (Quiete v0.5.0); made more vivid the same night after the owner saw it on the phone (Quiete v0.5.2: cards `#1b2d2b`, teal `#4fd1c0`). `app.json` `userInterfaceStyle` is `dark`, `backgroundColor` `#0d1514`, and the status bar is `light`.
- Package: `io.github.ilgranz.healthtosheets`, with the debug variant `.dev` from `plugins/with-dev-variant.js`. Build as in meals-and-groceries: write `android/local.properties` with cmake 3.31.6, then `assembleRelease -PreactNativeArchitectures=arm64-v8a`.
  - Always `npx expo prebuild --platform android --no-clean`: without it prebuild deletes `android/` (see "Fast native rebuilds" below). If `android/` was regenerated, rewrite `android/local.properties`.
  - Do not pin `compileSdkVersion` to 36 as the react-native-health-connect docs suggest. Expo SDK 58 modules need 37, and the build fails with `checkReleaseAarMetadata`. `expo-build-properties` sets only `minSdkVersion: 26`. Most likely step 4 is the repo skeleton: `git init`, LICENSE, README, the Expo project, and the Apps Script file.

### Fast native rebuilds (measured 2026-12-15)

**`npx expo prebuild` cleans by default.** In this Expo CLI (`@expo/cli` 58.1.x, see `build/src/prebuild/index.js`: `clean: !args['--no-clean']`) a plain `npx expo prebuild` deletes and regenerates `android/`, with its Gradle state, `android/app/.cxx` and `local.properties`. Run from a script or an agent (not interactive) it does so without asking; run in a terminal it first asks about uncommitted git changes, which is why a prebuild can sit at 0% CPU (it is waiting for an answer: read it, never rerun it non-interactively). If an earlier delete stopped halfway (`EBUSY`), `android/` is left without its `build.gradle`, manifest or `MainApplication`, and the next prebuild calls it "malformed" and clears it again.

**So always pass `--no-clean`.** After a change to `app.json`, icons, other resources or permissions:

1. No other Gradle, java or clang process running (one build at a time on this PC).
2. Back up `android/app/debug.keystore` (all three apps use the same Expo template key, SHA-1 of the file `c35d81edc0f9465ba2ab611b697d3aa49e012b5c`).
3. `npx expo prebuild --platform android --no-clean` (about 20 s; keeps `android/`, its caches and `local.properties`).
4. Check the keystore is unchanged and `android/local.properties` still points at CMake 3.31.6.
5. `cd android && ./gradlew assembleRelease -PreactNativeArchitectures=arm64-v8a --max-workers=8` in the background, output to a log file.
6. `adb install -r app/build/outputs/apk/release/app-release.apk`.

Use `--clean` only after removing a native dependency. Never run `./gradlew --stop` (it stops every Gradle daemon on the PC, also other apps' builds); close shells sitting in `android/` instead.

Outside the repo (2026-12-15): `%USERPROFILE%\.gradle\gradle.properties` has `org.gradle.caching=true` (Gradle build cache; it survives a regenerated `android/`), Windows' page file is 16-32 GB (with the old ~2 GB one, builds ran out of commit memory and the Gradle daemon or clang crashed), and the PC does not sleep on AC power. Metro ports: 8081 Meals, 8082 Gym, 8083 Health; check the port is free first.

Measured on this PC, `arm64-v8a`, `--max-workers=8`:

- Health, JS-only change: 54 s. After `--no-clean` prebuild with nothing changed: 19 s + 18 s.
- Health, from scratch after `android/` was deleted: 4 min 26 s; with the Gradle build cache 3 min 27 s.
- Gym, icon and version change: prebuild `--no-clean` 18 s + build 2 min 55 s + install = **3 min 17 s**.
- The C++ of Reanimated, Worklets, Skia and expo-modules-core is most of a from-scratch build; CMake tasks are not cacheable, so the build cache saves only about a minute there.
- The first build after a reboot is slower (cold Gradle daemon and Metro cache: Meals took 3 min 45 s for a JS-only change).

## Decisions

| Topic | Decision | Why |
|---|---|---|
| Name | `health-to-sheets` | Chosen by the owner. "Samsung" and "Google" stay out of the name as a trademark precaution; the README may say "for Samsung Health" |
| License | MIT | Chosen by the owner. It is compatible with every dependency found (see the feasibility report, C3) |
| Where it runs | **Option A**: the Android app on the phone, plus an Apps Script web app inside the Sheet | Health Connect data is only reachable on the device; there is no Samsung cloud API (feasibility A1, A3). Apps Script needs no Google Cloud project and no OAuth client, so one prebuilt APK works for every user (B1 vs B2) |
| Data source | Health Connect only | The Samsung Health Data SDK's EULA forbids redistributing its .aar, and it works without a partnership only in developer mode (feasibility A8). Stress, ECG, sleep score and energy score are not synced to Health Connect, so they are out of scope |
| Older data | Request `READ_HEALTH_DATA_HISTORY` | Without it, reads stop at 30 days before the first grant (feasibility A4) |
| Sync | Manual, one button. Incremental: the last few days plus everything since the last sync. Upsert by key, so a resync never duplicates rows | Health Connect has read rate limits whose numbers are not published (feasibility A6) |
| Background sync | **Right after v1** (owner's choice, 2026-12-14). v1 is the button with correct numbers. Automatic periodic sync (complaint 3) is the next release, built once the numbers are confirmed right | Possible with `READ_HEALTH_DATA_IN_BACKGROUND` (feasibility A5) |
| Distribution | GitHub Releases plus install from source or ADB. No Play Store for now | The Play Store costs $25 and needs a health apps declaration. Android developer verification is expected for Italy in 2027; ADB installs are exempt (feasibility C1, C2) |
| Data in v1 | Chosen by the owner: **sleep** (each session with all its stages); **food**: daily total kcal, fat, protein and carbs only (no micronutrients); **steps**: daily total only; **heart rate**: daily resting and daily minimum | Owner's answer, 2026-12-14 |
| Correctness first | Values must match what the Samsung Health app shows. Use Health Connect's aggregate reads (they merge sources by the app priority set in Health Connect) instead of summing raw records. Build a diagnostic view early that lists one day's raw records per source app, to find where wrong numbers come from. Acceptance test: several days compared by hand with the Samsung Health app | Complaint 1. The owner says the food data also looks a bit wrong inside Health Connect itself. If Samsung Health writes wrong values, no exporter can fix them; the diagnostic view tells the two cases apart |
| Reusing other code | MIT code (c0t0ber/samsung-health-bridge, react-native-health-connect) may be reused with attribution. Copy nothing from GPL or AGPL repos, nor from repos without a license (teqxnology/healthexport, kopolot/hc-sheets-sync) | Feasibility C4 |

### Stack: Expo (confirmed by the owner on 2026-12-14)

The owner first said "Kotlin for the backend?". They also asked to use their React design system **quiete** (github.com/IlGranz/quiete, local copy in `D:\dev\quiete`). Checking quiete showed:

- quiete is a **React Native (Expo)** design system: `quiete_native.tsx`, installed from a Git tag. It is not React for the web. The owner's other apps use it: `D:\dev\meals-and-groceries` (Expo SDK 58, RN 0.88.1) and `D:\dev\gym-tracker`.
- A native Kotlin + Compose app could not use quiete; the UI would have to be rebuilt.
- In option A there is no Kotlin backend. The "backend" is the Apps Script, which is JavaScript by force.

Sources and rerunnable test: feasibility report section F (F1–F3), test T6.

**Decided** (the owner answered "Sì, Expo"):
- The app: Expo + React Native + TypeScript, with quiete for the UI, pinned to **tag `v0.5.2` of IlGranz/quiete (commit `e4d6909`)** (v0.4.1 was the first MIT-licensed tag; v0.4.2 adds the `health` theme and the Unfold move; v0.5.0 makes `health` dark; v0.5.1 adds `block` to `QLoadingButton`; v0.5.2 makes `health` more vivid: lighter cards, teal `#4fd1c0`, brighter states). This is the same stack and build process as meals-and-groceries.
- Health Connect access: `react-native-health-connect` 5.2.0 (MIT). Version 6.0.0 needs react-native ≥ 0.89, and the owner's stack is on 0.88. Version 5.2.0 has `READ_HEALTH_DATA_HISTORY` and `READ_HEALTH_DATA_IN_BACKGROUND`, and ships an Expo config plugin (`app.plugin.js`). Verified on 2026-12-14 with the npm registry and the GitHub API.
- The Sheet side: Apps Script (JavaScript). Reuse the pattern of `D:\dev\meals-and-groceries\apps-script\Codice.gs`: a secret code created by an `impostaCodice` function, and a link the user pastes in the app.
- Kotlin only if a custom native module turns out to be necessary.

### Not decided yet (design work for a later step, done by the main model)

- The Sheet's layout: tabs, columns, and the key used to upsert each row.
- **Resting heart rate source.** Samsung's list of data synced to Health Connect has "Heart rate" but no resting heart rate (feasibility A2). That may be why Health Data Export only shows the minimum. Check with the diagnostic view whether any `RestingHeartRateRecord` exists. If none does, the only option is an estimate computed from heart-rate samples, such as the lowest sustained average during sleep. It must be labelled as an estimate, and it needs the owner's OK before it is built.

### Open items for the owner

1. **End-to-end test** phone → Apps Script → Sheet. It needs the owner's Google account to deploy a test script.

Answered on 2026-12-14:
- What does not work in Health Data Export: see "Why it exists".
- Which data reaches Health Connect: the owner sees every category in Health Connect, but the food data looks a bit wrong there too.
- Automatic sync: right after v1, not in it (see "Background sync").
- quiete's license: the owner said yes to MIT. Done on 2026-12-14: LICENSE added, package.json set to `MIT` and version 0.4.1, commit 4569aae, tag `v0.4.1` pushed to github.com/IlGranz/quiete. Only those three files were committed; the owner's other uncommitted work in `D:\dev\quiete` was left untouched. Test T6 confirms it.
- Quiete v0.4.2 (2026-12-14, owner's request): commit 16ade32 "Add the health theme and the Unfold move (0.4.2)", pushed to `main` on GitHub (fast-forward) with tag `v0.4.2`. It was made in a separate worktree from v0.4.1, so the owner's uncommitted work in `D:\dev\quiete` was not touched; that local `main` is still at 4569aae, and pulling will need the owner's uncommitted changes merged (several of the same files changed).

## Facts to keep

- The owner's phone, the apps that write to Health Connect on it, and how it is connected: see `CLAUDE.local.md`. Several apps write the same data types, so raw records can overlap; this is one more reason to use aggregates (feasibility A9, test T7).
- Health Connect values **cannot be read from the PC**: adb only exposes metadata (feasibility A9). Investigating data problems needs the app's diagnostic view or the dev raw dump.
- PC: Windows 11. Android SDK platforms 34–37, build-tools 36 and 37, JDK 25 (Android Studio's JBR). Gradle and AGP 9.x are in the Gradle cache.
- Similar projects, all checked on 2026-12-14:
  - c0t0ber/samsung-health-bridge: MIT, 0 stars, Google Cloud OAuth with `drive.file`, 5 data types.
  - kopolot/hc-sheets-sync: no license, Apps Script.
  - mcnaveen/health-connect-webhook: AGPL-3.0, 197 stars.

  What sets health-to-sheets apart has to be stated in the README: no Google Cloud setup, one APK for everyone, more data types, an Italian UI and the Quiete design.

## Style rules

- **Language**: code, comments, docs, README, commit messages and PR text are in English. The app's UI is in Italian: informal "tu", sentence case, buttons start with a verb, no emoji.
- **Commits and PRs**: no Claude attribution of any kind (no Co-Authored-By trailer, no "Generated with" line). The owner's global instructions require this.
- **If the stack is Expo** (follow `D:\dev\meals-and-groceries\AGENTS.md`):
  - Add packages with `npx expo install`.
  - Before touching an Expo API, read the docs for the installed SDK version.
  - `android/` is generated: configure it only through `app.json` and config plugins.
  - Run lint, typecheck and `npm test` before calling a task done.
  - Every color, space, radius and duration comes from Quiete tokens; no hard-coded values.
- **Never commit**: Apps Script URLs, secret codes, health data, keystores, `local.properties`.
- **Privacy**: health data only goes from the phone to the owner's own Sheet. No analytics, no third-party servers, and no logging of health values.
- Keep sessions short. Read excerpts (Grep, or Read with offset and limit) instead of whole files when that is enough.
- Work one step at a time. Do not start the next step until the owner says so.

## Delegating to cheaper models

Delegate only work whose correct result is obvious from a precise brief. Use a subagent (Agent tool, `model: "haiku"` or `"sonnet"`), or a separate session with a lighter `model`. Do not delegate work that is only a few tool calls: writing the brief costs more than doing it.

**Haiku: mechanical work**
- git status, commit and push (after the main model has checked the diff)
- `adb install` of an APK that is already built
- running lint, typecheck or the feasibility checks and reporting the output
- copying or moving files, renaming files or identifiers
- formatting

**Sonnet: clear tasks that follow an existing pattern**
- boilerplate that copies an existing file's pattern, for example a new data type mapping shaped like the ones already there
- README or doc sections that describe behaviour already implemented
- translating docs
- Italian UI strings that follow the rules above
- a small bug whose cause is already known

**Never delegated: the main model does these itself**
- architecture and the data model: the Sheet's tabs and columns (the contract between app and script), the sync and upsert algorithm, the choice of data types
- security and privacy: the secret code and the Apps Script access settings, Health Connect permissions and the manifest, anything that handles health data or could leak it
- design and UX decisions, and new screens
- licensing and third-party code reuse
- native build problems
- anything this file does not already decide

**Checking delegated work before accepting it**
1. The brief names the files to touch, the exact change, and what "done" looks like. The subagent reports what it changed.
2. Read the diff (`git diff`, or the files themselves) and confirm:
   - no file outside the brief changed;
   - no secret, URL or health data was added;
   - for docs: the facts match the source, for example URL and row counts.
3. Rerun the checks that apply: lint, typecheck, tests, and `tools/feasibility-checks.ps1` for docs that cite its tests.
4. If it fails, fix it yourself or re-brief once. Do not loop. Tell the owner what was delegated and that it was checked.
