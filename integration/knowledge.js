import {createHash} from 'node:crypto';
import {date,hasTable,text} from './ledger.js';
import {zones,extractKnowledge} from './knowledge-adapters.js';

const edition='1';
const trustLevels=['官方标准','已确认 SOP','已确认项目规范','已确认规则','历史参考','AI 建议'];
const statuses=['现行','历史','待确认'];
function prepare(db){
  db.exec("CREATE TABLE IF NOT EXISTS kb_links(entry TEXT NOT NULL,term TEXT NOT NULL,PRIMARY KEY(entry,term)); CREATE INDEX IF NOT EXISTS kb_by_term ON kb_links(term)");
  db.exec("CREATE TABLE IF NOT EXISTS kb_revisions(id TEXT PRIMARY KEY,file_id TEXT NOT NULL,meta TEXT NOT NULL,created TEXT NOT NULL); CREATE INDEX IF NOT EXISTS kb_owner ON kb_revisions(file_id); CREATE TABLE IF NOT EXISTS kb_active(file_id TEXT PRIMARY KEY,revision TEXT NOT NULL,enabled INTEGER NOT NULL); CREATE TABLE IF NOT EXISTS kb_entries(id TEXT PRIMARY KEY,revision TEXT NOT NULL,locator TEXT NOT NULL,fields TEXT NOT NULL,body TEXT NOT NULL); CREATE INDEX IF NOT EXISTS kb_parts ON kb_entries(revision); CREATE VIRTUAL TABLE IF NOT EXISTS kb_search USING fts5(body,tokenize='trigram')");
}
function current(db,id){
  if(!hasTable(db,'kb_active'))return null;
  return db.prepare('SELECT a.revision,a.enabled,r.meta FROM kb_active a JOIN kb_revisions r ON r.id=a.revision WHERE a.file_id=?').get(id);
}
function original(db,id){
  const f=hasTable(db,'library_files')&&db.prepare('SELECT * FROM library_files WHERE id=?').get(id);
  if(!f)throw Error('资料不存在。');
  if(createHash('sha256').update(f.bytes).digest('hex')!==f.sha)throw Error('资料指纹不一致。');
  return f;
}
function metadata(input){
  if(!Object.hasOwn(zones,input.adapter)||!Object.values(zones).includes(input.zone)||!trustLevels.includes(input.trust)||!statuses.includes(input.status))throw Error('请核对类型、分区、可信等级及状态。');
  if(input.status==='待确认')throw Error('请先确认资料适用状态。');
  if(input.trust==='官方标准'&&!['CDISC','CT'].includes(input.adapter)||input.trust==='已确认 SOP'&&input.adapter!=='SOP')throw Error('可信等级与适配器类型不一致。');
  return {adapter:input.adapter,zone:input.zone,title:text(input.title,160),source:text(input.source,240),version:text(input.version,64),
    effective:date(input.effective),scope:text(input.scope,240),standard:text(input.standard,64,false),profile:text(input.profile,64,false),status:input.status,trust:input.trust};
}
const coreSelect="SELECT e.id,e.locator,e.fields,e.body,r.id AS revision,r.meta,f.id AS file,f.name,f.sha,f.project_id,f.created_at,a.revision AS active,a.enabled FROM kb_entries e JOIN kb_revisions r ON r.id=e.revision JOIN library_files f ON f.id=r.file_id JOIN kb_active a ON a.file_id=f.id ";
function citation(row){
  const m=JSON.parse(row.meta);return {...m,id:row.id,revision:row.revision,indexVersion:edition,locator:row.locator,fields:JSON.parse(row.fields),body:row.body,
    file:row.file,name:row.name,sha:row.sha,project:row.project_id,imported:row.created_at,active:row.revision===row.active&&!!row.enabled,inferred:m.trust==='AI 建议'};
}
function visibleProject(db,id){
  if(id&&!db.prepare('SELECT 1 FROM projects WHERE id=?').get(id))throw Error('项目不存在。');
}
export function knowledge(store){
  function preview(id){
    return store.withDb(db=>{
      const f=original(db,id),{suggestion,entries}=extractKnowledge(f),rev=current(db,id);
      return {id,sha:f.sha,revision:rev?.revision||'',enabled:!!rev?.enabled,options:{zones,trustLevels,statuses},
        metadata:rev?JSON.parse(rev.meta):{...suggestion,zone:zones[suggestion.adapter]||'历史项目'},count:entries.length,sample:entries.slice(0,12)};
    });
  }
  function confirm(id,input,batch=null){
    if(input.checked!==true)throw Error('请先核对资料来源与可索引范围。');
    const meta=metadata(input.metadata||{});
    return store.withDb(db=>{
      const f=original(db,id);if(input.sha!==f.sha)throw Error('资料指纹已变，请重新预览。');
      const {entries}=extractKnowledge(f);
      const revision=createHash('sha256').update(JSON.stringify([edition,id,f.sha,meta])).digest('hex');
      db.exec('BEGIN IMMEDIATE');
      try{
        prepare(db);const old=current(db,id);
        if((old?.revision||'')!==input.base)throw Error('索引版本已变，请重新预览。');
        if(!db.prepare('SELECT 1 FROM kb_revisions WHERE id=?').get(revision)){
          db.prepare('INSERT INTO kb_revisions VALUES(?,?,?,?)').run(revision,id,JSON.stringify(meta),new Date().toISOString());
          const insert=db.prepare('INSERT INTO kb_entries VALUES(?,?,?,?,?)'),search=db.prepare('INSERT INTO kb_search(rowid,body) VALUES(?,?)');
          const link=db.prepare('INSERT OR IGNORE INTO kb_links VALUES(?,?)');
          entries.forEach((e,i)=>{
            const key=revision+'.'+(i+1),row=insert.run(key,revision,e.locator,JSON.stringify(e.fields),e.body);
            search.run(row.lastInsertRowid,[meta.title,meta.version,e.locator,e.body].join(' '));
            for(const prop of ['variable','variables','source','target','mapping','codelist','oid','rule']){
              for(const term of (e.fields[prop]||'').split(/[\s,，;；./→]+/).filter(v=>v&&v.length<=80))link.run(key,term.toUpperCase());
            }
          });
        }
        db.prepare('INSERT INTO kb_active VALUES(?,?,1) ON CONFLICT(file_id) DO UPDATE SET revision=excluded.revision,enabled=1').run(id,revision);
        if(batch)db.prepare('UPDATE kb_batch_items SET revision=? WHERE batch=? AND file=? AND owned=1').run(revision,batch,id);
        else if(hasTable(db,'kb_used'))db.prepare('INSERT OR IGNORE INTO kb_used VALUES(?)').run(id);
        db.exec('COMMIT');
      }catch(e){db.exec('ROLLBACK');throw e;}
      return {revision,count:entries.length};
    },false);
  }
  function invalidate(id,base){
    return store.withDb(db=>{
      const rev=current(db,id);if(!rev||rev.revision!==base)throw Error('索引版本已变，请刷新。');
      db.prepare('UPDATE kb_active SET enabled=0 WHERE file_id=? AND revision=?').run(id,base);
      return {enabled:false};
    },false);
  }
  function search(input){
    const project=text(input.project,64,false),q=text(input.q,180),zone=text(input.zone,40,false),standard=text(input.standard,64,false);
    const ids=input.files;
    if(ids!==undefined&&(!Array.isArray(ids)||ids.length>24||ids.some(id=>typeof id!=='string')))throw Error('参考文件范围无效。');
    return store.withDb(db=>{
      visibleProject(db,project);
      if(!hasTable(db,'kb_entries')||ids?.length===0)return [];
      const filter=["a.enabled=1","a.revision=r.id","(f.project_id='' OR f.project_id=?)"],args=[project];
      if(zone){filter.push("json_extract(r.meta,'$.zone')=?");args.push(zone);}
      if(standard){filter.push("json_extract(r.meta,'$.standard')=?");args.push(standard);}
      if(ids){filter.push('f.id IN ('+ids.map(()=>'?').join(',')+')');args.push(...ids);}
      const long=[...q].length>=3;
      filter.push(long?'e.rowid IN (SELECT rowid FROM kb_search WHERE kb_search MATCH ?)':"instr(lower(e.body||' '||e.locator||' '||json_extract(r.meta,'$.title')),lower(?))>0");
      args.push(long?'"'+q.replaceAll('"','""')+'"':q);
      const rank="CASE WHEN json_extract(r.meta,'$.trust')='AI 建议' THEN 5 WHEN json_extract(r.meta,'$.status')='历史' OR json_extract(r.meta,'$.trust')='历史参考' THEN 4 WHEN f.project_id<>'' AND json_extract(r.meta,'$.trust')='已确认项目规范' THEN 1 WHEN json_extract(r.meta,'$.trust') IN ('官方标准','已确认 SOP') THEN 2 ELSE 3 END";
      const rows=db.prepare(coreSelect+' WHERE '+filter.join(' AND ')+' ORDER BY '+rank+',f.created_at DESC,e.rowid LIMIT 80').all(...args);
      const conflicts=db.prepare("SELECT f.id,f.name,r.meta FROM kb_active a JOIN kb_revisions r ON r.id=a.revision JOIN library_files f ON f.id=a.file_id WHERE a.enabled=1 AND (f.project_id='' OR f.project_id=?) AND json_extract(r.meta,'$.title')=? AND json_extract(r.meta,'$.adapter')=? AND json_extract(r.meta,'$.version')<>? AND json_extract(r.meta,'$.status')='现行'");
      const found=new Map();
      return rows.map(row=>{const c=citation(row),key=JSON.stringify([c.title,c.adapter,c.version]);
        if(!found.has(key))found.set(key,conflicts.all(project,c.title,c.adapter,c.version).map(v=>({file:v.id,version:JSON.parse(v.meta).version})));
        return {...c,conflicts:c.status==='现行'?found.get(key):[]};});
    });
  }
  function cite(input){
    const project=text(input.project,64,false),id=text(input.id,90);
    return store.withDb(db=>{visibleProject(db,project);
      const row=hasTable(db,'kb_entries')&&db.prepare(coreSelect+" WHERE e.id=? AND (f.project_id='' OR f.project_id=?)").get(id,project);
      if(!row)throw Error('在所选项目范围内找不到引用。');
      const related=db.prepare("SELECT DISTINCT e.id,e.locator,f.name FROM kb_links x JOIN kb_links y ON x.term=y.term JOIN kb_entries e ON e.id=y.entry JOIN kb_revisions r ON r.id=e.revision JOIN library_files f ON f.id=r.file_id JOIN kb_active a ON a.file_id=f.id AND a.revision=r.id WHERE x.entry=? AND y.entry<>? AND a.enabled=1 AND (f.project_id='' OR f.project_id=?) ORDER BY e.id LIMIT 30").all(id,id,project);
      return {...citation(row),related};
    });
  }
  function sources(project,file,standard=''){
    return store.withDb(db=>{
      if(!hasTable(db,'kb_entries'))return [];
      return db.prepare(coreSelect+" WHERE f.id=? AND (f.project_id='' OR f.project_id=?) AND a.enabled=1 AND a.revision=r.id AND (?='' OR json_extract(r.meta,'$.standard')='' OR json_extract(r.meta,'$.standard')=?) ORDER BY e.rowid LIMIT 4").all(file,project,standard,standard).map(citation);
    });
  }
  return {preview,confirm,invalidate,search,cite,sources};
}

