import {createHash,randomUUID} from 'node:crypto';
import {multipart} from './files.js';
import {hasTable,text} from './ledger.js';
import {extractKnowledge,zones} from './knowledge-adapters.js';

function setup(db){
  db.exec("CREATE TABLE IF NOT EXISTS kb_batch_items(batch TEXT,file TEXT,revision TEXT DEFAULT '',owned INTEGER NOT NULL,PRIMARY KEY(batch,file)); CREATE TABLE IF NOT EXISTS kb_used(file TEXT PRIMARY KEY)");
}
export function knowledgeBatch(store,kb,index){
  async function fileAction(req,commit){
    const root=store.activeRoot(),form=await multipart(req),file=form.get('file');
    if(!file?.size||file.size>32*1024*1024)throw Error('请选择 32 MB 以内的非空文件。');
    const name=text(file.name,200),project=text(form.get('project'),64,false),version=text(form.get('version'),64,false),batch=form.get('batch');
    if(!/^[a-f0-9-]{36}$/i.test(batch)||/[\\/\x00-\x1f]/.test(name))throw Error('批次或文件名无效。');
    const bytes=Buffer.from(await file.arrayBuffer()),sha=createHash('sha256').update(bytes).digest('hex');
    if(root!==store.activeRoot())throw Error('数据目录已切换。');
    let count=0,note='',metadata=null;
    try{const result=extractKnowledge({name,bytes,kind:'其他',version});count=result.entries.length;
      const adapter=result.suggestion.adapter||'历史案例';
      metadata={...result.suggestion,adapter,zone:zones[adapter],version:version||result.suggestion.version};}
    catch(e){note=e.message;}
    const kind=form.get('kind')||({SOP:'SOP',CDISC:'标准',CT:'标准',DS:'DS',ECS:'ECS'})[metadata?.adapter]||'其他';
    if(!['DS','ECS','方案','SOP','标准','其他'].includes(kind))throw Error('资料类型无效。');
    const all=kb.list().filter(f=>f.project_id===project);
    const existing=all.find(f=>f.sha===sha&&f.version===version);
    const conflict=all.some(f=>f.name===name&&f.sha!==sha);
    const preview={name,sha,kind,version,project,metadata,count,note,existing:existing?.id||'',conflict};
    if(!commit)return preview;
    if(form.get('approved')!=='yes'||form.get('sha')!==sha)throw Error('请先核对此文件的预览。');
    const chosenIndex=form.get('index')==='yes';
    let meta=null;
    if(chosenIndex){meta=JSON.parse(form.get('metadata')||'null');if(!metadata||!meta)throw Error('该资料无可确认的索引。');}
    const id=store.withDb(db=>{
      if(project&&!db.prepare('SELECT 1 FROM projects WHERE id=?').get(project))throw Error('项目不存在。');
      db.exec('BEGIN IMMEDIATE');try{
        setup(db);kb.setup(db);
        const dup=db.prepare('SELECT id FROM library_files WHERE sha=? AND project_id=? AND version=? ORDER BY rowid LIMIT 1').get(sha,project,version);
        const id=dup?.id||randomUUID();
        if(!dup)db.prepare('INSERT INTO library_files VALUES(?,?,?,?,?,?,?,?,?)').run(id,name,kind,version,project,file.size,sha,new Date().toISOString(),bytes);
        db.prepare('INSERT OR IGNORE INTO kb_batch_items(batch,file,owned) VALUES(?,?,?)').run(batch,id,dup?0:1);
        db.exec('COMMIT');return id;
      }catch(e){db.exec('ROLLBACK');throw e;}
    },false);
    let indexed=0;
    if(chosenIndex){
      const prior=index.preview(id);
      if(!prior.enabled){const own=store.withDb(db=>db.prepare('SELECT owned FROM kb_batch_items WHERE batch=? AND file=?').get(batch,id).owned);
        if(own){const out=index.confirm(id,{checked:true,base:prior.revision,sha,metadata:meta},batch);indexed=out.count;}}
      else indexed=prior.count;
    }
    const read=kb.bytes(id,project);
    if(createHash('sha256').update(read).digest('hex')!==sha)throw Error('原件回读指纹不符。');
    return {id,indexed,readable:true,existing:!!existing,conflict};
  }
  function history(project){return store.withDb(db=>hasTable(db,'kb_batch_items')?db.prepare('SELECT b.batch,count(*) AS files,sum(b.owned) AS added,max(f.created_at) AS at FROM kb_batch_items b JOIN library_files f ON f.id=b.file WHERE f.project_id=? GROUP BY b.batch ORDER BY max(b.rowid) DESC LIMIT 30').all(project||''):[]);}
  function undo({batch,project=''}){
    if(typeof batch!=='string')throw Error('批次无效。');
    return store.withDb(db=>{
      if(!hasTable(db,'kb_batch_items'))return {removed:0,protected:0};
      let removed=0,protectedCount=0;db.exec('BEGIN IMMEDIATE');try{
        for(const item of db.prepare('SELECT b.* FROM kb_batch_items b JOIN library_files f ON f.id=b.file WHERE b.batch=? AND b.owned=1 AND f.project_id=?').all(batch,project)){
          const f=item.file,other=db.prepare('SELECT 1 FROM kb_batch_items WHERE file=? AND batch<>?').get(f,batch);
          const used=db.prepare('SELECT 1 FROM kb_used WHERE file=?').get(f);
          const revisions=hasTable(db,'kb_revisions')?db.prepare('SELECT id FROM kb_revisions WHERE file_id=?').all(f):[];
          if(other||used||revisions.some(r=>r.id!==item.revision)){protectedCount++;continue;}
          for(const {id} of revisions){
            for(const e of db.prepare('SELECT rowid,id FROM kb_entries WHERE revision=?').all(id)){
              db.prepare('DELETE FROM kb_links WHERE entry=?').run(e.id);db.prepare('DELETE FROM kb_search WHERE rowid=?').run(e.rowid);
            }
            db.prepare('DELETE FROM kb_entries WHERE revision=?').run(id);db.prepare('DELETE FROM kb_revisions WHERE id=?').run(id);
          }
          if(revisions.length)db.prepare('DELETE FROM kb_active WHERE file_id=?').run(f);
          db.prepare('DELETE FROM kb_batch_items WHERE batch=? AND file=?').run(batch,f);db.prepare('DELETE FROM library_files WHERE id=?').run(f);removed++;
        }db.exec('COMMIT');return {removed,protected:protectedCount};
      }catch(e){db.exec('ROLLBACK');throw e;}
    },false);
  }
  return {fileAction,undo,history};
}
