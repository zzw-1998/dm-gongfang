import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {setTimeout as pause} from 'node:timers/promises';

const ident=s=>typeof s==='string'&&/^[a-z][a-z0-9-]{0,63}$/.test(s);
const label=s=>typeof s==='string'&&s.trim().length>0&&s.length<=80;
const localFile=s=>typeof s==='string'&&path.isAbsolute(s)&&!s.startsWith('\\\\')&&!s.startsWith('//');
const localRoute=s=>typeof s==='string'&&/^\/(?!\/)/.test(s)&&!/[\\\s\x00-\x1f]/.test(s);
function siteAliasList(value){
  if(value===undefined)return [];
  if(!Array.isArray(value)||value.length>32)throw Error('地点别名无效。');
  const seen=new Set(),out=[];
  for(const item of value){
    if(typeof item!=='string')throw Error('地点别名无效。');
    const s=item.normalize('NFKC').trim();
    if(!s||s.length>18||/[\u0000-\u001f]/.test(s)||seen.has(s))throw Error('地点别名无效。');
    seen.add(s);out.push(s);
  }
  return out;
}
function readDesks(filename){
  if(!fs.existsSync(filename))return [];
  let data;
  try{if(fs.statSync(filename).size>128*1024)throw Error();data=JSON.parse(fs.readFileSync(filename,'utf8').replace(/^\uFEFF/,''));}
  catch{throw Error('本机扩展台配置无法读取，请核对配置文件。');}
  if(data.format!=='dm-local-desks-v1'||!Array.isArray(data.desks)||data.desks.length>32)throw Error('本机扩展台配置格式无效。');
  const groups=new Set(),ids=new Set();
  for(const g of data.desks){
    if(!g||!ident(g.id)||groups.has(g.id)||!label(g.name)||!Array.isArray(g.apps)||!g.apps.length||g.apps.length>32)throw Error('扩展台分组无效。');
    groups.add(g.id);
    for(const a of g.apps){
      if(!a||!ident(a.id)||ids.has(a.id)||!label(a.name)||!localFile(a.file)||!(/^[a-f0-9]{64}$/i.test(a.sha256)))throw Error('本机程序登记无效。');
      ids.add(a.id);
      a.siteAliases=siteAliasList(a.siteAliases);
      if(a.kind==='desktop'&&/\.exe$/i.test(a.file))continue;
      if(a.kind!=='service'||!/\.[mc]?js$/i.test(a.file)||!localFile(a.cwd)||!Number.isInteger(a.port)||a.port<1024||a.port>65535||
         !localRoute(a.route)||!localRoute(a.health?.path)||!label(a.health.key)||!label(a.health.value))throw Error('本机服务入口无效。');
    }
  }return data.desks;
}
async function verifyFile(app){
  if(!fs.statSync(app.file,{throwIfNoEntry:false})?.isFile())throw Error('程序文件找不到，请核对本机安装位置。');
  const digest=createHash('sha256');
  for await(const chunk of fs.createReadStream(app.file))digest.update(chunk);
  if(digest.digest('hex')!==app.sha256.toLowerCase())throw Error('程序已变更，请核对新版本后更新本机登记。');
}
async function probe(app){
  const url='http://127.0.0.1:'+app.port+app.health.path;
  let response;
  try{response=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(1200)});}
  catch(e){if(e.cause?.code==='ECONNREFUSED')return false;throw Error('本机服务未能响应身份检查，请核对端口。');}
  const body=response.ok?await response.json().catch(()=>null):null;
  if(body?.[app.health.key]!==app.health.value)throw Error('端口已被其他服务占用。');
  return true;
}
function isAvailable(file){try{return fs.statSync(file).isFile();}catch{return false;}}
function childEnv(){
  const names=['SystemRoot','WINDIR','ComSpec','PATH','PATHEXT','TEMP','TMP','USERPROFILE','USERNAME','USERDOMAIN','LOCALAPPDATA','APPDATA','HOMEDRIVE','HOMEPATH','ProgramData','ProgramFiles','ProgramFiles(x86)','CommonProgramFiles','CommonProgramFiles(x86)','SystemDrive','LANG','R_HOME','R_LIBS_USER'];
  return Object.fromEntries(names.filter(k=>process.env[k]).map(k=>[k,process.env[k]]));
}
export function localDesks(filename,{start=spawn}={}){
  const pending=new Map(),windows=new Map();
  function list(){return readDesks(filename).map(g=>({id:g.id,name:g.name,apps:g.apps.map(a=>({id:a.id,name:a.name,kind:a.kind,available:isAvailable(a.file),siteAliases:a.siteAliases}))}));}
  async function launch(app){
    await verifyFile(app);
    const service=app.kind==='service',url=service?'http://127.0.0.1:'+app.port+app.route:null;
    if(service&&await probe(app))return {state:'ready',url};
    if(!service&&windows.has(app.id))return {state:'running'};
    if(!service&&process.platform!=='win32')return {state:'unavailable',notice:'桌面程序只能在 Windows 上打开。请改用本机服务入口，或在 Windows 上使用已登记的程序。'};
    const env=childEnv();
    if(service){env.DM_EXTENSION_PORT=String(app.port);env.PREVIEW_PORT=String(app.port);}
    const child=start(service?process.execPath:app.file,service?[app.file]:[],{
      cwd:service?app.cwd:path.dirname(app.file),env,shell:false,detached:true,stdio:'ignore',windowsHide:service
    });
    await new Promise((resolve,reject)=>{child.once('spawn',resolve);child.once('error',()=>reject(Error('启动失败，请核对本机权限和程序依赖。')));});
    child.unref();
    if(!service){
      windows.set(app.id,child);child.once('exit',()=>{if(windows.get(app.id)===child)windows.delete(app.id);});
      return {state:'opened'};
    }
    try{
      for(let i=0;i<60;i++){
        if(await probe(app))return {state:'ready',url};
        if(child.exitCode!==null||child.signalCode)throw Error('扩展服务启动后退出，请检查其运行依赖。');
        await pause(200);
      }throw Error('等待扩展服务启动超时。');
    }catch(e){if(child.exitCode===null&&!child.signalCode)child.kill();throw e;}
  }
  function open(id){
    const app=readDesks(filename).flatMap(g=>g.apps).find(a=>a.id===id);
    if(!app)throw Error('找不到已登记的本机程序。');
    if(!pending.has(id))pending.set(id,launch(app).finally(()=>pending.delete(id)));
    return pending.get(id);
  }
  return {list,open};
}
