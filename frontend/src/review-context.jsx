import React,{useEffect,useState} from 'react';
import {SafetyFields,useSafety} from './clinical-safety.jsx';
import {ModelPicker} from './model-picker.jsx';
export const fixedTasks=[['ds','DS 审阅'],['ecs','ECS 审阅'],['crf','CRF 结构审阅'],['mapping','CDASH/SDTM 映射候选'],['fmea','FMEA 风险辅助'],['progress','项目进度简报']];
export function ReviewContext({project,tree,api,onReady,initialVersion='',initialKind=''}){
  const initialTask=({DS:'ds',ECS:'ecs','已脱敏 CRF':'crf','数据字典':'crf',SDTM:'mapping',QC:'fmea','其他资料':'fmea'})[initialKind];
  const [task,setTask]=useState(initialTask||'ds'),[artifact,setArtifact]=useState(initialTask?initialVersion:''),[standard,setStandard]=useState('');
  const [scope,setScope]=useState([]),[connection,select]=useState(''),[profiles,setProfiles]=useState([]),[docs,setDocs]=useState([]);
  const [result,report]=useState(null),[error,fail]=useState(''),[busy,wait]=useState(false);
  const [model,chooseModel]=useState(''),[outbound,approve]=useState(false),[final,finish]=useState(null),[saved,markSaved]=useState(false);
  const {safety,setSafety,checks}=useSafety(api),[q,setQ]=useState(''),[hits,setHits]=useState([]),[citations,setCitations]=useState([]),[adoption,setAdoption]=useState({});
  const request={safety,citations,task,version:artifact,knowledge:[...new Set(hits.filter(h=>citations.includes(h.id)).map(h=>h.file))],standard,connection,model};
  const base='projects/'+project.id+'/review/';
  useEffect(()=>{let live=true;Promise.all([api('review/profiles'),api('library')]).then(([c,refs])=>{if(live){setProfiles(c);setDocs(refs.filter(r=>!r.project_id||r.project_id===project.id));}}).catch(e=>{if(live)fail(e.message);});return()=>{live=false;};},[api,project.id]);
  function reset(fn,value){report(null);finish(null);approve(false);markSaved(false);fail('');if(onReady)onReady(null);fn(value);}
  async function act(fn){fail('');wait(true);try{await fn();}catch(e){fail(e.message);}finally{wait(false);}}
  async function prepare(e){e.preventDefault();fail('');wait(true);
    try{finish(null);approve(false);markSaved(false);const preview=await api(base+'preview',request);report(preview);if(onReady)onReady(preview);}
    catch(ex){fail(ex.message);}finally{wait(false);}
  }
  return <form className="stack record-form" onSubmit={prepare} aria-busy={busy}><fieldset disabled={busy} className="stack review-fields"><legend>审阅上下文</legend>
    <label>任务<select aria-label="任务" value={task} onChange={e=>reset(setTask,e.target.value)}>{fixedTasks.map(([id,n])=><option key={id} value={id}>{n}</option>)}</select></label>
    <label>输入版本<select aria-label="输入版本" value={artifact} required={task!=='progress'} onChange={e=>reset(setArtifact,e.target.value)}><option value="">{task==='progress'?'使用项目事实':'请选择'}</option>{tree.files.map(f=><optgroup label={f.kind+' / '+f.name} key={f.id}>{f.versions.filter(v=>!['archived','invalid'].includes(v.state)).map(v=><option key={v.id} value={v.id}>{f.name} · V{v.version}</option>)}</optgroup>)}</select></label>
    <label>适用标准版本<input value={standard} maxLength={100} onChange={e=>{reset(setStandard,e.target.value);setHits([]);setCitations([]);}}/></label>
    <label>限制检索资料（可选）<select multiple value={scope} onChange={e=>{reset(setScope,[...e.target.selectedOptions].map(o=>o.value));setHits([]);setCitations([]);}}>{docs.map(d=><option key={d.id} value={d.id}>{d.kind} · {d.name} {d.version}</option>)}</select></label>
    {<fieldset className="stack"><legend>选取引用条目</legend><label>变量、规则编号或关键词<input value={q} onChange={e=>setQ(e.target.value)}/></label>
      <button className="button secondary" type="button" disabled={!q.trim()} onClick={()=>act(async()=>{const rows=await api('knowledge/search',{project:project.id,q,...(scope.length?{files:scope}:{}),standard});setHits(old=>[...new Map([...old.filter(r=>citations.includes(r.id)),...rows].map(r=>[r.id,r])).values()]);})}>检索来源</button>
      {hits.map(r=><label key={r.id} className="approval-check"><input type="checkbox" checked={citations.includes(r.id)} onChange={e=>reset(setCitations,e.target.checked?[...citations,r.id]:citations.filter(v=>v!==r.id))}/>{r.name} · {r.locator} · {r.trust} · {r.body.slice(0,140)}</label>)}</fieldset>}
    <label>模型连接<select aria-label="模型连接" value={connection} onChange={e=>{reset(select,e.target.value);chooseModel(profiles.find(p=>p.id===e.target.value)?.model||'');}}><option value="">仅本地确定性预检</option>{profiles.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
    {connection&&<ModelPicker api={api} profile={profiles.find(p=>p.id===connection)} value={model} onChange={v=>reset(chooseModel,v)} disabled={busy}/>}
    {connection&&<SafetyFields value={safety} onChange={v=>reset(setSafety,v)} checks={checks}/>}
    <button className="button secondary" disabled={busy}>核对审阅输入</button>
    {result&&!final&&<section className="stack"><div role="status">已核对 {result.input?'1 个输入版本':'项目事实'}、{result.evidence.length} 条参考证据 · {result.destination}。尚未发送。</div>
      <p>{result.classification} · {result.region} · {result.promptVersion}</p>
      <details open><summary>发送片段与任务说明</summary><p>{result.prompt}</p>{[...result.rows,...result.evidence].map(r=><p key={r.id}><strong>{r.id} · {r.locator}</strong> {r.body||JSON.stringify(r.fields)}</p>)}</details>
      <details><summary>DM 工坊基础指令</summary><pre>{result.systemPrompt}</pre></details>
      <details><summary>任务与发送片段</summary><textarea readOnly rows={8} value={result.payloadPreview}/></details>
      {result.blockers.map(b=><p key={b} role="status">{b}</p>)}
      {!!result.checks.length&&<details><summary>确定性预检（{result.checks.length} 项）</summary>{result.checks.map((c,i)=><p key={i}>{c.ref} · {c.message}</p>)}</details>}
      {(result.cloud||result.cli)&&<label className="approval-check"><input type="checkbox" checked={outbound} onChange={e=>approve(e.target.checked)}/>本次允许将以上片段发往所选服务</label>}
      {connection&&<button type="button" disabled={busy||!!result.blockers.length||!model||(result.cloud||result.cli)&&!outbound} className="button secondary" onClick={()=>act(async()=>finish(await api(base+'run',{...request,token:result.token,confirm:true,outbound})))}>确认并运行审阅</button>}</section>}
    {final&&<section className="stack"><h3>AI 初筛结果</h3>{final.final.facts&&<p>里程碑 {final.final.facts.completed}/{final.final.facts.milestones}，中心 {final.final.facts.centers} 个，入组 {final.final.facts.enrolled??'待登记'}。</p>}
      {final.final.findings.map((r,i)=><p key={i}>{r.suggestion||(r.signal==='progress'?'复核里程碑进度':'复核入组进度')} · {r.refs.join('、')}</p>)}
      {!final.final.findings.length&&<p>模型未返回需复核项。</p>}
      <details><summary>引用来源</summary>{final.final.citations.map(c=><p key={c.id}>{[c.id,c.source,c.version,c.locator].filter(Boolean).join(' · ')}</p>)}</details>
      {[['verifiedBy','核实人代号'],['disposition','处置（采纳、修订或退回及依据）'],['adoptionProof','线下核实凭证编号']].map(([key,label])=><label key={key}>{label}<input maxLength={160} value={adoption[key]||''} onChange={e=>setAdoption({...adoption,[key]:e.target.value})}/></label>)}
      <button type="button" className="button secondary" disabled={busy||saved} onClick={()=>act(async()=>{await api(base+'save',{ticket:final.ticket,confirm:true,...adoption});markSaved(true);})}>{saved?'已保存至项目审阅报告':'保存最终报告到项目'}</button></section>}
    {error&&<p role="alert" className="error">{error}</p>}</fieldset></form>;
}
