const {DatabaseSync}=require('node:sqlite');
const {defaults}=require('./domain.cjs');
const fs=require('node:fs');
const path=require('node:path');
class Store {
  constructor(file) {
    fs.mkdirSync(path.dirname(file),{recursive:true});
    this.logDir=path.join(path.dirname(file),'runs');fs.mkdirSync(this.logDir,{recursive:true});
    this.db=new DatabaseSync(file);
    this.db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS app_state (id INTEGER PRIMARY KEY CHECK(id=1), data TEXT NOT NULL);');
    const row=this.db.prepare('SELECT data FROM app_state WHERE id=1').get();
    this.state=row?JSON.parse(row.data):defaults();
    if(this.state.schema<2){fs.writeFileSync(path.join(path.dirname(file),'backup-before-v0.2-'+Date.now()+'.json'),JSON.stringify(this.state,null,2),'utf8');const s=this.state;s.schema=2;s.queue.background??=null;s.newsSync={games:{}};s.officialNotices=[];Object.assign(s.settings,{openAtLogin:true,officialSync:true});for(const g of s.games){g.openAcknowledged=true;g.dailyCoverage=true;g.gamePath??='';if(g.id==='starrail')g.profile='完整运行';}}
    if(this.state.schema<3){this.state.schema=3;this.state.settings.autoRunOnOpen=true;this.state.settings.openAtLogin=false;}
    if(this.state.schema<4){const seed=require('./calendar-seed.json');this.state.schema=4;this.state.banners=seed.banners;for(const e of this.state.events){const updated=seed.events.find(n=>n.id===e.id);if(updated&&!e.rewards)e.rewards=updated.rewards||'';}for(const value of Object.values(this.state.newsSync?.games||{}))value.attemptDay='';}
    if(this.state.schema<5){const seed=require('./calendar-seed.json');this.state.schema=5;for(const e of this.state.events){const item=seed.events.find(n=>n.id===e.id);if(item){e.kind=item.kind;if(!e.imageManual)e.image=item.image||e.image||'';}}for(const b of this.state.banners||[]){const item=seed.banners.find(n=>n.id===b.id);if(item)b.characters=item.characters;}for(const value of Object.values(this.state.newsSync?.games||{}))value.attemptDay='';}
    if(this.state.schema<6){
      this.state.schema=6;
      for(const game of ['arknights','endfield']){
        const sync=this.state.newsSync?.games?.[game];
        if(sync)sync.attemptDay='';
      }
    }
    this.save();
  }
  save(){this.db.prepare('INSERT INTO app_state(id,data) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data').run(JSON.stringify(this.state));}
  appendLog(run,at,message){run.logPath=path.join(this.logDir,run.id+'.log');fs.appendFileSync(run.logPath,`[${at}] ${message}\n`,'utf8');}
  close(){this.db.close();}
}
module.exports={Store};
