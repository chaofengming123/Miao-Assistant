const {EventEmitter}=require('node:events');const {uid,dailyKey,gameDay}=require('./domain.cjs');const adapters=require('./adapters-v2.cjs');const now=()=>new Date().toISOString();
const {maaProgress}=require('./maa-log.cjs');
class Queue extends EventEmitter{
 constructor(store,api=adapters){super();this.store=store;this.api=api;this.contexts=new Map();const q=this.s.queue;q.background??=null;for(const lane of ['active','background']){const r=this.s.runs.find(x=>x.id===q[lane]);if(!r||['success','failed','stopped','cancelled'].includes(r.status))q[lane]=null;}q.pending=q.pending.filter(item=>this.s.runs.some(r=>r.id===item.id&&r.status==='queued'));if(q.active&&this.s.runs.find(r=>r.id===q.active)?.game==='arknights'){q.background=q.active;q.active=null;}for(const r of this.activeRuns){r.status='unknown';r.error='管理台重启，需核对上次游戏退出和助手状态';q.paused=true;q.pauseCause=q.pauseCause==='manual'?'manual':'review';q.reason=r.error;this.log(r,r.error);}if(q.pending.length)q.paused=true;this.store.save();}
 get s(){return this.store.state;}get activeRuns(){const q=this.s.queue;return [q.active,q.background].filter(Boolean).map(id=>this.s.runs.find(r=>r.id===id)).filter(Boolean);}get run(){return this.activeRuns[0];}get foregroundRun(){return this.s.runs.find(r=>r.id===this.s.queue.active);}find(id){return this.activeRuns.find(r=>r.id===(id||this.run?.id));}
 commit(){this.store.save();this.emit('change');}log(r,message){const at=now();this.store.appendLog?.(r,at,String(message));r.logs.push({at,message:String(message).slice(-12000)});if(r.logs.length>600)r.logs.splice(0,r.logs.length-600);}
 enqueue(ids,skip=false){const q=this.s.queue,added=[],skipped=[],duplicates=[];if(!this.activeRuns.length&&!q.pending.length){q.paused=false;q.pauseAfter=false;q.pauseCause='';q.reason='';}for(const id of ids){const c=this.s.games.find(g=>g.id===id);if(!c)continue;if(q.pending.some(i=>i.game===id)||this.activeRuns.some(r=>r.game===id)){duplicates.push(c.name);continue;}if(skip&&this.s.daily[dailyKey(c)]?.status==='done'){skipped.push(c.name);continue;}const r={id:uid(),game:id,status:'queued',created:now(),started:null,ended:null,error:'',source:'',logs:[],config:structuredClone(c)};this.s.runs.unshift(r);q.pending.push({id:r.id,game:id});added.push(c.name);}if(added.length&&!q.batch)q.batch=uid();this.commit();this.pump();return {added,skipped,duplicates};}
 pump(){const q=this.s.queue;if((q.paused&&q.pauseCause!=='review')||q.pauseAfter)return;for(;;){const index=q.pending.findIndex(i=>i.game==='arknights'?!q.background:!q.active);if(index<0)break;const [item]=q.pending.splice(index,1);q[item.game==='arknights'?'background':'active']=item.id;const r=this.find(item.id);r.status='checking';r.started=now();r.day=gameDay(r.config);this.log(r,r.game==='arknights'?'进入 MAA 后台通道，可与一个前台游戏并行。':'进入前台游戏通道，前台游戏仍严格串行。');this.contexts.set(r.id,{polling:false,absent:0});this.commit();void this.start(r);}}
 async start(r){const c=r.config,context=this.contexts.get(r.id);if(context)context.starting=true;try{
  const check = await this.api.inspect(c);
  if (!this.find(r.id) || r.status !== 'checking') return;
  const original = this.s.games.find(g => g.id === r.game);
  original.checked = check;
  if (check.issues.length) throw new Error(check.issues.join('；'));
  if (c.verifiedFingerprint && c.verifiedFingerprint !== check.fingerprint) {
   this.log(r, '助手文件更新，当前路径和配置已重新检查通过。');
  }
  c.gamePath = c.gamePath || check.gamePath;
  c.verifiedFingerprint = check.fingerprint;
  Object.assign(original, {
   versionDetected: check.version || original.versionDetected,
   verifiedFingerprint: check.fingerprint,
   gamePath: c.gamePath,
   openAcknowledged: true
  });
  if (r.game === 'starrail') {c.profile = '完整运行';c.march7thRunsDir = check.march7thRunsDir;}
  if(r.game!=='arknights'){const otherConfigs=this.s.games.filter(g=>g.id!=='arknights'&&g.id!==r.game&&!this.activeRuns.some(a=>a.game===g.id));const conflicts=await this.api.conflictingProcesses(otherConfigs);if(!this.find(r.id)||r.status!=='checking')return;if(conflicts.length){this.unknown('其他前台助手正在操作游戏，请先处理运行冲突',r.id);return;}}
  if(this.api.ensureUpdates){
   r.status='updating';r.runtimeNote='检查更新，完成安装后执行日常';this.commit();
   await this.api.ensureUpdates(c,()=>!!this.find(r.id)&&r.status==='updating');
   if(!this.find(r.id)||r.status!=='updating')return;
   const updated=await this.api.inspect(c);
   if(!this.find(r.id)||r.status!=='updating')return;
   original.checked=updated;if(updated.issues.length)throw new Error(updated.issues.join('；'));
   c.versionDetected=updated.version||c.versionDetected;c.verifiedFingerprint=updated.fingerprint;
   if(r.game==='starrail')c.march7thRunsDir=updated.march7thRunsDir;
   Object.assign(original,{versionDetected:c.versionDetected,verifiedFingerprint:c.verifiedFingerprint});
   if(r.game!=='arknights'){
    const conflicts=await this.api.conflictingProcesses(this.s.games.filter(g=>g.id!=='arknights'&&g.id!==r.game));
    if(!this.find(r.id)||r.status!=='updating')return;
    if(conflicts.length)throw new Error('其他前台助手正在操作游戏，请先处理运行冲突');
   }
   r.runtimeNote='';
  }
  r.started=now();r.day=gameDay(c);r.offsets=this.api.logOffsets(c);r.status='starting';this.log(r,r.game==='starrail'?'打开三月七图形应用，默认选择完整运行。':r.game==='endfield'?'打开 MaaEnd，随后触发开始任务。':r.game==='arknights'?'打开 MAA，由其已有启动设置自动执行。':'启动 BetterGI 一条龙。');r.launchRequested=true;this.commit();const launched=await this.api.launch(c);if(!this.find(r.id)||r.status!=='starting')return;r.pid=launched?.pid;
  if(r.game==='starrail'&&!launched?.reused)this.log(r,'已向三月七图形应用发送完整运行参数 main，启动进程 '+r.pid+'，等待本轮任务回执。');
  this.startTimer(r);
  const action=this.api.trigger?await this.api.trigger(c):{clicked:true};if(!this.find(r.id)||r.status==='unknown')return;if(!action?.clicked)throw new Error('未取得助手开始操作的确认');r.triggered=true;r.triggerEvidence=action;this.log(r,action.method?('已通过'+action.method+'触发“'+(action.instanceName||'当前实例')+'”'+(action.alreadyRunning?'（已有任务，未重复启动）':'，已取得开始回执。')):action.automatic?'已沿用助手自动执行设置。':'已触发图形界面按钮：'+(action.name||'开始任务'));this.commit();
 }catch(e){if(!this.find(r.id))return;if(r.launchRequested)this.unknown('助手启动后需要处理：'+e.message,r.id);else this.finish('failed','启动前检查',e.message,undefined,r.id);}finally{if(context)context.starting=false;}}
 startTimer(r){const ctx=this.contexts.get(r.id);ctx.timer=setInterval(()=>void this.poll(r.id),2000);ctx.timer.unref?.();}
 async poll(id){const r=this.find(id);if(!r)return;const ctx=this.contexts.get(r.id);if(!ctx||ctx.polling||r.status==='unknown'||r.status==='finishing'||(r.game==='arknights'&&!r.triggered))return;ctx.polling=true;try{const text=this.api.readNewLogs(r.config,r.offsets||{});if(text)this.log(r,text);
  const progress=r.game==='arknights'?maaProgress(text,r.started):null;
  if(this.finishMaa(r,progress))return;
  if(/请手动登录|需要手动登录|请更新游戏|等待用户操作|需要人工介入/.test(text)){this.unknown('助手提示需要处理登录、更新或交互窗口',r.id);return;}
  if(r.game==='arknights'){
   if(progress?.state==='running'){r.status='running';r.runtimeNote='等待 MAA 日志报告整轮结果';}
   if(progress?.state==='existing'&&r.status!=='running')r.runtimeNote='MAA 已打开。如当前空闲，请在 MAA 点击开始。';
   if(Date.now()-Date.parse(r.started)>r.config.timeout*60000){this.unknown('运行超时，MAA 尚未记录本轮完成结果',r.id);return;}
   this.commit();return;
  }
  const runtime=await this.api.queryRuntime(r.config);if(!this.find(r.id)||r.status==='unknown')return;if(runtime.error){this.unknown(runtime.error,r.id);return;}r.runtimeNote=runtime.reason||'';
  if(runtime.known&&runtime.present){if(!r.gameSeen){r.gameSeen=true;r.gameSeenAt=now();this.log(r,'已观察到本轮游戏进程：'+(runtime.pids||[]).join(','));}if(r.triggered)r.status='running';ctx.absent=0;}
  else if(runtime.known&&r.gameSeen&&r.triggered){ctx.absent++;if(ctx.absent>=2){await this.completeAfterExit(r);return;}}
  else ctx.absent=0;
  if(Date.now()-Date.parse(r.started)>r.config.timeout*60000){this.unknown(r.gameSeen?'超过运行时限，尚未确认游戏退出':'运行时限内未检测到游戏启动，不会标记完成',r.id);return;}this.commit();
 }catch(e){this.unknown((r.game==='arknights'?'MAA 日志读取失败：':'退出状态读取失败：')+e.message,r.id);}finally{ctx.polling=false;}}
 finishMaa(r, progress) {
  if (!progress || !['success', 'failed', 'stopped'].includes(progress.state)) return false;
  const success = progress.state === 'success';
  this.finish(progress.state, 'MAA 日志：' + progress.message, '', success ? 'done' : undefined, r.id);
  return true;
 }
 async completeAfterExit(r){r.status='finishing';r.gameExitAt=now();this.log(r,'连续两次确认本轮游戏进程已退出；按用户指定规则关闭助手并确认完成。');this.commit();try{const result=await this.api.closeAssistant(r.config);if(!result?.closed)throw new Error('助手关闭未确认');this.log(r,'对应助手已关闭。');this.finish('success','本轮游戏退出（用户指定完成规则）','', 'done',r.id);}catch(e){this.unknown('游戏已退出，但关闭助手失败：'+e.message,r.id);}}
 unknown(message,id){const r=this.find(id);if(!r)return;clearInterval(this.contexts.get(r.id)?.timer);r.status='unknown';r.error=message;this.log(r,message);this.s.queue.paused=true;this.s.queue.pauseCause=this.s.queue.pauseCause==='manual'?'manual':'review';this.s.queue.reason=message;this.commit();queueMicrotask(()=>this.pump());}
 async adoptExisting(id){const r=this.find(id);if(!r||r.game!=='endfield')throw new Error('没有可重新连接的 MaaEnd 任务');const action=await this.api.adoptExisting(r.config);r.triggerEvidence=action;r.triggered=true;r.error='';r.status='starting';const existing=this.contexts.get(r.id);if(existing)clearInterval(existing.timer);this.contexts.set(r.id,{polling:false,absent:0});this.startTimer(r);if(!this.activeRuns.some(other=>other.id!==r.id&&other.status==='unknown'))this.s.queue.paused=false;this.s.queue.reason='已重新连接 MaaEnd 正在执行的任务';this.log(r,'已重新连接“'+action.instanceName+'”，未重复点击或重跑任务。');this.commit();await this.poll(r.id);return action;}
 async retryCleanup(id){const r=this.find(id);if(!r||r.game!=='endfield'||!r.gameSeen||!r.gameExitAt)throw new Error('尚无本轮游戏退出证据，不能执行关闭收尾');const runtime=await this.api.queryRuntime(r.config);if(!runtime.known||runtime.present)throw new Error('游戏退出状态尚未确认，未关闭助手');if(this.api.hasActiveTask&&await this.api.hasActiveTask(r.config))throw new Error('MaaEnd 尚有任务运行，未关闭助手');r.error='';this.s.queue.reason='正在重试关闭已完成的助手';await this.completeAfterExit(r);if(r.status==='success'&&!this.activeRuns.length&&!this.s.queue.pending.length){this.s.queue.paused=false;this.s.queue.reason='';this.commit();}}
 async stop(id){const r=this.find(id);if(!r)throw new Error('没有当前任务');this.s.queue.paused=true;this.s.queue.pauseCause='manual';if(['checking','updating'].includes(r.status)){this.finish('stopped','启动前取消；已开始的安装会安全收尾','',undefined,r.id);return;}this.unknown('请在对应助手内停止；确认游戏操作已结束后核对结果。',r.id);}
 finish(status,source,error='',dailyStatus,id){const r=this.find(id);if(!r)return;clearInterval(this.contexts.get(r.id)?.timer);this.contexts.delete(r.id);this.api.release?.(r.config);r.status=status;r.ended=now();r.source=source;r.error=error;this.log(r,`结果：${status}；来源：${source}${error?'；'+error:''}`);const crossed=gameDay(r.config)!==r.day;if(crossed){r.dayWarning='执行跨越游戏日，完成归属需要手动核对';this.log(r,r.dayWarning);}if(dailyStatus&&!crossed)this.confirmDaily(r.game,dailyStatus,source,r.id);const q=this.s.queue;q[r.game==='arknights'?'background':'active']=null;if(q.pauseCause==='review'&&!this.activeRuns.some(a=>a.status==='unknown')){q.paused=false;q.pauseCause='';}if(q.pauseAfter||status==='stopped'||(status==='failed'&&this.s.settings.pauseOnFailure)){q.paused=true;q.pauseCause='manual';q.pauseAfter=false;q.reason='队列已暂停';}else if(!q.paused)q.reason='';if(!q.pending.length&&!this.activeRuns.length){q.batch=null;this.emit('batch-finished',r);}this.commit();if(status==='success'&&dailyStatus==='done')this.emit('daily-completed',r);queueMicrotask(()=>this.pump());}
 resolve({status,operationsEnded,dailyStatus,runId,continueQueue=false}){const r=this.find(runId);if(!r)throw new Error('当前没有待核对任务');if(!operationsEnded)throw new Error('请确认对应助手和游戏操作已结束');if(!['success','failed','stopped'].includes(status))throw new Error('结果无效');this.s.queue.paused=true;this.s.queue.reason='结果已核对，可以继续队列';this.finish(status,'用户手动核对','',undefined,r.id);if(dailyStatus)this.confirmDaily(r.game,dailyStatus,'用户手动核对',r.id);if(continueQueue)this.continueAvailable();else{this.s.queue.paused=true;this.s.queue.pauseCause='manual';this.commit();}}
 confirmDaily(id,status,source='用户手动确认',runId=null){if(!['unknown','todo','partial','done'].includes(status))throw new Error('状态无效');const c=this.s.games.find(g=>g.id===id);if(!c)throw new Error('游戏无效');const item={game:id,server:c.server,day:gameDay(c),status,source,at:now(),runId};this.s.daily[dailyKey(c)]=item;this.s.confirmations.push(item);this.commit();}
 pauseAfter(){const q=this.s.queue;q.pauseAfter=!q.pauseAfter;q.pauseCause=q.pauseAfter?'manual':'';if(!this.activeRuns.length)q.paused=q.pauseAfter;this.commit();}
 continueAvailable(){const q=this.s.queue,unknown=this.activeRuns.find(r=>r.status==='unknown');q.paused=!!unknown;q.pauseCause=unknown?'review':'';q.pauseAfter=false;q.reason=unknown?'待确认任务保留，其余空闲通道可继续':'';this.commit();this.pump();}
 async recheck(id) {
  const r = this.find(id);
  if (!r || r.status !== 'unknown') return {released:false};
  if (this.contexts.get(r.id)?.starting) return {released:false,reason:'助手启动请求尚未结束，请稍后重新检测'};
  const isMaa = r.game === 'arknights';
  if (isMaa && r.triggered) {
   const text = this.api.readNewLogs(r.config, r.offsets ||= {});
   if (text) this.log(r, text);
   if (this.finishMaa(r, maaProgress(text, r.started))) return {released:true,reason:'已按 MAA 日志确认本轮结果'};
  }
  if (!this.api.assistantRunning) return {released:false,reason:'无法确认助手状态'};
  if (!isMaa) {
   const runtime = await this.api.queryRuntime(r.config);
   if (!this.find(r.id) || r.status !== 'unknown') return {released:false};
   if (!runtime.known || runtime.present) return {released:false,reason:runtime.present?'游戏仍在运行':runtime.reason||'游戏状态暂时不可读'};
  }
  if (await this.api.assistantRunning(r.config)) return {released:false,reason:'助手仍在运行，请先停止任务或核对结果'};
  if (!this.find(r.id) || r.status !== 'unknown') return {released:false};
  this.finish('stopped', isMaa ? '重新检测确认 MAA 已退出，保留日常状态' : '重新检测确认助手与游戏均已退出，释放队列；日常状态保留', '', undefined, r.id);
  this.s.queue.pauseCause='manual';this.s.queue.reason='已释放结束的任务，可修改状态或继续队列';this.commit();
  return {released:true};
 }
 async resume(){for(const r of [...this.activeRuns])if(r.status==='unknown')await this.recheck(r.id);this.continueAvailable();}

 cancel(){for(const item of this.s.queue.pending){const r=this.s.runs.find(r=>r.id===item.id);r.status='cancelled';r.ended=now();this.log(r,'用户取消待执行任务');}this.s.queue.pending=[];this.commit();}
 reorder(id,delta){const p=this.s.queue.pending,i=p.findIndex(x=>x.id===id),j=i+delta;if(i<0||j<0||j>=p.length)return;[p[i],p[j]]=[p[j],p[i]];this.commit();}
 dispose(){for(const c of this.contexts.values())clearInterval(c.timer);}
}
module.exports={Queue};
