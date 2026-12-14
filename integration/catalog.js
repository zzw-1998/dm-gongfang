import fs from 'node:fs';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createHash,randomUUID} from 'node:crypto';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {multipart,attachment} from './files.js';
import {pluginHost} from './plugin-host.js';
import {maxArchiveBytes} from './plugin-archive.js';
import {runRegistry} from './runs.js';
import {jobIsolation,runIsolated} from './job-isolation.js';

const repo='https://api.github.com/repos/'+(process.env.DM_COMPONENT_REPO||'zzw-1998/dm-gongfang');
const exec=promisify(execFile);
async function githubKey(){
  if(process.env.DM_COMPONENT_GITHUB_TOKEN)return process.env.DM_COMPONENT_GITHUB_TOKEN;
  // GCM reads the fixed GitHub credential from stdin without opening sign-in windows.
  const {spawn}=await import('node:child_process');
  return new Promise(resolve=>{
    const child=spawn('git',['-c','credential.interactive=never','credential','fill'],{windowsHide:true,timeout:6000,env:{...process.env,GCM_INTERACTIVE:'never',GIT_TERMINAL_PROMPT:'0'},stdio:['pipe','pipe','ignore']});
    let reply='';child.stdout.on('data',b=>reply+=b);child.stdin.on('error',()=>{});
    child.on('error',()=>resolve(''));child.on('close',()=>resolve(/^password=(.+)$/m.exec(reply)?.[1].trim()||''));
    child.stdin.end('protocol=https\nhost=github.com\n\n');
  });
}
export function componentCatalog(store,software,{fetcher=fetch,getKey=githubKey,workspace,plugins,tempRoot}={}){
  const host=pluginHost(store,software,plugins);
  const runs=runRegistry(store);
  const isolation=jobIsolation(tempRoot);
  let remote=[],lastChecked='',running=0;
  const listing=()=>{
    const snap=host.snapshot(),extensions=snap.active.filter(p=>p.manifest.category==='extension').map(({manifest:m})=>({id:m.plugin_id,name:m.name,version:m.version,entry:m.entrypoints.url,managed:true}));
    return {local:host.tools(snap),extensions,packages:snap.packages,faults:snap.faults,remote,lastChecked};
  };
  async function gh(url,accept='application/vnd.github+json'){
    const headers={Accept:accept,'User-Agent':'DM-Gongfang'};
    const request=()=>fetcher(url,{headers,signal:AbortSignal.timeout(30000)});
    let response=await request();
    if([401,403,404].includes(response.status)){
      const key=await getKey();if(key){headers.Authorization='Bearer '+key;response=await request();}
    }
    if(!response.ok)throw Error('无法读取组件发布目录（HTTP '+response.status+'），请核对网络及仓库访问权限。');
    return response;
  }
  async function refresh(){
    const found=new Map();
    for(let page=1;;page++){
      const response=await gh(repo+'/releases?per_page=100&page='+page),releases=await response.json();
      if(!Array.isArray(releases))throw Error('发布目录格式无效。');
      for(const release of releases.filter(r=>!r.draft)){
        for(const asset of release.assets.filter(a=>/(^addon|\.addon)\.json$/i.test(a.name)&&a.size<=8192)){
          const m=await (await gh(repo+'/releases/assets/'+asset.id,'application/octet-stream')).json();
          const native=m.format==='dm-local-tools-v1'&&m.id==='dm-conversion'||m.plugin_api_version===1&&['first_party','extension'].includes(m.category);
          const packageId=m.plugin_id||m.id;
          if((!native&&m.format!=='dm-addon-v1')||typeof packageId!=='string'||!/^[\w-]{1,64}$/.test(packageId)||typeof m.name!=='string'||typeof m.version!=='string'||found.has(packageId))continue;
          const pkg=release.assets.find(a=>a.name===packageId+'-'+m.version+'.zip'||a.name===packageId+'.zip');
          if(pkg&&(native||typeof m.entry==='string'))found.set(packageId,{id:packageId,name:m.name,version:m.version,native,entry:native?null:m.entry,tag:release.tag_name,assetId:pkg.id,filename:pkg.name});
        }
      }
      if(releases.length<100)break;
    }
    remote=[...found.values()];lastChecked=new Date().toISOString();return listing();
  }
  async function downloadPackage(id,res){
    const p=remote.find(t=>String(t.assetId)===id);if(!p)throw Error('请先刷新组件目录。');
    const response=await gh(repo+'/releases/assets/'+p.assetId,'application/octet-stream');
    res.writeHead(200,{'Content-Type':'application/zip','Content-Disposition':"attachment; filename*=UTF-8''"+encodeURIComponent(p.filename),'Cache-Control':'no-store'});
    await pipeline(Readable.fromWeb(response.body),res);
  }
  function toggle(id,enabled){
    if(!host.tools().some(t=>t.id===id)||typeof enabled!=='boolean')throw Error('无效组件。');
    store.updateRecord('disabled-tool.'+id,()=>enabled?null:id);return listing();
  }
  async function run(req,id,{ephemeral=false}={}){
    if(running>=2)throw Error('已有两个任务正在运行，请稍后重试。');
    const lease=host.acquire(id),{tool}=lease;
    running++;
    try{
      const form=await multipart(req,48*1024*1024),project=String(form.get('project_id')||''),root=store.activeRoot();
      if(project&&!store.state().projects.some(p=>p.id===project&&p.status==='active'))throw Error('请选用进行中的项目。');
      const roles=['source','companion','template','mapping'];
      const keys=new Set([...roles,...roles.map(k=>k+'Version'),'action','qc','project_id','confirmations','binding','intakeApproved']);
      for(const p of tool.parameters||[]){
        keys.add(p.name);const value=form.get(p.name);
        if(value!==null&&(typeof value!=='string'||value.length>500||p.options&&!p.options.some(o=>o.value===value)))throw Error('工具参数与组件声明不符。');
      }
      for(const [k,v] of form)if(!keys.has(k)||form.getAll(k).length!==1||typeof v!=='string'&&!roles.includes(k))throw Error('输入字段不在工具允许范围内。');
      const inputs=[];
      for(const role of roles){
        const ref=form.get(role+'Version');
        if(!ref){
          const upload=form.get(role);if(!upload?.size)continue;
          if(project)throw Error('项目工具只能读取已登记版本，请先在当前项目文件树导入。');
          if(form.get('intakeApproved')!=='yes'||upload.size>12*1024*1024)throw Error('请先确认可临时登记的独立运行输入。');
          inputs.push({role,id:randomUUID(),version:1,sha:createHash('sha256').update(Buffer.from(await upload.arrayBuffer())).digest('hex'),retention:'temporary'});
          continue;
        }
        if(!workspace||!project||typeof ref!=='string'||form.get(role)?.size)throw Error('请为当前项目选择唯一的输入版本。');
        const v=workspace.getVersion(project,ref);
        if(['invalid','archived'].includes(v.info.state))throw Error('已失效或归档的版本不能作为新任务输入。');
        if(v.bytes.length>12*1024*1024)throw Error('转换输入超过 12 MB。');
        form.set(role,new Blob([v.bytes]),v.name);inputs.push({role,id:v.id,name:v.name,version:v.version,sha:v.sha,state:v.info.state,kind:v.kind,profile_version:v.info.profile_version||'',standard_version:v.info.standard_version||''});
      }
      const action=tool.source==='.json'&&lease.operations.some(c=>c.dispatch.action==='validate')?'validate':String(form.get('action')||'convert');
      const declared=lease.operations.find(c=>c.dispatch.action===action);
      if(lease.operations.length&&!declared)throw Error('该动作未在插件契约中声明。');
      for(const key of declared?.input_schema.required||[])if(!form.get(key))throw Error('缺少能力声明的输入：'+key);
      lease.verify();
      const capability=declared?.id||tool.capability;
      const task=ephemeral?{id:randomUUID(),signal:AbortSignal.timeout(140000),finish(){}}:runs.begin({project,plugin_id:tool.plugin_id,plugin_version:tool.plugin_version,capability,package_sha256:lease.fingerprint,inputs});
      const runId=task.id,parts=project?['projects',project,'tool-runs',runId]:['tool-runs',runId];
      const output=path.join(root,...parts);
      let stage,registered=false;
      try{
        stage=isolation.make(runId);
        const execute=(program,args,options)=>{
          if(!lease.executables.includes(path.resolve(program)))throw Error('插件未声明此执行文件。');
          for(const [id,resolved] of Object.entries(lease.runtimes))if(program===resolved){
            const entry=lease.entrypoints[id];
            if(id==='core'&&entry){
              const cwd=options.cwd,version=args[4];
              const expected=['validate','-s','sdtmig','-v',version,'-dp',path.join(cwd,'dm.json'),...entry.rules.flatMap(r=>['-r',r]),'-o',path.join(cwd,'result'),'-of','json','-ps','1','-p','disabled'];
              if(!entry.versions.includes(version)||JSON.stringify(args)!==JSON.stringify(expected))throw Error('CORE 参数不在已核准的离线规则范围内。');
              for(const name of entry.resources){
                const dest=path.join(cwd,name);fs.mkdirSync(path.dirname(dest),{recursive:true});
                fs.copyFileSync(path.join(path.dirname(program),name),dest,fs.constants.COPYFILE_EXCL);
              }
              continue;
            }
            const flags=id==='python'?['-I','-B']:id==='r'?['--vanilla']:[];
            if(!entry||!['python','r'].includes(id)||args.length!==flags.length+2||flags.some((f,i)=>args[i]!==f)||args[flags.length]!==path.join(lease.folder,entry)||!path.isAbsolute(args.at(-1))||path.relative(stage.work,args.at(-1)).startsWith('..'))throw Error('运行时入口或请求不符合核准的插件约定。');
          }
          const env={...options.env,PYTHONIOENCODING:'utf-8',PYTHONDONTWRITEBYTECODE:'1'};
          return exec(program,args,{cwd:options.cwd,timeout:Math.min(options.timeout||120000,120000),maxBuffer:1024*1024,windowsHide:true,env,signal:AbortSignal.any([task.signal,options.signal])});
        };
        const {review,...result}=await runIsolated({lease,form,stage,signal:task.signal,execute});
        if(task.signal.aborted)throw Error('运行已取消。');
        if(store.activeRoot()!==root)throw Error('数据根已更换，请回到原位置后重试。');
        if(ephemeral)return {capability,plugin_version:tool.plugin_version,status:result.status,statistics:result.statistics||{},issues:(result.issues||[]).slice(0,50)};
        if(!Array.isArray(result.files)||result.files.some(n=>typeof n!=='string'||!n||n!==path.basename(n)||n==='.'||n==='..'))throw Error('插件返回的产物名称无效。');
        fs.mkdirSync(output,{recursive:true});
        const artifacts=result.files.map((n,i)=>{const p=path.join(stage.output,n);if(!fs.lstatSync(p).isFile()||fs.lstatSync(p).isSymbolicLink())throw Error('产物须为普通文件。');const b=fs.readFileSync(p);fs.writeFileSync(path.join(output,n),b,{flag:'wx'});return {id:runId+'/'+i,sha:createHash('sha256').update(b).digest('hex'),size:b.length};});
        const statistics=Object.fromEntries(Object.entries(result.statistics||{}).filter(([,v])=>typeof v==='number'&&Number.isFinite(v)));
        const template=inputs.find(v=>v.role==='template');
        const profilePending=!!tool.template&&(!template?.profile_version||template.kind!=='目标模板'||template.state!=='confirmed');
        const job={status:result.status,statistics,issues:[],files:result.files,artifacts,id:runId,project,tool:id,at:new Date().toISOString(),inputs,plugin_id:tool.plugin_id,plugin_version:tool.plugin_version,capability,package_sha256:lease.fingerprint,
          engine_version:tool.engineVersion||tool.plugin_version,profile_pending:profilePending};
        let saved=null;
        if(project&&id==='crf-parse'&&tool.plugin_id==='dm-crf'&&action==='convert'&&result.status==='draft'){
          saved=workspace.storeParsedRun(job);
        }else store.updateRecord('tool-run.'+runId,()=>job);
        registered=true;
        task.finish(result.status,null,artifacts);return {...job,saved,message:result.message||'',issues:result.issues||[],review};
      }catch(e){
        if(ephemeral||registered)throw e;
        fs.rmSync(output,{recursive:true,force:true});
        store.updateRecord('tool-run.'+runId,()=>null,root);
        task.finish(task.signal.aborted?'cancelled':'failed',task.signal.aborted?'CANCELLED':'TOOL_FAILED');throw e;
      }finally{stage?.close();}
    }finally{running--;lease.release();}
  }
  function file(id,index,res){
    const job=store.records('tool-run.').find(r=>r.id===id),name=job?.files[index];
    if(!name||path.basename(name)!==name)throw Error('产物不存在。');
    const dir=job.project?path.join(store.activeRoot(),'projects',job.project):store.activeRoot();
    const bytes=fs.readFileSync(path.join(dir,'tool-runs',id,name));
    const fp=job.artifacts?.[index];if(fp&&(bytes.length!==fp.size||createHash('sha256').update(bytes).digest('hex')!==fp.sha))throw Error('产物指纹与登记不符。');
    attachment(res,name,bytes);
  }
  function manifest(id){
    const m=remote.find(t=>t.id===id&&!t.native);if(!m)throw Error('请先刷新目录并选择可登记入口的组件。');
    return {format:'dm-addon-v1',id:m.id,name:m.name,version:m.version,entry:m.entry};
  }
  function lifecycle({id,action,version}){host.change(id,action,version);return listing();}
  async function installLocal(req){
    const root=store.activeRoot(),form=await multipart(req,maxArchiveBytes),file=form.get('package');
    if(!file||typeof file==='string'||!file.size||file.size>maxArchiveBytes)throw Error('请选择组件 ZIP。');
    const bytes=Buffer.from(await file.arrayBuffer());if(store.activeRoot()!==root)throw Error('数据根已变更。');
    host.installArchive(bytes,null,String(form.get('extensionSha')||'').trim().toLowerCase());return listing();
  }
  async function installRemote(id){
    const pkg=remote.find(p=>p.id===id&&p.native);if(!pkg)throw Error('请刷新目录并选择第一方包。');
    const response=await gh(repo+'/releases/assets/'+pkg.assetId,'application/octet-stream'),chunks=[];let size=0;
    for await(const chunk of response.body){size+=chunk.length;if(size>maxArchiveBytes)throw Error('组件包超过上限。');chunks.push(chunk);}
    host.installArchive(Buffer.concat(chunks),pkg);return listing();
  }
  async function withCrf(fn){
    const lease=host.acquire('crf-precheck');let stage;
    try{if(lease.tool.plugin_id!=='dm-crf')throw Error('需要第一方 CRF 组件。');lease.verify();stage=isolation.make(randomUUID());return await fn(lease,stage);}finally{try{stage?.close();}finally{lease.release();}}
  }
  return {withCrf,listing,refresh,toggle,run,file,downloadPackage,manifest,lifecycle,installLocal,installRemote,runs};
}
