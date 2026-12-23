const limit=10*60*1000;
function unchanged(a,b){
 if(!a||a.length!==b.length)return false;
 let changed=0;
 for(let i=0;i<a.length;i+=4){
   if(Math.abs(a[i]-b[i])+Math.abs(a[i+1]-b[i+1])+Math.abs(a[i+2]-b[i+2])>54)changed++;
 }
 return changed<=a.length/4*0.05;
}
function observe(ctx,pixels,time){
 if(!pixels){ctx.frame=null;return false;}
 if(!unchanged(ctx.frame,pixels)||time-ctx.sampleAt>120000){
   ctx.frame=pixels;ctx.since=time;
 }
 ctx.sampleAt=time;
 return time-ctx.since>=limit;
}
function failure(game,text,started){
 if(!text)return "";
 for(const line of text.split(/\r?\n/)){
   if(game==='endfield'){
     // MXU can replay older agent logs on startup. Only trust this run's dated records.
     const date=line.match(/"time":"([^"]+)"/)?.[1]||line.match(/^\[(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d)/)?.[1];
     if(!date||!(Date.parse(date)>=Date.parse(started)-1000))continue;
     if(/fullscreen game setting resolution check failed|aspect_ratio_ok[" ]?[:=]false.*stop_task|stop_task[" ]?[:=]true.*aspect_ratio_ok[" ]?[:=]false/i.test(line))return '终末地分辨率校验失败，需要 2560×1440';
     if(/Tasker\.Task\.Failed\b|"stop_task":true|任务失败[:：]/.test(line))return 'MaaEnd 报告任务失败';
   }
   if(game==='genshin'&&/一条龙.{0,16}(执行失败|运行失败|异常终止)|任务执行失败/.test(line))return 'BGI 报告任务失败';
   if(game==='starrail'&&/完整运行.{0,16}(失败|异常终止)|任务执行失败|全部任务执行失败/.test(line))return '三月七报告任务失败';
 }
 return '';
}
module.exports={observe,failure,limit};

// Track just the acknowledged March7th run. Unrelated log traffic cannot reset its timer.
function marchProgress(run){
 const fs=require('node:fs'),path=require('node:path');
 const id=run.triggerEvidence?.runId;
 if(!/^[\w-]+$/.test(id||''))return null;
 const root=path.dirname(run.config.path);
 const dir=path.isAbsolute(run.config.march7thRunsDir||'')?run.config.march7thRunsDir:
   path.join(root,fs.existsSync(path.join(root,'userdata/config.yaml'))?'userdata':'','logs/runs');
 try{
   const base=path.join(dir,id);
   const record=JSON.parse(fs.readFileSync(base+'.json','utf8').replace(/^\uFEFF/,''));
   if(record.run_id!==id)return null;
   let last=Date.parse(record.started_at)||0;
   try{last=Math.max(last,fs.statSync(base+'.log').mtimeMs);}catch{}
   for(const step of record.steps||[])last=Math.max(last,Date.parse(step.ended_at)||0);
   return {last,status:record.status};
 }catch{return null;}
}

function endfieldResult(run){
 const fs=require('node:fs'),path=require('node:path');
 const id=run.triggerEvidence?.instanceId;
 if(!/^[\w-]+$/.test(id||''))return null;
 try{
   const file=path.join(path.dirname(run.config.path),'history',id+'.json');
   const rows=JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
   const row=rows.filter(x=>Date.parse(x.startedAt)>=Date.parse(run.started)-1000 &&
     Date.parse(x.endedAt)>=Date.parse(x.startedAt)&&Date.parse(x.endedAt)<=Date.now()+1000)
     .sort((a,b)=>Date.parse(b.startedAt)-Date.parse(a.startedAt))[0];
   if(!row||!Array.isArray(row.tasks))return null;
   const failed=row.tasks.filter(t=>t.status==='failed');
   const daily=row.tasks.filter(t=>/日常奖励领取|领取日常奖励/.test(t.name));
   const closed=row.tasks.some(t=>/关闭游戏/.test(t.name)&&t.status==='succeeded');
   const succeeded=['success','succeeded'].includes(row.result);
   if(succeeded&&!failed.length&&daily.every(t=>t.status==='succeeded'))return {};
   if((row.result==='failed'||succeeded)&&closed&&daily.length&&daily.every(t=>t.status==='succeeded')&&
      failed.length&&row.tasks.every(t=>['failed','succeeded','skipped'].includes(t.status))){
     return {warning:'日常奖励已领取，未完成的子任务：'+failed.map(t=>t.name).join('、').slice(0,120)};
   }
   if(daily.some(t=>t.status==='failed'))return {error:'MaaEnd 日常奖励领取失败'};
   return {error:'MaaEnd 本轮任务失败或中断'};
 }catch{return null;}
}
module.exports.marchProgress=marchProgress;
module.exports.endfieldResult=endfieldResult;
