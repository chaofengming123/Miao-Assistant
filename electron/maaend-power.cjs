const fs = require('node:fs');
const path = require('node:path');
const JSON5 = require('json5');
const {rewardResource, rewardNames} = require('./assistant-rewards.cjs');

const supportedTasks = new Set(['ProtocolSpace', 'AutoEssence']);
const powerOption = /^(?:ProtocolSpace(?:Schedule|Mode|ObtainMode\w*|SuccessCount|FailedCount|Tab|Level|UseSpMedication|SpMedicationExpireWithinDays)|OperatorProgression|OperatorEXPRewardsSetOption|PromotionsRewardsSetOption|SkillUpRewardsSetOption|WeaponProgression|WeaponTuneRewardsSetOption|CrisisDrills|AutoEssence(?:Schedule|Menu|ChooseLocation|SelectLocation|LocationSlot1|LocationSecondary_\w+|RepeatCount|ObtainMode\w*|WeaponType\w+|Weapons\w+|SpMedicationExpireWithinDays)|AutoUseSpMedication)$/;
const protocolRewardOptions = new Set(['CrisisDrills', 'OperatorProgression', 'WeaponProgression',
  'OperatorEXPRewardsSetOption', 'PromotionsRewardsSetOption', 'SkillUpRewardsSetOption', 'WeaponTuneRewardsSetOption']);
const essenceLocationOptions = new Set(['AutoEssenceSelectLocation', 'AutoEssenceChooseLocation']);

function setMaaEndEnabled(task, controller, enabled) {
  task.enabled = enabled;
  if (controller) task.enabledByController = {...task.enabledByController, [controller]: enabled};
  return task;
}

function readInterface(root, allTasks = false) {
  function resource(relative) {
    if (typeof relative !== 'string') throw new Error('MaaEnd 资源路径无效');
    const absolute = path.resolve(root, relative);
    if (path.relative(root, absolute).split(path.sep)[0] === '..' || path.isAbsolute(path.relative(root, absolute))) {
      throw new Error('MaaEnd 资源路径无效');
    }
    return JSON5.parse(fs.readFileSync(absolute, 'utf8'));
  }
  try {
    const base = resource('interface.json');
    const imports = (base.import ?? []).filter(file => allTasks || /^tasks\/(?:ProtocolSpace[^/]*\.json$|AutoEssence\/)/i.test(file.replace(/\\/g, '/')));
    const pieces = [base, ...imports.map(resource)];
    const options = Object.assign({}, ...pieces.map(piece => piece.option));
    const tasks = pieces.flatMap(piece => [
      ...[].concat(piece.pretask ?? []).filter(task => task.name || task.exec)
        .map(task => ({...task, label: task.label || task.name || task.exec, name: `__MXU_PRETASK__${task.name || task.exec}`})),
      ...(piece.task ?? [])
    ]);
    const locale = base.languages?.zh_cn ? resource(base.languages.zh_cn) : {};
    const pools = rewardResource(path.join(root, 'data/EssenceFilter/locations.json')) ?? [];
    return {options, tasks, pools, text: (label, fallback) => typeof label === 'string'
      ? (label.startsWith('$') ? locale[label.slice(1)] ?? fallback : label) : fallback};
  } catch { throw new Error('无法读取 MaaEnd 的任务定义，请检查助手安装'); }
}

function essenceRewardGroups(row) {
  return [
    {label: '可掉落的附加属性', names: rewardNames(row?.slot2?.map(entry => entry.cn))},
    {label: '可掉落的技能词条', names: rewardNames(row?.slot3?.map(entry => entry.cn))}
  ].filter(group => group.names.length);
}

function optionRewards(id, label, pools) {
  if (essenceLocationOptions.has(id)) {
    const row = Array.isArray(pools) ? pools.find(item => item.name === label || item.name?.endsWith(`·${label}`)) : undefined;
    return {rewardGroups: essenceRewardGroups(row)};
  }
  if (!protocolRewardOptions.has(id)) return {};
  const names = label.match(/（([^）]+)）/)?.[1] ?? label.match(/^[A-B][.．]\s*(.+)$/u)?.[1];
  return {rewards: rewardNames(names?.split(/[、，]/u))};
}

function optionFields(values, spec, roots, visited = []) {
  return roots.flatMap(id => {
    if (!powerOption.test(id) || visited.includes(id) || !Object.hasOwn(spec.options, id)) return [];
    const option = spec.options[id], old = values[id], type = option.type || 'select';
    const label = spec.text(option.label, id);
    const update = props => { values[id] = {...old, type, ...props}; };
    const options = () => (option.cases ?? []).map(entry => {
      const label = spec.text(entry.label, entry.name);
      return {value: entry.name, label, ...optionRewards(id, label, spec.pools),
        children: optionFields(values, spec, entry.option ?? [], [...visited, id])};
    });
    const choices = options();
    const rewardLabel = essenceLocationOptions.has(id) ? '基质掉落词条' :
      choices.some(item => item.rewards?.length) ? '协议空间奖励' : undefined;
    if (type === 'select' && option.cases?.length) {
      return [{id, label, kind: 'select', value: old?.caseName ?? option.default_case ?? option.cases[0].name,
        choices, rewardLabel, apply: caseName => update({caseName})}];
    }
    if (type === 'checkbox' && option.cases?.length) {
      const selected = old?.caseNames ?? option.default_case;
      return [{id, label, kind: 'multiple', value: (Array.isArray(selected) ? selected : []).filter(v => option.cases.some(c => c.name === v)),
        choices, rewardLabel, apply: caseNames => update({caseNames})}];
    }
    if (type === 'input' && id === 'AutoEssenceRepeatCount' && option.inputs?.length === 1) {
      const input = option.inputs[0];
      return [{id, label: spec.text(input.label, label), kind: 'number', min: 0, max: 9999,
        value: Number(old?.values?.[input.name] ?? input.default ?? 5),
        apply: value => update({values: {...old?.values, [input.name]: String(value)}})}];
    }
    return [];
  });
}

function maaEndPower(root, jsonConfig, toggle) {
  const config = jsonConfig(path.join(root, 'config', 'mxu-MaaEnd.json'), 'MaaEnd 实例配置');
  const spec = readInterface(root);
  const instances = config.data.instances ?? [];
  const active = config.data.lastActiveInstanceId;
  const targets = instances.flatMap(instance => (instance.tasks ?? []).flatMap(task => {
    if (!supportedTasks.has(task.taskName)) return [];
    const taskSpec = spec.tasks.find(item => item.name === task.taskName);
    if (!taskSpec || !Array.isArray(taskSpec.option)) return [];
    const name = spec.text(taskSpec.label, task.taskName === 'ProtocolSpace' ? '协议空间' : '基质刷取');
    const values = task.optionValues ?? {};
    const fields = optionFields(values, spec, taskSpec.option);
    if (!fields.length) return [];
    return [{id: `${instance.id}/${task.id}`, active: instance.id === active,
      label: `${instance.name} / ${task.customName || name}${instance.id === active ? '（当前实例）' : ''}`,
      fields: [{...toggle(task, 'enabled', '启用此任务'), apply: enabled => setMaaEndEnabled(task, instance.controllerName, enabled)},
        ...fields.map(field => attachOptions(field, task, values))],
      hint: instance.id === active ? '' : '此任务属于另一个实例，切换到该实例运行时会读取这里保存的设置。'}];
  })).sort((a, b) => Number(b.active) - Number(a.active));
  return {...config, targets, empty: 'MaaEnd 实例中还没有可编辑的协议空间或基质刷取任务。',
    profile: `当前运行实例 · ${instances.find(instance => instance.id === active)?.name || '尚未选定'}`};
}

// A task without explicit overrides should keep using its native defaults until a field is edited.
function attachOptions(field, task, values) {
  return {...field, choices: field.choices?.map(item => ({...item,
    children: item.children.map(child => attachOptions(child, task, values))})),
    apply: value => { task.optionValues ??= values; field.apply(value); }};
}

module.exports = {maaEndPower, readInterface, setMaaEndEnabled, protocolRewardOptions, optionRewards, essenceRewardGroups};
