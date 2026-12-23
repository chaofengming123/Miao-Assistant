const fs = require('node:fs');
const path = require('node:path');

const GAME_NAMES = { arknights: '明日方舟', endfield: '明日方舟：终末地' };
const TOKEN_URL = 'https://bots.qq.com/app/getAppAccessToken';
const MESSAGE_API = 'https://api.sgroup.qq.com/v2';

function readQqSettings(executable) {
  if (!executable) throw new Error('请在管理台配置 BetterGI 的程序位置');
  let config;
  try {
    const file = path.join(path.dirname(executable), 'User', 'config.json');
    config = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')).notificationConfig;
  } catch {
    throw new Error('无法读取 BetterGI 的 QQ 通知设置');
  }
  const {qqAppId, qqClientSecret, qqOpenId, qqGroupOpenId} = config || {};
  const value = text => typeof text === 'string' ? text.trim() : '';
  const appId = value(qqAppId), clientSecret = value(qqClientSecret);
  const recipients = [
    { type: 'users', id: value(qqOpenId), label: '私聊' },
    { type: 'groups', id: value(qqGroupOpenId), label: '群聊' }
  ].filter(recipient => recipient.id);
  if (!config?.qqNotificationEnabled || !appId || !clientSecret || !recipients.length) {
    throw new Error('请在 BetterGI 启用 QQ 机器人并配置接收方');
  }
  return {appId, clientSecret, recipients};
}

async function postJson(fetcher, url, data, token) {
  const headers = {'Content-Type': 'application/json'};
  if (token) headers.Authorization = `QQBot ${token}`;
  let response, body;
  try {
    response = await fetcher(url, {
      method: 'POST', headers, body: JSON.stringify(data),
      redirect: 'error', signal: AbortSignal.timeout(8000)
    });
    body = await response.json().catch(() => null);
  } catch (error) {
    // The URL and server response may contain recipient IDs or credentials.
    if (error.name === 'TimeoutError' || error.name === 'AbortError') throw new Error('连接 QQ 机器人超时');
    throw new Error('无法连接 QQ 机器人');
  }
  if (!response.ok || (body?.code && Number(body.code) !== 0)) {
    const code = Number(body?.code);
    throw new Error(`QQ 接口返回 HTTP ${response.status}${Number.isSafeInteger(code) && code ? `（${code}）` : ''}`);
  }
  return body;
}

async function authorize(settings, fetcher = fetch) {
  const result = await postJson(fetcher, TOKEN_URL, {appId: settings.appId, clientSecret: settings.clientSecret});
  if (typeof result?.access_token !== 'string' || !result.access_token) throw new Error('QQ 机器人授权失败，请核对 BetterGI 的配置');
  return result.access_token;
}

async function notifyQqCompletion(run, executable, fetcher = fetch) {
  if (!Object.hasOwn(GAME_NAMES, run.game) || run.status !== 'success') return '';
  const end = new Date(run.ended).toLocaleString('zh-CN', {hour12: false});
  const result = run.game === 'arknights' ? 'MAA 已报告本轮任务全部完成' : '游戏已退出，MaaEnd 已关闭';
  const content = [`【喵办】${GAME_NAMES[run.game]}日常完成`, `完成时间 ${end}`, result, run.taskWarning ? "日常奖励已领取，部分子任务未完成，详情见运行记录" : "", run.dayWarning].filter(Boolean).join('\n');
  return sendText(executable,content,fetcher,'完成');
}

async function notifyQqStart(run,executable,fetcher=fetch){
  const {name,assistant}=run.config;
  const time=new Date().toLocaleString('zh-CN',{hour12:false});
  return sendText(executable,'【喵办】'+name+' · '+assistant+' 开始执行\n开始时间 '+time,fetcher,'开始');
}

async function notifyQqFailure(run,executable,fetcher=fetch,note=''){
  const name=({...GAME_NAMES,genshin:'原神',starrail:'崩坏：星穹铁道'})[run.game];
  if(!name&&!run.config?.custom)return '';
  const reason=run.failureReason||'请打开 DA 查看运行记录';
  return sendText(executable,['【喵办】'+(name||'自定义助手')+'执行失败',reason,require('./failure-report.cjs').explain(run),new Date().toLocaleString('zh-CN',{hour12:false})].join('\n'),fetcher,'失败',note);
}

async function sendText(executable,content,fetcher,kind,note=''){
  const settings=readQqSettings(executable);
  const token=await authorize(settings,fetcher);
  const errors = await Promise.all(settings.recipients.map(async ({type, id, label}) => {
    try {
      const message = await postJson(fetcher, `${MESSAGE_API}/${type}/${encodeURIComponent(id)}/messages`, {msg_type: 0, content:type==='users'&&note?content+'\n'+note:content}, token);
      if (!message?.id) throw new Error('QQ 未返回发送回执');
      return '';
    } catch (error) {
      return `${label}：${error.message}`;
    }
  }));
  const failures = errors.filter(Boolean);
  if (failures.length) throw new Error(`${failures.length < errors.length ? '部分接收方发送失败，' : ''}${failures.join('；')}`);
  return 'QQ '+kind+'通知已发送';
}

async function sendRewardImage(executable, jpeg, fetcher = fetch) {
  const settings = readQqSettings(executable);
  const owner = settings.recipients.find(recipient => recipient.type === 'users');
  if (!owner) throw new Error('未配置 QQ 私聊接收人');
  const token = await authorize(settings, fetcher);
  const endpoint = MESSAGE_API + '/users/' + encodeURIComponent(owner.id);
  const upload = await postJson(fetcher, endpoint + '/files', {
    file_type: 1, srv_send_msg: false, file_data: jpeg.toString('base64')
  }, token);
  if (!upload?.file_info) throw new Error('QQ 未返回图片凭据');
  const receipt = await postJson(fetcher, endpoint + '/messages', {
    msg_type: 7, media: {file_info: upload.file_info}
  }, token);
  if (!receipt?.id) throw new Error('QQ 未返回图片发送回执');
}

module.exports = {postJson,notifyQqStart,notifyQqFailure,sendRewardImage, readQqSettings, authorize, notifyQqCompletion};
