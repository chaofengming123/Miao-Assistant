const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const crypto=require('node:crypto');

// Some MuMu builds abort in libzmq's epoll initialization when its temporary
// AF_UNIX socket is used. Beyond sun_path (108 bytes), libzmq 4.3.5 uses its
// loopback fallback for the internal signal pair. Keep actual MuMu IPC intact.
function maaLaunchEnv(gui,env=process.env){
 const startup=gui?.StartUpSettings;
 if(startup?.StartEmulator!==true)return env;
 const file=String(startup.EmulatorPath||'').trim().replace(/^"|"$/g,'');
 if(!/^(?:MuMuNxDevice|MuMuNxLauncher|MuMuPlayer|MuMuManager|MuMuNxMain)\.exe$/i.test(path.win32.basename(file)))return env;
 const base=path.resolve(env.DESK_DATA_DIR||env.LOCALAPPDATA||os.tmpdir(),'MiaoAssistant','MuMu');
 const id=crypto.createHash('sha256').update(file.toLowerCase()).digest('hex');
 const folder=path.join(base,'runtime-'+id);
 const tmp=folder.padEnd(108,'0');
 fs.mkdirSync(tmp,{recursive:true});
 return {...env,TMP:tmp};
}

module.exports={maaLaunchEnv};
