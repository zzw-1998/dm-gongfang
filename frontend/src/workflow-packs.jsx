import React,{useEffect,useState} from 'react';
import {Icon} from './icon.jsx';
import {FileDropField,useUiFeedback} from './ui-feedback.jsx';

export function PresetFields({api,value,onChange,existing=false}){
  const [packs,set]=useState([]),[error,fail]=useState('');
  useEffect(()=>{let live=true;api('workflow-packs').then(v=>{if(live)set(v.filter(p=>p.enabled));}).catch(e=>{if(live)fail(e.message);});return()=>{live=false;};},[api]);
  const pack=packs.find(p=>p.id===value.preset);
  const current=pack?.id||(value.preset==='basic'?'basic':'');
  function choose(id){const p=packs.find(v=>v.id===id);onChange(p?{preset:p.id,presetVersion:p.version,selected:p.rows.map((_,i)=>i)}:existing&&id==='basic'?{preset:'basic',presetVersion:'1'}:{});}
  const options=[{id:existing?'basic':'',name:'通用四节点',hint:'不使用预设'},...packs.map(p=>({id:p.id,name:p.name,hint:'流程预设'}))];
  return <div className="stack preset-fields"><div className="preset-grid" role="radiogroup" aria-label="项目流程类型">{options.map(item=><button type="button" role="radio" aria-checked={current===item.id} className={'preset-card'+(current===item.id?' is-on':'')} key={item.name} onClick={()=>choose(item.id)}><strong>{item.name}</strong><small>{item.hint}</small></button>)}</div>
    {pack&&<details key={pack.id}><summary>选择任务步骤（{value.selected.length} / {pack.rows.length}）</summary>
      {[...new Set(pack.rows.map(r=>r.node))].map(node=><fieldset key={node}><legend>{node}</legend>{pack.rows.map((r,i)=>r.node===node&&<label key={i} className="approval-check"><input type="checkbox" checked={value.selected.includes(i)} onChange={e=>onChange({...value,selected:e.target.checked?[...value.selected,i]:value.selected.filter(j=>j!==i)})}/>{r.title}{r.repeatable?' · 可重复':''}</label>)}</fieldset>)}
    </details>}{error&&<small role="alert">{error}</small>}</div>;
}
export function PackCatalog({api}){
  const {confirm}=useUiFeedback();
  const [packs,set]=useState([]),[error,fail]=useState(''),[busy,wait]=useState(false);
  useEffect(()=>{let live=true;api('workflow-packs').then(r=>{if(live)set(r);}).catch(e=>{if(live)fail(e.message);});return()=>{live=false;};},[api]);
  async function act(fn){wait(true);fail('');try{set(await fn());}catch(e){fail(e.message);}finally{wait(false);}}
  function download({format,id,name,version,rows}){
    const href=URL.createObjectURL(new Blob([JSON.stringify({format,id,name,version,rows},null,2)],{type:'application/json'}));
    const link=document.createElement('a');link.href=href;link.download=id+'.workflow.json';link.click();setTimeout(()=>URL.revokeObjectURL(href),1000);
  }
  async function removePack(p){if(!await confirm({title:'移除流程包',message:'确定移除「'+p.name+'」？',danger:true,confirmText:'移除'}))return;await act(()=>api('workflow-packs/remove',{id:p.id}));}
  return <section className="card stack"><h2>任务流程包</h2>{packs.map(p=><details className="desk-details" key={p.id}><summary>{p.name} · {p.rows.length} 项 · {p.enabled?'已启用':'已停用'}{p.source==='file'?' · 文件'+(p.file?' '+p.file:''):''}{p.builtin?' · 内置':''}</summary>
    {p.rows.map(r=><div key={r.node+r.title}><small>{r.node}</small> {r.title}</div>)}
    <div className="switches"><button className="button secondary" disabled={busy} onClick={()=>act(()=>api('workflow-packs/toggle',{id:p.id,enabled:!p.enabled}))}>{p.enabled?'停用':'启用'}</button>
    {!p.builtin&&<button type="button" className="text-link" disabled={busy} onClick={()=>removePack(p)}>移除</button>}
    <button className="text-link" onClick={()=>download(p)}>导出流程包</button></div></details>)}
    <FileDropField label="导入流程包（JSON）" accept=".json" disabled={busy} onFiles={file=>{if(file)act(async()=>{if(file.size>1024*1024)throw Error('流程包大小超过 1 MB。');const pack=JSON.parse(await file.text());return api('workflow-packs/import',{pack});});}}/>
    {error&&<p className="error" role="alert">{error}</p>}</section>;
}
export function PresetTools({api,base,tasks,workflow,applied}){
  const [choice,pick]=useState({}),[name,setName]=useState(''),[message,note]=useState(''),[busy,wait]=useState(false),[rev,refresh]=useState(0);
  async function run(fn){wait(true);note('');try{await fn();}catch(e){note(e.message);}finally{wait(false);}}
  return <details className="desk-details workflow-settings"><summary><span className="chevron"><Icon name="chevron" size={16}/></span>流程预设 · {workflow?.name||'通用四节点'}</summary><fieldset className="stack" disabled={busy}><PresetFields existing key={rev} api={api} value={choice} onChange={pick}/>
    <small>未开始且未调整的流程可以切换。已有进度或自定义任务时，只补充缺少的步骤。</small>
    <button type="button" className="button secondary" disabled={choice.preset!=='basic'&&!choice.selected?.length} onClick={()=>run(async()=>{const r=await api(base+'apply-workflow',choice);await applied();note('已添加 '+r.added+' 项，已有 '+r.skipped+' 项。');})}>套用选中步骤</button>
    <label>另存为个人流程包<input maxLength={80} value={name} onChange={e=>setName(e.target.value)} placeholder="新流程包名称"/></label>
    <button type="button" className="text-link" disabled={!name.trim()||!tasks.some(n=>n.steps.length)} onClick={()=>run(async()=>{
      const rows=tasks.flatMap(n=>n.steps.map(s=>({node:n.title,title:s.title,repeatable:s.repeatable,checks:s.children.map(c=>c.title)})));
      await api('workflow-packs/import',{pack:{format:'dm-workflow-pack-v1',id:'custom-'+crypto.randomUUID(),name:name.trim(),version:'1.0',rows}});
      note('已保存到附加组件，可用于其他项目。');setName('');pick({});refresh(v=>v+1);
    })}>将节点、任务和小步骤保存到附加组件</button>{message&&<p role="status">{message}</p>}</fieldset></details>;
}
export function TaskViews({tasks,mode,onOpen,onToggle,archived,busy}){
  const [phase,filter]=useState(''),[status,choose]=useState('');
  const today=new Date().toLocaleDateString('sv-SE');
  const rows=tasks.flatMap(n=>n.steps.map(s=>({n,s,status:s.actual?'已完成':s.planned&&s.planned<today?'已逾期':'待完成'})));
  const items=rows.filter(r=>(!phase||r.n.id===phase)&&(!status||r.status===status)),states=['待完成','已逾期','已完成'];
  return <div className="stack workflow-view"><div className="switches"><select aria-label="筛选阶段" value={phase} onChange={e=>filter(e.target.value)}><option value="">全部阶段</option>{tasks.map(n=><option key={n.id} value={n.id}>{n.title}</option>)}</select><select aria-label="筛选任务状态" value={status} onChange={e=>choose(e.target.value)}><option value="">全部状态</option>{states.map(v=><option key={v}>{v}</option>)}</select></div>
    {mode==='list'?<div className="workflow-table"><table><thead><tr><th>任务</th><th>阶段</th><th>状态</th><th>计划日期</th><th>完成时间</th></tr></thead><tbody>{items.map(({n,s,status})=><tr key={s.id}><td><button type="button" className="text-link" onClick={()=>onOpen(n,s)}>{s.title}</button></td><td>{n.title}</td><td><label className="approval-check"><input type="checkbox" aria-label={'完成 '+s.title} disabled={archived||busy} checked={!!s.actual} onChange={e=>onToggle(n,s,e.target.checked)}/>{status}</label></td><td>{s.planned||'—'}</td><td>{s.actual?.replace('T',' ')||'—'}</td></tr>)}</tbody></table>{!items.length&&<p>没有匹配的任务。</p>}</div>:
    <div className="task-board">{states.filter(k=>!status||status===k).map(k=><section key={k}><h3>{k} <small>{items.filter(r=>r.status===k).length}</small></h3>{items.filter(r=>r.status===k).map(({n,s})=><button type="button" className="tool-choice" key={s.id} onClick={()=>onOpen(n,s)}><span>{s.title}<small>{n.title} · {s.planned||'未排期'}</small></span></button>)}</section>)}</div>}</div>;
}
