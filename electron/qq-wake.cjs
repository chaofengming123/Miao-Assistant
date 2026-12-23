const {configuredOrder}=require('./startup-run.cjs');
const fs = require('node:fs');
const path = require('node:path');
const {games,selected}=require('./qq-menu.cjs');
const targets = ['all',...games,...Array.from({length:15},(_,i)=>'pick-'+(i+1))];

function takeCommands(dir, order, now = Date.now()) {
  const jobs = new Set();
  const pending=new Set(fs.readdirSync(dir));
  for (const target of targets) {
    if(!pending.has('pending-'+target))continue;
    const file = path.join(dir, 'pending-' + target);
    const claimed = file + '.processing';
    try {
      fs.renameSync(file, claimed);
    } catch (error) {
      if (error.code === 'ENOENT') continue;
      throw error;
    }
    try {
      const age = now - Number(fs.readFileSync(claimed,'utf8')) * 1000;
      if (!(age >= -30000 && age < 180000)) continue;
      const batch=target.startsWith('pick-')?selected(Number(target.slice(5))):null;
      for (const id of batch?order.filter(g=>batch.includes(g)):target==='all'?order:[target]) jobs.add(id);
    } finally {
      fs.unlinkSync(claimed);
    }
  }
  return [...jobs];
}

function watchCommands({dir, store, queue, status, remote}) {
  const disabled = path.join(dir,'disabled');
  const enabled = store.state.settings.qqCommands !== false;
  if (!enabled) fs.writeFileSync(disabled,'1');
  else fs.rmSync(disabled,{force:true});
  const executable = store.state.games.find(g => g.id === 'genshin')?.path;
  if (executable) fs.writeFileSync(path.join(dir,'config-path.txt'),path.join(path.dirname(executable),'User','config.json'));
  let previous, finishing;
  function finish() {
    clearTimeout(finishing);
    finishing = setTimeout(() => {
      if (!queue.activeRuns.length && !store.state.queue.pending.length) remote();
    }, 3500);
  }
  function poll() {
    try {
      const ids = takeCommands(dir,configuredOrder(store.state));
      if (enabled && ids.length) {
        clearTimeout(finishing);
        queue.enqueue(ids,false);
      }
      if (!enabled) return;
      const file = path.join(dir,'status');
      const connected = Date.now()-fs.statSync(file).mtimeMs < 150000 &&
        ['ready','heartbeat'].includes(fs.readFileSync(file,'utf8'));
      if (previous !== connected) status(connected?'后台已连接':'等待后台连接');
      previous = connected;
    } catch (error) {
      if (previous !== false) status('后台监听异常');
      previous = false;
    }
  }
  if (remote) queue.on('batch-finished',finish);
  poll();
  if (remote && !queue.activeRuns.length && !store.state.queue.pending.length) finish();
  const timer = setInterval(poll,1500);
  return () => {
    clearInterval(timer);
    clearTimeout(finishing);
    if (remote) queue.off('batch-finished',finish);
  };
}
module.exports = {takeCommands,watchCommands};
