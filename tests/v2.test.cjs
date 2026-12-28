const {test}=require('node:test'),assert=require('node:assert/strict');const {defaults,dailyKey}=require('../electron/domain.cjs');const {Queue}=require('../electron/queue-v2.cjs');const {parseArticle,OfficialSync}=require('../electron/official-events.cjs');
const settle=()=>new Promise(r=>setTimeout(r,15));
function maaLine(message, at=Date.now()) {
  const local = new Date(at - new Date(at).getTimezoneOffset() * 60000);
  const time = local.toISOString().slice(0,-1).replace('T',' ');
  return `[${time}][INF][TaskQueueViewModel] <2> ${message}\n`;
}
function fixture(t){const state=defaults();state.games.forEach(g=>g.verifiedFingerprint='ok');const store={state,save(){}};const launched=[],closed=[],triggered=[],runtime={};const api={inspect:async()=>({fingerprint:'ok',gamePath:'game.exe',issues:[],capabilities:{launch:true}}),conflictingProcesses:async()=>[],launch:async c=>{launched.push(c.id);return {pid:launched.length};},trigger:async c=>{triggered.push({game:c.id,profile:c.profile});return {clicked:true,name:c.id==='starrail'?'完整运行':'开始任务'};},queryRuntime:async c=>runtime[c.id]||{known:true,present:false},closeAssistant:async c=>{closed.push(c.id);return {closed:true};},logOffsets:()=>({}),readNewLogs:()=>''};const q=new Queue(store,api);t?.after(()=>q.dispose());return {state,store,api,q,launched,closed,triggered,runtime};}
async function complete(f,id){const r=f.q.activeRuns.find(r=>r.game===id);f.runtime[id]={known:true,present:true,pids:[123]};await f.q.poll(r.id);f.runtime[id]={known:true,present:false};await f.q.poll(r.id);await f.q.poll(r.id);await settle();}
test('日常完成事件按游戏独立触发，跳过旧日志、手动结案和关闭失败',async t=>{
  const f=fixture(t), completed=[];
  f.q.on('daily-completed',run=>completed.push(run.game));
  f.q.enqueue(['arknights','endfield']);await settle();
  const maa=f.q.activeRuns.find(run=>run.game==='arknights');
  f.api.readNewLogs=()=>maaLine('任务已全部完成！',Date.now()-3600000);
  await f.q.poll(maa.id);assert.deepEqual(completed,[]);
  f.api.readNewLogs=()=>maaLine('任务已全部完成！');
  await f.q.poll(maa.id);await f.q.poll(maa.id);
  assert.deepEqual(completed,['arknights']);
  f.api.closeAssistant=async()=>({closed:false});await complete(f,'endfield');
  assert.deepEqual(completed,['arknights']);
  f.api.closeAssistant=async()=>({closed:true});await f.q.retryCleanup(f.q.run.id);
  assert.deepEqual(completed,['arknights','endfield']);
  f.q.enqueue(['endfield']);await settle();
  f.q.resolve({status:'success',dailyStatus:'done',operationsEnded:true,runId:f.q.run.id});
  assert.deepEqual(completed,['arknights','endfield']);
});
test('MAA 与前台游戏并行，三个前台游戏保持顺序',async t=>{const f=fixture(t);f.q.enqueue(['genshin','arknights','starrail','endfield']);await settle();assert.deepEqual([...f.launched].sort(),['arknights','genshin']);assert.equal(f.q.activeRuns.length,2);await complete(f,'genshin');assert.deepEqual(f.launched.filter(g=>g!=='arknights'),['genshin','starrail']);assert.ok(f.launched.includes('arknights'));assert.equal(f.state.queue.background,f.q.activeRuns.find(r=>r.game==='arknights').id);});
test('MAA 在顺序后方也能使用独立后台通道',async t=>{const f=fixture(t);f.q.enqueue(['genshin','starrail','endfield','arknights']);await settle();assert.deepEqual([...f.launched].sort(),['arknights','genshin']);assert.equal(f.state.queue.pending[0].game,'starrail');});
test('两个通道分别防止重复点击',async t=>{const f=fixture(t);f.q.enqueue(['genshin','arknights']);await settle();const result=f.q.enqueue(['genshin','arknights']);assert.equal(result.duplicates.length,2);assert.equal(f.state.runs.length,2);});
test('MAA 打开后仅沿用自动执行，不发送额外点击',async t=>{const f=fixture(t);f.api.trigger=async c=>({clicked:true,automatic:true});f.q.enqueue(['arknights']);await settle();assert.deepEqual(f.launched,['arknights']);assert.equal(f.q.run.triggered,true);});
test('助手更新后自动复查通过，MAA 与三月七正常启动并保存新确认', async t => {
  const f = fixture(t);
  f.api.inspect = async () => ({
    fingerprint:'new-version', version:'6.22.0', gamePath:'game.exe',
    issues:[], capabilities:{launch:true}
  });
  f.q.enqueue(['arknights','starrail']);
  await settle();
  assert.deepEqual([...f.launched].sort(), ['arknights','starrail']);
  assert.equal(f.state.queue.paused, false);
  for (const id of ['arknights','starrail']) {
    const game = f.state.games.find(g => g.id === id);
    assert.equal(game.verifiedFingerprint, 'new-version');
    assert.equal(game.versionDetected, '6.22.0');
  }
});
test('MAA 配置检查失败按暂停设置处理，其他游戏可继续', async t => {
  const f = fixture(t);
  f.api.inspect = async c => ({
    fingerprint:'new-version', gamePath:'game.exe',
    issues:c.id === 'arknights' ? ['MAA 未开启启动后自动执行'] : [],
    capabilities:{launch:true}
  });
  f.q.enqueue(['genshin','arknights','starrail']);
  await settle();
  assert.equal(f.state.runs.find(r => r.game === 'arknights').status, 'failed');
  assert.equal(f.state.games.find(g => g.id === 'arknights').verifiedFingerprint, 'ok');
  await complete(f, 'genshin');
  assert.deepEqual(f.launched, ['genshin','starrail']);
  assert.equal(f.state.queue.paused, false);
});
test('三月七固定为 GUI 完整运行，覆盖旧命令行任务名',async t=>{const f=fixture(t);f.state.games.find(g=>g.id==='starrail').profile='daily';f.q.enqueue(['starrail']);await settle();assert.deepEqual(f.triggered,[{game:'starrail',profile:'完整运行'}]);});
test('MaaEnd 打开后触发开始任务',async t=>{const f=fixture(t);f.q.enqueue(['endfield']);await settle();assert.equal(f.triggered[0].game,'endfield');});
test('没有观察到游戏启动，进程不存在不能判定完成',async t=>{const f=fixture(t);f.q.enqueue(['genshin']);await settle();for(let i=0;i<4;i++)await f.q.poll(f.q.run.id);assert.equal(f.closed.length,0);assert.equal(f.state.runs[0].ended,null);assert.equal(Object.keys(f.state.daily).length,0);});
test('本轮游戏启动后连续两次退出，先关闭助手再确认今日完成',async t=>{const f=fixture(t);f.q.enqueue(['genshin']);await settle();await complete(f,'genshin');assert.deepEqual(f.closed,['genshin']);assert.equal(f.state.runs[0].status,'success');assert.equal(f.state.daily[dailyKey(f.state.games[0])].status,'done');assert.match(f.state.runs[0].source,/用户指定完成规则/);});
test('一次临时进程消失不会完成任务',async t=>{const f=fixture(t);f.q.enqueue(['genshin']);await settle();const r=f.q.run;f.runtime.genshin={known:true,present:true};await f.q.poll(r.id);f.runtime.genshin={known:true,present:false};await f.q.poll(r.id);f.runtime.genshin={known:true,present:true};await f.q.poll(r.id);assert.equal(f.closed.length,0);assert.equal(r.status,'running');});
test('MAA 仅用本轮整轮日志确认完成，历史与单项完成均不计入', async t => {
  const f=fixture(t);
  f.api.queryRuntime=async()=>{throw new Error('不应读取模拟器状态');};
  f.q.enqueue(['arknights']);
  await settle();
  const run=f.q.run;
  f.api.readNewLogs=()=>maaLine('任务已全部完成！', Date.parse(run.started)-1000)
    + maaLine('LinkStart Enter') + maaLine('完成任务: 领取奖励');
  await f.q.poll(run.id);
  assert.equal(run.status,'running');
  assert.equal(Object.keys(f.state.daily).length,0);
  f.api.readNewLogs=()=>maaLine('任务已全部完成！');
  await f.q.poll(run.id);
  assert.equal(run.status,'success');
  assert.equal(f.state.daily[dailyKey(run.config)].status,'done');
  assert.deepEqual(f.closed,[]);
});
test('MAA 整轮报错或停止不会确认今日完成', async t => {
  for(const [message, expected] of [['任务已结束，以下任务出现错误:', 'failed'], ['已停止', 'stopped']]){
    const f=fixture(t);
    f.q.enqueue(['arknights']);
    await settle();
    const run=f.q.run;
    f.api.readNewLogs=()=>maaLine(message);
    await f.q.poll(run.id);
    assert.equal(run.status,expected);
    assert.equal(Object.keys(f.state.daily).length,0);
    assert.equal(f.state.queue.background,null);
  }
});
test('关闭助手未确认，不标记完成，不启动下一前台游戏',async t=>{const f=fixture(t);f.api.closeAssistant=async()=>{throw new Error('Access denied');};f.q.enqueue(['genshin','starrail']);await settle();await complete(f,'genshin');assert.equal(f.q.run.status,'unknown');assert.equal(f.state.queue.paused,true);assert.deepEqual(f.launched,['genshin']);assert.equal(Object.keys(f.state.daily).length,0);});
test('MAA 完成不会误释放前台通道',async t=>{const f=fixture(t);f.q.enqueue(['genshin','arknights','starrail']);await settle();const fg=f.state.queue.active;f.api.readNewLogs=()=>maaLine('任务已全部完成！');await f.q.poll(f.state.queue.background);assert.equal(f.state.queue.active,fg);assert.equal(f.state.queue.background,null);assert.deepEqual([...f.launched].sort(),['arknights','genshin']);});
test('当前结束后暂停：两个通道继续完成，不再启动新任务',async t=>{const f=fixture(t);f.q.enqueue(['genshin','arknights','starrail']);await settle();f.q.pauseAfter();await complete(f,'genshin');assert.equal(f.state.queue.paused,true);assert.deepEqual([...f.launched].sort(),['arknights','genshin']);assert.ok(f.state.queue.background);});
test('重启恢复两个通道均为待确认，不自动重跑',async t=>{const f=fixture(t);f.q.enqueue(['genshin','arknights']);await settle();f.q.dispose();const recovered=new Queue(f.store,f.api);t.after(()=>recovered.dispose());assert.equal(recovered.activeRuns.length,2);assert.ok(recovered.activeRuns.every(r=>r.status==='unknown'));recovered.pump();await settle();assert.equal(f.launched.length,2);});
test('后台任务可以单独核对，不改变前台执行',async t=>{const f=fixture(t);f.q.enqueue(['genshin','arknights']);await settle();const foreground=f.state.queue.active,background=f.state.queue.background;f.q.resolve({runId:background,status:'stopped',operationsEnded:true});assert.equal(f.state.queue.active,foreground);assert.equal(f.state.queue.background,null);});
test('开始按钮未找到时暂停，绝不盲目继续',async t=>{const f=fixture(t);f.api.trigger=async()=>{throw new Error('未找到开始任务');};f.q.enqueue(['endfield','starrail']);await settle();assert.equal(f.q.run.status,'unknown');assert.equal(f.state.queue.paused,true);assert.deepEqual(f.launched,['endfield']);});
test('跨游戏日退出不自动计入新的游戏日',async t=>{const f=fixture(t);f.q.enqueue(['genshin']);await settle();f.q.run.day='2000-01-01';await complete(f,'genshin');assert.equal(Object.keys(f.state.daily).length,0);assert.match(f.state.runs[0].dayWarning,/游戏日/);});
const article=(html,title='限时活动公告')=>({title,html,published:'2026-10-24',source:'https://ak.hypergryph.com/news/test'});
test('官网活动和兑换截止分开提取',()=>{const p=parseArticle(article('一、限时活动\n活动时间：\n11月1日 12:00 - 11月22日 03:59\n商店兑换时间：\n11月1日 12:00 - 11月29日 03:59'),'arknights');assert.equal(p.events.length,1);assert.equal(p.events[0].end,'2026-11-22T03:59:00+08:00');assert.equal(p.events[0].redeem,'2026-11-29T03:59:00+08:00');});
test('版本维护前不能编造截止时间',()=>{const p=parseArticle(article('活动时间：2026/11/05 12:00 - 版本更新维护前'),'endfield');assert.equal(p.events.length,0);assert.ok(p.unresolved);});
test('活动内容更新时间不作为结束时间',()=>{const p=parseArticle(article('活动时间：版本更新后 - 版本维护前\n活动内容更新时间：2026/10/22 04:00'),'endfield');assert.equal(p.events.length,0);});
test('明确的版本更新后截止可提取，起点保持未知',()=>{const p=parseArticle(article('活动时间：版本更新后 - 2026/11/22 03:59'),'genshin');assert.equal(p.events[0].end,'2026-11-22T03:59:00+08:00');assert.equal(p.events[0].start,null);});
test('数字子标题拆分独立活动，不丢失名称',()=>{const p=parseArticle(article('▼//版本全新内容\n1.「甲」签到活动\n活动时间：2026/11/01 04:00 - 2026/11/10 03:59\n2.「乙」签到活动\n活动时间：2026/11/01 04:00 - 2026/11/20 03:59'),'endfield');assert.equal(p.events.length,2);assert.match(p.events[0].name,/甲/);assert.match(p.events[1].name,/乙/);});
test('维护时间不会生成活动',()=>{const p=parseArticle(article('▼//版本维护时间\n2026/11/01 06:00 - 2026/11/01 12:00'),'endfield');assert.equal(p.events.length,0);});
test('官网同步每日一次，手动刷新可再次拉取',async()=>{const s=defaults(),store={state:s,save(){}};let requests=0;const sync=new OfficialSync(store,()=>{},async()=>{requests++;return [];});await sync.sync();await sync.sync();assert.equal(requests,4);await sync.sync(true);assert.equal(requests,8);});
test('官网同步失败保留已同步活动与个人状态',async()=>{const s=defaults();s.events=[{id:'kept',name:'old',status:'done'}];const sync=new OfficialSync({state:s,save(){}},()=>{},async()=>{throw new Error('offline');});await sync.sync();assert.equal(s.events[0].status,'done');assert.equal(s.newsSync.games.genshin.status,'failed');});
test('游戏已退出但助手关闭失败后，可以只重试收尾而不重跑',async t=>{const f=fixture(t);let fail=true;f.api.closeAssistant=async c=>{if(fail)throw new Error('权限不足');f.closed.push(c.id);return {closed:true};};f.q.enqueue(['endfield']);await settle();await complete(f,'endfield');const r=f.q.run;assert.equal(r.status,'unknown');fail=false;f.api.hasActiveTask=async()=>false;await f.q.retryCleanup(r.id);assert.equal(r.status,'success');assert.deepEqual(f.launched,['endfield']);assert.equal(f.state.daily[dailyKey(f.state.games.find(g=>g.id==='endfield'))].status,'done');});
test('没有游戏退出证据时拒绝关闭助手',async t=>{const f=fixture(t);f.q.enqueue(['endfield']);await settle();await assert.rejects(f.q.retryCleanup(f.q.run.id),/退出证据/);assert.equal(f.closed.length,0);});
test('待确认只占用所在通道，MAA 可继续独立启动',async t=>{const f=fixture(t);f.q.enqueue(['genshin']);await settle();f.q.unknown('等待核对',f.q.run.id);f.q.enqueue(['arknights','starrail']);await settle();assert.deepEqual([...f.launched].sort(),['arknights','genshin']);assert.equal(f.state.queue.pending[0].game,'starrail');});
test('重新检测确认均已退出后释放队列，但不伪造日常完成',async t=>{const f=fixture(t);f.api.assistantRunning=async()=>false;f.q.enqueue(['genshin']);await settle();const id=f.q.run.id;f.q.unknown('中断',id);assert.equal((await f.q.recheck(id)).released,true);assert.equal(f.q.activeRuns.length,0);assert.equal(f.state.runs[0].status,'stopped');assert.equal(Object.keys(f.state.daily).length,0);f.q.enqueue(['starrail']);await settle();assert.ok(f.launched.includes('starrail'));});
test('助手未退出或状态不可读时不释放待确认任务',async t=>{const f=fixture(t);f.q.enqueue(['genshin']);await settle();const id=f.q.run.id;f.q.unknown('中断',id);f.api.assistantRunning=async()=>true;assert.equal((await f.q.recheck(id)).released,false);f.api.assistantRunning=async()=>false;f.runtime.genshin={known:false,reason:'权限不足'};assert.equal((await f.q.recheck(id)).released,false);f.runtime.genshin={known:true,present:true};assert.equal((await f.q.recheck(id)).released,false);assert.equal(f.q.run.id,id);});
test('保存核对后可直接继续队列，不留下暂停锁',async t=>{const f=fixture(t);f.q.enqueue(['genshin','starrail']);await settle();f.q.unknown('中断',f.q.run.id);f.q.resolve({runId:f.q.run.id,status:'stopped',operationsEnded:true,dailyStatus:'partial',continueQueue:true});await settle();assert.deepEqual(f.launched,['genshin','starrail']);assert.equal(f.state.queue.paused,false);});
test('继续队列可清理已退出的待确认任务并启动下一项',async t=>{const f=fixture(t);f.api.assistantRunning=async()=>false;f.q.enqueue(['genshin','starrail']);await settle();f.q.unknown('中断',f.q.run.id);await f.q.resume();await settle();assert.deepEqual(f.launched,['genshin','starrail']);});
test('过期执行槽和已结束的排队记录不会永久占用通道',t=>{const f=fixture(t);f.state.queue.active='missing';f.state.runs.push({id:'done',game:'genshin',status:'success'});f.state.queue.pending=[{id:'done',game:'genshin'}];const recovered=new Queue(f.store,f.api);t.after(()=>recovered.dispose());assert.equal(f.state.queue.active,null);assert.equal(f.state.queue.pending.length,0);});
test('跨游戏日的人工核对仍可明确修改今日状态',async t=>{const f=fixture(t);f.q.enqueue(['genshin']);await settle();f.q.run.day='2000-01-01';f.q.resolve({runId:f.q.run.id,status:'stopped',operationsEnded:true,dailyStatus:'done'});assert.equal(f.state.daily[dailyKey(f.state.games[0])].status,'done');assert.ok(f.state.runs[0].dayWarning);});

test('下载和安装等待期间不启动对应日常，MAA 独立通道可先启动',async t=>{
 const f=fixture(t);let finishUpdate;const hold=new Promise(r=>finishUpdate=r);
 f.api.ensureUpdates=async c=>{if(c.id==='genshin')await hold;};
 f.q.enqueue(['genshin','arknights']);await settle();assert.deepEqual(f.launched,['arknights']);
 assert.equal(f.q.foregroundRun.status,'updating');finishUpdate();await settle();assert.ok(f.launched.includes('genshin'));
});
test('更新失败不启动旧版助手，释放当前任务',async t=>{
 const f=fixture(t);f.state.settings.pauseOnFailure=false;f.api.ensureUpdates=async c=>{if(c.id==='genshin')throw new Error('安装失败');};
 f.q.enqueue(['genshin','starrail']);await settle();await settle();assert.deepEqual(f.launched,['starrail']);assert.equal(f.state.runs.find(r=>r.game==='genshin').status,'failed');
});
test('取消更新等待后即使安装完成也不再启动日常',async t=>{
 const f=fixture(t);let finish;f.api.ensureUpdates=()=>new Promise(r=>finish=r);f.q.enqueue(['arknights']);await settle();
 await f.q.stop(f.q.run.id);finish();await settle();assert.deepEqual(f.launched,[]);assert.equal(f.state.runs[0].status,'stopped');
});
test('更新完成后再次验证方案，方案失效时禁止运行',async t=>{
 const f=fixture(t);let updated=false;f.api.ensureUpdates=async()=>{updated=true;};f.api.inspect=async()=>({fingerprint:'ok',version:'v2',issues:updated?['方案已失效']:[]});
 f.q.enqueue(['arknights']);await settle();assert.deepEqual(f.launched,[]);assert.equal(f.state.runs[0].error,'方案已失效');
});

test('四个助手启动失败各报一次，手动取消不报',async t=>{
 for(const id of ['genshin','starrail','endfield','arknights']){
  const f=fixture(t),events=[];
  f.api.inspect=async()=>({issues:['未安装']});
  f.q.on('daily-failed',r=>events.push(r.game));
  f.q.enqueue([id]);await settle();assert.deepEqual(events,[id]);
 }
});
test('终末地本轮分辨率失败不会因游戏退出误判成功',async t=>{
 const f=fixture(t),events=[];
 f.q.on('daily-failed',r=>events.push(r.failureReason));
 f.q.enqueue(['endfield']);await settle();
 const r=f.q.run;
 f.api.readNewLogs=()=>JSON.stringify({time:new Date().toISOString(),stop_task:true,message:'fullscreen game setting resolution check failed'});
 await complete(f,'endfield');
 assert.equal(r.status,'failed');assert.equal(events.length,1);assert.match(events[0],/2560/);
});
test('同页十分钟才警告，切页、抓图中断重置，忽略历史失败',()=>{
 const {observe,failure}=require('../electron/run-watch.cjs'),ctx={},frame=Buffer.alloc(2304);
 for(let i=0;i<20;i++)assert.equal(observe(ctx,frame,i*30000),false);
 assert.equal(observe(ctx,frame,600000),true);
 assert.equal(observe(ctx,Buffer.alloc(2304,255),630000),false);
 assert.equal(observe(ctx,null,660000),false);
 assert.equal(failure('endfield','{"time":"2026-12-01T10:00:00Z","stop_task":true}','2026-12-10T10:00:00Z'),'');
});

test('三月七本轮日志仍在更新，即使截图失败也不发送卡住提醒，明确失败仍提醒',async t=>{
 const f=fixture(t),events=[],fs=require('node:fs'),path=require('node:path');
 const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'da-progress-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 f.q.on('daily-failed',r=>events.push(r.game));
 f.q.enqueue(['starrail']);await settle();
 const r=f.q.run;r.started=new Date(Date.now()-700000).toISOString();r.gameSeen=true;
 r.config.march7thRunsDir=dir;r.triggerEvidence={runId:'abc'};
 const file=path.join(dir,'abc.json');
 fs.writeFileSync(file,JSON.stringify({run_id:'abc',started_at:r.started,status:'running'}));
 fs.writeFileSync(path.join(dir,'abc.log'),'running');
 f.api.sampleScreen=async()=>{throw Error('capture')};
 await f.q.watchRun(r,f.q.contexts.get(r.id));assert.deepEqual(events,[]);
 fs.writeFileSync(file,JSON.stringify({run_id:'abc',status:'failed'}));
 await f.q.poll(r.id);assert.deepEqual(events,['starrail']);
});
test('MaaEnd 领奖后个别任务失败保留完成及警告，领奖失败仍判失败',async t=>{
 const fs=require('node:fs'),path=require('node:path');
 const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'da-end-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));fs.mkdirSync(path.join(dir,'history'));
 for(const [reward,result] of [['succeeded','failed'],['failed','failed'],['succeeded','succeeded'],['succeeded','success']]){
  const f=fixture(t),alerts=[];f.q.on('daily-failed',r=>alerts.push(r.game));
  f.q.enqueue(['endfield']);await settle();
  const r=f.q.run;r.config.path=path.join(dir,'MaaEnd.exe');r.triggerEvidence={instanceId:'test'};
  f.api.readNewLogs=()=>JSON.stringify({time:new Date().toISOString(),message:'Tasker.Task.Failed'});
  fs.writeFileSync(path.join(dir,'history/test.json'),JSON.stringify([{startedAt:r.started,endedAt:new Date().toISOString(),result,tasks:[
    {name:'日常奖励领取',status:reward},{name:'基质刷取',status:result==='failed'?'failed':'succeeded'},{name:'关闭游戏',status:'succeeded'}
  ]}]));
  await complete(f,'endfield');
  if(reward==='succeeded'){assert.equal(r.status,'success');if(result==='failed')assert.match(r.taskWarning,/基质刷取/);else assert.ok(!r.taskWarning);assert.deepEqual(alerts,[]);}
  else {assert.equal(r.status,'failed');assert.deepEqual(alerts,['endfield']);}
 }
});

test('各助手取得启动回执后只通知一次，接管已有任务不重复通知',async t=>{
 for(const game of ['genshin','starrail','endfield','arknights','custom','existing']){
  const f=fixture(t),events=[];
  if(game==='custom'){
   f.state.games.push({...f.state.games[0],id:game,custom:true});
   f.api.launch=async()=>({pid:1,exited:new Promise(()=>{})});
  }
  if(game==='existing')f.api.trigger=async()=>({clicked:true,alreadyRunning:true});
  f.q.on('daily-started',r=>events.push(r.game));
  f.q.enqueue([game==='existing'?'endfield':game]);
  assert.deepEqual(events,[]);
  await settle();
  await f.q.poll(f.q.run.id);
  assert.deepEqual(events,game==='existing'?[]:[game]);
 }
});
test('MaaEnd 当前实例仍在执行时，窗口缺失或截图失败不报十分钟未确认',async t=>{
 const f=fixture(t);
 f.api.trigger=async()=>({clicked:true,instanceId:'current'});
 f.q.enqueue(['endfield']);await settle();
 const r=f.q.run,ctx=f.q.contexts.get(r.id),calls=[];
 r.started=new Date(Date.now()-700000).toISOString();
 f.api.hasActiveTask=async(c,id)=>{calls.push(id);return true;};
 await f.q.watchRun(r,ctx);
 assert.ok(!r.failureReason);
 r.gameSeen=true;ctx.lastActivity=0;
 await f.q.watchRun(r,ctx);
 assert.deepEqual(calls,['current','current']);
 assert.ok(!r.failureReason);
 f.api.hasActiveTask=async()=>false;
 ctx.lastActivity=Date.now()-700000;
 await f.q.watchRun(r,ctx);
 assert.match(r.failureReason,/10 分钟/);
});

test('锁屏只放行 MAA，解锁后恢复前台且不重复',async t=>{
 const f=fixture(t);f.q.screenLocked=true;f.q.enqueue(['genshin','arknights','endfield']);await settle();
 assert.deepEqual(f.launched,['arknights']);
 f.q.screenLocked=false;f.q.pump();f.q.pump();await settle();
 assert.deepEqual(f.launched,['arknights','genshin']);
});

test('MaaEnd 服务中断且进程消失时区分游戏未知与助手退出，不假定权限不足',async t=>{
 const {processRuntime}=require('../electron/adapters-v2.cjs');
 const {explain}=require('../electron/failure-report.cjs');
 const f=fixture(t),alerts=[];
 f.q.on('daily-failed',r=>alerts.push(explain(r)));
 f.api.trigger=async()=>({clicked:true,instanceId:'current'});
 f.q.enqueue(['endfield']);await settle();
 const r=f.q.run;
 Object.assign(r.config,{path:'MaaEnd.exe',gamePath:'Endfield.exe'});
 const protectedGame={Name:'Endfield.exe',ExecutablePath:null};
 const runtime=rows=>processRuntime(r.config,r.config.gamePath,rows);
 const live=runtime([protectedGame,{Name:'MaaEnd.exe',ExecutablePath:null}]);
 assert.ok(!live.assistantExited);assert.equal(live.known,false);
 assert.doesNotMatch(live.reason,/权限不足/);
 f.runtime.endfield=runtime([protectedGame]);
 await f.q.poll(r.id);assert.equal(alerts.length,0);
 f.runtime.endfield=live;await f.q.poll(r.id);
 f.runtime.endfield=runtime([protectedGame]);await f.q.poll(r.id);assert.equal(alerts.length,0);
 await f.q.poll(r.id);
 assert.equal(r.status,'unknown');assert.match(r.error,/MaaEnd 提前退出.*无法确认/);
 assert.equal(alerts.length,1);assert.match(alerts[0],/MaaEnd 提前退出/);
 assert.equal(f.closed.length,0);assert.equal(f.state.confirmations.length,0);
});

test('MaaEnd 回执后闪退且游戏也退出，不能确认日常完成',async t=>{
 const f=fixture(t);
 f.api.trigger=async()=>({clicked:true,instanceId:'current'});
 f.q.enqueue(['endfield']);await settle();
 const r=f.q.run;
 f.runtime.endfield={known:true,present:true};await f.q.poll(r.id);
 f.runtime.endfield={known:true,present:false,assistantExited:true};
 await f.q.poll(r.id);await f.q.poll(r.id);
 assert.equal(r.status,'failed');assert.match(r.error,/提前退出/);
 assert.equal(f.state.confirmations.length,0);assert.deepEqual(f.closed,[]);
});

test('MaaEnd 闪退后重试收尾不能把缺少本轮记录的日常标为完成',async t=>{
 const f=fixture(t);
 f.q.enqueue(['endfield']);await settle();
 const r=f.q.run;
 r.gameSeen=true;r.gameExitAt=new Date().toISOString();r.triggerEvidence={instanceId:'current'};
 f.q.unknown('重启核对',r.id,true);
 f.runtime.endfield={known:true,present:false,assistantExited:true};
 await f.q.retryCleanup(r.id);
 assert.equal(r.status,'failed');assert.equal(f.state.confirmations.length,0);
});

test('喵办退出后忽略仍在等待关闭助手的回调，避免再写已关闭的数据库',async t=>{
 const f=fixture(t);
 f.q.enqueue(['endfield']);await settle();
 const r=f.q.run;
 let resolve;
 f.api.closeAssistant=()=>new Promise(done=>{resolve=done;});
 const pending=f.q.completeAfterExit(r);
 f.q.dispose();
 let writes=0;f.store.save=()=>{writes++};
 resolve({closed:true});await pending;
 assert.equal(writes,0);assert.equal(f.state.confirmations.length,0);
});
