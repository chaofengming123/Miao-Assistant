const fs=require('node:fs');
const path=require('node:path');
const {compileGameHelper}=require('../electron/game-window.cjs');

const dir=path.resolve(__dirname,'../.qa-build');
fs.mkdirSync(dir,{recursive:true});
compileGameHelper(dir).catch(error=>{console.error(error);process.exitCode=1;});
