const fs = require('node:fs');
const path = require('node:path');
const { execFile,execFileSync } = require('node:child_process');
const exec = require('node:util').promisify(execFile);

// Scope process checks and shutdown to the desktop that launched the app.
function currentDesktopId() {
  const id = Number(execFileSync('powershell.exe', [
    '-NoProfile','-NonInteractive','-Command','(Get-Process -Id $PID).SessionId'
  ], {windowsHide:true, timeout:12000, encoding:'utf8'}).trim());
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error('无法确认当前 Windows 桌面');
  return id;
}

async function compileGameHelper(dir) {
  const source=path.join(dir,'GameWindow.cs');
  fs.copyFileSync(path.join(__dirname,'GameWindow.cs'),source);
  const exe=path.join(dir,'GameWindow.exe');
  const csc=path.join(process.env.SystemRoot||'C:/Windows','Microsoft.NET/Framework64/v4.0.30319/csc.exe');
  await exec(csc,[
    '/nologo','/target:exe','/platform:x64','/codepage:65001','/out:'+exe,
    '/r:System.Drawing.dll',source
  ],{windowsHide:true,timeout:25000});
  return exe;
}

async function checkGameDisplay(config,helper) {
  if (!config.gamePath||config.id==='arknights')return null;
  let stdout;
  try { ({stdout}=await exec(helper,['--game-size',config.gamePath],{windowsHide:true,timeout:2000})); }
  catch { return null; }
  const match=/^(\d+)x(\d+)$/.exec(stdout.trim());
  if (!match)return null;
  const [,width,height]=match.map(Number);
  const minimum=1080;
  if(config.id==="endfield")return {valid:width===2560&&height===1440,message:"终末地窗口为 "+match[0]+"，需要 2560×1440"};
  const valid=height>=minimum && Math.abs(width*9-height*16)<=16;
  return {valid,message:'游戏窗口为 '+match[0]+'，此任务需要 16:9、至少 '+minimum+'p。请在当前桌面调整。'};
}

module.exports={compileGameHelper,checkGameDisplay,currentDesktopId};
