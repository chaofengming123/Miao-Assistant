const fs = require('node:fs');
const path = require('node:path');
const exec = require('node:util').promisify(require('node:child_process').execFile);
const {setTimeout: delay} = require('node:timers/promises');
const {StringDecoder} = require('node:string_decoder');

function rewardDelay(game, line) {
  switch (game) {
    case 'genshin':
      if (/每日委托奖励[：:]\s*已领取/.test(line)) return 0;
      break;
    case 'starrail':
      if (/已领取实训档位奖励/.test(line)) return 500;
      break;
    case 'arknights':
      if (/SubTaskCompleted.*"task":"ReceiveAward".*"pre_task":"Award".*"taskchain":"Award"/.test(line)) return 0;
      break;
    case 'endfield':
      if (/Node\.Recognition\.Succeeded.*"name"\s*:\s*"SceneNoticeRewardsConfirm"/.test(line)) return 0;
      break;
  }
}

function monitor(run, trigger) {
  const dir = path.dirname(run.config.path);
  const [sub, pattern] = {
    genshin:['log',/^better-genshin-impact\d+\.log$/i],
    starrail:['userdata/logs',/^\d{4}-\d{2}-\d{2}\.log$/],
    arknights:['debug',/^asst\.log$/i],
    endfield:['debug',/^(maafw|mxu-tauri|\d{4}-\d{2}-\d{2}-\d+)\.log$/i]
  }[run.game];
  const folders=[path.join(dir,sub)];
  if(run.game==='endfield')folders.push(path.join(dir,'debug','cpp-algo','debug'));
  const claims=new Map();
  const files = new Map();
  function scan(initial) {
    for(const folder of folders)if(scanFolder(folder,initial))return;
  }
  function scanFolder(folder,initial) {
    if (!fs.existsSync(folder)) return;
    for (const name of fs.readdirSync(folder).filter(n=>pattern.test(n)).sort().slice(-4)) {
      const file = path.join(folder,name);
      let fd;
      try {
        const stat = fs.statSync(file);
        let cursor = files.get(file);
        if (!cursor || cursor.birth !== stat.birthtimeMs || stat.size < cursor.offset) {
          cursor = {birth:stat.birthtimeMs,offset:initial ? stat.size : 0,decoder:new StringDecoder(),tail:''};
          files.set(file,cursor);
        }
        if (cursor.offset === stat.size) continue;
        fd = fs.openSync(file,'r');
        const length = Math.min(stat.size-cursor.offset,512*1024);
        const data = Buffer.allocUnsafe(length);
        const start = stat.size-length;
        const n = fs.readSync(fd,data,0,length,start);
        const lines = (cursor.tail+cursor.decoder.write(data.subarray(0,n))).split(/\r?\n/);
        cursor.offset = start+n;
        cursor.tail = lines.pop().slice(-8192);
        for (const line of lines) {
          if(run.game==='endfield'){
            const task=line.match(/"task_id"\s*:\s*(\d+)/)?.[1];
            if(!task)continue;
            const key=file+'#'+task;
            if(/Node\.Action\.Succeeded.*"name"\s*:\s*"DailyTaskClaimActivityRewards"/.test(line))claims.set(key,Date.now());
            if(!claims.has(key)||Date.now()-claims.get(key)>10000)continue;
          }
          const ms = rewardDelay(run.game,line);
          if (ms !== undefined) {
            clearInterval(timer);
            trigger(ms);
            return true;
          }
        }
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      } finally { if (fd !== undefined) fs.closeSync(fd); }
    }
  }
  // Existing lines may be from a previous run. Track only subsequent writes.
  scan(true);
  const timer = setInterval(()=>{
    try { scan(false); }
    catch { clearInterval(timer); trigger(null); }
  },200);
  timer.unref();
  return ()=>clearInterval(timer);
}

async function capture(run, ms, helper, localConfig, nativeImage, sample=false, remember) {
  if (ms === null) throw new Error('领奖日志读取失败');
  await delay(ms);
  if (run.ended || ['unknown','finishing'].includes(run.status)) throw new Error('领奖窗口已关闭');
  return captureGame(run,helper,localConfig,nativeImage,sample,remember);
}
async function captureGame(run,helper,localConfig,nativeImage,sample=false,remember){
  const options = {windowsHide:true,timeout:4000,maxBuffer:20*1024*1024,encoding:'buffer'};
  let bytes;
  try {
    if (run.game === 'arknights') {
      const {adbPath,adbAddress,packageName} = localConfig(run.config);
      if (!/^127\.0\.0\.1:\d+$|^emulator-\d+$/.test(adbAddress)) throw new Error();
      const adb = async (...args)=>(await exec(adbPath,['-s',adbAddress,...args],options)).stdout;
      async function checkFocus(){
        const focus = (await adb('shell','dumpsys','window')).toString().match(/mCurrentFocus=.*?\s([\w.]+)\//);
        if (!focus || focus[1] !== packageName) throw new Error();
      }
      await checkFocus();
      bytes = await adb('exec-out','screencap','-p');
      await checkFocus();
    } else {
      bytes = (await exec(helper,['--capture-game',run.config.gamePath],options)).stdout;
    }
  } catch { throw new Error('无法确认或截取对应游戏窗口'); }
  const image = nativeImage.createFromBuffer(bytes);
  if (image.isEmpty()) throw new Error('游戏画面为空');
  const pixels = image.resize({width:32,height:18}).toBitmap();
  if(sample&&!remember)return pixels;
  const colors = new Set();
  for(let i=0;i<pixels.length;i+=4) colors.add(pixels.readUInt32LE(i));
  if(colors.size<20&&sample)return pixels;
  if(colors.size<20) throw new Error('游戏画面为空白');
  const jpeg=(image.getSize().width>1600 ? image.resize({width:1600}) : image).toJPEG(85);
  if(sample){remember({jpeg,at:Date.now()});return pixels;}
  return jpeg;
}
module.exports = {monitor,capture,captureGame,rewardDelay};
