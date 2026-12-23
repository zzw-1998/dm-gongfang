import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';
import {zipSync,strToU8} from 'fflate';
import {createHash} from 'node:crypto';
import {createServer} from '../integration/server.js';
import {createStore} from '../integration/data-root.js';
import {coreServices} from '../integration/services.js';
import {localDesks} from '../integration/local-desks.js';
import {appId,buildId,coreVersion,legacyAppId} from '../integration/plugin-contract.js';
import {assertDemoIsolated,createDemoLayout,demoDate,loadDemo} from '../scripts/demo.mjs';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
function sandbox(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'dm-ready-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const software=path.join(dir,'app');fs.mkdirSync(software);
  const options={software,settingsFile:path.join(dir,'settings.json'),defaultRoot:path.join(dir,'data'),override:''};
  return {dir,options,store:createStore(options)};
}
function filesContain(dir,secret){
  const needle=Buffer.from(secret);
  for(const entry of fs.readdirSync(dir,{recursive:true})){
    const file=path.join(dir,entry.toString());
    if(fs.statSync(file).isFile()&&fs.readFileSync(file).includes(needle))return true;
  }
  return false;
}
test('公开身份、版本和旧安装校验字符串一致',()=>{
  const pkg=JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8'));
  const launcher=fs.readFileSync(path.join(root,'scripts/Launcher.cs'),'utf8');
  assert.equal(pkg.name,'dm-gongfang');
  assert.equal(pkg.version,'0.5.0');
  assert.equal(Object.hasOwn(pkg,'private'),false);
  assert.equal(appId,'dm-gongfang');
  assert.equal(legacyAppId,'personal-dm-workbench');
  assert.equal(coreVersion,pkg.version);
  assert.equal(buildId,'20261223.1');
  assert.equal(launcher.includes('dm-gongfang'),true);
  assert.equal(launcher.includes('personal-dm-workbench'),true);
  assert.match(fs.readFileSync(path.join(root,'integration/server.js'),'utf8'),/DMWorkbench/);
  assert.equal(fs.readFileSync(path.join(root,'integration/catalog.js'),'utf8').includes("spawn('git'"),false);
});
test('身份接口与数据目录名',async t=>{
  const {options}=sandbox(t);
  const server=createServer(options);
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const origin='http://127.0.0.1:'+server.address().port;
  const identity=await (await fetch(origin+'/api/identity')).json();
  assert.deepEqual(identity,{app:'dm-gongfang',version:'0.5.0',build:'20261223.1'});
  const state=await (await fetch(origin+'/api/state')).json();
  assert.equal(state.status,'ready');
  assert.equal(fs.realpathSync.native(state.root),fs.realpathSync.native(options.defaultRoot));
});
test('公开目录在限流时不调用 git，令牌仅来自环境变量',async t=>{
  const {options}=sandbox(t);
  const bin=fs.mkdtempSync(path.join(os.tmpdir(),'dm-fake-git-'));
  const marker=path.join(bin,'git-called');
  if(process.platform==='win32')fs.writeFileSync(path.join(bin,'git.cmd'),'@echo off\r\necho called>"'+marker+'"\r\n');
  else{const git=path.join(bin,'git');fs.writeFileSync(git,'#!/bin/sh\necho called > "'+marker+'"\n');fs.chmodSync(git,0o755);}
  const previousPath=process.env.PATH,previousToken=process.env.DM_COMPONENT_GITHUB_TOKEN;
  process.env.PATH=bin+path.delimiter+(previousPath||'');
  delete process.env.DM_COMPONENT_GITHUB_TOKEN;
  t.after(()=>{process.env.PATH=previousPath;if(previousToken===undefined)delete process.env.DM_COMPONENT_GITHUB_TOKEN;else process.env.DM_COMPONENT_GITHUB_TOKEN=previousToken;fs.rmSync(bin,{recursive:true,force:true});});
  let auth='';
  const fetcher=async(url,opts)=>{
    auth=opts.headers.Authorization||'';
    if(!auth)return new Response('',{status:403});
    if(url.includes('per_page'))return Response.json([]);
    return new Response('',{status:404});
  };
  const server=createServer({...options,catalogOptions:{fetcher}});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const origin='http://127.0.0.1:'+server.address().port;
  const post=()=>fetch(origin+'/api/catalog/refresh',{method:'POST',headers:{origin,'content-type':'application/json'},body:'{}'});
  const denied=await post();
  assert.equal(denied.status,400);
  assert.match((await denied.json()).error,/不会读取本机 Git 凭据/);
  assert.match((await (await fetch(origin+'/api/catalog/refresh',{method:'POST',headers:{origin,'content-type':'application/json'},body:'{}'})).json()).error,/DM_COMPONENT_GITHUB_TOKEN/);
  assert.equal(fs.existsSync(marker),false);
  process.env.DM_COMPONENT_GITHUB_TOKEN='synthetic-catalog-token';
  const ok=await post();
  assert.equal(ok.status,200);
  assert.equal(auth,'Bearer synthetic-catalog-token');
  assert.equal(fs.existsSync(marker),false);
});
test('成功读取公开目录时不索取令牌',async t=>{
  const {options}=sandbox(t);
  let asked=false;
  const server=createServer({...options,catalogOptions:{getKey:async()=>{asked=true;return 'should-not-be-used';},fetcher:async url=>url.includes('per_page')?Response.json([]):new Response('',{status:500})}});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const origin='http://127.0.0.1:'+server.address().port;
  const response=await fetch(origin+'/api/catalog/refresh',{method:'POST',headers:{origin,'content-type':'application/json'},body:'{}'});
  assert.equal(response.status,200);
  assert.equal(asked,false);
});
test('密钥可往返且不会以明文写入数据目录',async t=>{
  const {dir,options,store}=sandbox(t),secret='synthetic-session-key';
  let auth='';
  const svc=coreServices(store,{apiFetch:async(_url,opts)=>{auth=opts.headers.Authorization;return Response.json({data:[{id:'fixture'}]});}});
  const base='https://demo.invalid/v1';
  const saved=svc.save({name:'模拟远程',base,model:'fixture',key:secret});
  assert.equal(saved.profiles[0].hasKey,true);
  assert.equal(JSON.stringify(saved).includes(secret),false);
  assert.deepEqual((await svc.draftModels({id:saved.id,base})).models,['fixture']);
  assert.equal(auth,'Bearer '+secret);
  assert.equal(filesContain(dir,secret),false);
  if(process.platform!=='win32'){
    store.updateRecord('api.profile.'+saved.id,old=>({...old,sealed:'session:missing'}));
    await assert.rejects(svc.draftModels({id:saved.id,base}),/不会写入磁盘/);
  }
});
test('非 Windows 可从环境变量读取密钥且不落盘',{skip:process.platform==='win32'},async t=>{
  const {dir,options,store}=sandbox(t),secret='synthetic-env-key';
  const previous=process.env.DM_GONGFANG_API_KEY;
  process.env.DM_GONGFANG_API_KEY=secret;
  t.after(()=>{if(previous===undefined)delete process.env.DM_GONGFANG_API_KEY;else process.env.DM_GONGFANG_API_KEY=previous;});
  let auth='';
  const svc=coreServices(store,{apiFetch:async(_url,opts)=>{auth=opts.headers.Authorization;return Response.json({data:[{id:'fixture'}]});}});
  const base='https://demo.invalid/v1';
  const saved=svc.save({name:'模拟远程',base,model:'fixture'});
  assert.equal(saved.profiles[0].hasKey,true);
  assert.deepEqual((await svc.draftModels({id:saved.id,base})).models,['fixture']);
  assert.equal(auth,'Bearer '+secret);
  assert.equal(filesContain(dir,secret),false);
  assert.equal(options.defaultRoot.length>0,true);
});
test('非 Windows 的文件夹选择、Office 副本和桌面入口改为说明',{skip:process.platform==='win32'},async t=>{
  const {dir,options}=sandbox(t);
  const server=createServer(options);
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const origin='http://127.0.0.1:'+server.address().port;
  const post=(route,body)=>fetch(origin+'/api/'+route,{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify(body)});
  const folder=await (await post('choose-folder',{})).json();
  assert.equal(folder.path,'');
  assert.match(folder.notice,/填写完整路径/);
  const project=await (await post('projects',{name:'合成',code:'SYN-1',short_name:'合成'})).json();
  const id=project.createdProjectId;
  const docx=Buffer.from(zipSync({'word/document.xml':strToU8('<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"/>')}));
  const form=new FormData();form.set('approved','yes');form.set('file',new Blob([docx]),'合成.docx');
  const saved=await (await fetch(origin+'/api/projects/'+id+'/workspace/import',{method:'POST',headers:{origin},body:form})).json();
  const edited=await (await post('projects/'+id+'/workspace/edit',{fileId:saved.fileId,base:saved.id})).json();
  assert.match(edited.notice,/Office/);
  const exe=path.join(dir,'synthetic.exe');fs.writeFileSync(exe,'fixture');
  const sha=createHash('sha256').update('fixture').digest('hex');
  const launchers=path.join(dir,'local-launchers.json');
  fs.writeFileSync(launchers,JSON.stringify({format:'dm-local-desks-v1',desks:[{id:'demo',name:'演练台',apps:[{id:'report',name:'示例报告',kind:'desktop',file:exe,sha256:sha}]}]}));
  const opened=await localDesks(launchers).open('report');
  assert.equal(opened.state,'unavailable');
  assert.match(opened.notice,/Windows/);
});
test('演示数据是合成项目，并且只写在临时目录',t=>{
  assert.throws(()=>assertDemoIsolated(os.homedir()),/临时目录/);
  const layout=createDemoLayout();
  t.after(()=>fs.rmSync(layout.root,{recursive:true,force:true}));
  const software=path.join(layout.root,'app');fs.mkdirSync(software);
  const state=loadDemo(software,layout);
  const store=createStore({software,settingsFile:path.join(layout.roaming,'DMWorkbench','settings.json'),defaultRoot:layout.data,override:layout.data});
  assert.equal(fs.realpathSync.native(state.root),fs.realpathSync.native(layout.data));
  const byCode=Object.fromEntries(state.projects.map(project=>[project.code,project]));
  assert.equal(byCode['ONC-SIM-2026'].short_name,'肿瘤模拟项目');
  assert.equal(byCode['CARD-SIM-2026'].short_name,'心内模拟队列');
  assert.equal(byCode['ONC-SIM-2026'].completed,1);
  assert.equal(byCode['CARD-SIM-2026'].completed,0);
  assert.equal(state.projects.reduce((sum,project)=>sum+(project.enrolled||0),0),138);
  const tasks=store.projectAction(byCode['ONC-SIM-2026'].id,'tasks');
  const step=tasks.find(node=>node.title==='中期').steps.find(item=>item.title==='复核采集数据与质疑');
  assert.equal(step.planned,demoDate(7));
  assert.equal(step.children[0].title,'复核未闭环手工质疑并更新核查追踪表');
  const note=store.withDb(db=>db.prepare('SELECT name FROM library_files').all());
  assert.deepEqual(note.map(row=>row.name),['合成-SOP-质疑处理.txt']);
  assert.equal(filesContain(layout.root,'sk-'),false);
});
