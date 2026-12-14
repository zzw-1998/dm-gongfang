import fs from 'node:fs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {multipart} from './files.js';
import {inspectSource} from './clinical-policy.js';
import {archiveEntries} from './plugin-archive.js';
import {zipSync} from './knowledge-codecs.js';

export function mappingDictionary(store,project,input){
  const p=store.state().projects.find(v=>v.id===project);if(!p||input&&p.status==='archived')throw Error('项目不可用。');
  const key='clinical.aliases.'+project;
  if(!input)return store.records(key).find(v=>v.project===project)?.entries||[];
  const rows=input.entries;if(input.confirm!==true||!Array.isArray(rows)||rows.length>150||rows.some(r=>!r||typeof r.term!=='string'||typeof r.placeholder!=='string'||!r.term.trim()||r.term.length>160||!r.placeholder.trim()||r.placeholder.length>100||r.term===r.placeholder||/[\r\n]/.test(r.term+r.placeholder))||new Set(rows.map(r=>r.term)).size!==rows.length)throw Error('请核对词典的原词、占位符与重复项。');
  store.updateRecord(key,()=>({project,entries:rows.map(r=>({term:r.term.trim(),placeholder:r.placeholder.trim()}))}));return rows;
}
const execute=promisify(execFile),script=fileURLToPath(new URL('crf-intake.py',import.meta.url));
export async function crfIntake(store,workspace,catalog,project,action,req){
  const root=store.activeRoot(),f=await multipart(req,12*1024*1024),file=f.get('file');
  const ext=path.extname(file?.name||'').toLowerCase();
  if(!file?.size||file.size>12*1024*1024||!['.docx','.pdf'].includes(ext))throw Error('请选择 12 MB 以内的 Word 或 PDF 空白 CRF。');
  const bytes=Buffer.from(await file.arrayBuffer());
  if(root!==store.activeRoot()||!store.state().projects.some(p=>p.id===project&&p.status!=='archived'))throw Error('项目或数据根已变更。');
  const terms=String(f.get('terms')||'').split(/[\r\n]+/).map(s=>s.trim()).filter(Boolean);
  if(terms.length>150||terms.some(v=>v.length>160))throw Error('补充词超出范围。');
  const sha=createHash('sha256').update(bytes).update(JSON.stringify([project,terms])).digest('hex');
  if(action==='export'&&f.get('digest')!==sha)throw Error('原件或本地词典已变化，请重新预检。');
  const review=action==='export'?JSON.parse(f.get('review')||'null'):null;
  const result=await catalog.withCrf(async(lease,stage)=>{
    const python=lease.runtimes.python;if(!python)throw Error('CRF 组件需要安装其声明的 Python 依赖。');
    fs.writeFileSync(path.join(stage.work,'intake'+ext),bytes,{flag:'wx'});
    fs.writeFileSync(path.join(stage.work,'request.json'),JSON.stringify({ext,action,terms,review}));
    try{await execute(python,['-I','-B','-X','utf8',script,lease.folder],{cwd:stage.work,timeout:120000,maxBuffer:8192,windowsHide:true,
      env:Object.fromEntries([...['SystemRoot','WINDIR','PATH'].filter(k=>process.env[k]).map(k=>[k,process.env[k]]),['TEMP',stage.work],['TMP',stage.work]])});}
    catch{throw Error('本地 CRF 引擎运行失败，请核对文件格式、Python 依赖及文件规模。');}
    const r=JSON.parse(fs.readFileSync(path.join(stage.work,'result.json'),'utf8'));
    if(r.error)throw Error(r.error);
    if(action==='export'&&!r.blocked){
      if(r.unmatched.length)throw Error('存在未匹配的人工词条，请重新核对。');
      const parts=archiveEntries(fs.readFileSync(path.join(stage.work,'dictionary.xlsx'))),out={};
      for(const [k,read] of parts){
        const b=read();out[k]=k==='docProps/core.xml'?Buffer.from(b.toString('utf8').replace(/<(dc:creator|cp:lastModifiedBy)\b[^>]*>[^<]*<\/\1>/g,'')):b;
      }
      r.bytes=Buffer.from(zipSync(out));
    }
    return r;
  });
  if(root!==store.activeRoot())throw Error('项目数据根已切换。');
  const issues=inspectSource({name:file.name,bytes});
  if(action==='preview'||result.blocked)return {...result,digest:sha,sourceIssues:issues};
  const remaining=inspectSource({name:'dictionary.xlsx',bytes:result.bytes});
  if(remaining.length)throw Error('导出字典复扫待处理 · '+remaining.join(' / '));
  return workspace.saveDictionary(project,result.bytes,sha);
}
