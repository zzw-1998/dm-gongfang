import {projectLabel} from './overview-data.js';
import React,{useEffect,useRef,useState} from 'react';
import {Icon} from './icon.jsx';
import {useUiFeedback} from './ui-feedback.jsx';

export function IndexEditor({api,file,onClose,onUpdate}){
  const {toast}=useUiFeedback();
  const dialogRef=useRef(null);
  const [preview,show]=useState(null),[meta,edit]=useState(null),[checked,check]=useState(false),[error,fail]=useState(''),[busy,wait]=useState(false);
  const base='library/'+file.id+'/';
  useEffect(()=>{dialogRef.current?.showModal();},[]);
  useEffect(()=>{let live=true;api(base+'preview',{}).then(p=>{if(live){show(p);edit(p.metadata);}}).catch(e=>{if(live)fail(e.message);});return()=>{live=false;};},[api,base]);
  function dismiss(){dialogRef.current?.close();onClose();}
  function field(key,value){edit(m=>({...m,[key]:value,...(key==='adapter'?{zone:preview.options.zones[value]}:{})}));check(false);}
  async function save(e){
    e.preventDefault();fail('');wait(true);
    try{const r=await api(base+'confirm',{base:preview.revision,sha:preview.sha,metadata:meta,checked});toast('已确认资料索引');onUpdate('已建立 '+r.count+' 条索引。');onClose();}
    catch(ex){fail(ex.message);}finally{wait(false);}
  }
  async function disable(){wait(true);try{await api(base+'invalidate',{base:preview.revision});onUpdate('已停用此索引。');onClose();}catch(e){fail(e.message);}finally{wait(false);}}
  return <dialog ref={dialogRef} className="index-dialog glass-layer" aria-label="资料索引" onCancel={e=>{e.preventDefault();if(!busy)dismiss();}}>
    <form onSubmit={save}>
      <div className="section-head"><div className="index-dialog-title"><h3>{file.name}</h3>{file.kind&&<span className="doc-kind-badge">{file.kind}</span>}</div><button type="button" className="icon-button" aria-label="关闭" onClick={dismiss} disabled={busy}><Icon name="close"/></button></div>
      <div className="index-dialog-body stack">
        {error&&<p className="error" role="alert">{error}</p>}
        {!meta&&!error&&<p role="status">正在读取索引…</p>}
        {meta&&<><div className="form-grid">
          {[['adapter','资料类型',Object.keys(preview.options.zones)],['zone','知识分区',[...new Set(Object.values(preview.options.zones))]],['trust','可信等级',preview.options.trustLevels],['status','适用状态',preview.options.statuses]].map(([k,label,values])=><label key={k}>{label}<select aria-label={label} required value={meta[k]} onChange={e=>field(k,e.target.value)}><option value="">选择</option>{values.map(v=><option key={v}>{v}</option>)}</select></label>)}
          {[['title','标题'],['source','资料来源'],['version','资料版本'],['scope','适用范围'],['effective','生效日期'],['standard','标准版本'],['profile','模板版本']].map(([k,label])=><label key={k}>{label}<input required={['title','source','version','scope'].includes(k)} value={meta[k]} onChange={e=>field(k,e.target.value)} placeholder={k==='effective'?'YYYY-MM-DD':undefined}/></label>)}
        </div><details><summary>条目预览（共 {preview.count} 条）</summary><ul>{preview.sample.map((e,i)=><li key={i}><strong>{e.locator}</strong><p>{e.body}</p></li>)}</ul></details>
        <label className="approval-check"><input type="checkbox" checked={checked} onChange={e=>check(e.target.checked)}/>已核对分类、来源及可索引内容</label></>}
      </div>
      <div className="dialog-actions">
        <button type="button" className="button secondary" onClick={dismiss} disabled={busy}>取消</button>
        {preview?.enabled&&<button className="button secondary" type="button" disabled={busy} onClick={disable}>停用索引</button>}
        <button className="button primary" disabled={busy||!checked||!meta}>{preview?.revision?'确认并重建索引':'确认并建立索引'}</button>
      </div>
    </form>
  </dialog>;
}
export function KnowledgeSearch({api,projects,projectId,revision}){
  const [q,setQ]=useState(''),[project,choose]=useState(projectId),[rows,set]=useState(null),[error,fail]=useState(''),[selected,select]=useState(null);
  useEffect(()=>{set(null);select(null);choose(projectId);},[revision,projectId]);
  async function search(e){e.preventDefault();fail('');select(null);try{set(await api('knowledge/search',{q,project}));}catch(ex){fail(ex.message);set(null);}}
  async function locate(row){try{select(await api('knowledge/cite',{id:row.id,project}));}catch(e){fail(e.message);}}
  return <section className="stack"><h3>检索知识条目</h3><form onSubmit={search} className="form-grid">
    <label>字段、规则或原文<input required maxLength={180} value={q} onChange={e=>{setQ(e.target.value);set(null);select(null);}}/></label>
    {!projectId&&<label>检索范围<select aria-label="检索范围" value={project} onChange={e=>{choose(e.target.value);set(null);select(null);}}><option value="">通用资料</option>{projects.map(p=><option key={p.id} value={p.id}>{projectLabel(p)}及通用资料</option>)}</select></label>}
    <button className="button secondary">检索</button></form>
    {error&&<p role="alert" className="error">{error}</p>}{rows&&(!rows.length?<div className="quiet-empty" role="status"><span className="quiet-mark"><Icon name="search" size={20}/></span><p>没有匹配的已确认索引。</p></div>:<ul className="list">{rows.map(r=><li key={r.id}><strong>{r.title} · {r.version}</strong><p>{r.locator} · {r.body}</p><small>{[r.zone,r.status,r.trust,r.scope].join(' · ')}</small>
      {!!r.conflicts.length&&<p>存在其他现行版本：{r.conflicts.map(c=>c.version).join('、')}</p>}
      <button className="text-link" onClick={()=>locate(r)}>查看来源</button></li>)}</ul>)}
    {selected&&<section className="card stack" aria-label="出处"><h4>{selected.name} · {selected.version}</h4><p>{selected.source} · {selected.locator}</p><p>{selected.body}</p>
      <small>引用编号 {selected.id}</small><a className="text-link" href={'/api/library/'+selected.file+'/file'} download>下载来源文件</a>
      {!!selected.related.length&&<details><summary>关联字段与规则</summary>{selected.related.map(r=><p key={r.id}><button className="text-link" onClick={()=>locate(r)}>{r.name} · {r.locator}</button></p>)}</details>}</section>}</section>;
}

