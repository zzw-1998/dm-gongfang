import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {randomUUID,createHash} from 'node:crypto';
import {verifyFolder,compareVersions,manifestDigest} from './plugin-contract.js';
import {extractPlugin} from './plugin-archive.js';

const trust=JSON.parse(fs.readFileSync(new URL('./plugin-trust.json',import.meta.url),'utf8'));
const safeId=s=>typeof s==='string'&&/^[a-z][a-z0-9-]{0,62}$/.test(s);
function uniqueDirs(list){
  const out=[],seen=new Set();
  for(const item of list||[]){
    if(!item)continue;
    const resolved=path.resolve(item);
    const key=process.platform==='win32'?resolved.toLowerCase():resolved;
    if(seen.has(key))continue;
    seen.add(key);out.push(resolved);
  }
  return out;
}
const safeVersion=s=>typeof s==='string'&&/^\d{1,7}\.\d{1,7}\.\d{1,7}$/.test(s);
const children=folder=>fs.existsSync(folder)?fs.readdirSync(folder,{withFileTypes:true}):[];
function inside(parent,file){
  const rel=path.relative(parent,file);
  return rel===''||(!path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+path.sep));
}
function noLinks(location){
  let cur=path.parse(location).root;
  for(const p of location.slice(cur.length).split(path.sep).filter(Boolean)){
    cur=path.join(cur,p);
    if(fs.existsSync(cur)&&fs.lstatSync(cur).isSymbolicLink())throw Error('插件存储路径不能包含外部链接。');
  }
}
export function pluginHost(store,software,{pins=trust,installRoot,pluginsDir,bundledDirs}={}){
  const scanDirs=uniqueDirs(Array.isArray(bundledDirs)?bundledDirs:pluginsDir?[pluginsDir,path.join(software,'optional')]:[path.join(software,'plugins'),path.join(software,'optional')]);
  const busy=new Map();
  function verify(folder,approved){
    const file=path.join(folder,'plugin.json');
    if(!fs.existsSync(file))return verifyFolder(folder,pins);
    if(fs.lstatSync(file).isSymbolicLink()||fs.statSync(file).size>131072)throw Error('扩展清单无效。');
    const m=JSON.parse(fs.readFileSync(file,'utf8'));
    if(m.category!=='extension'||Object.hasOwn(pins,m.plugin_id))return verifyFolder(folder,pins);
    if(!safeId(m.plugin_id)||!safeVersion(m.version))throw Error('扩展标识无效。');
    const local=approved||store.records('plugin.state.').find(s=>s.id===m.plugin_id)?.extension_pins?.[m.version];
    if(!local)return verifyFolder(folder,pins);
    const src=verifyFolder(folder,{[m.plugin_id]:{[m.version]:local}});
    if(src.inventory.length)throw Error('本机扩展入口包只接受描述，扩展程序须独立安装。');return src;
  }
  function managed(){
    const data=store.activeRoot(),meta=JSON.parse(fs.readFileSync(path.join(data,'workbench.json'),'utf8'));
    if(!/^[a-f0-9-]{36}$/i.test(meta.id))throw Error('数据根标识无效。');
    const namespace=createHash('sha256').update(meta.id+'\0'+fs.realpathSync.native(data)).digest('hex');
    const root=path.resolve(installRoot,namespace);
    if(inside(data,root)||inside(root,data)||inside(software,root)||inside(root,software))throw Error('插件程序目录与软件或私人数据目录重叠。');
    noLinks(root);return root;
  }
  function scan(){
    const found=[],faults=[],seen=new Set();
    function inspect(folder,id,slot,origin){
      try{
        noLinks(folder);
        const entry=verify(folder),m=entry.manifest;
        if(m.plugin_id!==id||(slot&&m.version!==slot))throw Error('包内容与安装位置不匹配。');
        const key=m.plugin_id+'\0'+m.version+'\0'+origin;
        if(seen.has(key))return;
        seen.add(key);
        found.push({...entry,origin});
      }catch(error){faults.push({id,version:slot||'',origin,health:'fault',message:error.code?'插件文件无法读取。':error.message});}
    }
    for(const bundled of scanDirs){
      if(!fs.existsSync(bundled))continue;
      try{
        noLinks(bundled);
        for(const item of children(bundled)){
          if(!safeId(item.name))continue;
          const folder=path.join(bundled,item.name);
          if(item.isSymbolicLink()){faults.push({id:item.name,health:'fault',message:'插件目录不能为链接。'});continue;}
          if(!item.isDirectory())continue;
          if(fs.existsSync(path.join(folder,'plugin.json'))||fs.existsSync(path.join(folder,'bundle.json')))inspect(folder,item.name,null,'bundled');
          const versions=path.join(folder,'versions');
          noLinks(versions);
          for(const v of children(versions))if(safeVersion(v.name))inspect(path.join(versions,v.name),item.name,v.name,'available');
        }
      }catch{faults.push({id:'bundled',health:'fault',message:'随包目录无法读取。'});}
    }
    try{
      const root=managed();
      for(const id of children(root)){
        if(!safeId(id.name)||!id.isDirectory())continue;
        for(const v of children(path.join(root,id.name)))if(safeVersion(v.name))inspect(path.join(root,id.name,v.name),id.name,v.name,'installed');
      }
    }catch{faults.push({id:'installed',health:'fault',message:'已安装插件目录无法读取。'});}
    return {found,faults};
  }
  function snapshot(){
    const {found,faults}=scan(),states=new Map(store.records('plugin.state.').map(s=>[s.id,s]));
    const ids=new Set([...found.map(p=>p.manifest.plugin_id),...states.keys(),...faults.filter(f=>safeId(f.id)).map(f=>f.id)]);
    const packages=[],active=[];
    for(const id of ids){
      const all=found.filter(p=>p.manifest.plugin_id===id),state=states.get(id);
      const auto=all.find(p=>p.origin==='bundled'&&p.manifest.category==='first_party');
      const selected=state?state.selected:auto?.manifest.version;
      const installed=all.filter(p=>p.origin!=='available');
      const current=installed.find(p=>p.origin==='installed'&&p.manifest.version===selected)||installed.find(p=>p.manifest.version===selected);
      // A damaged managed copy must never silently fall back to another installation.
      const broken=faults.find(f=>f.id===id&&f.origin==='installed'&&f.version===selected);
      const missing=current?.dependencies.some(d=>d.required&&!d.present);
      const enabled=!!current&&!missing&&!broken&&!state?.removed&&(state?.enabled??true);
      const m=current?.manifest||all[0]?.manifest;
      packages.push({id,name:m?.name||id,category:m?.category||'unknown',version:selected||null,previous:state?.previous||null,
        dependencies:current?.dependencies||[],
        enabled,health:broken||(!m&&faults.some(f=>f.id===id))||selected&&!current?'fault':state?.removed?'uninstalled':missing?'missing':current?(current.dependencies.some(d=>!d.present)?'degraded':'ready'):'available',
        versions:[...new Set(all.map(p=>p.manifest.version))].sort((a,b)=>compareVersions(b,a)),
        capabilities:m?.capabilities.map(c=>c.id)||[],optional_dependencies:m?.optional_dependencies||[],permissions:m?.permissions||[]});
      if(enabled)active.push(current);
    }
    return {packages,active,faults};
  }
  function tools(snap=snapshot()){
    const disabled=new Set(store.records('disabled-tool.'));
    return snap.active.flatMap(p=>p.manifest.capabilities.filter(c=>c.tool).map(c=>({...c.tool,plugin_id:p.manifest.plugin_id,
      plugin_version:p.manifest.version,capability:c.id,actions:p.manifest.capabilities.filter(x=>x.dispatch?.tool===c.tool.id).map(x=>x.dispatch.action),
      local:true,enabled:!disabled.has(c.tool.id)})));
  }
  function acquire(toolId){
    const snap=snapshot(),matches=tools(snap).filter(t=>t.id===toolId&&t.enabled);
    if(matches.length!==1)throw Error('组件未启用、损坏或能力标识冲突。');
    const tool=matches[0],p=snap.active.find(p=>p.manifest.plugin_id===tool.plugin_id);
    busy.set(tool.plugin_id,(busy.get(tool.plugin_id)||0)+1);
    return {tool,folder:p.folder,adapter:path.join(p.folder,p.manifest.entrypoints.module),fingerprint:p.fingerprint,
      operations:p.manifest.capabilities.filter(c=>c.dispatch?.tool===toolId),
      runtimes:p.runtimes,entrypoints:p.manifest.entrypoints,
      executables:[...p.manifest.required_dependencies.filter(d=>d.type==='file').map(d=>path.resolve(p.folder,d.path)),...Object.values(p.runtimes)],
      verify(){if(verifyFolder(p.folder,pins).fingerprint!==p.fingerprint)throw Error('运行前包指纹已变化。');},
      release(){busy.set(tool.plugin_id,Math.max(0,(busy.get(tool.plugin_id)||1)-1));}};
  }
  function change(id,action,version,supplied){
    if(!safeId(id)||version!=null&&!safeVersion(version))throw Error('插件标识或版本无效。');
    if(busy.get(id))throw Error('该插件正在运行，请稍后重试。');
    const {found}=scan(),all=found.filter(p=>p.manifest.plugin_id===id),root=managed(),base=path.join(root,id);
    const state=store.records('plugin.state.').find(s=>s.id===id)||{id,selected:all.find(p=>p.origin==='bundled')?.manifest.version||null,previous:null,enabled:false};
    let next={...state};
    if(action==='install'||action==='update'){
      const src=supplied||all.find(p=>p.manifest.version===version);
      if(!src)throw Error('未找到经核准的兼容版本。');
      const dest=path.join(base,version);
      if(!fs.existsSync(dest)){
        fs.mkdirSync(base,{recursive:true});
        const stage=path.join(base,'.install-'+randomUUID());fs.mkdirSync(stage);
        try{
          for(const entry of src.inventory){
            const target=path.join(stage,entry.path);
            fs.mkdirSync(path.dirname(target),{recursive:true});fs.copyFileSync(path.join(src.folder,entry.path),target,fs.constants.COPYFILE_EXCL);
          }
          fs.writeFileSync(path.join(stage,'plugin.json'),JSON.stringify(src.manifest,null,2),{flag:'wx'});
          verify(stage,src.localPin);fs.renameSync(stage,dest);
        }finally{if(fs.existsSync(stage))fs.rmSync(stage,{recursive:true,force:true});}
      }
      verify(dest,src.localPin);
      if(src.localPin)next.extension_pins={...state.extension_pins,[version]:src.localPin};
      next={...next,id,selected:version,previous:state.selected!==version?state.selected:state.previous,enabled:true,removed:false};
    }else if(action==='rollback'){
      if(!state.previous||!all.some(p=>p.origin!=='available'&&p.manifest.version===state.previous))throw Error('没有经核准的可回滚版本。');
      next={...state,selected:state.previous,previous:state.selected,enabled:true,removed:false};
    }else if(action==='enable'||action==='disable'){
      if(!state.selected||state.removed||!all.some(p=>p.origin!=='available'&&p.manifest.version===state.selected))throw Error('请先安装兼容版本。');
      next.enabled=action==='enable';
    }else if(action==='uninstall'){
      next={id,selected:null,previous:null,enabled:false,removed:true};
    }else throw Error('未知插件操作。');
    store.updateRecord('plugin.state.'+id,()=>next);
    if(action==='uninstall'&&fs.existsSync(base)){
      noLinks(base);
      for(const slot of children(base)){
        if(!slot.isDirectory()||!safeVersion(slot.name))continue;
        const location=path.join(base,slot.name);
        try{verify(location,state.extension_pins?.[slot.name]);}catch{continue;} // Preserve any unrecognized files for inspection.
        fs.rmSync(location,{recursive:true,force:true});
      }
      if(!children(base).length)fs.rmdirSync(base);
    }
    return snapshot().packages;
  }
  function installArchive(bytes,expected,extensionSha){
    const stage=fs.mkdtempSync(path.join(os.tmpdir(),'dm-plugin-install-'));
    try{
      const folder=extractPlugin(bytes,stage);let localPin;
      if(extensionSha){
        if(!/^[a-f0-9]{64}$/.test(extensionSha)||createHash('sha256').update(bytes).digest('hex')!==extensionSha)throw Error('独立扩展 ZIP 指纹不匹配。');
        const file=path.join(folder,'plugin.json');if(!fs.existsSync(file)||fs.statSync(file).size>131072)throw Error('扩展入口清单无效。');
        const m=JSON.parse(fs.readFileSync(file,'utf8'));
        if(m.category!=='extension'||Object.hasOwn(pins,m.plugin_id))throw Error('外部指纹只用于独立回环扩展。');
        localPin=manifestDigest(m);
      }
      const src=verify(folder,localPin),m=src.manifest;if(localPin)src.localPin=localPin;
      if(expected&&(m.plugin_id!==expected.id||m.version!==expected.version))throw Error('下载包与所选组件不一致。');
      return change(m.plugin_id,'install',m.version,src);
    }finally{fs.rmSync(stage,{recursive:true,force:true});}
  }
  return {snapshot,tools,acquire,change,installArchive};
}
