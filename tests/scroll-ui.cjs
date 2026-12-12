const {_electron:electron}=require('@playwright/test'),path=require('node:path'),assert=require('node:assert/strict');let app;
// Force a scrolling overview even when the built-in cards fit the screen.
const fs=require('node:fs');
const {Store}=require('../electron/store.cjs');
const {saveCustom}=require('../electron/custom-assistants.cjs');
const dir=fs.mkdtempSync(path.resolve(__dirname,'../.qa-scroll-'));
const store=new Store(path.join(dir,'daily-desk.sqlite'));
store.state.setup=true;
for(let i=0;i<6;i++)saveCustom(store.state,{
  name:'测试游戏 '+i,assistant:'测试助手',path:process.execPath,args:[],completion:'manual',
  openAcknowledged:true,server:'国服',timezone:'Asia/Shanghai',reset:'04:00',timeout:120
});
store.save();store.close();
(async()=>{try{app=await electron.launch({executablePath:require('electron'),args:[path.resolve(__dirname,'..')],env:{...process.env,DESK_DATA_DIR:dir}});const win=await app.firstWindow();await win.locator('.lane-grid').waitFor();await win.waitForTimeout(300);await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(1100,760));await win.waitForTimeout(250);await win.evaluate(()=>document.querySelector('.main').scrollTop=350);const top=await win.locator('.main').evaluate(e=>e.scrollTop);assert.ok(top>50);for(let i=0;i<8;i++){await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].webContents.send('state-changed'));await win.waitForTimeout(120);assert.equal(await win.locator('.main').evaluate(e=>e.scrollTop),top);}await win.locator('[data-action=nav][data-id=events]').first().click();assert.equal(await win.locator('.main').evaluate(e=>e.scrollTop),0);console.log('Scroll stability passed through 8 task-state refreshes; navigation resets normally.');}catch(e){console.error(e);process.exitCode=1;}finally{await app?.close().catch(()=>{});}})();
