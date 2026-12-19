const path = require('node:path');
const {rewardResource, maaTime} = require('./assistant-rewards.cjs');

// Permanent choices and server weekdays from MAA v6.23.5 StageManager.
const permanent = [
  ['1-7','固源岩'], ['R8-11'], ['12-17-HARD'],
  ['CE-6','龙门币','2460'], ['AP-5','采购凭证','1460'], ['CA-5','技巧概要','2350'],
  ['LS-6','作战记录'], ['SK-5','碳素','1356'], ['Annihilation','剿灭'],
  ...[['A','医疗 / 重装','1450'],['B','术师 / 狙击','1256'],['C','先锋 / 辅助','3460'],['D','近卫 / 特种','2360']]
    .flatMap(([key,name,days]) => [1,2].map(i => ['PR-'+key+'-'+i,name+(i===1?'芯片':'芯片组'),days]))
];
function stageChoices(game, profile, synced, now=Date.now()) {
  const root=path.dirname(game.path);
  const client=profile.Gui?.RuntimeSettings?.ClientType || 'Official';
  const region=client==='Bilibili'?'Official':client;
  const local=rewardResource(path.join(root,'cache/gui/StageActivityV2.json'));
  const data=local?.[region] ?? synced?.activity?.data?.[region] ?? {};
  const items=rewardResource(path.join(root,'resource/item_index.json'));
  const zone=({YoStarJP:9,YoStarKR:9,YoStarEN:-7})[region] ?? 8;
  const day=new Date(now+(zone-4)*3600000).getUTCDay();
  const active=a=>a && maaTime(a.UtcStartTime,a.TimeZone)<=now && now<maaTime(a.UtcExpireTime,a.TimeZone);
  const list=[{value:'',label:'当前 / 上次关卡',open:true}];
  const version=(game.versionDetected||game.checked?.version||'').match(/\d+\.\d+\.\d+/)?.[0];
  for(const group of Object.values(data.sideStoryStage||{})){
    const stages=group?.Stages??group?.stages;
    if(!Array.isArray(stages))continue;
    for(const stage of stages){
      if(!stage || !active(stage.Activity??group.Activity??group.activity))continue;
      const min=String(stage.MinimumRequired??group.MinimumRequired).match(/\d+\.\d+\.\d+/)?.[0];
      if(version&&min&&version.localeCompare(min,'en',{numeric:true})<0)continue;
      const value=stage.Value;
      if(typeof value!=='string'||!/^[A-Za-z0-9@_-]{1,60}$/.test(value)||list.some(s=>s.value===value))continue;
      const drop=items?.[stage.Drop]?.name||synced?.items?.data?.[stage.Drop]?.name||(!/^\d+$/.test(stage.Drop)?stage.Drop:'');
      list.push({value,label:[stage.Display||value,drop].filter(Boolean).join(' · '),open:true});
    }
  }
  for(const [value,name,days] of permanent){
    if(list.some(s=>s.value===value))continue;
    const open=!days||!!active(data.resourceCollection)||days.includes(String(day));
    list.push({value,label:value==='Annihilation'?name:[value,name].filter(Boolean).join(' · '),open});
  }
  return list;
}
module.exports={stageChoices};
