// Windows, MinGW-w64 UCRT. Generate the same QQ payloads for the standalone listener.
const fs=require('node:fs'),path=require('node:path'),{execFileSync}=require('node:child_process');
const {commands,expiry,menuBody}=require('../electron/qq-menu.cjs');
const dir=path.resolve(__dirname,'../.qa-build');
fs.mkdirSync(dir,{recursive:true});
const bodies=Array.from({length:16},(_,i)=>[false,true].map(rich=>
  'R"MENU('+JSON.stringify(menuBody(i,'@NONCE@','@MSG@',rich))+')MENU"').join(','));
fs.writeFileSync(path.join(dir,'qq-menu.h'),
  'const int menuSeconds='+expiry+';\nconst char* menuNames[]={'+commands.map(v=>JSON.stringify(v)).join(',')+'};\n'+
  'const char* menuBodies[16][2]={\n'+bodies.map(pair=>'{'+pair+'}').join(',\n')+'\n};\n');
fs.writeFileSync(path.join(dir,'winsqlite3.def'),'LIBRARY winsqlite3.dll\nEXPORTS\n'+
  ['open','prepare_v2','bind_text','step','column_text','finalize'].map(s=>'sqlite3_'+s).join('\n')+'\n');
const run=(bin,args)=>execFileSync(bin,args,{cwd:dir,stdio:'inherit',windowsHide:true});
run('dlltool',['-d','winsqlite3.def','-l','libwinsqlite3.a']);
run('g++',['-std=c++17','-O2','-s','-municode','-mwindows','-static','-I.','../tools/DAListener.cpp','-L.','-lwinsqlite3','-lwinhttp','-o','DAListener.exe']);
run(path.join(dir,'DAListener.exe'),['--self-test']);
