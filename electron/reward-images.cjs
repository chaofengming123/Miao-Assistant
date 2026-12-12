const fs = require('node:fs');
const path = require('node:path');
const exec = require('node:util').promisify(require('node:child_process').execFile);
const {setTimeout: delay} = require('node:timers/promises');
const {StringDecoder} = require('node:string_decoder');

function rewardDelay(game, line) {
  switch (game) {
    case 'genshin':
      if (/▶.*领取[『「]每日委托[』」]奖励/.test(line)) return 3400;
      break;
    case 'starrail':
      if (/已领取实训档位奖励/.test(line)) return 0;
      break;
    case 'arknights':
      if (/SubTaskStart.*"task":"ReceiveAward".*"pre_task":"Award".*"taskchain":"Award"/.test(line)) return 480;
      break;
    case 'endfield':
      if (/Node\.Action\.Succeeded.*"name"\s*:\s*"DailyTaskClaimActivityRewards"/.test(line)) return 350;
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
  const folder = path.join(dir,sub);
  const files = new Map();
  function scan(initial) {
    if (!fs.existsSync(folder)) return;
    for (const name of fs.readdirSync(folder).filter(n=>pattern.test(n)).sort().slice(-4)) {
      const file = path.join(folder,name);
      let fd;
      try {
        const stat = fs.statSync(file);
        let cursor = files.get(name);
        if (!cursor || cursor.birth !== stat.birthtimeMs || stat.size < cursor.offset) {
          cursor = {birth:stat.birthtimeMs,offset:initial ? stat.size : 0,decoder:new StringDecoder(),tail:''};
          files.set(name,cursor);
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
          const ms = rewardDelay(run.game,line);
          if (ms !== undefined) {
            clearInterval(timer);
            trigger(ms);
            return;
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

async function capture(run, ms, helper, localConfig, nativeImage, sample=false) {
  if (ms === null) throw new Error('领奖日志读取失败');
  await delay(ms);
  if (run.ended || ['unknown','finishing'].includes(run.status)) throw new Error('领奖窗口已关闭');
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
  if(sample)return pixels;
  const colors = new Set();
  for(let i=0;i<pixels.length;i+=4) colors.add(pixels.readUInt32LE(i));
  if(colors.size<20) throw new Error('游戏画面为空白');
  return (image.getSize().width>1600 ? image.resize({width:1600}) : image).toJPEG(85);
}
module.exports = {monitor,capture,rewardDelay};
