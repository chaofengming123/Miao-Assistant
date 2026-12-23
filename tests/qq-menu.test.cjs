const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {createMenu,menuBody,replyMenu}=require('../electron/qq-menu.cjs');
const {takeCommands}=require('../electron/qq-wake.cjs');
const {failureShot,reportFailure,explain}=require('../electron/failure-report.cjs');
function fixture(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'desk-qqmenu-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  return dir;
}

test('多选必须显式确认，重复确认、旧卡片和过期选择不会启动任务',()=>{
  const menu=createMenu();
  assert.equal(menu('13'),undefined);
  const first=menu('菜单');
  const button=menuBody(first.mask,first.nonce,'msg',true).keyboard.content.rows[0].buttons[0];
  assert.equal(button.action.enter,true);
  assert.equal(menu(button.action.data).mask,1);
  assert.equal(menu(button.action.data),undefined);
  const third=menu('3');
  assert.deepEqual(menu('喵办'+third.nonce+' 确认').jobs,['genshin','arknights']);
  assert.equal(menu('确认'),undefined);
  menu('日常',0);menu('全选',1);
  assert.equal(menu('确认',300000),undefined);
  menu('每日任务');assert.equal(menu('确认').mask,0);
  assert.equal(menu('13').mask,5);assert.equal(menu('1').mask,4);
  assert.equal(menu('清空').mask,0);assert.equal(menu('全选').mask,15);
  menu('取消');assert.equal(menu('确认'),undefined);
});
test('按钮拒绝自动回退勾选文本，沿用私聊消息 ID',async()=>{
  const payloads=[];
  await replyMenu({mask:5,nonce:'key'},'mid',async body=>{
    payloads.push(body);if(body.msg_type===2)throw Error('unsupported');
  });
  assert.deepEqual(payloads.map(p=>p.msg_type),[2,0]);
  assert.match(payloads[1].content,/☑ 1 原神.*☐ 2 星铁.*☑ 3 明日方舟/s);
  assert.equal(payloads[1].msg_id,'mid');
});
test('监听器批量唤起只执行已配置并勾选的游戏，按本地顺序且只取一次',t=>{
  const dir=fixture(t),order=['custom','arknights','starrail','genshin'];
  fs.writeFileSync(path.join(dir,'pending-pick-13'),String(Date.now()/1000));
  assert.deepEqual(takeCommands(dir,order),['arknights','genshin']);
  assert.deepEqual(takeCommands(dir,order),[]);
  fs.writeFileSync(path.join(dir,'pending-pick-15'),'1');
  assert.deepEqual(takeCommands(dir,order),[]);
});
test('失败先截当前游戏；仅在本轮有新鲜画面时回退并标注时间',async()=>{
  const run={launchRequested:true},ctx={lastFrame:{jpeg:'last',at:1000}};
  assert.equal((await failureShot(run,ctx,async()=>'now',1100)).jpeg,'now');
  run.gameExitAt='done';
  const old=await failureShot(run,ctx,()=>assert.fail(),1100);
  assert.equal(old.jpeg,'last');assert.match(old.note,/最近画面/);
  assert.equal(await failureShot(run,ctx,()=>assert.fail(),93000),null);
  assert.equal(await failureShot({},ctx,()=>assert.fail(),1100),null);
});
test('解释不泄露日志和路径，失败图仅发私聊，群聊失败也继续发图',async t=>{
  const dir=fixture(t),exe=path.join(dir,'BetterGI.exe');
  fs.mkdirSync(path.join(dir,'User'));
  fs.writeFileSync(path.join(dir,'User/config.json'),JSON.stringify({notificationConfig:{
    qqNotificationEnabled:true,qqAppId:'test',qqClientSecret:'secret',qqOpenId:'owner',qqGroupOpenId:'group'}}));
  const calls=[],run={game:'endfield',failureReason:'游戏分辨率不符合要求',error:'private_path'};
  const fetcher=async(url,options)=>{
    if(url.includes('getAppAccessToken'))return Response.json({access_token:'token'});
    const body=JSON.parse(options.body);calls.push({url,body});
    if(url.includes('/groups/'))return Response.json({code:123},{status:403});
    return Response.json(url.endsWith('/files')?{file_info:'file'}:{id:'ok'});
  };
  await reportFailure(run,exe,Promise.resolve({jpeg:Buffer.from('frame'),note:'失败时的游戏画面'}),fetcher);
  assert.ok(calls.some(c=>c.body.msg_type===7&&c.url.includes('/users/owner')));
  assert.ok(calls.filter(c=>c.url.includes('/groups/')).every(c=>c.body.msg_type===0&&!c.body.content.includes('画面截图')));
  assert.match(calls[0].body.content,/调整分辨率/);
  assert.doesNotMatch(JSON.stringify(calls),/private_path/);
  assert.match(explain({game:'arknights',source:'MAA 日志：以下任务出现错误：理智作战'}),/理智作战/);
});
