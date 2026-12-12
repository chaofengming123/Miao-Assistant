function customForm(g={}) {
  return `<form id="custom-form" data-id="${esc(g.id)}">
    <div class="form-grid">
      <label class="field"><span>游戏名称</span><input name="name" required maxlength="40" list="custom-games" placeholder="如 绝区零" value="${esc(g.name)}">
        <datalist id="custom-games"><option value="绝区零"></option><option value="星布谷地"></option></datalist></label>
      <label class="field"><span>助手名称</span><input name="assistant" required maxlength="40" placeholder="填写本机助手名称" value="${esc(g.assistant)}"></label>
      <label class="field full"><span>助手程序</span><div class="input-row">
        <input name="path" required placeholder="选择可信的 .exe 文件" value="${esc(g.path)}">${btn(icon('folder'),'custom-pick','aria-label="选择助手程序"')}</div></label>
      <label class="field full"><span>启动参数（可选）</span>
        <textarea rows="3" name="args" maxlength="8000" placeholder="每行一个参数，包含空格也无需加引号">${esc((g.args||[]).join('\n'))}</textarea>
        <small>按助手文档填写。留空时请先在助手中开启启动后自动执行。参数会保存在本机和导出备份中，请勿填写密钥。</small></label>
      <label class="field full"><span>如何确认日常完成</span>
        <select name="completion"><option value="manual">手动核对后继续（推荐）</option><option value="exitCode" ${g.completion==='exitCode'?'selected':''}>助手退出码为 0 时标记完成</option></select>
        <small>仅当助手会等待整轮结束且用退出码报告成败时，才选自动确认。喵办不会强制关闭该助手。</small></label>
      <label class="field"><span>游戏服务器</span><input name="server" required maxlength="40" value="${esc(g.server||'国服')}"></label>
      <label class="field"><span>服务器时区</span><input name="timezone" required value="${esc(g.timezone||'Asia/Shanghai')}"></label>
      <label class="field"><span>每日刷新时间</span><input type="time" name="reset" required value="${esc(g.reset||'04:00')}"></label>
      <label class="field"><span>运行超时（分钟）</span><input type="number" name="timeout" min="1" max="1440" required value="${g.timeout||120}"></label>
      <label class="checkline field full"><input type="checkbox" name="openAcknowledged" required><span>我信任此程序并已核对参数。保存后将加入全部日常，可能由自动启动或 QQ 唤起，以管理员权限运行。</span></label>
    </div>
    <div class="form-actions">${btn(g.id?'保存配置':'添加并保存','custom-save','','primary')}
    ${g.id?btn('检查接入','inspect',`data-id="${g.id}"`)+btn('移除助手','custom-remove',`data-id="${g.id}"`,'danger'):btn('取消','close')}</div>
  </form>`;
}

async function saveCustomForm() {
  const form=$('#custom-form');
  if(!form.reportValidity())return;
  const data=Object.fromEntries(new FormData(form));
  data.id=form.dataset.id;
  data.args=data.args.split(/\r?\n/).filter(line=>line.trim());
  data.openAcknowledged=form.elements.openAcknowledged.checked;
  settingGame=await call('save-custom',data);
  closeModal();
  await refresh();
  toast('已加入全部日常，可检查接入或从总览运行');
}
