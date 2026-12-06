const fs = require('node:fs');
const {createHash, randomUUID} = require('node:crypto');

function configRevision(file, source) {
  return createHash('sha256').update(file).update('\0').update(source).digest('hex');
}

function replaceConfig(file, source, updated) {
  if (source === updated) return false;
  const pending = `${file}.desk-${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(pending, updated, {encoding: 'utf8', flag: 'wx'});
    let current;
    try { current = fs.readFileSync(file, 'utf8'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; current = null; }
    if (current !== source) {
      throw new Error('助手配置已更新，请重新读取后再保存');
    }
    fs.renameSync(pending, file);
  } finally {
    fs.rmSync(pending, {force: true});
  }
  return true;
}

module.exports = {configRevision, replaceConfig};
