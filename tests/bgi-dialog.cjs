// Standalone Windows integration check: node tests/bgi-dialog.cjs
// Use a local Chromium window to exercise the actual PowerShell helper.
const path=require('node:path');
const fs=require('node:fs');
const assert=require('node:assert/strict');

async function showFixture(){
 const {app,BrowserWindow}=require('electron');
 app.setPath('userData',process.env.DESK_DATA_DIR);
 await app.whenReady();
 const win=new BrowserWindow({width:400,height:240,x:-1800,y:-1800,skipTaskbar:true,show:false});
 let ready=false;
 win.on('closed',()=>app.exit(ready?0:2));
 const page=(text,button)=>win.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent(
  '<title>BetterGI 安装程序 QA</title><div>'+text+'</div><button>'+button+'</button>'));
 await page('更新失败','重启');
 win.showInactive();
 setTimeout(async()=>{
  await page('更新完成','启动');
  ready=true;
 },5000);
 setTimeout(()=>app.exit(3),18000);
}

async function verify(){
 const {AssistantUpdates}=require('../electron/assistant-updates.cjs');
 const exe=require('electron'),root=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'bgi-ui-'));
 const store={state:{games:[]},save(){},logDir:root};
 const latest=require('electron/package.json').version;
 const api={processes:async()=>[],inspect:async()=>({version:latest,fingerprint:'fixture'})};
 const u=new AssistantUpdates(store,api,()=>{},{waitMs:23000,pollMs:50});
 const run=u.run;
 u.run=(file,args,opts)=>{
  if(file!==exe)return run(file,args,opts);
  // Electron accepts Chromium switches directly, WebView2 uses an environment variable.
  const flag=opts.env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS.split(' ').at(-1);
  assert.equal(flag,'--force-renderer-accessibility');
  return run(exe,[flag,__filename],{...opts,env:{...opts.env,DESK_DATA_DIR:root}});
 };
 try{
  await u.runInstaller({id:'genshin',path:exe},exe,{latest,source:'fixture'},['-I'],()=>true);
  assert.equal(store.state.assistantUpdates.genshin.status,'updated');
  console.log('BGI dialog checks passed');
 }finally{fs.rmSync(root,{recursive:true,force:true,maxRetries:3});}
}
(process.versions.electron?showFixture():verify()).catch(error=>{console.error(error);process.exitCode=1;});
