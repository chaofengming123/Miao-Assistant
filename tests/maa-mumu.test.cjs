const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path'),os=require('node:os'),fs=require('node:fs');
const {maaLaunchEnv,maaEndLaunchEnv}=require('../electron/maa-launch.cjs');
const gui={StartUpSettings:{StartEmulator:true,EmulatorPath:'F:\\MuMu模拟器\\MuMuPlayer\\nx_device\\12.0\\shell\\MuMuNxDevice.exe'}};

test('MAA 启动 MuMu 时使用独立的长 TMP，只传给启动进程',t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'maa-test-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const env=Object.freeze({DESK_DATA_DIR:root,LOCALAPPDATA:'unused',TEMP:'original',TMP:'original',PATH:'unchanged'});
 const launch=maaLaunchEnv(gui,env);
 assert.ok(launch.TMP.startsWith(root+path.sep));
 assert.ok(launch.TMP.length>=108);
 assert.ok(fs.statSync(launch.TMP).isDirectory());
 assert.deepEqual(launch,{...env,TMP:launch.TMP});
 assert.equal(env.TMP,'original');
 assert.equal(maaLaunchEnv(gui,env).TMP,launch.TMP);
});

test('手动启动、其他模拟器以及缺少路径的方案保留环境变量',()=>{
 const env={TMP:'original'};
 for(const settings of [undefined,{}, {...gui.StartUpSettings,StartEmulator:false},
   {StartEmulator:true,EmulatorPath:'D:\\other\\emulator.exe'},
   {StartEmulator:true,EmulatorPath:'D:\\MuMu\\OtherMuMuNxDevice.exe'}]){
  assert.equal(maaLaunchEnv({StartUpSettings:settings},env),env);
 }
});

test('MaaEnd 与 MuMu 分开设置 TMP，保持用户环境和 TEMP 不变',t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'maaend-test-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const env=Object.freeze({DESK_DATA_DIR:root,TMP:'old',TEMP:'kept'});
 const launch=maaEndLaunchEnv('D:\\测试\\MaaEnd.exe',env);
 assert.ok(launch.TMP.startsWith(root+path.sep));
 assert.ok(launch.TMP.length>=108);
 assert.ok(fs.statSync(launch.TMP).isDirectory());
 assert.deepEqual(launch,{...env,TMP:launch.TMP});
 assert.notEqual(launch.TMP,maaLaunchEnv(gui,env).TMP);
 assert.equal(env.TMP,'old');
});
