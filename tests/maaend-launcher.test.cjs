const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {execFileSync}=require('node:child_process');
const {assistantShortcutPath}=require('../electron/adapters.cjs');
const {maaEndLaunchEnv}=require('../electron/maa-launch.cjs');

test('MaaEnd 专用快捷方式仍让喵办找到真正的助手和配置目录',()=>{
  const dir='D:\\Games\\终末地 助手';
  const launcher=dir+'\\Miao.MaaEndLauncher.exe';
  assert.equal(assistantShortcutPath('MaaEnd',launcher),dir+'\\MaaEnd.exe');
  assert.equal(assistantShortcutPath('MAA',launcher),launcher);
  assert.equal(assistantShortcutPath('MaaEnd',dir+'\\Other.exe'),dir+'\\Other.exe');
  assert.equal(assistantShortcutPath('MaaEnd',''),'');
});

test('独立入口只启动同目录的 MaaEnd，临时目录与喵办一致',{skip:process.platform!=='win32'},async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'miao-launch-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true,maxRetries:4}));
  const dir=path.join(root,'测试 MaaEnd');
  fs.mkdirSync(dir);
  const compiler=path.join(process.env.SystemRoot,'Microsoft.NET/Framework64/v4.0.30319/csc.exe');
  const build=(exe,source)=>execFileSync(compiler,['/nologo','/target:winexe','/codepage:65001','/out:'+exe,
    '/r:System.Windows.Forms.dll',source],{windowsHide:true,timeout:20000});
  const launcher=path.join(dir,'Miao.MaaEndLauncher.exe'),fake=path.join(dir,'MaaEnd.exe');
  const source=path.join(root,'Stub.cs');
  fs.writeFileSync(source,'using System; using System.IO; class Stub { static void Main(){File.WriteAllLines("report.txt",new[]{Environment.GetEnvironmentVariable("TMP"),Environment.GetEnvironmentVariable("TEMP")});} }');
  // Test the launch code as a regular user, without installing or elevating any fixture.
  build(launcher,path.resolve(__dirname,'../tools/MaaEndLauncher.cs'));
  build(fake,source);
  const env={...process.env};
  delete env.DESK_DATA_DIR;
  const original=process.env.TMP;
  execFileSync(launcher,[],{cwd:root,env,windowsHide:true,timeout:12000});
  const report=path.join(dir,'report.txt');
  for(let i=0;i<60&&!fs.existsSync(report);i++)await new Promise(resolve=>setTimeout(resolve,100));
  const [tmp,temp]=fs.readFileSync(report,'utf8').split(/\r?\n/);
  assert.equal(tmp,maaEndLaunchEnv(fake,env).TMP);
  assert.equal(temp,env.TEMP);
  assert.equal(process.env.TMP,original);
  fs.rmdirSync(tmp);
});
