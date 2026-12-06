const {EventEmitter}=require('node:events');
const {uid,dailyKey,gameDay}=require('./domain.cjs');
const adapters=require('./adapters.cjs');
const now=()=>new Date().toISOString();
function structuredResult(text, started) {
  for(let i=text.lastIndexOf('{');i>=0;i=text.lastIndexOf('{',i-1)) {
    try {
      const r=JSON.parse(text.slice(i).trim());
      if(r.run_id&&r.started_at&&r.ended_at&&Date.parse(r.started_at)>=Date.parse(started)-5000&&['success','failed','failure','stopped'].includes(r.status))return r;
    }catch{}
    if(i===0)break;
  }
  return null;
}
class Queue extends EventEmitter {
  constructor(store,api=adapters){super();this.store=store;this.api=api;this.child=null;this.busy=false;this.timer=null;
    const q=this.s.queue;
    if(q.active){const r=this.run;q.paused=true;q.reason='上次执行中断，需确认助手已停止及任务结果';if(r){r.status='unknown';r.error=q.reason;this.log(r,'管理台重新启动，保留执行，等待人工核对。');}}
    if(q.pending.length)q.paused=true;
    this.store.save();
  }
  get s(){return this.store.state;} get run(){return this.s.runs.find(r=>r.id===this.s.queue.active);}
  commit(){this.store.save();this.emit('change');}
  log(r,message){const at=now();this.store.appendLog?.(r,at,String(message));r.logs.push({at,message:String(message).slice(-12000)});if(r.logs.length>600)r.logs.splice(0,r.logs.length-600);}
  enqueue(ids,skip=false){
    const q=this.s.queue,added=[],skipped=[],duplicates=[];
    for(const id of ids){const c=this.s.games.find(g=>g.id===id);if(!c)continue;
      if(q.pending.some(x=>x.game===id)||this.run?.game===id){duplicates.push(c.name);continue;}
      if(skip&&this.s.daily[dailyKey(c)]?.status==='done'){skipped.push(c.name);continue;}
      const r={id:uid(),game:id,status:'queued',created:now(),started:null,ended:null,error:'',source:'',logs:[],config:JSON.parse(JSON.stringify(c))};
      this.s.runs.unshift(r);q.pending.push({id:r.id,game:id});added.push(c.name);
    }
    if(added.length&&!q.batch)q.batch=uid();
    this.commit();void this.pump();return {added,skipped,duplicates};
  }
  async pump(){
    const q=this.s.queue;if(this.busy||q.active||q.paused||!q.pending.length)return;
    this.busy=true;const item=q.pending.shift();q.active=item.id;
    const r=this.run,c=r.config;r.started=now();r.status='checking';r.day=gameDay(c);this.log(r,'开始环境检查；本次配置和执行顺序已冻结。');this.commit();
    try{
      const check=await this.api.inspect(c);
      if(this.run?.id!==r.id||r.status!=='checking')return;
      if(check.runtime?.active_run){this.unknown('三月七已有外部任务正在执行，请先核对冲突');return;}
      if(c.verifiedFingerprint&&c.verifiedFingerprint!==check.fingerprint){q.paused=true;q.reason='助手文件已变更，接入能力需要复核';throw new Error(q.reason);}
      if(check.issues.length)throw new Error(check.issues.join('；'));
      if(!c.verifiedFingerprint||c.verifiedFingerprint!==check.fingerprint)throw new Error('尚未确认此版本的启动行为，请在设置中检查并确认接入');
      if(!check.capabilities.launch){r.status='assisted';q.reason='请在原助手中开始任务，完成后在此核对结果';this.log(r,'人工协助模式：请打开助手并使用原日常方案。队列等待人工确认，不会自动启动后续游戏。');this.commit();return;}
      const conflicts=await this.api.conflictingProcesses(this.s.games);
      if(this.run?.id!==r.id||r.status!=='checking')return;
      if(conflicts.length){r.status='unknown';q.paused=true;q.reason='检测到助手已在运行，请核对是否有游戏操作冲突';r.error=q.reason+'：'+conflicts.map(p=>p.Name).join('、');this.log(r,r.error);this.commit();return;}
      r.offsets=this.api.logOffsets(c);r.status='starting';this.log(r,c.id==='starrail'?'启动三月七；如出现系统授权窗口，请在电脑上确认。':'通过官方入口启动一条龙。');this.commit();
      this.child=this.api.launch(c);r.pid=this.child.pid;this.output='';
      this.child.stdout?.on('data',d=>{if(this.run?.id!==r.id)return;this.output=(this.output+d.toString('utf8')).slice(-2*1024*1024);this.log(r,d.toString('utf8'));this.commit();});
      this.child.stderr?.on('data',d=>{if(this.run?.id===r.id){this.log(r,d.toString('utf8'));this.commit();}});
      this.child.once('error',e=>{if(this.run?.id!==r.id)return;this.unknown('启动失败或需要管理员授权：'+e.message);});
      this.child.once('close',code=>{
        if(this.run?.id!==r.id)return;
        this.log(r,`入口进程退出，退出码 ${code}。进程退出本身不作为完成证据。`);
        if(c.id==='starrail'){
          const result=structuredResult(this.output,r.started);
          if(result){r.assistantRun=result.run_id;r.evidence=result;this.finish(result.status==='success'?'success':result.status==='stopped'?'stopped':'failed','助手结构化结果',result.error||result.reason||'');}
          else this.unknown(`三月七未提供可关联的最终结果（退出码 ${code}），请核对授权、更新或登录提示`);
        }else this.commit();
      });
      if(c.id==='starrail')q.reason='等待系统授权或助手启动确认；未取得开始证据前不会显示执行中';
      this.timer=setInterval(()=>this.poll(),1500);this.commit();
    }catch(e){if(this.run?.id===r.id)this.finish('failed','环境检查',e.message);}
    finally{this.busy=false;if(!q.active&&!q.paused)queueMicrotask(()=>this.pump());}
  }
  poll(){const r=this.run;if(!r)return;try{
    if(r.config.id==='starrail'&&r.status==='starting'&&this.api.queryActive&&!this.querying&&Date.now()-(this.lastQuery||0)>5000){
      this.querying=true;this.lastQuery=Date.now();
      this.api.queryActive(r.config).then(info=>{if(this.run?.id===r.id&&r.status==='starting'&&info?.run_id&&Date.parse(info.started_at)>=Date.parse(r.started)-5000){r.status='running';r.assistantRun=info.run_id;this.s.queue.reason='助手已确认任务开始';this.log(r,'已从官方状态接口确认本次任务开始：'+info.run_id);this.commit();}}).catch(()=>{}).finally(()=>this.querying=false);
    }
    const text=this.api.readNewLogs(r.config,r.offsets||{});
    if(text){this.log(r,text);if(r.config.id==='genshin'&&/一条龙.*(开始|启动)/.test(text))r.status='running';
      if(/请手动登录|需要手动登录|请更新游戏|等待用户操作|需要人工介入/.test(text)){this.unknown('助手提示需要人工处理，请核对登录、更新或交互窗口');return;}
      // Generic “结束” is intentionally never treated as daily completion.
      if(r.config.id==='genshin'&&/一条龙.*(执行结束|执行完毕|运行结束|运行完成)/.test(text)){this.unknown('发现本次一条龙结束日志，请核对方案结果并确认游戏操作已结束');return;}}
    if(Date.now()-Date.parse(r.started)>r.config.timeout*60000){this.unknown('已超过运行时限；助手可能仍在操作，请手动处理后确认');return;}
    this.commit();
  }catch(e){this.unknown('读取本次日志失败：'+e.message);}}
  unknown(message){clearInterval(this.timer);const r=this.run;if(!r)return;r.status='unknown';r.error=message;this.log(r,message);this.s.queue.paused=true;this.s.queue.reason=message;this.commit();}
  async stop(){const r=this.run;if(!r)throw new Error('当前没有执行任务');this.s.queue.paused=true;
    if(r.status==='checking'){this.finish('stopped','用户在启动前取消');return;}
    if(r.config.id!=='starrail'){this.unknown('自动停止尚未验证。请在原助手中停止，确认游戏操作结束后，再核对本次结果。');return;}
    r.status='stopping';this.log(r,'已请求正常停止，等待结构化停止结果。');this.commit();
    try{await this.api.stop(r.config);setTimeout(()=>{if(this.run?.id===r.id)this.unknown('停止请求已发送，但未取得停止确认。请在助手中核对。');},12000).unref();}catch(e){this.unknown('停止未确认：'+e.message);}
  }
  finish(status,source,error='',dailyStatus){
    clearInterval(this.timer);const r=this.run;if(!r)return;
    r.status=status;r.ended=now();r.source=source;r.error=error;this.log(r,`结果：${status}；来源：${source}${error?'；'+error:''}`);
    const c=r.config,crossed=gameDay(c)!==r.day;
    if(crossed){r.dayWarning='执行跨越游戏刷新时间，今日归属待确认';this.log(r,r.dayWarning);}
    if(dailyStatus&&!crossed)this.confirmDaily(r.game,dailyStatus,source,r.id);
    else if(status==='success'&&c.dailyCoverage&&!crossed)this.confirmDaily(r.game,'done',source,r.id);
    const q=this.s.queue;q.active=null;this.child=null;
    if(q.pauseAfter||status==='stopped'||(status==='failed'&&this.s.settings.pauseOnFailure)){q.paused=true;q.pauseAfter=false;q.reason=status==='stopped'?'已停止；队列暂停':'按设置暂停队列';}
    else if(!q.paused)q.reason='';
    if(!q.pending.length){q.batch=null;this.emit('batch-finished',r);}
    this.commit();if(!q.paused)queueMicrotask(()=>this.pump());
  }
  resolve({status,operationsEnded,dailyStatus}){if(!operationsEnded)throw new Error('请先确认助手和游戏操作已停止');if(!['success','failed','stopped'].includes(status))throw new Error('结果无效');if(!this.run)throw new Error('当前没有待核对任务');this.s.queue.paused=true;this.s.queue.reason='结果已人工核对，可继续下一项';this.finish(status,'用户手动核对','',dailyStatus);}
  confirmDaily(id,status,source='用户手动确认',runId=null){if(!['unknown','todo','partial','done'].includes(status))throw new Error('状态无效');const c=this.s.games.find(g=>g.id===id);if(!c)throw new Error('游戏无效');const item={game:id,server:c.server,day:gameDay(c),status,source,at:now(),runId};this.s.daily[dailyKey(c)]=item;this.s.confirmations.push(item);this.commit();}
  pauseAfter(){this.s.queue.pauseAfter=!this.s.queue.pauseAfter;if(!this.s.queue.active)this.s.queue.paused=this.s.queue.pauseAfter;this.commit();}
  resume(){if(this.s.queue.active)throw new Error('请先核对当前任务，确认操作已经结束');this.s.queue.paused=false;this.s.queue.pauseAfter=false;this.s.queue.reason='';this.commit();void this.pump();}
  cancel(){for(const i of this.s.queue.pending){const r=this.s.runs.find(r=>r.id===i.id);r.status='cancelled';r.ended=now();this.log(r,'用户取消待执行任务');}this.s.queue.pending=[];if(!this.s.queue.active)this.s.queue.batch=null;this.commit();}
  reorder(id,delta){const p=this.s.queue.pending,index=p.findIndex(x=>x.id===id),target=index+delta;if(index<0||target<0||target>=p.length)return;[p[index],p[target]]=[p[target],p[index]];this.commit();}
}
module.exports={Queue,structuredResult};
