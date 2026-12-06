const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('permission',{
  call:action=>ipcRenderer.invoke('desk-permission',action),
  onChange:fn=>ipcRenderer.on('permission-state',(_event,state)=>fn(state))
});
