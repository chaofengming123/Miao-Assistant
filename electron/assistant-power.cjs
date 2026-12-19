const fs = require('node:fs');
const path = require('node:path');
const {isDeepStrictEqual} = require('node:util');
const {configRevision, replaceConfig} = require('./assistant-config-file.cjs');
const {maaEndPower} = require('./maaend-power.cjs');
const {rewardResource, rewardNames, leyLineRewards} = require('./assistant-rewards.cjs');

const weekdays = [['Monday', '周一'], ['Tuesday', '周二'], ['Wednesday', '周三'],
  ['Thursday', '周四'], ['Friday', '周五'], ['Saturday', '周六'], ['Sunday', '周日']];
const {stageChoices}=require('./maa-stages.cjs');
// Standard entries in MAA's task picker. MAA fills type-specific defaults on deserialization.
const maaTaskTypes = new Map([
  ['StartUp', '开始唤醒'], ['Fight', '理智作战'], ['Infrast', '基建换班'],
  ['Recruit', '公开招募'], ['Mall', '信用购物'], ['Award', '领取奖励'], ['OperProgress', '干员养成'],
  ['Roguelike', '集成战略'], ['UserDataUpdate', '更新数据'], ['DepotMaintain', '库存保持'], ['SwitchTheme', '切换主题']
]);

function jsonConfig(file, label) {
  try {
    const source = fs.readFileSync(file, 'utf8');
    const data = JSON.parse(source.replace(/^\uFEFF/, ''));
    return {file, source, data, revision: configRevision(file, source)};
  } catch { throw new Error(`无法读取${label}，请检查助手路径和配置`); }
}

const choice = (value, label = value) => ({value, label});
const field = (owner, id, label, kind, options = {}) => ({
  id, label, kind, value: owner[id] ?? options.fallback ?? '',
  apply: value => { owner[id] = value; }, ...options
});
const toggle = (owner, id, label, children) => field(owner, id, label, 'toggle', {fallback: false, children});
const number = (owner, id, label, min = 0, max = 9999, fallback = min) =>
  field(owner, id, label, 'number', {min, max, fallback});
const select = (owner, id, label, choices) => field(owner, id, label, 'select', {choices});

function bgiPower(root, game) {
  const user = path.join(root, 'User');
  const prefs = rewardResource(path.join(user, 'config.json'));
  const profile = game.profile || prefs?.selectedOneDragonFlowConfigName;
  if (!profile || /[\\/:]/.test(profile) || ['.', '..'].includes(profile)) throw new Error('请先绑定有效的 BetterGI 一条龙方案');
  const config = jsonConfig(path.join(user, 'OneDragon', `${profile}.json`), 'BetterGI 一条龙方案');
  const plan = config.data;
  const ids = Array.isArray(plan.TaskOrder) ? plan.TaskOrder : Object.keys(plan.TaskEnabledList ?? {});
  const names = ids.map(id => [id, plan.TaskDefinitions?.[id] ?? id]);
  const domains = bgiDomains(root);
  const domainField = (key, label, emptyLabel) => domains.length
    ? {...select(plan, key, label, [choice('', emptyLabel), ...domains]), rewardLabel: '秘境奖励',
      rewardFallback: key === 'DomainName' ? undefined : 'DomainName'}
    : field(plan, key, label, 'text', {placeholder: emptyLabel, rewardLabel: '秘境奖励'});
  const leyTypes = [{...choice('', '沿用独立任务'), rewards: leyLineRewards[prefs?.autoLeyLineOutcropConfig?.leyLineOutcropType]},
    ...Object.entries(leyLineRewards).map(([value, rewards]) => ({...choice(value), rewards}))];
  const countries = [choice('', '沿用独立任务'), ...bgiLeyLineCountries(root)];
  const setup = {
    自动秘境: () => [
      domainField('DomainName', '默认秘境', '请选择秘境'),
      toggle(plan, 'WeeklyDomainEnabled', '按游戏日设置秘境', weekdays.map(([day, label]) =>
        domainField(`${day}DomainName`, label, '沿用默认秘境')))
    ],
    自动地脉花: () => [
      toggle(plan, 'LeyLineResinExhaustionMode', '树脂耗尽模式', [toggle(plan, 'LeyLineOpenModeCountMin', '取自动次数与手动次数中的较小值')]),
      number(plan, 'LeyLineRunCount', '刷取次数（0 沿用独立任务）'),
      ...weekdays.map(([day, label]) => ({...toggle(plan, `LeyLineRun${day}`, label, [
        {...select(plan, `LeyLine${day}Type`, `${label}地脉花`, leyTypes), rewardLabel: '地脉花奖励'},
        select(plan, `LeyLine${day}Country`, `${label}国家`, countries)
      ]), value: plan[`LeyLineRun${day}`] ?? true}))
    ],
    自动首领讨伐: () => [field(plan, 'AutoBossName', '首领名称', 'text'),
      number(plan, 'AutoBossRunCount', '每次运行的挑战次数', 1, 9999, 1)],
    合成浓缩树脂: () => [number(plan, 'MinResinToKeep', '保留的原粹树脂')]
  };
  const targets = names.filter(([,name]) => Object.hasOwn(setup, name)).map(([id, name]) => ({
    id, label: name, fields: [toggle(plan.TaskEnabledList, id, `启用${name}`), ...setup[name]()],
    hint: name === '自动地脉花' ? 'BetterGI 在七天均未勾选时按每天运行处理。请用任务开关暂停。' : ''
  }));
  return {...config, profile: `一条龙方案 · ${profile}`, targets,
    empty: '当前一条龙方案还没有管理台可编辑的清体力任务。'};
}

function bgiDomains(root) {
  try {
    const resources = jsonConfig(path.join(root, 'GameTask/AutoTrackPath/Assets/tp.json'), '秘境资源').data;
    const types = new Map([['BlessDomain', '祝圣'], ['MasteryDomain', '精通'], ['ForgeryDomain', '炼武']]);
    const entries = new Map();
    for (const point of resources.data.flatMap(scene => scene.points ?? [])) {
      if (types.has(point.type) && point.name) entries.set(point.name, {
        ...choice(point.name, `${point.name} · ${types.get(point.type)}`), rewards: rewardNames(point.rewards)
      });
    }
    return [...entries.values()];
  } catch { return []; }
}

function bgiLeyLineCountries(root) {
  try {
    const data = jsonConfig(path.join(root, 'GameTask/AutoLeyLineOutcrop/Assets/LeyLineOutcropData.json'), '地脉路线').data;
    return [...new Set(data.blossoms.map(row => row.region).filter(Boolean))].map(name => choice(name));
  } catch { return []; }
}

function readMaaConfig(root, game) {
  const current = path.join(root, 'config', 'gui.new.json');
  const config = jsonConfig(fs.existsSync(current) ? current : path.join(root, 'config', 'gui.json'), 'MAA 的任务方案');
  const profile = game.profile || config.data.Current;
  const nativeProfile = config.data.Configurations?.[profile];
  if (!Array.isArray(nativeProfile?.TaskQueue)) throw new Error('当前 MAA 方案缺少可编辑的任务队列，请检查绑定的方案');
  return {...config, nativeProfile, profileName: profile, tasks: nativeProfile.TaskQueue};
}

function maaPower(root, game, synced) {
  const config = readMaaConfig(root, game);
  const choices=stageChoices(game,config.nativeProfile,synced);
  return maaPlan(config,choices);
}

function weeklySchedule(row){
  const schedule=row.WeeklySchedule??{};
  return toggle(row, 'UseWeeklySchedule', '启用周计划', [{id: 'weekdays', label: '运行日期', kind: 'multiple',
        choices: weekdays.map(([value, label]) => choice(value, label)),
        value: weekdays.filter(([day]) => schedule[day] !== false).map(([day]) => day),
        apply: days => { row.WeeklySchedule = {...schedule, ...Object.fromEntries(weekdays.map(([day]) => [day, days.includes(day)]))}; }}]);
}

function maaPlan(config,choices){
  const {tasks, profileName} = config;
  let ordinal = 0;
  const targets = tasks.flatMap((row, index) => {
    if (row?.TaskType !== 'Fight') return [];
    const stages = row.StagePlan ?? [''];
    function setMain(value) { row.StagePlan = [value, ...(row.StagePlan ?? stages).slice(1)]; }
    function setOptional(value) { row.StagePlan = [row.StagePlan?.[0] ?? '', ...value.split(/\r?\n/).map(stage => stage.trim()).filter(Boolean)]; }

    ordinal++;
    const label = row.Name || `理智作战 ${ordinal}`;
    return [{id: String(index), label: `${label} · ${stages[0] === 'Annihilation' ? '剿灭' : stages[0] || '当前/上次'}`, fields: [
      {...toggle(row, 'IsEnable', '启用此任务'), value: row.IsEnable !== false},
      {id: 'stage', label: '首选关卡', kind: 'text', value: stages[0] ?? '', apply: setMain, maaRewards: true,
        placeholder: '留空使用当前/上次关卡', pattern: '[A-Za-z0-9@_-]*', choices},
      toggle(row, 'IsStageManually', '手动输入'),
      toggle(row, 'HideUnavailableStage', '隐藏未开放关卡'),
      toggle(row, 'UseCustomAnnihilation', '指定剿灭关卡', [
        {...select(row,'AnnihilationStage','剿灭关卡',[choice('Annihilation','当期剿灭'),choice('Chernobog@Annihilation','切尔诺伯格'),choice('LungmenOutskirts@Annihilation','龙门外环'),choice('LungmenDowntown@Annihilation','龙门市区')]),value:row.AnnihilationStage||'Annihilation'}
      ]),
      toggle(row, 'UseOptionalStage', '使用备选关卡', [{id: 'optional', label: '备选关卡（每行一个）', kind: 'textarea',
        value: stages.slice(1).join('\n'), apply: setOptional, pattern: '[A-Za-z0-9@_\\-\\s]*', maaRewards: true}]),
      weeklySchedule(row),
      toggle(row, 'EnableTimesLimit', '指定挑战次数', [number(row, 'TimesLimit', '挑战次数', 1, 2147483647, 2147483647)]),
      toggle(row, 'UseMedicine', '使用理智药', [number(row, 'MedicineCount', '理智药数量', 0, 999)]),
      toggle(row, 'UseExpiringMedicine', '优先使用临期理智药')
    ], hint: row.EnableTargetDrop ? '此任务已有材料目标，达到目标后会按 MAA 原规则结束。' : ''}];
  });
  const addOptions = [...maaTaskTypes].filter(([type]) => type !== 'StartUp' || !tasks.some(task => task.TaskType === type))
    .map(([value, label]) => choice(value, label));
  const taskList = tasks.map(task => ({label: task.Name || maaTaskTypes.get(task.TaskType) || task.TaskType,
    enabled: task.IsEnable !== false}));
  return {...config, profile: `MAA 方案 · ${profileName}`, targets, taskList, addOptions,
    empty: '这个 MAA 方案还没有理智作战任务。'};
}

function readAssistantPower(game,synced) {
  if (!game.path || !fs.existsSync(game.path) || path.extname(game.path).toLowerCase() !== '.exe') {
    throw new Error('请先在下方保存有效的助手程序路径');
  }
  const root = path.dirname(game.path);
  if (game.id === 'genshin') return bgiPower(root, game);
  if (game.id === 'arknights') return maaPower(root, game,synced);
  if (game.id === 'endfield') return maaEndPower(root, jsonConfig, toggle);
  throw new Error('未知的清体力配置');
}

function visibleFields(fields, values) {
  return fields.flatMap(field => {
    const value = Object.hasOwn(values, field.id) ? values[field.id] : field.value;
    const children = field.kind === 'toggle' ? (value ? field.children : field.offChildren) ?? [] : [];
    const cases = (field.choices ?? []).filter(c => field.kind === 'select' ? c.value === value :
      field.kind === 'multiple' && Array.isArray(value) && value.includes(c.value));
    return [field, ...visibleFields([...children, ...cases.flatMap(c => c.children ?? [])], values)];
  });
}

function validValue(field, value) {
  switch (field.kind) {
    case 'toggle': return typeof value === 'boolean';
    case 'number': return Number.isInteger(value) && value >= field.min && value <= field.max;
    case 'select': return field.choices.some(c => c.value === value);
    case 'multiple': return Array.isArray(value) && value.length === new Set(value).size &&
      value.every(v => field.choices.some(c => c.value === v));
    case 'text': case 'textarea': return typeof value === 'string' && value.length <= (field.kind === 'text' ? 120 : 2000) &&
      (!field.pattern || new RegExp(`^(?:${field.pattern})$`, 'u').test(value));
    default: return false;
  }
}

function writePowerConfig(config) {
  const {file, source, data} = config;
  const newline = source.includes('\r\n') ? '\r\n' : '\n';
  const indent = source.match(/\n([ \t]+)"/)?.[1];
  const updated = (source.startsWith('\uFEFF') ? '\uFEFF' : '') +
    JSON.stringify(data, null, indent).replace(/\n/g, newline) + (source.endsWith('\n') ? newline : '');
  return replaceConfig(file, source, updated);
}

function saveAssistantPower(config, selection) {
  if (selection?.revision !== config.revision) throw new Error('助手配置已更新，请重新读取后再保存');
  const target = config.targets.find(target => target.id === selection.target);
  if (!target) throw new Error('要保存的任务已改变，请重新读取');
  const changes = selection.changes;
  if (!changes || typeof changes !== 'object' || Array.isArray(changes)) throw new Error('副本设置格式无效');
  const fields = new Map(visibleFields(target.fields, changes).map(field => [field.id, field]));
  const entries = Object.entries(changes).filter(([id, value]) => {
    const descriptor = fields.get(id);
    if (!descriptor || !validValue(descriptor, value)) throw new Error(`请检查${descriptor?.label || '任务选项'}的设置`);
    return !isDeepStrictEqual(descriptor.value, value);
  });
  for (const [id, value] of entries) fields.get(id).apply(value);
  return entries.length > 0 && writePowerConfig(config);
}

function addMaaTask(config, request) {
  if (request?.revision !== config.revision) throw new Error('MAA 方案已更新，请重新读取后再添加');
  const type = config.addOptions.find(item => item.value === request.type);
  if (!type || typeof request.enabled !== 'boolean' || typeof request.name !== 'string' ||
      request.name.length > 80 || /[\r\n]/.test(request.name)) throw new Error('请检查要添加的任务类型和名称');
  const name = request.name.trim() || type.label;
  const id = String(config.tasks.length);
  config.tasks.push(createMaaTask(type.value, name, request.enabled));
  writePowerConfig(config);
  return {id, name, type: type.value};
}

function createMaaTask(type, name, enabled) {
  return {$type: `${type}Task`, Name: name || maaTaskTypes.get(type), IsEnable: enabled, TaskType: type};
}

function powerView(config) {
  const {revision, profile, targets, empty, addOptions, taskList} = config;
  return JSON.parse(JSON.stringify({revision, profile, targets, empty, addOptions, taskList}));
}

module.exports = {weeklySchedule,maaPlan,visibleFields,validValue,readAssistantPower, saveAssistantPower, addMaaTask, powerView, jsonConfig, writePowerConfig,
  readMaaConfig, createMaaTask, maaTaskTypes};
