const games=['genshin','starrail','arknights','endfield'];
const labels=['原神','星铁','明日方舟','终末地'];
const commands=['菜单','日常','每日任务','日常菜单'];
const actions=['全选','清空','取消','确认'];
const expiry=300;
const selected=mask=>games.filter((_,i)=>mask&(1<<i));

function menuBody(mask,nonce,msg_id,rich){
  const names=labels.map((name,i)=>((mask&(1<<i))?'☑ ':'☐ ')+(i+1)+' '+name);
  const content=['喵办 · 每日任务',...names,'回复编号切换，可多选（如 13）','全选 / 清空 / 确认 / 取消','5 分钟有效，已完成项也会重跑'].join('\n');
  if(!rich)return {msg_id,msg_seq:2,msg_type:0,content};
  function button(label,command,active=false){
    return {id:command,render_data:{label,visited_label:label,style:active?1:0},
      action:{type:2,permission:{type:2},data:'喵办'+nonce+' '+command,enter:true,unsupport_tips:'请回复编号选择'}};
  }
  const buttons=names.map((name,i)=>button(name,String(i+1),!!(mask&(1<<i))));
  const rows=[buttons.slice(0,2),buttons.slice(2),actions.map(a=>button(a,a,a==='确认'))];
  return {msg_id,msg_seq:1,msg_type:2,markdown:{content:content.replaceAll('\n','\r')},
    keyboard:{content:{rows:rows.map(buttons=>({buttons}))}}};
}

function createMenu(){
  let mask=0,until=0,nonce='';
  return (text,now=Date.now())=>{
    if(commands.includes(text)){mask=0;until=now+expiry*1000;}
    else {
      if(!until||now>=until){until=0;return;}
      if(text.startsWith('喵办')){
        const prefix='喵办'+nonce+' ';
        if(!text.startsWith(prefix))return;
        text=text.slice(prefix.length);
      }
      if(text==='取消'){until=0;return {reply:'已取消本次选择'};}
      if(text==='确认'&&mask){until=0;return {jobs:selected(mask)};}
      if(text==='全选')mask=15;
      else if(text==='清空')mask=0;
      else if(/^[1-4]{1,4}$/.test(text))for(const n of new Set(text))mask^=1<<(Number(n)-1);
      else if(text!=='确认')return;
    }
    nonce=require('node:crypto').randomUUID().slice(0,8);
    return {mask,nonce};
  };
}
async function replyMenu(result,id,post){
  if(result.reply)return post({msg_type:0,msg_id:id,msg_seq:1,content:result.reply});
  try{
    const receipt=await post(menuBody(result.mask,result.nonce,id,true));
    if(receipt?.id)return;
  }catch{/* A bot without custom keyboard access can still use text. */}
  return post(menuBody(result.mask,result.nonce,id,false));
}
module.exports={games,commands,actions,expiry,selected,menuBody,createMenu,replyMenu};
