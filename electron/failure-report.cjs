// Only allowlisted explanations leave the machine. Never send raw logs or paths.
function explain(run){
  const reason=run.failureReason||'任务未完成';
  const detail=[run.error,run.source,reason].join('\n');
  const rules=[
    [/MaaEnd 提前退出/,'MaaEnd 提前退出，未确认日常完成。请先检查游戏状态，再重试。'],
    [/分辨率|窗口为|长宽比/, '游戏画面尺寸不符合助手要求。请调整分辨率和显示模式后重试。'],
    [/冲突|其他前台助手/, '另一个助手正在操作游戏，请先结束冲突任务。'],
    [/登录|交互窗口|人工介入/, '游戏正在等待登录、更新或手动确认，请检查游戏提示。'],
    [/ADB|模拟器连接|连接模拟器/i, '模拟器连接异常，请检查模拟器是否启动以及 MAA 的 ADB 地址。'],
    [/关闭助手失败|关闭未确认/, '游戏已退出，但助手未确认关闭。请核对收尾状态。'],
    [/睡眠恢复/, '电脑刚从睡眠恢复，无法确认之前的进度。请核对助手后再继续。'],
    [/权限|拒绝访问|Access denied|管理员/i,'助手权限不足或授权未完成，请检查 Windows 授权提示。'],
    [/路径|文件不存在|未找到|找不到|未配置/, '程序或配置不可用，请检查该助手的路径和日常方案。'],
    [/更新失败|下载|安装失败/, '更新未完成，请检查网络及助手是否被其他进程占用。'],
    [/10 分钟|疑似卡住/, '无法确认进度，任务可能仍在运行。请先核对画面，避免重复执行。'],
    [/时限|超时/, '超过等待时间，未取得完成回执。请检查是否有弹窗或任务仍在运行。'],
    [/读取失败|日志读取/, '无法读取本轮状态，请检查助手日志和配置是否可访问。'],
    [/启动前检查|启动后需要处理/, '启动检查或执行回执异常，请在喵办运行记录中核对。'],
    [/日常奖励领取失败/,'本轮领奖任务明确失败，请核对每日活跃度及奖励领取状态。'],
    [/MaaEnd/, '本轮缺少成功收尾或领奖确认，请核对 MaaEnd 历史记录。']
  ];
  if(run.game==='arknights'&&run.source?.startsWith('MAA 日志')){
    const tasks=['开始唤醒','理智作战','基建换班','公开招募','信用购物','领取奖励','更新数据','集成战略'].filter(t=>run.source.includes(t));
    if(tasks.length)return '出错任务为'+tasks.join('、')+'，请检查 MAA 的任务记录。';
  }
  return rules.find(([re])=>re.test(detail))?.[1]||'助手未提供可确认的具体原因，请查看喵办本轮运行记录。';
}

async function failureShot(run,ctx,capture,now=Date.now()){
  if(!run.launchRequested||run.config?.custom)return null;
  if(!run.gameExitAt){
    try{return {jpeg:await capture(run),note:'失败时的游戏画面'};}catch{}
  }
  const saved=[ctx?.errorFrame,ctx?.lastFrame].find(frame=>frame&&now-frame.at<=90000);
  if(!saved)return null;
  return {jpeg:saved.jpeg,note:'本轮最近画面（'+new Date(saved.at).toLocaleTimeString('zh-CN',{hour12:false})+'）'};
}

async function reportFailure(run,executable,shot,fetcher=fetch){
  const {notifyQqFailure,sendRewardImage}=require('./qq-notifications.cjs');
  const picture=shot?await shot:null;
  const note=shot?(picture?.note||'未能获取有效的游戏画面'):'';
  const results=[];
  try{results.push(await notifyQqFailure(run,executable,fetcher,note));}
  catch(error){results.push('QQ 失败通知未送达：'+error.message);}
  if(picture){
    try{await sendRewardImage(executable,picture.jpeg,fetcher);results.push('失败截图已发至 QQ 私聊');}
    catch(error){results.push('失败截图未送达：'+error.message);}
  }else if(note)results.push(note);
  return results.filter(Boolean).join('；');
}
module.exports={explain,failureShot,reportFailure};
