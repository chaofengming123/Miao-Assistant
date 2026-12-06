const fs = require('node:fs');
const {replaceConfig} = require('./assistant-config-file.cjs');

const officialApi = 'https://api.maa.plus/MaaAssistantArknights/api';
const releaseApi = 'https://raw.githubusercontent.com/MaaAssistantArknights/MaaRelease/main/MaaAssistantArknights/api';
const resource = 'https://raw.githubusercontent.com/MaaAssistantArknights/MaaResource/main/resource';
const resourceApi = 'https://api.github.com/repos/MaaAssistantArknights/MaaResource/contents/resource';
const resourceUrls = name => [`${resource}/${name}`, `${resourceApi}/${name}?ref=main`];
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const feeds = {
  activity: {
    urls: [officialApi + '/gui/StageActivityV2.json', releaseApi + '/gui/StageActivityV2.json'],
    valid: data => isRecord(data?.Official?.sideStoryStage) && Object.values(data).every(client =>
      isRecord(client) && Object.values(client.sideStoryStage ?? {}).every(group =>
        isRecord(group) && Array.isArray(group.Stages ?? group.stages) && (group.Stages ?? group.stages).every(stage =>
          isRecord(stage) && typeof stage.Value === 'string')))
  },
  stages: {
    urls: resourceUrls('stages.json'),
    valid: data => Array.isArray(data) && data.length > 0 && data.every(row =>
      typeof row?.code === 'string' && typeof row.stageId === 'string' && Array.isArray(row.dropInfos) &&
      row.dropInfos.every(drop => typeof drop?.itemId === 'string' && typeof drop.dropType === 'string'))
  },
  items: {
    urls: resourceUrls('item_index.json'),
    valid: data => isRecord(data) && Object.keys(data).length > 0 &&
      Object.values(data).every(item => typeof item?.name === 'string')
  }
};
const keys = Object.keys(feeds);
const maxBytes = 8 * 1024 * 1024;
const dayFormat = new Intl.DateTimeFormat('sv-SE', {timeZone: 'Asia/Shanghai'});
const day = timestamp => dayFormat.format(timestamp);

function restore(source) {
  try {
    const cache = JSON.parse(source);
    if (cache?.version !== 1 || !isRecord(cache.feeds)) return {};
    return Object.fromEntries(keys.flatMap(key => {
      const part = cache.feeds[key];
      return Number.isFinite(part?.at) && feeds[key].valid(part.data) ? [[key, part]] : [];
    }));
  } catch { return {}; }
}

class MaaRewardSync {
  constructor({file, fetchImpl = fetch, clock = Date.now, onChange = () => {}}) {
    Object.assign(this, {file, fetchImpl, clock, onChange});
    this.source = null;
    try { this.source = fs.readFileSync(file, 'utf8'); } catch {}
    this.parts = restore(this.source);
    this.cancelled = new AbortController();
  }

  status() {
    const today = day(this.clock());
    const times = Object.fromEntries(keys.map(key => [key, this.parts[key]?.at ?? null]));
    const fresh = Object.values(times).filter(at => at !== null && day(at) === today).length;
    const phase = this.flight ? 'syncing' : fresh === keys.length ? 'ready' :
      this.attemptDay === today ? (fresh ? 'partial' : 'failed') : (Object.values(times).some(at => at !== null) ? 'cached' : 'local');
    return {phase, times, revision: Object.values(times).join('|')};
  }

  syncToday() {
    if (this.flight) return this.flight;
    const today = day(this.clock());
    const missing = keys.filter(key => !this.parts[key] || day(this.parts[key].at) !== today);
    if (!missing.length || this.attemptDay === today || this.cancelled.signal.aborted) return Promise.resolve(this.status());
    this.attemptDay = today;
    this.flight = this.pull(missing).then(() => {
      this.flight = null;
      const status = this.status();
      if (!this.cancelled.signal.aborted) this.onChange(status);
      return status;
    });
    this.onChange(this.status());
    return this.flight;
  }

  async pull(missing) {
    const results = await Promise.allSettled(missing.map(key => this.download(feeds[key])));
    if (this.cancelled.signal.aborted) return;
    const updated = {...this.parts};
    results.forEach((result, index) => {
      if (result.status === 'fulfilled') updated[missing[index]] = result.value;
    });
    if (!results.some(result => result.status === 'fulfilled')) return;
    const source = JSON.stringify({version: 1, feeds: updated});
    try {
      replaceConfig(this.file, this.source, source);
      this.source = source;
    } catch {
      // Valid downloads still serve this window if the cache cannot be persisted.
    }
    this.parts = updated;
  }

  async download(feed) {
    let failure;
    for (const url of feed.urls) {
      if (this.cancelled.signal.aborted) throw this.cancelled.signal.reason;
      try {
        const signal = AbortSignal.any([this.cancelled.signal, AbortSignal.timeout(12000)]);
        const accept = url.startsWith(resourceApi) ? 'application/vnd.github.raw+json' : 'application/json';
        const response = await this.fetchImpl(url, {signal, headers: {Accept: accept}});
        if (!response.ok || Number(response.headers.get('content-length')) > maxBytes) throw new Error('MAA 数据响应无效');
        const body = await response.text();
        const data = body.length <= maxBytes ? JSON.parse(body.replace(/^\uFEFF/, '')) : null;
        if (!feed.valid(data)) throw new Error('MAA 数据格式无效');
        return {at: this.clock(), data};
      } catch (error) { failure = error; }
    }
    throw failure;
  }

  dispose() { this.cancelled.abort(); }
}

module.exports = {MaaRewardSync};
