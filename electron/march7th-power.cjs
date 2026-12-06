const fs = require('node:fs');
const path = require('node:path');
const {isDeepStrictEqual} = require('node:util');
const yaml = require('js-yaml');
const {march7thConfigPath} = require('./march7th-control.cjs');
const {configRevision, replaceConfig} = require('./assistant-config-file.cjs');
const {rewardResource, rewardNames} = require('./assistant-rewards.cjs');

function loadConfig(source) {
  try {
    const config = yaml.load(source);
    if (typeof config?.instance_type === 'string' && config.instance_names &&
        typeof config.instance_names === 'object' && !Array.isArray(config.instance_names)) {
      return config;
    }
  } catch {}
  throw new Error('无法识别三月七的副本配置格式');
}

function readPower(exe, status) {
  if (!exe || path.basename(exe).toLowerCase() !== 'march7th launcher.exe' || !fs.existsSync(exe)) {
    throw new Error('请先保存有效的三月七助手程序路径');
  }
  const file = march7thConfigPath(exe, status?.config_file);
  let source;
  try { source = fs.readFileSync(file, 'utf8'); }
  catch { throw new Error('无法读取三月七的配置文件，请检查安装路径及访问权限'); }
  const config = loadConfig(source);
  let catalog;
  try {
    const catalogFile = path.join(path.dirname(exe), 'assets', 'config', 'instance_names.json');
    catalog = JSON.parse(fs.readFileSync(catalogFile, 'utf8').replace(/^\uFEFF/, ''));
  } catch { throw new Error('无法读取三月七的副本列表，请检查助手安装是否完整'); }
  const drops = rewardResource(path.join(path.dirname(exe), 'assets', 'config', 'instance_drops.json')) ?? {};
  const types = Object.entries(catalog ?? {}).filter(([type, names]) =>
    type !== '历战余响' && Object.hasOwn(config.instance_names, type) &&
    names && typeof names === 'object' && !Array.isArray(names)
  ).map(([type, names]) => ({
    type,
    current: config.instance_names[type],
    options: Object.entries(names).filter(([, detail]) => typeof detail === 'string')
      .map(([name, detail]) => ({name, detail, rewards: rewardNames(drops[type]?.[name])}))
  })).filter(({options}) => options.length);
  if (!types.length) throw new Error('三月七的安装目录中没有可用的清体力副本');

  const revision = configRevision(file, source);
  return {file, source, config, view: {
    revision,
    types,
    type: config.instance_type,
    cultivation: typeof config.build_target_enable === 'boolean' ? config.build_target_enable : null,
    enabled: config.power_enable !== false,
    hasPlan: Array.isArray(config.power_plan) && config.power_plan.some(row => Array.isArray(row) && Number(row[2]) > 0),
    continueAfterPlan: config.power_plan_continue !== false,
    multiAccount: status?.accounts?.effective === true
  }};
}

function replaceScalar(line, value) {
  const field = line.match(/^(\s*[^:]+:[ \t]*)(?:"(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^#]*?)([ \t]*(?:[ \t]#.*)?)$/);
  if (!field) throw new Error('三月七的设置格式无法安全编辑');
  return `${field[1]}${JSON.stringify(value)}${field[2]}`;
}

function editPower(source, original, {type, name, cultivation}) {
  const expected = structuredClone(original);
  expected.instance_type = type;
  expected.instance_names[type] = name;
  if (cultivation !== null) expected.build_target_enable = cultivation;

  const parts = source.split(/(\r?\n)/);
  let inNames = false;
  let nameIndent;
  for (let index = 0; index < parts.length; index += 2) {
    const line = parts[index];
    const key = line.match(/^(\uFEFF?)( *)([^#\s][^:]*):(?:\s|$)/);
    if (!key) continue;
    const [, , indent, label] = key;
    const unquoted = label.trim().replace(/^(?:"(.*)"|'(.*)')$/, '$1$2');
    if (!indent) {
      inNames = unquoted === 'instance_names';
      nameIndent = undefined;
      if (unquoted === 'instance_type' && type !== original.instance_type) parts[index] = replaceScalar(line, type);
      if (unquoted === 'build_target_enable' && cultivation !== null && cultivation !== original.build_target_enable) {
        parts[index] = replaceScalar(line, cultivation);
      }
    } else if (inNames) {
      nameIndent ??= indent.length;
      if (indent.length === nameIndent && unquoted === type && name !== original.instance_names[type]) {
        parts[index] = replaceScalar(line, name);
      }
    }
  }
  const updated = parts.join('');
  if (!isDeepStrictEqual(loadConfig(updated), expected)) {
    throw new Error('三月七的配置格式无法安全编辑，请更新助手后重试');
  }
  return updated;
}

function savePower(power, selection) {
  const {file, source, config, view} = power;
  if (selection?.revision !== view.revision) throw new Error('三月七的配置已更新，请重新读取后再保存');
  const {type, name, cultivation} = selection;
  if (!view.types.find(entry => entry.type === type)?.options.some(option => option.name === name)) {
    throw new Error('请选择三月七支持的副本');
  }
  if (view.cultivation === null ? cultivation !== null : typeof cultivation !== 'boolean') {
    throw new Error('无法确认培养目标设置，请重新读取');
  }

  return replaceConfig(file, source, editPower(source, config, selection));
}

module.exports = {readPower, savePower};
