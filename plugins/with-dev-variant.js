// Makes the Android debug build a separate app ("Health to Sheets Dev",
// io.github.ilgranz.healthtosheets.dev), so the development build (expo-dev-client) can sit
// next to the real app on the phone. The release build is unchanged.
const fs = require('fs');
const path = require('path');
const { withAppBuildGradle, withDangerousMod } = require('expo/config-plugins');

const SUFFIX = '.dev';
const DEV_NAME = 'Health to Sheets Dev';

function withDebugSuffix(config) {
  return withAppBuildGradle(config, (cfg) => {
    const src = cfg.modResults.contents;
    if (!src.includes(`applicationIdSuffix "${SUFFIX}"`)) {
      const next = src.replace(
        /(buildTypes\s*\{\s*debug\s*\{)/,
        `$1\n            applicationIdSuffix "${SUFFIX}"`,
      );
      if (next === src) {
        throw new Error('with-dev-variant: debug buildType not found in app/build.gradle');
      }
      cfg.modResults.contents = next;
    }
    return cfg;
  });
}

function withDebugName(config) {
  return withDangerousMod(config, [
    'android',
    (cfg) => {
      const dir = path.join(cfg.modRequest.platformProjectRoot, 'app/src/debug/res/values');
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(
        path.join(dir, 'strings.xml'),
        `<resources>\n  <string name="app_name">${DEV_NAME}</string>\n</resources>\n`,
      );
      return cfg;
    },
  ]);
}

module.exports = (config) => withDebugName(withDebugSuffix(config));
