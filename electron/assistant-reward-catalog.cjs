const fs = require('node:fs');
const path = require('node:path');
const {rewardResource, rewardNames, leyLineRewards, maaRewardCatalog} = require('./assistant-rewards.cjs');
const {readMaaConfig} = require('./assistant-power.cjs');
const {readInterface, protocolRewardOptions, optionRewards, essenceRewardGroups} = require('./maaend-power.cjs');

const row = (category, name, rewards) => ({category, name, groups: rewards?.length ? [{names: rewards}] : []});

function bgiCatalog(root) {
  const map = rewardResource(path.join(root, 'GameTask/AutoTrackPath/Assets/tp.json'));
  if (!Array.isArray(map?.data)) throw new Error('无法读取 BetterGI 的本地秘境目录');
  const types = new Map([['BlessDomain', '祝圣秘境'], ['MasteryDomain', '精通秘境'], ['ForgeryDomain', '炼武秘境'], ['TrounceDomain', '每周征讨秘境']]);
  const points = new Map();
  for (const point of map.data.flatMap(map => map.points ?? [])) {
    if (!types.has(point.type) || !point.name) continue;
    const key = `${point.type}/${point.name}`;
    const names = rewardNames([...(points.get(key)?.groups[0]?.names ?? []), ...rewardNames(point.rewards)]);
    points.set(key, {...row(types.get(point.type), point.name, names), group: point.country});
  }
  return [...points.values(), ...Object.entries(leyLineRewards).map(([name, rewards]) => row('地脉花', name, rewards))];
}

function starrailCatalog(root) {
  const folder = path.join(root, 'assets', 'config');
  const names = rewardResource(path.join(folder, 'instance_names.json'));
  const drops = rewardResource(path.join(folder, 'instance_drops.json')) ?? {};
  if (!names) throw new Error('无法读取三月七的本地副本目录');
  return Object.entries(names).flatMap(([category, entries]) => Object.entries(entries ?? {})
    .filter(([name]) => name !== '无')
    .map(([name, detail]) => ({...row(category, name, rewardNames(drops[category]?.[name])), group: typeof detail === 'string' ? detail : ''})));
}

function endfieldCatalog(root) {
  const spec = readInterface(root, true);
  const walk = (id, parent, group) => (spec.options[id]?.cases ?? []).flatMap(item => {
    const label = spec.text(item.label, item.name);
    const topic = group || label;
    const name = parent ? `${parent} / ${label}` : label;
    const children = (item.option ?? []).filter(key => protocolRewardOptions.has(key));
    if (children.length) return children.flatMap(key => walk(key, parent || id !== 'ProtocolSpaceTab' ? name : '', topic));
    return [{...row('协议空间', name, optionRewards(id, label).rewards), group: topic}];
  });
  const protocol = walk('ProtocolSpaceTab', '', '');
  const essence = Array.isArray(spec.pools) ? spec.pools.map(item => ({category: '基质刷取', name: item.name, groups: essenceRewardGroups(item)})) : [];
  const challenges = [['UmbralMonumentTarget', '影拓丰碑'], ['WarEchoDifficulty', '战争回响']].flatMap(([id, title]) =>
    (spec.options[id]?.cases ?? []).filter(item => !['Latest', 'Both'].includes(item.name))
      .map(item => row(title, spec.text(item.label, item.name))));
  return [...protocol, ...essence, ...challenges];
}

function readRewardCatalog(game, synced) {
  if (!game.path || !fs.existsSync(game.path)) throw new Error('请先保存助手程序路径');
  const root = path.dirname(game.path);
  if (game.id === 'arknights') {
    const {nativeProfile} = readMaaConfig(root, game);
    return maaRewardCatalog(game.path, nativeProfile.Gui?.RuntimeSettings?.ClientType || 'Official', undefined, synced);
  }
  const read = {genshin: bgiCatalog, starrail: starrailCatalog, endfield: endfieldCatalog}[game.id];
  if (!read) throw new Error('此助手没有副本奖励目录');
  const rows = read(root);
  return {rows, filters: [...new Set(rows.map(item => item.category))].map(name => ({value: name, label: name}))};
}

module.exports = {readRewardCatalog};
