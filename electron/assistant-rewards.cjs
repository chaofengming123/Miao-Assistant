const fs = require('node:fs');
const path = require('node:path');

const files = new Map();
const leyLineRewards = {'启示之花': ['经验书', '冒险阅历', '好感经验'], '藏金之花': ['摩拉', '冒险阅历', '好感经验']};
function rewardResource(file) {
  try {
    const {mtimeMs, size} = fs.statSync(file);
    const cached = files.get(file);
    if (cached?.mtimeMs === mtimeMs && cached.size === size) return cached.data;
    const data = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
    files.set(file, {mtimeMs, size, data});
    return data;
  } catch {
    files.delete(file);
    return null;
  }
}

function rewardNames(value) {
  return Array.isArray(value) ? [...new Set(value.filter(name => typeof name === 'string' && name.trim()))] : [];
}

function maaRewardData(exe, client, synced) {
  const root = path.dirname(exe);
  const resource = path.join(root, 'resource');
  const regional = new Set(['YoStarEN', 'YoStarJP', 'YoStarKR', 'txwy']).has(client)
    ? path.join(resource, 'global', client, 'resource') : resource;
  const regionalStages = regional === resource ? null : rewardResource(path.join(regional, 'stages.json'));
  const installedStages = rewardResource(path.join(resource, 'stages.json'));
  const remoteStages = synced?.stages?.data;
  let catalog = regionalStages ?? installedStages ?? [];
  if (remoteStages) {
    const stages = [...(Array.isArray(installedStages) ? installedStages : []), ...remoteStages,
      ...(Array.isArray(regionalStages) ? regionalStages : [])];
    catalog = [...new Map(stages.map(row => [row.stageId || row.code, row])).values()];
  }
  const items = rewardResource(path.join(resource, 'item_index.json')) ?? {};
  const localized = regional === resource ? null : rewardResource(path.join(regional, 'item_index.json'));
  const cache = rewardResource(path.join(root, 'cache', 'gui', 'StageActivityV2.json'));
  const remoteActivity = synced?.activity?.data;
  const region = client === 'Bilibili' ? 'Official' : client;
  const activity = remoteActivity?.[region] ?? cache?.[region] ?? remoteActivity?.Official ?? cache?.Official;
  const itemName = id => localized?.[id]?.name || synced?.items?.data[id]?.name || items[id]?.name;
  return {catalog: Array.isArray(catalog) ? catalog : [], activities: activity?.sideStoryStage ?? {}, itemName};
}

function stageIndex(catalog) {
  const index = new Map();
  for (const row of catalog) {
    for (const id of new Set([row.code, row.stageId].filter(value => typeof value === 'string').map(id => id.toUpperCase()))) {
      if (!index.has(id)) index.set(id, []);
      index.get(id).push(row);
    }
  }
  return index;
}

function stageReward(index, itemName, code, event) {
  const query = code.trim().toUpperCase();
  if (!query) return {code, groups: [], note: '当前/上次关卡由 MAA 在游戏中确定。'};
  const exact = index.get(query);
  const matches = exact ?? index.get(query.replace(/-(?:NORMAL|HARD)$/, '')) ?? [];
  const drops = matches.flatMap(row => row.dropInfos ?? []);
  // MAA exposes the currency resource and annihilation as built-in choices outside its drop index.
  const nativeReward = /^CE-[56]$/.test(query) ? '龙门币' :
    /(?:^|@)ANNIHILATION$/.test(query) ? '合成玉' : undefined;
  const from = (...types) => rewardNames(drops.filter(row => types.includes(row.dropType)).map(row => itemName(row.itemId)));
  const regular = rewardNames([nativeReward, itemName(event?.Drop), ...from('NORMAL_DROP')]);
  const bonus = from('EXTRA_DROP').filter(name => !regular.includes(name));
  const others = from('FURNITURE', 'ONCE_DROP', 'SPECIAL_DROP').filter(name => !regular.includes(name) && !bonus.includes(name));
  const groups = [{label: '主要掉落', names: regular}, {label: '额外掉落', names: bonus}, {label: '其他奖励', names: others}]
    .filter(group => group.names.length);
  const ap = [...new Set(matches.map(row => row.apCost).filter(Number.isInteger))];
  const tip = typeof event?.Drop === 'string' && !/^\d+$/u.test(event.Drop) && !itemName(event.Drop) ? event.Drop : '';
  const note = tip || (!groups.length ? 'MAA 本地资源未列出这个关卡的奖励。' :
    !exact && matches.length ? '显示 MAA 记录的基础关卡奖励。' : '');
  return {code, groups, cost: ap.length ? `${ap.join(' / ')} 理智` : '', note};
}

const eventStageList = group => group.Stages ?? group.stages ?? [];

function maaStageRewards(exe, client, stages, synced) {
  if (!Array.isArray(stages) || stages.length > 20 || stages.some(code => typeof code !== 'string' || code.length > 60)) {
    throw new Error('关卡列表格式无效');
  }
  const {catalog, activities, itemName} = maaRewardData(exe, client, synced);
  const index = stageIndex(catalog);
  const eventStages = Object.values(activities).flatMap(eventStageList);
  return stages.map(code => stageReward(index, itemName, code, eventStages.find(row => row.Value?.toUpperCase() === code.trim().toUpperCase())));
}

function maaTime(value, timezone) {
  if (typeof value !== 'string') return NaN;
  const utc = value.match(/^\d{4}\/\d{2}\/\d{2} \d{2}:\d{2}:\d{2}$/)
    ? Date.parse(value.replaceAll('/', '-').replace(' ', 'T') + 'Z') : Date.parse(value);
  return /^\d{4}\//.test(value) ? utc - (Number(timezone) || 0) * 3600000 : utc;
}

function maaRewardCatalog(exe, client, now = Date.now(), synced) {
  const {catalog, activities, itemName} = maaRewardData(exe, client, synced);
  const index = stageIndex(catalog);
  const active = new Set();
  const rows = [];
  for (const [id, activity] of Object.entries(activities)) {
    const window = activity.Activity ?? activity.activity ?? {};
    const prefixes = new Map();
    for (const event of eventStageList(activity)) {
      const stageWindow = {...window, ...event.Activity};
      const begin = maaTime(stageWindow.UtcStartTime, stageWindow.TimeZone);
      const end = maaTime(stageWindow.UtcExpireTime, stageWindow.TimeZone);
      if (typeof event.Value !== 'string' || !event.Value || !(begin <= now && now < end)) continue;
      const group = stageWindow.StageName || stageWindow.Tip || id;
      rows.push({...stageReward(index, itemName, event.Value, event), category: 'events', group, end, name: event.Display || event.Value});
      active.add(event.Value);
      const prefix = event.Value.match(/^([A-Z0-9]+)-\d+$/iu)?.[1];
      if (prefix) prefixes.set(prefix, {group, end});
    }
    for (const row of catalog) {
      const meta = prefixes.get(row.code?.split('-')[0]);
      if (!meta || active.has(row.code)) continue;
      active.add(row.code);
      rows.push({...stageReward(index, itemName, row.code), category: 'events', ...meta, name: row.code});
    }
  }

  const weekly = new Map([['Annihilation', '当期剿灭'], ['Chernobog@Annihilation', '切尔诺伯格'],
    ['LungmenOutskirts@Annihilation', '龙门外环'], ['LungmenDowntown@Annihilation', '龙门市区']]);
  for (const [code, name] of weekly) rows.push({...stageReward(index, itemName, code), category: 'weekly', group: '周常剿灭', name});
  const unique = new Set([...active, ...weekly.keys()]);
  for (const row of catalog) {
    if (typeof row.code !== 'string' || unique.has(row.code)) continue;
    unique.add(row.code);
    const resource = /^(?:wk_|pro_|camp_)/u.test(row.stageId ?? '') || /^(?:CE|LS|CA|AP|SK|PR)-/u.test(row.code);
    const group = resource ? '常驻资源关卡' : /^main_/u.test(row.stageId ?? '') ? '主线关卡' : '其他本地关卡';
    rows.push({...stageReward(index, itemName, row.code), category: resource ? 'weekly' : 'other', group, name: row.code});
  }
  return {rows, filters: [{value: 'events', label: '当前活动'}, {value: 'weekly', label: '周常及常驻'},
    {value: 'other', label: '其他本地关卡'}], defaultFilter: 'recent'};
}

module.exports = {maaTime, rewardResource, rewardNames, leyLineRewards, maaStageRewards, maaRewardCatalog};
