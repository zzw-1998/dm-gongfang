import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {randomUUID} from 'node:crypto';
import http from 'node:http';
import {once} from 'node:events';
import {createStore} from '../integration/data-root.js';
import {systemPrompt} from '../integration/clinical-policy.js';
import {coreServices} from '../integration/services.js';
import {createServer} from '../integration/server.js';

function sandbox(t){
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'dm-core-'));
  const options={software:path.join(temp,'app'),settingsFile:path.join(temp,'prefs.json'),defaultRoot:path.join(temp,'storage'),override:''};
  fs.mkdirSync(options.software);
  t.after(()=>fs.rmSync(temp,{force:true,recursive:true}));
  return {options,store:createStore(options)};
}
test('既有项目兼容，编辑、进度、归档与恢复保留内容及项目隔离',t=>{
  const {store,options}=sandbox(t);
  const a=store.addProject('甲').createdProjectId,b=store.addProject('乙').createdProjectId;
  store.projectAction(a,'edit',{name:'甲新版',notes:'复核'});
  store.projectAction(a,'add-task',{title:'测试'});
  const task=store.projectAction(a,'tasks').find(t=>t.title==='测试');
  assert.throws(()=>store.projectAction(b,'set-task',{taskId:task.id,done:true}));
  store.projectAction(a,'set-task',{taskId:task.id,done:true});
  store.projectAction(a,'archive');
  const saved=createStore(options).state().projects.find(p=>p.id===a);
  assert.equal(saved.status,'archived');assert.equal(saved.name,'甲新版');assert.equal(saved.notes,'复核');assert.equal(saved.completed,1);assert.equal(saved.total,5);
  assert.throws(()=>store.projectAction(a,'add-task',{title:'不应写入'}),/归档/);
  store.projectAction(a,'restore');assert.equal(store.projectAction(a,'tasks').find(t=>t.id===task.id).done,1);
  assert.equal(store.projectAction(b,'tasks').length,4);
});
test('组件清单可登记、重开、移除，禁止混入其他字段或非本机入口',t=>{
  const {store,options}=sandbox(t),service=coreServices(store);
  const addon={format:'dm-addon-v1',id:'sample',name:'合成工具',version:'1.0',entry:'http://127.0.0.1:4100/'};
  assert.equal(service.addons().length,0);service.install(addon);
  assert.equal(coreServices(createStore(options)).addons()[0].entry,addon.entry);
  assert.throws(()=>service.install({...addon,entry:'https://example.com/'}),/本机/);
  assert.throws(()=>service.install({...addon,records:[1]}),/清单/);
  service.remove('addon.',addon.id);assert.equal(service.addons().length,0);
});
test('实际 HTTP 链路只向模拟服务发送确认的文本和密钥，结果与明文密钥不落盘',async t=>{
  const {options}=sandbox(t),requests=[];
  const prompt=randomUUID(),reply=randomUUID(),secret=randomUUID();
  const peer=http.createServer(async(req,res)=>{
    let body='';for await(const chunk of req)body+=chunk;
    requests.push({url:req.url,auth:req.headers.authorization,body});
    res.writeHead(200,{'Content-Type':'application/json'});
    res.end(JSON.stringify(req.url.endsWith('/models')?{data:[{id:'mock-model'}]}:{choices:[{message:{content:reply}}]}));
  });
  peer.listen(0,'127.0.0.1');await once(peer,'listening');
  const base='http://127.0.0.1:'+peer.address().port+'/v1';
  const server=createServer({...options,crypt:(v,decrypt)=>decrypt?secret:'encrypted-test-value'});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(async()=>{await Promise.all([peer,server].map(s=>new Promise(r=>s.close(r))));});
  const origin='http://127.0.0.1:'+server.address().port;
  const post=async(route,data)=>fetch(origin+'/api/'+route,{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify(data)});
  const profile=await (await post('connections/save',{name:'模拟',base,model:'mock-model',key:secret})).json();
  const input={id:profile.id,expectedBase:base,prompt,model:'mock-model',confirm:true};
  assert.equal(profile.profiles[0].hasKey,true);assert(!JSON.stringify(profile).includes(secret));
  assert.equal((await post('ask',{...input,confirm:false})).status,400);
  assert.equal((await post('ask',{...input,expectedBase:base+'-old'})).status,400);
  assert.equal(requests.length,0);
  assert.deepEqual((await (await post('connections/models',input)).json()).models,['mock-model']);
  input.safety={kind:'synthetic'};input.token=(await (await post('ask/preview',input)).json()).token;
  assert.deepEqual(await (await post('ask',input)).json(),{reply});
  assert.equal(requests[1].url,'/v1/chat/completions');assert.equal(requests[1].auth,'Bearer '+secret);
  assert.deepEqual(JSON.parse(requests[1].body) .messages,[{role:'system',content:systemPrompt},{role:'user',content:prompt}]);
  for(const entry of fs.readdirSync(options.defaultRoot,{recursive:true})){
    const f=path.join(options.defaultRoot,entry);if(!fs.statSync(f).isFile())continue;
    const bytes=fs.readFileSync(f);for(const value of [prompt,reply,secret])assert(!bytes.includes(Buffer.from(value)));
  }
  assert.equal((await post('connections/save',{id:profile.id,name:'改变地址',base:'https://example.invalid/v1'})).status,400);
  assert.deepEqual((await (await post('connections/remove',{id:profile.id})).json()).profiles,[]);
});
