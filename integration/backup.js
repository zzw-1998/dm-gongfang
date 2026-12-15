import fs from 'node:fs';
import path from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {workspaceBackupEntries} from './workspace.js';
import {safeRelative} from './plugin-contract.js';

const uuid=/^[a-f0-9-]{36}$/;
const marker='workbench.json',database='db/integrated.sqlite',receipt='backup-manifest.json';
function locate(root,relative){
  if(!safeRelative(relative))throw Error('无效的备份条目。');
  let current=root;
  for(const part of relative.split('/')){
    current=path.join(current,part);
    if(fs.existsSync(current)&&fs.lstatSync(current).isSymbolicLink())throw Error('备份不跟随链接或连接点。');
  }
  return current;
}
function fingerprint(file){
  const fd=fs.openSync(file,'r'),buf=Buffer.allocUnsafe(1024*1024),digest=createHash('sha256');
  let size=0;
  try{for(let n;(n=fs.readSync(fd,buf,0,buf.length,null))>0;){digest.update(buf.subarray(0,n));size+=n;}}
  finally{fs.closeSync(fd);}
  return {size,sha:digest.digest('hex')};
}
function copy(from,to){
  fs.mkdirSync(path.dirname(to),{recursive:true});fs.copyFileSync(from,to,fs.constants.COPYFILE_EXCL);
}
function required(db,root){
  const items=[{path:marker},{path:database},...workspaceBackupEntries(db,root)];
  for(const row of db.prepare("SELECT value FROM integrated_meta WHERE key GLOB 'tool-run.*'").all()){
    const job=JSON.parse(row.value);
    if(!uuid.test(job.id)||job.project&&!/^[\w-]+$/.test(job.project))throw Error('运行登记无效。');
    const prefix=(job.project?'projects/'+job.project+'/':'')+'tool-runs/'+job.id+'/';
    for(const name of job.files||[]){
      if(!safeRelative(name)||name.includes('/'))throw Error('运行文件名无效。');
      items.push({path:prefix+name});
    }
  }
  return items;
}
function libraryAndKeys(root){
  const items=[];
  function walk(relative){
    const dir=locate(root,relative);if(!fs.existsSync(dir))return;
    for(const entry of fs.readdirSync(dir,{withFileTypes:true})){
      const name=relative+'/'+entry.name;
      locate(root,name);
      if(entry.isDirectory())walk(name);
      else if(entry.isFile()&&(name.startsWith('library/')||name.endsWith('.dpapi')))items.push({path:name});
      else if(!entry.isFile())throw Error('受管资料中发现非常规文件。');
    }
  }
  walk('library');walk('secrets');return items;
}
function checkDatabase(folder){
  const identity=JSON.parse(fs.readFileSync(locate(folder,marker),'utf8'));
  const db=new DatabaseSync(locate(folder,database),{readOnly:true});
  try{
    // personal-dm matches workbench.json so backups of existing installs still restore.
    if(identity.format!=='personal-dm'||identity.schema_version!==1||db.prepare('PRAGMA quick_check').get().quick_check!=='ok'||
      db.prepare("SELECT value FROM integrated_meta WHERE key='root_id'").get()?.value!==identity.id||
      db.prepare("SELECT value FROM integrated_meta WHERE key='schema_version'").get()?.value!=='1')throw Error('备份数据库与数据根标识不匹配。');
    return {items:required(db,folder),projects:db.prepare('SELECT id FROM projects').all()};
  }finally{db.close();}
}
function verify(folder){
  const m=JSON.parse(fs.readFileSync(locate(folder,receipt),'utf8'));
  if(m.schema!=='workbench-backup-v3'||!uuid.test(m.id)||!Array.isArray(m.files))throw Error('未知备份格式。');
  const {items,projects}=checkDatabase(folder);
  const expected=new Map();
  for(const item of [...items,...libraryAndKeys(folder)])if(!expected.has(item.path)||item.sha)expected.set(item.path,item.sha);
  if(expected.size!==m.files.length)throw Error('备份文件清单不完整。');
  for(const item of m.files){
    if(!expected.has(item.path))throw Error('备份条目超出登记范围。');
    const actual=fingerprint(locate(folder,item.path));
    if(actual.sha!==item.sha||actual.size!==item.size||(expected.get(item.path)&&expected.get(item.path)!==actual.sha))throw Error('备份文件指纹不匹配。');
    expected.delete(item.path);
  }
  return {manifest:m,projects};
}
export function backups(store){
  const location=()=>locate(store.activeRoot(),'backups');
  function list(){
    if(!fs.existsSync(location()))return [];
    return fs.readdirSync(location(),{withFileTypes:true}).filter(d=>d.isDirectory()&&uuid.test(d.name)).flatMap(d=>{
      try{const m=JSON.parse(fs.readFileSync(locate(location(),d.name+'/'+receipt),'utf8'));return [{id:d.name,at:m.at,files:m.files.length}];}
      catch{return [{id:d.name,at:'',files:0,error:'清单无法读取'}];}
    }).sort((a,b)=>b.at.localeCompare(a.at));
  }
  function create(){
    const root=store.activeRoot(),id=randomUUID(),base=location(),stage=path.join(base,'.building-'+id);
    fs.mkdirSync(path.join(stage,'db'),{recursive:true});
    try{
      store.withDb(db=>db.prepare('VACUUM INTO ?').run(path.join(stage,database)));
      copy(locate(root,marker),path.join(stage,marker));
      const {items}=checkDatabase(stage),files=[],unique=new Map();
      for(const item of [...items,...libraryAndKeys(root)])if(!unique.has(item.path)||item.sha)unique.set(item.path,item);
      for(const item of unique.values()){
        const dest=locate(stage,item.path);
        if(item.path!==marker&&item.path!==database)copy(locate(root,item.path),dest);
        const fp=fingerprint(dest);if(item.sha&&fp.sha!==item.sha)throw Error('工作区版本指纹不符，备份未完成。');
        files.push({path:item.path,...fp});
      }
      const m={schema:'workbench-backup-v3',id,at:new Date().toISOString(),files};
      fs.writeFileSync(path.join(stage,receipt),JSON.stringify(m,null,2),{flag:'wx'});verify(stage);
      fs.renameSync(stage,path.join(base,id));return {id,at:m.at,files:files.length};
    }finally{if(fs.existsSync(stage))fs.rmSync(stage,{recursive:true,force:true});}
  }
  function restore(id,input){
    if(!uuid.test(id))throw Error('无效的备份编号。');
    const dest=store.restoreTarget(input),from=locate(location(),id);
    const {manifest:m,projects}=verify(from);
    if(m.id!==id)throw Error('备份编号不匹配。');
    const parent=path.dirname(dest);fs.mkdirSync(parent,{recursive:true});
    const stage=fs.mkdtempSync(path.join(parent,'.dm-restore-'));
    try{
      for(const item of m.files){
        const target=locate(stage,item.path);copy(locate(from,item.path),target);
        if(fingerprint(target).sha!==item.sha)throw Error('恢复复制校验失败。');
      }
      for(const dir of ['projects','library/templates','secrets/ai-keys','backups','migration',...projects.map(p=>'projects/'+p.id)]){
        fs.mkdirSync(locate(stage,dir),{recursive:true});
      }
      checkDatabase(stage);
      store.restoreTarget(dest);
      const placeholder=fs.existsSync(dest);
      if(placeholder)fs.rmdirSync(dest);
      try{fs.renameSync(stage,dest);}catch(error){if(placeholder&&!fs.existsSync(dest))fs.mkdirSync(dest);throw error;}
      return {id,files:m.files.length,target:dest};
    }finally{if(fs.existsSync(stage))fs.rmSync(stage,{recursive:true,force:true});}
  }
  return {list,create,restore};
}
