# health-to-sheets

An Android app that copies your Samsung Health data to your own Google Sheet with one button.

It reads the data through Android's Health Connect and sends it to a small Google Apps Script that you paste into your Sheet. There is no Google Cloud project, no OAuth client and no server in between: the data goes from your phone to your Sheet.

> **Status: prototype (0.1.0).** It works end to end, but the Sheet layout and the screens may still change. The app's interface is in Italian.

## What it copies

| Tab | One row per | Columns |
|---|---|---|
| `Giorni` | day | status, steps, food kcal, carbs, fat, protein, minimum heart rate, minutes asleep, why the day needs checking |
| `Sonno` | sleep session | status, start, end, minutes asleep, awake, light, deep, REM, source app |

Steps and heart rate use Health Connect's aggregate reads. These merge the apps that write the same kind of data by the priority you set in Health Connect, so Samsung Health's daily step count and the phone's own step counter are not added together. Food is summed from the raw records instead, because Samsung Health sometimes writes the same meal twice and Health Connect's own total counts it twice. Syncing again replaces the same days instead of adding duplicate rows; if a newer version changes the columns, the script moves the existing values to the right columns by header name.

### Days to check

Samsung Health sometimes stops writing to Health Connect for some hours, or even days, and does not fill the gap in later. On those days steps, food, heart rate and sleep can all be short, and no app that reads Health Connect can get them right. The `Stato` column marks such a day as `da controllare`. The last column says what is missing: every stretch of two hours or more with no heart-rate reading, and a missing daily step total from Samsung Health. The current day is marked `giornata in corso`.

### Your corrections are kept

If you correct a value by hand, in any tab, the row's `Stato` becomes `verificato` by itself and later syncs never change that row again. Any word of yours in `Stato` does the same, for example `escluso` for a sleep session you want to ignore (do not delete rows: the next sync would write them again). To let the app write a row again, empty its `Stato`. Columns you add yourself, such as notes, are kept and stay on their row.

The app also has a **diagnostic view**. For one day it shows the raw records of each source app next to the total that goes to the Sheet, so you can compare them with Samsung Health.

### What it cannot copy

Samsung Health does not share everything with Health Connect. Stress, ECG, sleep score and energy score are not available. Resting heart rate is shown in the Samsung Health app but not written to Health Connect, so it is not copied; the diagnostic view tells you whether your phone has it. See [docs/feasibility.md](docs/feasibility.md).

## Setup

1. **Samsung Health:** Settings → Health Connect, and allow it to write your data.
2. **Sheet:** open a Google Sheet → Extensions → Apps Script. Paste [apps-script/Code.gs](apps-script/Code.gs) and follow the steps at the top of the file. They deploy it as a web app and run `impostaCodice`, which prints a link.
3. **App:** install it, tap "Dai i permessi", then paste the link with "Incolla e collega", and tap "Sincronizza".

The link holds a secret code: anyone who has it can write to your Sheet, so do not share it. Run `impostaCodice` again to replace it.

## Building from source

Expo SDK 58, React Native 0.88, Node 20+, Android SDK 36.

```sh
npm install
npx expo prebuild --platform android
cd android && ./gradlew assembleRelease
```

Install `android/app/build/outputs/apk/release/app-release.apk` with `adb install`.

## Privacy

Health data stays between your phone and your Sheet. The app has no analytics, uses no third-party server and does not log health values. The Apps Script runs under your Google account.

## Credits

- [react-native-health-connect](https://github.com/matinzd/react-native-health-connect) (MIT) for Health Connect access.
- [Quiete](https://github.com/IlGranz/quiete) (MIT), the design system.

## License

[MIT](LICENSE).
