import React,{useMemo,useRef,useState} from 'react';
import {FileDropField,useUiFeedback} from './ui-feedback.jsx';
import {columnName,readRosterBook,standardRoster} from './roster-xlsx.js';
import {analyzeSheet,fieldNames,finishRows,legacyDashboard,suggest} from './roster-match.js';

async function read(file,options){
  if(!/\.xlsx$/i.test(file.name))throw Error(file.name+'：请提供 .xlsx 工作簿。');
  if(file.size>32*1024*1024)throw Error(file.name+'：文件超过 32 MB。');
  try{return readRosterBook(await file.arrayBuffer(),options);}catch(e){throw Error(file.name+'：'+e.message);}
}
function previewFile(file,sheets,map,siteAliases=[]){
  const choices=sheets.filter(s=>s.visible).map(sheet=>({sheet,layout:suggest(sheet,map,undefined,siteAliases)}));
  if(!choices.length)throw Error(file.name+' 没有可见工作表。');
  const likely=choices.filter(c=>c.layout.plausible);
  return {name:file.name,choices:choices.map(c=>({...c,enabled:choices.length===1||likely.length===1&&c===likely[0]}))};
}
function SheetMapping({choice,onChange,map,siteAliases}){
  const {sheet,layout,enabled}=choice,labels=sheet.rows.find(r=>r.n===layout.header)?.cells||[];
  return <div className="roster-sheet"><label className="approval-check"><input type="checkbox" checked={enabled} onChange={e=>onChange({...choice,enabled:e.target.checked})}/>{sheet.name}</label>
    {enabled&&<details open={layout.problems.length>0||undefined}><summary>字段映射 · {layout.header?'表头在第 '+layout.header+' 行':'无表头'}</summary>
      <div className="form-grid"><label>表头行（0 表示无表头）<input type="number" min="0" max={sheet.rows.at(-1)?.n||0} value={layout.header}
        onChange={e=>{const n=Number(e.target.value);if(Number.isInteger(n)&&n>=0&&n<=(sheet.rows.at(-1)?.n||0))onChange({...choice,layout:suggest(sheet,map,n,siteAliases)});}}/></label>
      {Object.entries(fieldNames).map(([key,label])=><label key={key}>{label}<select value={layout.fields[key]??''} onChange={e=>{
        const fields={...layout.fields};if(e.target.value==='')delete fields[key];else fields[key]=Number(e.target.value);
        onChange({...choice,layout:{...layout,fields,problems:layout.problems.filter(p=>p!==key)}});
      }}><option value="">不使用</option>{Array.from({length:sheet.width},(_,i)=><option key={i} value={i}>{columnName(i)} · {labels[i]||'无表头'}</option>)}</select>
      {layout.problems.includes(key)&&<button type="button" className="text-link" onClick={()=>onChange({...choice,layout:{...layout,problems:layout.problems.filter(p=>p!==key)}})}>确认当前选择</button>}</label>)}</div>
    </details>}</div>;
}
function analyze(session){
  const rows=[],problems=[];
  session.files.forEach((file,i)=>{
    if(!file.choices.some(c=>c.enabled))problems.push(file.name+'：请选择本次使用的工作表。');
    file.choices.forEach(({sheet,layout,enabled},j)=>{
      if(!enabled)return;const where=file.name+' / '+sheet.name;
      if(layout.problems.length){problems.push(where+'：请核对 '+layout.problems.map(k=>fieldNames[k]).join('、')+' 的列。');return;}
      try{
        const selected=analyzeSheet(sheet,layout,session.map);
        if(!selected.length)problems.push(where+'：没有名单行，请核对表头位置。');
        for(const r of selected)rows.push({...r,id:i+'/'+j+'/'+r.n,where});
      }catch(e){problems.push(where+'：'+e.message);}
    });
  });return {rows,problems};
}
export function RosterPrep({onBack,siteAliases=[]}){
  const [dashboard,pickDash]=useState(null),[rosters,pickFiles]=useState([]),[session,setSession]=useState(null),[edits,setEdits]=useState({});
  const [busy,wait]=useState(false),[error,fail]=useState(''),[message,note]=useState(''),[only,setOnly]=useState(false),[page,setPage]=useState(0);
  const alive=useRef(0);
  const {confirm}=useUiFeedback();
  async function restart(){if(!Object.keys(edits).length||message||await confirm({title:'重新选择文件',message:'重新选择文件将清空本轮核对，继续？'}))reset();}
  function reset(){alive.current++;setSession(null);setEdits({});setPage(0);fail('');note('');}
  async function inspect(){
    reset();const ticket=alive.current;wait(true);
    try{const map=legacyDashboard(await read(dashboard,{dashboardOnly:true})),files=[];
      for(const f of rosters)files.push(previewFile(f,await read(f),map,siteAliases));
      if(ticket===alive.current)setSession({map,files});
    }catch(e){if(ticket===alive.current)fail(e.message);}finally{if(ticket===alive.current)wait(false);}
  }
  const data=useMemo(()=>session?analyze(session):{rows:[],problems:[]},[session]);
  const rows=data.rows.map(r=>({...r,...edits[r.id]})),pending=rows.filter(r=>!r.skip&&(r.issues.length||r.edited)&&!r.confirmed);
  const filtered=only?rows.filter(r=>r.issues.length||r.edited||r.skip):rows;
  const pages=Math.max(1,Math.ceil(filtered.length/30)),number=Math.min(page,pages-1);
  async function remap(i,j,choice){
    const prefix=i+'/'+j+'/';if(Object.keys(edits).some(id=>id.startsWith(prefix))&&!(await confirm({title:'改变映射',message:'改变映射会清除这张工作表的逐行修改，继续？'})))return;
    setEdits(old=>Object.fromEntries(Object.entries(old).filter(([id])=>!id.startsWith(prefix))));
    setSession(s=>({...s,files:s.files.map((f,a)=>a!==i?f:{...f,choices:f.choices.map((v,b)=>b===j?choice:v)})}));fail('');note('');setPage(0);
  }
  function patch(id,change){fail('');note('');setEdits(old=>({...old,[id]:{...old[id],...change}}));}
  function download(){
    try{const {output,skipped,duplicates,subjects}=finishRows(rows,session.map);
      const href=URL.createObjectURL(new Blob([standardRoster(output)],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));
      const a=document.createElement('a');a.href=href;a.download='标准随访名单.xlsx';a.click();setTimeout(()=>URL.revokeObjectURL(href),10000);
      note('已导出 '+output.length+' 行，共 '+subjects+' 位；明确跳过 '+skipped+' 行，同一日期地点去重 '+duplicates+' 行。请在原 ID 报告程序中选择此名单。');fail('');
    }catch(e){fail(e.message);}
  }
  return <section className="card stack roster-prep"><div className="section-head"><h2>名单预检</h2><button className="text-link" onClick={async()=>{if(!Object.keys(edits).length||message||await confirm({title:'返回扩展台',message:'返回将清空本轮核对，继续？'}))onBack();}}>返回扩展台</button></div>
    <p>选择原版报告当前使用的 Dashboard 和随访名单。文件在本页本地读取，逐行核对后下载标准名单。</p>
    <fieldset className="stack" disabled={busy}><div className="form-grid"><FileDropField label="Dashboard（.xlsx）" accept=".xlsx" disabled={!!session} onFiles={file=>{reset();pickDash(file);}}/>
    <FileDropField label="随访名单（.xlsx，可多选）" accept=".xlsx" multiple disabled={!!session} onFiles={files=>{reset();pickFiles(files||[]);}}/></div>
    <button className="button secondary" disabled={!dashboard||!rosters.length||!!session} onClick={inspect}>{busy?'正在读取…':'读取并预检'}</button>{session&&<button className="text-link" onClick={restart}>重新选择文件</button>}</fieldset>
    {session&&<>{session.files.map((f,i)=><fieldset className="stack" key={i}><legend>{f.name}</legend>{f.choices.map((c,j)=><SheetMapping key={j} choice={c} map={session.map} siteAliases={siteAliases} onChange={choice=>remap(i,j,choice)}/>)}</fieldset>)}
    {data.problems.map(p=><p key={p} role="status" className="error">{p}</p>)}
    {!!rows.length&&<><div className="section-head"><h3>逐行核对</h3><small>共 {rows.length} 行 · 待核 {pending.length} 行 · 已选跳过 {rows.filter(r=>r.skip).length} 行</small></div>
    <label className="approval-check"><input type="checkbox" checked={only} onChange={e=>{setOnly(e.target.checked);setPage(0);}}/>只看待核或已处理行</label>
    <div className="roster-scroll"><table><thead><tr>{['来源 / 原行','原 ID','Record_ID','预约日期','地点','核对说明','已核对','跳过'].map(h=><th key={h}>{h}</th>)}</tr></thead><tbody>{filtered.slice(number*30,number*30+30).map(r=><tr key={r.id}>
      <td>{r.where}<br/>第 {r.n} 行</td><td>{r.ids||'—'}</td>{['record','date','site'].map((k,i)=><td key={k}><input aria-label={'第 '+r.n+' 行 '+['Record_ID','日期','地点'][i]} value={r[k]} disabled={!!r.skip} onChange={e=>patch(r.id,{[k]:e.target.value,edited:true,confirmed:false})}/></td>)}
      <td>{r.issues.join('；')||'已匹配'}{r.notes&&<p>{r.notes}</p>}</td><td><input type="checkbox" aria-label={'确认第 '+r.n+' 行'} checked={!!r.confirmed} disabled={!!r.skip} onChange={e=>patch(r.id,{confirmed:e.target.checked})}/></td>
      <td><input type="checkbox" aria-label={'跳过第 '+r.n+' 行'} checked={!!r.skip} onChange={e=>patch(r.id,{skip:e.target.checked})}/></td></tr>)}</tbody></table></div>
    {pages>1&&<div className="switches"><button className="text-link" disabled={!number} onClick={()=>setPage(number-1)}>上一页</button><small>{number+1} / {pages}</small><button className="text-link" disabled={number+1>=pages} onClick={()=>setPage(number+1)}>下一页</button></div>}</>}
    <button className="button primary" disabled={!rows.some(r=>!r.skip)||!!pending.length||!!data.problems.length} onClick={download}>下载标准名单</button></>}
    {error&&<p className="error" role="alert">{error}</p>}{message&&<p role="status">{message}</p>}
  </section>;
}
