import fs from 'node:fs';
import {pathToFileURL} from 'node:url';
import {randomUUID} from 'node:crypto';
const pending=new Map();
process.on('disconnect',()=>process.exit(0));
function exec(program,args,options={}){
  return new Promise((resolve,reject)=>{
    const id=randomUUID();pending.set(id,{resolve,reject});
    process.send({event:'exec',id,program,args,cwd:options.cwd});
  });
}
process.on('message',async message=>{
  if(message.event==='exec-result'){
    const p=pending.get(message.id);if(!p)return;
    pending.delete(message.id);
    if(message.ok)p.resolve({stdout:'',stderr:''});else p.reject(Error('插件子进程执行失败。'));
    return;
  }
  if(message.event!=='start')return;
  try{
    const form=new FormData();
    for(const item of message.fields){
      if(item.file)form.set(item.key,new Blob([fs.readFileSync(item.file)]),item.name);
      else form.set(item.key,item.value);
    }
    const adapter=await import(pathToFileURL(message.adapter).href);
    const result=await adapter.run({id:message.tool,form,output:message.output,folder:message.folder,exec,runtimes:message.runtimes});
    process.send({event:'result',result});
  }catch(error){process.send({event:'error',message:error.code?'插件无法访问所需的运行资源。':String(error.message).slice(0,500)});}
});
