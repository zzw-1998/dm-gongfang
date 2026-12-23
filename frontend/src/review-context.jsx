import React,{useEffect,useState} from 'react';
import {useSafety} from './clinical-safety.jsx';
import {ModelPicker} from './model-picker.jsx';
import {useUiFeedback} from './ui-feedback.jsx';
export const fixedTasks=[['ds','DS 审阅'],['ecs','ECS 审阅'],['crf','CRF 结构审阅'],['mapping','CDASH/SDTM 映射候选'],['fmea','FMEA 风险辅助'],['progress','项目进度简报']];
function ScopePicker({docs,scope,onChange}){
  const [filter,setFilter]=useState('');
  const query=filter.trim().toLowerCase();
  const shown=docs.filter(doc=>!query||[doc.kind,doc.name,doc.version].join(' ').toLowerCase().includes(query));
  function toggle(id){onChange(scope.includes(id)?scope.filter(value=>value!==id):[...scope,id]);}
  return <div className="review-scope">
    <div className="review-scope-head"><span>限制检索资料（可选）</span><span className="count">已选 {scope.length} 份</span>{scope.length>0&&<button type="button" className="text-link" onClick={()=>onChange([])}>清空</button>}</div>
    {docs.length>4&&<input aria-label="筛选资料" placeholder="筛选资料…" value={filter} onChange={e=>setFilter(e.target.value)}/>}
    <div className="review-scope-list" role="group" aria-label="限制检索资料（可选）">{shown.map(doc=><label key={doc.id} className={'review-scope-row'+(scope.includes(doc.id)?' is-on':'')}><input type="checkbox" checked={scope.includes(doc.id)} onChange={()=>toggle(doc.id)}/><span className="doc-kind-badge">{doc.kind}</span><span className="review-scope-name">{doc.name}</span><small>{doc.version}</small></label>)}
      {!shown.length&&<p className="qc-hint">没有匹配的资料</p>}</div>
  </div>;
}
export function ReviewContext({project,tree,api,onReady,initialVersion='',initialKind=''}){
  const {toast}=useUiFeedback();
  const initialTask=({DS:'ds',ECS:'ecs','已脱敏 CRF':'crf','数据字典':'crf',SDTM:'mapping',QC:'fmea','其他资料':'fmea'})[initialKind];
  const [task,setTask]=useState(initialTask||'ds'),[artifact,setArtifact]=useState(initialTask?initialVersion:''),[standard,setStandard]=useState('');
  const [scope,setScope]=useState([]),[connection,select]=useState(''),[profiles,setProfiles]=useState([]),[docs,setDocs]=useState([]);
  const [result,report]=useState(null),[error,fail]=useState(''),[busy,wait]=useState(false);
  const [model,chooseModel]=useState(''),[outbound,approve]=useState(false),[final,finish]=useState(null),[saved,markSaved]=useState(false);
  const {checks}=useSafety(api),[safety,setSafety]=useState({kind:'yellow'}),[maskIdentifiers,setMask]=useState(true),[start,setStart]=useState('1'),[limit,setLimit]=useState('40');
  const [q,setQ]=useState(''),[hits,setHits]=useState([]),[citations,setCitations]=useState([]),[adoption,setAdoption]=useState({});
  const request={safety,citations,task,version:artifact,knowledge:[...new Set(hits.filter(h=>citations.includes(h.id)).map(h=>h.file))],standard,connection,model,maskIdentifiers,range:task==='progress'?undefined:{start:Number(start)||1,limit:Number(limit)||40}};
  const base='projects/'+project.id+'/review/';
  useEffect(()=>{let live=true;Promise.all([api('review/profiles'),api('library')]).then(([c,refs])=>{if(live){setProfiles(c);setDocs(refs.filter(r=>!r.project_id||r.project_id===project.id));}}).catch(e=>{if(live)fail(e.message);});return()=>{live=false;};},[api,project.id]);
  function reset(fn,value){report(null);finish(null);approve(false);markSaved(false);fail('');if(onReady)onReady(null);fn(value);}
  async function act(fn){fail('');wait(true);try{await fn();}catch(e){fail(e.message);}finally{wait(false);}}
  const needsConfirm=!!result&&(!!result.cloud||!!result.cli||!!result.warnings?.length);
  const canRun=!!result&&!busy&&!result.blockers?.length&&!!model&&(!needsConfirm||outbound);
  async function prepare(e){e.preventDefault();fail('');wait(true);
    try{finish(null);approve(false);markSaved(false);const preview=await api(base+'preview',request);report(preview);if(onReady)onReady(preview);}
    catch(ex){fail(ex.message);}finally{wait(false);}
  }
  return <form className="stack record-form" onSubmit={prepare} aria-busy={busy}><fieldset disabled={busy} className="stack review-fields"><legend>审阅上下文</legend>
    <label>任务<select aria-label="任务" value={task} onChange={e=>reset(setTask,e.target.value)}>{fixedTasks.map(([id,n])=><option key={id} value={id}>{n}</option>)}</select></label>
    <label>输入版本<select aria-label="输入版本" value={artifact} required={task!=='progress'} onChange={e=>reset(setArtifact,e.target.value)}><option value="">{task==='progress'?'使用项目事实':'请选择'}</option>{tree.files.map(f=><optgroup label={f.kind+' / '+f.name} key={f.id}>{f.versions.filter(v=>!['archived','invalid'].includes(v.state)).map(v=><option key={v.id} value={v.id}>{f.name} · V{v.version}</option>)}</optgroup>)}</select></label>
    <label>适用标准版本<input value={standard} maxLength={100} onChange={e=>{reset(setStandard,e.target.value);setHits([]);setCitations([]);}}/></label>
    <ScopePicker docs={docs} scope={scope} onChange={next=>{reset(setScope,next);setHits([]);setCitations([]);}}/>
    {<fieldset className="stack"><legend>选取引用条目</legend><label>变量、规则编号或关键词<input value={q} onChange={e=>setQ(e.target.value)}/></label>
      <button className="button secondary" type="button" disabled={!q.trim()} onClick={()=>act(async()=>{const rows=await api('knowledge/search',{project:project.id,q,...(scope.length?{files:scope}:{}),standard});setHits(old=>[...new Map([...old.filter(r=>citations.includes(r.id)),...rows].map(r=>[r.id,r])).values()]);})}>检索来源</button>
      {hits.map(r=><label key={r.id} className="approval-check"><input type="checkbox" checked={citations.includes(r.id)} onChange={e=>reset(setCitations,e.target.checked?[...citations,r.id]:citations.filter(v=>v!==r.id))}/>{r.name} · {r.locator} · {r.trust} · {r.body.slice(0,140)}</label>)}</fieldset>}
    {task!=='progress'&&<div className="review-range">
      <label>起始条<input aria-label="起始条" type="number" min={1} max={100000} value={start} onChange={e=>reset(setStart,e.target.value)}/></label>
      <label>最多条数<input aria-label="最多条数" type="number" min={1} max={120} value={limit} onChange={e=>reset(setLimit,e.target.value)}/></label>
    </div>}
    <label>模型连接<select aria-label="模型连接" value={connection} onChange={e=>{reset(select,e.target.value);chooseModel(profiles.find(p=>p.id===e.target.value)?.model||'');}}><option value="">仅本地确定性预检</option>{profiles.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
    {connection&&<ModelPicker api={api} profile={profiles.find(p=>p.id===connection)} value={model} onChange={v=>reset(chooseModel,v)} disabled={busy}/>}
    {connection&&<label>材料类别<select aria-label="材料类别" value={safety.kind||'yellow'} onChange={e=>reset(setSafety,{...safety,kind:e.target.value})}><option value="yellow">项目资料（默认）</option><option value="synthetic">完全合成的演练资料</option><option value="public">已公开资料</option><option value="unknown">红区或尚未确定（仅本地）</option></select></label>}
    {connection&&<label className="approval-check"><input type="checkbox" checked={maskIdentifiers} onChange={e=>reset(setMask,e.target.checked)}/>仅本次发送时将项目编号/简称/全称及词典词替换为占位符（不改原文件）</label>}
    {connection&&safety.kind==='yellow'&&<details><summary>可选：登记合规凭证与核对项</summary><div className="form-grid">{[['permit','书面许可编号'],['preparer','脱敏人代号'],['reviewer','第二复核人代号'],['proof','线下复核凭证编号']].map(([key,label])=><label key={key}>{label}<input maxLength={120} value={safety[key]||''} onChange={e=>reset(setSafety,{...safety,[key]:e.target.value})}/></label>)}</div>
      {Object.entries(checks).map(([key,label])=><label key={key} className="approval-check"><input type="checkbox" checked={!!safety[key]} onChange={e=>reset(setSafety,{...safety,[key]:e.target.checked})}/>{label}</label>)}</details>}
    <button className="button secondary" disabled={busy}>核对审阅输入</button>
    {result&&!final&&<section className="stack"><div role="status">已核对 {result.input?'1 个输入版本':'项目事实'}、{result.evidence.length} 条参考证据 · {result.destination}。尚未发送。</div>
      <p>{result.classification} · {result.region} · {result.promptVersion}</p>
      {result.coverage?.scope&&<p>{result.coverage.scope}</p>}
      {result.masked?.count>0&&<p className="review-masked">仅本次已替换 {result.masked.count} 处标识（{result.masked.items.map(i=>i.placeholder+'×'+i.count).join('、')}），原文件未改动。</p>}
      <details open><summary>发送片段与任务说明</summary><p>{result.prompt}</p>{[...result.rows,...result.evidence].map(r=><p key={r.id}><strong>{r.id} · {r.locator}</strong> {r.body||JSON.stringify(r.fields)}</p>)}</details>
      <details><summary>DM 工坊基础指令</summary><pre>{result.systemPrompt}</pre></details>
      <details><summary>任务与发送片段</summary><textarea readOnly rows={8} value={result.payloadPreview}/></details>
      {!!result.blockers.length&&<div className="review-blockers"><h3>存在高危拦截项，需先处理后才能发送</h3>{result.blockers.map(b=><p key={b}>{b}</p>)}</div>}
      {!!result.warnings.length&&<div className="review-warnings"><h3>发送前提示（请核对后确认）</h3>{result.warnings.map(w=><p key={w}>{w}</p>)}</div>}
      {!!result.checks.length&&<details><summary>确定性预检（{result.checks.length} 项）</summary>{result.checks.map((c,i)=><p key={i}>{c.ref} · {c.message}</p>)}</details>}
      {(result.cloud||result.cli||result.warnings.length>0)&&<label className="approval-check"><input type="checkbox" checked={outbound} onChange={e=>approve(e.target.checked)}/>{result.warnings.length>0?'我已核对以上发送片段与提示，确认仅本次发送':'本次允许将以上片段发往所选服务'}</label>}
      {connection&&<button type="button" disabled={!canRun} title={result.blockers.length?'请先处理上方红线拦截项':needsConfirm&&!outbound?'请先勾选上方发送确认':undefined} className={'button '+(canRun?'primary':'secondary')} onClick={()=>act(async()=>finish(await api(base+'run',{...request,token:result.token,confirm:true,outbound,acknowledgeWarnings:result.warnings.length>0?outbound:false})))}>确认并运行审阅</button>}</section>}
    {final&&<section className="stack"><h3>AI 初筛结果</h3>{final.final.facts&&<p>里程碑 {final.final.facts.completed}/{final.final.facts.milestones}，中心 {final.final.facts.centers} 个，入组 {final.final.facts.enrolled??'待登记'}。</p>}
      {final.final.findings.map((r,i)=><p key={i}>{r.suggestion||(r.signal==='progress'?'复核里程碑进度':'复核入组进度')} · {r.refs.join('、')}</p>)}
      {!final.final.findings.length&&<p>模型未返回需复核项。</p>}
      <details><summary>引用来源</summary>{final.final.citations.map(c=><p key={c.id}>{[c.id,c.source,c.version,c.locator].filter(Boolean).join(' · ')}</p>)}</details>
      <details><summary>可选：补充核实与处置记录</summary>{[['verifiedBy','核实人代号（选填）'],['disposition','处置说明（选填）'],['adoptionProof','线下核实凭证编号（选填）']].map(([key,label])=><label key={key}>{label}<input maxLength={160} value={adoption[key]||''} onChange={e=>setAdoption({...adoption,[key]:e.target.value})}/></label>)}</details>
      <button type="button" className="button secondary" disabled={busy||saved} onClick={()=>act(async()=>{await api(base+'save',{ticket:final.ticket,confirm:true,...adoption});markSaved(true);toast('已保存至项目审阅报告');})}>{saved?'已保存至项目审阅报告':'保存最终报告到项目'}</button></section>}
    {error&&<p role="alert" className="error">{error}</p>}</fieldset></form>;
}
