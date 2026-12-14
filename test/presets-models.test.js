import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createStore} from '../integration/data-root.js';
import {coreServices} from '../integration/services.js';
import {workflowPacks,manageWorkflowPack} from '../integration/workflow-presets.js';
import {overviewRows,projectLabel} from '../frontend/src/overview-data.js';

function fixture(t){
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'dm-flow-update-')),software=path.join(tmp,'software');
  fs.mkdirSync(software);t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
  return createStore({software,defaultRoot:path.join(tmp,'data'),settingsFile:path.join(tmp,'settings.json'),override:''});
}
const input=p=>({preset:p.id,presetVersion:p.version});
test('三种流程独立，通用项目可套用，调整后的日期、备注和历史保留',t=>{
  const store=fixture(t),packs=store.withDb(workflowPacks),create=(code,extra={})=>store.addProject({code,short_name:code,name:'模拟项目名称',...extra}).createdProjectId;
  const [random,dm,both]=packs,blank=create('A'),tasks=id=>store.projectAction(id,'tasks');
  assert.equal(tasks(blank).length,4);
  const narrow=create('B',{...input(random),selected:[0,1]});assert.equal(tasks(narrow)[0].steps.length,2);
  store.projectAction(narrow,'apply-workflow',input(both));assert.deepEqual(tasks(narrow).flatMap(n=>n.steps.map(s=>s.title)),both.rows.map(r=>r.title));
  store.projectAction(narrow,'apply-workflow',{preset:'basic',presetVersion:'1'});assert.deepEqual(tasks(narrow).map(n=>n.title),['合同签订','项目启动','项目执行','项目结束']);
  assert(packs.every(p=>p.enabled));assert(!dm.rows.some(r=>r.title.includes('随机化')));
  for(const row of [...dm.rows,...random.rows])assert(both.rows.some(r=>r.node===row.node&&r.title===row.title));
  store.projectAction(blank,'apply-workflow',input(random));let nodes=tasks(blank);assert.deepEqual(nodes.map(n=>n.title),['前期','中期','后期','全程']);
  assert.equal(store.state().projects.find(p=>p.id===blank).workflow.id,random.id);
  const n=nodes[1],s=n.steps[0],args={nodeId:n.id,id:s.id};
  store.projectAction(blank,'save-step',{...args,title:s.title,note:'人工复核',repeatable:true});
  store.projectAction(blank,'toggle-step',{...args,done:true});store.projectAction(blank,'next-step-round',args);
  const more=store.projectAction(blank,'apply-workflow',input(both));assert(more.added>0);
  assert.equal(tasks(blank).find(v=>v.id===n.id).steps.find(v=>v.id===s.id).history[0].note,'人工复核');
  assert.equal(store.projectAction(blank,'apply-workflow',input(both)).added,0);
  assert.throws(()=>store.projectAction(blank,'arrange-workflow',{nodeId:n.id,stepId:s.id,action:'remove'}),/保留/);
  store.projectAction(blank,'arrange-workflow',{nodeId:n.id,stepId:s.id,action:'down'});assert.equal(tasks(blank)[1].steps[1].id,s.id);
  const old=create('C'),oldNode=tasks(old)[0];store.projectAction(old,'task-dates',{taskId:oldNode.id,note:'已有备注'});
  store.projectAction(old,'apply-workflow',input(dm));assert.equal(tasks(old).find(n=>n.id===oldNode.id).note,'已有备注');
  assert.throws(()=>create('BAD',{...input(random),selected:[]}));assert(!store.state().projects.some(p=>p.code==='BAD'));
  store.projectAction(blank,'archive');assert.throws(()=>store.projectAction(blank,'apply-workflow',input(dm)),/归档/);
});
test('附加组件中的流程包能启停与复用，携带子步骤但不携带项目工作记录',t=>{
  const store=fixture(t),pack={format:'dm-workflow-pack-v1',id:'fixture',name:'自定义',version:'1',rows:[{node:'试运行',title:'核对',repeatable:true,checks:['准备','结束'],note:'模拟历史备注'}]};
  const packs=manageWorkflowPack(store,'import',{pack});assert(!JSON.stringify(packs).includes('模拟历史备注'));
  const id=store.addProject({name:'模拟项目',short_name:'DEMO',code:'D',...input(pack)}).createdProjectId;
  store.projectAction(id,'apply-workflow',input(pack));const n=store.projectAction(id,'tasks')[0];assert.deepEqual(n.steps[0].children.map(s=>s.title),['准备','结束']);
  manageWorkflowPack(store,'toggle',{id:pack.id,enabled:false});
  assert.throws(()=>store.projectAction(id,'apply-workflow',input(pack)),/停用/);assert.equal(store.projectAction(id,'tasks')[0].id,n.id);
  assert.throws(()=>manageWorkflowPack(store,'import',{pack:{...pack,id:'combined'}}),/独立/);
});
test('自动发现与编辑预览均只查询模型目录，同地址密钥可复用，代理和不同厂商使用各自协议',async t=>{
  const store=fixture(t),hits=[];
  const respond=(url,options,proxy='')=>{hits.push({url,options,proxy});return Response.json(url.endsWith('/api/tags')?{models:[{name:'synthetic-local'}]}:{data:[{id:'test-text'},{id:'test-text'},{id:null}]});};
  const svc=coreServices(store,{apiFetch:respond,proxyFetch:respond,crypt:v=>v}),proxy='http://127.0.0.1:9010';
  const p=svc.save({base:'https://api.openai.com/v1/chat/completions',name:'模拟',model:'',key:'test-only',proxy});
  assert.equal(p.profiles[0].base,'https://api.openai.com/v1');
  assert.deepEqual((await svc.call({id:p.id,expectedBase:p.profiles[0].base},true)).models,['test-text']);
  assert.equal(hits[0].url,'https://api.openai.com/v1/models');assert.equal(hits[0].proxy,proxy);assert.equal(hits[0].options.body,undefined);
  assert.deepEqual((await svc.draftModels({id:p.id,base:'https://api.openai.com',proxy})).models,['test-text']);
  await assert.rejects(svc.draftModels({id:p.id,base:'https://example.invalid/v1'}),/密钥/);
  const a=await svc.draftModels({base:'https://api.anthropic.com/v1',key:'draft-only'});assert(a.models.length);assert.equal(hits.at(-1).options.headers['x-api-key'],'draft-only');
  assert.deepEqual((await svc.draftModels({base:'http://127.0.0.1:11434/v1',proxy})).models,['synthetic-local']);assert.equal(hits.at(-1).proxy,'');
  assert.equal(svc.connections().profiles.length,1);assert(hits.every(h=>!h.options.body));
});
test('概览和动态只使用简称，旧项目名称不外露',()=>{
 const p={id:'example',short_name:'演练',name:'较长的完整研究名称',created_at:'2026-12-01',status:'active'};
 const out=overviewRows([p],{},'2026-12-03');assert(!JSON.stringify(out.events).includes(p.name));assert.equal(out.events[0].project,p.short_name);
 assert.equal(projectLabel({...p,short_name:'',code:'D1'}),'D1');assert(!projectLabel({...p,short_name:''}).includes(p.name));
});
