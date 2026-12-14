import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import {once} from 'node:events';
import {spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {zipSync} from 'fflate';
import {attestations,inspectText,inspectSource,policyIssues} from '../integration/clinical-policy.js';
import {tunnelFetch,proxyAddress,parseSystemProxy} from '../integration/proxy.js';
import {createServer} from '../integration/server.js';
import {sopForms} from '../integration/sop-forms.js';

test('附件目录随账户设置读取，新账户为空', t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'dm-layout-test-'));
  t.after(() => fs.rmSync(home, {recursive: true, force: true}));
  const filename = path.join(home, 'form-layouts.json');
  const catalog = sopForms({}, {list: () => []}, {}, filename);
  assert.deepEqual(catalog.list('sample'), []);
  fs.writeFileSync(filename, JSON.stringify([{id:'demo',name:'示例附件',ext:'.docx',sha:'0'.repeat(64),slots:[]}]));
  assert.deepEqual(catalog.list('sample').map(row => row.id), ['demo']);
  assert.deepEqual(sopForms({}, {list: () => []}, {}, path.join(home,'other.json')).list('sample'), []);
});

const approved={kind:'yellow',permit:'P1',preparer:'A',reviewer:'B',proof:'R1',...Object.fromEntries(Object.keys(attestations).map(k=>[k,true]))};

test('红区、小单元格、可反推分组、组合风险及隐藏部件无法人工放行',()=>{
 for(const content of ['受试者编号 DEMO-123','3例','总计 11 人，甲组 8 人','中心01 56岁 2026-01-01 罕见事件','实测PK=23']){
   assert(policyIssues({content,safety:approved}).length,content);
 }
 assert(inspectText('采血时点需泛化',['drug','dose']).length);
 assert(policyIssues({content:'已去标识的概要',safety:{...approved,cta:false}}).length);
 assert(policyIssues({content:'已去标识的概要',safety:{...approved,reviewer:'A'}}).length);
 assert.deepEqual(policyIssues({content:'已去标识的概要',safety:approved}),[]);
 assert(policyIssues({content:'汇总',safety:approved,uncontrolled:true}).length);
 const file={name:'form.docx',bytes:Buffer.from(zipSync({'word/document.xml':Buffer.from('<w:document/>'),'word/commentsExtended.xml':Buffer.from('<x/>')}))};
 assert(inspectSource(file).length);
 assert(inspectSource({name:'counts.csv',bytes:Buffer.from('组,人数\n甲,9\n合计,11')}).some(s=>s.includes('反推')));
 assert(inspectSource({name:'records.csv',bytes:Buffer.from('USUBJID,visit\nA123,1')}).some(s=>s.includes('明细行')));
});
test('通过真实 CONNECT 隧道查询模型，检查证书、故障及代理不接收 API 密钥',async t=>{
 assert.equal(parseSystemProxy('ProxyEnable REG_DWORD 0x1','ProxyServer REG_SZ https=127.0.0.1:8211;socks=127.0.0.1:8212'),'http://127.0.0.1:8211');
 assert.equal(parseSystemProxy('ProxyEnable REG_DWORD 0x0','ProxyServer REG_SZ 127.0.0.1:8211'),'');
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'dm-tunnel-'));
 t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
 const cfg=path.join(tmp,'openssl.cnf');fs.writeFileSync(cfg,'[req]\ndistinguished_name=dn\n[dn]\n');
 const key=path.join(tmp,'key.pem'),cert=path.join(tmp,'cert.pem');
 const mk=spawnSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-config',cfg,'-subj','/CN=dm-test.invalid','-addext','subjectAltName=DNS:dm-test.invalid','-keyout',key,'-out',cert],{windowsHide:true});
 if(mk.error?.code==='ENOENT')return t.skip('OpenSSL unavailable');
 assert.equal(mk.status,0);
 let auth,connects=0;
 const peer=https.createServer({key:fs.readFileSync(key),cert:fs.readFileSync(cert)},(req,res)=>{auth=req.headers.authorization;res.end('{"data":[]}');});
 peer.listen(0,'127.0.0.1');await once(peer,'listening');
 const proxy=http.createServer();
 proxy.on('connect',(req,socket,head)=>{connects++;assert.equal(req.headers.authorization,undefined);const dest=net.connect(peer.address().port,'127.0.0.1',()=>{socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');if(head.length)dest.write(head);dest.pipe(socket);socket.pipe(dest);});socket.on('error',()=>dest.destroy());dest.on('error',()=>socket.destroy());socket.on('close',()=>dest.destroy());dest.on('close',()=>socket.destroy());});
 proxy.listen(0,'127.0.0.1');await once(proxy,'listening');
 const address='http://127.0.0.1:'+proxy.address().port,url='https://dm-test.invalid/v1/models',send=()=>tunnelFetch(url,{headers:{Authorization:'Bearer synthetic'},signal:AbortSignal.timeout(5000)},address);
 try{
   await assert.rejects(send());const ca=tls.getCACertificates('default');
   try{tls.setDefaultCACertificates([...ca,fs.readFileSync(cert,'utf8')]);assert.deepEqual(await (await send()).json(),{data:[]});assert.equal(auth,'Bearer synthetic');}
   finally{tls.setDefaultCACertificates(ca);}
 }finally{await Promise.all([peer,proxy].map(s=>new Promise(resolve=>s.close(resolve))));}
 assert.equal(connects,2);await assert.rejects(send());assert.throws(()=>proxyAddress('http://remote.invalid:1000'));
});
test('普通 API 门禁绑定请求，黄区许可变动与红区均零发送；批次预览、重试、撤销及深处引用',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'dm-clinical-')),app=path.join(dir,'software');fs.mkdirSync(app);
 let calls=0;
 const srv=createServer({software:app,settingsFile:path.join(dir,'preferences.json'),defaultRoot:path.join(dir,'private'),override:'',catalogOptions:{tempRoot:path.join(dir,'jobs')},crypt:v=>v,
   apiFetch:async()=>{calls++;return Response.json({choices:[{message:{content:'合成回复'}}]});}});
 srv.listen(0,'127.0.0.1');await once(srv,'listening');t.after(async()=>{await new Promise(r=>srv.close(r));fs.rmSync(dir,{recursive:true,force:true});});
 const origin='http://127.0.0.1:'+srv.address().port;
 async function api(route,data){const form=data instanceof FormData;const r=await fetch(origin+'/api/'+route,data?{method:'POST',headers:form?{origin}:{origin,'Content-Type':'application/json'},body:form?data:JSON.stringify(data)}:{});const v=await r.json();if(!r.ok)throw Error(v.error);return v;}
 const base='https://mock.invalid/v1',c=await api('connections/save',{name:'fixture',base,region:'demo',model:'fixture',key:'dummy',allowProjectCloud:true});
 const input={id:c.id,model:'fixture',prompt:'已去标识的摘要',expectedBase:base,safety:approved};
 for(const prompt of ['USUBJID: SYN004','人数=3','总计12人，甲组9人']){
   const check=await api('ask/preview',{...input,prompt});assert(check.blockers.length);
   await assert.rejects(api('ask',{...input,prompt,confirm:true,token:check.token}));
 }
 const permit=await api('ask/preview',input);assert.deepEqual(permit.blockers,[]);
 await assert.rejects(api('ask',{...input,safety:{...approved,permit:'OTHER'},token:permit.token,confirm:true}));
 assert.equal(calls,0);await api('ask',{...input,token:permit.token,confirm:true});assert.equal(calls,1);
 const project=(await api('projects',{code:'FIX',short_name:'试验',name:'模拟项目'})).createdProjectId;
 const batch=randomUUID(),later=randomUUID(),contents=Array.from({length:20},(_,i)=>'段落 '+i+'。').join('\n\n')+'\n\n目标字段 ALAST';
 function data(batch,name,body,sha,meta){const f=new FormData();f.set('batch',batch);f.set('project',project);f.set('version','v1');f.set('file',new Blob([body]),name);if(sha){f.set('approved','yes');f.set('sha',sha);}if(meta){f.set('index','yes');f.set('metadata',JSON.stringify({...meta,scope:'演练',source:name,trust:'历史参考',status:'历史'}));}return f;}
 const name='SOP.md',preview=await api('library/batch/preview',data(batch,name,contents));assert.equal((await api('library')).length,0);
 const first=await api('library/batch/commit',data(batch,name,contents,preview.sha,preview.metadata));assert(first.indexed>4&&first.readable);
 const hit=(await api('knowledge/search',{q:'ALAST',project}))[0];assert(hit.locator);
 const question={task:'question',question:'核对字段',knowledge:[first.id],citations:[hit.id],safety:{kind:'synthetic'}};
 const review=await api('projects/'+project+'/review/preview',question);assert(review.evidence[0].body.includes('ALAST'));
 const retry=await api('library/batch/commit',data(batch,name,contents,preview.sha,preview.metadata));assert.equal(retry.id,first.id);
 await api('library/batch/commit',data(later,'copy.md',contents,preview.sha,preview.metadata));
 const more=await api('library/batch/preview',data(batch,name,'第二份原件'));assert(more.conflict);
 await api('library/batch/commit',data(batch,name,'第二份原件',more.sha));
 assert.equal((await api('library/batch/history',{project})).length,2);
 assert.deepEqual(await api('library/batch/undo',{batch,project}),{removed:1,protected:1});assert.equal((await api('library')).length,1);
 assert((await api('knowledge/cite',{project,id:hit.id})).active);
});
