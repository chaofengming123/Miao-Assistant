const {app,BrowserWindow,ipcMain}=require('electron');const path=require('node:path'),fs=require('node:fs');
const {permissionWindow}=require('../electron/permission-window.cjs'),{failureMessage}=require('../electron/elevation.cjs');
const dir=process.env.DESK_QA_DIR;if(!dir)throw new Error('仅用于隔离的界面验证');app.setPath('userData',dir);fs.mkdirSync(dir,{recursive:true});app.requestSingleInstanceLock();
let calls=0;
app.whenReady().then(()=>permissionWindow({app,BrowserWindow,ipcMain,spec:{file:'D:\\QA\\desk.exe',args:['--cleanup-endfield','--admin-relaunch']},elevation:{failureMessage,requestElevation:async(spec,{ownerHandle})=>{calls++;fs.writeFileSync(path.join(dir,'attempts.json'),JSON.stringify({calls,args:spec.args,hasWindow:Buffer.isBuffer(ownerHandle)&&ownerHandle.some(v=>v!==0)}));await new Promise(r=>setTimeout(r,300));if(calls===1){const e=new Error('cancelled');e.code=1223;throw e;}if(calls===2){const e=new Error('timeout');e.killed=true;throw e;}return {started:true};}},onSuccess:()=>{fs.writeFileSync(path.join(dir,'success.json'),JSON.stringify({passed:true,calls}));app.exit(0);}}));
app.on('window-all-closed',()=>app.quit());
