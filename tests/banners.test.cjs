const {test}=require('node:test'),assert=require('node:assert/strict');const {interval,buildBanners,imageUrl}=require('../electron/banners.cjs');const {plain}=require('../electron/official-events.cjs');
test('版本号不被误当作卡池开始日期',()=>{const t=interval('2026/11/04 7.2版本更新后 ~ 2026/11/24 17:59',2026);assert.equal(t.start,'2026-11-04');assert.equal(t.end,'2026-11-24T17:59:00+08:00');});
test('只有维护前结束时保留原文，不制造结束时间',()=>{const t=interval('开放时间：2026/11/05 12:00（服务器时间） - 版本更新维护前',2026);assert.equal(t.end,null);assert.equal(t.endText,'版本更新维护前');});
test('过期和未开放卡池不算当前卡池',()=>{const seed=require('../electron/calendar-seed.json');assert.ok(seed.banners.every(b=>b.characters.length));const a={id:'a',title:'「甲」特许寻访说明',published:'2026-11-01',source:'https://endfield.hypergryph.com/news/test',html:'<p>6星干员【甲】获取概率提升！</p><p>开放时间：2026/11/05 12:00 - 2026/11/19 11:59</p>'};assert.equal(buildBanners([a],'endfield',plain,Date.parse('2026-11-07')).length,1);assert.equal(buildBanners([a],'endfield',plain,Date.parse('2026-11-01')).length,0);assert.equal(buildBanners([a],'endfield',plain,Date.parse('2026-12-01')).length,0);});
test('卡池图片只接受官方 HTTPS 图片域名',()=>{assert.equal(imageUrl('javascript:alert(1)'),'');assert.equal(imageUrl('https://mihoyo.com.evil.test/a.png'),'');assert.equal(imageUrl('https://fastcdn.mihoyo.com/a.png'),'https://fastcdn.mihoyo.com/a.png');});
test('同一公告的多个角色卡池各自使用对应段落的图片',()=>{const a={title:'活动跃迁',published:'2026-11-01',source:'https://sr.mihoyo.com/news/test',html:'<img src="https://fastcdn.mihoyo.com/overview.png"><p>限定5星角色「甲（冰）」跃迁时间为 2026/11/01 12:00 - 2026/11/20 12:00。</p><p>限定5星角色「乙（火）」跃迁时间为 2026/11/01 12:00 - 2026/11/20 12:00。</p><p>▌「甲池」活动跃迁</p><img src="https://fastcdn.mihoyo.com/a.png"><p>「甲池」角色活动跃迁期间，限定5星角色「甲（冰）」</p><p>▌「乙池」活动跃迁</p><img src="https://fastcdn.mihoyo.com/b.png"><p>「乙池」角色活动跃迁期间，限定5星角色「乙（火）」</p>'};const b=buildBanners([a],'starrail',plain,Date.parse('2026-11-07'));assert.equal(b.length,2);assert.equal(b[0].image,'https://fastcdn.mihoyo.com/a.png');assert.equal(b[1].image,'https://fastcdn.mihoyo.com/b.png');});

test('明日方舟识别出率括注的六星名单并使用对应段落图片',()=>{
 const a={title:'庆典',published:'2026-10-24',source:'https://ak.hypergryph.com/news/fixture',html:`
  <img src="https://web.hycdn.cn/previous.png"><p>二、庆典，【卫戍寻访】开启</p>
  <p>活动时间：11月08日 16:00 - 12月02日 03:59</p>
  <p>★★★★★★（6★出率：2%）：甲 / 乙</p><img src="https://web.hycdn.cn/first.png">
  <p>三、【联合行动】特选干员定向寻访开启</p><p>活动时间：11月15日 16:00 - 11月29日 03:59</p>
  <p>★★★★★★（6★出率：2%）：丙 / 丁</p><img src="https://web.hycdn.cn/second.png">
  <p>四、限定寻访每日赠送</p><p>活动时间：11月15日 16:00 - 11月29日 03:59</p>`};
 const pools=buildBanners([a],'arknights',plain,Date.parse('2026-11-28T20:00:00+08:00'));
 assert.deepEqual(pools.map(b=>[b.title,b.characters.map(c=>c.name),b.image,b.end]),[
  ['卫戍寻访',['甲','乙'],'https://web.hycdn.cn/first.png','2026-12-02T03:59:00+08:00'],
  ['联合行动',['丙','丁'],'https://web.hycdn.cn/second.png','2026-11-29T03:59:00+08:00']
 ]);
});

test('终末地通过同版本维护时间识别特许和重构寻访，维护结束前不显示',()=>{
 const source='https://endfield.hypergryph.com/news/fixture',published='2026-11-24';
 const update={source,published,title:'「新版本」版本更新说明',html:'<p>■ 更新维护时间</p><p>2026/11/25 06:00 - 2026/11/25 12:00（UTC+8）</p>'};
 const feature={source,published,title:'「特许池」特许寻访说明',html:'<p>6星干员〖甲〗获取概率提升！</p><p>· 开放时间：「新版本」版本更新后 - 2026/12/23 11:59（服务器时间）</p><img src="https://web.hycdn.cn/feature.png">'};
 const rerun={source,published,title:'「复刻池」重构寻访1与「某武器」重构申领1开放',html:'<p>6星干员【乙】获取概率提升！</p><p>▼//开放时间</p><p>「新版本」版本更新后 - 2026/12/16 11:59（服务器时间）</p>'};
 const items=[update,feature,rerun];
 assert.equal(buildBanners(items,'endfield',plain,Date.parse('2026-11-25T11:59:00+08:00')).length,0);
 assert.equal(buildBanners([{...update,title:'「其他版本」版本更新说明'},feature],'endfield',plain,Date.parse('2026-11-28')).length,0);
 const pools=buildBanners(items,'endfield',plain,Date.parse('2026-11-28'));
 assert.deepEqual(pools.map(b=>[b.title,b.characters[0].name,b.start,b.end]),[
  ['特许池','甲','2026-11-25T12:00:00+08:00','2026-12-23T11:59:00+08:00'],
  ['复刻池','乙','2026-11-25T12:00:00+08:00','2026-12-16T11:59:00+08:00']
 ]);
 assert.equal(pools[0].image,'https://web.hycdn.cn/feature.png');
});
