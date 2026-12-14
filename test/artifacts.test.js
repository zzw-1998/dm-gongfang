import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {Readable} from 'node:stream';
import {randomUUID,createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {createStore} from '../integration/data-root.js';
import {projectWorkspace} from '../integration/workspace.js';
import {backups} from '../integration/backup.js';
import {jobIsolation,runIsolated} from '../integration/job-isolation.js';
import {runRegistry} from '../integration/runs.js';
const sha=b=>createHash('sha256').update(b).digest('hex');
function setup(t){
  const tmp=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'dm-artifacts-')));t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
  const app=path.join(tmp,'app');fs.mkdirSync(app);const opts={software:app,settingsFile:path.join(tmp,'s.json'),defaultRoot:path.join(tmp,'root'),override:''};
  const store=createStore(opts),project=store.addProject('测试').createdProjectId,ws=projectWorkspace(store);
  async function upload(name,bytes,extra={}){
    const f=new FormData();f.set('kind','其他资料');f.set('approved','yes');f.set('file',new Blob([bytes]),name);for(const [k,v] of Object.entries(extra))f.set(k,v);
    const r=new Request('http://localhost/',{method:'POST',body:f}),req=Readable.fromWeb(r.body);req.headers={'content-type':r.headers.get('content-type')};return ws.upload(project,req);
  }
  return {tmp,opts,app,store,project,ws,upload};
}
test('派生产物共享运行文件，用户重开后保留依赖；篡改、越项目和未确认输出不能冒充正式版本',async t=>{
  const {tmp,store,opts,project:p,ws,upload}=setup(t),a=await upload('source.txt','synthetic v1'),b=await upload('source.txt','synthetic v2',{fileId:a.fileId,base:a.id});
  const run=randomUUID(),bytes=Buffer.from('derived'),dir=path.join(store.activeRoot(),'projects',p,'tool-runs',run);fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(dir,'answer.txt'),bytes);
  const job={id:run,project:p,tool:'demo',plugin_id:'demo',plugin_version:'1.0.0',capability:'demo.inspect',status:'draft',at:new Date().toISOString(),
    files:['answer.txt'],artifacts:[{id:run+'/0',sha:sha(bytes),size:bytes.length}],inputs:[{role:'source',id:b.id,version:b.version,sha:b.sha}]};
  store.updateRecord('tool-run.'+run,()=>job);
  const v=ws.fromRun(p,{runId:run,index:0,kind:'审阅报告',approved:true}),f=ws.list(p).files.find(f=>f.id===v.fileId);
  assert.equal(f.versions[0].state,'draft');assert(f.versions[0].relative_path.includes('tool-runs/'));
  assert(!fs.existsSync(path.join(store.activeRoot(),'projects',p,'reviews',v.fileId)));assert.equal(ws.lineage(p,v.id).nodes.length,3);
  assert.throws(()=>ws.mark(p,{version:v.id,state:'confirmed',note:'测试'}),/草稿|待核/);
  assert.throws(()=>ws.lineage(store.addProject('其他').createdProjectId,v.id),/本项目/);
  const templateRun={...job,id:randomUUID(),status:'passed',profile_pending:true,inputs:[{role:'template',id:b.id,version:b.version,sha:b.sha,profile_version:'Example-2'}]};
  const out=path.join(store.activeRoot(),'projects',p,'tool-runs',templateRun.id);fs.mkdirSync(out);fs.writeFileSync(path.join(out,'answer.txt'),bytes);
  store.updateRecord('tool-run.'+templateRun.id,()=>templateRun);
  const pending=ws.fromRun(p,{runId:templateRun.id,index:0,kind:'审阅报告',approved:true});
  assert.throws(()=>ws.mark(p,{version:pending.id,state:'confirmed',note:'样例'}),/目标模板/);
  assert.equal(ws.getVersion(p,pending.id).info.profile_version,'Example-2');
  assert.throws(()=>ws.reviewContext(p,{task:'ds',version:b.id,knowledge:[]}),/资料类型/);
  assert.equal(ws.reviewContext(p,{task:'fmea',version:b.id,knowledge:[]}).sent,false);
  const backup=backups(store),snap=backup.create(),rest=path.join(tmp,'rest');backup.restore(snap.id,rest);
  const other=createStore(opts);other.select(rest,'open');assert(projectWorkspace(other).getVersion(p,v.id).bytes.equals(bytes));
  store.select(opts.defaultRoot,'open');fs.writeFileSync(path.join(dir,'answer.txt'),'tampered');assert.throws(()=>ws.getVersion(p,v.id),/指纹/);assert.throws(()=>backup.create(),/指纹/);
});
test('临时区只清理已终止宿主的标记目录；适配器只能读取已授权目录',async t=>{
  const {tmp,store}=setup(t),cache=path.join(tmp,'tasks'),isolation=jobIsolation(cache),a=isolation.make(randomUUID());
  const old=randomUUID(),stale=path.join(cache,old);fs.mkdirSync(stale);
  const dead=Number(spawnSync(process.execPath,['-e','console.log(process.pid)'],{encoding:'utf8'}).stdout.trim());
  fs.writeFileSync(path.join(stale,'owner.json'),JSON.stringify({id:old,format:'personal-dm-task/1',pid:dead}));fs.writeFileSync(path.join(stale,'scratch'),'SYNTHETIC');
  const unrelated=path.join(cache,'elsewhere');fs.mkdirSync(unrelated);
  assert.deepEqual(jobIsolation(cache).removed,[old]);assert(fs.existsSync(a.work));assert(fs.existsSync(unrelated));
  const folder=path.join(tmp,'bundle');fs.mkdirSync(folder);const adapter=path.join(folder,'run.mjs');
  fs.writeFileSync(adapter,"import fs from 'node:fs';export async function run({form}){try{fs.readFileSync(form.get('probe'));return {read:true}}catch(e){return {read:false,code:e.code,secretEnv:!!process.env.DM_TEST_SECRET}}}");
  const form=new FormData();form.set('probe',path.join(store.activeRoot(),'workbench.json'));
  const oldEnv=process.env.DM_TEST_SECRET;process.env.DM_TEST_SECRET='synthetic-only';t.after(()=>{if(oldEnv===undefined)delete process.env.DM_TEST_SECRET;else process.env.DM_TEST_SECRET=oldEnv;});
  const log=runRegistry(store),entry=log.begin({project:'',capability:'test.isolation'});
  const result=await runIsolated({lease:{tool:{id:'test'},adapter,folder},form,stage:a,signal:entry.signal,execute:()=>{}});
  assert.equal(result.read,false);assert.equal(result.code,'ERR_ACCESS_DENIED');assert.equal(result.secretEnv,false);
  entry.finish('passed');a.close();assert(!fs.existsSync(a.work));
  store.updateRecord('run.summary.'+old,()=>({id:old,status:'running',owner_pid:dead,project:'',started:new Date().toISOString()}));assert.equal(log.list(null).find(r=>r.id===old).status,'interrupted');
});
test('异常和取消均结束隔离进程并可释放其临时输入',async t=>{
  const {tmp}=setup(t),root=path.join(tmp,'tmp'),isolation=jobIsolation(root),folder=path.join(tmp,'bundle');fs.mkdirSync(folder);
  const adapter=path.join(folder,'run.mjs'),lease={tool:{id:'example'},folder,adapter};
  fs.writeFileSync(adapter,"export async function run({form}){if(form.get('mode')==='fail')throw Error('synthetic failure');await new Promise(r=>setTimeout(r,10000));return {files:[]};}");
  for(const mode of ['fail','cancel']){
    const stage=isolation.make(randomUUID()),ctl=new AbortController(),form=new FormData();form.set('mode',mode);form.set('source',new Blob(['private-marker']),'in.txt');
    const p=runIsolated({lease,form,stage,signal:ctl.signal,execute:()=>{throw Error('unexpected');}});
    const timer=mode==='cancel'&&setTimeout(()=>ctl.abort(),200);
    try{await assert.rejects(p,mode==='cancel'?/取消/:/synthetic failure/);}
    finally{if(timer)clearTimeout(timer);stage.close();}
    assert.deepEqual(fs.readdirSync(root),[]);
  }
});

test('项目 CRF 解析把字典和运行记录一起登记，重跑沿用文件版本链',async t=>{
  const {store,project,ws,upload}=setup(t),source=await upload('DEMO.docx','synthetic input'),name='dictionary-draft.xlsx';
  function makeJob(value){
    const id=randomUUID(),bytes=Buffer.concat([Buffer.from([80,75,3,4]),Buffer.from(value)]),dir=path.join(store.activeRoot(),'projects',project,'tool-runs',id);
    fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(dir,name),bytes);
    return {id,project,tool:'crf-parse',plugin_id:'dm-crf',status:'draft',files:['precheck.json',name],artifacts:[{}, {sha:sha(bytes),size:bytes.length}],inputs:[{role:'source',id:source.id}],at:new Date().toISOString()};
  }
  const first=makeJob('first'),one=ws.storeParsedRun(first),retry=makeJob('second'),two=ws.storeParsedRun(retry);
  assert.equal(one.fileId,two.fileId);assert.equal(two.version,2);assert.equal(ws.list(project).files.length,2);
  const info=ws.getVersion(project,one.id).info;assert.equal(info.state,'draft');assert.equal(info.run_asset.id,first.id);
  const broken=makeJob('broken');broken.artifacts[1].sha='wrong';assert.throws(()=>ws.storeParsedRun(broken),/指纹/);
  assert.equal(store.records('tool-run.').length,2);assert.equal(ws.list(project).files.find(f=>f.id===one.fileId).versions.length,2);
});
