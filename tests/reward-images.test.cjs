const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {rewardDelay,monitor}=require('../electron/reward-images.cjs');
const {sendRewardImage}=require('../electron/qq-notifications.cjs');

function fixture(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'da-reward-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  return root;
}

test('reward detection excludes setup, unrelated drops and weekly awards',()=>{
  assert.equal(rewardDelay('genshin','▶ "领取『每日委托』奖励！"'),undefined);
  assert.equal(rewardDelay('genshin','每日委托奖励：已领取'),0);
  assert.equal(rewardDelay('genshin','每日委托奖励：未领取'),undefined);
  assert.equal(rewardDelay('genshin','自动秘境：领取奖励'),undefined);
  assert.equal(rewardDelay('starrail','已领取实训档位奖励'),500);
  assert.equal(rewardDelay('starrail','无名勋礼奖励完成'),undefined);
  const daily='SubTaskStart {"details":{"task":"ReceiveAward"},"pre_task":"Award","taskchain":"Award"}';
  assert.equal(rewardDelay('arknights',daily),undefined);
  assert.equal(rewardDelay('arknights',daily.replace('SubTaskStart','SubTaskCompleted')),0);
  assert.equal(rewardDelay('arknights',daily.replace('SubTaskStart','SubTaskCompleted').replace(':"Award"',':"WeeklyTask"')),undefined);
  assert.equal(rewardDelay('endfield','parse_node [name=DailyTaskClaimActivityRewards]'),undefined);
  assert.equal(rewardDelay('endfield','[msg=Node.Action.Succeeded] [details={"name":"DailyTaskClaimActivityRewards"}]'),undefined);
});

test('watch only new reward lines, once per run',async t=>{
  const root=fixture(t);
  fs.mkdirSync(path.join(root,'log'));
  const log=path.join(root,'log','better-genshin-impact20261208.log');
  const marker='每日委托奖励：已领取\n';
  fs.writeFileSync(log,marker);
  const calls=[];
  const close=monitor({game:'genshin',config:{path:path.join(root,'BetterGI.exe')}},ms=>calls.push(ms));
  t.after(close);
  await new Promise(resolve=>setTimeout(resolve,260));
  assert.deepEqual(calls,[]);
  fs.appendFileSync(log,marker+marker);
  await new Promise(resolve=>setTimeout(resolve,500));
  assert.deepEqual(calls,[0]);
});

test('upload only to the private notification owner and require a receipt',async t=>{
  const root=fixture(t);
  fs.mkdirSync(path.join(root,'User'));
  const config={qqNotificationEnabled:true,qqAppId:'app',qqClientSecret:'secret',qqOpenId:'owner',qqGroupOpenId:'group'};
  const file=path.join(root,'User','config.json');
  fs.writeFileSync(file,JSON.stringify({notificationConfig:config}));
  const calls=[];
  const mock=async (url,options)=>{
    calls.push({url,body:JSON.parse(options.body)});
    const data=[{access_token:'token'},{file_info:'image'},{id:'receipt'}][calls.length-1];
    return {ok:true,json:async()=>data};
  };
  const exe=path.join(root,'BetterGI.exe');
  await sendRewardImage(exe,Buffer.from('fixture'),mock);
  assert.equal(calls[1].url,'https://api.sgroup.qq.com/v2/users/owner/files');
  assert.equal(calls[1].body.srv_send_msg,false);
  assert.equal(calls[2].url,'https://api.sgroup.qq.com/v2/users/owner/messages');
  assert.deepEqual(calls[2].body,{msg_type:7,media:{file_info:'image'}});
  config.qqOpenId='';
  fs.writeFileSync(file,JSON.stringify({notificationConfig:config}));
  await assert.rejects(sendRewardImage(exe,Buffer.from('fixture'),mock),/私聊/);
  assert.equal(calls.length,3);
});

test('终末地只在同一任务识别到活跃度奖励弹窗后截图',async t=>{
 const root=fixture(t),folder=path.join(root,'debug/cpp-algo/debug');
 fs.mkdirSync(folder,{recursive:true});
 const file=path.join(folder,'maafw.log'),calls=[];
 t.after(monitor({game:'endfield',config:{path:path.join(root,'MaaEnd.exe')}},ms=>calls.push(ms)));
 const popup=id=>'Node.Recognition.Succeeded '+JSON.stringify({name:'SceneNoticeRewardsConfirm',task_id:id})+'\n';
 fs.writeFileSync(file,popup(1)+'Node.Action.Succeeded {"name":"DailyTaskClaimActivityRewards","task_id":1}\n'+popup(2));
 await new Promise(r=>setTimeout(r,350));assert.deepEqual(calls,[]);
 fs.appendFileSync(file,popup(1));await new Promise(r=>setTimeout(r,400));assert.deepEqual(calls,[0]);
});
