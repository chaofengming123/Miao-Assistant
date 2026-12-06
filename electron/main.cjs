const {app,BrowserWindow,ipcMain,dialog,shell,Notification,powerMonitor,Menu,net}=require('electron');
const path=require('node:path');const fs=require('node:fs');
const {Store}=require('./store.cjs');const {Queue}=require('./queue-v2.cjs');const adapters=require('./adapters-v2.cjs');const {OfficialSync}=require('./official-events.cjs');
const {dailyKey,gameDay,validateEvent,upcomingReminders}=require('./domain.cjs');
const {StartupRun}=require('./startup-run.cjs');
const {MaaEndControl}=require('./maaend-control.cjs');
const elevation=require('./elevation.cjs');const {AssistantUpdates}=require('./assistant-updates.cjs');
const {notifyQqCompletion}=require('./qq-notifications.cjs');
const {march7thStatus}=require('./march7th-control.cjs');
const {readPower,savePower}=require('./march7th-power.cjs');
const {readAssistantPower,saveAssistantPower,addMaaTask,powerView,readMaaConfig}=require('./assistant-power.cjs');
const {maaStageRewards}=require('./assistant-rewards.cjs');
const {MaaRewardSync}=require('./maa-reward-sync.cjs');
const {readRewardCatalog}=require('./assistant-reward-catalog.cjs');
const {readTaskQueue,taskQueueView,saveTaskQueue}=require('./assistant-task-queue.cjs');
const smoke=process.argv.includes('--smoke-test');
const configurationOnly=process.argv.includes('--configure-only');
const settingsPreview=require('../package.json').settingsPreview===true||process.argv.includes('--settings-preview');
if(process.env.DESK_DATA_DIR)app.setPath('userData',process.env.DESK_DATA_DIR);
let admin=false;const testMode=!!process.env.DESK_DATA_DIR;
if(process.platform==='win32'&&!smoke&&!configurationOnly&&!testMode){try{admin=elevation.isAdministrator();}catch{}}
if(!app.requestSingleInstanceLock()){app.quit();}else if(elevation.shouldElevate({platform:process.platform,smoke,configurationOnly,testData:testMode,isAdmin:admin})){
  const spec=elevation.launchSpec({isPackaged:app.isPackaged,execPath:process.execPath,portablePath:process.env.PORTABLE_EXECUTABLE_FILE,appPath:app.getAppPath(),argv:process.argv});
  app.whenReady().then(()=>require('./permission-window.cjs').permissionWindow({app,BrowserWindow,ipcMain,elevation,spec,blocked:process.argv.includes('--admin-relaunch')})).catch(e=>{dialog.showErrorBox('启动未完成',e.message);app.exit(1);});
  app.on('window-all-closed',()=>app.quit());
}else{
let win,store,queue,officialSync,startupRun,maaEndControl,assistantUpdates,maaRewardSync;
const syncMaaRewards=()=>{if(!testMode&&!smoke&&!configurationOnly)void maaRewardSync?.syncToday();};
const pendingQq=new Set();
let waitingForQq=false;
function sendDailyQq(run){
  if(store.state.settings.qqCompletion===false||!['arknights','endfield'].includes(run.game))return;
  const betterGi=store.state.games.find(game=>game.id==='genshin')?.path;
  const sending=notifyQqCompletion(run,betterGi)
    .catch(error=>'QQ 完成通知未送达：'+error.message)
    .then(message=>{if(message){queue.log(run,message);queue.commit();}})
    .catch(()=>{}).finally(()=>pendingQq.delete(sending));
  pendingQq.add(sending);
}
app.on('before-quit',event=>{
  if(!pendingQq.size)return;
  event.preventDefault();
  if(waitingForQq)return;
  waitingForQq=true;
  void Promise.allSettled(pendingQq).then(()=>{waitingForQq=false;app.quit();});
});
const startupPath=()=>process.env.PORTABLE_EXECUTABLE_FILE||process.execPath;
function applyStartup(){if(app.isPackaged&&!process.env.DESK_DATA_DIR&&!smoke&&!settingsPreview){app.setLoginItemSettings({openAtLogin:!!store.state.settings.openAtLogin,path:startupPath(),args:[]});}}
const notify=(title,body)=>{if(store.state.settings.notifications&&Notification.isSupported())new Notification({title,body}).show();};
const changed=()=>{if(win&&!win.isDestroyed())win.webContents.send('state-changed');};
const snapshot=()=>{const s=structuredClone(store.state);s.days=Object.fromEntries(s.games.map(g=>[g.id,{day:gameDay(g),...(s.daily[dailyKey(g)]||{status:'unknown'})}]));s.dataPath=app.getPath('userData');s.isAdministrator=admin;s.settingsPreview=settingsPreview;s.appVersion=app.getVersion();return s;};
function reminders(){const due=upcomingReminders(store.state);if(due.length){store.state.reminders.push(...due);store.save();notify('活动截止提醒',due.map(r=>`${r.name} · ${r.kind==='end'?'活动':'兑换'}${r.expired?'已截止':`将在 ${r.hours} 小时内截止`}`).join('\n'));changed();}}
const mustGame=id=>{const c=store.state.games.find(g=>g.id===id);if(!c)throw new Error('游戏不存在');return c;};
async function starrailPower(write, selection){
  const game=mustGame('starrail'),exe=game.path;
  if(!exe||path.basename(exe).toLowerCase()!=='march7th launcher.exe'||!fs.existsSync(exe)){
    throw new Error('请先保存有效的三月七助手程序路径');
  }
  let status;
  try{status=await march7thStatus(exe);}catch{throw new Error('无法读取三月七状态，请稍后重新读取副本');}
  const legacyRunning=write&&!status&&await adapters.assistantRunning(game,true);
  if(game.path!==exe)throw new Error('三月七的助手路径已改变，请重新读取副本');
  const busy=assistantUpdates.isBusy(game.id)||queue.activeRuns.some(r=>r.game===game.id);
  if(write&&(busy||status?.active_run||legacyRunning)){
    throw new Error('三月七正在运行、更新或等待核对，请结束后再保存副本');
  }
  const power=readPower(exe,status);
  const saved=write&&savePower(power,selection);
  return {...(saved?readPower(exe,status).view:power.view),busy:!!(busy||status?.active_run),saved};
}
function powerBusy(id){
  return assistantUpdates.isBusy(id)||queue.activeRuns.some(run=>run.game===id);
}
async function ensureAssistantEditable(game){
  const {id,path:exe,profile}=game;
  if(powerBusy(id))throw new Error('此助手正在运行、更新或等待核对，请结束后再调整设置');
  if(exe&&await adapters.assistantRunning(game,true))throw new Error(`请先退出 ${game.assistant}，以免它关闭时覆盖刚保存的设置`);
  if(game.path!==exe||game.profile!==profile)throw new Error('绑定的助手或方案已改变，请重新读取');
  if(powerBusy(id))throw new Error('此助手正在运行、更新或等待核对，请结束后再调整设置');
}
async function assistantPower(id, change, add=false){
  const game=mustGame(id);
  if(change)await ensureAssistantEditable(game);
  const config=readAssistantPower(game);
  const added=add?addMaaTask(config,change):null;
  const saved=added||change&&saveAssistantPower(config,change);
  return {...powerView(saved?readAssistantPower(game):config),busy:powerBusy(id),added};
}
async function assistantTaskQueue(id, change){
  const game=mustGame(id);
  if(change)await ensureAssistantEditable(game);
  const config=readTaskQueue(game);
  const result=change?saveTaskQueue(config,change):{};
  return {...taskQueueView(change?readTaskQueue(game):config),busy:powerBusy(id),...result};
}
ipcMain.handle('desk',async(event,action,p)=>{
  if(event.sender!==win.webContents)throw new Error('请求来源无效');
  switch(action){
    case 'state':return snapshot();
    case 'march7th-power':return starrailPower(false);
    case 'save-march7th-power':return starrailPower(true,p);
    case 'assistant-power':return assistantPower(p);
    case 'save-assistant-power':return assistantPower(p?.id,p?.selection);
    case 'add-maa-task':return assistantPower('arknights',p,true);
    case 'assistant-task-queue':return assistantTaskQueue(p);
    case 'save-assistant-task-queue':return assistantTaskQueue(p?.id,p?.draft);
    case 'assistant-reward-catalog':{
      const game=mustGame(p);
      if(game.id!=='arknights')return readRewardCatalog(game);
      syncMaaRewards();
      return {...readRewardCatalog(game,maaRewardSync.parts),sync:maaRewardSync.status()};
    }
    case 'maa-stage-rewards':{
      const game=mustGame('arknights');
      if(!game.path)throw new Error('请先保存 MAA 的程序路径');
      const {nativeProfile}=readMaaConfig(path.dirname(game.path),game);
      return maaStageRewards(game.path,nativeProfile.Gui?.RuntimeSettings?.ClientType||'Official',p,maaRewardSync.parts);
    }
    case 'discover': {const found=await adapters.discover();for(const f of found){if(f.path&&!mustGame(f.id).path)mustGame(f.id).path=f.path;}store.save();changed();return found;}
    case 'pick': {const result=await dialog.showOpenDialog(win,{title:'选择助手程序',properties:['openFile'],filters:[{name:'Windows 应用',extensions:['exe']}]});return result.filePaths[0]||null;}
    case 'save-game':{if(assistantUpdates?.isBusy(p.id))throw new Error('该助手正在更新，请稍后修改');const pendingReview=queue.activeRuns.find(r=>r.game===p.id&&r.status==='unknown');if(pendingReview)await queue.recheck(pendingReview.id);if(queue.activeRuns.some(r=>r.game===p.id))throw new Error('助手尚在运行；请先在执行队列核对并释放任务');const original=mustGame(p.id);const c={...original};for(const k of ['path','server','timezone','reset','profile','versionDetected','emulator','openAcknowledged','dailyCoverage','gamePath','packageName'])if(p[k]!==undefined)c[k]=p[k];
      try{new Intl.DateTimeFormat('en',{timeZone:c.timezone});}catch{throw new Error('时区无效');}
      if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(c.reset))throw new Error('刷新时间无效');
      if(!c.server.trim())throw new Error('服务器不能为空');
      c.timeout=Math.max(1,Math.min(1440,Number(p.timeout)||120));c.checked=null;c.verifiedFingerprint='';Object.assign(original,c);for(const item of store.state.queue.pending.filter(x=>x.game===p.id)){const run=store.state.runs.find(r=>r.id===item.id);if(run)run.config=structuredClone(c);}store.save();changed();return true;}
    case 'inspect':{const c=mustGame(p);c.checked=await adapters.inspect(c);if(c.checked.version)c.versionDetected=c.checked.version;if(!c.profile&&c.checked.currentProfile)c.profile=c.checked.currentProfile;if(!c.gamePath&&c.checked.gamePath)c.gamePath=c.checked.gamePath;if(c.id==='starrail')c.profile='完整运行';store.save();changed();return c.checked;}
    case 'verify':{const c=mustGame(p);if(!c.checked?.exists||c.checked.issues.length)throw new Error('请先完成检查并处理提示');c.verifiedFingerprint=c.checked.fingerprint;c.verifiedAt=new Date().toISOString();store.save();changed();return true;}
    case 'setup-done':store.state.setup=true;store.save();changed();return true;
    case 'open-assistant':{if(assistantUpdates?.isBusy(p))throw new Error('该助手正在更新，请稍后打开');const c=mustGame(p);if(!c.path||!fs.existsSync(c.path))throw new Error('助手路径无效');if(!c.openAcknowledged)throw new Error('请先核对助手启动设置');const active=queue.foregroundRun;if(active&&active.game!==p&&p!=='arknights')throw new Error('另一个前台游戏正在执行，请等待其结束');const error=await shell.openPath(c.path);if(error)throw new Error(error);return true;}
    case 'enqueue':return queue.enqueue(p.ids,p.skip);
    case 'daily':queue.confirmDaily(p.id,p.status);return true;
    case 'pause':queue.pauseAfter();return true;
    case 'resume':await queue.resume();return true;
    case 'recheck-run':return queue.recheck(p);
    case 'stop':await queue.stop(p||undefined);return true;
    case 'cancel':queue.cancel();return true;
    case 'resolve':queue.resolve(p);return true;
    case 'adopt-endfield':return queue.adoptExisting(p);
    case 'cleanup-endfield':return queue.retryCleanup(p);
    case 'reorder-queue':queue.reorder(p.id,p.delta);return true;
    case 'order':if(new Set(p).size!==4||!p.every(id=>store.state.games.some(g=>g.id===id)))throw new Error('顺序无效');store.state.order=p;store.save();changed();return true;
    case 'settings':{const v=store.state.settings;for(const k of ['skipCompleted','pauseOnFailure','notifications','qqCompletion','openAtLogin','autoRunOnOpen','officialSync'])if(typeof p[k]==='boolean')v[k]=p[k];if(p.reminderHours)v.reminderHours=p.reminderHours.filter(h=>[72,24,6].includes(h));if(p.openAtLogin!==undefined)applyStartup();store.save();changed();if(p.officialSync)void officialSync.sync();return true;}
    case 'sync-official':return officialSync.sync(true);
    case 'save-event':{const e=validateEvent(p,store.state.games);const index=store.state.events.findIndex(x=>x.id===e.id);if(index>=0){const old=store.state.events[index];store.state.events[index]={...old,...e,image:p.image===undefined?old.image:e.image,imageManual:p.image!==undefined||old.imageManual,rewardsManual:old.rewardsManual||e.rewards!==(old.rewards||'')};}else store.state.events.push(e);store.save();changed();reminders();return true;}
    case 'delete-event':store.state.events=store.state.events.filter(e=>e.id!==p);store.save();changed();return true;
    case 'event-status':{const e=store.state.events.find(e=>e.id===p.id);if(!e)throw new Error('活动不存在');if(p.status)e.status=['todo','done','ignored'].includes(p.status)?p.status:e.status;if(typeof p.redeemed==='boolean')e.redeemed=p.redeemed;e.updated=new Date().toISOString();store.save();changed();return true;}
    case 'import-events':{const file=await dialog.showOpenDialog(win,{title:'导入活动 JSON',properties:['openFile'],filters:[{name:'活动文件',extensions:['json']}]});if(!file.filePaths[0])return null;const raw=JSON.parse(fs.readFileSync(file.filePaths[0],'utf8').replace(/^\uFEFF/,''));const rows=Array.isArray(raw)?raw:raw.events;if(!Array.isArray(rows)||rows.length>1000)throw new Error('活动文件必须是数组，最多 1000 条');const events=rows.map((e,i)=>{try{return validateEvent({...e,id:undefined},store.state.games);}catch(err){throw new Error(`第 ${i+1} 条：${err.message}`);}});return {events,file:path.basename(file.filePaths[0])};}
    case 'confirm-import':{let added=0,duplicates=0;const events=p.map(e=>validateEvent({...e,id:undefined},store.state.games));for(const e of events){if(store.state.events.some(x=>x.game===e.game&&x.server===e.server&&x.name===e.name&&x.end===e.end)){duplicates++;continue;}store.state.events.push(e);added++;}store.save();changed();reminders();return {added,duplicates};}
    case 'export':{const file=await dialog.showSaveDialog(win,{defaultPath:p==='template'?'活动导入模板.json':'日常助手备份.json',filters:[{name:'JSON 文件',extensions:['json']}]});if(file.canceled)return false;const data=p==='template'?[{game:'genshin',server:'国服',name:'填写活动名称',rewards:'填写活动奖励',type:'限时活动',start:'2026-11-07',end:'2026-11-30',redeem:null,source:'',status:'todo',remind:true}]:{exported:new Date().toISOString(),...store.state};fs.writeFileSync(file.filePath,JSON.stringify(data,null,2),'utf8');return true;}
    case 'show-data':return shell.openPath(app.getPath('userData'));
    case 'show-log':{const r=store.state.runs.find(r=>r.id===p);if(!r?.logPath||!fs.existsSync(r.logPath))throw new Error('本次日志文件尚未生成');shell.showItemInFolder(r.logPath);return true;}
    case 'external':if(/^https?:\/\//.test(p))return shell.openExternal(p);throw new Error('链接无效');
    default:throw new Error('未知操作');
  }
});
app.on('second-instance',()=>{if(win){if(win.isMinimized())win.restore();win.focus();syncMaaRewards();}});
app.whenReady().then(async()=>{
  Menu.setApplicationMenu(null);app.setAppUserModelId('local.dailyassistant.app');if(app.isPackaged&&!testMode&&!smoke&&!settingsPreview&&process.env.PORTABLE_EXECUTABLE_FILE){const clean=()=>{try{const file=process.env.PORTABLE_EXECUTABLE_FILE;require('./maintenance.cjs').pruneReleases(file,app.getVersion());const legacy=path.join(path.dirname(file),'dist');if(fs.existsSync(legacy)){require('./maintenance.cjs').pruneReleases(file,app.getVersion(),legacy);if(!fs.readdirSync(legacy).length)fs.rmdirSync(legacy);}}catch{}};clean();setInterval(clean,30000).unref();}
  maaEndControl=new MaaEndControl({createWindow:()=>new BrowserWindow({show:false,width:1300,height:900,webPreferences:{nodeIntegration:false,contextIsolation:true,sandbox:true,backgroundThrottling:false,partition:'maaend-control'}})});adapters.setMaaEndControl(maaEndControl);store=new Store(path.join(app.getPath('userData'),'daily-desk.sqlite'));const queueApi=process.env.DESK_DATA_DIR?{...adapters,inspect:async c=>{const result=await adapters.inspect(c);return {...result,issues:[...result.issues,'界面验证模式不会启动真实游戏助手']};}}:adapters;assistantUpdates=new AssistantUpdates(store,adapters,changed);if(!testMode&&!smoke&&!configurationOnly){queueApi.ensureUpdates=(c,allowed)=>assistantUpdates.ensure(c,allowed);}queue=new Queue(store,queueApi);queue.on('change',changed);if(!testMode&&!smoke&&!configurationOnly)queue.on('daily-completed',sendDailyQq);queue.on('batch-finished',()=>notify('日常队列已结束','可在运行记录中核对各游戏结果。'));
  officialSync=new OfficialSync(store,changed);applyStartup();
  maaRewardSync=new MaaRewardSync({file:path.join(app.getPath('userData'),'maa-drop-catalog.json'),fetchImpl:(url,options)=>net.fetch(url,options),
    onChange:status=>{if(win&&!win.isDestroyed())win.webContents.send('maa-reward-sync',status);}});
  startupRun=new StartupRun(store,queue,changed);
  if(configurationOnly){store.save();app.quit();return;}
  if(!store.state.setup&&!store.state.games.some(g=>g.path)){try{for(const found of await adapters.discover())if(found.path)mustGame(found.id).path=found.path;store.save();}catch{}}
  win=new BrowserWindow({width:1400,height:960,minWidth:1100,minHeight:760,title:'日常助手',backgroundColor:'#111315',show:!smoke,webPreferences:{preload:path.join(__dirname,'preload.cjs'),nodeIntegration:false,contextIsolation:true,sandbox:true}});
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}));win.webContents.on('will-navigate',e=>e.preventDefault());
  win.on('close',e=>{if(queue.run&&!smoke){const choice=dialog.showMessageBoxSync(win,{type:'warning',title:'任务仍在运行',message:'关闭管理台不会停止游戏助手。',detail:'下次打开时队列将暂停，并要求核对本次任务结果。',buttons:['继续留在管理台','关闭并在下次核对'],defaultId:0,cancelId:0});if(choice===0)e.preventDefault();}});
  await win.loadFile(path.join(__dirname,'../src/index.html'));
  syncMaaRewards();
  if(smoke){await new Promise(r=>setTimeout(r,800));const report=await win.webContents.executeJavaScript(`({title:document.title,text:document.body.innerText,bridge:typeof window.desk,overflow:document.documentElement.scrollWidth>innerWidth})`);fs.writeFileSync(path.join(app.getPath('userData'),'smoke.json'),JSON.stringify(report,null,2));const png=await win.webContents.capturePage();fs.writeFileSync(path.join(app.getPath('userData'),'screenshot.png'),png.toPNG());app.quit();}
  else {if(process.argv.includes('--cleanup-endfield')){const old=queue.activeRuns.find(r=>r.game==='endfield');if(old)void queue.retryCleanup(old.id).catch(e=>queue.unknown(e.message,old.id));}else if(process.argv.includes('--adopt-endfield')){const old=queue.activeRuns.find(r=>r.game==='endfield');if(old)void queue.adoptExisting(old.id).catch(e=>queue.unknown(e.message,old.id));}else if(process.argv.includes('--retry-endfield')){if(!queue.activeRuns.length&&!store.state.queue.pending.length){store.state.queue.paused=false;store.state.queue.pauseAfter=false;store.state.queue.reason='';queue.enqueue(['endfield'],false);}}else if(!settingsPreview)startupRun.run({testMode:!!process.env.DESK_DATA_DIR});reminders();setInterval(reminders,60000).unref();if(!settingsPreview&&!process.env.DESK_DATA_DIR&&store.state.settings.officialSync)void officialSync.sync();setInterval(()=>{if(!settingsPreview&&store.state.settings.officialSync)void officialSync.sync();},3600000).unref();powerMonitor.on('resume',()=>{for(const r of queue.activeRuns)queue.unknown('电脑从睡眠恢复，请核对助手运行状态',r.id);reminders();changed();});}
});
app.on('window-all-closed',()=>app.quit());app.on('will-quit',()=>{maaRewardSync?.dispose();if(store){queue?.dispose();maaEndControl?.dispose();store.save();store.close();}});
}
