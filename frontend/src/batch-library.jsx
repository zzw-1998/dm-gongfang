import React,{useEffect,useState} from 'react';
import {FileDropField,useUiFeedback} from './ui-feedback.jsx';

export function BatchLibrary({api,project,onDone}){
  const [rows,setRows]=useState([]),[version,setVersion]=useState(''),[scope,setScope]=useState(''),[busy,wait]=useState(false),[batch,setBatch]=useState(''),[message,note]=useState('');
  const [history,setHistory]=useState([]),[resume,setResume]=useState('');
  const {confirm}=useUiFeedback();
  const refresh=()=>api('library/batch/history',{project}).then(setHistory);
  useEffect(()=>{refresh().catch(e=>note(e.message));},[api,project]);
  async function process(files){
    if(!files.length)return;const id=resume||crypto.randomUUID();setBatch(id);note('');wait(true);setRows([]);
    for(const file of files){let row={file};try{
      const f=new FormData();f.set('file',file,file.name);f.set('project',project);f.set('version',version);f.set('batch',id);
      const p=await api('library/batch/preview',f);row={...row,...p,checked:true,index:false};
    }catch(e){row.error=e.message;}setRows(old=>[...old,row]);}wait(false);
  }
  function update(i,change){setRows(old=>old.map((r,j)=>i===j?{...r,...change}:r));}
  async function submit(){
    wait(true);note('');
    try{for(const [i,r] of rows.entries()){
      if(!r.checked||r.done||!r.sha)continue;
      const f=new FormData();Object.entries({batch,project,kind:r.kind,version:r.version,sha:r.sha,approved:'yes',index:r.index?'yes':'no'}).forEach(([k,v])=>f.set(k,v));f.set('file',r.file,r.file.name);
      if(r.index)f.set('metadata',JSON.stringify({...r.metadata,source:r.file.name,scope,version:r.version,status:r.status||'历史',trust:r.trust||'历史参考'}));
      try{const out=await api('library/batch/commit',f);update(i,{done:true,error:'',out});}catch(e){update(i,{error:e.message});}
    }await onDone();await refresh();}finally{wait(false);}
  }
  return <section className="stack"><h3>批量导入</h3><fieldset className="stack" disabled={busy}>
    {!!history.length&&<label>批次<select value={resume} onChange={e=>{setResume(e.target.value);setBatch(e.target.value);setRows([]);}}><option value="">新批次</option>{history.map(h=><option key={h.batch} value={h.batch}>{h.at?.slice(0,10)} · {h.batch.slice(0,8)} · {h.files} 份</option>)}</select></label>}
    <label>资料版本<input value={version} onChange={e=>{setVersion(e.target.value);setRows([]);}} maxLength={64}/></label>
    <div className="form-grid"><FileDropField label="选择多个文件" multiple onFiles={process}/>
    <FileDropField label="选择文件夹" directory onFiles={process}/></div>
    {!!rows.length&&<><label>索引适用范围<input maxLength={240} value={scope} onChange={e=>setScope(e.target.value)}/></label><small>新索引默认按历史参考登记，可逐份核对分类、状态和可信等级。</small>
      {rows.map((r,i)=><div className="stack" key={i}><label className="approval-check"><input type="checkbox" disabled={r.done||!r.sha} checked={!!r.checked} onChange={e=>update(i,{checked:e.target.checked})}/>{r.file.name}</label>
      <small>{r.done?'已登记 · 原件可回读 · 已索引 '+r.out.indexed+' 条':[r.kind,r.version,r.existing?'指纹重复':'',r.conflict?'同名不同内容，将保留两个版本':'',r.count?'可索引 '+r.count+' 条':r.note].filter(Boolean).join(' · ')}</small>
      {!!r.sha&&!r.done&&<details><summary>调整分类与索引</summary><div className="form-grid">
        <label>资料分类<select value={r.kind} onChange={e=>update(i,{kind:e.target.value})}>{['DS','ECS','SOP','标准','方案','其他'].map(v=><option key={v}>{v}</option>)}</select></label>
        {r.metadata&&<><label>索引分区与类型<select value={r.metadata.adapter} onChange={e=>{const zones={CDISC:'CDISC 标准',CT:'CDISC 标准',SOP:'SOP 与规范',DS:'历史项目',ECS:'质量与规则',FMEA:'质量与规则',历史案例:'历史项目',模板:'模板与映射'};update(i,{metadata:{...r.metadata,adapter:e.target.value,zone:zones[e.target.value]}});}}>{['CDISC','CT','SOP','DS','ECS','FMEA','历史案例','模板'].map(v=><option key={v}>{v}</option>)}</select></label>
        <label>状态<select value={r.status||'历史'} onChange={e=>update(i,{status:e.target.value})}><option>历史</option><option>现行</option></select></label>
        <label>可信等级<select value={r.trust||'历史参考'} onChange={e=>update(i,{trust:e.target.value})}>{['历史参考','已确认 SOP','官方标准','已确认项目规范','已确认规则','AI 建议'].map(v=><option key={v}>{v}</option>)}</select></label></>}
      </div></details>}
      {!!r.count&&!r.done&&<label className="approval-check"><input type="checkbox" checked={!!r.index} disabled={!r.version||!scope.trim()} onChange={e=>update(i,{index:e.target.checked})}/>建立可检索条目</label>}{r.error&&<small role="alert">{r.error}</small>}</div>)}
      <button type="button" className="button primary" disabled={!rows.some(r=>r.checked&&r.sha&&!r.done)} onClick={submit}>确认导入选中项 / 重试未完成项</button>
      </>}
      {(resume||rows.some(r=>r.done||r.error))&&<button type="button" className="text-link" onClick={async()=>{if(!(await confirm({title:'撤销导入',message:'撤销本批新建且未被引用的资料？',danger:true})))return;wait(true);try{const v=await api('library/batch/undo',{batch,project});note('已撤销 '+v.removed+' 份，受保护 '+v.protected+' 份。');setRows([]);setResume('');await refresh();await onDone();}catch(e){note(e.message);}finally{wait(false);}}}>撤销本批导入</button>}
    {busy&&<small role="status">正在逐份处理…</small>}{message&&<p role="status">{message}</p>}</fieldset></section>;
}
