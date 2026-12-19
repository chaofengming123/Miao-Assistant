function mountAssistantTaskQueue(id, after, onSaved) {
  const panel = document.createElement('section');
  panel.className = 'march7th-power assistant-task-queue';
  panel.setAttribute('aria-labelledby', 'assistant-queue-title');
  panel.innerHTML = `<div class="section-heading"><h3 id="assistant-queue-title">每日任务队列</h3>
    <button type="button" class="small ghost" data-queue-read>${icon('refresh')}重新读取</button></div>
    <div data-native-queue></div><p class="march7th-power-status" role="status" aria-live="polite"></p>`;
  if(id==='arknights'){
    after.before(panel);
    panel.dataset.maaRewardPanel='';
    const tools=document.createElement('div');
    tools.className='power-panel-tools';
    const catalog=document.createElement('button');
    catalog.type='button';catalog.className='small';catalog.textContent='副本与掉落';
    catalog.dataset.rewardCatalog='';
    catalog.onclick=()=>void openRewardCatalog(id);
    tools.append(catalog,$('[data-queue-read]',panel));
    $('.section-heading',panel).append(tools);
    panel.addEventListener('maa-rewards-updated',()=>{
      if(!drafts.size&&!read.disabled&&!$('.assistant-power-add[open]',body)&&!$('[data-task-fields]'))void load(true);
    });
  }else after.after(panel);
  const body = $('[data-native-queue]', panel);
  const read = $('[data-queue-read]', panel);
  const status = $('.march7th-power-status', panel);
  const drafts = new Map();
  let view, scope, busy = false, dragged = null;

  function show(text, error = false) {
    status.textContent = text;
    status.classList.toggle('inline-error', error);
  }

  function rows() { return drafts.get(scope.id) ?? scope.rows; }

  function changeRows(changed) {
    if (JSON.stringify(changed) === JSON.stringify(scope.rows)) drafts.delete(scope.id);
    else drafts.set(scope.id, changed);
    render();
  }

  function render() {
    if (!scope) {
      body.innerHTML = '<p class="panel-desc">当前没有可编辑的助手队列。</p>';
      return;
    }
    const expanded = body.querySelector('[data-task-list]')?.open;
    const current = rows();
    const choices = scope.choices.filter(choice => !choice.single || !current.some(row => row.type === choice.type));
    const changed = drafts.has(scope.id);
    body.innerHTML = `
      ${id === 'endfield' ? `<label class="field"><span>任务实例</span><select aria-label="任务实例" data-queue-scope>
        ${view.scopes.map(item => `<option value="${esc(item.id)}" ${item.id === scope.id ? 'selected' : ''}>${esc(item.label)}${item.active ? '（当前运行）' : ''}</option>`).join('')}
      </select></label>` : ''}
      <ol class="assistant-task-list" aria-label="任务顺序">${current.map((row, index) => `<li data-queue-row="${index}" draggable="${!busy}">
        <span class="assistant-task-position" aria-hidden="true">${index + 1}</span>
        <label class="checkline assistant-task-name"><input type="checkbox" data-queue-enable="${index}" ${row.enabled ? 'checked' : ''} ${busy ? 'disabled' : ''}>
          <span>${esc(row.label)}</span>${row.detail ? `<small>${esc(row.detail)}</small>` : ''}${row.pre ? '<small>前置</small>' : ''}${row.key === undefined ? '<small>待添加</small>' : ''}</label>
        <div class="assistant-task-actions">
          ${row.fields?.length?`<button type="button" class="small ghost" data-task-settings aria-label="设置 ${esc(row.label)}" ${busy?'disabled':''}>${row.changes?'已修改':'设置'}</button>`:''}
          <button type="button" class="icon ghost" data-queue-move="-1" aria-label="上移 ${esc(row.label)}" ${index === 0 || !!current[index - 1].pre !== !!row.pre || busy ? 'disabled' : ''}>${icon('up')}</button>
          <button type="button" class="icon ghost" data-queue-move="1" aria-label="下移 ${esc(row.label)}" ${index === current.length - 1 || !!current[index + 1].pre !== !!row.pre || busy ? 'disabled' : ''}>${icon('down')}</button>
          <button type="button" class="icon ghost" data-queue-remove aria-label="删除 ${esc(row.label)}" ${busy ? 'disabled' : ''}>${icon('close')}</button>
        </div></li>`).join('')}</ol>
      ${current.length ? '' : '<p class="panel-desc">这个队列还没有任务。</p>'}
      ${choices.length ? `<details class="assistant-power-add"><summary>＋ 添加任务</summary>
        <div class="form-grid"><label class="field"><span>任务类型</span><select aria-label="任务类型" data-queue-type>
          ${choices.map(item => `<option value="${esc(item.type)}">${esc(item.label)}</option>`).join('')}
        </select></label><label class="field"><span>任务名称</span><input data-queue-name maxlength="80" placeholder="留空沿用任务名称"></label></div>
        ${view.stages?`<div data-new-fight ${choices[0]?.type==='Fight'?'':'hidden'}><label class="field"><span>关卡</span><select data-new-stage aria-label="新增作战关卡">${maaStageOptions(view.stages,'',true)}</select></label></div>`:''}
        <label class="checkline assistant-power-enable"><input type="checkbox" data-queue-new-enable>加入后启用</label>
        <div class="form-actions"><button type="button" class="small" data-queue-add ${busy ? 'disabled' : ''}>加入队列</button></div>
      </details>` : ''}
      <div class="form-actions"><button type="button" class="small primary" data-queue-save ${!changed || busy || view.busy ? 'disabled' : ''}>保存队列</button>
        ${changed ? `<button type="button" class="small ghost" data-queue-undo ${busy ? 'disabled' : ''}>撤销修改</button>
        ` : ''}</div>`;
    if(id==='arknights'){
      const list=$('.assistant-task-list',body);
      const add=$('.assistant-power-add',body);
      const actions=body.lastElementChild;
      const details=document.createElement('details');
      details.dataset.taskList='';
      details.open=expanded||changed;
      details.innerHTML='<summary>任务与设置 · '+current.length+' 项</summary>';
      list.before(details);
      details.append(list);
      if(add)details.before(add);
      actions.hidden=!changed;
    }
  }

  function accept(data, wanted) {
    view = data;
    scope = data.scopes.find(item => item.id === (wanted ?? data.defaultScope)) ?? data.scopes[0];
    render();
  }

  async function load(preserveDraft = false) {
    if (busy) return;
    read.disabled = true;
    show('正在读取助手队列…');
    try {
      const data = await call('assistant-task-queue', id);
      if (preserveDraft && drafts.size) { show('队列有待保存的调整。'); return; }
      drafts.clear();
      accept(data, scope?.id);
      show(data.busy ? '此助手正在执行或等待核对，结束后可保存。' : '');
    } catch (error) { show(powerError(error), true); }
    finally { read.disabled = false; }
  }

  async function save() {
    if (busy || !drafts.has(scope.id)) return;
    const selected = scope.id;
    const edits = rows().map(({key, type, name, enabled, stage, changes}) => key === undefined ? {type, name, enabled, stage} : {key, enabled, changes});
    busy = true;
    read.disabled = true;
    render();
    show('正在保存队列…');
    try {
      const data = await call('save-assistant-task-queue', {id, draft: {revision: view.revision, scope: selected, rows: edits}});
      drafts.delete(selected);
      busy = false;
      accept(data, selected);
      show('已保存助手任务队列。');
      onSaved?.(data.addedFight, data.keyMap);
    } catch (error) { show(powerError(error), true); }
    finally { busy = false; read.disabled = false; render(); }
  }

  function editTask(index) {
    const row=rows()[index], revision=view.revision, scopeId=scope.id;
    const draft={...row.changes};
    const staged=drafts.has(scopeId);
    const footer=btn('取消','close','','ghost')+
      '<button type="button" class="primary" data-apply-task disabled>'+(staged?'应用到队列':'保存设置')+'</button>';
    modal('任务设置 · '+row.label,'<div data-task-fields class="form-grid"></div><p id="form-error" role="alert"></p>',footer,true);
    const host=$('[data-task-fields]'), apply=$('[data-apply-task]');
    let visible,rewardTimer,rewardVersion=0;
    const valueFor=field=>Object.hasOwn(draft,field.id)?draft[field.id]:field.value;
    function updateStageRewards() {
      const container=host;
      const version = ++rewardVersion;
      clearTimeout(rewardTimer);
      const fields = visible.flatMap((field, index) => field.maaRewards ? [{index, field}] : []);
      if (!fields.length) return;

      const requests = fields.map(({field, index}) => {
        const value = valueFor(field);
        const codes = field.kind === 'textarea' ? value.split(/\r?\n/).map(code => code.trim()).filter(Boolean).slice(0, 19) : [value];
        return {index, codes};
      });
      const codes = [...new Set(requests.flatMap(request => request.codes))];
      rewardTimer = setTimeout(async () => {
        if (!container.isConnected) return;
        try {
          const rewards = await call('maa-stage-rewards', codes);
          if (version !== rewardVersion || !container.isConnected) return;
          for (const {index, codes} of requests) {
            const rows = rewards.filter(row => codes.includes(row.code));
            const host = $(`[data-maa-reward="${index}"]`, container);
            if (host) host.innerHTML = rows.map(({code, groups, note, cost}) => rewardBox(code || '当前/上次关卡', groups, note, cost)).join('');
          }
        } catch {
          if (version !== rewardVersion) return;
          for (const {index} of requests) {
            const host = $(`[data-maa-reward="${index}"]`, container);
            if (host) host.innerHTML = rewardBox('关卡奖励', [], '暂时无法读取 MAA 本地奖励。');
          }
        }
      }, 110);
    }
    function changes(){
      return Object.fromEntries(visible.filter(f=>Object.hasOwn(draft,f.id)&&JSON.stringify(draft[f.id])!==JSON.stringify(f.value))
        .map(f=>[f.id,draft[f.id]]));
    }
    function refreshButton(){apply.disabled=view.busy||!Object.keys(changes()).length;}
    function paint(){
      visible=assistantPowerFields(row.fields,draft);
      host.innerHTML=visible.map((field,index)=>{
        const value=valueFor(field);
        let input = assistantPowerInput(field, index, value);
        if(field.maaRewards){
          const get=key=>valueFor(visible.find(f=>f.id===key));
          const manual=get('IsStageManually');
          const choices=visible.find(f=>f.id==='stage').choices;
          const hide=get('HideUnavailableStage')&&!get('UseOptionalStage')&&!get('UseWeeklySchedule');
          if(field.id==='stage'&&!manual)input=`<label class="field"><span>首选关卡</span><select aria-label="首选关卡" data-native-field="${index}" data-stage>${maaStageOptions(choices,value,hide)}</select></label>`;
          if(field.id==='optional'&&!manual){
            const codes=value.split('\n').filter(Boolean);
            input=codes.concat('').map((code,i)=>`<label class="field"><span>备选关卡 ${i+1}</span><select data-optional="${i}" aria-label="备选关卡 ${i+1}">${maaStageOptions(choices,code).replace('当前 / 上次关卡',code?'移除此项':'添加备选关卡')}</select></label>`).join('');
          }
        }
        if (field.maaRewards) return `<div class="field full">${input}<div data-maa-reward="${index}" aria-live="polite"></div></div>`;
        return input;
      }).join('');
      refreshButton();
      updateStageRewards();
    }
    function update(e){
      const input=e.target;
      if(e.type==='change'&&input.matches('[data-optional]')){
        const codes=valueFor(visible.find(f=>f.id==='optional')).split('\n').filter(Boolean);
        codes[Number(input.dataset.optional)]=input.value;
        draft.optional=codes.filter(Boolean).join('\n');
        paint();return;
      }
      if(!input.matches('[data-native-field]'))return;
      const i=Number(input.dataset.nativeField), f=visible[i];
      const branch=input.matches('select,[type=checkbox]');
      if(branch!==(e.type==='change'))return;
      if(f.kind==='toggle')draft[f.id]=input.checked;
      else if(f.kind==='multiple')draft[f.id]=[...host.querySelectorAll('[data-native-field="'+i+'"]:checked')].map(el=>el.value);
      else if(f.kind==='select')draft[f.id]=f.choices.find(c=>String(c.value)===input.value).value;
      else draft[f.id]=f.kind==='number'?input.valueAsNumber:input.value;
      if(branch){
        const scroll=host.closest('.modal').scrollTop;
        paint();
        [...host.querySelectorAll('[data-native-field="'+i+'"]')].find(el=>el.value===input.value)?.focus({preventScroll:true});
        host.closest('.modal').scrollTop=scroll;
      }else {refreshButton();if(f.maaRewards)updateStageRewards();}
    }
    host.addEventListener('input',update);
    host.addEventListener('change',update);
    apply.onclick=()=>{
      if(busy||revision!==view.revision||scope.id!==scopeId||rows()[index]?.key!==row.key){
        $('#form-error').textContent='队列已更新，请重新打开设置';return;
      }
      const patch=changes();
      for(const input of host.querySelectorAll('[data-native-field]')){
        if(Object.hasOwn(patch,visible[input.dataset.nativeField].id)&&!input.reportValidity())return;
      }
      const edited={...row};
      if(Object.keys(patch).length)edited.changes=patch;
      else delete edited.changes;
      closeModal();
      changeRows(rows().map((r,i)=>i===index?edited:r));
      if(!staged)void save();
      else show('修改将在保存队列后生效');
    };
    paint();
  }

  function move(from, to) {
    const changed = [...rows()];
    if (!Number.isInteger(from) || !Number.isInteger(to) || from === to || !changed[from] || !changed[to] ||
        !!changed[from].pre !== !!changed[to].pre) return;
    changed.splice(to, 0, changed.splice(from, 1)[0]);
    changeRows(changed);
  }

  body.addEventListener('change', event => {
    if (busy) return;
    const input = event.target;
    if(input.matches('[data-queue-type]') && view.stages){
      $('[data-new-fight]',body).hidden=input.value!=='Fight';
    } else if (input.matches('[data-queue-scope]')) {
      scope = view.scopes.find(row => row.id === input.value);
      render();
      show('');
    } else if (input.matches('[data-queue-enable]')) {
      const index = Number(input.dataset.queueEnable);
      changeRows(rows().map((row, i) => i === index ? {...row, enabled: input.checked} : row));
    }
  });
  body.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button || busy) return;
    const index = Number(button.closest('[data-queue-row]')?.dataset.queueRow);
    if(button.matches('[data-task-settings]'))editTask(index);
    else if (button.matches('[data-queue-move]')) move(index, index + Number(button.dataset.queueMove));
    else if (button.matches('[data-queue-remove]')) changeRows(rows().filter((_, i) => i !== index));
    else if (button.matches('[data-queue-undo]')) changeRows(scope.rows);
    else if (button.matches('[data-queue-save]')) void save();
    else if (button.matches('[data-queue-add]')) {
      const choice = scope.choices.find(item => item.type === $('[data-queue-type]', body).value);
      if (!choice) return;
      const name = $('[data-queue-name]', body).value.trim();
      const row = {type: choice.type, label: name || choice.label, name, pre: !!choice.pre, enabled: $('[data-queue-new-enable]', body).checked};
      if(view.stages && choice.type==='Fight'){
        row.stage=$('[data-new-stage]',body).value;
        row.detail=row.stage||'当前 / 上次关卡';
      }
      const changed = [...rows(), row].sort((a, b) => Number(!!b.pre) - Number(!!a.pre));
      changeRows(changed);
    }
  });
  body.addEventListener('dragstart', event => {
    if (busy) return;
    dragged = event.target.closest('[data-queue-row]') ?? null;
    if (dragged) { event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', dragged.dataset.queueRow); }
  });
  body.addEventListener('dragover', event => {
    if (dragged && event.target.closest('[data-queue-row]')) event.preventDefault();
  });
  body.addEventListener('drop', event => {
    const to = event.target.closest('[data-queue-row]');
    if (!dragged || !to) return;
    event.preventDefault();
    move(Number(dragged.dataset.queueRow), Number(to.dataset.queueRow));
    dragged = null;
  });
  body.addEventListener('dragend', () => { dragged = null; });
  read.addEventListener('click', () => void load());
  void load();
  return {refreshIfClean: () => { if (!drafts.size) void load(true); }};
}
