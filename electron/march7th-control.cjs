const fs=require('node:fs'),path=require('node:path');
const exec=require('node:util').promisify(require('node:child_process').execFile);
async function march7thStatus(exe){
 const dir=path.dirname(exe),cli=path.join(dir,'m7a.exe');
 if(!fs.existsSync(cli))return null;
 const {stdout}=await exec(cli,['--status'],{cwd:dir,windowsHide:true,timeout:20000,maxBuffer:1024*1024});
 return JSON.parse(stdout.replace(/^\uFEFF/,''));
}
function march7thConfigPath(exe, reportedPath){
 const root=path.dirname(exe);
 const migrated=path.join(root,'userdata','config.yaml');
 if(typeof reportedPath==='string'&&path.isAbsolute(reportedPath))return reportedPath;
 return fs.existsSync(migrated)?migrated:path.join(root,'config.yaml');
}
function runs(exe, reportedDir){
 const root=path.dirname(exe),migrated=path.join(root,'userdata','logs','runs');
 const dir=typeof reportedDir==='string'&&path.isAbsolute(reportedDir)?reportedDir:
  fs.existsSync(path.join(root,'userdata','config.yaml'))?migrated:path.join(root,'logs','runs');
 if(!fs.existsSync(dir))return [];
 return fs.readdirSync(dir).filter(n=>n.endsWith('.json')).sort().slice(-30).flatMap(n=>{try{return [JSON.parse(fs.readFileSync(path.join(dir,n),'utf8').replace(/^\uFEFF/,''))];}catch{return [];}});
}
class March7thControl{
 constructor({readRuns=runs,processes,clock=Date.now,sleep=ms=>new Promise(r=>setTimeout(r,ms)),timeout=60000}){Object.assign(this,{readRuns,processes,clock,sleep,timeout});this.requests=new Map();}
 key(c){return path.resolve(c.path).toLowerCase();}
 async prepare(c) {
  const rows = this.readRuns(c.path,c.march7thRunsDir);
  const processes = await this.processes();
  const workerName = 'march7th assistant.exe';
  const workerPath = path.win32.resolve(path.win32.dirname(c.path), workerName).toLowerCase();
  const workers = processes.filter(process => {
   if (process.ExecutablePath) {
    return path.win32.resolve(process.ExecutablePath).toLowerCase() === workerPath;
   }
   return process.Name?.toLowerCase() === workerName;
  });

  const active = rows.find(run => {
   if (run.ended_at || !['running', 'starting'].includes(run.status)) return false;
   const recordedStart = run.pid_create_time
    ? run.pid_create_time * 1000
    : Date.parse(run.started_at);
   return workers.some(process =>
    process.ExecutablePath &&
    process.ProcessId === run.pid &&
    Math.abs(process.CreationTimeMs - recordedStart) < 1000
   );
  });

  if (active) {
   if (active.invoker !== 'gui' || active.task !== 'main') {
    throw new Error('三月七已有其他任务运行，请先处理该任务');
   }
   this.requests.set(this.key(c), {existing: active});
   return {reused: true, pid: active.pid};
  }

  if (workers.length) {
   throw new Error('三月七已有任务进程，但无法核对对应的运行记录，请先查看三月七任务状态');
  }

  this.requests.set(this.key(c), {at: this.clock(), baseline: new Set(rows.map(run => run.run_id))});
  return null;
 }
 async confirm(c) {
  const request = this.requests.get(this.key(c));
  if (!request) throw new Error('没有本轮三月七图形启动请求');
  const receipt = run => ({
   clicked:true, automatic:true, method:'三月七图形应用任务入口',
   instanceName:'完整运行', runId:run.run_id, alreadyRunning:!!request.existing
  });
  if (request.existing) return receipt(request.existing);
  const deadline = this.clock() + this.timeout;
  do {
   const record = this.readRuns(c.path,c.march7thRunsDir).find(run =>
    run.invoker === 'gui' &&
    run.task === 'main' &&
    ['running','starting','success','failed','stopped','error'].includes(run.status) &&
    !request.baseline.has(run.run_id) &&
    Date.parse(run.started_at) >= request.at - 2000
   );
   if (record) {
    if (['failed','stopped','error'].includes(record.status)) {
     throw new Error('完整运行启动失败：' + (record.error || record.reason || record.status));
    }
    return receipt(record);
   }
   await this.sleep(700);
  } while (this.clock() < deadline);
  throw new Error('三月七图形应用未返回“完整运行”记录，请检查更新窗口、登录提示或首次使用确认；未重复启动任务');
 }
 release(c){this.requests.delete(this.key(c));}
}
module.exports={March7thControl,runs,march7thConfigPath,march7thStatus};
