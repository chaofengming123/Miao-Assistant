const {weeklySchedule,maaPlan,visibleFields,validValue}=require('./assistant-power.cjs');
const {isDeepStrictEqual}=require('node:util');

function maaFields(task,stages,root){
  const enabled=new Set(['DormTrustEnabled','OriginiumShardAutoReplenishment','DormFilterNotStationed','ReceptionMessageBoard','ReceptionClueExchange','SendClue','PreferTagEnabled','RefreshLevel3','ForceRefresh','Level3Choose','Level4Choose','Shopping','CreditFightOnceADay','VisitFriends','Award','UpdateOperBox','UpdateDepot']);
  const fields=[];
  const add=(id,label,kind,fallback,extra={})=>fields.push({id,label,kind,value:task[id]??fallback,
    apply:value=>{task[id]=value;},...extra});
  const flag=(id,label,fallback=false)=>add(id,label,'toggle',fallback);
  const count=(id,label,min,max,fallback)=>add(id,label,'number',fallback,{min,max});
  const pick=(id,label,items)=>add(id,label,'select',items[0][0],{choices:items.map(([value,label])=>({value,label}))});
  add('Name','任务名称','text','',{pattern:'[^\\r\\n]{0,80}'});
  switch(task.TaskType){
    case 'Fight':
      fields.push(...maaPlan({tasks:[task]},stages).targets[0].fields.slice(1));
      pick('Series','连续作战',[[0,'自动'],[-1,'不切换'],...Array.from({length:10},(_,i)=>[i+1,(i+1)+' 次'])]);
      const items=require('./assistant-rewards.cjs').rewardResource(require('node:path').join(root,'resource/item_index.json'))||{};
      const drops=Object.keys(items).filter(k=>/^\d+$/.test(k)&&!/^(32[1-8]3|700[1-4]|400[245]|3105|313[123]|6001|3141|32001|301[1-6]5)$/.test(k));
      if(drops.length)fields.push({id:'EnableTargetDrop',label:'指定材料目标',kind:'toggle',value:task.EnableTargetDrop??false,
        apply:v=>{task.EnableTargetDrop=v;},children:[
          {id:'DropId',label:'目标材料',kind:'select',value:task.DropId||'',choices:drops.map(value=>({value,label:items[value].name||value})),apply:v=>{task.DropId=v;}},
          {id:'DropCount',label:'目标数量',kind:'number',min:1,max:2147483647,value:task.DropCount||0,apply:v=>{task.DropCount=v;}},
          {id:'IsInventoryTarget',label:'按库存总量计算',kind:'toggle',value:task.IsInventoryTarget??false,apply:v=>{task.IsInventoryTarget=v;}}
        ]});
      count('MedicineExpireDays','临期天数',0,30,2);
      flag('UseExpireMedicineForActivity','活动期间使用临期药');

      pick('StageResetMode','关卡不可用时',[['Current','当前 / 上次关卡'],['Ignore','不切换']]);
      break;
    case 'UserDataUpdate':
      pick('TriggerInterval','更新频率',[['EveryTime','每次'],['Daily','每天'],['Weekly','每周']]);
      break;
    case 'Infrast':
      fields.push(weeklySchedule(task));
      count('DormThreshold','宿舍心情阈值（%）',0,100,30);
      pick('UsesOfDrones','无人机用途',[['Money','龙门币'],['_NotUse','不使用'],['SyntheticJade','合成玉'],['Record','作战记录'],['PureGold','赤金'],['OriginStone','源石碎片'],['Chip','芯片组']]);
      for(const [i,room] of (task.RoomList||[]).entries()){
        const name=({Power:'发电站',Office:'办公室',Control:'控制中枢',Mfg:'制造站',Trade:'贸易站',Reception:'会客室',Recycle:'回收站',Dorm:'宿舍',Processing:'加工站',Training:'训练室',AssistantChange:'更换助理'})[room.Room];
        if(name)fields.push({id:'room'+i,label:name,kind:'toggle',value:room.IsEnabled!==false,apply:v=>{room.IsEnabled=v;}});
      }
      break;
    case 'Recruit':
      count('MaxTimes','招募次数',0,99,4);
      count('Level3RecruitmentPermitReserve','保留招聘许可',0,999,8);
      break;
    case 'Mall':
      add('FirstList','优先购买（分号分隔）','text','');
      add('BlackList','不购买（分号分隔）','text','');
      break;
  }
  const flags={
    Infrast:{DormTrustEnabled:'宿舍蹭信赖',DormFilterNotStationed:'过滤未进驻干员',ReceptionMessageBoard:'会客室留言板',ReceptionClueExchange:'开启线索交流',SendClue:'传递线索',ContinueTraining:'继续训练',OriginiumShardAutoReplenishment:'自动补充源石碎片'},
    Recruit:{RefreshLevel3:'刷新三星标签',ForceRefresh:'强制刷新',Level3Choose:'选择三星',Level4Choose:'选择四星',Level5Choose:'选择五星',Level3RecruitmentPermitReserveEnabled:'保留三星招聘许可',PreferTagEnabled:'优先标签',PreserveTagEnabled:'保留标签'},
    Mall:{Shopping:'信用购物',CreditFight:'信用作战',CreditFightOnceADay:'每天仅作战一次',VisitFriends:'访问好友',VisitFriendsOnceADay:'每天仅访问一次',OnlyBuyDiscount:'只买折扣商品',ReserveMaxCredit:'保留信用上限',ShoppingIgnoreBlackListWhenFull:'信用溢出时忽略黑名单'},
    Award:{Award:'任务奖励',Mail:'邮件',FreeGacha:'免费寻访',Orundum:'合成玉活动',Mining:'矿区活动',SpecialAccess:'特别通行证',SignInEvent:'活动签到'},
    UserDataUpdate:{UpdateOperBox:'更新干员列表',UpdateDepot:'更新仓库'},
    StartUp:{AccountSwitchEnabled:'切换账号'}
  };
  for(const [id,label] of Object.entries(flags[task.TaskType]||{}))flag(id,label,enabled.has(id));
  if(task.TaskType==='StartUp')add('AccountName','账号名称','text','');
  return fields;
}

function endFields(task,spec,definition,controller){
  const values=task.optionValues??{};
  function group(ids,parents=[]){
    return (ids||[]).flatMap(id=>{
      if(parents.includes(id)||!Object.hasOwn(spec.options,id)||['__proto__','constructor','prototype'].includes(id))return [];
      const opt=spec.options[id],type=opt.type||'select',old=values[id];
      if(opt.controller?.length&&controller&&!opt.controller.includes(controller))return [];
      const label=spec.text(opt.label,id);
      function put(props){
        task.optionValues??=values;
        values[id]={...values[id],type,...props};
      }
      const cases=(opt.cases||[]).map(c=>({value:c.name,label:spec.text(c.label,c.name),children:group(c.option,[...parents,id])}));
      const selected=opt.default_case??cases[0]?.value;
      if(type==='switch')return [{id,label,kind:'toggle',value:old?.value??(selected==='Yes'),
        children:cases.find(c=>c.value==='Yes')?.children,offChildren:cases.find(c=>c.value==='No')?.children,apply:value=>put({value})}];
      if(type==='select'&&cases.length)return [{id,label,kind:'select',choices:cases,value:old?.caseName??selected,apply:caseName=>put({caseName})}];
      if(type==='checkbox'&&cases.length)return [{id,label,kind:'multiple',choices:cases,value:old?.caseNames??(Array.isArray(selected)?selected:[]),
        apply:caseNames=>{
          if(caseNames.length<(opt.min_count??0)||caseNames.length>(opt.max_count??Infinity))throw Error(label+'：请检查勾选数量');
          put({caseNames});
        }}];
      if(type==='input')return (opt.inputs||[]).map(input=>{
        const name=input.name;
        const caption=spec.text(input.label,label);
        return {id:id+':'+name,label:caption===label?label:label+' · '+caption,kind:'text',
          value:String(old?.values?.[name]??input.default??''),apply:value=>{
            if(input.verify&&!new RegExp(input.verify).test(value))throw Error(label+'：'+spec.text(input.pattern_msg,'输入格式不正确'));
            if(input.pipeline_type==='int'&&!/^-?\d+$/.test(value))throw Error(label+'：请输入整数');
            put({values:{...values[id]?.values,[name]:value}});
          }};
      });
      return [];
    });
  }
  if(!definition)return [];
  return [{id:'customName',label:'任务名称',kind:'text',pattern:'[^\\r\\n]{0,80}',value:task.customName||'',apply:v=>{task.customName=v;}},...group(definition.option)];
}

function applySettings(task,build,changes){
  if(!changes)return task;
  if(typeof changes!=='object'||Array.isArray(changes))throw Error('任务设置无效');
  const copy=structuredClone(task);
  const fields=new Map(visibleFields(build(copy),changes).map(f=>[f.id,f]));
  for(const [key,value] of Object.entries(changes)){
    const f=fields.get(key);
    if(!f||!validValue(f,value))throw Error('请检查'+(f?.label||'任务设置'));
    if(!isDeepStrictEqual(f.value,value))f.apply(value);
  }
  if(copy.TaskType==='Fight'&&copy.EnableTargetDrop&&('EnableTargetDrop' in changes||'DropId' in changes||'DropCount' in changes)&&(!copy.DropId||!(copy.DropCount>0)))throw Error('请选择目标材料并填写数量');
  return copy;
}
module.exports={maaFields,endFields,applySettings};
