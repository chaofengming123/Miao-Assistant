const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {readTaskQueue, saveTaskQueue, taskQueueView} = require('../electron/assistant-task-queue.cjs');
const {maaStageRewards, maaRewardCatalog} = require('../electron/assistant-rewards.cjs');

function fixture(t, id) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'desk-native-queue-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const exe = path.join(root, 'Assistant.exe');
  fs.writeFileSync(exe, '');
  const write = (relative, value) => {
    const file = path.join(root, relative);
    fs.mkdirSync(path.dirname(file), {recursive: true});
    fs.writeFileSync(file, JSON.stringify(value));
    return () => JSON.parse(fs.readFileSync(file, 'utf8'));
  };
  return {exe, write, read: () => readTaskQueue({id, path: exe})};
}

test('保存 MAA 队列时按行重排、添加和移除任务，保留其他方案与原设置', t => {
  const {write, read} = fixture(t, 'arknights');
  const start = {$type: 'StartUpTask', TaskType: 'StartUp', IsEnable: true};
  const farm = {$type: 'FightTask', TaskType: 'Fight', Name: '材料', StagePlan: ['1-7'], UseWeeklySchedule: true};
  const original = [start, {$type: 'RecruitTask', TaskType: 'Recruit'}, farm];
  const saved = write('config/gui.new.json', {Current: '默认', Configurations: {
    默认: {TaskQueue: original, TaskSelectedIndex: 2}, 备用: {TaskQueue: original}
  }});
  const q = read();
  const changed = saveTaskQueue(q, {revision: q.revision, scope: '默认', rows: [
    {key: '2', enabled: true}, {key: '0', enabled: true}, {type: 'Fight', name: '新关卡', enabled: false}
  ]});
  assert.equal(changed.addedFight, '2');
  assert.equal(changed.keyMap['2'], '0');
  const {默认: main, 备用: backup} = saved().Configurations;
  assert.equal(main.TaskSelectedIndex, 0);
  assert.deepEqual(main.TaskQueue, [farm, start, {$type: 'FightTask', TaskType: 'Fight', Name: '新关卡', IsEnable: false}]);
  assert.deepEqual(backup.TaskQueue, original);
  assert.throws(() => saveTaskQueue(read(), {revision: q.revision, scope: '默认', rows: []}), /重新读取/);
});

test('MaaEnd 队列按实例保存，兼容控制器并保留前置任务、选项和其他实例', t => {
  const {write, read} = fixture(t, 'endfield');
  write('interface.json', {pretask: {name: 'Launch', label: '启动游戏', controller: ['PC']}, task: [
    {name: 'Farm', label: '刷体力', controller: ['PC']}, {name: 'Visit', label: '访问好友'},
    {name: 'PhoneOnly', label: '手机任务', controller: ['ADB']}
  ]});
  const launch = {id: 'launch', taskName: '__MXU_PRETASK__Launch', enabled: true};
  const daily = {id: 'farm', taskName: 'Farm', enabled: true, enabledByController: {PC: true, ADB: false},
    optionValues: {Stage: {type: 'select', caseName: 'A'}}};
  const backup = {id: 'backup', name: '备用', controllerName: 'ADB', tasks: [daily]};
  const saved = write('config/mxu-MaaEnd.json', {lastActiveInstanceId: 'backup', instances: [backup, {
    id: 'edit', name: '快速日常', controllerName: 'PC', tasks: [launch, {id: 'old', taskName: 'Visit'}, daily],
    preActions: [{id: 'pre'}]
  }]});
  const q = read();
  const scope = taskQueueView(q).scopes.find(item => item.id === 'edit');
  assert.equal(scope.rows[0].label, '启动游戏');
  assert.equal(scope.choices.some(item => item.type === 'PhoneOnly'), false);
  saveTaskQueue(q, {revision: q.revision, scope: 'edit', rows: [
    {key: 'farm', enabled: false}, {type: 'Visit', name: '会客', enabled: true}, {key: 'launch', enabled: true}
  ]});
  const {instances, lastActiveInstanceId} = saved();
  assert.equal(lastActiveInstanceId, 'backup');
  assert.deepEqual(instances[0], backup);
  assert.deepEqual(instances[1].preActions, [{id: 'pre'}]);
  assert.deepEqual(instances[1].tasks[0], launch);
  assert.deepEqual(instances[1].tasks[1].optionValues, daily.optionValues);
  assert.equal(instances[1].tasks[1].enabled, false);
  assert.deepEqual(instances[1].tasks[1].enabledByController, {PC: false, ADB: false});
  assert.equal(instances[1].tasks[2].customName, '会客');
  assert.notEqual(instances[1].tasks[2].id, 'old');
});

test('MAA 奖励解析用道具索引转换掉落，区分主要和额外奖励并保留理智消耗', t => {
  const {exe, write} = fixture(t, 'arknights');
  write('resource/stages.json', [{code: '1-7', apCost: 6, dropInfos: [
    {itemId: 'a', dropType: 'NORMAL_DROP'}, {itemId: 'b', dropType: 'EXTRA_DROP'}, {itemId: 'missing', dropType: 'EXTRA_DROP'}
  ]}]);
  write('resource/item_index.json', {a: {name: '固源岩'}, b: {name: '基础作战记录'}});
  const [main, current, missing] = maaStageRewards(exe, 'Official', ['1-7', '', 'ZZ-0']);
  assert.equal(main.cost, '6 理智');
  assert.deepEqual(main.groups, [{label: '主要掉落', names: ['固源岩']}, {label: '额外掉落', names: ['基础作战记录']}]);
  assert.match(current.note, /游戏中确定/);
  assert.match(missing.note, /未列出/);
});

test('MAA 目录按活动时区区分当前关卡，补全同活动的本地关卡并列出常驻', t => {
  const {exe, write} = fixture(t, 'arknights');
  const stage = (code, stageId) => ({code, stageId, apCost: 12, dropInfos: [{dropType: 'NORMAL_DROP', itemId: 'a'}]});
  write('resource/stages.json', [stage('DS-7', 'act_ds_07'), stage('DS-1', 'act_ds_01'), stage('OS-7', 'act_os_07'), stage('CA-5', 'wk_fly_5')]);
  write('resource/item_index.json', {a: {name: '固源岩'}});
  write('cache/gui/StageActivityV2.json', {Official: {sideStoryStage: {
    DS: {Activity: {UtcStartTime: '2026/12/02 12:00:00', UtcExpireTime: '2026/12/16 03:59:59', TimeZone: 8, StageName: '星星不愿入睡'}, Stages: [{Value: 'DS-7', Drop: 'a'}]},
    OS: {Activity: {UtcStartTime: '2026/11/22 04:00:00', UtcExpireTime: '2026/12/02 03:59:59', TimeZone: 8}, Stages: [{Value: 'OS-7'}]}
  }}});
  assert.equal(maaRewardCatalog(exe, 'Bilibili', Date.parse('2026-12-02T03:59:59Z')).rows.some(row => row.category === 'events'), false);
  const {rows} = maaRewardCatalog(exe, 'Bilibili', Date.parse('2026-12-02T04:00:00Z'));
  assert.deepEqual(rows.filter(row => row.category === 'events').map(row => row.code), ['DS-7', 'DS-1']);
  assert.equal(rows.find(row => row.code === 'DS-1').group, '星星不愿入睡');
  assert.equal(rows.find(row => row.code === 'OS-7').category, 'other');
  assert.equal(rows.find(row => row.code === 'CA-5').category, 'weekly');
  assert.deepEqual(rows.find(row => row.code === 'Annihilation').groups[0].names, ['合成玉']);
});

test('MAA 新增理智任务写入首选关卡，活动按版本和开放时间筛选',t=>{
 const {exe,write,read}=fixture(t,'arknights');
 const saved=write('config/gui.new.json',{Current:'A',Configurations:{A:{TaskQueue:[]}}});
 const Activity={UtcStartTime:'2026/12/16 04:00:00',UtcExpireTime:'2026/12/26 04:00:00',TimeZone:8};
 write('cache/gui/StageActivityV2.json',{Official:{sideStoryStage:{UR:{Activity,MinimumRequired:'v6.14.0',Stages:[{Value:'UR-7',Drop:'123'},{Value:'UR-8',MinimumRequired:'v7.0.0'}]}}}});
 write('resource/item_index.json',{'123':{name:'炽合金'}});
 const list=when=>require('../electron/maa-stages.cjs').stageChoices({path:exe,versionDetected:'v6.23.5'},{Gui:{RuntimeSettings:{ClientType:'Bilibili'}}},null,Date.parse(when));
 const available=list('2026-12-15T20:00:00Z');
 assert.ok(available.some(s=>s.label==='UR-7 · 炽合金'));
 assert.ok(!available.some(s=>s.value==='UR-8'));
 assert.ok(!available.find(s=>s.value==='CE-6').open);
 assert.ok(list('2026-12-15T19:59:59Z').find(s=>s.value==='CE-6').open);
 assert.ok(!list('2026-12-25T20:00:00Z').some(s=>s.value==='UR-7'));
 const q=read(),draft={revision:q.revision,scope:'A',rows:[{type:'Fight',name:'',enabled:false,stage:'bogus'}]};
 assert.throws(()=>saveTaskQueue(q,draft),/关卡/);
 draft.rows[0].stage='1-7';
 saveTaskQueue(q,draft);
 assert.deepEqual(saved().Configurations.A.TaskQueue[0].StagePlan,['1-7']);
});

test('MAA 编辑指定任务后重排，保留其他设置并拒绝非法字段',t=>{
  const {write,read}=fixture(t,'arknights');
  const fight={TaskType:'Fight',StagePlan:['1-7','CE-6'],Series:1,UseStone:false};
  const saved=write('config/gui.new.json',{Current:'A',Configurations:{A:{TaskQueue:[fight,{TaskType:'Infrast',RoomList:[{Room:'Power',other:3}]},fight]}}});
  const q=read(),draft={revision:q.revision,scope:'A',rows:[
    {key:'2',enabled:true,changes:{Series:5,EnableTimesLimit:true,TimesLimit:20,stage:'LS-6'}},
    {key:'1',enabled:true,changes:{room0:false,DormThreshold:40}},
    {key:'0',enabled:true,changes:{UseStone:true}}]};
  assert.throws(()=>saveTaskQueue(q,draft),/检查/);
  delete draft.rows[2].changes;
  saveTaskQueue(q,draft);
  const rows=saved().Configurations.A.TaskQueue;
  assert.deepEqual(rows[0],{...fight,Series:5,EnableTimesLimit:true,TimesLimit:20,StagePlan:['LS-6','CE-6']});
  assert.deepEqual(rows[1].RoomList,[{Room:'Power',other:3,IsEnabled:false}]);
  assert.deepEqual(rows[2],fight);
});
test('MaaEnd 同名任务的开关、下拉、多选和联动输入按实例独立保存',t=>{
  const {write,read}=fixture(t,'endfield');
  write('interface.json',{task:[{name:'Daily',option:['use','days']}],option:{
    use:{type:'switch',default_case:'No',cases:[{name:'No'},{name:'Yes',option:['mode']}]},
    mode:{cases:[{name:'A'},{name:'B',option:['count']}]},
    count:{type:'input',inputs:[{name:'x',verify:'^[1-9]$'},{name:'y'}]},
    days:{type:'checkbox',max_count:1,cases:[{name:'Mon'},{name:'Sun'}]}
  }});
  const base={taskName:'Daily',enabled:true,optionValues:{other:{value:true}}};
  const saved=write('config/mxu-MaaEnd.json',{instances:['a','b'].map(id=>({id,tasks:[{...base,id:'1'},{...base,id:'2'}]}))});
  const q=read(),changes={use:true,mode:'B','count:x':'0','count:y':'ok',days:['Sun']};
  const draft={revision:q.revision,scope:'a',rows:[{key:'1',enabled:true},{key:'2',enabled:true,changes}]};
  assert.throws(()=>saveTaskQueue(q,draft),/格式/);
  changes['count:x']='3';changes.use=false;
  assert.throws(()=>saveTaskQueue(q,draft),/检查/);
  changes.use=true;saveTaskQueue(q,draft);
  const [a,b]=saved().instances;
  assert.deepEqual(a.tasks[0],b.tasks[0]);
  assert.deepEqual(b.tasks[1].optionValues,base.optionValues);
  assert.deepEqual(a.tasks[1].optionValues,{...base.optionValues,use:{type:'switch',value:true},mode:{type:'select',caseName:'B'},count:{type:'input',values:{x:'3',y:'ok'}},days:{type:'checkbox',caseNames:['Sun']}});
});
