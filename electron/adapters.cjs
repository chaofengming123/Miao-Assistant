const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {execFile,spawn}=require('node:child_process');
const {promisify}=require('node:util');
const exec=promisify(execFile);
const ps=async(script)=> (await exec('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],{windowsHide:true,maxBuffer:2*1024*1024,timeout:15000,encoding:'utf8'})).stdout.replace(/^\uFEFF/,'').trim();
const quote=s=>"'"+s.replace(/'/g,"''")+"'";
const jsonFile=file=>{try{return JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));}catch{return null;}};
function fingerprint(file){const stat=fs.statSync(file);return crypto.createHash('sha256').update(`${file}|${stat.size}|${stat.mtimeMs}`).digest('hex');}
function assistantShortcutPath(name,file){
  if(name==='MaaEnd'&&path.win32.basename(file).toLowerCase()==='miao.maaendlauncher.exe'){
    return path.win32.join(path.win32.dirname(file),'MaaEnd.exe');
  }
  return file;
}
async function discover() {
  const script=`[Console]::OutputEncoding=[Text.Encoding]::UTF8; $d=[Environment]::GetFolderPath('Desktop'); $w=New-Object -ComObject WScript.Shell; $r=@(); if(Test-Path -LiteralPath $d){Get-ChildItem -LiteralPath $d -Filter '*.lnk' -File -Depth 2 | ForEach-Object {$s=$w.CreateShortcut($_.FullName); $r+=@{name=$_.BaseName;path=$s.TargetPath}}}; ConvertTo-Json -InputObject @($r) -Compress`;
  const shortcuts=JSON.parse(await ps(script)||'[]');
  return ['BetterGI','MAA','March7th','MaaEnd'].map((name,i)=>({id:['genshin','arknights','starrail','endfield'][i],path:assistantShortcutPath(name,shortcuts.find(s=>s.name.toLowerCase()===name.toLowerCase())?.path||'')}));
}
async function inspect(config) {
  const result={at:new Date().toISOString(),exists:false,version:'',profileOptions:[],notes:[],issues:[],capabilities:{launch:false,result:false,stop:false,open:true},fingerprint:''};
  if(!config.path||!fs.existsSync(config.path)){result.issues.push('助手文件不存在，请重新选择可执行文件');return result;}
  if(!/\.exe$/i.test(config.path)){result.issues.push('请选择助手 .exe 文件');return result;}
  result.exists=true; result.fingerprint=fingerprint(config.path);
  const dir=path.dirname(config.path);
  try {result.version=await ps(`(Get-Item -LiteralPath ${quote(config.path)}).VersionInfo.ProductVersion`);}catch{}
  if(config.id==='genshin') {
    const data=jsonFile(path.join(dir,'User/config.json'));
    result.version=data?.commonConfig?.runForVersion||result.version;
    result.profileOptions=fs.existsSync(path.join(dir,'User/OneDragon'))?fs.readdirSync(path.join(dir,'User/OneDragon')).filter(f=>f.endsWith('.json')).map(f=>f.slice(0,-5)):[];
    result.currentProfile=data?.selectedOneDragonFlowConfigName||'';
    result.capabilities.launch=true;
    result.notes.push('使用官方 startOneDragon 参数，执行已有一条龙方案。','结束由本次新增日志或人工核对确认；不根据进程退出判定成功。','自动停止接口尚未验证，停止时需在 BetterGI 中操作。');
    if(data?.nextScheduledTask?.length)result.issues.push('助手存在定时任务，运行前需核对冲突');
    const p=config.profile||result.currentProfile;
    if(p&&!result.profileOptions.includes(p))result.issues.push('绑定的一条龙方案不存在');
    if(p){const plan=jsonFile(path.join(dir,'User/OneDragon',`${p}.json`));result.planSummary=plan?Object.keys(plan):[];if(plan?.CompletionAction&&!['None','无','无操作','不进行任何操作',0].includes(plan.CompletionAction))result.notes.push('一条龙完成后动作：'+plan.CompletionAction+'；请在原助手核对，避免影响队列。');}
  } else if(config.id==='starrail') {
    const cli=path.join(dir,'m7a.exe');
    if(fs.existsSync(cli)) {
      try {
        const {stdout}=await exec(cli,['--status'],{cwd:dir,windowsHide:true,timeout:20000,maxBuffer:2*1024*1024});
        const info=JSON.parse(stdout.trim());
        result.version=info.version||result.version;
        result.runtime={first_run_completed:info.first_run_completed,game_path_exists:info.game_path_exists,cloud_game_enable:info.cloud_game_enable,elevation:info.elevation,active_run:info.active_run?{id:info.active_run.id,status:info.active_run.status}:null};
        result.capabilities={open:true,launch:true,result:true,stop:true};
        if(info.active_run)result.issues.push('三月七已有任务正在执行');
        if(info.first_run_completed===false)result.issues.push('请先在三月七界面完成首次使用确认');
        if(info.game_path_exists===false&&!info.cloud_game_enable)result.issues.push('三月七配置的游戏路径无效');
        result.notes.push('通过 m7a 执行已有任务；仅在收到本次结构化运行结果后确认成功。','本次完成后操作固定为 None，沿用原配置中的游戏任务设置。');
      }catch(e){result.issues.push('m7a 状态接口检查失败：'+e.message.slice(0,200));}
    }else result.issues.push('缺少 m7a.exe，当前版本的启动接口尚未验证');
  } else if(config.id==='arknights') {
    const data=jsonFile(path.join(dir,'config/gui.new.json'))||jsonFile(path.join(dir,'config/gui.json'));
    result.currentProfile=data?.Current||'';
    result.profileOptions=Object.keys(data?.Configurations||{});
    const gui=data?.Configurations?.[data?.Current]?.Gui||{};
    result.openAutoRuns=gui.StartUpSettings?.RunDirectly===true;
    result.connection={type:gui.ConnectSettings?.Config,address:gui.ConnectSettings?.Address,startEmulator:gui.StartUpSettings?.StartEmulator,postActions:gui.PostActions};
    const flat=JSON.stringify(gui.ConnectSettings||{});
    result.notes.push('沿用 MAA 当前任务列表与 MuMu 连接配置。','当前启动/停止协议未完成本机执行验证，采用人工协助模式：打开助手、点击开始、结束后确认。');
    if(result.openAutoRuns)result.notes.push('检测到 MAA 已开启启动即运行：打开助手可能直接执行原有任务，务必在队列中安排后再打开。');
    if(gui.PostActions&&gui.PostActions!=='None')result.notes.push('检测到 MAA 完成后动作：'+gui.PostActions+'，请在原助手核对。');
    result.emulatorHints=[...new Set(flat.match(/(?:127\.0\.0\.1:\d+|[^"\n]*MuMu[^"\n]*)/gi)||[])].slice(0,8);
    result.capabilities.launch=false;
  } else {
    const iface=jsonFile(path.join(dir,'interface.json'));
    result.version=iface?.version||result.version;
    result.notes.push('PC 控制方式；沿用 MaaEnd 已有方案。','未验证当前 MXU 的启动和结束协议，采用人工协助模式，不套用其他 MaaFramework 参数。');
  }
  if(!result.version)result.notes.push('程序未提供可读取版本，可在设置中手动记录。');
  if(config.verifiedFingerprint&&config.verifiedFingerprint!==result.fingerprint)result.issues.push('助手文件已变更，请重新核对接入能力');
  return result;
}
async function conflictingProcesses(configs) {
  const paths=configs.filter(c=>c.path).flatMap(c=>c.id==='starrail'?[path.join(path.dirname(c.path),'March7th Assistant.exe'),path.join(path.dirname(c.path),'m7a.exe')]:[c.path]);
  if(!paths.length)return [];
  const output=await ps(`[Console]::OutputEncoding=[Text.Encoding]::UTF8; $targets=@(${paths.map(quote).join(',')}); $r=@(Get-CimInstance Win32_Process | Where-Object {$_.ExecutablePath -and $targets -contains $_.ExecutablePath} | Select-Object ProcessId,Name); ConvertTo-Json -InputObject @($r) -Compress`);
  return JSON.parse(output||'[]');
}
function logFiles(config){const dir=path.dirname(config.path);const sub=config.id==='genshin'?'log':config.id==='arknights'?'debug':config.id==='endfield'?'debug':config.id==='starrail'&&fs.existsSync(path.join(dir,'userdata','logs'))?'userdata/logs':'logs';const folder=path.join(dir,sub);if(!fs.existsSync(folder))return [];const names=config.id==='arknights'?['gui.bak.log','gui.log'].filter(name=>fs.existsSync(path.join(folder,name))):fs.readdirSync(folder).filter(n=>n.endsWith('.log'));return names.map(n=>path.join(folder,n));}
function logOffsets(config) {
  return Object.fromEntries(logFiles(config).map(file => {
    const {size, birthtimeMs} = fs.statSync(file);
    return [file, config.id === 'arknights' ? {offset:size, birthtimeMs} : size];
  }));
}
function readNewLogs(config, offsets) {
  const chunks = [];
  for (const file of logFiles(config)) {
    let fd;
    try { fd = fs.openSync(file, 'r'); }
    catch (error) { if (error.code === 'ENOENT') continue; throw error; }
    try {
      const {size, birthtimeMs} = fs.fstatSync(fd);
      const previous = offsets[file];
      let offset = previous && typeof previous === 'object'
        ? (previous.birthtimeMs === birthtimeMs ? previous.offset : 0)
        : (previous || 0);
      if (size < offset) offset = 0;
      if (size === offset) continue;
      const buffer = Buffer.allocUnsafe(Math.min(size - offset, 256 * 1024));
      let length = fs.readSync(fd, buffer, 0, buffer.length, offset);
      if (config.id === 'arknights') {
        // Advance through full lines so a split UTF-8 message is read again on the next poll.
        const lastLineEnd = buffer.subarray(0, length).lastIndexOf(10);
        if (lastLineEnd >= 0) length = lastLineEnd + 1;
        else if (length < 256 * 1024) continue;
        offsets[file] = {offset: offset + length, birthtimeMs};
      } else {
        offsets[file] = offset + length;
      }
      chunks.push(buffer.toString('utf8', 0, length));
    } finally {
      fs.closeSync(fd);
    }
  }
  return chunks.join('\n');
}
function launch(config){const dir=path.dirname(config.path);if(config.id==='starrail')return spawn(path.join(dir,'m7a.exe'),[config.profile||'main','--after-finish','None','--non-interactive','--json'],{cwd:dir,windowsHide:true,shell:false,stdio:['ignore','pipe','pipe']});if(config.id==='genshin')return spawn(config.path,['startOneDragon',...(config.profile?[config.profile]:[])],{cwd:dir,windowsHide:true,shell:false,stdio:['ignore','pipe','pipe']});throw new Error('此助手需要在原界面点击开始');}
async function stop(config){if(config.id!=='starrail')throw new Error('此助手的自动停止能力尚未验证，请在助手内停止后确认。');return exec(path.join(path.dirname(config.path),'m7a.exe'),['--control','current','stop','--json'],{cwd:path.dirname(config.path),windowsHide:true,timeout:15000});}
async function queryActive(config){if(config.id!=='starrail')return null;const dir=path.dirname(config.path);const {stdout}=await exec(path.join(dir,'m7a.exe'),['--status'],{cwd:dir,windowsHide:true,timeout:12000,maxBuffer:2*1024*1024});return JSON.parse(stdout).active_run;}
module.exports={inspect,discover,assistantShortcutPath,conflictingProcesses,logOffsets,readNewLogs,launch,stop,queryActive};
