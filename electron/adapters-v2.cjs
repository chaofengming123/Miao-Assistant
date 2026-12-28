const {maaLaunchEnv,maaEndLaunchEnv}=require('./maa-launch.cjs');
const {validateLaunch,launchCustom}=require('./custom-assistants.cjs');
const base=require('./adapters.cjs'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {execFile}=require('node:child_process'),{promisify}=require('node:util');const exec=promisify(execFile);
const {March7thControl,march7thConfigPath,march7thStatus}=require('./march7th-control.cjs');
let maaEndControl=null,executionSession=null;
const setExecutionSession=id=>{executionSession=id;cache.at=0;};
const setMaaEndControl=controller=>{maaEndControl=controller;};
const ps=async(s,timeout=20000,env=process.env)=>(await exec('powershell.exe',['-NoProfile','-NonInteractive','-Command',s],{windowsHide:true,maxBuffer:3*1024*1024,timeout,env,encoding:'utf8'})).stdout.replace(/^\uFEFF/,'').trim();
const quote=s=>"'"+String(s).replace(/'/g,"''")+"'";
const jsonFile=f=>{try{return JSON.parse(fs.readFileSync(f,'utf8').replace(/^\uFEFF/,''));}catch{return null;}};
const fingerprint=file=>{const s=fs.statSync(file);return crypto.createHash('sha256').update(`${file}|${s.size}|${s.mtimeMs}`).digest('hex');};
function yamlValue(file,key){try{const line=fs.readFileSync(file,'utf8').split(/\r?\n/).find(l=>l.startsWith(key+':'));return line?.slice(key.length+1).split(/\s+#/)[0].trim().replace(/^["']|["']$/g,'')||'';}catch{return '';}}
function localConfig(c){if(c.custom)return {};const dir=path.dirname(c.path);if(c.id==='genshin'){const d=jsonFile(path.join(dir,'User/config.json'));return {gamePath:d?.genshinStartConfig?.installPath||c.gamePath,profile:d?.selectedOneDragonFlowConfigName||'',version:d?.commonConfig?.runForVersion};}if(c.id==='starrail')return {gamePath:yamlValue(march7thConfigPath(c.path),'game_path')||c.gamePath,profile:'完整运行'};
 if(c.id==='arknights'){const data=jsonFile(path.join(dir,'config/gui.new.json'))||jsonFile(path.join(dir,'config/gui.json')),profile=c.profile||data?.Current,gui=data?.Configurations?.[profile]?.Gui||{};return {data,gui,profile,adbPath:gui.ConnectSettings?.AdbPath,adbAddress:gui.ConnectSettings?.Address,packageName:gui.RuntimeSettings?.ClientType==='Bilibili'?'com.hypergryph.arknights.bilibili':'com.hypergryph.arknights'};}
 const data=jsonFile(path.join(dir,'config/mxu-MaaEnd.json'));return {data,profile:data?.instances?.find(i=>i.id===data.lastActiveInstanceId)?.name||'',gamePath:c.gamePath||''};}
async function inspect(c){const r={at:new Date().toISOString(),exists:false,version:'',profileOptions:[],notes:[],issues:[],capabilities:{launch:false,result:true,stop:false,open:true},fingerprint:''};if(!c.path||!fs.existsSync(c.path)||!/\.exe$/i.test(c.path)){r.issues.push('助手程序不存在，请选择正确的 .exe 文件');return r;}r.exists=true;r.fingerprint=fingerprint(c.path);const dir=path.dirname(c.path),local=localConfig(c);try{await checkSessionConflicts(c,local);}catch(error){r.issues.push(error.message);return r;}r.gamePath=local.gamePath||c.gamePath||'';r.currentProfile=local.profile;r.capabilities.launch=true;
 if(c.custom){
  try{validateLaunch(c);}catch(error){r.issues.push(error.message);r.capabilities.launch=false;}
  r.capabilities.result=c.completion==='exitCode';
  r.notes.push(r.capabilities.result?'助手进程退出码为 0 才确认日常完成。':'启动后请在队列中核对结果并释放任务。');
  return r;
 }
 try{r.version=await ps(`(Get-Item -LiteralPath ${quote(c.path)}).VersionInfo.ProductVersion`);}catch{}
 if(c.id==='genshin'){r.version=r.version||local.version;r.profileOptions=fs.existsSync(path.join(dir,'User/OneDragon'))?fs.readdirSync(path.join(dir,'User/OneDragon')).filter(f=>f.endsWith('.json')).map(f=>f.slice(0,-5)):[];if(c.profile&&!r.profileOptions.includes(c.profile))r.issues.push('绑定的一条龙方案不存在');r.notes.push('通过官方入口启动原有一条龙方案。');}
 if(c.id==='starrail'){try{const status=await march7thStatus(c.path);r.version=status.version||r.version;r.march7thConfigFile=march7thConfigPath(c.path,status.config_file);if(typeof status.runs_dir==='string'&&path.isAbsolute(status.runs_dir))r.march7thRunsDir=status.runs_dir;r.gamePath=c.gamePath||status.game_path||r.gamePath;if(status.first_run_completed===false)r.issues.push('请先在三月七图形应用中完成首次使用确认');}catch{}if(['m7a.exe','march7th assistant.exe'].includes(path.basename(c.path).toLowerCase()))r.issues.push('请将三月七程序选择为同目录的 March7th Launcher.exe 图形应用');r.currentProfile='完整运行';r.profileOptions=['完整运行'];r.notes.push('打开 March7th Launcher 图形应用并传入完整运行任务，读取本轮任务记录确认已启动。');}
 if(c.id==='arknights'){r.openAutoRuns=local.gui.StartUpSettings?.RunDirectly===true;r.connection={type:local.gui.ConnectSettings?.Config,address:local.adbAddress,startEmulator:local.gui.StartUpSettings?.StartEmulator,postActions:local.gui.PostActions};r.emulatorHints=[local.gui.ConnectSettings?.Config,local.adbAddress].filter(Boolean);r.profileOptions=Object.keys(local.data?.Configurations||{});if(!r.openAutoRuns)r.issues.push('MAA 未开启启动后自动执行，请在 MAA 开启后重新检查');r.adbPath=local.adbPath;r.adbAddress=local.adbAddress;r.packageName=c.packageName||local.packageName;r.notes.push('打开 MAA 后沿用启动设置。明日方舟以 MAA 本轮日志确认完成，MuMu 沿用原配置。');}
 if(c.id==='endfield'){r.version=jsonFile(path.join(dir,'interface.json'))?.version||r.version;r.profileOptions=local.data?.instances?.map(i=>i.name)||[];r.notes.push('通过 MaaEnd 已开启的本机控制服务触发当前实例“开始任务”，不再依赖桌面按钮查找。');}
 if(c.id!=='arknights'&&(!r.gamePath||!fs.existsSync(r.gamePath)))r.issues.push('尚未找到游戏程序，请在设置中填写游戏 .exe 的完整路径');if(c.id!=='arknights')r.notes.push('完成规则：本轮先观察到游戏运行，再确认退出，关闭对应助手并标记今日完成。','未找到开始按钮、权限不足或退出信息不可读时，保留待处理状态。');if(c.verifiedFingerprint&&c.verifiedFingerprint!==r.fingerprint)r.notes.push('助手文件已更新，本次已重新检查当前配置。');return r;}
const march7th=new March7thControl({processes:()=>processes(true)});
let cache={at:0,rows:[]};
async function allProcesses(fresh=false){if(!fresh&&Date.now()-cache.at<1000)return cache.rows;const out=await ps(`[Console]::OutputEncoding=[Text.Encoding]::UTF8;$r=@(Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,ExecutablePath,SessionId,@{n="CreationTimeMs";e={([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds()}});ConvertTo-Json -InputObject @($r) -Compress`);cache={at:Date.now(),rows:JSON.parse(out||'[]')};return cache.rows;}
async function processes(fresh=false){const rows=await allProcesses(fresh);return executionSession===null?rows:rows.filter(p=>p.SessionId===executionSession);}
async function checkSessionConflicts(c,local){
 if(executionSession===null)return;
 local??=localConfig(c);
 const paths=[c.path,c.gamePath||local.gamePath].filter(Boolean).map(p=>p.toLowerCase());
 if(c.id==='starrail')paths.push(path.join(path.dirname(c.path),'March7th Assistant.exe').toLowerCase());
 const names=paths.map(p=>path.basename(p));
 const instances=await allProcesses(true);
 if(instances.some(p=>p.SessionId!==0&&p.SessionId!==executionSession&&(p.ExecutablePath?paths.includes(p.ExecutablePath.toLowerCase()):names.includes(p.Name?.toLowerCase())))){
  throw new Error('此助手或游戏已在其他 Windows 会话运行，请结束该实例后再试。');
 }
}
async function conflictingProcesses(configs){const rows=await processes(),conflicts=[];for(const c of configs){if(!c.path)continue;if(c.custom){if(assistantPresent(c,rows))conflicts.push(c);continue;}const matches=rows.filter(p=>String(p.ExecutablePath||'').toLowerCase()===c.path.toLowerCase());if(!matches.length)continue;const runtime=await queryRuntime(c);if(!runtime.known||runtime.present)conflicts.push(...matches);}return conflicts;}
async function launch(c){await checkSessionConflicts(c);
 if(c.custom){
  if(assistantPresent(c,await processes()))throw new Error('该助手已打开，请先退出，避免重复执行');
  cache.at=0;
  return launchCustom(c);
 }
 if(c.id==='starrail'){const reused=await march7th.prepare(c);if(reused)return reused;}if(c.id==='endfield'&&maaEndControl&&await maaEndControl.available(c))return {reused:true};const args=c.id==='starrail'?['main']:c.id==='genshin'?['startOneDragon',...(c.profile?[c.profile]:[])]:c.id==='arknights'&&c.profile?['--config',c.profile]:[];const part=args.length?' -ArgumentList @('+args.map(a=>quote('"'+a.replace(/"/g,'')+'"')).join(',')+')':'';
 const env=c.id==='endfield'?maaEndLaunchEnv(c.path):c.id==='arknights'?maaLaunchEnv(localConfig(c).gui):process.env;
 const out=await ps(`$ErrorActionPreference='Stop';$p=Start-Process -FilePath ${quote(c.path)} -WorkingDirectory ${quote(path.dirname(c.path))}${part} -PassThru;@{pid=$p.Id}|ConvertTo-Json -Compress`,60000,env);cache.at=0;return JSON.parse(out||'{}');}
async function trigger(c){if(c.id==='starrail')return march7th.confirm(c);if(c.id==='endfield'){if(!maaEndControl)throw new Error('MaaEnd 本机控制器未初始化');return maaEndControl.start(c);}return {clicked:true,automatic:true};}
async function queryRuntime(c){if(c.id==='endfield'&&maaEndControl){try{return await maaEndControl.runtime(c);}catch{}}const local=localConfig(c);if(c.id==='arknights'){const adb=local.adbPath,address=local.adbAddress,pkg=c.packageName||local.packageName;if(!adb||!address||!fs.existsSync(adb))return {known:false,reason:'ADB 连接设置无效'};try{const st=await exec(adb,['-s',address,'get-state'],{windowsHide:true,timeout:5000});if(st.stdout.trim()!=='device')return {known:false,reason:'模拟器未连接'};try{const r=await exec(adb,['-s',address,'shell','pidof',pkg],{windowsHide:true,timeout:5000});return {known:true,present:!!r.stdout.trim(),pids:r.stdout.trim().split(/\s+/).filter(Boolean)};}catch(e){if(e.code===1&&!e.stderr?.trim())return {known:true,present:false,pids:[]};return {known:false,reason:'无法读取游戏进程'};}}catch{return {known:false,reason:'MuMu 未连接，等待 MAA 启动并连接模拟器'};}}
 const target=c.gamePath||local.gamePath;if(!target)return {known:false,reason:'游戏程序路径为空'};
 return processRuntime(c,target,await processes());
}
function processRuntime(c,target,rows){
 const matches=rows.filter(p=>String(p.ExecutablePath||'').toLowerCase()===target.toLowerCase());
 const unreadable=rows.some(p=>p.Name?.toLowerCase()===path.basename(target).toLowerCase()&&!p.ExecutablePath);
 const result=unreadable&&!matches.length
   ? {known:false,reason:'无法读取游戏进程路径，等待确认游戏状态'}
   : {known:true,present:matches.length>0,pids:matches.map(p=>p.ProcessId)};
 // A protected game can outlive the MaaEnd web service. Missing path data
 // alone confirms neither a permissions failure nor that the game exited.
 if(c.id==='endfield'&&!assistantPresent(c,rows)){
  result.assistantExited=true;
  result.reason='未检测到 MaaEnd 进程，正在核对本轮结果';
 }
 return result;
}
async function closeAssistant(c){const rows=await processes();const names=[path.basename(c.path).toLowerCase(),...(c.id==='starrail'?['march7th assistant.exe']:[])];if(rows.some(p=>names.includes(p.Name?.toLowerCase())&&!p.ExecutablePath))throw new Error('权限不足，无法确认或关闭助手；请使用与助手一致的权限运行管理台');const dir=path.dirname(c.path),paths=[c.path,...(c.id==='starrail'?[path.join(dir,'March7th Assistant.exe')]:[])];const isTarget=executionSession===null?'$targets -contains $_.Path':'$_.SessionId -eq '+executionSession+' -and $targets -contains $_.Path';const out=await ps(`$ErrorActionPreference='Stop';$targets=@(${paths.map(quote).join(',')});$ps=@(Get-Process | Where-Object {try{${isTarget}}catch{$false}});foreach($p in $ps){$null=$p.CloseMainWindow()};Start-Sleep -Milliseconds 1200;$left=@(Get-Process | Where-Object {try{${isTarget}}catch{$false}});foreach($p in $left){Stop-Process -Id $p.Id -ErrorAction Stop};@{closed=$true;count=$ps.Count}|ConvertTo-Json -Compress`);cache.at=0;if(c.id==='endfield')maaEndControl?.release(c);return JSON.parse(out);}
async function stop(){throw new Error('请在原助手中停止；管理台不会将停止请求当作完成。');}
function assistantPresent(c,rows){return rows.some(p=>String(p.ExecutablePath||'').toLowerCase()===c.path.toLowerCase()||(!p.ExecutablePath&&p.Name?.toLowerCase()===path.basename(c.path).toLowerCase()));}
async function assistantRunning(c,fresh=false){if(c.custom)return assistantPresent(c,await processes(fresh));const dir=path.dirname(c.path).toLowerCase()+path.sep,names=[path.basename(c.path).toLowerCase(),...(c.id==='starrail'?['march7th assistant.exe','march7th updater.exe','m7a.exe']:[])];return (await processes(fresh)).some(p=>p.ExecutablePath?String(p.ExecutablePath).toLowerCase().startsWith(dir):names.includes(p.Name?.toLowerCase()));}
async function hasActiveTask(c,instanceId){if(c.id==="endfield"&&instanceId)return maaEndControl.hasActiveTask(c,instanceId);if(c.id!=='endfield')return false;if(!assistantPresent(c,await processes()))return false;return maaEndControl.hasActiveTask(c);}
module.exports={...base,inspect,localConfig,conflictingProcesses,processes,launch,trigger,queryRuntime,processRuntime,closeAssistant,stop,fingerprint,setMaaEndControl,setExecutionSession,assistantPresent,assistantRunning,adoptExisting:c=>maaEndControl.adopt(c),hasActiveTask,release:c=>{if(c.id==='starrail')march7th.release(c);if(c.id==='endfield')maaEndControl?.release(c);}};
