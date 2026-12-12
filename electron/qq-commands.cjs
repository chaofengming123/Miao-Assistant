const {readQqSettings, authorize} = require('./qq-notifications.cjs');

const targets = new Map([
  ['执行所有每日任务', 'all'],
  ['执行原神每日任务', 'genshin'],
  ['执行星铁每日任务', 'starrail'],
  ['执行明日方舟每日任务', 'arknights'],
  ['执行终末地每日任务', 'endfield']
]);

function command(event, owner, now = Date.now()) {
  const message = event?.d;
  if (!owner || event?.op !== 0 || event.t !== 'C2C_MESSAGE_CREATE' ||
      message?.author?.user_openid !== owner || !message.id ||
      typeof message.content !== 'string') return;
  const age = now - Date.parse(message.timestamp);
  if (!Number.isFinite(age) || age < -30000 || age > 120000) return;
  return targets.get(message.content.trim());
}

function listenForCommands({executable, dispatch, status}) {
  const received = new Map();
  let stopped = false, socket, retry, failures = 0;
  async function connect() {
    try {
      const settings = readQqSettings(executable());
      const owner = settings.recipients.find(r => r.type === 'users')?.id;
      if (!owner) throw new Error('未设置私聊接收人');
      const token = await authorize(settings);
      const response = await fetch('https://api.sgroup.qq.com/gateway/bot', {
        headers: {Authorization: 'QQBot ' + token}, redirect: 'error', signal: AbortSignal.timeout(8000)
      });
      const url = new URL((await response.json()).url);
      if (!response.ok || url.origin !== 'wss://api.sgroup.qq.com') throw new Error('网关不可用');
      if (stopped) return;
      const ws = socket = new WebSocket(url.href);
      let seq = null, acknowledged = true, heartbeat;
      const deadline = setTimeout(() => ws.close(), 20000);
      ws.onclose = () => {
        clearTimeout(deadline);
        clearInterval(heartbeat);
        reconnect();
      };
      ws.onerror = () => ws.close();
      ws.onmessage = ({data}) => {
        if (stopped || ws.readyState !== 1) return;
        try {
          const event = JSON.parse(data);
          if (event.s != null) seq = event.s;
          if (event.op === 10 && !heartbeat) {
            const ms = event.d.heartbeat_interval;
            if (!Number.isFinite(ms) || ms < 1000) return ws.close();
            ws.send(JSON.stringify({op:2, d:{token:'QQBot ' + token, intents:1 << 25, shard:[0,1], properties:{}}}));
            heartbeat = setInterval(() => {
              if (!acknowledged || ws.readyState !== 1) return ws.close();
              acknowledged = false;
              ws.send(JSON.stringify({op:1, d:seq}));
            }, ms);
          } else if (event.op === 11) acknowledged = true;
          else if (event.op === 7 || event.op === 9) ws.close();
          else if (event.t === 'READY') {
            failures = 0;
            clearTimeout(deadline);
            status('已连接');
          } else {
            const target = command(event, owner);
            if (!target || received.has(event.d.id)) return;
            const current = readQqSettings(executable());
            if (current.appId !== settings.appId || !current.recipients.some(r => r.type === 'users' && r.id === owner)) return ws.close();
            for (const [id, time] of received) if (time < Date.now() - 180000) received.delete(id);
            received.set(event.d.id, Date.now());
            dispatch(target);
          }
        } catch { ws.close(); }
      };
    } catch { reconnect(); }
  }
  function reconnect() {
    if (stopped) return;
    status('连接异常，正在重试');
    retry = setTimeout(connect, Math.min(300000, 5000 * 2 ** Math.min(failures++, 6)));
  }
  void connect();
  return () => {
    stopped = true;
    clearTimeout(retry);
    socket?.close();
  };
}
module.exports = {command, listenForCommands};
