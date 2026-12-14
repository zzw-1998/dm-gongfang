import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {once} from 'node:events';
import {createHash} from 'node:crypto';
import {createStore} from '../integration/data-root.js';
import {createServer} from '../integration/server.js';

function fixture(t) {
  const temp=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'dm-shell-test-')));
  t.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
  const software=path.join(temp,'app'),root=path.join(temp,'private'),settingsFile=path.join(temp,'profile','settings.json');
  fs.mkdirSync(software);
  const options={software,settingsFile,defaultRoot:path.join(temp,'managed','data'),override:''};
  return {temp,software,root,settingsFile,options,store:createStore(options)};
}

test('首次启动自动建立独立的空 DM 工坊数据目录，软件目录保持干净',t=>{
  const {store,software,temp,settingsFile,options}=fixture(t);
  assert.deepEqual(store.state(),{status:'ready',root:options.defaultRoot,projects:[]});
  assert.equal(JSON.parse(fs.readFileSync(settingsFile)).dataRoot,options.defaultRoot);
  assert.equal(store.state().root,options.defaultRoot);
  for (const folder of [software,temp,path.join(software,'data')]) assert.throws(()=>store.select(folder,'create'),/分开/);
  const other=path.join(temp,'other');fs.mkdirSync(other);fs.writeFileSync(path.join(other,'existing.txt'),'keep');
  assert.throws(()=>store.select(other,'create'),/空文件夹/);
  assert.deepEqual(fs.readdirSync(other),['existing.txt']);
  assert.deepEqual(fs.readdirSync(software),[]);
});

test('项目、标识及文件指纹在更换软件目录后可找回，磁盘断开时保留原设置',t=>{
  const {temp,root,store,options,software,settingsFile}=fixture(t);
  assert.equal(store.select(root,'create').projects.length,0);
  const {projects}=store.addProject('合成项目'); assert.equal(projects.length,1);
  const file=path.join(root,'projects',projects[0].id,'sample.txt');
  fs.writeFileSync(file,'synthetic');const digest=()=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  const expected=digest();
  const next=path.join(temp,'new-app');fs.mkdirSync(next);
  const replacement=createStore({...options,software:next});
  assert.equal(replacement.state().projects[0].id,projects[0].id);assert.equal(digest(),expected);
  assert.deepEqual(fs.readdirSync(software),[]);assert.deepEqual(fs.readdirSync(next),[]);
  const unplugged=path.join(temp,'offline');fs.renameSync(root,unplugged);
  assert.equal(replacement.state().status,'unavailable');assert(!fs.existsSync(root));
  assert.equal(JSON.parse(fs.readFileSync(settingsFile)).dataRoot,root);
  assert.equal(replacement.select(unplugged,'open').projects[0].name,'合成项目');
});

test('已有目录仅接受配套标识与主库，遇到未来版本时拒绝打开',t=>{
  const {store,root}=fixture(t);
  store.select(root,'create'); const file=path.join(root,'workbench.json'),marker=JSON.parse(fs.readFileSync(file));
  fs.writeFileSync(file,JSON.stringify({...marker,schema_version:1000}));
  assert.throws(()=>store.select(root,'open'),/版本不兼容/);
  assert.equal(store.state().status,'unavailable');
  fs.writeFileSync(file,JSON.stringify({...marker,id:'different'}));
  assert.throws(()=>store.addProject('合成项目'),/不匹配/);
});

test('环境变量覆盖个人设置，便携模式不改写原设置',t=>{
  const {options,root,temp,store,settingsFile}=fixture(t);
  store.select(root,'create');
  const external=path.join(temp,'portable'), portable=createStore({...options,override:external});
  assert.equal(portable.state().status,'unavailable');
  assert.throws(()=>portable.select(root,'open'),/环境变量/);
  portable.select(external,'create');
  assert.equal(portable.state().root,external);assert.equal(JSON.parse(fs.readFileSync(settingsFile)).dataRoot,root);
});

test('本机 HTTP 入口可以选目录和建项目，跨来源的写操作被拒绝',async t=>{
  const {options,root}=fixture(t);
  const server=createServer({...options,chooseFolder:async()=>root});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const base='http://127.0.0.1:'+server.address().port;
  async function post(route,body,origin=base){return fetch(base+'/api/'+route,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body)});}
  assert.equal((await (await fetch(base+'/api/state')).json()).status,'ready');
  assert.equal((await post('root',{mode:'create',path:root},'http://other.invalid')).status,403);assert(!fs.existsSync(root));
  assert.equal((await (await post('choose-folder',{})).json()).path,root);
  assert.equal((await post('root',{mode:'create',path:root})).status,200);
  assert.equal((await post('projects',{name:'   '})).status,400);
  assert.equal((await post('projects',{name:'HTTP 样例'})).status,400);
  assert.equal((await (await post('projects',{name:'HTTP 样例',code:'HTTP-01',short_name:'样例'})).json()).projects[0].name,'HTTP 样例');
});

test('可直接创建第一个项目，重启后仍在，既有设置和异常目录不会被覆盖',t=>{
  const {store,options,root}=fixture(t);
  const result=store.addProject('首个项目');
  assert.equal(result.createdProjectId,result.projects[0].id);
  assert(fs.statSync(path.join(options.defaultRoot,'projects',result.createdProjectId)).isDirectory());
  assert.equal(createStore(options).state().projects[0].id,result.createdProjectId);
  store.select(root,'create');
  assert.equal(createStore(options).state().root,root);
  fs.renameSync(root,root+'-offline');
  assert.equal(createStore(options).state().status,'unavailable');
  assert(!fs.existsSync(root));
});

test('默认位置非空且无 DM 工坊标识时保留原文件',t=>{
  const {options,store,settingsFile}=fixture(t);
  fs.mkdirSync(options.defaultRoot,{recursive:true});
  fs.writeFileSync(path.join(options.defaultRoot,'existing.txt'),'keep');
  assert.equal(store.state().status,'unavailable');
  assert.deepEqual(fs.readdirSync(options.defaultRoot),['existing.txt']);
  assert(!fs.existsSync(settingsFile));
});
