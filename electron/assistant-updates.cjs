const {pruneDownloads,removeOwned}=require('./maintenance.cjs');
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {execFile}=require('node:child_process'),{promisify}=require('node:util'),{pipeline}=require('node:stream/promises'),{Readable}=require('node:stream');
const exec=promisify(execFile);
const {march7thConfigPath}=require('./march7th-control.cjs');
const REPOS={genshin:'babalae/better-genshin-impact',arknights:'MaaAssistantArknights/MaaAssistantArknights',endfield:'MaaEnd/MaaEnd'};
const MIRROR={genshin:{rid:'BGI'},arknights:{rid:'MAA',os:'windows',arch:'amd64'},starrail:{rid:'March7thAssistant'},endfield:{rid:'MaaEnd',os:'windows',arch:'amd64'}};
const versionParts=s=>String(s||'').replace(/^v/i,'').match(/^(\d+(?:\.\d+)*)(?:[-.]([a-z][\w.-]*))?(?:\+.*)?$/i);
function newer(remote,local){
 const a=versionParts(remote),b=versionParts(local);if(!a||!b)return false;
 const x=a[1].split('.').map(Number),y=b[1].split('.').map(Number);
 for(let i=0;i<Math.max(x.length,y.length);i++){const n=(x[i]||0)-(y[i]||0);if(n)return n>0;}
 if(!a[2]||!b[2])return !!b[2]&&!a[2];const ap=a[2].split(/[.-]/),bp=b[2].split(/[.-]/);
 for(let i=0;i<Math.max(ap.length,bp.length);i++){if(ap[i]===bp[i])continue;if(ap[i]===undefined)return false;if(bp[i]===undefined)return true;const an=/^\d+$/.test(ap[i]),bn=/^\d+$/.test(bp[i]);if(an&&bn)return +ap[i]>+bp[i];if(an!==bn)return !an;return ap[i]>bp[i];}return false;
}
function assetFor(id,assets){const patterns={genshin:/^BetterGI_v.*\.7z$/i,arknights:/^MAA-v.*-win-x64\.zip$/i,starrail:/^March7thAssistant_full\.7z$/i,endfield:/^MaaEnd-win-x86_64-.*\.zip$/i};return assets.find(a=>patterns[id].test(a.name));}
function protectedPath(relative){return /^(?:user|config|settings|logs?|temp|screenshots?|debug|cache)(?:[\\/]|$)/i.test(relative)||/^(?:config\.ya?ml|gui.*\.json|\.env|warp\.json|characters(?:\.partial)?\.json)$/i.test(relative);}
function safeRelative(s){return typeof s==='string'&&!!s&&!path.win32.isAbsolute(s)&&!s.split(/[\\/]/).some(p=>p==='..'||/[. ]$/.test(p))&&!/[\x00-\x1f:]/.test(s);}
function readJson(file){try{return JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));}catch{return {};}}
function yaml(file,key){try{const line=fs.readFileSync(file,'utf8').split(/\r?\n/).find(l=>l.startsWith(key+':'));return line?.slice(key.length+1).split(/\s+#/)[0].trim().replace(/^["']|["']$/g,'')||'';}catch{return '';}}
function mxuCdk(encoded,project){try{const bytes=Buffer.from(encoded,'base64'),key=Buffer.from(project?'MXU-CDK-'+project:'MXU-CDK');for(let i=0;i<bytes.length;i++)bytes[i]^=key[i%key.length];const value=bytes.toString('utf8');return /^[\x21-\x7e]+$/.test(value)?value:'';}catch{return '';}}
function preferences(c,reportedConfig){
 const dir=path.dirname(c.path||'.');
 if(c.id==='arknights'){const update=readJson(path.join(dir,'config/gui.new.json')).Update||readJson(path.join(dir,'config/gui.json')).Update||{};return {cdk:update.MirrorChyanCdk||'',channel:/nightly|alpha/i.test(update.VersionType||'')?'alpha':/beta/i.test(update.VersionType||'')?'beta':'stable'};}
 if(c.id==='starrail'){const file=march7thConfigPath(c.path||'.',reportedConfig);return {cdk:yaml(file,'mirrorchyan_cdk'),channel:yaml(file,'update_prerelease_enable')==='true'?'beta':'stable'};}
 if(c.id==='endfield'){const settings=readJson(path.join(dir,'config/mxu-MaaEnd.json')).settings||{},mirror=settings.mirrorChyan||{};return {cdk:mirror.cdk||mxuCdk(mirror.cdkEncrypted||'',readJson(path.join(dir,'interface.json')).name),channel:['stable','beta','alpha'].includes(settings.updateChannel)?settings.updateChannel:'stable'};}
 return {cdk:'',channel:'stable'};
}
function problem(message){return Object.assign(new Error(message),{code:'UPDATE_SAFE'});}
function downloadUnavailable(message){
 return Object.assign(problem(message),{downloadUnavailable:true});
}
function interruptedTransfer(error){
 const code=error?.cause?.code||error?.code;
 return ['ECONNRESET','ECONNREFUSED','EHOSTUNREACH','ENETUNREACH','ENOTFOUND','EAI_AGAIN','ETIMEDOUT',
   'UND_ERR_SOCKET','UND_ERR_CONNECT_TIMEOUT','UND_ERR_HEADERS_TIMEOUT','UND_ERR_BODY_TIMEOUT'].includes(code)
   || ['TimeoutError','AbortError'].includes(error?.name);
}
function safeError(error){
 // HTTP and child-process exceptions can contain CDKs, signed URLs and arguments.
 if(error?.code==='UPDATE_CANCELLED')return '已取消日常，未启动助手';if(error?.code==='UPDATE_SAFE')return error.message;
 if(error?.code==='ETIMEDOUT'||error?.killed||/timeout|timed out/i.test(error?.name||''))return '更新等待超时，请核对安装窗口后重试';
 return '更新请求或安装失败，请重试';
}
class AssistantUpdates{
 constructor(store,adapters,changed=()=>{},options={}){
  this.store=store;this.api=adapters;this.changed=changed;this.flights=new Map();this.installations=new Set();
  this.root=options.root||path.join(path.dirname(store.logDir),'assistant-updates');this.fetch=options.fetch||fetch;this.run=options.exec||exec;
  this.sleep=options.sleep||(ms=>new Promise(resolve=>setTimeout(resolve,ms)));this.waitMs=options.waitMs??30*60000;this.pollMs=options.pollMs??1500;
  this.extractor=options.extractor||require('7zip-bin').path7za.replace('app.asar'+path.sep,'app.asar.unpacked'+path.sep);store.state.assistantUpdates??={};
  for(const record of Object.values(store.state.assistantUpdates)){delete record.url;delete record.cdk;}
 }
 get installing(){return this.installations.size>0;}
 isBusy(id){return this.flights.has(id)||this.installations.has(id);}
 set(id,value){this.store.state.assistantUpdates[id]={...value,at:new Date().toISOString()};this.store.save();this.changed();}
 guard(allowed){if(!allowed())throw Object.assign(new Error('cancelled'),{code:'UPDATE_CANCELLED'});}
 async ensure(c,allowed=()=>true){
  // A cancelled daily can leave its installer finishing. Never overlap updaters.
  const previous=this.flights.get(c.id);if(previous){try{await previous;}catch{}this.guard(allowed);return this.ensure(c,allowed);}
  const pending=this.prepare(c,allowed);this.flights.set(c.id,pending);
  try{return await pending;}finally{if(this.flights.get(c.id)===pending)this.flights.delete(c.id);}
 }
 async mirror(c,channel,cdk=''){
  const {rid,...platform}=MIRROR[c.id],u=new URL('https://mirrorchyan.com/api/resources/'+rid+'/latest');
  for(const [key,value] of Object.entries({...platform,channel,user_agent:'daily_game_desk'}))u.searchParams.set(key,value);
  // No current_version means a full package, never an incremental overlay.
  if(cdk)u.searchParams.set('cdk',cdk);let response,data;
  try{response=await this.fetch(u,{redirect:'error',signal:AbortSignal.timeout(20000)});data=await response.json();}catch{throw problem('Mirror酱暂时无法连接');}
  if(!response.ok||data.code!==0||!data.data?.version_name)throw problem('Mirror酱暂时不可用'+(Number.isInteger(data.code)?'（'+data.code+'）':''));return data.data;
 }
 async github(c,channel,minimum){
  const response=await this.fetch('https://api.github.com/repos/'+REPOS[c.id]+'/releases?per_page=30',{signal:AbortSignal.timeout(20000),headers:{'User-Agent':'DailyAssistant'}});
  if(!response.ok)throw problem('官方备用更新服务返回 '+response.status);
  const releases=await response.json(),release=releases.filter(r=>!r.draft&&(channel!=='stable'||!r.prerelease)).sort((a,b)=>newer(a.tag_name,b.tag_name)?-1:newer(b.tag_name,a.tag_name)?1:0)[0];
  if(!release||minimum&&newer(minimum,release.tag_name))throw problem('备用源尚未提供已发现的新版');return release;
 }
 async nativeMirror(c){
  if(c.id!=='genshin')return false;
  const updater=path.join(path.dirname(c.path),'BetterGI.update.exe');
  if(!fs.existsSync(updater))return false;
  const target='KachinaInstaller_MirrorChyanCDK_BetterGI';
  try{
   const cmd=path.join(process.env.SystemRoot||'C:/Windows','System32','cmdkey.exe');
   const {stdout}=await this.run(cmd,['/list:'+target],{windowsHide:true,timeout:5000});
   return stdout.split(/\r?\n/).some(line=>line.trimEnd().endsWith(target))?updater:false;
  }catch{return false;}
 }
 async runInstaller(c,file,record,args,allowed){
  await this.assertIdle(c);this.guard(allowed);this.installations.add(c.id);
  this.set(c.id,{...record,status:'installing',message:'正在通过'+record.source+'安装 BetterGI '+record.latest});
  const options={cwd:path.dirname(c.path),windowsHide:true,timeout:this.waitMs,maxBuffer:1024*1024};
  const interactive=args.includes('-I');
  if(interactive){
   const key='WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS';
   options.env={...process.env,[key]:[process.env[key],'--force-renderer-accessibility'].filter(Boolean).join(' ')};
  }
  const installing=this.run(file,args,options);
  // Kachina -I reads the saved MirrorChyan credential but waits on a finish
  // screen. -S does not read that credential. Never pass it on the command line.
  const pid=installing.child?.pid;
  const controller=new AbortController();
  if(interactive&&Number.isSafeInteger(pid)&&pid>0){
   const script=path.join(__dirname,'bgi-finish.ps1').replace('app.asar'+path.sep,'app.asar.unpacked'+path.sep);
   void this.run('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',script,
    '-InstallerPid',String(pid),'-InstallerPath',file,'-AppPath',c.path,'-ExpectedVersion',record.latest],
    {windowsHide:true,signal:controller.signal,timeout:this.waitMs,maxBuffer:8192}).catch(()=>{
     // If UI Automation is unavailable the installer still supports manual completion.
    });
  }
  try{await installing;}finally{controller.abort();}
  const result=await this.waitInstalled(c,record.latest);this.commit(c,result,record);
 }
 async credential(c){
  // BGI shares only the configured March7th MirrorChyan key, never its channel or updater.
  if(c.id==='genshin'){
   const march=this.store.state.games.find(game=>game.id==='starrail');
   return march?.path?preferences(march,march.checked?.march7thConfigFile).cdk:'';
  }
  const value=preferences(c).cdk;
  if(c.id!=='arknights'||!value.startsWith('AQAAANCMnd8B'))return value;
  const script=path.join(__dirname,'read-update-credential.ps1').replace('app.asar'+path.sep,'app.asar.unpacked'+path.sep);
  try{return (await this.run('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',script,'-InstallDir',path.dirname(c.path)],{windowsHide:true,timeout:15000,maxBuffer:8192})).stdout.trim();}catch{return '';}
 }
 async prepare(c,allowed){
  let current,latest='',detected=false,committed=false;
  const mirrorOnly=c.id==='starrail';
  try{
   this.guard(allowed);this.set(c.id,{status:'checking',message:'检查 Mirror酱更新'});
   if(fs.existsSync(path.join(this.root,c.id,'rollback'))){detected=true;throw problem('存在未完成的更新恢复文件，请先核对助手安装目录');}
   const installed=await this.api.inspect(c);
   current=installed.version||c.versionDetected;
   if(!versionParts(current))throw problem('无法确认助手版本，请先检查接入');
   const pref=preferences(c,installed.march7thConfigFile);
   let meta,release;
   try{meta=await this.mirror(c,pref.channel);}catch(error){if(mirrorOnly)throw error;release=await this.github(c,pref.channel);}
   latest=meta?.version_name||release.tag_name;if(!versionParts(latest))throw problem('更新源未提供有效版本号');detected=newer(latest,current);this.guard(allowed);
   if(!detected){pruneDownloads(path.join(this.root,c.id));this.set(c.id,{status:'latest',message:'已是最新版本',current,latest});return;}
   await this.assertIdle(c);this.guard(allowed);let pack;
   const native=await this.nativeMirror(c);
   if(native){
    await this.runInstaller(c,native,{latest,current,source:'Mirror酱'},['-I','--source','mirrorc'],allowed);
    return;
   }
   if(meta){try{
    const cdk=mirrorOnly?pref.cdk:await this.credential(c);
    if(mirrorOnly&&!cdk)throw problem('三月七未设置 Mirror酱 CDK，请在三月七的更新设置中检查后重试');
    const full=await this.mirror(c,pref.channel,cdk);
    if(full.url&&/^[a-f0-9]{64}$/i.test(full.sha256||'')&&full.update_type!=='incremental'&&versionParts(full.version_name)&&!newer(latest,full.version_name)){
     const u=new URL(full.url);if(u.protocol!=='https:'||u.username||u.password)throw problem('Mirror酱下载地址无效');
     latest=full.version_name;pack={url:u.href,digest:full.sha256.toLowerCase(),size:full.filesize,source:'Mirror酱'};
    }
   }catch(error){if(mirrorOnly)throw error;}}
   if(mirrorOnly&&!pack)throw problem('Mirror酱未提供可校验的三月七完整更新包，请稍后重试');
   if(!pack){release??=await this.github(c,pref.channel,latest);if(newer(latest,release.tag_name))throw problem('备用源尚未提供已发现的新版');const a=assetFor(c.id,release.assets||[]);
    if(!a||!/^sha256:[a-f0-9]{64}$/i.test(a.digest||''))throw problem('未找到可校验的官方完整更新包');
    const u=new URL(a.browser_download_url);if(u.origin!=='https://github.com'||!u.pathname.startsWith('/'+REPOS[c.id]+'/releases/download/'))throw problem('更新包来源不匹配');
    latest=release.tag_name;pack={url:u.href,digest:a.digest.slice(7).toLowerCase(),size:a.size,source:'GitHub'};
   }
   this.guard(allowed);const record={latest,current,source:pack.source,digest:pack.digest};
   if(mirrorOnly){
    this.installations.add(c.id);await this.assertIdle(c);this.guard(allowed);
    this.set(c.id,{...record,status:'installing',message:'正在通过'+pack.source+'更新三月七 '+latest});
    const executable=path.join(path.dirname(c.path),'March7th Updater.exe');if(!fs.existsSync(executable))throw problem('未找到三月七自带更新器');
    await this.run(executable,[pack.url,'March7thAssistant_full.7z','--sha256',pack.digest,'--auto'],{cwd:path.dirname(c.path),windowsHide:true,timeout:this.waitMs,maxBuffer:1024*1024});
    const result=await this.waitInstalled(c,latest);this.commit(c,result,record);committed=true;
   }else{
    const file=await this.download(c,pack,record,allowed);this.guard(allowed);await this.assertIdle(c);this.guard(allowed);this.installations.add(c.id);
    const header=Buffer.alloc(8),fd=fs.openSync(file,'r');try{fs.readSync(fd,header);}finally{fs.closeSync(fd);}
    if(header.subarray(0,2).toString()==='MZ'){
     if(c.id!=='genshin')throw problem('不支持该助手的安装包格式');
     await this.runInstaller(c,file,record,['-S','-D',path.dirname(c.path)],allowed);committed=true;
    }else{await this.install(c,{...record,file},allowed);committed=true;}
   }
   // Cleanup failure never rolls back a committed installation.
   try{const base=path.resolve(this.root,c.id);for(const name of fs.existsSync(base)?fs.readdirSync(base):[])if(/^(?:update-|stage$|rollback$)/.test(name))removeOwned(base,path.join(base,name));pruneDownloads(base);}catch{}
  }catch(e){
   if(committed)return;
   if(c.id==='genshin' && (e.downloadUnavailable||interruptedTransfer(e)) && !this.installations.has(c.id) && allowed()){
    const message='BGI 更新下载中断，本轮使用已安装的 '+current+'。';
    this.set(c.id,{status:'deferred',message,current,latest});
    return {message};
   }
   const message=safeError(e);this.set(c.id,{status:e.code==='UPDATE_CANCELLED'?'cancelled':'failed',message,latest:latest||undefined});
   // March7th requires a MirrorChyan check; other assistants keep their offline behavior.
   if(mirrorOnly||detected||e.code==='UPDATE_CANCELLED'||/无法确认助手版本/.test(message))throw problem(message);
  }finally{this.installations.delete(c.id);}
 }
 async hash(file){const h=crypto.createHash('sha256');for await(const chunk of fs.createReadStream(file))h.update(chunk);return h.digest('hex');}
 async download(c,pack,record,allowed){
  const dir=path.resolve(this.root,c.id);fs.mkdirSync(dir,{recursive:true});
  const file=path.join(dir,'update-'+record.latest.replace(/[^a-z0-9._-]/gi,'_')+'.exe'),part=file+'.part';
  this.set(c.id,{...record,status:'downloading',message:'正在从'+pack.source+'下载 '+record.latest});
  if(fs.existsSync(file)&&await this.hash(file)===pack.digest)return file;
  try{
   const response=await this.fetch(pack.url,{signal:AbortSignal.timeout(c.id==="genshin"?Math.min(this.waitMs,90000):this.waitMs)});
   if(!response.ok){
    const message='更新包下载失败 '+response.status;
    if(response.status===408||response.status===429||response.status>=500)throw downloadUnavailable(message);
    throw problem(message);
   }
   this.guard(allowed);
   await pipeline(Readable.fromWeb(response.body),fs.createWriteStream(part));
   if((Number(pack.size)>0&&fs.statSync(part).size!==Number(pack.size))||await this.hash(part)!==pack.digest)throw problem('更新包完整性校验失败');fs.renameSync(part,file);return file;
  }catch(e){
   try{removeOwned(dir,part);}catch{}
   if(interruptedTransfer(e))throw downloadUnavailable('更新包下载连接中断，请重试');
   throw e;
  }
 }
 async assertIdle(c){
  const dir=path.resolve(path.dirname(c.path)).toLowerCase()+path.sep,rows=await this.api.processes(true);
  if(rows.some(p=>p.ExecutablePath?.toLowerCase().startsWith(dir)||!p.ExecutablePath&&p.Name?.toLowerCase()===path.basename(c.path).toLowerCase()))throw problem('发现新版，请先退出该助手后重试；当前任务不会重复启动');
 }
 async waitInstalled(c,latest){
  const deadline=Date.now()+this.waitMs;let stable=0,last;
  while(Date.now()<deadline){try{
   const result=await this.api.inspect(c),rows=await this.api.processes(true),roots=[path.resolve(path.dirname(c.path)),path.resolve(this.root,c.id)].map(p=>p.toLowerCase()+path.sep);
   const updater=rows.some(p=>/updat|install|kachina/i.test(p.Name||'')&&roots.some(root=>p.ExecutablePath?.toLowerCase().startsWith(root))),fp=result.fingerprint||this.api.fingerprint(c.path);
   if(versionParts(result.version)&&!newer(latest,result.version)&&!updater){stable=fp===last?stable+1:1;last=fp;if(stable>=3)return result;}else stable=0;
  }catch{stable=0;}await this.sleep(this.pollMs);}
  throw problem('安装尚未完成或目标版本未生效，请核对更新窗口后重试');
 }
 commit(c,result,record){
  c.versionDetected=result.version;c.verifiedFingerprint=result.fingerprint||this.api.fingerprint(c.path);c.checked=null;
  const saved=this.store.state.games?.find(g=>g.id===c.id&&g.path===c.path);if(saved)Object.assign(saved,{versionDetected:c.versionDetected,verifiedFingerprint:c.verifiedFingerprint,checked:null});
  this.set(c.id,{...record,status:'updated',message:'已更新至 '+result.version,current:result.version});
 }
 async install(c,record,allowed=()=>true){
  const base=path.resolve(this.root,c.id),stage=path.join(base,'stage'),backup=path.join(base,'rollback'),changed=[];
  if(fs.existsSync(backup))throw problem('存在未完成的更新恢复文件，请先核对助手安装目录');
  try{
   if(!record.file.startsWith(base+path.sep)||await this.hash(record.file)!==record.digest)throw problem('缓存更新包校验失败');
   this.set(c.id,{latest:record.latest,source:record.source,status:'installing',message:'正在安装 '+record.latest});
   const listing=(await this.run(this.extractor,['l','-slt',record.file],{windowsHide:true,maxBuffer:8*1024*1024})).stdout.split('----------')[1];if(!listing)throw problem('无法读取更新包目录');
   for(const entry of listing.split(/\r?\n\r?\n/)){const relative=entry.match(/^Path = (.+)$/m)?.[1];if(relative&&(!safeRelative(relative)||/^(?:Symbolic Link|Hard Link) = /m.test(entry)||/^Attributes = .*L/m.test(entry)))throw problem('更新包包含不支持的路径');}
   removeOwned(base,stage);fs.mkdirSync(stage,{recursive:true});await this.run(this.extractor,['x',record.file,'-o'+stage,'-y'],{windowsHide:true,timeout:600000,maxBuffer:1024*1024});
   if(c.id==='genshin'&&record.source==='Mirror酱'){
    const entries=fs.readdirSync(stage,{withFileTypes:true});
    const name='BetterGI.Install.'+record.latest.replace(/^v/i,'')+'.exe';
    if(entries.length===1&&entries[0].isFile()&&entries[0].name===name){
     const installer=path.join(stage,name),header=Buffer.alloc(2),fd=fs.openSync(installer,'r');
     try{fs.readSync(fd,header);}finally{fs.closeSync(fd);}
     if(header.toString()!=='MZ')throw problem('BetterGI 安装程序格式无效');
     const {file,digest,...info}=record;
     return await this.runInstaller(c,installer,{...info,digest},['-S','-D',path.dirname(c.path)],allowed);
    }
   }
   let source=stage;for(let i=0;i<4&&!fs.existsSync(path.join(source,path.basename(c.path)));i++){const entries=fs.readdirSync(source,{withFileTypes:true});if(entries.length!==1||!entries[0].isDirectory())break;source=path.join(source,entries[0].name);}
   if(!fs.existsSync(path.join(source,path.basename(c.path))))throw problem('更新包未包含对应助手程序');
   if(readJson(path.join(source,'changes.json')).type==='incremental')throw problem('必须使用完整更新包');await this.assertIdle(c);this.guard(allowed);
   const dir=path.resolve(path.dirname(c.path));const walk=(folder,prefix='')=>fs.readdirSync(folder,{withFileTypes:true}).flatMap(d=>{const relative=path.join(prefix,d.name);if(protectedPath(relative))return [];if(d.isSymbolicLink()||!safeRelative(relative))throw problem('更新包包含不支持的路径');return d.isDirectory()?walk(path.join(folder,d.name),relative):[relative];});
   const files=walk(source);fs.mkdirSync(backup,{recursive:true});
   for(const relative of files){
    const destination=path.resolve(dir,relative);if(!destination.startsWith(dir+path.sep))throw problem('目标路径越界');let parent=destination;
    while(parent.length>=dir.length){if(fs.existsSync(parent)&&fs.lstatSync(parent).isSymbolicLink())throw problem('安装目录包含链接');if(parent===dir)break;parent=path.dirname(parent);}
    const old=path.join(backup,relative),existed=fs.existsSync(destination);if(existed){fs.mkdirSync(path.dirname(old),{recursive:true});fs.copyFileSync(destination,old);}changed.push({destination,old,existed});fs.mkdirSync(path.dirname(destination),{recursive:true});fs.copyFileSync(path.join(source,relative),destination);
   }
   const result=await this.api.inspect(c);if(!versionParts(result.version)||newer(record.latest,result.version))throw problem('安装后版本核验失败');this.commit(c,result,record);
  }catch(e){let restored=true;for(const f of changed.reverse()){try{if(f.existed)fs.copyFileSync(f.old,f.destination);else fs.rmSync(f.destination,{force:true});}catch{restored=false;}}
   if(restored){try{removeOwned(base,backup);removeOwned(base,stage);}catch{}}if(!restored)throw problem(safeError(e)+'；回滚未完成，请保留恢复文件');throw e;
  }
 }
}
module.exports={AssistantUpdates,REPOS,MIRROR,newer,assetFor,protectedPath,safeRelative,preferences};
