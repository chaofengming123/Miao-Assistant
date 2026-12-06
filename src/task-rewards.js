function rewardBox(title, groups, note = '', cost = '') {
  return `<div class="task-reward-box"><div class="task-reward-heading"><strong>${esc(title)}</strong>
    ${cost ? `<small>${esc(cost)}</small>` : ''}</div>
    ${groups.filter(group => group.names?.length).map(group => `<div class="task-reward-group">
      ${group.label ? `<small>${esc(group.label)}</small>` : ''}
      <div class="task-reward-list">${group.names.map(name => `<span>${esc(name)}</span>`).join('')}</div>
    </div>`).join('')}
    ${note ? `<small class="task-reward-note">${esc(note)}</small>` : ''}</div>`;
}

function choiceReward(field, value) {
  if (!field.rewardLabel) return '';
  const selected = (field.choices ?? []).filter(choice => Array.isArray(value) ? value.includes(choice.value) : choice.value === value);
  const items = (choice, expanded) => {
    const groups = choice.rewardGroups ?? [{names: choice.rewards ?? []}];
    const note = groups.some(group => group.names.length) ? '' : '本地资源暂未列出奖励。';
    const detail = rewardBox(expanded ? choice.label : field.rewardLabel, groups, note);
    return expanded ? `<details class="task-reward-choice"><summary>${esc(choice.label)}</summary>${detail}</details>` : detail;
  };
  if (!selected.length) return rewardBox(field.rewardLabel, [], '选择目标后查看本地奖励。');
  return selected.map(choice => items(choice, selected.length > 1)).join('');
}

let updateOpenMaaCatalog;
let latestMaaSyncStatus;
window.desk.onMaaRewardSync(status => {
  latestMaaSyncStatus = status;
  updateOpenMaaCatalog?.(status);
  if (status.phase !== 'syncing') $('[data-maa-reward-panel]')?.dispatchEvent(new Event('maa-rewards-updated'));
});

function maaSyncText(sync) {
  const format = new Intl.DateTimeFormat('zh-CN', {timeZone: 'Asia/Shanghai', month: 'numeric', day: 'numeric',
    hour: '2-digit', minute: '2-digit', hour12: false});
  const {activity, stages, items} = sync.times;
  const times = [activity, stages, items].filter(Number.isFinite);
  const last = times.length ? ' · 最近成功 ' + format.format(Math.max(...times)) : '';
  switch (sync.phase) {
    case 'ready': return 'MAA 今日掉落已同步' + last;
    case 'syncing': return '正在同步 MAA 今日掉落，先显示已有资料' + last;
    case 'partial': return '部分 MAA 资料已更新，其余沿用缓存或助手本地资料' + last;
    case 'failed': return '今日同步暂未成功，继续显示已有资料' + last;
    case 'cached': return '当前显示已缓存的 MAA 掉落资料' + last;
    default: return '当前显示 MAA 助手本地资料';
  }
}

async function openRewardCatalog(id) {
  updateOpenMaaCatalog = undefined;
  const previousSyncStatus = latestMaaSyncStatus;
  modal(`${game(id).name} · 副本与掉落`, `<section class="reward-catalog" aria-busy="true">
    <p class="subtitle" role="status">正在读取助手本地资料…</p></section>`, btn('关闭', 'close'), true);
  const host = $('.reward-catalog');
  try {
    const data = await call('assistant-reward-catalog', id);
    if (!host.isConnected) return;
    const categories = [
      ...(data.defaultFilter === 'recent' ? [{value: 'recent', label: '当前活动与周常常驻'}] : []),
      {value: 'all', label: '全部本地副本'}, ...data.filters
    ];
    const date = new Intl.DateTimeFormat('zh-CN', {timeZone: game(id).timezone, month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false});
    host.innerHTML = `${data.sync ? `<p class="reward-catalog-sync" data-catalog-sync role="status">${esc(maaSyncText(data.sync))}</p>` : ''}<div class="reward-catalog-controls">
      <label class="field"><span>副本分类</span><select data-catalog-category aria-label="副本分类">
        ${categories.map(item => `<option value="${esc(item.value)}">${esc(item.label)}</option>`).join('')}</select></label>
      <label class="field"><span>搜索奖励或副本</span><input type="search" data-catalog-search placeholder="输入道具、关卡或活动名称"></label>
      </div><div class="reward-catalog-list" data-catalog-rows></div>
      <div class="reward-catalog-pagination"><small data-catalog-count role="status"></small>
        <button type="button" class="small ghost" data-catalog-page="-1">上一页</button>
        <button type="button" class="small ghost" data-catalog-page="1">下一页</button></div>`;
    const select = $('[data-catalog-category]', host);
    const search = $('[data-catalog-search]', host);
    const results = $('[data-catalog-rows]', host);
    const previous = $('[data-catalog-page="-1"]', host);
    const next = $('[data-catalog-page="1"]', host);
    const indexRows = items => items.map(row => ({...row, match: [row.name, row.code, row.category, row.group, row.note,
      ...row.groups.flatMap(group => group.names)].filter(Boolean).join(' ').toLowerCase()}));
    let rows = indexRows(data.rows);
    const perPage = 40;
    let pageIndex = 0;

    function render() {
      const category = select.value;
      const query = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
      const matching = rows.filter(row => (category === 'all' || row.category === category ||
        (category === 'recent' && ['events', 'weekly'].includes(row.category))) && query.every(word => row.match.includes(word)));
      pageIndex = Math.min(pageIndex, Math.max(0, Math.ceil(matching.length / perPage) - 1));
      const start = pageIndex * perPage;
      results.innerHTML = matching.slice(start, start + perPage).map(item => {
        const name = item.code && item.code !== item.name && item.category !== 'weekly' ? `${item.name} · ${item.code}` : item.name;
        const group = item.group || categories.find(category => category.value === item.category)?.label;
        const timing = item.end ? ` · 至 ${date.format(item.end)}` : '';
        return `<article class="reward-catalog-row"><small>${esc((group || '') + timing)}</small>
          ${rewardBox(name, item.groups, item.note || (item.groups.length ? '' : '助手本地资源暂未列出奖励。'), item.cost)}</article>`;
      }).join('') || `<p class="empty">${category === 'events' && !query.length ? 'MAA 缓存里没有可确认正在开放的活动。' : '没有符合条件的副本。'}</p>`;
      $('[data-catalog-count]', host).textContent = matching.length ? `第 ${start + 1}–${Math.min(start + perPage, matching.length)} 条，共 ${matching.length} 条` : '共 0 条';
      previous.disabled = pageIndex === 0;
      next.disabled = start + perPage >= matching.length;
      results.scrollTop = 0;
    }

    const reset = () => { pageIndex = 0; render(); };
    select.addEventListener('change', reset);
    search.addEventListener('input', reset);
    for (const button of [previous, next]) button.addEventListener('click', () => { pageIndex += Number(button.dataset.catalogPage); render(); });
    host.setAttribute('aria-busy', 'false');
    render();
    search.focus();
    if (data.sync) {
      const syncStatus = $('[data-catalog-sync]', host);
      let revision = data.sync.revision;
      updateOpenMaaCatalog = async status => {
        if (!host.isConnected) { updateOpenMaaCatalog = undefined; return; }
        syncStatus.textContent = maaSyncText(status);
        if (status.phase === 'syncing' || revision === status.revision) return;
        revision = status.revision;
        try {
          const refreshed = await call('assistant-reward-catalog', id);
          if (!host.isConnected || refreshed.sync.revision !== revision) return;
          const scroll = results.scrollTop;
          rows = indexRows(refreshed.rows);
          syncStatus.textContent = maaSyncText(refreshed.sync);
          render();
          results.scrollTop = scroll;
        } catch { syncStatus.textContent = '已保留当前显示的掉落资料'; }
      };
      if (latestMaaSyncStatus !== previousSyncStatus) void updateOpenMaaCatalog(latestMaaSyncStatus);
    }
  } catch (error) {
    if (host.isConnected) {
      host.setAttribute('aria-busy', 'false');
      $('.subtitle', host).textContent = powerError(error);
    }
  }
}
