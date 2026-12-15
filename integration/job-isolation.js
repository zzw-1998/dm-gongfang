import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fork} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const runner=fileURLToPath(new URL('./plugin-runner.mjs',import.meta.url));
const pattern=/^[a-f0-9-]{36}$/i;
const inside=(root,p)=>{const rel=path.relative(root,p);return rel===''||!path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+path.sep);};
function alive(pid){try{process.kill(pid,0);return true;}catch(e){return e.code!=='ESRCH';}}
// Temp lock directory and owner format stay as-is so in-flight jobs from older builds can still be reaped. Not a public name.
export function jobIsolation(parent=path.join(os.tmpdir(),'personal-dm-runs-v1')){
  fs.mkdirSync(parent,{recursive:true});
  if(fs.lstatSync(parent).isSymbolicLink())throw Error('临时任务根不可为链接。');
  const cache=fs.realpathSync.native(parent),removed=[];
  for(const item of fs.readdirSync(cache,{withFileTypes:true})){
    if(!pattern.test(item.name)||!item.isDirectory()||item.isSymbolicLink())continue;
    const dir=path.join(cache,item.name),marker=path.join(dir,'owner.json');
    try{
      if(fs.lstatSync(marker).isSymbolicLink())continue;
      const v=JSON.parse(fs.readFileSync(marker,'utf8'));
      if(v.format==='personal-dm-task/1'&&v.id===item.name&&Number.isSafeInteger(v.pid)&&v.pid>0&&!alive(v.pid)){
        fs.rmSync(dir,{recursive:true,force:true});removed.push(item.name);
      }
    }catch{/* Unrecognized or busy directories are left untouched. */}
  }
  function make(id){
    if(!pattern.test(id))throw Error('临时任务标识无效。');
    const dir=path.join(cache,id);fs.mkdirSync(dir);
    try{
      fs.writeFileSync(path.join(dir,'owner.json'),JSON.stringify({format:'personal-dm-task/1',id,pid:process.pid}),{flag:'wx'});
      const work=path.join(dir,'work'),output=path.join(work,'output');fs.mkdirSync(output,{recursive:true});
      return {work,output,close(){fs.rmSync(dir,{recursive:true,force:true,maxRetries:3,retryDelay:100});}};
    }catch(e){fs.rmSync(dir,{recursive:true,force:true});throw e;}
  }
  return {make,removed};
}
export async function runIsolated({lease,form,stage,signal,execute}){
  const fields=[];
  for(const [key,value] of form){
    if(typeof value==='string'){fields.push({key,value});continue;}
    if(!value.size)continue;
    const file=path.join(stage.work,'input-'+fields.length);fs.writeFileSync(file,Buffer.from(await value.arrayBuffer()),{flag:'wx'});
    fields.push({key,file,name:value.name});
  }
  if(signal.aborted)throw Error('运行已取消。');
  const env={...Object.fromEntries(['SystemRoot','WINDIR','LANG','NUMBER_OF_PROCESSORS','OS','PROCESSOR_ARCHITECTURE','PROCESSOR_IDENTIFIER','PROCESSOR_LEVEL','PROCESSOR_REVISION'].filter(k=>process.env[k]).map(k=>[k,process.env[k]])),TMP:stage.work,TEMP:stage.work,TMPDIR:stage.work};
  return new Promise((resolve,reject)=>{
    let settled=false,answer,error,ended=false;
    const broker=new AbortController(),inflight=new Set();
    const child=fork(runner,[],{execPath:process.execPath,execArgv:['--permission','--allow-fs-read='+runner,'--allow-fs-read='+lease.folder,'--allow-fs-read='+stage.work,'--allow-fs-write='+stage.work],
      env,cwd:stage.work,windowsHide:true,stdio:['ignore','ignore','ignore','ipc'],serialization:'advanced'});
    const stop=(e,result)=>{if(settled)return;settled=true;error=e;answer=result;if(child.connected)child.disconnect();child.kill();};
    const abort=()=>stop(Error('运行已取消。'));
    const timer=setTimeout(()=>stop(Error('插件运行超时。')),150000);
    signal.addEventListener('abort',abort,{once:true});
    async function done(){
      if(ended)return;ended=true;settled=true;broker.abort();
      clearTimeout(timer);signal.removeEventListener('abort',abort);
      await Promise.allSettled([...inflight]);
      if(error||!answer)reject(error||Error('插件子进程异常结束。'));else resolve(answer);
    }
    child.once('error',e=>{error=e;done();});child.once('exit',done);
    child.on('message',async m=>{
      if(settled)return;
      if(m?.event==='result'){stop(null,m.result);return;}
      if(m?.event==='error'){stop(Error(String(m.message).slice(0,500)));return;}
      if(m?.event!=='exec')return;
      try{
        if(!Array.isArray(m.args)||m.args.some(a=>typeof a!=='string'||a.includes('\0'))||!inside(stage.work,path.resolve(m.cwd||stage.work)))throw Error('无效运行参数。');
        for(const arg of m.args)if(path.isAbsolute(arg)&&!inside(stage.work,arg)&&!inside(lease.folder,arg))throw Error('运行参数超出任务目录。');
        const run=execute(m.program,m.args,{cwd:m.cwd||stage.work,env,timeout:120000,signal:broker.signal});
        inflight.add(run);try{await run;}finally{inflight.delete(run);}
        if(child.connected)child.send({event:'exec-result',id:m.id,ok:true},()=>{});
      }catch{if(child.connected)child.send({event:'exec-result',id:m.id,ok:false},()=>{});}
    });
    child.send({event:'start',fields,adapter:lease.adapter,folder:lease.folder,tool:lease.tool.id,output:stage.output,runtimes:lease.runtimes||{}});
  });
}
