const {portraitFor,images:officialImages}=require('./media.cjs');
const crypto=require('node:crypto'),profiles=require('./character-profiles.json');
const hash=s=>crypto.createHash('sha256').update(s).digest('hex').slice(0,20);
function cleanName(s){return s.replace(/\([^)]*\)|（[^）]*）|\[[^\]]*\]/g,'').split('·').pop().trim();}
function imageUrl(s){try{const u=new URL(s);return u.protocol==='https:'&&['mihoyo.com','hycdn.cn','hoyoverse.com'].some(h=>u.hostname===h||u.hostname.endsWith('.'+h))?u.href:'';}catch{return '';}}
function images(html){return [...String(html).matchAll(/<img[^>]+src=["']([^"']+)["']/g)].map(m=>imageUrl(m[1].replaceAll('&amp;','&'))).filter(Boolean);}
function datePoints(text,year){
 const re=/(?:(20\d{2})[/.年-])?(\d{1,2})[/.月-](\d{1,2})日?(?:\s+(\d{1,2}):(\d{2}))?/g;
 return [...text.matchAll(re)].filter(m=>!/^\s*版本/.test(text.slice(m.index+m[0].length))).map(m=>{
  const date=`${m[1]||year}-${m[2].padStart(2,'0')}-${m[3].padStart(2,'0')}`;
  return {at:m.index,last:m.index+m[0].length,date:m[4]?`${date}T${m[4].padStart(2,'0')}:${m[5]}:00+08:00`:date};
 }).filter(row=>Number.isFinite(Date.parse(row.date)));
}
function interval(text,year){const rows=datePoints(text,year);for(let i=0;i<rows.length-1;i++){const a=rows[i],b=rows[i+1],gap=text.slice(a.last,b.at);if(gap.length<60&&/[-~～—–至]/.test(gap)&&!/[\n。]/.test(gap))return {start:a.date,end:b.date,endText:''};}const unknown=text.match(/(?:开放时间|活动时间)[：:]([^\n]+)/)?.[1]||'';if(/版本更新维护前|版本维护前/.test(unknown))return {start:rows.find(r=>r.at>=text.indexOf(unknown))?.date||null,end:null,endText:'版本更新维护前'};return null;}

const quotedTitle=text=>text.match(/[「【〖]([^」】〗]+)[」】〗]/)?.[1];
function arknightsPools(article,text,year){
 const sections=text.split(/(?=^[ \t]*[一二三四五六七八九十]+[、．.])/m);
 const posters=officialImages(article.html);
 return sections.flatMap((section,index)=>{
  const [heading,...lines]=section.split('\n').map(line=>line.trim());
  if(!/^[一二三四五六七八九十]+[、．.].*寻访/.test(heading)||/赠送|签到|特别招募/.test(heading))return [];
  const featured=lines.find(l=>/^★★★★★★(?:\s*[（(][^）)]*[）)])?\s*[：:]/.test(l));
  const dates=lines.find(l=>/^(?:活动|寻访|开放)时间[：:]/.test(l));
  if(!featured||!dates)return [];
  const title=[...heading.matchAll(/[【〖]([^】〗]+)[】〗]/g)].at(-1)?.[1]||heading.replace(/^[^、．.]+[、．.]/,'');
  const names=featured.replace(/^★★★★★★(?:\s*[（(][^）)]*[）)])?\s*[：:]/,'').split(/[（(]/)[0].split(/[\\/]/);
  const start=article.html.indexOf(heading),nextHeading=sections[index+1]?.split('\n')[0].trim();
  const end=nextHeading?article.html.indexOf(nextHeading,start+heading.length):-1;
  const image=start<0?'':posters.find(p=>p.at>start&&(end<0||p.at<end))?.url||'';
  return [{title,names,time:interval(dates,year),image}];
 });
}

function endfieldVersionStarts(articles,plain,yearOf){
 const starts=new Map();
 for(const article of articles){
  if(!/版本(?:更新说明|预下载与更新预告)/.test(article.title))continue;
  const version=quotedTitle(article.title);
  const maintenance=plain(article.html).match(/^(?:■\s*|▼\/\/\s*)?(?:更新|版本)?维护时间[：:]?\s*\n([^\n]+)/m)?.[1];
  const end=maintenance&&interval(maintenance,yearOf(article))?.end;
  if(version&&end?.includes('T')&&!starts.has(version))starts.set(version,end);
 }
 return starts;
}

function endfieldPool(article,text,year,versionStarts){
 if(!/寻访/.test(article.title)||/版本更新说明/.test(article.title))return null;
 const featured=text.match(/6星干员\s*[【〖]([^】〗]+)[】〗]\s*获取概率提升/);
 const dates=text.match(/(?:^|\n)\s*(?:·\s*|▼\/\/\s*)?(?:开放|寻访)时间(?:[：:]\s*|\s*\n)\s*([^\n]+)/)?.[1];
 if(!featured||!dates)return null;
 let time=interval('开放时间：'+dates,year);
 const relative=dates.match(/^「([^」]+)」版本(?:更新|维护|开启)后\s*[-~～—–至]\s*(.+)$/);
 if(relative){
  const start=versionStarts.get(relative[1]);
  const end=datePoints(relative[2],year).find(row=>row.at===0)?.date;
  if(start&&end&&Date.parse(end)>Date.parse(start))time={start,end,endText:''};
 }
 return {title:quotedTitle(article.title)||article.title,names:[featured[1]],time,image:officialImages(article.html)[0]?.url||''};
}
function buildBanners(items,game,plain,now=Date.now()){
 const result=[],yearOf=a=>String(a.published).match(/20\d{2}/)?.[0]||new Date(now).getFullYear();
 const versionStarts=game==='endfield'?endfieldVersionStarts(items,plain,yearOf):null;
 const add=(a,title,names,html,time,image)=>{if(!names.length||!time)return;if(time.end&&Date.parse(time.end)<=now)return;if(time.start&&Date.parse(time.start)>now)return;if(!time.end&&Date.parse(a.published)<now-45*86400000)return;
  const characters=[...new Set(names.map(cleanName).filter(Boolean))].map(name=>({...profiles[game+':'+name],name,portrait:portraitFor(items,name)||profiles[game+':'+name]?.portrait||'',skills:profiles[game+':'+name]?.skills||[]}));
  result.push({id:'banner-'+hash(game+'|'+title+'|'+names.join('|')),game,title,characters,...time,image:image??(images(html)[0]||''),source:a.source,checkedAt:new Date(now).toISOString(),published:a.published});};
 for(const a of items){const text=plain(a.html);if(game==='genshin'){
   if(!/活动祈愿现已开启/.test(a.title)||/神铸|武器/.test(a.title))continue;
   const line=text.split('\n').find(l=>/限定5星角色/.test(l));if(!line)continue;const names=[...line.matchAll(/「([^」]+)」/g)].map(m=>m[1]);let time=interval(text,yearOf(a));
   if(!time){const companion=items.filter(b=>/祈愿预告/.test(b.title)&&names.every(n=>plain(b.html).includes(n))).sort((x,y)=>Date.parse(y.published)-Date.parse(x.published))[0];if(companion)time=interval(plain(companion.html),yearOf(companion));}
   add(a,a.title.match(/「([^」]+)」/)?.[1]||a.title,names,a.html,time);
  }else if(game==='starrail'){
   if(!/活动跃迁/.test(a.title))continue;
   const lines=text.split('\n');for(const line of lines.filter(l=>/限定5星角色/.test(l)&&/跃迁时间/.test(l))){const raw=line.match(/限定5星角色「([^」]+)」/)?.[1];if(!raw)continue;const heading=lines.find(l=>l.includes(raw)&&/角色活动跃迁期间/.test(l));const title=heading?.match(/「([^」]+)」/)?.[1]||a.title;const sectionIndex=a.html.indexOf('「'+title+'」角色活动跃迁期间');const headingIndex=a.html.lastIndexOf('▌',sectionIndex);const portrait=sectionIndex>=0&&headingIndex>=0?images(a.html.slice(headingIndex,sectionIndex))[0]:'';add(a,title,[raw],`<img src="${portrait||''}">`,interval(line,yearOf(a)));}
  }else if(game==='arknights'){
   for(const pool of arknightsPools(a,text,yearOf(a)))add(a,pool.title,pool.names,'',pool.time,pool.image);
  }else if(game==='endfield'){
   const pool=endfieldPool(a,text,yearOf(a),versionStarts);
   if(pool)add(a,pool.title,pool.names,'',pool.time,pool.image);
  }
 }
 const unique=new Map();for(const b of result.sort((a,b)=>Date.parse(b.published)-Date.parse(a.published))){const key=b.game+'|'+b.title+'|'+b.end;if(!unique.has(key))unique.set(key,b);}return [...unique.values()];
}
module.exports={buildBanners,interval,imageUrl,cleanName};
