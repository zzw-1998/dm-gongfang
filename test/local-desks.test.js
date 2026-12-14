import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {createHash} from 'node:crypto';
import {EventEmitter,once} from 'node:events';
import {spawn} from 'node:child_process';
import {localDesks} from '../integration/local-desks.js';
import {createServer} from '../integration/server.js';

const sha=b=>createHash('sha256').update(b).digest('hex');
function fixture(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'dm-desks-test-')),file=path.join(dir,'local-launchers.json');
 const write=apps=>fs.writeFileSync(file,JSON.stringify({format:'dm-local-desks-v1',desks:[{id:'demo',name:'演练台',apps}]}));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));return {dir,file,write};
}
test('已登记桌面入口按原目录无参数启动，重复点击合并且不接受路径', {skip:process.platform!=='win32'},async t=>{
 const {dir,file,write}=fixture(t),exe=path.join(dir,'synthetic.exe');fs.writeFileSync(exe,'fixture');
 const app={id:'report',name:'示例报告',kind:'desktop',file:exe,sha256:sha('fixture')};
 let calls=0;const child=new EventEmitter();child.unref=()=>{};
 const start=(bin,args,options)=>{calls++;assert.equal(bin,exe);assert.deepEqual(args,[]);assert.equal(options.cwd,dir);assert.equal(options.shell,false);assert.equal(options.env.DM_WORKBENCH_DATA,undefined);queueMicrotask(()=>child.emit('spawn'));return child;};
 const desks=localDesks(file,{start});assert.deepEqual(desks.list(),[]);write([app]);assert(!JSON.stringify(desks.list()).includes(dir));
 const [a,b]=await Promise.all([desks.open('report'),desks.open('report')]);assert.equal(calls,1);assert.equal(a.state,'opened');assert.deepEqual(a,b);assert.equal((await desks.open('report')).state,'running');
 child.emit('exit',0);fs.appendFileSync(exe,'changed');await assert.rejects(desks.open('report'),/已变更/);assert.equal(calls,1);
 const srv=createServer({software:process.cwd(),defaultRoot:path.join(dir,'data'),settingsFile:path.join(dir,'prefs.json'),override:'',deskOptions:{start},catalogOptions:{tempRoot:path.join(dir,'jobs')}});
 srv.listen(0,'127.0.0.1');await once(srv,'listening');t.after(()=>new Promise(r=>srv.close(r)));
 const origin='http://127.0.0.1:'+srv.address().port,url=origin+'/api/local-desks/report/open';
 const req=(o,body)=>fetch(url,{method:'POST',headers:{origin:o,'content-type':'application/json'},body:JSON.stringify(body)});
 assert.equal((await req('http://unrelated.invalid',{})).status,403);assert.equal((await req(origin,{file:exe,args:['extra']})).status,400);
 assert(!fs.existsSync(path.join(dir,'data')));assert.equal(calls,1);
});
test('本机服务校验身份后打开，复用同一进程，其他服务占用端口时停止',async t=>{
 const {dir,file,write}=fixture(t),script=path.join(dir,'service.mjs');
 const occupied=http.createServer((req,res)=>{res.end('{"service":"another"}');});
 occupied.listen(0,'127.0.0.1');await once(occupied,'listening');const port=occupied.address().port;
 const code="import http from 'node:http';http.createServer((q,r)=>r.end(JSON.stringify({service:'example'}))).listen(Number(process.env.DM_EXTENSION_PORT),'127.0.0.1');";
 fs.writeFileSync(script,code);write([{id:'web',name:'演练',kind:'service',file:script,cwd:dir,sha256:sha(code),port,route:'/?view=ledger',health:{path:'/id',key:'service',value:'example'}}]);
 let child,count=0;const desks=localDesks(file,{start:(...args)=>{count++;return child=spawn(...args);}});
 try{await assert.rejects(desks.open('web'),/占用/);assert.equal(count,0);}finally{await new Promise(r=>occupied.close(r));}
 try{const [a,b]=await Promise.all([desks.open('web'),desks.open('web')]);assert.equal(count,1);assert.equal(a.url,'http://127.0.0.1:'+port+'/?view=ledger');assert.deepEqual(a,b);assert.deepEqual(await desks.open('web'),a);assert.equal(count,1);}
 finally{if(child&&child.exitCode===null){const exit=once(child,'exit');child.kill();await exit;}}
});
test('地点别名随应用条目透传，旧配置缺省为空，非法值被拒绝',t=>{
 const {dir,file,write}=fixture(t),exe=path.join(dir,'synthetic.exe');fs.writeFileSync(exe,'fixture');
 const app={id:'report',name:'示例报告',kind:'desktop',file:exe,sha256:sha('fixture')};
 const desks=localDesks(file);
 write([app]);
 assert.deepEqual(desks.list()[0].apps[0].siteAliases,[]);
 write([{...app,siteAliases:[]}]);
 assert.deepEqual(desks.list()[0].apps[0].siteAliases,[]);
 write([{...app,siteAliases:['模拟简称A','丙院区']}]);
 assert.deepEqual(desks.list()[0].apps[0].siteAliases,['模拟简称A','丙院区']);
 for(const bad of ['模拟简称A',[''],[1],['x'.repeat(19)],null,['模拟简称A','模拟简称A']]){
  write([{...app,siteAliases:bad}]);
  assert.throws(()=>desks.list(),/地点别名/);
 }
});
