const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {notifyQqCompletion} = require('../electron/qq-notifications.cjs');

test('两款助手沿用 BetterGI 的私聊和群聊，发送正文并要求 QQ 回执', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'desk-qq-'));
  t.after(() => fs.rmSync(root, {recursive:true, force:true}));
  const executable = path.join(root, 'BetterGI.exe');
  fs.mkdirSync(path.join(root, 'User'));
  fs.writeFileSync(path.join(root, 'User', 'config.json'), JSON.stringify({notificationConfig:{
    qqNotificationEnabled:true, qqAppId:'test-app', qqClientSecret:'test-secret',
    qqOpenId:'private-recipient', qqGroupOpenId:'group-recipient'
  }}));
  const requests = [];
  const fetcher = async (url, options) => {
    const body = JSON.parse(options.body);
    requests.push({url, options, body});
    return Response.json(url.includes('getAppAccessToken') ? {access_token:'test-token'} : {id:'receipt'});
  };
  const run = {game:'arknights', status:'success', ended:'2026-11-28T09:30:00Z'};
  assert.equal(await notifyQqCompletion(run, executable, fetcher), 'QQ 完成通知已发送');
  assert.equal(await notifyQqCompletion({...run, game:'endfield'}, executable, fetcher), 'QQ 完成通知已发送');
  await notifyQqCompletion({...run, game:'genshin'}, executable, fetcher);
  await notifyQqCompletion({...run, status:'failed'}, executable, fetcher);
  assert.equal(requests.length, 6);
  assert.deepEqual(requests[0].body, {appId:'test-app', clientSecret:'test-secret'});
  assert.deepEqual(requests.slice(1,3).map(r=>r.url), [
    'https://api.sgroup.qq.com/v2/users/private-recipient/messages',
    'https://api.sgroup.qq.com/v2/groups/group-recipient/messages'
  ]);
  assert.equal(requests[1].options.headers.Authorization, 'QQBot test-token');
  assert.match(requests[1].body.content, /^【喵办】明日方舟日常完成.*\n.*\nMAA 已报告本轮任务全部完成/);
  assert.match(requests[4].body.content, /终末地日常完成.*\n.*\n游戏已退出，MaaEnd 已关闭/);
  assert.doesNotMatch(JSON.stringify(requests[1].body), /test-secret|test-token/);
  const {notifyQqStart}=require('../electron/qq-notifications.cjs');
  await notifyQqStart({config:{name:'终末地',assistant:'MaaEnd'}},executable,fetcher);
  assert.equal(requests.length,9);
  for(const req of requests.slice(7))assert.match(req.body.content,/终末地 · MaaEnd 开始执行/);
  await assert.rejects(notifyQqCompletion(run, executable, async url => {
    if (url.includes('getAppAccessToken')) return Response.json({access_token:'test-token'});
    if (url.includes('/groups/')) return Response.json({code:123, message:'private diagnostic'}, {status:403});
    return Response.json({id:'receipt'});
  }), {message:'部分接收方发送失败，群聊：QQ 接口返回 HTTP 403（123）'});
});

test('四个助手失败均使用 QQ 发送，消息不携带原始错误或日志',async t=>{
 const {notifyQqFailure}=require('../electron/qq-notifications.cjs');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'da-alert-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 fs.mkdirSync(path.join(dir,'User'));
 fs.writeFileSync(path.join(dir,'User/config.json'),JSON.stringify({notificationConfig:{qqNotificationEnabled:true,qqAppId:'app',qqClientSecret:'secret',qqOpenId:'owner'}}));
 for(const game of ['genshin','starrail','arknights','endfield']){
  let body;
  await notifyQqFailure({game,failureReason:'执行超时',error:'private'},path.join(dir,'BetterGI.exe'),async(url,opts)=>{
   if(url.includes('getAppAccessToken'))return Response.json({access_token:'test'});
   body=JSON.parse(opts.body);return Response.json({id:'ok'});
  });
  assert.match(body.content,/^【喵办】.*执行失败\n执行超时/);assert.doesNotMatch(body.content,/private/);
 }
});
