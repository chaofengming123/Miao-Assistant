const {_electron:electron}=require('@playwright/test');const path=require('node:path');const fs=require('node:fs');const assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..'),data=process.env.DESK_QA_DIR||path.join(root,'.qa-ui');fs.mkdirSync(data,{recursive:true});
let app,window;const errors=[];
async function launch(){app=await electron.launch({executablePath:require('electron'),args:[root],cwd:root,env:{...process.env,DESK_DATA_DIR:data}});window=await app.firstWindow();window.on('pageerror',e=>errors.push(e.message));await window.waitForSelector('.game-card');await window.waitForSelector('[data-action=run-all]');}
async function click(action,id){const locator=window.locator(`[data-action="${action}"]${id?`[data-id="${id}"]`:''}`).first();if(['event-toggle','redeem-toggle','event-edit'].includes(action)){const menu=locator.locator('xpath=ancestor::details');if(await menu.count()&&(await menu.getAttribute('open'))===null)await menu.locator('summary').click();}await locator.click();}
async function state(){return window.evaluate(()=>window.desk.call('state'));}
async function waitState(predicate,timeout=60000){const deadline=Date.now()+timeout;while(Date.now()<deadline){const value=await state();if(predicate(value))return value;await new Promise(r=>setTimeout(r,30));}throw new Error('Timed out waiting for application state');}
async function screenshot(name){await window.screenshot({path:path.join(data,name+'.png')});}
(async()=>{try{
  await launch();await waitState(s=>s.games.every(g=>g.path));assert.equal(await window.locator('.queue-idle-state').count(),0);await screenshot('01-overview');let s=await state();assert.equal(s.games.filter(g=>g.path).length,4,'桌面发现四款助手');
  await click('wizard');await window.waitForSelector('.wizard-steps');await click('wizard-next');await click('wizard-next');await click('wizard-next');await click('wizard-next');await window.waitForSelector('#game-form');assert.equal(await window.locator('[data-setting=autoRunOnOpen]').isChecked(),true);assert.equal(await window.locator('[data-setting=openAtLogin]').isChecked(),false);await window.locator('[data-setting=autoRunOnOpen]').uncheck();await waitState(s=>s.settings.autoRunOnOpen===false);await window.locator('[data-setting=autoRunOnOpen]').check();await waitState(s=>s.settings.autoRunOnOpen===true);
  for(const id of ['genshin','arknights','starrail','endfield']){await click('setting-tab',id);assert.equal(await window.locator('#game-form [name=timezone],#game-form [name=reset],#game-form [type=checkbox],.check-result').count(),0);
    await window.evaluate(id=>window.desk.call('inspect',id),id);s=await state();assert.equal(s.games.find(g=>g.id===id).checked.exists,true);}
  await click('setting-tab','arknights');
  assert.equal(await window.locator('.assistant-power').count(),0);
  await window.locator('[data-reward-catalog]').waitFor();
  await window.locator('[data-task-list] summary').click();
  await window.locator('[data-queue-row]').filter({hasText:'理智作战'}).first().locator('[data-task-settings]').click();
  const stage=window.locator('[data-stage]');
  await stage.waitFor({timeout:10000});
  assert.ok(await stage.locator('option').count()>10);
  await stage.selectOption('1-7');
  await window.getByText('使用备选关卡',{exact:true}).click();
  await window.locator('[data-optional="0"]').selectOption('CE-6');
  assert.equal(await window.locator('[data-optional]').count(),2);
  await window.locator('[data-maa-reward] .task-reward-box').first().waitFor();
  await window.locator('[data-task-fields]').getByText('连续作战',{exact:true}).waitFor();
  await window.locator('[data-task-fields]').getByText('指定材料目标',{exact:true}).click();
  await window.locator('[data-task-fields]').getByText('目标材料',{exact:true}).waitFor();
  await click('close');
  await window.locator('[data-task-list] summary').click();
  await click('setting-tab','endfield');
  await window.locator('[data-queue-row]').filter({hasText:'日常奖励领取'}).first().locator('[data-task-settings]').click();
  await window.locator('[data-task-fields]').getByText('每日任务奖励',{exact:true}).click();
  assert.equal(await window.locator('[data-apply-task]').isEnabled(),true);
  await screenshot('endfield-options');
  await click('close');
  await click('setting-tab','arknights');
  assert.equal(await window.locator('[data-queue-row]').first().isVisible(),false);
  await window.locator('.assistant-power-add summary').click();
  await window.locator('[data-queue-type]').selectOption('Fight');
  await window.locator('[data-new-stage]').selectOption('1-7');
  await screenshot('02-settings');
  await window.locator('[data-queue-add]').click();
  assert.ok((await window.locator('[data-queue-row]').last().innerText()).includes('1-7'));
  await window.locator('[data-queue-undo]').click();s=await state();assert.equal(s.games.find(g=>g.id==='starrail').checked.capabilities.result,true);assert.equal(s.games.find(g=>g.id==='arknights').checked.openAutoRuns,true);
  await click('setting-tab','genshin');await window.locator('#game-form input[name=profile]').fill('默认配置');await click('save-game');await window.evaluate(()=>window.desk.call('inspect','genshin'));
  // Settings stay unverified in UI QA, so no assistant can be launched.
  await window.evaluate(()=>window.desk.call('settings',{notifications:false}));
  await click('nav','overview');await click('daily-modal','genshin');await window.locator('[data-action=daily-set][data-value=done]').click();await waitState(s=>s.days.genshin.status==='done');
  await click('event-new');await window.locator('#event-form input[name=name]').fill('[界面验证] 活动 <script>');await window.locator('#event-form input[name=start]').fill('2026-11-07T04:00');await window.locator('#event-form input[name=end]').fill('2026-12-28T04:00');await window.locator('#event-form input[name=redeem]').fill('2026-12-31T04:00');await click('event-save');await waitState(s=>s.events.length>0);
  await click('nav','events');await window.waitForSelector('.event-card');await screenshot('03-events');const event=(await state()).events.find(e=>e.name==='[界面验证] 活动 <script>');assert.ok(event);await click('event-toggle',event.id);await waitState(s=>s.events.find(e=>e.id===event.id)?.status==='done');await click('redeem-toggle',event.id);s=await state();assert.equal(s.events.find(e=>e.id===event.id).status,'done');assert.equal(s.events.find(e=>e.id===event.id).redeemed,true);
  await window.locator('[data-filter=phase]').selectOption('all');await click('event-edit',event.id);await window.locator('select[name=precision]').selectOption('date');await click('event-save');assert.equal((await state()).events.find(e=>e.id===event.id).end.length,10);
  await click('nav','overview');await click('run-one','genshin');await click('run-confirm');await waitState(s=>s.runs.some(r=>r.game==='genshin'&&r.status==='failed'));assert.equal((await state()).days.genshin.status,'done','失败不覆盖今日状态');
  await click('nav','history');await window.waitForSelector('tbody tr');await click('run-detail');await window.waitForSelector('.logs');await screenshot('04-history');await click('close');
  await click('nav','overview');await click('daily-modal','genshin');await window.locator('[data-action=daily-set][data-value=unknown]').click();await click('nav','settings');const before=(await state()).order;await click('order-down',before[0]);assert.notDeepEqual((await state()).order,before);
  const eventId=event.id;await app.close();await launch();s=await state();assert.ok(s.events.find(e=>e.id===eventId),'重启后保留活动');assert.ok(s.runs.some(r=>r.game==='genshin'),'重启后保留运行历史');assert.equal(errors.length,0,errors.join('\n'));
  fs.writeFileSync(path.join(data,'report.json'),JSON.stringify({passed:true,checks:['四款助手发现','打开后自动运行设置保存','登录自启默认关闭','向导与设置保存','四款只读接入检查','三月七图形完整运行配置','MAA 自动启动风险提示','每日确认','活动新增编辑与日期精度','活动与兑换独立确认','测试模式阻止真实启动','失败保留每日完成','历史与日志详情','顺序调整持久化','重启恢复','页面无异常'],errors},null,2));console.log('UI checks passed');
}catch(e){console.error(e);if(window)await screenshot('failure').catch(()=>{});process.exitCode=1;}finally{if(app)await app.close().catch(()=>{});}})();
