import {createHash,randomUUID} from 'node:crypto';
import {hasTable,text} from './ledger.js';

export async function multipart(req,maxBytes=32*1024*1024){
  const type=req.headers['content-type']||'';
  if(!type.startsWith('multipart/form-data;'))throw Error('请选择本机文件。');
  let size=0;const chunks=[];
  for await(const chunk of req){size+=chunk.length;if(size>maxBytes+65536)throw Error('上传内容超过大小限制。');chunks.push(chunk);}
  try{return await new Response(Buffer.concat(chunks),{headers:{'content-type':type}}).formData();}
  catch{throw Error('上传未完成，请重新选择文件。');}
}
export function attachment(res,name,bytes){
  res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Length':bytes.length,'Cache-Control':'no-store',
    'X-Content-Type-Options':'nosniff','Content-Disposition':"attachment; filename*=UTF-8''"+encodeURIComponent(name).replace(/'/g,'%27')});res.end(bytes);
}
const columns='id,name,kind,version,project_id,size,sha,created_at';
export function library(store){
  function setup(db){db.exec(`CREATE TABLE IF NOT EXISTS library_files(id TEXT PRIMARY KEY,name TEXT,kind TEXT,version TEXT,project_id TEXT,size INTEGER,sha TEXT,created_at TEXT,bytes BLOB,UNIQUE(name,kind,version,project_id,sha))`);}
  function list(){return store.withDb(db=>hasTable(db,'library_files')?db.prepare('SELECT '+columns+' FROM library_files ORDER BY rowid DESC').all():[]);}
  async function upload(req){
    const root=store.activeRoot();
    const form=await multipart(req),file=form.get('file');
    if(!file||typeof file==='string'||!file.size||file.size>32*1024*1024)throw Error('请选择 32 MB 以内的非空文件。');
    const name=text(file.name,200);
    if(/[\\/\x00-\x1f]/.test(name))throw Error('文件名无效。');
    const kind=form.get('kind'),version=text(form.get('version'),64,false),project=text(form.get('project_id'),64,false);
    if(!['DS','ECS','方案','SOP','标准','其他'].includes(kind))throw Error('资料分类无效。');
    const bytes=Buffer.from(await file.arrayBuffer()),sha=createHash('sha256').update(bytes).digest('hex');
    if(store.activeRoot()!==root)throw Error('数据位置已更换，请重新选择资料。');
    store.withDb(db=>{
      if(project&&!db.prepare('SELECT 1 FROM projects WHERE id=?').get(project))throw Error('关联项目不存在。');
      setup(db);
      db.prepare('INSERT INTO library_files VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(name,kind,version,project_id,sha) DO NOTHING')
        .run(randomUUID(),name,kind,version,project,file.size,sha,new Date().toISOString(),bytes);
      if(hasTable(db,'kb_batch_items'))db.prepare('INSERT OR IGNORE INTO kb_used SELECT id FROM library_files WHERE sha=? AND project_id=? AND kind=? AND version=?').run(sha,project,kind,version);
    },false);
    return list();
  }
  function download(id,res){
    const file=store.withDb(db=>hasTable(db,'library_files')&&db.prepare('SELECT name,bytes FROM library_files WHERE id=?').get(id));
    if(!file)throw Error('未找到资料。');attachment(res,file.name,file.bytes);
  }
  function bytes(id,project){return store.withDb(db=>{const file=hasTable(db,'library_files')&&db.prepare("SELECT bytes FROM library_files WHERE id=? AND (project_id='' OR project_id=?)").get(id||'',project);if(!file)throw Error('请选择空白模板。');return Buffer.from(file.bytes);});}
  return {setup,list,upload,download,bytes};
}
