const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {MaaRewardSync} = require('../electron/maa-reward-sync.cjs');
const {maaStageRewards, maaRewardCatalog} = require('../electron/assistant-rewards.cjs');

const activity = {Official: {sideStoryStage: {Event: {Activity: {
  StageName: '新活动', UtcStartTime: '2026/12/04 12:00:00', UtcExpireTime: '2026/12/06 03:59:59', TimeZone: 8
}, Stages: [{Value: 'EP-8', Drop: 'mat'}]}}}};
const stages = [{code: 'EP-8', stageId: 'act_new_08', apCost: 21, dropInfos: [{itemId: 'mat', dropType: 'NORMAL_DROP'}]}];
const items = {mat: {name: '活动材料'}};
const resourceFor = url => new URL(url).pathname.endsWith('stages.json') ? stages : new URL(url).pathname.endsWith('item_index.json') ? items : activity;
const result = payload => new Response(JSON.stringify(payload), {status: 200, headers: {'Content-Type': 'application/json'}});

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'desk-maa-drop-sync-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  return {file: path.join(root, 'maa-drop-catalog.json'), exe: path.join(root, 'MAA.exe')};
}

test('启动同步合并并发请求，中国时间跨日重新拉取，重启可沿用今日缓存', async t => {
  const {file, exe} = fixture(t);
  let now = Date.parse('2026-12-04T15:59:00Z');
  const calls = [], updates = [];
  const options = {file, clock: () => now, onChange: status => updates.push(status.phase),
    fetchImpl: async url => { calls.push(url); return result(resourceFor(url)); }};
  const sync = new MaaRewardSync(options);
  const first = sync.syncToday();
  assert.equal(sync.syncToday(), first);
  assert.equal((await first).phase, 'ready');
  assert.deepEqual(updates, ['syncing', 'ready']);
  assert.equal(calls.length, 3);
  assert.equal(maaStageRewards(exe, 'Official', ['EP-8'], sync.parts)[0].groups[0].names[0], '活动材料');
  assert.equal(maaRewardCatalog(exe, 'Official', now, sync.parts).rows.find(row => row.code === 'EP-8').category, 'events');
  const reopened = new MaaRewardSync(options);
  assert.equal((await reopened.syncToday()).phase, 'ready');
  assert.equal(calls.length, 3);
  now += 120000;
  await reopened.syncToday();
  assert.equal(calls.length, 6);
});

test('活动源故障时切换官方备用源，格式错误的掉落数据保留旧副本，重启只重试缺失部分', async t => {
  const {file} = fixture(t);
  let now = Date.parse('2026-12-04T08:00:00+08:00');
  await new MaaRewardSync({file, clock: () => now, fetchImpl: async url => result(resourceFor(url))}).syncToday();
  const original = fs.readFileSync(file, 'utf8');
  now += 86400000;
  const calls = [];
  const sync = new MaaRewardSync({file, clock: () => now, fetchImpl: async url => {
    calls.push(url);
    if (url.startsWith('https://api.maa.plus/')) return new Response(null, {status: 503});
    if (new URL(url).pathname.endsWith('stages.json')) return result([{code: '不完整'}]);
    return result(resourceFor(url));
  }});
  const status = await sync.syncToday();
  assert.equal(status.phase, 'partial');
  assert.equal(status.times.activity, now);
  assert.equal(status.times.stages, now - 86400000);
  assert.deepEqual(sync.parts.stages, JSON.parse(original).feeds.stages);
  assert.ok(calls.some(url => url.includes('/MaaRelease/')));
  await sync.syncToday();
  assert.equal(calls.length, 5);
  const retry = [];
  const reopened = new MaaRewardSync({file, clock: () => now, fetchImpl: async url => { retry.push(url); return result(stages); }});
  assert.equal((await reopened.syncToday()).phase, 'ready');
  assert.equal(retry.length, 1);
  assert.ok(retry[0].endsWith('/stages.json'));
});

test('所有来源失败时，既有同步缓存字节和关卡奖励保持可用', async t => {
  const {file, exe} = fixture(t);
  let now = Date.parse('2026-12-04T09:00:00+08:00');
  await new MaaRewardSync({file, clock: () => now, fetchImpl: async url => result(resourceFor(url))}).syncToday();
  const before = fs.readFileSync(file, 'utf8');
  now += 86400000;
  const sync = new MaaRewardSync({file, clock: () => now, fetchImpl: async () => { throw new Error('offline'); }});
  assert.equal((await sync.syncToday()).phase, 'failed');
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  assert.deepEqual(maaStageRewards(exe, 'Official', ['EP-8'], sync.parts)[0].groups[0].names, ['活动材料']);
});
