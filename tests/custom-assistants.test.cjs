const test=require('node:test');
const assert=require('node:assert/strict');
const {once}=require('node:events');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {defaults,dailyKey}=require('../electron/domain.cjs');
const {saveCustom,removeCustom,launchCustom}=require('../electron/custom-assistants.cjs');
const {Queue}=require('../electron/queue-v2.cjs');
const {Store}=require('../electron/store.cjs');
const {configuredOrder,StartupRun}=require('../electron/startup-run.cjs');
const {OfficialSync}=require('../electron/official-events.cjs');
const windows={skip:process.platform!=='win32'};
const input={name:'绝区零',assistant:'测试助手',path:process.execPath,args:['--version'],
  completion:'manual',server:'国服',timezone:'Asia/Shanghai',reset:'04:00',timeout:15,openAcknowledged:true};

test('未配置的助手不加入自动日常',()=>{
  const state=defaults();
  state.settings.autoRunOnOpen=true;
  assert.deepEqual(configuredOrder(state),[]);
  const startup=new StartupRun({state,save(){}},{activeRuns:[]});
  assert.equal(startup.run().status,'unconfigured');
});

test('自定义助手校验配置，禁止改写或删除内置助手',windows,()=>{
  const state=defaults();
  for(const change of [{id:'genshin'},{path:'relative.exe'},{path:'C:\\file.cmd'},
    {name:'<img>'},{assistant:'"hello'},{args:['a\0b']},{args:'a'},{completion:'always'},
    {openAcknowledged:false},{timeout:0},{reset:'24:00'},{timezone:'???'}]){
    assert.throws(()=>saveCustom(state,{...input,...change}));
  }
  assert.throws(()=>removeCustom(state,'genshin'));
  assert.equal(state.order.length,4);
});

test('保存、重启、修改、移除保留历史名称，活动和排队时禁止删除',windows,t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'miao-custom-'));
  const file=path.join(dir,'state.sqlite');
  let store=new Store(file);
  t.after(()=>{store.close();fs.rmSync(dir,{recursive:true});});
  const id=saveCustom(store.state,input);
  store.save();store.close();
  store=new Store(file);
  const state=store.state;
  assert.deepEqual(configuredOrder(state),[id]);
  assert.equal(saveCustom(state,{...input,id,name:'星布谷地'}),id);
  state.queue.pending.push({id:'queued',game:id});
  assert.throws(()=>saveCustom(state,{...input,id}));
  assert.throws(()=>removeCustom(state,id));
  state.queue.pending=[];
  state.events.push({game:id});
  assert.throws(()=>removeCustom(state,id));
  state.events=[];
  removeCustom(state,id);
  assert.equal(state.removedNames[id],'星布谷地');
  assert.equal(state.order.includes(id),false);
});

test('自定义助手不调用内置的官网同步',windows,async()=>{
  const state=defaults();
  const id=saveCustom(state,input);
  const called=[];
  const sync=new OfficialSync({state,save(){}},()=>{},async game=>{called.push(game);return [];});
  await sync.sync(true);
  assert.equal(called.includes(id),false);
  assert.equal(called.length,4);
});

test('实际子进程接收含空格和特殊符号的独立参数并上报退出码',windows,async()=>{
  const args=['-e','process.exit(process.argv[1]==="中文 & 测试" ? 7 : 8)','中文 & 测试'];
  const run=await launchCustom({...input,args});
  assert.equal((await run.exited).code,7);
});

function fixture(t,completion){
  const state=defaults();
  const id=saveCustom(state,{...input,completion});
  const game=state.games.at(-1);
  const result=Promise.withResolvers();
  const calls=[];
  const queue=new Queue({state,save(){}},{
    inspect:async()=>({issues:[],fingerprint:'test'}),
    conflictingProcesses:async()=>[],
    ensureUpdates:()=>assert.fail('custom update'),
    launch:async c=>{calls.push(c.id);return {pid:1234,exited:result.promise};}
  });
  t.after(()=>queue.dispose());
  queue.enqueue([id]);
  return {queue,result,state,id,game,calls};
}
const flush=()=>new Promise(resolve=>setImmediate(resolve));
for(const code of [0,3]){
  test('自动模式仅凭本轮退出码判断结果 '+code,windows,async t=>{
    const {state,game,id,queue,result}=fixture(t,'exitCode');
    await flush();
    assert.equal(queue.run.status,'running');
    assert.throws(()=>removeCustom(state,id));
    assert.deepEqual(queue.enqueue([id]).duplicates,[game.name]);
    const ended=once(queue,'batch-finished');
    result.resolve({code});
    await ended;
    assert.equal(state.runs[0].status,code?'failed':'success');
    assert.equal(state.daily[dailyKey(game)]?.status,code?undefined:'done');
    if(!code)assert.deepEqual(queue.enqueue([id],true).skipped,[game.name]);
  });
}
test('手动模式下退出不算完成，核对后才能启动下一个前台任务',windows,async t=>{
  const {state,game,id,queue,result,calls}=fixture(t,'manual');
  const next=saveCustom(state,{...input,name:'星布谷地'});
  queue.enqueue([next]);
  await flush();
  result.resolve({code:0});
  await flush();
  assert.equal(queue.run.status,'unknown');
  assert.deepEqual(calls,[id]);
  assert.equal(state.daily[dailyKey(game)],undefined);
  assert.equal((await queue.recheck(queue.run.id)).released,false);
  queue.resolve({status:'success',dailyStatus:'done',operationsEnded:true,continueQueue:true});
  await flush();
  assert.deepEqual(calls,[id,next]);
});
test('停止等待后迟到的退出码不能覆盖用户核对状态',windows,async t=>{
  const {state,game,queue,result}=fixture(t,'exitCode');
  await flush();
  await queue.stop();
  result.resolve({code:0});
  await flush();
  assert.equal(queue.run.status,'unknown');
  assert.equal(state.daily[dailyKey(game)],undefined);
});
