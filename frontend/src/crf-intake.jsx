import React,{useState} from 'react';
import {FileDropField} from './ui-feedback.jsx';
const placeholders=['研究药物','参比制剂','受试制剂','剂型规格','给药方案','采血时点','PK参数','分析方法','关键日期','中心','研究编号'];
export function CrfIntake({api,project,onSaved}){
  const [file,pick]=useState(null),[terms,setTerms]=useState(''),[scan,setScan]=useState(null),[decisions,setDecisions]=useState({}),[checked,confirm]=useState(false),[saved,finish]=useState(null),[busy,wait]=useState(false),[error,fail]=useState(''),[custom,setCustom]=useState(''),[aliases,setAliases]=useState([]),[dictStatus,setDictStatus]=useState('');
  const base='projects/'+project.id+'/crf-intake/';
  function reset(){setScan(null);setDecisions({});finish(null);confirm(false);fail('');}
  function decide(id,patch){setDecisions(old=>({...old,[id]:{...old[id],...patch}}));confirm(false);}
  async function run(action){
    wait(true);fail('');try{const data=new FormData();data.set('file',file);data.set('terms',terms);
      if(action==='export'){
        data.set('digest',scan.digest);data.set('review',JSON.stringify({checked,decisions,custom:custom.split(/\r?\n/).filter(v=>v.trim()&&!scan.items.some(i=>i.term===v.split('=>')[0].trim())).map(v=>{const [term,replacement]=v.split('=>').map(x=>x.trim());return {term,replacement,category:'Review',action:replacement?'replace':'delete',confirmed:true};})}));
      }
      const out=await api(base+action,data);if(action==='preview'){setScan(out);setDecisions(Object.fromEntries((out.items||[]).map(i=>[i.id,{category:i.category,action:i.default_action,confirmed:false,replacement:aliases.find(a=>a.term===i.term)?.placeholder||'【'+(out.categories[i.category]||'资料')+'】'}])));finish(null);}
      else{if(out.blocked)throw Error('重新扫描命中红项。');finish(out);await onSaved(out);}
    }catch(e){fail(e.message);}finally{wait(false);}
  }
  return <fieldset className="stack review-fields" disabled={busy}><legend>CRF 本地解析与人工脱敏</legend>
    <FileDropField label="空白 CRF 原件" accept=".docx,.pdf" onFiles={file=>{pick(file);reset();}}/>
    <label>本批自定义识别词，每行一个<textarea value={terms} onChange={e=>{setTerms(e.target.value);reset();}}/></label>
    <details><summary>项目占位符词典</summary><label>原词 =&gt; 占位符，每行一项<textarea value={custom} onChange={e=>{setCustom(e.target.value);setAliases([]);reset();}}/></label>
    <div className="switches"><button type="button" className="text-link" onClick={async()=>{try{const rows=await api('projects/'+project.id+'/crf-aliases');setCustom(rows.map(a=>a.term+' => '+a.placeholder).join('\n'));setAliases(rows);setTerms(rows.map(a=>a.term).join('\n'));reset();setDictStatus('已载入 '+rows.length+' 项');}catch(e){fail(e.message);}}}>载入此项目词典</button>
    <button type="button" className="text-link" onClick={async()=>{try{const entries=custom.split(/\r?\n/).filter(v=>v.trim()).map(v=>{const [term,placeholder]=v.split('=>').map(s=>s.trim());return {term,placeholder};});const rows=await api('projects/'+project.id+'/crf-aliases',{confirm:true,entries});setAliases(rows);setTerms(rows.map(a=>a.term).join('\n'));reset();setDictStatus('已在本项目保存 '+rows.length+' 项');}catch(e){fail(e.message);}}}>保存到本项目</button></div>{dictStatus&&<small>{dictStatus}</small>}</details>
    <button type="button" className="button secondary" disabled={!file} onClick={()=>run('preview')}>在本机扫描</button>
    {scan&&<><p role="status">{scan.blocked?'红区拦截':'待人工处置'} · 红项 {scan.summary.red_hits} · 黄项 {scan.summary.yellow_hits} · 候选字段 {scan.fields??'—'}</p>
    {scan.sourceIssues.map(s=><small key={s}>原件复扫 · {s}</small>)}
    {!scan.blocked&&<>{scan.items.map(i=>{const d=decisions[i.id];return <div className="stack" key={i.id}><strong>{i.term}</strong><label>类别<select value={d.category} onChange={e=>decide(i.id,{category:e.target.value,confirmed:false})}>{Object.entries(scan.categories).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
      <label>处置<select value={d.action} onChange={e=>decide(i.id,{action:e.target.value,confirmed:false})}>{(i.scope==='form'?[['exclude','排除整表'],['keep','保留']]:[['replace','替换'],['delete','删除'],['keep','保留黄区项']]).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
      {d.action==='replace'&&<input aria-label="本地占位符" list="intake-placeholders" value={d.replacement} onChange={e=>decide(i.id,{replacement:e.target.value,confirmed:false})}/>}
      <label className="approval-check"><input type="checkbox" checked={d.confirmed} onChange={e=>decide(i.id,{confirmed:e.target.checked})}/>确认本项</label></div>;})}
    <datalist id="intake-placeholders">{placeholders.map(v=><option key={v} value={'【'+v+'】'}/>)}</datalist>
    <label>补充替换词（原词 =&gt; 占位符，每行一项）<textarea value={custom} onChange={e=>{setCustom(e.target.value);confirm(false);}}/></label>
    <label className="approval-check"><input type="checkbox" checked={checked} onChange={e=>confirm(e.target.checked)}/>已复核字段、表单和图片覆盖范围，确认保存脱敏字典</label>
    <button type="button" className="button primary" disabled={!checked||Object.values(decisions).some(d=>!d.confirmed)} onClick={()=>run('export')}>复扫并保存九表字典</button></>}</>}
    {saved&&<a className="text-link" href={'/api/projects/'+project.id+'/workspace/versions/'+saved.id} download>下载脱敏字典 · V{saved.version}</a>}
    {error&&<p role="alert" className="error">{error}</p>}</fieldset>;
}
