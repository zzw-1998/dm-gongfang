import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';

export const apiVersion=1;
export const coreVersion=JSON.parse(fs.readFileSync(new URL('../package.json',import.meta.url),'utf8')).version;
export const appId='dm-gongfang';
export const legacyAppId='personal-dm-workbench';
export const buildId='20261221.1';
const ident=/^[a-z][a-z0-9-]{0,62}$/;
const capability=/^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)+$/;
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const runtimePaths=name=>name==='adapter.mjs'||name==='bundle.json'||name==='engine';
const runtimeCache=new Map();
const envVars={python:'CRF_PYTHON',r:'CRF_RSCRIPT',ollama:'OLLAMA_BIN',core:'CDISC_CORE_BIN'};
let registeredR;
function windowsR(){
  if(process.platform!=='win32'||!process.env.SystemRoot)return [];
  if(registeredR)return registeredR;
  registeredR=[];
  for(const hive of ['HKCU','HKLM']){
    const r=spawnSync(path.join(process.env.SystemRoot,'System32','reg.exe'),['query',hive+'\\SOFTWARE\\R-core\\R','/v','InstallPath'],{encoding:'utf8',windowsHide:true,timeout:1500});
    const dir=r.stdout?.match(/InstallPath\s+REG_SZ\s+([^\r\n]+)/i)?.[1].trim();
    if(dir&&path.isAbsolute(dir))registeredR.push(path.join(dir,'bin','Rscript.exe'));
  }
  return registeredR;
}
function pythonInstallations(){
  if(process.platform!=='win32'||!process.env.LOCALAPPDATA)return [];
  const base=process.env.LOCALAPPDATA,found=[];
  for(const parent of [path.join(base,'Python'),path.join(base,'Programs','Python')]){
    try{for(const dir of fs.readdirSync(parent,{withFileTypes:true}))if(dir.isDirectory()&&/^(?:pythoncore-|Python)3[.\d-]/i.test(dir.name))found.push(path.join(parent,dir.name,'python.exe'));}catch{/* Optional per-user installations. */}
  }
  if(process.env.USERPROFILE)found.push(path.join(process.env.USERPROFILE,'.cache','codex-runtimes','codex-primary-runtime','dependencies','python','python.exe'));
  return found;
}
export function runtimePath(id,dependency){
  if(!Object.hasOwn(envVars,id))return '';
  const exe={python:'python',r:'Rscript',ollama:'ollama',core:'core'}[id]+(process.platform==='win32'?'.exe':'');
  const explicit=process.env[envVars[id]];
  const options=explicit?[explicit]:[...(id==='r'&&process.env.R_HOME?[path.join(process.env.R_HOME,'bin',exe)]:[]),...(process.env.PATH||'').split(path.delimiter).filter(Boolean).map(p=>path.join(p,exe))];
  if(!explicit&&id==='python')options.push(...pythonInstallations());
  if(!explicit&&id==='r')options.push(...windowsR());
  for(const p of options){
    try{if(path.isAbsolute(p)&&!/[\\/]WindowsApps[\\/]/i.test(p)&&fs.statSync(p).isFile()&&(!dependency||probeRuntime(dependency,p)))return fs.realpathSync.native(p);}catch{}
  }
  return '';
}
function probeRuntime(d,p){
  if(!p)return false;
  if(d.id==='core'&&d.pinned_files){
    for(const [name,expected] of Object.entries(d.pinned_files)){
      const file=name==='executable'?p:path.join(path.dirname(p),name);
      try{
        const stat=fs.statSync(file),key=[file,expected,stat.mtimeMs,stat.ctimeMs,stat.size].join('|');
        if(!runtimeCache.has(key)){if(sha(fs.readFileSync(file))!==expected)return false;runtimeCache.set(key,{ok:true});}
      }catch{return false;}
    }
  }
  if(!['python','r'].includes(d.id)||!d.modules?.length)return true;
  const stat=fs.statSync(p),key=[p,stat.mtimeMs,...d.modules].join('|'),cached=runtimeCache.get(key);
  if(cached&&Date.now()-cached.at<60000)return cached.ok;
  const code='import sys,importlib.util as u;sys.exit(0 if sys.version_info >= (3,12) and all(u.find_spec(n) is not None for n in sys.argv[1:]) else 1)';
  const args=d.id==='r'?['--vanilla','-e','quit(status=as.integer(!all(vapply(commandArgs(TRUE),requireNamespace,logical(1),quietly=TRUE))))',...d.modules]:['-I','-B','-c',code,...d.modules];
  const r=spawnSync(p,args,{timeout:5000,windowsHide:true,stdio:'ignore'});
  const ok=r.status===0;runtimeCache.set(key,{ok,at:Date.now()});return ok;
}
const object=x=>!!x&&typeof x==='object'&&!Array.isArray(x);
function requireValue(test,message){if(!test)throw Error(message);}
function stable(value){
  if(Array.isArray(value))return value.map(stable);
  if(object(value))return Object.fromEntries(Object.keys(value).sort().map(k=>[k,stable(value[k])]));
  return value;
}
export const manifestDigest=m=>sha(JSON.stringify(stable(m)));
function version(v){
  requireValue(typeof v==='string'&&/^(0|[1-9]\d{0,6})\.(0|[1-9]\d{0,6})\.(0|[1-9]\d{0,6})$/.test(v),'版本须为三个非负整数。');
  return v.split('.').map(Number);
}
export function compareVersions(a,b){
  const left=version(a),right=version(b);
  return left[0]-right[0]||left[1]-right[1]||left[2]-right[2];
}
export function safeRelative(name){
  return typeof name==='string'&&name.length<=240&&name.split('/').every(s=>s&&s!=='.'&&s!=='..'&&!/[<>:"\\|?*\x00-\x1f]/.test(s)&&!/[ .]$/.test(s)&&!/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(s));
}
export function payloadInventory(folder,{legacy=false}={}){
  requireValue(!fs.lstatSync(folder).isSymbolicLink(),'插件目录不能是外部链接。');
  const entries=[],names=new Set();
  function walk(dir,prefix){
    for(const item of fs.readdirSync(dir,{withFileTypes:true})){
      const name=prefix?prefix+'/'+item.name:item.name;
      if(!prefix&&(item.name==='plugin.json'||legacy&&!runtimePaths(item.name)))continue;
      requireValue(safeRelative(name)&&!names.has(name.toLowerCase())&&!item.isSymbolicLink(),'插件文件名、链接或大小写重复路径无效。');
      names.add(name.toLowerCase());
      const absolute=path.join(dir,item.name);
      if(item.isDirectory())walk(absolute,name);
      else{
        requireValue(item.isFile(),'插件只能包含普通文件。');
        entries.push({path:name,sha256:sha(fs.readFileSync(absolute))});
      }
    }
  }
  walk(folder,'');
  return entries.sort((a,b)=>a.path<b.path?-1:1);
}
export const payloadDigest=entries=>sha(JSON.stringify(entries));

export function validateManifest(m,qualification){
  requireValue(object(m)&&typeof m.plugin_id==='string'&&ident.test(m.plugin_id)&&typeof m.name==='string'&&m.name.trim()&&m.name.length<=100,'插件标识或名称无效。');
  version(m.version);
  requireValue(m.plugin_api_version===apiVersion,'插件 API 版本不兼容。');
  const requalified=m.category==='first_party'&&qualification?.sha256===manifestDigest(m)&&qualification.verifiedOn?.includes(coreVersion);
  requireValue(compareVersions(m.workbench_min_version,coreVersion)<=0&&(compareVersions(coreVersion,m.workbench_max_version)<=0||requalified),'DM 工坊版本不在插件支持范围。');
  requireValue(['first_party','extension'].includes(m.category),'未知的插件分类。');
  requireValue(object(m.entrypoints)&&Array.isArray(m.capabilities)&&m.capabilities.length>0,'缺少入口或能力。');
  for(const field of ['required_dependencies','optional_dependencies','permissions','migrations'])requireValue(Array.isArray(m[field]),'插件未声明 '+field);
  requireValue(m.migrations.length===0,'此版本宿主不执行插件自带数据库迁移。');
  requireValue(m.uninstall_policy==='retain-data'&&/^[0-9a-f]{64}$/.test(m.checksum)&&object(m.health_check),'卸载策略、摘要或健康检查无效。');
  for(const d of [...m.required_dependencies,...m.optional_dependencies]){
    requireValue(object(d)&&typeof d.id==='string'&&ident.test(d.id)&&['file','core-node','runtime'].includes(d.type),'依赖描述无效。');
    if(d.type==='file')requireValue(safeRelative(d.path),'依赖文件必须在包内。');
    if(d.type==='runtime')requireValue(['python','r','ollama','core'].includes(d.id),'未知的可选运行时。');
    if(d.pinned_files)requireValue(d.id==='core'&&object(d.pinned_files)&&d.pinned_files.executable&&Object.entries(d.pinned_files).every(([k,v])=>safeRelative(k)&&/^[0-9a-f]{64}$/.test(v)),'运行时固定文件声明无效。');
    if(d.modules)requireValue(['python','r'].includes(d.id)&&Array.isArray(d.modules)&&d.modules.length<=20&&d.modules.every(n=>typeof n==='string'&&/^[a-zA-Z][a-zA-Z0-9_.]*$/.test(n)),'依赖模块名无效。');
  }
  const hard=m.category==='first_party';
  if(hard)requireValue(m.entrypoints.kind==='adapter'&&safeRelative(m.entrypoints.module)&&m.entrypoints.module.endsWith('.mjs')&&m.data_root_scope==='project-run','第一方入口或数据范围不符。');
  else {
    let url;try{url=new URL(m.entrypoints.url);}catch{throw Error('外部扩展 URL 无效。');}
    requireValue(m.entrypoints.kind==='loopback'&&['http:','https:'].includes(url.protocol)&&['127.0.0.1','localhost','[::1]'].includes(url.hostname)&&!url.username&&!url.password&&!url.search&&!url.hash&&m.data_root_scope==='independent','外部扩展必须使用独立数据根和本机入口。');
  }
  requireValue(m.permissions.every(v=>(hard?['registered-input:read','run-output:write','knowledge:read']:['project-id:read']).includes(v)),'请求了未授权的权限。');
  for(const id of ['python','r'])if(m.entrypoints[id])requireValue(hard&&safeRelative(m.entrypoints[id])&&m.required_dependencies.some(d=>d.id===id&&d.type==='runtime'),'脚本运行时未声明。');
  requireValue(m.health_check.type==='dependencies','不支持执行自定义健康脚本。');
  const core=m.entrypoints.core;
  if(core){
    const pins=m.required_dependencies.find(d=>d.type==='runtime'&&d.id==='core')?.pinned_files;
    requireValue(hard&&pins&&Array.isArray(core.rules)&&core.rules.length>0&&core.rules.every(r=>/^CORE-\d{6}$/.test(r))&&Array.isArray(core.versions)&&core.versions.every(v=>/^3-[234]$/.test(v))&&Array.isArray(core.resources)&&core.resources.every(r=>r.startsWith('resources/')&&Object.hasOwn(pins,r)),'CORE 离线验证入口无效。');
  }
  const ids=new Set(),tools=new Set();
  for(const c of m.capabilities){
    requireValue(object(c)&&capability.test(c.id)&&!ids.has(c.id)&&object(c.input_schema)&&c.input_schema.type==='object'&&object(c.output_schema)&&c.output_schema.type==='object','能力标识或输入输出 schema 无效。');
    ids.add(c.id);
    if(c.tool){
      requireValue(typeof c.tool.id==='string'&&ident.test(c.tool.id)&&!tools.has(c.tool.id)&&typeof c.tool.name==='string'&&['.xlsx','.json','.docx','.pdf','.csv'].includes(c.tool.source),'工具入口无效。');
      if(c.tool.accept)requireValue(Array.isArray(c.tool.accept)&&c.tool.accept.includes(c.tool.source)&&c.tool.accept.every(ext=>['.xlsx','.json','.docx','.pdf','.csv'].includes(ext)),'输入文件类型无效。');
      if(c.tool.parameters){
        const fields=c.tool.parameters,seen=new Set();
        requireValue(Array.isArray(fields)&&fields.length<=20,'参数字段过多。');
        for(const f of fields){
          requireValue(object(f)&&/^[a-z][A-Za-z0-9]{1,39}$/.test(f.name)&&!['source','mapping','action','binding','confirmations','template','companion','qc','intakeApproved'].includes(f.name)&&!f.name.endsWith('Version')&&!seen.has(f.name)&&typeof f.label==='string'&&f.label.length<=60,'参数字段无效。');
          if(f.when)requireValue(seen.has(f.when.field)&&Array.isArray(f.when.values),'参数条件无效。');
          if(f.options)requireValue(Array.isArray(f.options)&&f.options.length&&f.options.every(o=>typeof o.value==='string'&&typeof o.label==='string'),'参数选项无效。');
          seen.add(f.name);
        }
      }
      requireValue(m.permissions.includes('registered-input:read')&&m.permissions.includes('run-output:write'),'工具缺少运行权限。');
      tools.add(c.tool.id);
    }
    if(c.dispatch)requireValue(object(c.dispatch)&&typeof c.dispatch.tool==='string'&&ident.test(c.dispatch.tool)&&['preview','convert','validate'].includes(c.dispatch.action),'能力派发声明无效。');
  }
  for(const c of m.capabilities)if(c.dispatch)requireValue(tools.has(c.dispatch.tool),'能力没有对应的工具入口。');
  return m;
}

const legacyIds={'ds-to-import':'ds.convert','ecs-to-import':'ecs.convert','ds-to-ecs':'ecs.draft_generate','dataset-json':'cdisc.dataset_json_validate'};
const inspectIds={'ds-to-import':'ds.inspect','ecs-to-import':'ecs.validate','ds-to-ecs':'ecs.draft_inspect'};
export function conversionManifest(bundle,checksum){
  requireValue(bundle.format==='dm-local-tools-v1'&&bundle.id==='dm-conversion'&&Array.isArray(bundle.tools),'旧工具包清单不匹配。');
  return {plugin_id:bundle.id,name:bundle.name,version:bundle.version,plugin_api_version:1,category:'first_party',
    workbench_min_version:'0.0.1',workbench_max_version:bundle.version==='0.1.1'?'0.1.1':bundle.version==='0.0.1'?'0.0.1':'0.0.2',entrypoints:{kind:'adapter',module:'adapter.mjs'},
    capabilities:bundle.tools.flatMap(tool=>{
      const schemas={input_schema:{type:'object',required:['source']},output_schema:{type:'object',required:['status','files']}};
      const main={id:legacyIds[tool.id],tool,dispatch:{tool:tool.id,action:tool.id==='dataset-json'?'validate':'convert'},...schemas};
      return inspectIds[tool.id]?[main,{id:inspectIds[tool.id],dispatch:{tool:tool.id,action:'preview'},...schemas}]:[main];
    }),
    required_dependencies:[{id:'node',type:'core-node'},{id:'worker',type:'file',path:'engine/DMToolsWorkerV03.exe'}],optional_dependencies:[],
    data_root_scope:'project-run',permissions:['registered-input:read','run-output:write'],migrations:[],health_check:{type:'dependencies'},uninstall_policy:'retain-data',checksum};
}
export function verifyFolder(folder,pins){
  const mf=path.join(folder,'plugin.json'),legacy=!fs.existsSync(mf);
  if(!legacy)requireValue(!fs.lstatSync(mf).isSymbolicLink(),'插件清单不能是外部链接。');
  const inventory=payloadInventory(folder,{legacy}),checksum=payloadDigest(inventory);
  const parsed=legacy?conversionManifest(JSON.parse(fs.readFileSync(path.join(folder,'bundle.json'),'utf8')),checksum):JSON.parse(fs.readFileSync(mf,'utf8'));
  const pin=pins[parsed?.plugin_id]?.[parsed?.version];
  const m=validateManifest(parsed,pin);
  const fingerprint=manifestDigest(m);
  requireValue((typeof pin==='string'?pin:pin?.sha256)===fingerprint,'插件发行指纹尚未核准或内容已变化。');
  requireValue(m.checksum===checksum,'插件载荷校验不一致。');
  if(m.entrypoints.kind==='adapter')requireValue(inventory.some(f=>f.path===m.entrypoints.module),'缺少插件适配器。');
  for(const id of ['python','r'])if(m.entrypoints[id])requireValue(inventory.some(f=>f.path===m.entrypoints[id]),'缺少声明的运行脚本。');
  function dependency(d){
    if(d.type==='core-node')return !!process.versions.node;
    if(d.type==='file')return inventory.some(f=>f.path===d.path);
    return !!runtimePath(d.id,d);
  }
  const dependencies=[...m.required_dependencies,...m.optional_dependencies].map(d=>({id:d.id,required:m.required_dependencies.includes(d),present:dependency(d)}));
  const missing=dependencies.filter(d=>d.required&&!d.present&&m.required_dependencies.find(x=>x.id===d.id)?.type!=='runtime');
  requireValue(!missing.length,'插件缺少必需依赖：'+missing.map(d=>d.id).join('、'));
  const runtimes=Object.fromEntries([...m.required_dependencies,...m.optional_dependencies].filter(d=>d.type==='runtime'&&dependency(d)).map(d=>[d.id,runtimePath(d.id,d)]));
  return {manifest:m,inventory,fingerprint,folder,legacy,dependencies,runtimes};
}
