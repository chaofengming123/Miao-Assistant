const fs=require('node:fs');
const path=require('node:path');
const {compileGameHelper}=require('../electron/game-window.cjs');

const dir=path.resolve(__dirname,'../.qa-build');
fs.mkdirSync(dir,{recursive:true});
compileGameHelper(dir).catch(error=>{console.error(error);process.exitCode=1;});

const {execFileSync}=require('node:child_process');
const compiler=path.join(process.env.SystemRoot||'C:/Windows','Microsoft.NET/Framework64/v4.0.30319/csc.exe');
execFileSync(compiler,[
  '/nologo','/target:winexe','/platform:x64','/codepage:65001',
  '/out:'+path.join(dir,'Miao.MaaEndLauncher.exe'),
  '/win32manifest:'+path.join(__dirname,'MaaEndLauncher.manifest'),
  '/r:System.Windows.Forms.dll',path.join(__dirname,'MaaEndLauncher.cs')
],{windowsHide:true,timeout:25000});
