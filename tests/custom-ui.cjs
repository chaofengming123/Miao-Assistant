const {_electron}=require('@playwright/test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {Store}=require('../electron/store.cjs');
const root=path.resolve(__dirname,'..');
const data=fs.mkdtempSync(path.join(root,'.qa-custom-'));
const store=new Store(path.join(data,'daily-desk.sqlite'));
store.state.setup=true;
store.state.settings.notifications=false;
store.save();
store.close();

(async()=>{
  const errors=[];
  const app=await _electron.launch({
    executablePath:process.env.DESK_TEST_BINARY||require('electron'),
    args:process.env.DESK_TEST_BINARY?[]:[root],env:{...process.env,DESK_DATA_DIR:data}
  });
  try{
    const w=await app.firstWindow();
    w.setDefaultTimeout(8000);
    w.on('pageerror',e=>errors.push(e.message));
    const click=(action,id)=>w.locator('[data-action="'+action+'"]'+(id?'[data-id="'+id+'"]':'')).first().click();
    const state=()=>w.evaluate(()=>window.desk.call('state'));
    await w.locator('.lane-grid').waitFor();
    await click('nav','settings');
    await click('custom-add');
    const field=name=>w.locator('#custom-form [name="'+name+'"]');
    await field('name').fill('绝区零');
    await field('assistant').fill('演示助手');
    await field('path').fill(process.execPath);
    await field('args').fill('--version\n含 空格');
    await field('openAcknowledged').check();
    await click('custom-save');
    await w.locator('[data-action=custom-remove]').waitFor();
    const g=(await state()).games.at(-1);
    assert.equal(g.name,'绝区零');
    assert.deepEqual(g.args,['--version','含 空格']);
    assert.equal(g.completion,'manual');
    await field('name').fill('星布谷地');
    await field('openAcknowledged').check();
    await click('custom-save');
    await w.locator('.setting-tabs').getByText('星布谷地').waitFor();
    await click('inspect',g.id);
    await w.locator('.check-result').waitFor();
    assert.deepEqual((await state()).games.at(-1).checked.issues,[]);
    await click('order-up',g.id);
    await w.waitForFunction(()=>state.order[3].startsWith('custom-'));
    await click('nav','overview');
    await w.locator('.game-card').nth(4).waitFor();
    assert.equal(await w.locator('.ring small').innerText(),'/5');
    await click('run-all');
    assert.equal(await w.locator('[data-action=run-confirm]').getAttribute('data-ids'),g.id);
    await click('run-confirm');
    await w.waitForFunction(()=>state.runs[0]?.status==='failed');
    assert.equal((await state()).runs[0].launchRequested,undefined);
    await click('nav','history');
    await click('run-detail');
    await w.locator('.logs').waitFor();
    await click('close');
    await click('nav','settings');
    await w.locator('[data-setting=quickRunAll]').check();
    await w.waitForFunction(()=>state.settings.quickRunAll===true);
    await click('nav','overview');
    await click('run-all');
    await w.waitForFunction(()=>state.runs.length===2 && state.runs.every(r=>r.status==='failed'));
    assert.equal(await w.locator('[data-action=run-confirm]').count(),0);
    await click('nav','settings');
    await click('custom-remove');
    await click('custom-delete');
    await w.locator('#game-form').waitFor();
    assert.equal((await state()).games.length,4);
    await click('nav','history');
    assert.equal(await w.locator('table').getByText('星布谷地').count(),2);
    assert.deepEqual(errors,[]);
    console.log('Custom assistant UI passed');
  }catch(error){
    const w=app.windows()[0];
    console.error(errors,await w?.locator('#toast').textContent());
    await w?.screenshot({path:path.join(data,'error.png')});
    console.error(data);
    throw error;
  }finally{await app.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
