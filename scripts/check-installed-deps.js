// Stops Metro when node_modules does not match package-lock.json for git dependencies
// (such as quiete). npm can keep an old copy of a git package when only the commit in
// the lock changes, and the app then ships with missing components that crash at runtime.
const fs = require('fs');
const path = require('path');

function readPackages(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')).packages || {};
  } catch {
    return null;
  }
}

function checkInstalledDeps(root) {
  const wanted = readPackages(path.join(root, 'package-lock.json'));
  const installed = readPackages(path.join(root, 'node_modules', '.package-lock.json'));
  if (!wanted) return;
  const stale = [];
  for (const [name, entry] of Object.entries(wanted)) {
    if (!name || !entry.resolved || !entry.resolved.startsWith('git+')) continue;
    const have = installed && installed[name] && installed[name].resolved;
    if (have !== entry.resolved) {
      stale.push(`  ${name}\n    lock:      ${entry.resolved}\n    installed: ${have || 'missing'}`);
    }
  }
  if (stale.length) {
    throw new Error(
      'node_modules is out of date with package-lock.json. Run `npm install` and build again.\n' + stale.join('\n'),
    );
  }
}

module.exports = { checkInstalledDeps };
