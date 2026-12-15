// Metro config: the Expo defaults, plus a check that node_modules matches package-lock.json.
const { getDefaultConfig } = require('expo/metro-config');
const { checkInstalledDeps } = require('./scripts/check-installed-deps');

checkInstalledDeps(__dirname);

module.exports = getDefaultConfig(__dirname);
