const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const {Store} = require('../electron/store.cjs');
const {command} = require('../electron/qq-commands.cjs');

test('only recent private owner messages can select daily jobs', () => {
  const now = Date.now();
  const d = {id:'m1', author:{user_openid:'owner'}, timestamp:new Date(now).toISOString()};
  const event = {op:0, t:'C2C_MESSAGE_CREATE', d};
  for (const [name, target] of Object.entries({
    所有:'all', 原神:'genshin', 星铁:'starrail', 明日方舟:'arknights', 终末地:'endfield'
  })) {
    d.content = '执行' + name + '每日任务';
    assert.equal(command(event,'owner',now),target);
    assert.equal(command(event,'other',now),undefined);
    assert.equal(command(event,'owner',now+120001),undefined);
    assert.equal(command({...event,t:'GROUP_AT_MESSAGE_CREATE'},'owner',now),undefined);
  }
  d.content = '请执行所有每日任务';
  assert.equal(command(event,'owner',now),undefined);
});

test('retention protects queued, active and unresolved runs and deletes expired logs', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'daily-retention-'));
  const store = new Store(path.join(dir,'data.sqlite'));
  t.after(()=>{
    store.close();
    fs.rmSync(dir,{recursive:true,force:true});
  });
  const now = Date.now();
  const cutoff = now - 7*86400000;
  const make = ended => ({id:randomUUID(),ended,logs:[{at:'test',message:'entry'}]});
  const old = new Date(cutoff-1).toISOString();
  const expired = make(old);
  const keep = [make(new Date(cutoff).toISOString()),make(null),make(old),make(old)];
  store.state.runs = [expired,...keep];
  store.state.queue.active = keep[2].id;
  store.state.queue.pending = [{id:keep[3].id}];
  store.appendLog(expired,'test','hello');
  store.save();
  assert.equal(store.pruneRuns(now),1);
  assert.deepEqual(store.state.runs,keep);
  assert.equal(fs.existsSync(expired.logPath),false);
  assert.equal(store.db.prepare('SELECT count(*) n FROM run_logs').get().n,keep.length);
  assert.equal(store.pruneRuns(now),0);
});
