const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto'),{execFileSync}=require('node:child_process');
const {AssistantUpdates,newer,assetFor,safeRelative,preferences}=require('../electron/assistant-updates.cjs');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const json=data=>({ok:true,json:async()=>data});
function fixture(t,id='arknights',extra={}){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'desk-update-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const install=path.join(root,'install');fs.mkdirSync(install);const c={id,path:path.join(install,id==='starrail'?'March7th Launcher.exe':id==='genshin'?'BetterGI.exe':'MAA.exe')};fs.writeFileSync(c.path,'old');
 const store={logDir:root,state:{games:[c],queue:{active:'current-job',pending:[{game:'other'}]}},save(){}};
 const api={processes:async()=>[],inspect:async()=>({version:fs.readFileSync(c.path,'utf8')==='old'?'v1.0.0':'v2.0.0',fingerprint:'fp'}),fingerprint:()=> 'fp'};
 const u=new AssistantUpdates(store,api,()=>{},{root:path.join(root,'cache'),pollMs:0,sleep:async()=>{},waitMs:100,...extra});return {root,install,c,store,api,u};
}
function mirrorFetch(f,bytes,{latest='v2.0.0',noUrl=false,wrongHash=false}={}){
 const urls=[];f.u.fetch=async raw=>{const url=new URL(raw);urls.push(url);if(url.hostname==='mirrorchyan.com')return json({code:0,data:{version_name:latest,...(noUrl?{}:{url:'https://download.test/package?secret=signed',sha256:wrongHash?'a'.repeat(64):sha(bytes),filesize:bytes.length,update_type:'full'})}});if(url.hostname==='download.test')return new Response(bytes);throw new Error('unexpected request');};return urls;
}
function archive(f){const input=path.join(f.root,'input');fs.mkdirSync(input);fs.mkdirSync(path.join(input,'config'));fs.mkdirSync(path.join(f.install,'config'));fs.writeFileSync(path.join(input,path.basename(f.c.path)),'new');fs.writeFileSync(path.join(input,'config/user.json'),'default');fs.writeFileSync(path.join(f.install,'config/user.json'),'user');const file=path.join(f.root,'update.zip');execFileSync(f.u.extractor,['a',file,'.'],{cwd:input,windowsHide:true});return fs.readFileSync(file);}

test('版本比较支持日期版与预发布版本，禁止降级',()=>{assert.ok(newer('v2026.11.24','v2026.11.7'));assert.ok(newer('v6.23.2','v6.23.2-beta.1'));assert.ok(newer('v6.23.2-beta.10','v6.23.2-beta.2'));assert.equal(newer('v6.23.2-beta.1','v6.23.2'),false);assert.equal(newer('6.21.4','6.22.0'),false);assert.equal(newer('v3.0.0',''),false);});
test('只选择完整 Windows 包，拒绝目录穿越与 Windows 特殊路径',()=>{assert.equal(assetFor('arknights',[{name:'MAAComponent-v1-win-x64.zip'},{name:'MAA-v1-win-arm64.zip'},{name:'MAA-v1-win-x64.zip'}]).name,'MAA-v1-win-x64.zip');for(const p of ['../x','C:\\x','x/../../y','x:ads','x.','x '])assert.equal(safeRelative(p),false);});
test('Mirror酱完整包优先，任务占用通道不妨碍对应助手更新，配置保留且旧包清理',async t=>{
 const f=fixture(t),bytes=archive(f),urls=mirrorFetch(f,bytes);await f.u.ensure(f.c);
 assert.equal(fs.readFileSync(f.c.path,'utf8'),'new');assert.equal(fs.readFileSync(path.join(f.install,'config/user.json'),'utf8'),'user');
 assert.equal(f.store.state.assistantUpdates.arknights.status,'updated');assert.equal(f.c.versionDetected,'v2.0.0');assert.equal(urls.some(u=>u.hostname==='api.github.com'),false);assert.ok(urls.filter(u=>u.hostname==='mirrorchyan.com').every(u=>!u.searchParams.has('current_version')));assert.deepEqual(fs.readdirSync(path.join(f.u.root,'arknights')),[]);
 assert.equal(JSON.stringify(f.store.state).includes('signed'),false);
});
test('三月七原生更新器结束后，继续等待版本写入和更新子进程退出',async t=>{
 const f=fixture(t,'starrail');fs.writeFileSync(path.join(f.install,'March7th Updater.exe'),'fixture');
 fs.mkdirSync(path.join(f.install,'userdata'));fs.writeFileSync(path.join(f.install,'userdata','config.yaml'),'mirrorchyan_cdk: own-key');
 const urls=mirrorFetch(f,Buffer.from('native'));
 let version='v1.0.0',updater=true,pauses=0;f.api.inspect=async()=>({version,fingerprint:'fp'});f.api.processes=async()=>updater&&pauses?[{Name:'March7th Updater.exe',ExecutablePath:path.join(f.install,'March7th Updater.exe')}]:[];
 f.u.sleep=async()=>{pauses++;if(pauses>=1)version='v2.0.0';if(pauses>=3)updater=false;};f.u.run=async(exe,args)=>{assert.equal(path.basename(exe),'March7th Updater.exe');assert.ok(args.includes('--auto'));assert.equal(new URL(args[0]).hostname,'download.test');pauses=1;};
 await f.u.ensure(f.c);assert.ok(pauses>=5);assert.equal(f.c.versionDetected,'v2.0.0');assert.equal(urls.at(-1).searchParams.get('cdk'),'own-key');
});
test('BetterGI 的 EXE 更新包使用原安装目录，等待安装器完成及真实版本',async t=>{
 const f=fixture(t,'genshin');mirrorFetch(f,Buffer.from('MZfixture'));let installed=false;
 f.u.run=async(exe,args)=>{assert.equal(path.extname(exe),'.exe');assert.deepEqual(args,['-S','-D',f.install]);await Promise.resolve();fs.writeFileSync(f.c.path,'new');installed=true;};
 await f.u.ensure(f.c);assert.equal(installed,true);assert.equal(f.store.state.assistantUpdates.genshin.status,'updated');
});
test('Mirror酱缺少下载地址才使用官方备用源，备用源不得比已发现版本旧',async t=>{
 const f=fixture(t);let count=0;f.u.fetch=async raw=>{const url=new URL(raw);if(url.hostname==='mirrorchyan.com')return json({code:0,data:{version_name:'v2.0.0'}});count++;return json([{tag_name:'v1.5.0',assets:[]}]);};
 await assert.rejects(f.u.ensure(f.c),/备用源尚未提供/);assert.equal(count,1);assert.equal(fs.readFileSync(f.c.path,'utf8'),'old');
});
test('Mirror酱 CDK 和签名地址不会进入状态、错误或日志，继承本地更新通道',async t=>{
 const f=fixture(t);fs.mkdirSync(path.join(f.install,'config'));fs.writeFileSync(path.join(f.install,'config/gui.new.json'),JSON.stringify({Update:{VersionType:'Beta',MirrorChyanCdk:'private-CDK'}}));
 let keySeen=false;f.u.fetch=async raw=>{const u=new URL(raw);assert.equal(u.searchParams.get('channel'),'beta');if(u.searchParams.get('cdk')){keySeen=true;throw new Error(u.href);}return json({code:0,data:{version_name:'v2.0.0'}});};
 await assert.rejects(f.u.ensure(f.c));assert.ok(keySeen);assert.equal(JSON.stringify(f.store.state).includes('private-CDK'),false);assert.equal(JSON.stringify(f.store.state).includes('https://'),false);assert.equal(preferences(f.c).channel,'beta');
});
test('已发现新版但哈希错误时停止更新，保留原程序',async t=>{const f=fixture(t);mirrorFetch(f,Buffer.from('damaged'),{wrongHash:true});await assert.rejects(f.u.ensure(f.c),/完整性/);assert.equal(fs.readFileSync(f.c.path,'utf8'),'old');assert.equal(f.store.state.assistantUpdates.arknights.status,'failed');});
test('助手仍在运行时禁止更新覆盖，不强行关闭',async t=>{const f=fixture(t);mirrorFetch(f,Buffer.from('unused'));f.api.processes=async()=>[{ExecutablePath:f.c.path}];await assert.rejects(f.u.ensure(f.c),/先退出/);assert.equal(fs.readFileSync(f.c.path,'utf8'),'old');});
test('安装后版本不符会回滚程序与配置，禁止标记更新成功',async t=>{const f=fixture(t),bytes=archive(f);mirrorFetch(f,bytes);f.api.inspect=async()=>({version:'v1.0.0',fingerprint:'fp'});await assert.rejects(f.u.ensure(f.c),/版本核验/);assert.equal(fs.readFileSync(f.c.path,'utf8'),'old');assert.equal(fs.existsSync(path.join(f.u.root,'arknights','rollback')),false);});
test('残留恢复副本必须阻止日常继续，不能以新版本号掩盖混合安装',async t=>{const f=fixture(t);fs.mkdirSync(path.join(f.u.root,'arknights','rollback'),{recursive:true});await assert.rejects(f.u.ensure(f.c),/恢复文件/);});
test('只对检查阶段断网沿用旧版，已经发现新版不可越过失败',async t=>{const f=fixture(t);f.u.fetch=async()=>{throw new Error('offline');};await f.u.ensure(f.c);assert.equal(f.store.state.assistantUpdates.arknights.status,'failed');});
test('已是最新版本不会调用下载或安装',async t=>{const f=fixture(t);const urls=mirrorFetch(f,Buffer.from('unused'),{latest:'v1.0.0'});await f.u.ensure(f.c);assert.equal(urls.length,1);assert.equal(f.store.state.assistantUpdates.arknights.status,'latest');});

test('MAA 加密 CDK 按自身方式读取，不把密文或其他助手凭据发送出去',async t=>{
 const f=fixture(t);fs.mkdirSync(path.join(f.install,'config'));fs.writeFileSync(path.join(f.install,'config/gui.new.json'),JSON.stringify({Update:{MirrorChyanCdk:'AQAAANCMnd8Bfixture'}}));
 f.u.run=async(exe,args)=>{assert.equal(exe,'powershell.exe');assert.equal(args.includes('-InstallDir'),true);assert.equal(args.includes('AQAAANCMnd8Bfixture'),false);return {stdout:'own-key'};};
 assert.equal(await f.u.credential(f.c),'own-key');assert.equal(await f.u.credential({id:'genshin',path:path.join(f.root,'other','BetterGI.exe')}),'');
});
test('MaaEnd 仅解码自己项目的 CDK，配置和状态中不额外保存明文',async t=>{
 const f=fixture(t,'endfield');fs.mkdirSync(path.join(f.install,'config'));const key=Buffer.from('MXU-CDK-MaaEnd'),bytes=Buffer.from('own-endfield-key');for(let i=0;i<bytes.length;i++)bytes[i]^=key[i%key.length];
 fs.writeFileSync(path.join(f.install,'interface.json'),JSON.stringify({name:'MaaEnd'}));fs.writeFileSync(path.join(f.install,'config/mxu-MaaEnd.json'),JSON.stringify({settings:{mirrorChyan:{cdkEncrypted:bytes.toString('base64')}}}));
 assert.equal(await f.u.credential(f.c),'own-endfield-key');assert.equal(JSON.stringify(f.store.state).includes('own-endfield-key'),false);
});

test('安装后无法读取有效版本时必须回滚，不能把无法比较误认为已更新',async t=>{const f=fixture(t),bytes=archive(f);mirrorFetch(f,bytes);let calls=0;f.api.inspect=async()=>({version:++calls===1?'v1.0.0':'unknown',fingerprint:'fp'});await assert.rejects(f.u.ensure(f.c),/版本核验/);assert.equal(fs.readFileSync(f.c.path,'utf8'),'old');});

test('三月七使用助手状态给出的实际配置和预览通道，不用旧根目录 CDK',async t=>{
 const f=fixture(t,'starrail');const config=path.join(f.root,'custom.yaml');
 fs.writeFileSync(path.join(f.install,'config.yaml'),'mirrorchyan_cdk: obsolete');
 fs.writeFileSync(config,'mirrorchyan_cdk: "current" # native CDK\nupdate_prerelease_enable: true # preview');
 const inspect=f.api.inspect;
 f.api.inspect=async()=>({...await inspect(),march7thConfigFile:config});
 fs.writeFileSync(path.join(f.install,'March7th Updater.exe'),'fixture');
 const urls=mirrorFetch(f,Buffer.from('native'));
 f.u.run=async()=>fs.writeFileSync(f.c.path,'new');
 await f.u.ensure(f.c);
 assert.deepEqual(urls.map(u=>[u.hostname,u.searchParams.get('channel'),u.searchParams.get('cdk')]),[
  ['mirrorchyan.com','beta',null],['mirrorchyan.com','beta','current']
 ]);
});
test('三月七 Mirror酱连接、缺少 CDK 或授权失败都会阻断，且不查询 GitHub',async t=>{
 for(const scenario of ['offline','no-key','invalid']){
  const f=fixture(t,'starrail'),urls=[];
  if(scenario==='invalid')fs.writeFileSync(path.join(f.install,'config.yaml'),'mirrorchyan_cdk: invalid');
  f.u.run=async()=>assert.fail('不能启动更新器');
  f.u.fetch=async raw=>{const u=new URL(raw);urls.push(u.hostname);
   if(scenario==='offline')throw new Error('offline');
   if(u.searchParams.has('cdk'))return {ok:false,json:async()=>({code:7002})};
   return json({code:0,data:{version_name:'v2.0.0'}});
  };
  await assert.rejects(f.u.ensure(f.c),/Mirror酱/);
  assert.ok(urls.length&&urls.every(host=>host==='mirrorchyan.com'));
  assert.equal(f.store.state.assistantUpdates.starrail.status,'failed');
 }
});

test('BGI download connection reset defers the update before installation',async t=>{
 const f=fixture(t,'genshin');
 const fetch=mirrorFetch(f,Buffer.from('unused'));
 const underlying=f.u.fetch;
 f.u.fetch=async raw=>{
  if(new URL(raw).hostname==='download.test'){
   throw new TypeError('fetch failed',{cause:{code:'ECONNRESET'}});
  }
  return underlying(raw);
 };
 f.u.run=async()=>assert.fail('No installer should start on a failed download');
 const update=await f.u.ensure(f.c);
 assert.match(update.message,/使用已安装的 v1\.0\.0/);
 assert.equal(f.store.state.assistantUpdates.genshin.status,'deferred');
 assert.equal(fs.readFileSync(f.c.path,'utf8'),'old');
 assert.equal(fetch.length,2);
 assert.deepEqual(fs.readdirSync(path.join(f.u.root,'genshin')),[]);
});

test('BGI integrity failure and installer failure still halt daily startup',async t=>{
 const tampered=fixture(t,'genshin');
 mirrorFetch(tampered,Buffer.from('tampered'),{wrongHash:true});
 await assert.rejects(tampered.u.ensure(tampered.c),/完整性/);
 assert.equal(tampered.store.state.assistantUpdates.genshin.status,'failed');

 const installer=fixture(t,'genshin');
 mirrorFetch(installer,Buffer.from('MZfixture'));
 installer.u.run=async()=>{throw Object.assign(new Error('installation failed'),{code:'ECONNRESET'});};
 await assert.rejects(installer.u.ensure(installer.c),/安装失败/);
 assert.equal(installer.store.state.assistantUpdates.genshin.status,'failed');
});

test('BGI 使用三月七当前 CDK，保留稳定通道且不写入状态',async t=>{
 const f=fixture(t,'genshin'),dir=path.join(f.root,'march');
 fs.mkdirSync(dir);
 const config=path.join(dir,'actual.yaml');
 fs.writeFileSync(config,'mirrorchyan_cdk: share-test-key\nupdate_prerelease_enable: true');
 f.store.state.games.push({id:'starrail',path:path.join(dir,'March7th Launcher.exe'),checked:{march7thConfigFile:config}});
 const urls=mirrorFetch(f,archive(f));
 await f.u.ensure(f.c);
 const signed=urls.filter(u=>u.searchParams.has('cdk'));
 assert.equal(signed.length,1);assert.equal(signed[0].hostname,'mirrorchyan.com');
 assert.equal(signed[0].searchParams.get('cdk'),'share-test-key');assert.equal(signed[0].searchParams.get('channel'),'stable');
 assert.match(signed[0].pathname,/BGI/);
 assert.equal(JSON.stringify(f.store.state).includes('share-test-key'),false);
 assert.equal(f.store.state.assistantUpdates.genshin.status,'updated');
});

test('BGI 原生 Mirror酱优先，沿用 BGI 凭据且不调用备用密钥',async t=>{
 const f=fixture(t,'genshin',{waitMs:2000});
 const exe=path.join(f.install,'BetterGI.update.exe');fs.writeFileSync(exe,'test');
 const urls=mirrorFetch(f,Buffer.from('unused'));
 const calls=[];
 f.u.run=async(file,args)=>{
  if(file.endsWith('cmdkey.exe'))return {stdout:'LegacyGeneric:target=KachinaInstaller_MirrorChyanCDK_BetterGI'};
  calls.push([file,args]);fs.writeFileSync(f.c.path,'new');
 };
 await f.u.ensure(f.c);
 assert.deepEqual(calls,[[exe,['-I','--source','mirrorc']]]);
 assert.equal(urls.length,1);assert.equal(f.store.state.assistantUpdates.genshin.status,'updated');
});
test('BGI 备用渠道能识别匹配版本的压缩安装包，校验后等待安装',async t=>{
 const f=fixture(t,'genshin',{waitMs:2000});
 const name='BetterGI.Install.2.0.0.exe',zip=path.join(f.root,'package.zip');
 fs.writeFileSync(path.join(f.root,name),'MZtest');
 execFileSync(f.u.extractor,['a',zip,name],{cwd:f.root,windowsHide:true});
 mirrorFetch(f,fs.readFileSync(zip));const run=f.u.run;
 f.u.run=async(file,args,opts)=>{
  if(file===f.u.extractor)return run(file,args,opts);
  assert.equal(path.basename(file),name);assert.deepEqual(args,['-S','-D',f.install]);fs.writeFileSync(f.c.path,'new');
 };
 await f.u.ensure(f.c);assert.equal(f.store.state.assistantUpdates.genshin.status,'updated');
});

test('cmdkey 查询标题不能当作已保存的 BGI CDK',async t=>{
 const f=fixture(t,'genshin');
 fs.writeFileSync(path.join(f.install,'BetterGI.update.exe'),'test');
 f.u.run=async()=>({stdout:'Currently stored credentials for KachinaInstaller_MirrorChyanCDK_BetterGI:\nNone'});
 assert.equal(await f.u.nativeMirror(f.c),false);
});

test('BGI 更新只监视本轮安装器，等它退出且新版稳定后再放行',async t=>{
 const f=fixture(t,'genshin',{waitMs:2000});
 const exe=path.join(f.install,'BetterGI.update.exe');
 fs.writeFileSync(exe,'test');
 mirrorFetch(f,Buffer.from('unused'));
 let finish,monitor;
 const installing=new Promise(resolve=>{finish=resolve;});
 installing.child={pid:4521};
 f.u.run=(file,args,options)=>{
  if(file.endsWith('cmdkey.exe'))return Promise.resolve({stdout:'LegacyGeneric:target=KachinaInstaller_MirrorChyanCDK_BetterGI'});
  if(file===exe)return installing;
  monitor={file,args,options};
  return Promise.resolve({});
 };
 const updating=f.u.ensure(f.c);
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(monitor.file,'powershell.exe');
 const args=monitor.args;
 assert.equal(path.basename(args[args.indexOf('-File')+1]),'bgi-finish.ps1');
 assert.deepEqual(args.slice(-8),['-InstallerPid','4521','-InstallerPath',exe,'-AppPath',f.c.path,'-ExpectedVersion','v2.0.0']);
 assert.equal(monitor.options.signal.aborted,false);
 assert.equal(f.store.state.assistantUpdates.genshin.status,'installing');
 fs.writeFileSync(f.c.path,'new');
 finish({});
 await updating;
 assert.equal(monitor.options.signal.aborted,true);
 assert.equal(f.store.state.assistantUpdates.genshin.status,'updated');
});

test('BGI 窗口探测失败时仍等待安装器，安装器失败不能标记更新成功',async t=>{
 const f=fixture(t,'genshin'),exe=path.join(f.install,'BetterGI.update.exe');
 fs.writeFileSync(exe,'test');
 mirrorFetch(f,Buffer.from('unused'));
 let signal;
 f.u.run=(file,args,options)=>{
  if(file.endsWith('cmdkey.exe'))return Promise.resolve({stdout:'LegacyGeneric:target=KachinaInstaller_MirrorChyanCDK_BetterGI'});
  if(file===exe)return Object.assign(Promise.reject(new Error('installer failed')),{child:{pid:4522}});
  signal=options.signal;
  return Promise.reject(new Error('automation unavailable'));
 };
 await assert.rejects(f.u.ensure(f.c),/安装失败/);
 assert.ok(signal.aborted);
 assert.equal(f.store.state.assistantUpdates.genshin.status,'failed');
});
