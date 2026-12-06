const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {readPower, savePower} = require('../electron/march7th-power.cjs');

function fixture(t, reported = false) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'desk-power-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const exe = path.join(root, 'March7th Launcher.exe');
  const cfgDir = path.join(root, reported ? 'custom' : 'userdata');
  const assets = path.join(root, 'assets', 'config');
  fs.mkdirSync(cfgDir);
  fs.mkdirSync(assets, {recursive: true});
  fs.writeFileSync(exe, '');
  fs.writeFileSync(path.join(assets, 'instance_names.json'), JSON.stringify({
    '拟造花萼（金）': {'回忆之蕾': '经验', '藏珍之蕾': '信用点'},
    '侵蚀隧洞': {'睿治之径': '遗器', '密伶之径': '遗器'},
    '历战余响': {'毁灭的开端': '周本'}
  }));
  const file = path.join(cfgDir, 'config.yaml');
  const source = '\uFEFF' + [
    '# 三月七',
    'instance_type: 拟造花萼（金）  # 副本类型',
    'instance_names:',
    '  拟造花萼（金）: 回忆之蕾',
    "  '侵蚀隧洞': '睿治之径'   # 遗器副本",
    '  历战余响: 毁灭的开端',
    'power_plan: [[拟造花萼（金）, 藏珍之蕾, 3]]',
    'power_plan_continue: false',
    'build_target_enable: true # 优先识别培养目标',
    'use_fuel: false',
    ''
  ].join('\r\n');
  fs.writeFileSync(file, source);
  const status = reported ? {config_file: file} : null;
  return {file, source, read: () => readPower(exe, status)};
}

test('读取安装内副本表和运行优先级，保存时保留其余配置、注释及换行', t => {
  const {file, source, read} = fixture(t, true);
  const power = read();
  assert.deepEqual(power.view.types.map(({type}) => type), ['拟造花萼（金）', '侵蚀隧洞']);
  assert.equal(power.view.hasPlan, true);
  assert.equal(power.view.continueAfterPlan, false);
  assert.equal(savePower(power, {revision: power.view.revision, type: '侵蚀隧洞', name: '密伶之径', cultivation: false}), true);
  assert.equal(fs.readFileSync(file, 'utf8'), source
    .replace('instance_type: 拟造花萼（金）', 'instance_type: "侵蚀隧洞"')
    .replace("'睿治之径'", '"密伶之径"')
    .replace('build_target_enable: true', 'build_target_enable: false'));
  const updated = read();
  assert.equal(updated.view.type, '侵蚀隧洞');
  assert.equal(updated.view.types[1].current, '密伶之径');
  assert.equal(updated.view.cultivation, false);
});

test('不写入不存在的副本、未改动的表单或读取后变更的设置', t => {
  const {file, source, read} = fixture(t);
  const power = read();
  const selection = {revision: power.view.revision, type: '拟造花萼（金）', name: '回忆之蕾', cultivation: true};
  assert.equal(savePower(power, selection), false);
  assert.throws(() => savePower(power, {...selection, name: '未知副本'}), /请选择/);
  const changed = source.replace('use_fuel: false', 'use_fuel: true');
  fs.writeFileSync(file, changed);
  assert.throws(() => savePower(read(), selection), /重新读取/);
  assert.throws(() => savePower(power, {...selection, name: '藏珍之蕾'}), /重新读取/);
  assert.equal(fs.readFileSync(file, 'utf8'), changed);
});
