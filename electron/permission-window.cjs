const path=require('node:path'),fs=require('node:fs');
async function permissionWindow({app,BrowserWindow,ipcMain,elevation,spec,blocked=false,onSuccess=()=>app.exit(0)}){
  let pending=false;
  const cleanupOnly=spec.args.includes('--cleanup-endfield');
  let state={status:'ready',cleanupOnly,message:'正在准备 Windows 管理员授权。'};
  const win=new BrowserWindow({width:600,height:440,resizable:false,title:'喵办 · 启动授权',icon:path.join(__dirname,'../src/assets/miao.ico'),backgroundColor:'#f4faff',show:false,webPreferences:{preload:path.join(__dirname,'permission-preload.cjs'),nodeIntegration:false,contextIsolation:true,sandbox:true}});
  win.setMenuBarVisibility(false);win.webContents.setWindowOpenHandler(()=>({action:'deny'}));win.webContents.on('will-navigate',e=>e.preventDefault());
  function update(status,message,code){state={status,message,cleanupOnly,code:code??null,at:new Date().toISOString()};if(!win.isDestroyed())win.webContents.send('permission-state',state);try{const dir=app.getPath('userData');fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(dir,'permission-status.json'),JSON.stringify(state,null,2));}catch{}}
  async function attempt(){
    if(pending||blocked)return state;
    pending=true;win.setClosable(false);win.show();win.focus();
    update('waiting','请在 Windows 系统授权窗口点击“是”。若未看到，请留意任务栏中的授权提示。');
    app.releaseSingleInstanceLock();
    try{await elevation.requestElevation(spec,{ownerHandle:win.getNativeWindowHandle()});update('started','已获得启动许可，正在打开管理台。');onSuccess();}
    catch(e){if(!app.requestSingleInstanceLock()){app.quit();return state;}update('failed',elevation.failureMessage(e),e.code);}
    finally{pending=false;if(!win.isDestroyed())win.setClosable(true);}
    return state;
  }
  ipcMain.handle('desk-permission',(event,action)=>{if(event.sender!==win.webContents)throw new Error('请求来源无效');if(action==='state')return state;if(action==='retry')return attempt();if(action==='exit'&&!pending){app.quit();return;}throw new Error('当前无法执行此操作');});
  win.on('closed',()=>ipcMain.removeHandler('desk-permission'));
  app.on('second-instance',()=>{if(!win.isDestroyed()){if(win.isMinimized())win.restore();win.show();win.focus();}});
  await win.loadFile(path.join(__dirname,'permission.html'));win.show();win.focus();
  if(blocked)update('blocked','已收到系统启动结果，但未能确认管理员权限。请关闭此窗口后，右键应用选择“以管理员身份运行”。');
  else void attempt();
  return win;
}
module.exports={permissionWindow};
