import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createStore} from '../integration/data-root.js';
import {pluginHost} from '../integration/plugin-host.js';
import {coreVersion,manifestDigest,payloadDigest,payloadInventory,validateManifest} from '../integration/plugin-contract.js';
import {zipSync,strToU8} from 'fflate';
import {extractPlugin} from '../integration/plugin-archive.js';
import {runRegistry} from '../integration/runs.js';

function fixture(t){
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'dm-plugin-'));
  t.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
  const software=path.join(temp,'app'),defaultRoot=path.join(temp,'private'),installRoot=path.join(temp,'modules'),pins={demo:{}};
  fs.mkdirSync(software);
  const store=createStore({software,defaultRoot,settingsFile:path.join(temp,'settings.json'),override:''});
  const host=pluginHost(store,software,{pins,installRoot});
  function supply(version,change={}){
    const root=path.join(software,'optional','demo','versions',version);
    fs.mkdirSync(root,{recursive:true});
    fs.writeFileSync(path.join(root,'run.mjs'),'export const version='+JSON.stringify(version));
    const m={plugin_id:'demo',name:'示例包',version,plugin_api_version:1,workbench_min_version:'0.0.1',workbench_max_version:coreVersion,
      category:'first_party',entrypoints:{kind:'adapter',module:'run.mjs'},capabilities:[{id:'demo.inspect',input_schema:{type:'object'},output_schema:{type:'object'},tool:{id:'demo-inspect',name:'检查',source:'.json'}}],
      required_dependencies:[{id:'node',type:'core-node'}],optional_dependencies:[{id:'dictionary',type:'file',path:'reference.json'}],data_root_scope:'project-run',
      permissions:['registered-input:read','run-output:write'],migrations:[],health_check:{type:'dependencies'},uninstall_policy:'retain-data',
      checksum:payloadDigest(payloadInventory(root)),...change};
    fs.writeFileSync(path.join(root,'plugin.json'),JSON.stringify(m));
    pins.demo[version]=manifestDigest(m);return {root,m};
  }
  return {software,defaultRoot,store,host,supply,pins,installRoot};
}
test('空核心可用；合成第一方包安装、启停、升级、重启、回滚及保留数据卸载',t=>{
  const f=fixture(t),{host,store}=f;
  assert.deepEqual(host.snapshot().packages,[]);const project=store.addProject('模拟').createdProjectId;
  f.supply('1.0.0');f.supply('1.1.0');assert.deepEqual(host.tools(),[]);
  host.change('demo','install','1.0.0');const old=host.acquire('demo-inspect');assert.equal(old.tool.plugin_version,'1.0.0');
  assert.throws(()=>host.change('demo','update','1.1.0'),/运行/);old.release();
  assert.equal(host.snapshot().packages[0].health,'degraded');
  host.change('demo','disable');assert.throws(()=>host.acquire('demo-inspect'));
  host.change('demo','enable');host.change('demo','update','1.1.0');
  const again=pluginHost(store,f.software,{pins:f.pins,installRoot:f.installRoot});
  assert.equal(again.tools()[0].plugin_version,'1.1.0');
  again.change('demo','rollback');assert.equal(again.tools()[0].plugin_version,'1.0.0');
  again.change('demo','uninstall');assert.deepEqual(again.tools(),[]);assert.equal(again.snapshot().packages[0].health,'uninstalled');
  assert.equal(store.state().projects[0].id,project);
});
test('离线 ZIP 只安装校验过的发行版本，来源介质移走后仍可用',t=>{
  const f=fixture(t),{m,root}=f.supply('1.0.0'),adapter=fs.readFileSync(path.join(root,'run.mjs'));
  function archive(bytes){return Buffer.from(zipSync({'demo/plugin.json':strToU8(JSON.stringify(m)),'demo/run.mjs':bytes}));}
  const original=archive(adapter);
  assert.throws(()=>f.host.installArchive(original,{id:'demo',version:'2.0.0'}),/不一致/);
  assert.throws(()=>f.host.installArchive(archive(strToU8('different'))),/校验/);
  f.host.installArchive(original,{id:'demo',version:'1.0.0'});fs.rmSync(root,{recursive:true,force:true});
  assert.equal(f.host.acquire('demo-inspect').tool.plugin_version,'1.0.0');
  const stage=fs.mkdtempSync(path.join(f.software,'extract-'));
  assert.throws(()=>extractPlugin(Buffer.from('not a ZIP'),stage));
  assert.throws(()=>extractPlugin(Buffer.from(zipSync({'x/A':strToU8('a'),'x/a':strToU8('b')})),stage));
  assert.deepEqual(fs.readdirSync(stage),[]);
});
test('运行状态可取消、失败分类可查，过程正文与参数不进入统一日志',t=>{
  const {store}=fixture(t),log=runRegistry(store),secret='process-marker-for-test';
  const task=log.begin({project:'demo',plugin_id:'demo',plugin_version:'1.0.0',capability:'demo.inspect',inputs:[{role:'source',id:'a',version:1,sha:'fingerprint',private:secret}],prompt:secret});
  assert.equal(log.list('demo')[0].status,'running');assert.equal(log.list('other').length,0);
  log.cancel(task.id);assert(task.signal.aborted);task.finish('cancelled','CANCELLED');
  assert.equal(log.list('demo')[0].error_class,'CANCELLED');assert(!JSON.stringify(log.list(null)).includes(secret));assert.throws(()=>log.cancel(task.id));
});
test('旧组件的补充兼容认定绑定清单指纹和核心版本',t=>{
  const f=fixture(t),{m}=f.supply('1.0.0',{workbench_max_version:'0.0.1'});
  const qualified={sha256:manifestDigest(m),verifiedOn:[coreVersion]};
  assert.throws(()=>validateManifest(m),/版本/);
  assert.equal(validateManifest(m,qualified),m);
  assert.throws(()=>validateManifest({...m,name:'变更后的清单'},qualified),/版本/);
  assert.throws(()=>validateManifest(m,{...qualified,verifiedOn:['0.0.3']}),/版本/);
});
test('不兼容、越权、包外路径、必需依赖缺失和篡改隔离到单包',t=>{
  const f=fixture(t),{m,root}=f.supply('1.0.0');
  assert.throws(()=>validateManifest({...m,workbench_min_version:'9.0.0'}),/版本/);
  assert.throws(()=>validateManifest({...m,permissions:['project-data:all']}),/权限/);
  assert.throws(()=>validateManifest({...m,entrypoints:{kind:'adapter',module:'../host.mjs'}}),/入口/);
  assert.throws(()=>validateManifest({...m,migrations:['ALTER TABLE projects']}),/迁移/);
  f.supply('1.1.0',{required_dependencies:[{id:'binary',type:'file',path:'missing.exe'}]});
  assert(f.host.snapshot().faults.some(x=>x.message.includes('缺少必需依赖')));
  f.host.change('demo','install','1.0.0');
  const active=f.host.snapshot().active[0];fs.writeFileSync(path.join(active.folder,'extra.txt'),'unexpected file');
  assert.equal(f.host.tools().length,0);assert.equal(f.host.snapshot().packages[0].health,'fault');
  f.host.change('demo','uninstall');assert(fs.existsSync(path.join(active.folder,'extra.txt')));
  fs.writeFileSync(path.join(root,'run.mjs'),'changed');
  assert.throws(()=>f.host.change('demo','install','1.0.0'));assert.equal(f.store.state().status,'ready');
});
