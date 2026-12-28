const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const crypto=require('node:crypto');

function maaLaunchEnv(gui,env=process.env){
 const startup=gui?.StartUpSettings;
 if(startup?.StartEmulator!==true)return env;
 const file=String(startup.EmulatorPath||'').trim().replace(/^"|"$/g,'');
 if(!/^(?:MuMuNxDevice|MuMuNxLauncher|MuMuPlayer|MuMuManager|MuMuNxMain)\.exe$/i.test(path.win32.basename(file)))return env;
 return communicationEnv('MuMu',file,env);
}

// Both MuMu and MaaEnd's MaaAgentClient can abort in libzmq's epoll setup
// on Windows. A TMP beyond sun_path (108 bytes) selects libzmq's loopback
// fallback for internal signalling. Leave the actual agent endpoints alone.
function communicationEnv(name,file,env){
 const base=path.resolve(env.DESK_DATA_DIR||env.LOCALAPPDATA||os.tmpdir(),'MiaoAssistant',name);
 const id=crypto.createHash('sha256').update(file.toLowerCase()).digest('hex');
 const folder=path.join(base,'runtime-'+id);
 const tmp=folder.padEnd(108,'0');
 fs.mkdirSync(tmp,{recursive:true});
 return {...env,TMP:tmp};
}

function maaEndLaunchEnv(file,env=process.env){
 return communicationEnv('MaaEnd',file,env);
}

module.exports={maaLaunchEnv,maaEndLaunchEnv};
