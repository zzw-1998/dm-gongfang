import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn,spawnSync} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {createStore} from '../integration/data-root.js';

const software=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');

export function demoDate(offset=0){
  const day=new Date();
  day.setHours(12,0,0,0);
  day.setDate(day.getDate()+offset);
  return day.toLocaleDateString('sv-SE');
}
function canonical(dir){return fs.realpathSync.native(dir);}
export function assertDemoIsolated(root){
  const resolved=canonical(root),tmp=canonical(os.tmpdir()),sep=path.sep;
  if(resolved!==tmp&&!resolved.startsWith(tmp+sep))throw Error('演示目录必须位于系统临时目录内。');
  for(const dir of [path.join(os.homedir(),'DMWorkbench'),process.env.APPDATA&&path.join(process.env.APPDATA,'DMWorkbench'),process.env.LOCALAPPDATA&&path.join(process.env.LOCALAPPDATA,'DMWorkbench')].filter(Boolean)){
    if(!fs.existsSync(dir))continue;
    let real;try{real=canonical(dir);}catch{continue;}
    if(resolved===real||resolved.startsWith(real+sep)||real.startsWith(resolved+sep))throw Error('演示不能使用日常 DMWorkbench 数据目录。');
  }
}
export function createDemoLayout(){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'dm-gongfang-demo-'));
  const roaming=path.join(root,'roaming'),local=path.join(root,'local'),data=path.join(root,'data');
  fs.mkdirSync(roaming,{recursive:true});
  fs.mkdirSync(local,{recursive:true});
  assertDemoIsolated(root);
  return {root,roaming,local,data};
}
function addNote(store,projectId){
  const text='合成 SOP 摘录：质疑应在模拟环境中关闭。本文仅用于界面演示，不含真实研究数据。\n';
  const bytes=Buffer.from(text,'utf8'),sha=createHash('sha256').update(bytes).digest('hex');
  store.withDb(db=>{
    db.exec('CREATE TABLE IF NOT EXISTS library_files(id TEXT PRIMARY KEY,name TEXT,kind TEXT,version TEXT,project_id TEXT,size INTEGER,sha TEXT,created_at TEXT,bytes BLOB,UNIQUE(name,kind,version,project_id,sha))');
    db.prepare('INSERT INTO library_files VALUES(?,?,?,?,?,?,?,?,?)').run(randomUUID(),'合成-SOP-质疑处理.txt','SOP','V1',projectId,bytes.length,sha,new Date().toISOString(),bytes);
  },false);
}
function study(store,{name,code,short_name,enrolled,target,done,due}){
  const created=store.addProject({name,code,short_name,preset:'data-management',presetVersion:'1.0'});
  const id=created.createdProjectId;
  store.projectAction(id,'edit',{name,code,short_name,notes:'100% 合成演示项目，不含真实临床数据。'});
  if(done){
    const early=store.projectAction(id,'tasks').find(node=>node.title==='前期');
    if(!early)throw Error('演示流程缺少前期节点。');
    store.projectAction(id,'set-task',{taskId:early.id,done:true});
  }
  if(due){
    const mid=store.projectAction(id,'tasks').find(node=>node.title==='中期');
    const step=mid?.steps.find(item=>item.title==='复核采集数据与质疑');
    if(!step)throw Error('演示流程缺少中期任务。');
    store.projectAction(id,'save-step',{nodeId:mid.id,id:step.id,title:step.title,planned:due,actual:'',note:'',repeatable:true});
    store.projectAction(id,'save-child',{nodeId:mid.id,id:step.id,title:'复核未闭环手工质疑并更新核查追踪表',planned:due,actual:'',note:''});
  }
  store.projectAction(id,'save-center',{center:'模拟中心甲',target,screened:enrolled,enrolled,as_of:demoDate(0)});
  return id;
}
export function loadDemo(software,layout){
  const store=createStore({software,settingsFile:path.join(layout.roaming,'DMWorkbench','settings.json'),defaultRoot:layout.data,override:layout.data});
  if(store.state().status!=='ready')store.select(layout.data,'create');
  const state=seedDemo(store);
  if(canonical(state.root)!==canonical(layout.data))throw Error('演示写入了意外的数据目录。');
  return state;
}
export function seedDemo(store){
  const due=demoDate(7);
  study(store,{name:'合成心血管研究',code:'CARD-SIM-2026',short_name:'心内模拟队列',enrolled:42,target:80,done:false,due:''});
  const oncology=study(store,{name:'合成肿瘤研究',code:'ONC-SIM-2026',short_name:'肿瘤模拟项目',enrolled:96,target:120,done:true,due});
  store.projectAction(oncology,'save-contract',{name:'模拟主合同',amount:'1000.00',start:'2026-01-01',end:'2026-12-31'});
  addNote(store,oncology);
  return store.state();
}
function ensureBuild(){
  if(fs.existsSync(path.join(software,'dist','index.html')))return;
  const npm=process.platform==='win32'?'npm.cmd':'npm';
  const build=spawnSync(npm,['run','build'],{cwd:software,stdio:'inherit',shell:process.platform==='win32'});
  if(build.status!==0||!fs.existsSync(path.join(software,'dist','index.html')))process.exit(build.status||1);
}
function main(){
  ensureBuild();
  const layout=createDemoLayout();
  loadDemo(software,layout);
  const port=String(process.env.DM_GONGFANG_DEMO_PORT||process.env.DM_WORKBENCH_PORT||'3326');
  const env={...process.env,APPDATA:layout.roaming,LOCALAPPDATA:layout.local,DM_WORKBENCH_DATA:layout.data,DM_WORKBENCH_PORT:port};
  console.log('DM 工坊 demo — synthetic studies ONC-SIM-2026 and CARD-SIM-2026');
  console.log('Isolated data directory (not your DMWorkbench folder): '+layout.root);
  console.log('Open http://127.0.0.1:'+port+'  — Ctrl+C stops the server. Cloud AI stays off.');
  const child=spawn(process.execPath,['integration/server.js'],{cwd:software,env,stdio:'inherit'});
  const stop=()=>{if(child.exitCode===null&&!child.killed)child.kill('SIGTERM');};
  process.on('SIGINT',stop);process.on('SIGTERM',stop);
  child.on('exit',code=>process.exit(code??0));
}
if(process.argv[1]&&pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url)main();
