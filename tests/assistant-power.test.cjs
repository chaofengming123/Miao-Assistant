const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {addMaaTask, readAssistantPower, saveAssistantPower} = require('../electron/assistant-power.cjs');

function fixture(t, id) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'desk-assistant-power-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const game = {id, path: path.join(root, 'Assistant.exe')};
  fs.writeFileSync(game.path, '');
  function write(relative, data) {
    const file = path.join(root, relative);
    fs.mkdirSync(path.dirname(file), {recursive: true});
    fs.writeFileSync(file, typeof data === 'string' ? data : JSON.stringify(data, null, 2));
    return () => JSON.parse(fs.readFileSync(file, 'utf8'));
  }
  return {game, write, read: () => readAssistantPower(game)};
}

test('BetterGI 修改绑定的一条龙方案，按启用的周计划设置副本', t => {
  const {game, write, read} = fixture(t, 'genshin');
  game.profile = '绑定方案';
  write('User/config.json', {selectedOneDragonFlowConfigName: '本体选中'});
  const base = {TaskOrder: ['domain', 'mail'], TaskDefinitions: {domain: '自动秘境', mail: '领取邮件'},
    TaskEnabledList: {domain: true, mail: true}, DomainName: '秘境甲', WeeklyDomainEnabled: false, MondaySelectedValue: '2'};
  const untouched = write('User/OneDragon/本体选中.json', base);
  const stored = write('User/OneDragon/绑定方案.json', base);
  write('GameTask/AutoTrackPath/Assets/tp.json', {data: [{points: [{type: 'BlessDomain', name: '秘境甲', rewards: ['素材甲']}, {type: 'MasteryDomain', name: '秘境乙'}]}]});
  const config = read();
  assert.deepEqual(config.targets[0].fields.find(field => field.id === 'DomainName').choices[1].rewards, ['素材甲']);
  assert.throws(() => saveAssistantPower(config, {revision: config.revision, target: 'domain', changes: {MondayDomainName: '秘境乙'}}), /请检查/);
  saveAssistantPower(config, {revision: config.revision, target: 'domain', changes: {WeeklyDomainEnabled: true, MondayDomainName: '秘境乙'}});
  assert.deepEqual(stored(), {...base, WeeklyDomainEnabled: true, MondayDomainName: '秘境乙'});
  assert.deepEqual(untouched(), base);
});

test('MAA 只编辑选中的理智作战并允许追加独立任务，同时保留原有队列', t => {
  const {write, read} = fixture(t, 'arknights');
  const rows = [{TaskType: 'StartUp'}, {TaskType: 'Fight', StagePlan: ['Annihilation'], UseWeeklySchedule: true},
    {TaskType: 'Fight', StagePlan: ['DS-7'], UseStone: false}];
  const stored = write('config/gui.new.json', {Current: 'Default', Configurations: {Default: {TaskQueue: rows}, Other: {TaskQueue: rows}}});
  const config = read();
  assert.equal(config.addOptions.some(item => item.value === 'StartUp'), false);
  assert.throws(() => addMaaTask(config, {revision: config.revision, type: 'StartUp', name: '', enabled: true}), /请检查/);
  saveAssistantPower(config, {revision: config.revision, target: '2', changes: {UseOptionalStage: true, optional: '1-7', stage: 'CE-6'}});
  assert.deepEqual(stored().Configurations.Default.TaskQueue[2].StagePlan, ['CE-6', '1-7']);
  assert.deepEqual(stored().Configurations.Other.TaskQueue, rows);
  assert.throws(() => addMaaTask(read(), {revision: config.revision, type: 'Fight', name: '', enabled: false}), /重新读取/);
  const next = read();
  assert.equal(addMaaTask(next, {revision: next.revision, type: 'Fight', name: '材料补给', enabled: false}).id, '3');
  assert.deepEqual(stored().Configurations.Default.TaskQueue[3], {$type: 'FightTask', TaskType: 'Fight', Name: '材料补给', IsEnable: false});
});

test('MaaEnd 根据本机任务资源验证联动的选项，仅保存目标实例对应任务', t => {
  const {write, read} = fixture(t, 'endfield');
  write('interface.json', {import: ['tasks/ProtocolSpace.json'], languages: {zh_cn: 'locales/zh_cn.json'}});
  write('locales/zh_cn.json', {'task.protocol': '协议空间', 'task.options': '目标'});
  write('tasks/ProtocolSpace.json', `{
    // MaaEnd ships commented task definitions
    "task": [{"name":"ProtocolSpace", "label":"$task.protocol", "option":["ProtocolSpaceTab"]}],
    "option": {
      "ProtocolSpaceTab": {"label":"$task.options", "cases":[{"name":"OperatorProgression", "option":["OperatorProgression"]},{"name":"CrisisDrills", "option":["CrisisDrills"]}]},
      "CrisisDrills": {"cases":[{"name":"AdvancedProgression1"},{"name":"AdvancedProgression2"}]},
      "OperatorProgression": {"cases":[{"name":"SkillUp"}]},
    },
  }`);
  const nativeTask = {id: 'power', taskName: 'ProtocolSpace', enabled: true,
    optionValues: {AutoFightAxis: {type: 'switch', value: true}, OperatorProgression: {type: 'select', caseName: 'SkillUp'}}};
  const stored = write('config/mxu-MaaEnd.json', {lastActiveInstanceId: 'active', instances: [
    {id: 'other', name: '其他方案', tasks: [nativeTask]}, {id: 'active', name: '日常', tasks: [nativeTask]}
  ]});
  const config = read();
  assert.equal(config.targets[0].id, 'active/power');
  assert.match(config.targets[0].label, /协议空间/);
  saveAssistantPower(config, {revision: config.revision, target: 'active/power',
    changes: {ProtocolSpaceTab: 'CrisisDrills', CrisisDrills: 'AdvancedProgression2'}});
  assert.deepEqual(stored().instances[0].tasks[0], nativeTask);
  assert.deepEqual(stored().instances[1].tasks[0].optionValues, {...nativeTask.optionValues,
    ProtocolSpaceTab: {type: 'select', caseName: 'CrisisDrills'}, CrisisDrills: {type: 'select', caseName: 'AdvancedProgression2'}});
});
