const {test}=require('node:test'),assert=require('node:assert/strict');
const {assistantPresent}=require('../electron/adapters-v2.cjs');
const c={id:'endfield',path:'C:\\TestFixtures\\MaaEnd\\MaaEnd.exe'};
test('助手已经退出时，不再依赖已经关闭的本机控制服务收尾',()=>{assert.equal(assistantPresent(c,[]),false);});
test('同名但路径不同的助手不会当作本轮助手',()=>{assert.equal(assistantPresent(c,[{Name:'MaaEnd.exe',ExecutablePath:'E:\\Other\\MaaEnd.exe'}]),false);});
test('实际助手或权限不可读的同名进程仍须检查正在执行的任务',()=>{assert.equal(assistantPresent(c,[{Name:'MaaEnd.exe',ExecutablePath:c.path}]),true);assert.equal(assistantPresent(c,[{Name:'MaaEnd.exe',ExecutablePath:null}]),true);});
