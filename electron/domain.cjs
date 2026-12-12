const {imageUrl}=require('./media.cjs');
const crypto = require('node:crypto');
const GAMES = [
  {id:'genshin',name:'原神',short:'GENSHIN IMPACT',assistant:'BetterGI',version:'0.66.0',color:'#baa0fa',glyph:'✦'},
  {id:'arknights',name:'明日方舟',short:'ARKNIGHTS',assistant:'MAA',version:'6.21.4',color:'#77c7f6',glyph:'△'},
  {id:'starrail',name:'崩坏：星穹铁道',short:'HONKAI: STAR RAIL',assistant:'March7th',version:'v2026.11.7',color:'#f5b5d3',glyph:'✧'},
  {id:'endfield',name:'明日方舟：终末地',short:'ARKNIGHTS: ENDFIELD',assistant:'MaaEnd',version:'v3.0.0',color:'#d7e987',glyph:'⌁'}
];
const uid = () => crypto.randomUUID();
const dayFormats = new Map();
function gameDay(config, now=Date.now()) {
  let formatter=dayFormats.get(config.timezone);
  if(!formatter){
    formatter=new Intl.DateTimeFormat('en-CA',{timeZone:config.timezone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
    if(dayFormats.size>=32)dayFormats.clear();
    dayFormats.set(config.timezone,formatter);
  }
  const parts = Object.fromEntries(formatter.formatToParts(new Date(now)).map(p=>[p.type,p.value]));
  const [h,m] = config.reset.split(':').map(Number);
  const date = new Date(Date.UTC(+parts.year,+parts.month-1,+parts.day));
  if (+parts.hour*60 + +parts.minute < h*60+m) date.setUTCDate(date.getUTCDate()-1);
  return date.toISOString().slice(0,10);
}
const dailyKey = (c, now) => `${c.id}|${c.server}|${gameDay(c,now)}`;
function defaults() {
  return {schema:1,setup:false,games:GAMES.map(g=>({...g,path:'',server:'国服',timezone:'Asia/Shanghai',reset:g.id==='arknights'?'04:00':'04:00',profile:'',versionDetected:'',verifiedFingerprint:'',timeout:120,openAcknowledged:false,checked:null})),order:GAMES.map(g=>g.id),settings:{skipCompleted:true,pauseOnFailure:false,notifications:true,reminderHours:[72,24,6]},daily:{},confirmations:[],runs:[],queue:{pending:[],active:null,paused:false,pauseAfter:false,reason:'',batch:null},events:[],reminders:[]};
}
function validateEvent(input, games) {
  if (!input || !games.some(g=>g.id===input.game)) throw new Error('请选择有效游戏');
  if (typeof input.name!=='string'||!input.name.trim()||input.name.length>120) throw new Error('活动名称不能为空，且不超过 120 字');
  if (typeof input.server!=='string'||!input.server.trim()) throw new Error('请填写适用服务器');
  const time = (v,required=false) => {
    if (!v && !required) return null;
    if (typeof v!=='string') throw new Error('请填写截止日期');
    if (/^\d{4}-\d{2}-\d{2}$/.test(v)) { if (!Number.isFinite(Date.parse(v)) || new Date(v).toISOString().slice(0,10)!==v) throw new Error('日期无效'); return v; }
    if (!/(Z|[+-]\d{2}:\d{2})$/.test(v)||!Number.isFinite(Date.parse(v))) throw new Error('精确时间必须包含时区，例如 2026-11-15T04:00:00+08:00');
    return new Date(v).toISOString();
  };
  const start=time(input.start),end=time(input.end,true),redeem=time(input.redeem);
  if(start && Date.parse(start)>Date.parse(end)) throw new Error('活动开始时间不能晚于结束时间');
  if(redeem && Date.parse(redeem)<Date.parse(end)) throw new Error('兑换截止时间不能早于活动结束时间');
  if(input.source && !/^https?:\/\//i.test(input.source)) throw new Error('来源链接须使用 http 或 https');
  if(input.rewards!==undefined&&(typeof input.rewards!=='string'||input.rewards.length>500))throw new Error('活动奖励不超过 500 字');
  return {id:input.id||uid(),game:input.game,name:input.name.trim(),server:input.server.trim(),image:imageUrl(input.image||''),kind:input.kind==='banner'?'banner':'event',rewards:(input.rewards||'').trim(),type:input.type||'限时活动',start,end,redeem,source:input.source||'',status:['todo','done','ignored'].includes(input.status)?input.status:'todo',redeemed:!!input.redeemed,remind:input.remind!==false,updated:new Date().toISOString()};
}
function upcomingReminders(state, now=Date.now()) {
  const due=[];
  for(const e of state.events) {
    if(!e.remind||e.status==='ignored') continue;
    const g=state.games.find(g=>g.id===e.game);
    if(!g||g.server!==e.server) continue;
    for(const kind of ['end','redeem']) {
      const value=e[kind];
      if(!value||value.length===10||(kind==='end'&&e.status==='done')||(kind==='redeem'&&e.redeemed)) continue;
      const remaining=Date.parse(value)-now;
      if(remaining<=0) {
        const key=`${e.id}|${kind}|${value}|expired`;
        if(!state.reminders.some(r=>r.key===key)) due.push({key,eventId:e.id,name:e.name,kind,hours:0,expired:true,at:new Date(now).toISOString()});
        continue;
      }
      const crossed=state.settings.reminderHours.filter(h=>remaining<=h*3600000);
      if(!crossed.length)continue;
      // A launch after several missed thresholds produces a single summary.
      const hours=Math.min(...crossed),key=`${e.id}|${kind}|${value}|${hours}`;
      if(!state.reminders.some(r=>r.key===key)) {
        due.push({key,eventId:e.id,name:e.name,kind,hours,at:new Date(now).toISOString()});
        for(const h of crossed.filter(h=>h!==hours)) state.reminders.push({key:`${e.id}|${kind}|${value}|${h}`,at:new Date(now).toISOString(),suppressed:true});
      }
    }
  }
  return due;
}
module.exports={GAMES,uid,gameDay,dailyKey,defaults,validateEvent,upcomingReminders};
