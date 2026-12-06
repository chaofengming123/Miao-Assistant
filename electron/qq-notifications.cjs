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
  const settings = readQqSettings(executable);
  const token = await authorize(settings, fetcher);
  const end = new Date(run.ended).toLocaleString('zh-CN', {hour12: false});
  const result = run.game === 'arknights' ? 'MAA 已报告本轮任务全部完成' : '游戏已退出，MaaEnd 已关闭';
  const content = [`【日常助手】${GAME_NAMES[run.game]}日常完成`, `完成时间 ${end}`, result, run.dayWarning].filter(Boolean).join('\n');
  const errors = await Promise.all(settings.recipients.map(async ({type, id, label}) => {
    try {
      const message = await postJson(fetcher, `${MESSAGE_API}/${type}/${encodeURIComponent(id)}/messages`, {msg_type: 0, content}, token);
      if (!message?.id) throw new Error('QQ 未返回发送回执');
      return '';
    } catch (error) {
      return `${label}：${error.message}`;
    }
  }));
  const failures = errors.filter(Boolean);
  if (failures.length) throw new Error(`${failures.length < errors.length ? '部分接收方发送失败，' : ''}${failures.join('；')}`);
  return 'QQ 完成通知已发送';
}

module.exports = {readQqSettings, authorize, notifyQqCompletion};
