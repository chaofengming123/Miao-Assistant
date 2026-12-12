function configuredOrder(state){
  const configured=new Set(state.games.filter(game=>game.path).map(game=>game.id));
  return state.order.filter(id=>configured.has(id));
}
class StartupRun {
  constructor(store,queue,onChange=()=>{}){this.store=store;this.queue=queue;this.onChange=onChange;this.started=false;}
  run({testMode=false,configurationOnly=false}={}){
    if(this.started)return {status:'already-triggered'};
    this.started=true;
    if(testMode||configurationOnly)return {status:'suppressed'};
    const s=this.store.state;
    if(!s.settings.autoRunOnOpen)return {status:'disabled'};
    const save=result=>{s.startupRun={at:new Date().toISOString(),...result};this.store.save();this.onChange();return s.startupRun;};
    if(this.queue.activeRuns.length||s.queue.pending.length){return save({status:'needs-review',message:'上次队列仍有任务，先核对恢复状态，未重复添加日常。'});}
    // A previous empty queue pause must not prevent a fresh open from running.
    s.queue.paused=false;s.queue.pauseAfter=false;s.queue.reason='';
    const ids=configuredOrder(s);
    if(!ids.length)return save({status:'unconfigured',message:'先配置助手路径，再启动全部日常。'});
    const result=this.queue.enqueue(ids,s.settings.skipCompleted!==false);
    return save({status:result.added.length?'queued':'all-complete',message:result.added.length?'打开管理台后已自动加入日常队列。':'今日已确认完成，无需重复运行。',...result});
  }
}
module.exports={StartupRun,configuredOrder};
