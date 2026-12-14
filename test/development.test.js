import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {once} from 'node:events';
import {createStore} from '../integration/data-root.js';
import {createServer} from '../integration/server.js';

function setup(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'dm-dev-'));
  t.after(()=>fs.rmSync(dir,{force:true,recursive:true}));
  const software=path.join(dir,'software');fs.mkdirSync(software);
  return {software,defaultRoot:path.join(dir,'private'),settingsFile:path.join(dir,'profile.json'),override:''};
}
test('项目编号唯一；四项预设幂等；合同金额、开票及中心累计按项目核对',t=>{
  const store=createStore(setup(t)),input={code:'TRIAL-01',short_name:'一号',name:'合成临床研究'};
  const result=store.addProject(input),id=result.createdProjectId;
  const run=(action,body={})=>store.projectAction(id,action,body);
  assert.throws(()=>store.addProject({...input,code:'trial-01'}),/编号/);
  assert.equal(store.state().projects.length,1);
  assert.deepEqual(run('tasks').map(t=>t.title),['合同签订','项目启动','项目执行','项目结束']);
  run('seed-tasks');assert.equal(run('tasks').length,4);
  const task=run('tasks')[0];run('task-dates',{taskId:task.id,planned:'2026-01-01'});run('set-task',{taskId:task.id,done:true});
  assert.equal(run('tasks')[0].planned,'2026-01-01');assert(run('tasks')[0].actual);
  const contract={name:'主合同',amount:'1000.05',start:'2026-01-01',end:'2026-12-31'};
  run('save-contract',contract);run('save-contract',{...contract,name:'补充',amount:'100.10'});
  const contractId=run('ledger').contracts[0].id;
  const bill={contract_id:contractId,planned:'50.02',plan_date:'2026-01-02',actual:'50.01',issued:'2026-01-03',received:'2026-01-04',reason:'尾差'};
  run('save-invoice',bill);run('save-invoice',{contract_id:contractId,planned:'75',plan_date:'2026-01-20'});
  let s=run('ledger').summary;
  assert.equal(s.amount,110015);assert.equal(s.billed,5001);assert.equal(s.received,5001);assert.equal(s.balance,105014);assert.equal(s.planned,12502);
  assert.throws(()=>run('save-contract',{...contract,id:contractId,amount:'20'}),/已开票/);
  assert.throws(()=>run('save-invoice',{...bill,actual:'2000'}),/超过/);
  assert.throws(()=>run('save-invoice',{...bill,received:'2026-01-01'}),/日期/);
  assert.throws(()=>run('save-invoice',{...bill,reason:''}),/差异/);
  const b=store.addProject({...input,code:'B'}).createdProjectId;
  assert.throws(()=>store.projectAction(b,'save-invoice',bill),/本项目/);
  assert.equal(s.enrolled,null);
  const center={center:'中心 A',target:100,screened:40,enrolled:30,as_of:'2026-01-20'};
  run('save-center',center);assert.throws(()=>run('save-center',center),/已登记/);
  run('save-center',{...center,id:run('ledger').centers[0].id,enrolled:35});
  run('save-center',{...center,center:'中心 B',target:50,screened:10,enrolled:10});
  s=run('ledger').summary;assert.equal(s.enrolled,45);assert.equal(s.percent,30);
  run('archive');assert.throws(()=>run('save-center',center),/归档/);
});
test('旧名称项目读取时编号留待补全，原任务和文件保留',t=>{
  const store=createStore(setup(t));store.withDb(db=>db.prepare('INSERT INTO projects VALUES(?,?,?)').run('old','旧项目','2026-01-01'),false);
  assert.equal(store.state().projects[0].code,'');assert.deepEqual(store.projectAction('old','tasks'),[]);
  store.projectAction('old','add-task',{title:'先前的任务'});
  store.projectAction('old','edit',{name:'旧项目',code:'OLD-01',short_name:'旧项',notes:''});
  store.projectAction('old','seed-tasks');assert.equal(store.projectAction('old','tasks').length,5);
});
test('空知识库上传下载；从 Releases 取得清单、过滤核心、站内下载并登记',async t=>{
  const opts=setup(t),manifest={format:'dm-addon-v1',id:'example',name:'合成组件',version:'1.2',entry:'http://127.0.0.1:4900/'};
  const calls=[];
  const catalogOptions={getKey:async()=>'test',fetcher:async(url,options)=>{
    calls.push([url,options.headers.Accept]);if(!options.headers.Authorization)return new Response('',{status:404});
    if(url.includes('?per_page='))return Response.json([{tag_name:'v1.0',draft:false,assets:[{id:1,name:'core.zip'}]},{tag_name:'extra',draft:false,assets:[{id:2,name:'example.addon.json',size:140},{id:3,name:'example-1.2.zip'},{id:4,name:'dm-conversion.addon.json',size:300},{id:5,name:'dm-conversion-0.0.1.zip'}]}]);
    if(url.endsWith('/4'))return Response.json({format:'dm-local-tools-v1',id:'dm-conversion',name:'建库工具',version:'0.0.1'});
    return url.endsWith('/2')?Response.json(manifest):new Response('synthetic package');}};
  const srv=createServer({...opts,catalogOptions});srv.listen(0,'127.0.0.1');await once(srv,'listening');
  t.after(()=>new Promise(r=>srv.close(r)));
  const origin='http://127.0.0.1:'+srv.address().port;
  const get=p=>fetch(origin+'/api/'+p),post=(p,data)=>fetch(origin+'/api/'+p,{method:'POST',headers:data instanceof FormData?{origin}:{origin,'content-type':'application/json'},body:data instanceof FormData?data:JSON.stringify(data)});
  assert.deepEqual(await (await get('library')).json(),[]);
  const f=new FormData();f.set('file',new Blob(['test-only']),'sop.txt');f.set('kind','SOP');f.set('version','V1');
  const [doc]=await (await post('library/upload',f)).json();
  assert.equal((await (await post('library/upload',f)).json()).length,1);
  assert.equal(await (await get('library/'+doc.id+'/file')).text(),'test-only');
  assert.equal((await (await get('catalog')).json()).remote.length,0);assert.equal(calls.length,0);
  const list=await (await post('catalog/refresh',{})).json();assert.equal(list.remote.length,2);assert.equal(list.remote[0].id,'example');assert.equal(list.remote[1].native,true);
  assert.equal(await (await get('catalog/assets/3')).text(),'synthetic package');assert.equal((await get('catalog/assets/1')).status,400);
  assert.equal((await (await post('catalog/register',{id:'example'})).json()).addons[0].entry,manifest.entry);
});
