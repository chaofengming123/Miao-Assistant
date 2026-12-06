function maaProgress(text, startedAt) {
  const start = Date.parse(startedAt);
  if (!Number.isFinite(start)) return null;

  let progress = null;
  for (const line of text.split(/\r?\n/)) {
    const entry = /^\[(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3})\]\[\w+\]\[(TaskQueueViewModel|Bootstrapper)\]\s+<\d+>\s*(.*)$/.exec(line);
    if (!entry || !(Date.parse(entry[1].replace(' ', 'T')) >= start)) continue;
    const [, , logger, message] = entry;
    if (logger === 'Bootstrapper') {
      if (message === 'Existing instance window activated by a secondary launch') {
        progress = {state:'existing'};
      }
      continue;
    }
    if (/^(?:任务已全部完成|任務已全部完成|All task\(s\) completed)[!！]/i.test(message)) {
      return {state:'success', message};
    }
    if (/^(?:任务已结束[，,]\s*以下任务出现错误|任務已結束[，,]\s*以下任務出現錯誤|The task has finished, but errors occurred)/i.test(message)) {
      return {state:'failed', message};
    }
    if (/^(?:已停止|Has stopped)[。.!！]?$/i.test(message)) {
      return {state:'stopped', message};
    }
    if (message === 'LinkStart Enter') progress = {state:'running'};
  }
  return progress;
}

module.exports = {maaProgress};
