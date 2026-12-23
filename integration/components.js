import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {componentsMarker} from './layout.js';

const limits={workflow:1024*1024,form:256*1024,addon:8*1024};
const suffixes={workflow:'.workflow.json',form:'.form.json',addon:'.addon.json'};

export function safeFileBase(id){
  const raw=typeof id==='string'?id:'';
  let base=raw.replace(/[^A-Za-z0-9_-]+/g,'-').replace(/^-+|-+$/g,'');
  if(base.length>80)base=base.slice(0,80).replace(/-+$/g,'');
  return base||'component';
}
function textField(value,max,label){
  if(typeof value!=='string'||!value.trim()||value.trim().length>max)throw Error('请核对'+label+'。');
  return value.trim();
}
function localHost(url){return ['127.0.0.1','localhost','[::1]'].includes(url.hostname);}
function parseAddress(value){
  let url;
  try{url=new URL(textField(value,2048,'连接地址'));}catch{throw Error('请输入完整的接口地址。');}
  if(url.username||url.password||url.search||url.hash||!(url.protocol==='https:'||(url.protocol==='http:'&&localHost(url))))throw Error('远程服务需使用 HTTPS，地址中不能包含凭据、查询参数或片段。');
  return url;
}
function idOf(input){
  const id=textField(input,64,'标识');
  if(!/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(id))throw Error('标识格式无效。');
  return id;
}
function plain(value,max,label){
  if(typeof value!=='string'||!value.trim()||value.length>max||/[\u0000-\u001f]/.test(value))throw Error(label);
  return value;
}
export function validateFormLayout(raw){
  if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('表单布局无效。');
  if(raw.format!=null&&raw.format!=='dm-form-layout-v1')throw Error('表单布局格式无效。');
  const id=plain(raw.id,80,'表单标识无效。'),name=plain(raw.name,120,'表单名称无效。');
  if(raw.ext!=='.docx'&&raw.ext!=='.xlsx')throw Error('表单类型无效。');
  if(typeof raw.sha!=='string'||!/^[a-fA-F0-9]{64}$/.test(raw.sha))throw Error('表单指纹无效。');
  if(!Array.isArray(raw.slots)||!raw.slots.length)throw Error('表单槽位无效。');
  const slots=raw.slots.map(slot=>{
    if(!Array.isArray(slot)||(slot.length!==5&&slot.length!==6))throw Error('表单槽位无效。');
    return slot.slice();
  });
  const out={format:'dm-form-layout-v1',id,name,ext:raw.ext,sha:raw.sha.toLowerCase(),slots};
  if(raw.fieldLabels!=null){
    if(typeof raw.fieldLabels!=='object'||Array.isArray(raw.fieldLabels))throw Error('字段标签无效。');
    out.fieldLabels={...raw.fieldLabels};
  }
  if(raw.disabled!=null){
    if(typeof raw.disabled!=='boolean')throw Error('停用标记无效。');
    out.disabled=raw.disabled;
  }
  return out;
}
export function validateAddonManifest(raw){
  if(!raw||raw.format!=='dm-addon-v1'||Object.keys(raw).some(key=>!['format','id','name','version','entry'].includes(key)))throw Error('请选择仅含组件描述的 dm-addon-v1 清单。');
  const id=idOf(raw.id),name=textField(raw.name,80,'组件名称'),version=textField(raw.version,40,'组件版本');
  const url=parseAddress(raw.entry);
  if(!localHost(url))throw Error('组件入口须为本机 HTTP 或 HTTPS 地址。');
  return {format:'dm-addon-v1',id,name,version,entry:url.href};
}
function scan(componentsDir,kind){
  if(!componentsDir)return {files:[],faults:[]};
  const root=path.resolve(componentsDir);
  let stat;
  try{stat=fs.lstatSync(root);}catch(error){
    if(error.code==='ENOENT')return {files:[],faults:[]};
    return {files:[],faults:[{file:'',message:'组件目录无法读取。'}]};
  }
  if(stat.isSymbolicLink())return {files:[],faults:[{file:'',message:'组件目录不能为链接。'}]};
  if(!stat.isDirectory())return {files:[],faults:[{file:'',message:'组件目录无效。'}]};
  const suffix=suffixes[kind],limit=limits[kind],faults=[],files=[];
  let entries;
  try{entries=fs.readdirSync(root,{withFileTypes:true});}catch{return {files:[],faults:[{file:'',message:'组件目录无法读取。'}]};}
  for(const entry of entries){
    if(entry.name.startsWith('.')||entry.name==='components.json'||!entry.name.endsWith(suffix))continue;
    if(entry.isSymbolicLink()){faults.push({file:entry.name,message:'组件文件不能为链接。'});continue;}
    if(!entry.isFile())continue;
    const full=path.join(root,entry.name);
    if(path.dirname(full)!==root){faults.push({file:entry.name,message:'组件路径越界。'});continue;}
    try{
      const item=fs.lstatSync(full);
      if(item.isSymbolicLink()||!item.isFile()){faults.push({file:entry.name,message:'组件文件不能为链接。'});continue;}
      if(item.size>limit){faults.push({file:entry.name,message:'组件文件超过大小限制。'});continue;}
      files.push({name:entry.name,full});
    }catch{faults.push({file:entry.name,message:'组件文件无法读取。'});}
  }
  files.sort((a,b)=>a.name.localeCompare(b.name));
  return {files,faults};
}
function readJson(file){
  return JSON.parse(fs.readFileSync(file.full,'utf8').replace(/^\uFEFF/,''));
}
function load(componentsDir,kind,normalize,decorate){
  const {files,faults}=scan(componentsDir,kind),items=[];
  for(const file of files){
    try{
      const value=normalize(readJson(file));
      items.push(decorate?decorate(value,file):value);
    }catch(error){faults.push({file:file.name,message:error.message||'组件文件无效。'});}
  }
  return {items,faults};
}
function idsOf(componentsDir,kind,id){
  const names=[];
  for(const file of scan(componentsDir,kind).files){
    try{if(readJson(file)?.id===id)names.push(file.name);}catch{/* Malformed siblings stay put until a valid id match. */}
  }
  return names;
}
function ensureDir(componentsDir){
  const root=path.resolve(componentsDir);
  if(fs.existsSync(root)){
    const stat=fs.lstatSync(root);
    if(stat.isSymbolicLink())throw Error('组件目录不能为链接。');
    if(!stat.isDirectory())throw Error('组件目录无效。');
  }else{
    fs.mkdirSync(root,{recursive:true});
    const stat=fs.lstatSync(root);
    if(stat.isSymbolicLink()||!stat.isDirectory())throw Error('组件目录无效。');
  }
  const marker=path.join(root,'components.json');
  let markerStat=null;
  try{markerStat=fs.lstatSync(marker);}catch(error){if(error.code!=='ENOENT')throw error;}
  if(markerStat?.isSymbolicLink())throw Error('组件标记不能为链接。');
  if(!markerStat){
    const temp=marker+'.'+randomUUID()+'.tmp';
    fs.writeFileSync(temp,JSON.stringify(componentsMarker(),null,2),{flag:'wx'});
    try{fs.renameSync(temp,marker);}finally{if(fs.existsSync(temp))fs.rmSync(temp,{force:true});}
  }
  return root;
}
function atomicWrite(componentsDir,filename,text,limit){
  if(!componentsDir)throw Error('未配置组件目录。');
  if(filename!==path.basename(filename)||filename.startsWith('.'))throw Error('组件文件名无效。');
  if(Buffer.byteLength(text)>limit)throw Error('组件文件超过大小限制。');
  const root=ensureDir(componentsDir);
  const target=path.join(root,filename);
  if(path.dirname(target)!==root)throw Error('组件路径越界。');
  try{
    const stat=fs.lstatSync(target);
    if(stat.isSymbolicLink())throw Error('组件文件不能为链接。');
  }catch(error){if(error.code!=='ENOENT')throw error;}
  const temp=target+'.'+randomUUID()+'.tmp';
  if(path.dirname(temp)!==root)throw Error('组件路径越界。');
  fs.writeFileSync(temp,text,{flag:'wx'});
  try{fs.renameSync(temp,target);}finally{if(fs.existsSync(temp))fs.rmSync(temp,{force:true});}
  return filename;
}
function unlinkNamed(componentsDir,kind,id){
  if(!componentsDir||typeof id!=='string')return;
  const root=path.resolve(componentsDir);
  for(const name of idsOf(componentsDir,kind,id)){
    const target=path.join(root,name);
    if(path.dirname(target)!==root)throw Error('组件路径越界。');
    const stat=fs.lstatSync(target);
    if(stat.isSymbolicLink())throw Error('组件文件不能为链接。');
    fs.unlinkSync(target);
  }
}
export function readWorkflowFiles(componentsDir,validatePack){
  return load(componentsDir,'workflow',validatePack,(pack,file)=>({...pack,source:'file',file:file.name}));
}
export function writeWorkflowFile(componentsDir,pack){
  if(!pack||typeof pack!=='object'||Array.isArray(pack)||typeof pack.id!=='string'||!pack.id)throw Error('流程包需要有效的标识、名称、版本及 1 至 500 条步骤。');
  const {source,file,builtin,enabled,...body}=pack;
  return writeChecked(componentsDir,'workflow',body);
}
function writeChecked(componentsDir,kind,value){
  const names=idsOf(componentsDir,kind,value.id);
  const filename=(names[0])||safeFileBase(value.id)+suffixes[kind];
  atomicWrite(componentsDir,filename,JSON.stringify(value,null,2),limits[kind]);
  for(const extra of names.slice(1))unlinkOne(componentsDir,extra);
  return filename;
}
function unlinkOne(componentsDir,name){
  const root=path.resolve(componentsDir),target=path.join(root,name);
  if(path.dirname(target)!==root)throw Error('组件路径越界。');
  const stat=fs.lstatSync(target);
  if(stat.isSymbolicLink())throw Error('组件文件不能为链接。');
  fs.unlinkSync(target);
}
export function removeWorkflowFile(componentsDir,id){unlinkNamed(componentsDir,'workflow',id);}
export function readFormFiles(componentsDir){
  return load(componentsDir,'form',validateFormLayout,(layout,file)=>({...layout,file:file.name}));
}
export function writeFormFile(componentsDir,layout){
  return writeChecked(componentsDir,'form',validateFormLayout(layout));
}
export function readAddonFiles(componentsDir){
  return load(componentsDir,'addon',validateAddonManifest,(manifest,file)=>({...manifest,source:'file',file:file.name}));
}
export function writeAddonFile(componentsDir,manifest){
  return writeChecked(componentsDir,'addon',validateAddonManifest(manifest));
}
export function removeAddonFile(componentsDir,id){unlinkNamed(componentsDir,'addon',id);}
