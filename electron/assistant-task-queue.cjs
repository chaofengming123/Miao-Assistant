const fs = require('node:fs');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const {isDeepStrictEqual} = require('node:util');
const {readMaaConfig, jsonConfig, writePowerConfig, createMaaTask, maaTaskTypes} = require('./assistant-power.cjs');
const {readInterface, setMaaEndEnabled} = require('./maaend-power.cjs');
const {maaFields,endFields,applySettings}=require('./task-settings.cjs');
const isPretask = type => typeof type === 'string' && type.startsWith('__MXU_PRETASK__');

function taskRows(tasks, {keyFor, labelFor, enabledFor, detailFor}) {
  const rows = tasks.map((native, index) => ({key: keyFor(native, index), label: labelFor(native),
    enabled: enabledFor(native), detail: detailFor?.(native), native}));
  if (new Set(rows.map(row => row.key)).size !== rows.length) throw new Error('助手任务标识重复，无法安全编辑此队列');
  return rows;
}

function maaQueue(root, game, synced) {
  const config = readMaaConfig(root, game);
  const {nativeProfile, profileName, tasks} = config;
  const rows = taskRows(tasks, {
    keyFor: (_task, index) => String(index),
    labelFor: task => task.Name || maaTaskTypes.get(task.TaskType) || task.TaskType,
    detailFor: task => task.TaskType === 'Fight' ? (task.StagePlan?.[0] === 'Annihilation' ? '剿灭' : task.StagePlan?.[0] || '当前/上次关卡') : '',
    enabledFor: task => task.IsEnable !== false
  });
  const stages=require('./maa-stages.cjs').stageChoices(game,nativeProfile,synced);
  return {...config, stages, defaultScope: profileName, scopes: [{
    id: profileName, label: profileName, rows,
    choices: [...maaTaskTypes].map(([type, label]) => ({type, label, single: type === 'StartUp'})),
    fields:task=>maaFields(task,stages,root),
    create: createMaaTask,
    typeOf: task => task.TaskType,
    toggle: (task, enabled) => ({...task, IsEnable: enabled}),
    write: updated => {
      const selectedIndex = nativeProfile.TaskSelectedIndex;
      if (Number.isInteger(selectedIndex) && selectedIndex >= 0) {
        const selected = updated.findIndex(row => row.key === String(selectedIndex));
        nativeProfile.TaskSelectedIndex = selected >= 0 ? selected : Math.min(selectedIndex, updated.length - 1);
      }
      nativeProfile.TaskQueue = updated.map(row => row.native);
    }
  }]};
}

function endfieldQueue(root) {
  const config = jsonConfig(path.join(root, 'config', 'mxu-MaaEnd.json'), 'MaaEnd 实例配置');
  const spec = readInterface(root, true);
  const definitions = new Map(spec.tasks.filter(task => typeof task.name === 'string').map(task => [task.name, task]));
  const defaultScope = config.data.lastActiveInstanceId;
  const scopes = (config.data.instances ?? []).flatMap(instance => {
    if (!instance.id || !Array.isArray(instance.tasks)) return [];
    const controller = instance.controllerName;
    const taskName = task => spec.text(task?.label, task?.name);
    const rows = taskRows(instance.tasks, {
      keyFor: (task, index) => task.id || `index-${index}`,
      labelFor: task => task.customName || taskName(definitions.get(task.taskName)) || String(task.taskName ?? '任务').replace(/^__MXU_PRETASK__/, ''),
      enabledFor: task => task.enabled ?? task.enabledByController?.[controller] ?? false
    });
    const compatible = (values, selected) => !selected || !Array.isArray(values) || !values.length || values.includes(selected);
    const choices = [...definitions.values()].filter(task => compatible(task.controller, controller) && compatible(task.resource, instance.resourceName))
      .map(task => ({type: task.name, label: taskName(task), single: isPretask(task.name), pre: isPretask(task.name)}));
    return [{id: instance.id, label: instance.name || instance.id, active: instance.id === defaultScope, rows, choices,
      fields:task=>endFields(task,spec,definitions.get(task.taskName),controller),
      typeOf: task => task.taskName,
      create: (taskName, customName, enabled) => ({id: randomUUID(), taskName, enabled, expanded: false, optionValues: {},
        ...(customName ? {customName} : {}), ...(controller ? {enabledByController: {[controller]: enabled}} : {})}),
      toggle: (task, enabled) => setMaaEndEnabled({...task}, controller, enabled),
      write: updated => { instance.tasks = updated.map(row => row.native); }
    }];
  });
  return {...config, defaultScope, scopes};
}

function readTaskQueue(game,synced) {
  if (!game.path || !fs.existsSync(game.path) || path.extname(game.path).toLowerCase() !== '.exe') {
    throw new Error('请先保存有效的助手程序路径');
  }
  if (game.id === 'arknights') return maaQueue(path.dirname(game.path), game,synced);
  if (game.id === 'endfield') return endfieldQueue(path.dirname(game.path));
  throw new Error('此助手不支持编辑原生任务队列');
}

function taskQueueView({revision, defaultScope, scopes, stages}) {
  return {revision, defaultScope, stages, scopes: scopes.map(({id, label, active, rows, choices, typeOf, fields}) => ({
    id, label, active, choices, rows: rows.map(({key, label, enabled, detail, native}) => ({key, label, enabled, detail,
      fields:JSON.parse(JSON.stringify(fields(native))), type: typeOf(native), pre: isPretask(typeOf(native))}))
  }))};
}

function saveTaskQueue(config, draft) {
  if (draft?.revision !== config.revision) throw new Error('助手队列已更新，请重新读取后再保存');
  const scope = config.scopes.find(scope => scope.id === draft.scope);
  if (!scope || !Array.isArray(draft.rows) || draft.rows.length > 300) throw new Error('队列格式无效');
  const original = new Map(scope.rows.map(row => [row.key, row]));
  const seen = new Set();
  let addedFight;
  const updated = draft.rows.map((row, index) => {
    if (!row || typeof row.enabled !== 'boolean') throw new Error('队列中有无法识别的任务');
    if (Object.hasOwn(row, 'key')) {
      if (!original.has(row.key) || seen.has(row.key)) throw new Error('队列中的任务已改变，请重新读取');
      seen.add(row.key);
      const previous = original.get(row.key);
      const edited=applySettings(previous.native,scope.fields,row.changes);
      return {key: row.key, native: previous.enabled === row.enabled ? edited : scope.toggle(edited,row.enabled)};
    }
    const choice = scope.choices.find(item => item.type === row.type);
    if (!choice || typeof row.name !== 'string' || row.name.length > 80 || /[\r\n]/.test(row.name)) {
      throw new Error('请检查新增任务的类型和名称');
    }
    if (choice.type === 'Fight') addedFight = String(index);
    const native=scope.create(choice.type, row.name.trim(), row.enabled);
    if(config.stages && choice.type==='Fight' && row.stage!==undefined){
      if(!config.stages.some(item=>item.value===row.stage))throw new Error('关卡列表已更新，请重新选择');
      native.StagePlan=[row.stage];
    }
    return {native};
  });
  for (const {type} of scope.choices.filter(choice => choice.single)) {
    const count = updated.filter(row => scope.typeOf(row.native) === type).length;
    if (count > 1) throw new Error('此类前置任务只能添加一次');
  }
  updated.sort((a, b) => Number(isPretask(scope.typeOf(b.native))) - Number(isPretask(scope.typeOf(a.native))));
  if (!isDeepStrictEqual(scope.rows.map(row => row.native), updated.map(row => row.native))) {
    scope.write(updated);
    writePowerConfig(config);
  }
  const keyMap = Object.fromEntries(updated.flatMap((row, index) => row.key === undefined ? [] : [[row.key, String(index)]]));
  return {addedFight, keyMap};
}

module.exports = {readTaskQueue, taskQueueView, saveTaskQueue};
