# Feasibility check: Samsung Health → Google Sheets with one button

Date: 2026-12-14. Idea: an app on the phone with a "Sync" button that reads Samsung Health data and writes it to a Google sheet.

This is a snapshot taken on 2026-12-14. Rerun the checks and reopen the sources before relying on a row.

Legend: ✅ possible · ⚠️ possible with compromises · ❌ not possible · ❓ not verified

Tests T1–T5 are in the script [tools/feasibility-checks.ps1](../tools/feasibility-checks.ps1). It is read-only and can be rerun (from the repository root) with:
`powershell -ExecutionPolicy Bypass -File .\tools\feasibility-checks.ps1`

## A. Reading the data

| # | Constraint | Result | Source / test | What changes for the project |
|---|---|---|---|---|
| A1 | Read Samsung Health data from another app | ✅ via Health Connect | [Samsung blog, Health Connect](https://developer.samsung.com/health/blog/en/accessing-samsung-health-data-through-health-connect). **Test T2**: on the owner's SM-S942B there are Samsung Health 7.1.4, the system Health Connect (Android 17) and Health Data Export 1.1.7, which reads directly from Health Connect | The app must run **on the phone** and read from Health Connect, not from Samsung Health directly |
| A2 | Which data reaches Health Connect | ⚠️ | Same blog, table of synced types: steps, workouts (calories, distance, HR, speed, VO2max), heart rate, sleep with stages, weight, body fat, basal metabolic rate, height, SpO2, blood pressure, blood glucose, nutrition. The blog also says that "activity tracker" data is **not** synced | **Stress, ECG, sleep score and energy score are not in the table**: no Health Connect-based app can read them. The blog warns that the synced types may change with Samsung Health versions |
| A3 | Cloud or REST API for Samsung Health data | ❌ (not found) | None of the official pages read mentions one; the SDK and Health Connect work only on the device. I did not read the whole API reference, so I cannot rule it out completely | A service on a PC or server that reads the data "remotely" is not possible |
| A4 | History older than 30 days | ⚠️ | [read-data, Read data older than 30 days](https://developer.android.com/health-and-fitness/guides/health-connect/develop/read-data#read-older-data): by default only the 30 days before the first permission grant can be read; beyond that `READ_HEALTH_DATA_HISTORY` is needed | The app must also request the "history" permission. Alternatively, for the full history, use the official ZIP export once |
| A5 | Background reading (automatic sync) | ✅ (not required for now) | [read-data, Background read example](https://developer.android.com/health-and-fitness/guides/health-connect/develop/read-data#background-read-example): requires the `READ_HEALTH_DATA_IN_BACKGROUND` permission plus WorkManager | The manual button does not need it; automatic sync can be added later |
| A6 | Read rate limits | ⚠️ | [rate-limiting](https://developer.android.com/health-and-fitness/guides/health-connect/plan/rate-limiting): there is a periodic limit and a daily limit, stricter in the background, but **the numbers are not published** | An incremental sync (only the last few days) with paged reads is needed. The real numbers can only be found by trying on the phone. **Test T7** (added later on 2026-12-14): `dumpsys healthconnect` on the owner's phone shows per-app foreground quotas whose `remaining` values suggest about 80,000 reads per 15 min and per 24 h, and 1,000 writes per 15 min / 8,000 per 24 h. This is observed, not documented; background quotas did not appear |
| A7 | Android versions and tools | ✅ | [get-started](https://developer.android.com/health-and-fitness/guides/health-connect/develop/get-started): Health Connect is part of Android from 14; the SDK supports API 26+; connect-client 1.1.0 requires compileSdk 36 and AGP ≥ 8.9.1. **Test T1**: latest stable 1.1.0, Apache 2.0 license. **Test T5**: on the owner's PC there are SDK 36/37 and JDK 25 | No obstacle: the PC is already ready |
| A8 | Samsung Health Data SDK (for the data missing from Health Connect) | ⚠️ for personal use, ❌ for distribution | [Developer mode](https://developer.samsung.com/health/data/guide/developer-mode.html): reading works in developer mode, "only for testing or debugging". [Process](https://developer.samsung.com/health/data/process.html): distributing requires a partnership. [EULA](https://developer.samsung.com/end-user-license) §2.2: forbids copying or transferring the software to third parties | **The .aar file cannot be in a public repo** and the app cannot be distributed. Out of v1; at most an optional module where everyone downloads the SDK themselves |
| A9 | Reading the owner's Health Connect values from the PC over adb | ❌ | **Test T7**: `adb shell cmd healthconnect help` only offers commands for test records of the shell package; `dumpsys healthconnect` shows metadata (apps, quotas), no values. It does show which apps write data: Samsung Health, Hevy and RENPHO Health | Data problems can only be investigated from an app that holds the read permissions, so the app needs a diagnostic view of raw records per source |

## B. Writing to Google Sheets

| # | Constraint | Result | Source / test | What changes |
|---|---|---|---|---|
| B1 | **Route 1: Apps Script in the sheet** (the app sends the data with a POST, the script writes it) | ⚠️ ❓ | [Web app](https://developers.google.com/apps-script/guides/web): `doPost` is required. [Manifest](https://developers.google.com/apps-script/manifest/web-app-api-executable#webapp): `ANYONE_ANONYMOUS` means anyone can call it even without logging in. [Content, Redirects](https://developers.google.com/apps-script/guides/content#redirects): the response arrives through a redirect to script.googleusercontent.com. [Quotas](https://developers.google.com/apps-script/guides/services/quotas): maximum 6 minutes per execution, free even with Gmail accounts. **I did not do a full test** | No Google Cloud and no OAuth, and **the same APK works for everyone**. However, the URL is public, so a secret token is needed, and the client must follow the redirect |
| B2 | **Route 2: Sheets API with Google sign-in in the app** | ⚠️ | [Android authorization](https://developer.android.com/identity/authorization): an Android OAuth client tied to the package name and SHA-1 is required. [Scopes](https://developers.google.com/sheets/api/scopes): `spreadsheets` is "Sensitive", `drive.file` "Non-sensitive". [Audience](https://support.google.com/cloud/answer/15549945#publishing-status-testing): in Testing status, at most 100 test users and authorizations that **expire after 7 days**. [OAuth2, refresh token expiration](https://developers.google.com/identity/protocols/oauth2) | Using only `drive.file` and setting the app to "In production", verification is not mandatory. However, **everyone who builds from the repo must create their own Cloud project and OAuth client**: a prebuilt APK does not work for everyone (this is the limit also declared by c0t0ber/samsung-health-bridge) |
| B3 | Sheets limits | ✅ | [API limits](https://developers.google.com/sheets/api/limits): 60 requests per minute per user, free. [File size](https://support.google.com/docs/answer/37603): up to 20 million cells | One row per day for years is not a problem. Raw heart-rate samples are: aggregate them by day |

## C. Publishing, licenses and costs

| # | Constraint | Result | Source / test | What changes |
|---|---|---|---|---|
| C1 | Google Play | ⚠️ | [Registration](https://support.google.com/googleplay/android-developer/answer/6112435): $25 one-time. [Health apps](https://support.google.com/googleplay/android-developer/answer/13996823): mandatory declaration, public privacy policy and review of every permission | Not needed to start: begin with GitHub Releases and manual installation |
| C2 | Android developer verification (for installing APKs outside the Play Store) | ⚠️ | [Developer verification](https://developer.android.com/developer-verification): from 30/9/2026 it is mandatory only in BR, ID, SG and TH; rest of the world "2027 and beyond". [FAQ](https://developer.android.com/developer-verification/guides/faq): installs via ADB are exempt. [Limited distribution](https://developer.android.com/developer-verification/guides/limited-distribution): free account, up to 50 devices | For the owner (ADB or Android Studio) it always works. For other users, from 2027 a verified developer or the "advanced flow" on the phone is needed. **The date for Italy is not confirmed** |
| C3 | Dependency licenses | ✅ | **T1**: connect-client Apache 2.0. **T4**: Flutter plugin `health` MIT, `react-native-health-connect` MIT | Compatible with MIT and with Apache 2.0 |
| C4 | Reusing other people's code | ⚠️ | **T3**: HC Webhook AGPL-3.0, HCGateway GPL-3.0, samsung-health-bridge MIT, healthexport and hc-sheets-sync **without a license**. [GitHub docs](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/licensing-a-repository) and [choosealicense](https://choosealicense.com/no-permission/): without a license nobody may copy the code | MIT code can be reused with attribution. Nothing is copied from AGPL and GPL into an MIT project. From unlicensed repos at most ideas are taken, never code |
| C5 | Costs | ✅ €0 | Sources B1–B3 and C1 | Free for personal use; $25 only if one day we go on the Play Store |

## D. The idea under discussion

1. **The app the owner already uses is exactly the first project on GitHub.** **T2 + T3**: on the phone the owner has `com.teqxnology.healthdataexport` 1.1.7, and the repo `teqxnology/healthexport` contains **only the README**. So it is closed source: it cannot be fixed or forked. It already does "Health Connect → Google Sheets".
2. **Two open-source clones almost identical to the owner's idea already exist**, created in November 2026 and with 0 stars:
   - `c0t0ber/samsung-health-bridge` (MIT): Samsung Health → Health Connect → one sheet, `drive.file`, upsert by date, 5 data types.
   - `kopolot/hc-sheets-sync` (no license): Apps Script and daily totals.

   **Conclusion: the project is feasible but not new.** It makes sense if the owner wants to own and understand it, or needs something those do not do (more data types, setup without Google Cloud, a single APK, Italian). Otherwise the honest alternative is to fork or contribute to samsung-health-bridge.
3. **Main risk**: if Health Data Export lacks stress, sleep score, ECG or energy score, **no Health Connect-based app will solve it** (see A2 and A8).

## E. What I could not verify and what would unblock it

| Item | What is missing | What unblocks it |
|---|---|---|
| Full test phone → Apps Script → sheet | The owner's Google account | The owner publishes a 15-line test script (I prepare it) and we call it with curl |
| Health Connect limit numbers | They are not published | A test on the phone with a minimal app |
| Which data Samsung Health actually writes on the owner's phone | Access to Health Connect | The owner checks: Impostazioni → Health Connect → Dati e accesso (Settings → Health Connect → Data and access), and sees which categories have data from Samsung Health |
| What does not work in Health Data Export | Only the owner knows | The owner tells me: it decides whether starting from scratch makes sense |
| Date of developer verification in Italy | Google has not published it yet | Recheck the developer verification page in 2027 |

## F. Stack fit (added after the owner's answers, 2026-12-14)

| # | Constraint | Result | Source / test | What it changes |
|---|---|---|---|---|
| F1 | Reusing the owner's design system "quiete" | ⚠️ | **Test T6**: quiete's package.json says "React Native (Expo) components and design tokens". [IlGranz/quiete](https://github.com/IlGranz/quiete) | quiete is React Native, not React for the web. It fits an Expo app; a native Kotlin/Compose UI could not use it |
| F2 | Health Connect from React Native on the owner's stack (Expo SDK 58, RN 0.88.1) | ✅ with 5.2.0 | **Test T6**: react-native-health-connect 5.2.0 is MIT with peer `react-native: *` and has `READ_HEALTH_DATA_HISTORY` and `READ_HEALTH_DATA_IN_BACKGROUND`. 6.0.0 needs RN ≥ 0.89. [Docs: history permission](https://github.com/matinzd/react-native-health-connect/blob/main/docs/docs/api/methods/18-readHealthDataHistoryPermission.md) | Pin 5.2.0 until the stack moves to RN ≥ 0.89 |
| F3 | quiete's license | ✅ (fixed on 2026-12-14) | **Test T6**: until 2026-12-14 the repo had no license and package.json said `UNLICENSED`. The owner then added MIT (tag `v0.4.1`); T6 now reports `MIT` for both. [choosealicense](https://choosealicense.com/no-permission/) explains why it mattered | Depend on `github:IlGranz/quiete#v0.4.1` or later; earlier tags have no license |
