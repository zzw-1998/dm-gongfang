import {randomUUID} from 'node:crypto';

export function runRegistry(store){
  const active=new Map();
  function begin({project='',plugin_id,plugin_version,capability,package_sha256,inputs=[]}){
    const root=store.activeRoot(),id=randomUUID(),controller=new AbortController();
    const record={id,project,plugin_id,plugin_version,capability,package_sha256,started:new Date().toISOString(),status:'running',
      inputs:inputs.map(({role,id,version,sha})=>({role,id,version,sha})),owner_pid:process.pid};
    store.updateRecord('run.summary.'+id,()=>record,root);active.set(id,{root,controller});
    function finish(status,error_class=null,outputs=[]){
      const at=new Date(),safeOutputs=outputs.map(({id,sha,size})=>({id,sha,size}));
      try{
        store.updateRecord('run.summary.'+id,old=>({...old,status,error_class,finished:at.toISOString(),
          duration_ms:Math.max(0,at-Date.parse(record.started)),outputs:safeOutputs}),root);
      }finally{active.delete(id);}
    }
    return {id,signal:controller.signal,finish};
  }
  function cancel(id){
    const job=active.get(id);
    if(!job||job.root!==store.activeRoot())throw Error('此运行已经结束或不属于当前数据根。');
    job.controller.abort();return {id,status:'cancelling'};
  }
  function list(project){
    return store.records('run.summary.').filter(r=>project===null||r.project===project).map(r=>{
      if(r.status==='running'&&Number.isSafeInteger(r.owner_pid)&&r.owner_pid>0){
        try{process.kill(r.owner_pid,0);}catch(e){
          if(e.code==='ESRCH'){
            const completed=store.records('tool-run.').find(job=>job.id===r.id);
            const updated={...r,status:completed?.status||'interrupted',error_class:completed?null:'HOST_EXIT',outputs:completed?.artifacts||[],finished:completed?.at||null};
            store.updateRecord('run.summary.'+r.id,old=>old?.status==='running'?updated:old);return updated;
          }
        }
      }
      return r;
    }).sort((a,b)=>b.started.localeCompare(a.started));
  }
  return {begin,cancel,list};
}
