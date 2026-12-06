const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('desk',{
  call:(action,payload)=>ipcRenderer.invoke('desk',action,payload),
  onChange:fn=>{const handler=()=>fn();ipcRenderer.on('state-changed',handler);return ()=>ipcRenderer.removeListener('state-changed',handler);},
  onMaaRewardSync:fn=>{const handler=(_event,status)=>fn(status);ipcRenderer.on('maa-reward-sync',handler);return ()=>ipcRenderer.removeListener('maa-reward-sync',handler);}
});
