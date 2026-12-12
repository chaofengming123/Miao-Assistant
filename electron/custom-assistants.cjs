const fs = require('node:fs');
const path = require('node:path');
const {spawn} = require('node:child_process');
const {uid} = require('./domain.cjs');

function label(value, field) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text || text.length > 40 || /[<>"\x00-\x1f]/.test(text)) {
    throw new Error(field + '应为 1 到 40 个字符，不能含双引号、尖括号或控制字符');
  }
  return text;
}

function validateLaunch(c) {
  if (!/^[a-z]:[\\/].+\.exe$/i.test(c.path) || /[\x00-\x1f"<>|?*]/.test(c.path) ||
      c.path.slice(2).includes(':') || !fs.statSync(c.path,{throwIfNoEntry:false})?.isFile()) {
    throw new Error('请指定本机有效的助手 .exe 文件');
  }
  if (!Array.isArray(c.args) || c.args.length > 64 ||
      c.args.some(a => typeof a !== 'string' || /[\x00\r\n]/.test(a)) ||
      c.args.join(' ').length > 8000) throw new Error('启动参数无效，最多 64 行、8000 字符');
  if (!['manual','exitCode'].includes(c.completion) || c.openAcknowledged !== true)
    throw new Error('请确认程序来源、启动参数和完成方式');
}

function saveCustom(state, input) {
  const old = input.id && state.games.find(g => g.id === input.id);
  if (input.id && !old?.custom) throw new Error('自定义助手不存在');
  if (old && isBusy(state,old.id)) throw new Error('请先结束任务或取消排队');
  const c = {
    id:old?.id || 'custom-' + uid(), custom:true, glyph:'✦', color:'#61bcae', short:'CUSTOM',
    name:label(input.name,'游戏名称'), assistant:label(input.assistant,'助手名称'),
    path:String(input.path || '').trim(), args:input.args, completion:input.completion,
    openAcknowledged:input.openAcknowledged === true, server:label(input.server,'服务器'),
    timezone:input.timezone, reset:input.reset, timeout:Number(input.timeout),
    profile:'', versionDetected:'', checked:null, verifiedFingerprint:''
  };
  if (typeof c.timezone !== 'string' || !c.timezone) throw new Error('请填写时区');
  new Intl.DateTimeFormat('en',{timeZone:c.timezone});
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(c.reset)) throw new Error('刷新时间无效');
  if (!Number.isInteger(c.timeout) || c.timeout<1 || c.timeout>1440) throw new Error('超时应为 1 到 1440 分钟');
  validateLaunch(c);
  if (old) Object.assign(old,c);
  else { state.games.push(c); state.order.push(c.id); }
  return c.id;
}

function isBusy(state,id) {
  const q=state.queue;
  return q.pending.some(i=>i.game===id) ||
    state.runs.some(r=>r.game===id && (r.id===q.active || r.id===q.background));
}

function removeCustom(state,id) {
  const game=state.games.find(g=>g.id===id);
  if (!game?.custom) throw new Error('只能移除自定义助手');
  if (isBusy(state,id)) throw new Error('请先结束任务或取消排队');
  if (state.events.some(e=>e.game===id)) throw new Error('请先删除或转移该游戏的活动');
  // Keep only a label for history and previous daily confirmations.
  (state.removedNames ??= {})[id]=game.name;
  state.games=state.games.filter(g=>g.id!==id);
  state.order=state.order.filter(item=>item!==id);
}

function launchCustom(c) {
  validateLaunch(c);
  const child=spawn(c.path,c.args,{cwd:path.dirname(c.path),shell:false,stdio:'ignore'});
  // Attach before awaiting spawn so a short-lived CLI cannot lose its exit code.
  const exited=new Promise(resolve=>child.once('exit',(code,signal)=>resolve({code,signal})));
  return new Promise((resolve,reject)=>{
    child.once('error',reject);
    child.once('spawn',()=>{
      child.unref();
      resolve({pid:child.pid,exited});
    });
  });
}

module.exports={saveCustom,removeCustom,validateLaunch,launchCustom};
