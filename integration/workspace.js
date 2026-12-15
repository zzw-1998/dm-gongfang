import fs from 'node:fs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import {hasTable} from './ledger.js';
import {zipSync} from './knowledge-codecs.js';
import {multipart,attachment} from './files.js';

const kinds={DS:'ds',ECS:'ecs','已脱敏 CRF':'crf','数据字典':'dictionary','SDTM':'sdtm','QC':'qc','审阅报告':'reviews','项目报告':'reports','目标模板':'templates','其他资料':'imports'};
const supported=new Set(['.xlsx','.json','.csv','.docx','.pdf','.txt','.md','.log']);
const limit=32*1024*1024,hash=bytes=>createHash('sha256').update(bytes).digest('hex');
function filename(name){
  if(typeof name!=='string'||!name.trim()||name.length>150||/[<>:"/\\|?*\x00-\x1f]/.test(name)||/[. ]$/.test(name)||/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(name))throw Error('文件名不适用，请改名后导入。');
  if(!supported.has(path.extname(name).toLowerCase()))throw Error('不支持此文件类型。');
  return name;
}
function checkedPath(root,...parts){
  let current=root;
  for(const part of parts){
    if(!part||part==='.'||part==='..'||/[\\/]/.test(part))throw Error('工作区位置无效。');
    current=path.join(current,part);
    if(fs.existsSync(current)&&fs.lstatSync(current).isSymbolicLink())throw Error('工作区路径包含外部链接。');
  }
  return current;
}
function project(db,id,write){
  if(!/^[\w-]+$/.test(id)||!db.prepare('SELECT 1 FROM projects WHERE id=?').get(id))throw Error('未找到当前项目。');
  if(write&&hasTable(db,'project_details')&&db.prepare('SELECT status FROM project_details WHERE id=?').get(id)?.status==='archived')throw Error('归档项目只可查看。');
}
function setup(db){
  db.exec(`CREATE TABLE IF NOT EXISTS ws_files(id TEXT PRIMARY KEY,project TEXT NOT NULL,kind TEXT NOT NULL,name TEXT NOT NULL COLLATE NOCASE,UNIQUE(project,kind,name));
    CREATE TABLE IF NOT EXISTS ws_versions(id TEXT PRIMARY KEY,file TEXT NOT NULL,version INTEGER NOT NULL,sha TEXT NOT NULL,size INTEGER NOT NULL,at TEXT NOT NULL,source TEXT NOT NULL,UNIQUE(file,version));
    CREATE TABLE IF NOT EXISTS ws_edits(file TEXT PRIMARY KEY,base TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS ws_version_info(version_id TEXT PRIMARY KEY,info TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS ws_version_origins(version_id TEXT NOT NULL,run_id TEXT NOT NULL,output_index INTEGER NOT NULL,PRIMARY KEY(version_id,run_id,output_index));
    CREATE TABLE IF NOT EXISTS ws_version_edges(version_id TEXT NOT NULL,input_id TEXT NOT NULL,role TEXT NOT NULL,run_id TEXT NOT NULL,PRIMARY KEY(version_id,input_id,role,run_id))`);
}
function additional(db,v){
  const row=hasTable(db,'ws_version_info')&&db.prepare('SELECT info FROM ws_version_info WHERE version_id=?').get(v.id);
  if(row)return JSON.parse(row.info);
  return {state:v.source?.startsWith('转换运行 ')?'pending':v.source==='人工编辑'?'confirmed':'registered',legacy:true};
}
const putInfo=(db,v,info)=>db.prepare('INSERT OR REPLACE INTO ws_version_info VALUES(?,?)').run(v.id,JSON.stringify(info));
function annotate(db,v){
  const extra=additional(db,v);
  const edges=hasTable(db,'ws_version_edges')?db.prepare('SELECT input_id,role,run_id FROM ws_version_edges WHERE version_id=?').all(v.id):[];
  const origins=hasTable(db,'ws_version_origins')?db.prepare('SELECT run_id,output_index FROM ws_version_origins WHERE version_id=?').all(v.id):[];
  if(!origins.length&&extra.legacy&&v.source?.startsWith('转换运行 '))origins.push({run_id:v.source.slice(5),legacy:true});
  return {...v,...extra,inputs:edges,origins};
}
const latest=(db,file)=>db.prepare('SELECT * FROM ws_versions WHERE file=? ORDER BY version DESC LIMIT 1').get(file);
const record=(db,projectId,fileId)=>{
  const f=db.prepare('SELECT * FROM ws_files WHERE id=? AND project=?').get(fileId||'',projectId);
  if(!f)throw Error('此文件不属于当前项目。');return f;
};
const filePath=(root,f,v)=>checkedPath(root,'projects',f.project,kinds[f.kind],f.id,'v'+v.version+'-'+v.id,f.name);
const workPath=(root,f)=>checkedPath(root,'projects',f.project,'working',f.id,f.name);
function storage(db,root,f,v){
  const ref=additional(db,v).run_asset;
  return ref?checkedPath(root,'projects',f.project,'tool-runs',ref.id,filename(ref.name)):filePath(root,f,v);
}
export function workspaceBackupEntries(db,root){
  if(!hasTable(db,'ws_files'))return [];
  const entries=[];
  for(const f of db.prepare('SELECT * FROM ws_files').all()){
    for(const v of db.prepare('SELECT * FROM ws_versions WHERE file=?').all(f.id)){
      entries.push({path:path.relative(root,storage(db,root,f,v)).split(path.sep).join('/'),sha:v.sha});
    }
    if(db.prepare('SELECT 1 FROM ws_edits WHERE file=?').get(f.id))entries.push({path:path.relative(root,workPath(root,f)).split(path.sep).join('/')});
  }
  return entries;
}
function readBytes(db,root,f,v){
  const bytes=fs.readFileSync(storage(db,root,f,v));
  if(hash(bytes)!==v.sha)throw Error('文件指纹与登记版本不一致，请核对本机备份。');
  return bytes;
}
function launch(file){
  if(process.platform!=='win32')return Promise.resolve({notice:'当前系统不能直接打开本机 Office。工作副本已准备好，请下载后在表格软件中编辑，再回到这里确认新版。'});
  return new Promise((resolve,reject)=>{
    const child=spawn(path.join(process.env.SystemRoot||'C:\\Windows','explorer.exe'),[file],{windowsHide:true,stdio:'ignore',detached:true});
    child.once('error',()=>reject(Error('未能打开文件，请下载后在本机编辑。')));
    child.once('spawn',()=>{child.unref();resolve();});
  });
}
export function projectWorkspace(store,{openWorkbook=launch}={}){
  function list(id){
    const root=store.activeRoot();
    return store.withDb(db=>{
      project(db,id,false);
      const files=hasTable(db,'ws_files')?db.prepare('SELECT f.*,e.base AS editing FROM ws_files f LEFT JOIN ws_edits e ON e.file=f.id WHERE f.project=? ORDER BY f.rowid').all(id):[];
      for(const f of files){
        f.versions=db.prepare('SELECT * FROM ws_versions WHERE file=? ORDER BY version DESC').all(f.id).map(v=>({...annotate(db,v),artifact_id:v.id,project_id:id,
          relative_path:path.relative(root,storage(db,root,f,v)).split(path.sep).join('/'),extension:path.extname(f.name).toLowerCase()}));
      }
      const runs=db.prepare("SELECT value FROM integrated_meta WHERE key GLOB 'tool-run.*' AND json_extract(value,'$.project')=? ORDER BY json_extract(value,'$.at') DESC").all(id).map(r=>{
        const {id,at,tool,files,inputs=[],artifacts=[],plugin_id,plugin_version,capability,status}=JSON.parse(r.value);return {id,at,tool,files,inputs,artifacts,plugin_id,plugin_version,capability,status};
      });
      const library=hasTable(db,'library_files')?db.prepare('SELECT id,name,kind,version FROM library_files WHERE project_id=? ORDER BY rowid DESC').all(id):[];
      return {files,runs,library};
    });
  }
  function getVersion(projectId,id){
    const root=store.activeRoot();
    return store.withDb(db=>{
      project(db,projectId,false);
      if(!hasTable(db,'ws_files'))throw Error('无已登记版本。');
      const v=db.prepare('SELECT * FROM ws_versions WHERE id=?').get(id||'');
      if(!v)throw Error('未找到文件版本。');
      const f=record(db,projectId,v.file);
      return {bytes:readBytes(db,root,f,v),id:v.id,version:v.version,sha:v.sha,name:f.name,kind:f.kind,fileId:f.id,info:additional(db,v)};
    });
  }
  function mutate(id,fn){
    const root=store.activeRoot();
    return store.withDb(db=>{
      project(db,id,true);db.exec('BEGIN IMMEDIATE');
      const created=[];
      try{setup(db);const result=fn(db,root,created);db.exec('COMMIT');return result;}
      catch(e){db.exec('ROLLBACK');for(const file of created)fs.rmSync(file,{force:true});throw e;}
    },false);
  }
  function version(db,root,created,f,bytes,source,base,info={}){
    if(!bytes.length||bytes.length>limit)throw Error('文件须非空且不超过 32 MB。');
    const current=latest(db,f.id),sha=hash(bytes);
    const previousAsset=current&&additional(db,current).run_asset;
    if(current&&current.sha===sha&&(!info.run_asset||previousAsset?.id===info.run_asset.id&&previousAsset.name===info.run_asset.name))return {...current,unchanged:true};
    if(current&&current.id!==base&&current.sha!==sha)throw Error('已有同名文件或更新版本，请以最新版本为基础提交。');
    const v={id:randomUUID(),version:(current?.version||0)+1,sha,size:bytes.length,at:new Date().toISOString()};
    if(!info.run_asset){
      const dest=filePath(root,f,v);fs.mkdirSync(path.dirname(dest),{recursive:true});
      const fd=fs.openSync(dest,'wx');created.push(dest);
      try{fs.writeFileSync(fd,bytes);}finally{fs.closeSync(fd);}
    }
    db.prepare('INSERT INTO ws_versions VALUES(?,?,?,?,?,?,?)').run(v.id,f.id,v.version,sha,v.size,v.at,source);
    putInfo(db,v,{state:'registered',...info});
    if(current){
      putInfo(db,current,{...additional(db,current),superseded_by:v.id});
      db.prepare('INSERT OR IGNORE INTO ws_version_edges VALUES(?,?,?,?)').run(v.id,current.id,'previous-version','');
    }
    return v;
  }
  function save(id,input,bytes){
    const name=filename(input.name);
    return mutate(id,(db,root,created)=>{
      let f;
      if(input.fileId)f=record(db,id,input.fileId);
      else{
        if(!Object.hasOwn(kinds,input.kind))throw Error('请选择归档分类。');
        f=db.prepare('SELECT * FROM ws_files WHERE project=? AND kind=? AND name=?').get(id,input.kind,name);
        if(!f){f={id:randomUUID(),project:id,kind:input.kind,name};db.prepare('INSERT INTO ws_files VALUES(?,?,?,?)').run(f.id,id,f.kind,name);}
      }
      const ext=path.extname(name).toLowerCase();
      if(ext!==path.extname(f.name).toLowerCase()||(['DS','ECS'].includes(f.kind)&&ext!=='.xlsx'))throw Error('DS/ECS 使用 .xlsx，新版本须与原文件格式一致。');
      if(ext==='.xlsx'&&(bytes.length<4||bytes.readUInt32LE(0)!==0x04034b50))throw Error('文件不是有效的 XLSX 工作簿。');
      if(f.kind==='已脱敏 CRF'&&!['.docx','.pdf'].includes(ext))throw Error('请选择已经脱敏的 Word 或 PDF 表单。');
      const v=version(db,root,created,f,bytes,input.source,input.base,input.info);
      if(input.persistJob)db.prepare('INSERT INTO integrated_meta(key,value) VALUES(?,?)').run('tool-run.'+input.job.id,JSON.stringify(input.job));
      if(input.job){
        const job=input.job;
        db.prepare('INSERT OR IGNORE INTO ws_version_origins VALUES(?,?,?)').run(v.id,job.id,input.index);
        const edge=db.prepare('INSERT OR IGNORE INTO ws_version_edges VALUES(?,?,?,?)');
        for(const ref of job.inputs||[])if(ref.id&&ref.id!==v.id)edge.run(v.id,ref.id,ref.role,job.id);
      }
      if(input.citedFiles&&hasTable(db,'kb_used'))for(const file of input.citedFiles)db.prepare('INSERT OR IGNORE INTO kb_used VALUES(?)').run(file);
      for(const ref of input.chatSources||[])db.prepare('INSERT OR IGNORE INTO ws_version_edges VALUES(?,?,?,?)').run(v.id,ref,'chat-reference','');
      if(input.reviewSource)db.prepare('INSERT OR IGNORE INTO ws_version_edges VALUES(?,?,?,?)').run(v.id,input.reviewSource,'review-input','');
      return {...v,fileId:f.id};
    });
  }
  async function upload(id,req){
    const root=store.activeRoot(),form=await multipart(req),file=form.get('file');
    if(form.get('approved')!=='yes'||!file||typeof file==='string')throw Error('请选择已核对可留存的文件。');
    const bytes=Buffer.from(await file.arrayBuffer());
    if(store.activeRoot()!==root)throw Error('项目数据位置已变化。');
    const info={standard_version:String(form.get('standardVersion')||'').slice(0,100),profile_version:String(form.get('profileVersion')||'').slice(0,100),approved_at:new Date().toISOString(),approved_by:'local-owner'};
    return save(id,{name:file.name,kind:form.get('kind')||'其他资料',fileId:form.get('fileId'),base:form.get('base'),source:'手工导入',info},bytes);
  }
  async function edit(id,input){
    const file=mutate(id,(db,root)=>{
      const f=record(db,id,input.fileId);
      if(!/\.(xlsx|docx)$/i.test(f.name))throw Error('Word 和 Excel 文件支持工作副本编辑。');
      const v=latest(db,f.id),dest=workPath(root,f);
      const existing=db.prepare('SELECT base FROM ws_edits WHERE file=?').get(f.id);
      if(!existing||input.reset===true){
        if(input.base!==v.id)throw Error('最新版本已变化。');
        fs.mkdirSync(path.dirname(dest),{recursive:true});
        const bytes=readBytes(db,root,f,v),temp=dest+'.'+randomUUID()+'.tmp';
        try{fs.writeFileSync(temp,bytes,{flag:'wx'});fs.renameSync(temp,dest);}finally{fs.rmSync(temp,{force:true});}
        db.prepare('INSERT OR REPLACE INTO ws_edits VALUES(?,?)').run(f.id,v.id);
      }else if(!fs.existsSync(dest))throw Error('工作副本已移走，请从最新版本重新建立。');
      return dest;
    });
    const opened=await openWorkbook(file);return opened?.notice?{ok:true,notice:opened.notice}:{ok:true};
  }
  function commit(id,input){
    return mutate(id,(db,root,created)=>{
      const f=record(db,id,input.fileId),edit=db.prepare('SELECT base FROM ws_edits WHERE file=?').get(f.id);
      if(!edit||latest(db,f.id).id!==edit.base)throw Error('工作副本缺失或基于旧版本，请下载保留修改后重新核对。');
      const dest=workPath(root,f);
      if(fs.statSync(dest).size>limit)throw Error('工作副本超过 32 MB。');
      const bytes=fs.readFileSync(dest);
      if(bytes.length<4||bytes.readUInt32LE(0)!==0x04034b50)throw Error('工作副本尚未保存完整。');
      const v=version(db,root,created,f,bytes,'人工编辑',edit.base,{state:'confirmed',confirmed_at:new Date().toISOString(),confirmed_by:'local-owner'});
      db.prepare('UPDATE ws_edits SET base=? WHERE file=?').run(v.id,f.id);
      return {...v,fileId:f.id};
    });
  }
  function storeParsedRun(job){
    const index=job.files.indexOf('dictionary-draft.xlsx');
    if(job.plugin_id!=='dm-crf'||job.tool!=='crf-parse'||job.status!=='draft'||index<0)throw Error('缺少已通过解析的字典产物。');
    const src=job.inputs.find(i=>i.role==='source'),v=getVersion(job.project,src.id);
    const bytes=fs.readFileSync(checkedPath(store.activeRoot(),'projects',job.project,'tool-runs',job.id,job.files[index]));
    if(hash(bytes)!==job.artifacts[index].sha)throw Error('解析结果指纹不一致。');
    const dictionaries=list(job.project).files.filter(f=>f.kind==='数据字典');
    const group=dictionaries.find(f=>f.versions[0]?.parsed_file===v.fileId);
    const stem=path.parse(v.name).name.slice(0,90)+'-解析字典';
    let name=group?.name||stem+'.xlsx';
    if(!group&&dictionaries.some(f=>f.name.toLowerCase()===name.toLowerCase()))name=stem+'-'+job.id.slice(0,8)+'.xlsx';
    const info={parsed_file:v.fileId,run_asset:{id:job.id,name:job.files[index]},plugin_id:job.plugin_id,plugin_version:job.plugin_version,
      capability:job.capability,state:'draft',formal_block:'解析字典为草稿，需人工复核后提交新版。'};
    return save(job.project,{name,kind:'数据字典',base:group?.versions[0]?.id,source:'转换运行 '+job.id,info,job,index,persistJob:true},bytes);
  }
  function fromRun(id,input){
    if(!Number.isSafeInteger(input.index)||input.index<0)throw Error('无效的产物序号。');
    const row=store.withDb(db=>db.prepare("SELECT value FROM integrated_meta WHERE key=? AND json_extract(value,'$.project')=?").get('tool-run.'+input.runId,id));
    const job=row&&JSON.parse(row.value),name=job?.files[input.index];if(!name)throw Error('未找到本项目产物。');
    if(input.approved!==true)throw Error('请先核对产物可留存。');
    const dest=checkedPath(store.activeRoot(),'projects',id,'tool-runs',job.id,filename(name));
    const bytes=fs.readFileSync(dest),expected=job.artifacts?.[input.index];
    if(expected&&(expected.sha!==hash(bytes)||expected.size!==bytes.length))throw Error('运行产物指纹不一致，请核对原记录。');
    const blocked=['draft','blocked','issues','failed'].includes(job.status)||Number(job.statistics?.['错误数'])>0;
    const template=job.inputs?.find(v=>v.role==='template'),source=job.inputs?.find(v=>v.role==='source');
    const info={run_asset:{id:job.id,name},state:job.status==='draft'?'draft':'pending',plugin_id:job.plugin_id||null,
      plugin_version:job.plugin_version||null,capability:job.capability||null,formal_block:job.profile_pending?'尚未绑定已确认的目标模板及其版本':blocked?'原运行仍有待核项或仅支持草稿':'',historical_digest:!!expected,
      standard_version:template?.standard_version||source?.standard_version||input.standardVersion||'',profile_version:template?.profile_version||source?.profile_version||input.profileVersion||'',approved_at:new Date().toISOString(),approved_by:'local-owner'};
    return save(id,{kind:input.kind,name,fileId:input.fileId,base:input.base,source:'转换运行 '+job.id,info,job,index:input.index},bytes);
  }
  function mark(id,input){
    return mutate(id,db=>{
      const v=db.prepare('SELECT * FROM ws_versions WHERE id=?').get(input.version||'');if(!v)throw Error('版本不存在。');
      record(db,id,v.file);const info=additional(db,v);
      if(!['confirmed','archived','invalid'].includes(input.state))throw Error('未知版本状态。');
      if(typeof input.note!=='string'||!input.note.trim()||input.note.length>500)throw Error('请填写确认或状态变更说明。');
      if(input.state==='confirmed'&&info.formal_block)throw Error(info.formal_block);
      putInfo(db,v,{...info,state:input.state,confirmed_at:new Date().toISOString(),confirmed_by:'local-owner',confirmation_note:input.note.trim()});
      return {id:v.id,state:input.state};
    });
  }
  function lineage(id,versionId){
    const {files,runs}=list(id),versions=new Map();
    for(const f of files)for(const v of f.versions)versions.set(v.id,{...v,name:f.name});
    if(!versions.has(versionId))throw Error('未找到本项目版本。');
    const pending=[versionId],seen=new Set(),nodes=[],edges=[],byRun=new Map(runs.map(r=>[r.id,r]));
    while(pending.length){
      const vid=pending.pop();if(seen.has(vid))continue;seen.add(vid);
      const v=versions.get(vid);if(!v)continue;
      nodes.push({id:vid,name:v.name,version:v.version,sha:v.sha,state:v.state,legacy:!!v.legacy});
      for(const edge of v.inputs){edges.push({from:edge.input_id,to:vid,role:edge.role,run:edge.run_id});pending.push(edge.input_id);}
      for(const o of v.origins){
        const run=byRun.get(o.run_id);
        if(run&&!v.inputs.some(e=>e.run_id===o.run_id))for(const ref of run.inputs||[]){if(!ref.id||ref.id===vid)continue;edges.push({from:ref.id,to:vid,role:ref.role,run:run.id});pending.push(ref.id);}
      }
    }
    return {nodes,edges};
  }
  function reviewContext(id,input){
    if(!['ds','ecs','crf','mapping','fmea','progress','question'].includes(input.task))throw Error('未知审阅任务。');
    if(!Array.isArray(input.knowledge)||input.knowledge.length>24)throw Error('参考资料超出选择范围。');
    const ids=input.versions??(input.version?[input.version]:[]);
    if(!Array.isArray(ids)||ids.length>(input.task==='question'&&input.conversation===true?6:1)||ids.some(id=>typeof id!=='string'||!id)||new Set(ids).size!==ids.length||input.version&&input.version!==ids[0])throw Error('请选择最多六个不同的项目文件版本。');
    const sources=ids.map(ref=>getVersion(id,ref)),v=sources[0];
    if(sources.some(src=>['archived','invalid'].includes(src.info.state)))throw Error('该版本不能用于新任务。');
    const inputs=sources.map(s=>({id:s.id,name:s.name,version:s.version,kind:s.kind,sha:s.sha}));
    if(!v&&!['progress','question'].includes(input.task))throw Error('请选择登记版本。');
    const kindsByTask={ds:['DS'],ecs:['ECS'],crf:['已脱敏 CRF','数据字典'],mapping:['DS','数据字典','SDTM'],fmea:['DS','ECS','QC','其他资料'],progress:[]};
    if(v&&input.task!=='question'&&!kindsByTask[input.task].includes(v.kind))throw Error('输入资料类型不适用于所选审阅任务。');
    if(v&&['archived','invalid'].includes(v.info.state))throw Error('该版本不能用于新任务。');
    return store.withDb(db=>{
      project(db,id,false);
      const evidence=[...new Set(input.knowledge)].map(key=>{
        const row=hasTable(db,'library_files')&&db.prepare("SELECT id,name,kind,version,sha FROM library_files WHERE id=? AND (project_id='' OR project_id=?)").get(key,id);
        if(!row)throw Error('参考资料不在允许的项目范围内。');return row;
      });
      let destination=null;
      if(input.connection){
        if(typeof input.connection!=='string'||!/^[\w-]+$/.test(input.connection))throw Error('连接标识无效。');
        const r=db.prepare('SELECT value FROM integrated_meta WHERE key=?').get('api.profile.'+input.connection);
        if(!r)throw Error('模型连接不可用。');destination=new URL(JSON.parse(r.value).base).host;
      }
      return {task:input.task,project:id,standard:String(input.standard||'').slice(0,100),connection:input.connection||null,destination,
        inputs,input:inputs[0]||null,evidence,sent:false};
    });
  }
  function download(id,versionId,res){const v=getVersion(id,versionId);attachment(res,v.name,v.bytes);}
  function downloadDraft(id,fileId,res){store.withDb(db=>{project(db,id,false);const f=record(db,id,fileId);attachment(res,f.name,fs.readFileSync(workPath(store.activeRoot(),f)));});}
  function saveReview(id,result){
    if(result.input)getVersion(id,result.input.id);
    return save(id,{name:'审阅-'+result.id+'.json',kind:'审阅报告',source:'人工保存审阅结果',reviewSource:result.input?.id,citedFiles:(result.citations||[]).map(c=>c.file).filter(Boolean),info:{state:'pending',standard_version:result.standard}},Buffer.from(JSON.stringify(result,null,2)));
  }
  function saveDictionary(id,bytes,sha){
    const name='脱敏字典-'+sha.slice(0,12)+'.xlsx',prior=list(id).files.find(f=>f.kind==='数据字典'&&f.name===name);
    if(prior&&prior.versions[0]?.intake_sha!==sha)throw Error('已有不同来源的同名文件。');
    return save(id,{name,kind:'数据字典',base:prior?.versions[0]?.id,source:'本地人工脱敏',info:{intake_sha:sha,state:'pending'}},bytes);
  }
  function saveChat(id,{resultId,model,refs},input){
    const name=filename(input.name),ext=path.extname(name).toLowerCase();
    if(!['.md','.txt','.docx'].includes(ext)||typeof input.content!=='string'||!input.content.trim()||input.content.length>32000)throw Error('请填写有效的结果名称和正文。');
    const content=input.content;
    const escape=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
    if(/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(content))throw Error('正文含不可保存的控制字符。');
    const bytes=ext!=='.docx'?Buffer.from(content):Buffer.from(zipSync({
      '[Content_Types].xml':Buffer.from('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'),
      '_rels/.rels':Buffer.from('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'),
      'word/document.xml':Buffer.from('<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'+content.split(/\r\n?|\n/).map(s=>'<w:p><w:r><w:t xml:space="preserve">'+escape(s)+'</w:t></w:r></w:p>').join('')+'<w:sectPr/></w:body></w:document>')
    },{mtime:new Date(2000,0,1)}));
    const prior=list(id).files.flatMap(f=>f.versions.filter(v=>v.chat_result===resultId).map(v=>({name:f.name,fileId:f.id,...v})))[0];
    if(prior){if(prior.name!==name||prior.sha!==hash(bytes))throw Error('这份结果已经保存，请在文件树中查看。');return prior;}
    for(const ref of refs){const v=getVersion(id,ref);if(['invalid','archived'].includes(v.info.state))throw Error('引用文件已失效，请重新核对。');}
    if(list(id).files.some(f=>f.kind==='项目报告'&&f.name.toLowerCase()===name.toLowerCase()))throw Error('项目中已有同名结果，请换一个文件名。');
    return save(id,{name,kind:'项目报告',source:'AI 对话 · 人工确认',chatSources:refs,info:{chat_result:resultId,model,state:'pending'}},bytes);
  }
  function saveForm(id,name,bytes,templateSha){
    const prior=list(id).files.find(f=>f.kind==='其他资料'&&f.name===name);
    if(prior&&prior.versions[0]?.template_sha!==templateSha)throw Error('项目中已有不同来源的同名文件。');
    return save(id,{name,kind:'其他资料',base:prior?.versions[0]?.id,source:'节点附件预填',info:{template_sha:templateSha}},bytes);
  }
  return {list,getVersion,storeParsedRun,saveChat,saveDictionary,saveForm,upload,edit,commit,fromRun,download,downloadDraft,mark,lineage,reviewContext,saveReview};
}
