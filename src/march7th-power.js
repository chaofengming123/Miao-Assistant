function mountMarch7thPower() {
  const form = $('#game-form[data-id="starrail"]');
  if (!form) return;
  const panel = document.createElement('section');
  panel.className = 'march7th-power';
  panel.setAttribute('aria-labelledby', 'march7th-power-title');
  panel.innerHTML = `<div class="section-heading">
    <h3 id="march7th-power-title">清体力 · 目标副本</h3>
    <div class="power-panel-tools"><button type="button" class="small" data-reward-catalog>副本与掉落</button>
    <button type="button" class="small ghost" data-power-read>${icon('refresh')}重新读取</button></div>
  </div><div data-power-fields></div><p class="march7th-power-status" role="status" aria-live="polite"></p>`;
  form.before(panel);
  const fields = $('[data-power-fields]', panel);
  const message = $('.march7th-power-status', panel);
  const read = $('[data-power-read]', panel);
  let view;

  function show(text, error = false) {
    message.textContent = text;
    message.classList.toggle('inline-error', error);
  }

  function render(data) {
    view = data;
    const hints = [];
    if (!data.enabled) hints.push('三月七已关闭清体力，完整运行会跳过此任务。');
    if (data.hasPlan) hints.push(data.continueAfterPlan
      ? '体力计划优先执行，完成后才刷默认副本。'
      : '体力计划优先执行，完成后本轮停止清体力。');
    if (data.multiAccount) hints.push('这里修改三月七的全局默认设置，多账号专属设置可能覆盖它。');
    fields.innerHTML = `<div class="form-grid">
      <label class="field"><span>副本类型</span><select data-power-type>
        ${data.types.some(item => item.type === data.type) ? '' : '<option value="">请选择副本类型</option>'}
        ${data.types.map(({type}) => `<option value="${esc(type)}" ${type === data.type ? 'selected' : ''}>${esc(type)}</option>`).join('')}
      </select></label>
      <label class="field"><span>默认副本</span><select data-power-name></select></label>
    </div>
    <div data-power-rewards aria-live="polite"></div>
    ${data.cultivation === null ? '' : `<label class="checkline march7th-power-mode"><input type="checkbox" data-power-cultivation ${data.cultivation ? 'checked' : ''}>优先使用培养目标识别出的副本</label>`}
    <small class="march7th-power-help" data-power-help></small>
    ${hints.length ? `<small class="march7th-power-hint">${hints.join('<br>')}</small>` : ''}
    <div class="form-actions"><button type="button" class="small primary" data-power-save>保存目标副本</button></div>`;
    if (!data.types.some(item => item.type === data.type)) $('[data-power-type]', fields).value = '';
    updateNames();
  }

  function updateNames() {
    const entry = view.types.find(item => item.type === $('[data-power-type]', fields).value);
    const name = $('[data-power-name]', fields);
    const options = entry?.options ?? [];
    name.innerHTML = `${options.some(option => option.name === entry?.current) ? '' : '<option value="">请选择副本</option>'}${options.map(option =>
      `<option value="${esc(option.name)}">${esc(option.detail && option.detail !== option.name ? `${option.name} · ${option.detail}` : option.name)}</option>`
    ).join('')}`;
    name.value = options.some(option => option.name === entry?.current) ? entry.current : '';
    name.disabled = !entry;
    updateSave();
  }

  function updateSave() {
    const type = $('[data-power-type]', fields).value;
    const name = $('[data-power-name]', fields).value;
    const cultivation = $('[data-power-cultivation]', fields)?.checked ?? null;
    const current = view.types.find(item => item.type === view.type)?.current;
    const option = view.types.find(item => item.type === type)?.options.find(item => item.name === name);
    const rewards = option?.rewards ?? [];
    const note = name === '无' ? '当前选择为跳过。' : !name ? '选择副本后查看奖励。' :
      rewards.length ? '' : '三月七本地资源暂未列出奖励。';
    $('[data-power-rewards]', fields).innerHTML = rewardBox('副本奖励', [{names: rewards}], note);
    $('[data-power-save]', fields).disabled = view.busy || !name ||
      (view.type === type && current === name && view.cultivation === cultivation);
    $('[data-power-help]', fields).textContent = cultivation
      ? '要按所选副本刷取，可取消勾选培养目标优先。'
      : '保存后，下次清体力会读取三月七的最新设置。';
  }

  async function load() {
    read.disabled = true;
    fields.replaceChildren();
    show('正在读取三月七的副本设置…');
    try {
      const data = await call('march7th-power');
      render(data);
      show(data.busy ? '三月七正在忙，请结束任务或更新后重新读取。' : '');
    } catch (error) {
      show(powerError(error), true);
    } finally {
      read.disabled = false;
    }
  }

  async function save() {
    const selection = {
      revision: view.revision,
      type: $('[data-power-type]', fields).value,
      name: $('[data-power-name]', fields).value,
      cultivation: $('[data-power-cultivation]', fields)?.checked ?? null
    };
    read.disabled = true;
    for (const element of fields.querySelectorAll('input, select, button')) element.disabled = true;
    show('正在保存副本设置…');
    try {
      const data = await call('save-march7th-power', selection);
      render(data);
      show('已保存到三月七。');
    } catch (error) {
      for (const element of fields.querySelectorAll('input, select')) element.disabled = false;
      updateSave();
      show(powerError(error), true);
    } finally {
      read.disabled = false;
    }
  }

  read.addEventListener('click', load);
  $('[data-reward-catalog]', panel).addEventListener('click', () => void openRewardCatalog('starrail'));
  fields.addEventListener('click', event => {
    if (event.target.matches('[data-power-save]')) void save();
  });
  fields.addEventListener('change', event => {
    if (event.target.matches('[data-power-type]')) updateNames();
    else updateSave();
  });
  void load();
}

function powerError(error) {
  return error.message.replace(/^Error invoking remote method '[^']+': Error: /, '');
}
