const {test}=require('node:test'),assert=require('node:assert/strict');const {March7thControl}=require('../electron/march7th-control.cjs');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const c={path:'D:/assistant/March7th Launcher.exe'};
test('缺少状态的控制或中间记录不会遮住真正的完整运行回执', async () => {
  let rows = [];
  const control = new March7thControl({readRuns:()=>rows,processes:async()=>[],clock:()=>10000});
  await control.prepare(c);
  const fields = {run_id:'fresh', task:'main', invoker:'gui', started_at:new Date(10000).toISOString()};
  rows = [{...fields}, {...fields, status:'running'}];
  assert.equal((await control.confirm(c)).runId, 'fresh');
});
test('仅接收本轮图形应用完整运行回执，忽略历史及命令行记录',async()=>{let clock=10000,rows=[{run_id:'old',task:'main',invoker:'gui',status:'success',started_at:new Date(9000).toISOString()}];const control=new March7thControl({readRuns:()=>rows,processes:async()=>[],clock:()=>clock,sleep:async()=>{clock+=700;rows.push({run_id:'cli',task:'main',invoker:'entry',status:'running',started_at:new Date(clock).toISOString()},{run_id:'gui-new',task:'main',invoker:'gui',status:'running',started_at:new Date(clock).toISOString()});}});await control.prepare(c);const result=await control.confirm(c);assert.equal(result.runId,'gui-new');assert.equal(result.clicked,true);});
test('已有图形完整运行时复用任务，其他任务运行时拒绝重复启动', async () => {
  const record = {run_id:'existing', task:'main', invoker:'gui', status:'running', pid:12, pid_create_time:10};
  const worker = {ProcessId:12, ExecutablePath:'D:/assistant/March7th Assistant.exe', CreationTimeMs:10000};
  const control = new March7thControl({readRuns:() => [record], processes:async () => [worker]});
  assert.equal((await control.prepare(c)).reused, true);
  assert.equal((await control.confirm(c)).alreadyRunning, true);
  record.task = 'daily';
  await assert.rejects(control.prepare(c), /其他任务/);
  worker.CreationTimeMs = 30000;
  await assert.rejects(control.prepare(c), /无法核对对应的运行记录/);
});
test('遗留的运行记录和已被其他程序使用的进程编号不会跳过启动', async () => {
  const old = {run_id:'old', task:'main', invoker:'gui', status:'running', pid:48888, pid_create_time:10};
  const control = new March7thControl({
    readRuns:() => [old],
    processes:async () => [{ProcessId:48888, ExecutablePath:'C:/Windows/explorer.exe', CreationTimeMs:30000}]
  });
  assert.equal(await control.prepare(c), null);
});
test('没有图形任务回执或回执失败时不误报启动成功',async()=>{let clock=10000;const control=new March7thControl({readRuns:()=>[],processes:async()=>[],clock:()=>clock,sleep:async()=>{clock+=1000;},timeout:1000});await control.prepare(c);await assert.rejects(control.confirm(c),/未返回/);control.readRuns=()=>[{run_id:'fail',task:'main',invoker:'gui',status:'failed',started_at:new Date(clock).toISOString(),error:'game missing'}];await assert.rejects(control.confirm(c),/game missing/);});
test('三月七从新版 userdata 日志确认完整运行，也支持助手报告的自定义日志目录',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'desk-march-runs-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const exe=path.join(root,'March7th Launcher.exe'),dir=path.join(root,'userdata','logs','runs');
 fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(root,'userdata','config.yaml'),'');
 const control=new March7thControl({processes:async()=>[],clock:()=>10000});
 for(const [i,folder] of [dir,path.join(root,'custom-logs')].entries()){
  fs.mkdirSync(folder,{recursive:true});
  const config={path:exe,...(i?{march7thRunsDir:folder}:{})};
  await control.prepare(config);
  const run={run_id:'fresh-'+i,task:'main',invoker:'gui',status:'running',started_at:new Date(10000).toISOString()};
  fs.writeFileSync(path.join(folder,run.run_id+'.json'),JSON.stringify(run));
  assert.equal((await control.confirm(config)).runId,run.run_id);
 }
});
