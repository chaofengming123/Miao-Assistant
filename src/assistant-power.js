function maaStageOptions(choices,value,hide=false){
  const options=choices.filter(c=>c.open||!hide||c.value===value);
  if(!options.some(c=>c.value===value))options.push({value,label:value+' · 原配置',open:true});
  return options.map(c=>`<option value="${esc(c.value)}" ${c.value===value?'selected':''}>${esc(c.label)}${c.open?'':' · 今日未开放'}</option>`).join('');
}
function mountAssistantPower() {
  if (settingGame === 'starrail') return mountMarch7thPower();
  const form = $('#game-form');
  if (!form) return;
  const id = form.dataset.id;
  const panel = document.createElement('section');
  panel.className = 'march7th-power assistant-power';
  if (id === 'arknights') panel.dataset.maaRewardPanel = '';
  panel.setAttribute('aria-labelledby', 'assistant-power-title');
  const subject = {genshin: '清体力 · 树脂刷取', arknights: '清体力 · 理智作战', endfield: '清体力 · 理智刷取'}[id];
  panel.innerHTML = `<div class="section-heading"><h3 id="assistant-power-title">${esc(subject)}</h3>
    <div class="power-panel-tools"><button type="button" class="small" data-reward-catalog>副本与掉落</button>
    <button type="button" class="small ghost" data-native-read>${icon('refresh')}重新读取</button></div></div>
    <div data-native-body></div><p class="march7th-power-status" role="status" aria-live="polite"></p>`;
  form.before(panel);
  const body = $('[data-native-body]', panel);
  const read = $('[data-native-read]', panel);
  const status = $('.march7th-power-status', panel);
  const drafts = new Map();
  let view, target, taskQueue, rewardTimer, rewardVersion = 0, rendered = [];

  function show(message, error = false) {
    status.textContent = message;
    status.classList.toggle('inline-error', error);
  }

  function render(data, selected) {
    view = data;
    target = data.targets.find(item => item.id === selected) ?? data.targets[0];
    body.innerHTML = `${id==='arknights'?'':'<p class="assistant-power-profile">'+esc(data.profile)+'</p>'}
      ${target ? `<label class="field"><span>任务</span><select aria-label="要编辑的任务" data-native-target>
        ${data.targets.map(item => `<option value="${esc(item.id)}" ${item === target ? 'selected' : ''}>${esc(item.label)}</option>`).join('')}
      </select></label><div data-native-editor></div>
      <div class="form-actions"><button type="button" class="small primary" data-native-save>保存设置</button></div>` :
      `<p class="panel-desc">${esc(data.empty)}</p>`}`;
    if (target) updateEditor();
  }

  const getDraft = () => drafts.get(target.id) ?? {};
  const valueFor = (field, draft) => Object.hasOwn(draft, field.id) ? draft[field.id] : field.value;

  function updateEditor() {
    const advanced=body.querySelector('[data-advanced]')?.open;
    const draft = getDraft();
    rendered = assistantPowerFields(target.fields, draft);
    $('[data-native-editor]', body).innerHTML = `<div class="form-grid assistant-power-fields">${rendered.map((field, index) => {
      const value = valueFor(field, draft);
      let input = assistantPowerInput(field, index, value);
      if(field.maaRewards){
        const get=key=>valueFor(rendered.find(f=>f.id===key),draft);
        const manual=get('IsStageManually');
        const choices=rendered.find(f=>f.id==='stage').choices;
        const hide=get('HideUnavailableStage')&&!get('UseOptionalStage')&&!get('UseWeeklySchedule');
        if(field.id==='stage'&&!manual)input=`<label class="field"><span>首选关卡</span><select aria-label="首选关卡" data-native-field="${index}" data-stage>${maaStageOptions(choices,value,hide)}</select></label>`;
        if(field.id==='optional'&&!manual){
          const codes=value.split('\n').filter(Boolean);
          input=codes.concat('').map((code,i)=>`<label class="field"><span>备选关卡 ${i+1}</span><select data-optional="${i}" aria-label="备选关卡 ${i+1}">${maaStageOptions(choices,code).replace('当前 / 上次关卡',code?'移除此项':'添加备选关卡')}</select></label>`).join('');
        }
      }
      if (field.maaRewards) return `<div class="field full">${input}<div data-maa-reward="${index}" aria-live="polite"></div></div>`;
      if (!field.rewardLabel) return input;
      const fallback = rendered.find(item => item.id === field.rewardFallback);
      const detail = choiceReward(field, value || (fallback ? valueFor(fallback, draft) : value));
      return `<div class="field ${field.kind === 'multiple' ? 'full' : ''}">${input}${detail}</div>`;
    }).join('')}</div>
      ${target.hint ? `<small class="march7th-power-hint">${esc(target.hint)}</small>` : ''}`;
    if(id==='arknights'){
      const grid=$('.assistant-power-fields',body);
      const details=document.createElement('details');
      details.className='field full';details.dataset.advanced='';details.open=!!advanced;
      details.innerHTML='<summary>更多作战设置</summary><div class="form-grid"></div>';
      [...grid.children].slice(2).forEach(el=>details.lastChild.append(el));
      grid.append(details);
    }
    updateSave();
    updateStageRewards();
  }

  function updateStageRewards() {
    const version = ++rewardVersion;
    clearTimeout(rewardTimer);
    const fields = rendered.flatMap((field, index) => field.maaRewards ? [{index, field}] : []);
    if (!fields.length) return;
    const draft = getDraft();
    const requests = fields.map(({field, index}) => {
      const value = valueFor(field, draft);
      const codes = field.kind === 'textarea' ? value.split(/\r?\n/).map(code => code.trim()).filter(Boolean).slice(0, 19) : [value];
      return {index, codes};
    });
    const codes = [...new Set(requests.flatMap(request => request.codes))];
    rewardTimer = setTimeout(async () => {
      if (!panel.isConnected) return;
      try {
        const rewards = await call('maa-stage-rewards', codes);
        if (version !== rewardVersion || !panel.isConnected) return;
        for (const {index, codes} of requests) {
          const rows = rewards.filter(row => codes.includes(row.code));
          const host = $(`[data-maa-reward="${index}"]`, body);
          if (host) host.innerHTML = rows.map(({code, groups, note, cost}) => rewardBox(code || '当前/上次关卡', groups, note, cost)).join('');
        }
      } catch {
        if (version !== rewardVersion) return;
        for (const {index} of requests) {
          const host = $(`[data-maa-reward="${index}"]`, body);
          if (host) host.innerHTML = rewardBox('关卡奖励', [], '暂时无法读取 MAA 本地奖励。');
        }
      }
    }, 110);
  }

  function updateSave() {
    const draft = getDraft();
    const changed = rendered.some(field => JSON.stringify(valueFor(field, draft)) !== JSON.stringify(field.value));
    const valid = [...body.querySelectorAll('[data-native-field]')].every(input =>
      input.validity.valid || !Object.hasOwn(draft, rendered[Number(input.dataset.nativeField)].id));
    $('[data-native-save]', body).disabled = view.busy || !changed || !valid;
  }

  async function load(selected = target?.id) {
    read.disabled = true;
    body.replaceChildren();
    rewardVersion++;
    rendered = [];
    drafts.clear();
    show('正在读取助手设置…');
    try {
      render(await call('assistant-power', id), selected);
      show(view.busy ? '此助手正在运行、更新或等待核对。结束后可重新读取。' : '');
    } catch (error) { show(powerError(error), true); }
    finally { read.disabled = false; }
  }

  async function submit() {
    const draft = target ? getDraft() : {};
    const selected = target?.id;
    const controls = [...body.querySelectorAll('input, select, textarea, button')];
    const disabled = controls.map(control => control.disabled);
    const changes = target ? Object.fromEntries(rendered.filter(field => Object.hasOwn(draft, field.id))
      .map(field => [field.id, draft[field.id]])) : {};
    read.disabled = true;
    controls.forEach(control => { control.disabled = true; });
    show('正在保存清体力设置…');
    try {
      const data = await call('save-assistant-power', {id, selection: {revision: view.revision, target: selected, changes}});
      drafts.delete(selected);
      render(data, selected);
      show(`已保存到 ${game(id).assistant}。`);
      taskQueue?.refreshIfClean();
    } catch (error) {
      controls.forEach((control, index) => { control.disabled = disabled[index]; });
      show(powerError(error), true);
    } finally { read.disabled = false; }
  }

  function edit(event) {
    const input = event.target;
    if (input.matches('[data-native-target]') && event.type === 'change') {
      target = view.targets.find(item => item.id === input.value);
      updateEditor();
      show('');
      return;
    }
    if(event.type==='change' && input.matches('[data-optional]')){
      const draft=getDraft();
      const codes=valueFor(rendered.find(f=>f.id==='optional'),draft).split('\n').filter(Boolean);
      codes[Number(input.dataset.optional)]=input.value;
      draft.optional=codes.filter(Boolean).join('\n');
      drafts.set(target.id,draft);updateEditor();return;
    }
    if (!input.matches('[data-native-field]')) return;
    const field = rendered[Number(input.dataset.nativeField)];
    const branch = input.matches('[data-stage]') || ['toggle', 'select', 'multiple'].includes(field.kind);
    if (branch !== (event.type === 'change')) return;
    const draft = getDraft();
    if (field.kind === 'toggle') draft[field.id] = input.checked;
    else if (field.kind === 'select') draft[field.id] = field.choices.find(item => String(item.value) === input.value).value;
    else if (field.kind === 'multiple') draft[field.id] = [...body.querySelectorAll(`[data-native-field="${input.dataset.nativeField}"]:checked`)].map(el => el.value);
    else draft[field.id] = field.kind === 'number' ? input.valueAsNumber : input.value.trim();
    drafts.set(target.id, draft);
    if (branch) {
      updateEditor();
      [...body.querySelectorAll(`[data-native-field="${input.dataset.nativeField}"]`)].find(el => el.value === input.value)?.focus();
    } else {
      updateSave();
      if (field.maaRewards) updateStageRewards();
    }
  }

  body.addEventListener('input', edit);
  body.addEventListener('change', edit);
  body.addEventListener('click', event => {
    if (event.target.matches('[data-native-save]')) void submit();
  });
  read.addEventListener('click', () => void load());
  panel.addEventListener('maa-rewards-updated', () => {
    if(!drafts.size&&view&&!read.disabled)void load();
    else updateStageRewards();
    taskQueue?.refreshIfClean();
  });
  $('[data-reward-catalog]', panel).addEventListener('click', () => void openRewardCatalog(id));
  if (id === 'arknights' || id === 'endfield') {
    taskQueue = mountAssistantTaskQueue(id, panel, (addedFight, keyMap) => {
      if (drafts.size) show('队列已更新，请重新读取后再调整关卡。');
      else void load(id === 'arknights' ? addedFight ?? keyMap?.[target?.id] : target?.id);
    });
  }
  void load();
}

function assistantPowerFields(fields, draft, seen = new Set()) {
  return fields.flatMap(field => {
    if (seen.has(field.id)) return [];
    seen.add(field.id);
    const value = Object.hasOwn(draft, field.id) ? draft[field.id] : field.value;
    const children = field.kind === 'toggle' ? (value ? field.children : field.offChildren) ?? [] : [];
    const cases = (field.choices ?? []).filter(item => field.kind === 'select' && item.value === value ||
      field.kind === 'multiple' && value.includes(item.value));
    return [field, ...assistantPowerFields([...children, ...cases.flatMap(item => item.children ?? [])], draft, seen)];
  });
}

function assistantPowerInput(field, index, value) {
  const {kind, label, choices, placeholder, pattern} = field;
  const attr = `data-native-field="${index}"`;
  const title = esc(label);
  if (kind === 'toggle') return `<label class="checkline field full"><input type="checkbox" ${attr} ${value ? 'checked' : ''}>${title}</label>`;
  if (kind === 'multiple') return `<fieldset class="assistant-power-options field full"><legend>${title}</legend><div>
    ${choices.map(item => `<label class="checkline"><input type="checkbox" ${attr} value="${esc(item.value)}" ${value.includes(item.value) ? 'checked' : ''}>${esc(item.label)}</label>`).join('')}</div></fieldset>`;
  if (kind === 'select') return `<label class="field"><span>${title}</span><select ${attr} aria-label="${title}">
    ${choices.some(item => item.value === value) ? '' : `<option value="${esc(value)}" selected disabled>${esc(value || '请选择')}</option>`}
    ${choices.map(item => `<option value="${esc(item.value)}" ${item.value === value ? 'selected' : ''}>${esc(item.label)}</option>`).join('')}
  </select></label>`;
  if (kind === 'number') return `<label class="field"><span>${title}</span><input type="number" ${attr} min="${field.min}" max="${field.max}" value="${esc(value)}" required></label>`;
  if (kind === 'textarea') return `<label class="field full"><span>${title}</span><textarea ${attr} maxlength="2000">${esc(value)}</textarea></label>`;
  return `<label class="field"><span>${title}</span><input ${attr} value="${esc(value)}" maxlength="120" placeholder="${esc(placeholder || '')}"
    ${pattern ? `pattern="${esc(pattern.replace(/(?<!\\)-(?=\])/g, '\\-'))}"` : ''} ${choices ? `list="native-choices-${index}"` : ''}>
    ${choices ? `<datalist id="native-choices-${index}">${choices.map(item => `<option value="${esc(item.value)}" label="${esc(item.label)}"></option>`).join('')}</datalist>` : ''}</label>`;
}
