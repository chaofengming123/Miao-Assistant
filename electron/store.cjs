const {DatabaseSync}=require('node:sqlite');
const {defaults}=require('./domain.cjs');
const fs=require('node:fs');
const path=require('node:path');
class Store {
  constructor(file, {legacyFile}={}) {
    fs.mkdirSync(path.dirname(file),{recursive:true});
    this.logDir=path.join(path.dirname(file),'runs');fs.mkdirSync(this.logDir,{recursive:true});
    this.db=new DatabaseSync(file);
    this.db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS app_state (id INTEGER PRIMARY KEY CHECK(id=1), data TEXT NOT NULL);');
    const row=this.db.prepare('SELECT data FROM app_state WHERE id=1').get();
    let saved=row;
    if(!saved&&legacyFile&&path.resolve(legacyFile)!==path.resolve(file)&&fs.existsSync(legacyFile)){
      const legacy=new DatabaseSync(legacyFile,{readOnly:true});
      try{saved=legacy.prepare('SELECT data FROM app_state WHERE id=1').get();}
      finally{legacy.close();}
    }
    this.savedData=row?.data;
    this.state=saved?JSON.parse(saved.data):defaults();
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
    this.db.exec('CREATE TABLE IF NOT EXISTS run_logs (seq INTEGER PRIMARY KEY, id TEXT NOT NULL, data TEXT NOT NULL); CREATE INDEX IF NOT EXISTS logs_by_run ON run_logs(id,seq)');
    this.legacyLogs=legacyFile && path.join(path.dirname(legacyFile),'runs');
    this.db.exec('CREATE TABLE IF NOT EXISTS expired_logs (id TEXT PRIMARY KEY)');
    this.pruneRuns();
  }
  pruneRuns(now=Date.now()){
    const {queue,runs}=this.state;
    const busy=new Set([queue.active,queue.background,...queue.pending.map(item=>item.id)]);
    const expired=runs.filter(run=>!busy.has(run.id) && Date.parse(run.ended)<now-7*86400000);
    const ids=new Set(expired.map(run=>run.id));
    this.state.runs=runs.filter(run=>!ids.has(run.id));
    try { this.save(expired); }
    catch(error){this.state.runs=runs;throw error;}
    const remove=this.db.prepare('DELETE FROM expired_logs WHERE id=?');
    for(const {id} of this.db.prepare('SELECT id FROM expired_logs').all()){
      if(!/^[a-f0-9-]{36}$/i.test(id))continue;
      let done=true;
      for(const folder of [this.logDir,this.legacyLogs].filter(Boolean)){
        try { fs.unlinkSync(path.join(folder,id+'.log')); }
        catch(error){if(error.code!=='ENOENT')done=false;}
      }
      if(done)remove.run(id);
    }
    return expired.length;
  }
  save(expired=[]){
    const pending=this.state.runs.filter(run=>run.logs?.length);
    const data=JSON.stringify({...this.state,runs:this.state.runs.map(run=>({...run,logs:[]}))});
    if(!expired.length && !pending.length && data===this.savedData)return;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      for(const run of expired){
        this.db.prepare('DELETE FROM run_logs WHERE id=?').run(run.id);
        this.db.prepare('INSERT OR IGNORE INTO expired_logs(id) VALUES(?)').run(run.id);
      }
      for(const run of pending){
        const append=this.db.prepare('INSERT INTO run_logs(id,data) VALUES(?,?)');
        for(const entry of run.logs)append.run(run.id,JSON.stringify(entry));
        this.db.prepare('DELETE FROM run_logs WHERE id=? AND seq < (SELECT seq FROM run_logs WHERE id=? ORDER BY seq DESC LIMIT 1 OFFSET 599)').run(run.id,run.id);
      }
      if(data!==this.savedData){
        this.db.prepare('INSERT OR REPLACE INTO app_state(id,data) VALUES(1,?)').run(data);
      }
      this.db.exec('COMMIT');
      this.savedData=data;
      for(const run of pending)run.logs=[];
    } catch(error){
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  runLogs(id,limit=20){
    const run=this.state.runs.find(item=>item.id===id);
    if(!run)return [];
    const saved=this.db.prepare('SELECT data FROM run_logs WHERE id=? ORDER BY seq DESC LIMIT ?').all(id,limit);
    return [...saved.reverse().map(row=>JSON.parse(row.data)),...(run.logs||[])].slice(-limit);
  }
  appendLog(run,at,message){run.logPath=path.join(this.logDir,run.id+'.log');fs.appendFileSync(run.logPath,`[${at}] ${message}\n`,'utf8');}
  close(){this.db.close();}
}
module.exports={Store};
