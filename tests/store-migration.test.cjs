const { test } = require('node:test');
const assert = require('node:assert/strict');

test('first startup imports legacy state once and preserves the current database thereafter', () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { Store } = require('../electron/store.cjs');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dailyassistant-migration-'));
  try {
    const legacyFile = path.join(root, 'legacy', 'legacy.sqlite');
    const currentFile = path.join(root, 'current', 'current.sqlite');
    const legacy = new Store(legacyFile);
    legacy.state.games[0].path = 'D:/BetterGI/BetterGI.exe';
    legacy.state.settings.qqCompletion = true;
    legacy.save();
    legacy.close();
    const imported = new Store(currentFile, { legacyFile });
    assert.equal(imported.state.games[0].path, 'D:/BetterGI/BetterGI.exe');
    assert.equal(imported.state.settings.qqCompletion, true);
    imported.state.games[0].path = 'E:/BetterGI/BetterGI.exe';
    imported.save();
    imported.close();
    const reopened = new Store(currentFile, { legacyFile });
    assert.equal(reopened.state.games[0].path, 'E:/BetterGI/BetterGI.exe');
    reopened.close();
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
