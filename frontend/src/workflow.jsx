import React,{useEffect,useRef,useState} from 'react';
import {PresetTools,TaskViews} from './workflow-packs.jsx';
import {milestoneStatus} from './overview-data.js';
import {readStepFile} from './workflow-files.js';
import {DateField} from './date-field.jsx';
import {FileDropField,useUiFeedback} from './ui-feedback.jsx';
import {Icon} from './icon.jsx';

function ImportDialog({tasks,api,base,onClose,onImported}){
  const dialog=useRef(null),fileVersion=useRef(0);
  const [sheets,setSheets]=useState([]),[sheet,setSheet]=useState(0),[nodeId,setNode]=useState('');
  const [plan,setPlan]=useState(null),[selected,select]=useState(new Set()),[filter,search]=useState('');
  const [reading,read]=useState(false),[saving,save]=useState(false),[error,fail]=useState('');
  useEffect(()=>{dialog.current.showModal();return ()=>{fileVersion.current++;};},[]);
  useEffect(()=>{
    let active=true;const current=sheets[sheet];
    setPlan(null);select(new Set());search('');
    if(!current)return;
    if(!current.entries.length){fail('这张表只有表头，请填写步骤后再导入。');return;}
    fail('');
    api(base+'preview-steps',{nodeId,rows:current.entries}).then(result=>{
      if(!active)return;
      setPlan(result.rows);
      // A long legacy task bank starts unchecked so only the chosen steps are added.
      select(new Set(result.rows.length<=30?result.rows.filter(r=>r.status==='add').map(r=>r.row):[]));
    }).catch(e=>{if(active)fail(e.message);});
    return ()=>{active=false;};
  },[sheets,sheet,nodeId,api,base]);
  async function load(file){
    const version=++fileVersion.current;
    setSheets([]);setPlan(null);setSheet(0);fail('');read(!!file);
    if(!file)return;
    try{const parsed=await readStepFile(file);if(version===fileVersion.current)setSheets(parsed);}
    catch(e){if(version===fileVersion.current)fail(e.message);}
    finally{if(version===fileVersion.current)read(false);}
  }
  function close(){dialog.current.close();onClose();}
  async function confirm(){
    if(!plan||!selected.size)return;
    save(true);fail('');
    try{
      const rows=sheets[sheet].entries.filter(r=>selected.has(r.row));
      const result=await api(base+'import-steps',{nodeId,rows});
      dialog.current.close();onImported(result);
    }catch(e){fail(e.message);save(false);}
  }
  const visible=(plan||[]).filter(r=>(r.node+' '+r.title).toLowerCase().includes(filter.trim().toLowerCase()));
  const eligible=visible.filter(r=>r.status==='add');
  function changeSelection(numbers,checked){
    select(previous=>{const next=new Set(previous);for(const n of numbers){if(checked)next.add(n);else next.delete(n);}return next;});
  }
  const newNodes=new Set((plan||[]).filter(r=>selected.has(r.row)&&r.newNode).map(r=>r.node)).size;
  return <dialog ref={dialog} className="import-dialog" aria-labelledby="import-heading" onCancel={e=>{e.preventDefault();if(!saving)close();}}>
    <div className="section-head"><h2 id="import-heading">导入任务步骤</h2><a className="text-link" href="/task-steps.xlsx" download="项目任务步骤导入模板.xlsx">下载 Excel 模板</a></div>
    <fieldset disabled={saving} className="import-fields"><FileDropField label="Excel 或 CSV" accept=".xlsx,.csv" onFiles={load}/>
      <label>导入到节点<select value={nodeId} onChange={e=>setNode(e.target.value)}><option value="">按文件中的节点分组</option>{tasks.map(t=><option key={t.id} value={t.id}>{t.title}</option>)}</select></label>
      {sheets.length>1&&<label>工作表<select value={sheet} onChange={e=>setSheet(Number(e.target.value))}>{sheets.map((s,i)=><option key={s.name} value={i}>{s.name}</option>)}</select></label>}</fieldset>
    {reading&&<p role="status">正在读取文件…</p>}
    {plan&&<><div className="import-toolbar"><input aria-label="筛选待导入步骤" placeholder="筛选节点或步骤" value={filter} onChange={e=>search(e.target.value)} disabled={saving}/>
      <button className="text-link" disabled={saving||!eligible.length} onClick={()=>changeSelection(eligible.map(r=>r.row),true)}>选择筛选结果</button>
      <button className="text-link" disabled={saving||!selected.size} onClick={()=>select(new Set())}>清空选择</button></div>
      <p className="hint" role="status">{plan.length} 行 · 已选 {selected.size} 步 · 将新建 {newNodes} 个节点 · 重复 {plan.filter(r=>r.status==='skip').length} 行 · 有误 {plan.filter(r=>r.status==='error').length} 行</p>
      <div className="table-scroll preview-table"><table><thead><tr>{['选择','行','里程碑','二级任务','计划日期','实际完成时间','备注','可重复','处理'].map(h=><th key={h}>{h}</th>)}</tr></thead><tbody>{visible.map(r=><tr key={r.row}><td><input type="checkbox" aria-label={'选择第 '+r.row+' 行'} disabled={saving||r.status!=='add'} checked={selected.has(r.row)} onChange={e=>changeSelection([r.row],e.target.checked)}/></td>
        <td>{r.row}</td><td>{r.node}</td><td>{r.title}</td><td>{r.planned}</td><td>{r.actual?.replace('T',' ')}</td><td>{r.note}</td><td>{r.repeatable?'是':'否'}</td><td>{r.status==='add'?(r.newNode?'新增里程碑与任务':'新增任务'):r.status==='skip'?'同名跳过':r.reason}</td></tr>)}</tbody></table></div></>}
    {error&&<p role="alert" className="error">{error}</p>}
    <div className="dialog-actions"><button className="button secondary" disabled={saving} onClick={close}>取消</button><button className="button primary" disabled={saving||!plan||!selected.size} onClick={confirm}>{saving?'正在导入…':'确认导入'+(selected.size?' '+selected.size+' 步':'')}</button></div>
  </dialog>;
}

function StepForm({step,parent,nodeId,busy,submit,cancel}){
  const [title,setTitle]=useState(step?.title||''),[note,setNote]=useState(step?.note||''),[planned,setPlan]=useState(step?.planned||'');
  const [actual,setDate]=useState(step?.actual.slice(0,10)||''),[time,setTime]=useState(step?.actual.slice(11)||'');
  const [repeatable,allowRepeat]=useState(!!step?.repeatable);
  return <form className="record-form stack" onSubmit={e=>{e.preventDefault();const owner=parent||step;submit(parent?'save-child':'save-step',{id:owner?.id,childId:parent?step?.id:undefined,nodeId,title,planned,actual:actual+(actual&&time?'T'+time:''),note,repeatable,round:owner?(owner.history?.length||0)+1:undefined});}}>
    {parent&&<strong>{parent.title}</strong>}<label>{parent?'小步骤名称':'二级任务名称'}<input autoFocus required maxLength={200} value={title} onChange={e=>setTitle(e.target.value)}/></label>
    {!parent&&<label className="repeat-check"><input type="checkbox" checked={repeatable} onChange={e=>allowRepeat(e.target.checked)}/>可重复执行</label>}
    <div className="form-grid"><DateField label="计划完成日期" value={planned} onChange={setPlan}/>
      <DateField label="实际完成日期" value={actual} max={new Date().toLocaleDateString('sv-SE')} onChange={setDate}/>
      <label>完成时刻（选填）<input type="time" disabled={!actual} value={time} onChange={e=>setTime(e.target.value)}/></label></div>
    <label>步骤备注<textarea maxLength={2000} value={note} onChange={e=>setNote(e.target.value)}/></label>
    <div className="switches"><button className="button primary" disabled={busy}>保存步骤</button><button type="button" className="button secondary" onClick={cancel}>取消</button></div></form>;
}

export function WorkflowPanel({tasks,workflow,archived,api,base,reload,focusNode}){
  const {confirm,prompt:askText,toast}=useUiFeedback();
  const [mode,setMode]=useState(null),view=mode||(workflow?'list':'nodes');
  const opened=useRef(''),target=tasks.find(t=>t.id===focusNode);
  useEffect(()=>{if(!target){opened.current='';return;}if(opened.current===target.id)return;
    if(view!=='nodes'){setMode('nodes');return;}
    const node=document.getElementById('milestone-'+target.id);if(node){node.open=true;node.querySelector('summary')?.focus({preventScroll:true});node.scrollIntoView({block:'nearest'});opened.current=target.id;}
  },[target,view]);
  const [busy,wait]=useState(false),[error,fail]=useState(''),[notice,report]=useState(''),[importing,openImport]=useState(false);
  const [edit,setEdit]=useState(null),[schedule,setSchedule]=useState(null),[newTitle,setTitle]=useState('');
  async function change(action,input={}){
    wait(true);fail('');report('');
    try{await api(base+action,input);await reload();if(['toggle-step','toggle-child','set-task','save-step','save-child','next-step-round','task-dates'].includes(action))toast('已更新里程碑');if(action==='save-step'||action==='save-child')setEdit(null);if(action==='task-dates')setSchedule(null);if(action==='add-task')setTitle('');}
    catch(e){fail(e.message);}finally{wait(false);}
  }
  const needsDefaults=tasks.some(t=>t.missing_defaults)||['合同签订','项目启动','项目执行','项目结束'].some(v=>!tasks.some(t=>t.title===v));
  return <section className="card workflow-card"><div className="section-head"><h2>项目里程碑</h2>{!archived&&<button className="button secondary" disabled={busy} onClick={()=>{report('');openImport(true);}}>导入任务步骤</button>}</div>
    {!archived&&<PresetTools api={api} base={base} tasks={tasks} workflow={workflow} applied={async()=>{await reload();setMode('list');}}/>}
    <div className="switches segmented" role="group" aria-label="里程碑视图">{[['nodes','里程碑'],['list','任务列表'],['board','看板']].map(([v,n])=><button type="button" aria-pressed={view===v} className={'button '+(view===v?'primary':'secondary')} key={v} onClick={()=>setMode(v)}>{n}</button>)}</div>
    {view!=='nodes'&&<TaskViews tasks={tasks} mode={view} archived={archived} busy={busy} onToggle={(n,s,done)=>change('toggle-step',{nodeId:n.id,id:s.id,done,round:s.history.length+1})} onOpen={(n,s)=>{setMode('nodes');if(!archived)setEdit({nodeId:n.id,step:s});requestAnimationFrame(()=>{const el=document.getElementById('milestone-'+n.id);if(el){el.open=true;el.scrollIntoView({block:'nearest'});}});}}/>}
    {view==='nodes'&&!archived&&<form className="field-row task-form" onSubmit={e=>{e.preventDefault();change('add-task',{title:newTitle});}}><input aria-label="里程碑名称" maxLength={200} placeholder="新里程碑名称" value={newTitle} onChange={e=>setTitle(e.target.value)}/><button className="button secondary" disabled={busy||!newTitle.trim()}>添加里程碑</button></form>}
    {!workflow&&needsDefaults&&view==='nodes'&&!archived&&<button className="text-link" disabled={busy} onClick={()=>change('seed-tasks')}>补齐通用节点与步骤</button>}
    {notice&&<p role="status">{notice}</p>}{error&&<p role="alert" className="error">{error}</p>}
    {view==='nodes'&&tasks.map(t=><details className="workflow-node" key={t.id} id={'milestone-'+t.id}><summary><span className="chevron"><Icon name="chevron" size={16}/></span><strong>{t.title}</strong><span className="node-status">{milestoneStatus(t)}</span></summary>
      <div className="node-actions"><label><input type="checkbox" disabled={archived||busy} checked={!!t.done} onChange={e=>change('set-task',{taskId:t.id,done:e.target.checked})}/> 确认里程碑完成</label>
        <div className="row-actions">{!archived&&<a className="chip-link" href={'#'+base+'workspace/'+t.id}><Icon name="fileText" size={16}/>节点附件</a>}
        {!archived&&<button type="button" className="chip-link" onClick={()=>setSchedule({...t})}>里程碑日期与备注</button>}</div></div>
      {!archived&&<details className="workflow-arrange"><summary><span className="chevron"><Icon name="chevron" size={16}/></span>调整节点</summary><div className="switches">{['up','down','rename','remove'].map((action,i)=><button type="button" className="text-link" disabled={busy} key={action} onClick={async()=>{const title=action==='rename'?await askText({title:'节点名称',label:'节点名称',defaultValue:t.title}):'';if(action==='rename'&&!title||action==='remove'&&!(await confirm({title:'移除空节点',message:'移除空节点 '+t.title+'？',danger:true})))return;change('arrange-workflow',{nodeId:t.id,action,title});}}>{['上移','下移','重命名','移除空节点'][i]}</button>)}</div></details>}
      {(t.planned||t.actual)&&<p className="step-meta">{[t.planned&&'计划 '+t.planned,t.actual&&'完成 '+t.actual].filter(Boolean).map(item=><span key={item}>{item}</span>)}</p>}{t.note&&<p className="step-note">{t.note}</p>}
      {schedule?.id===t.id&&!archived&&<form className="record-form stack" onSubmit={e=>{e.preventDefault();change('task-dates',{taskId:t.id,planned:schedule.planned,actual:t.done?schedule.actual:'',note:schedule.note});}}>
        <DateField label="里程碑计划日期" value={schedule.planned} onChange={v=>setSchedule({...schedule,planned:v})}/>
        {!!t.done&&<DateField label="里程碑完成日期" value={schedule.actual} max={new Date().toLocaleDateString('sv-SE')} onChange={v=>setSchedule({...schedule,actual:v})}/>}
        <label>节点备注<textarea maxLength={2000} value={schedule.note} onChange={e=>setSchedule({...schedule,note:e.target.value})}/></label>
        <div className="switches"><button className="button primary" disabled={busy}>保存节点</button><button type="button" className="button secondary" onClick={()=>setSchedule(null)}>取消</button></div></form>}
      {t.steps.map(s=><div className="workflow-step" key={s.id}><div className="section-head step-line"><label><input type="checkbox" disabled={archived||busy} checked={!!s.actual} onChange={e=>change('toggle-step',{nodeId:t.id,id:s.id,done:e.target.checked,round:(s.history?.length||0)+1})}/> {s.title}</label>
        <div className="row-actions">{!archived&&<a className="chip-link" href={'#'+base+'workspace/'+s.id}><Icon name="fileText" size={16}/>附件</a>}
        {!archived&&<button type="button" className="chip-link" aria-label={'编辑步骤：'+s.title} onClick={()=>setEdit({nodeId:t.id,step:s})}><Icon name="edit" size={16}/>编辑</button>}</div></div>
        {!archived&&edit?.step?.id===s.id&&<div className="switches">{['up','down','remove'].map((action,i)=><button type="button" className="text-link" disabled={busy} key={action} onClick={async()=>{if(action==='remove'&&!(await confirm({title:'移除任务',message:'移除未开始的任务 '+s.title+'？',danger:true})))return;change('arrange-workflow',{nodeId:t.id,stepId:s.id,action});}}>{['上移任务','下移任务','移除未开始任务'][i]}</button>)}</div>}
        {(s.planned||s.actual||s.repeatable)&&<p className="step-meta">{[s.repeatable&&'第 '+((s.history?.length||0)+1)+' 次',s.planned&&'计划 '+s.planned,s.actual&&'完成 '+s.actual.replace('T',' ')].filter(Boolean).map(item=><span key={item}>{item}</span>)}</p>}{s.note&&<p className="step-note">{s.note}</p>}
        {(!!s.children?.length||!archived)&&<details className="subtasks"><summary><span className="chevron"><Icon name="chevron" size={16}/></span>小步骤{s.children?.length?'（'+s.children.filter(c=>c.actual).length+'/'+s.children.length+'）':''}</summary>{s.children?.map(c=><div key={c.id} className="workflow-step"><div className="section-head"><label><input type="checkbox" checked={!!c.actual} disabled={archived||busy} onChange={e=>change('toggle-child',{id:s.id,childId:c.id,nodeId:t.id,done:e.target.checked,round:s.history.length+1})}/> {c.title}</label>{!archived&&<button type="button" className="chip-link" onClick={()=>setEdit({nodeId:t.id,parent:s,step:c})}><Icon name="edit" size={16}/>编辑</button>}</div>{(c.actual||c.planned)&&<small>{[c.planned&&'计划 '+c.planned,c.actual&&'完成 '+c.actual.replace('T',' ')].filter(Boolean).join(' · ')}</small>}{c.note&&<p className="step-note">{c.note}</p>}</div>)}
          {!archived&&<button className="text-link" onClick={()=>setEdit({nodeId:t.id,parent:s})}><Icon name="plus" size={16}/> 添加小步骤</button>}
          {!archived&&edit?.parent?.id===s.id&&<StepForm key={edit.step?.id||'new-child'} nodeId={t.id} parent={s} step={edit.step} busy={busy} submit={change} cancel={()=>setEdit(null)}/>}</details>}
        {!archived&&!edit?.parent&&edit?.step?.id===s.id&&<StepForm key={s.id} nodeId={t.id} step={edit.step} busy={busy} submit={change} cancel={()=>setEdit(null)}/>}
        {s.repeatable&&s.actual&&!archived&&<button className="text-link" disabled={busy} onClick={()=>{setEdit(null);change('next-step-round',{nodeId:t.id,id:s.id,round:s.history.length+1});}}>开始下一次</button>}
        {!!s.history?.length&&<details><summary>历次记录（{s.history.length}）</summary>{s.history.map(h=><div className="step-note" key={h.round}><b>第 {h.round} 次 · {h.title}</b><br/>{h.planned&&'计划 '+h.planned+' · '}完成 {h.actual.replace('T',' ')}{h.note&&' · '+h.note}
          {h.children?.map((c,i)=><div key={i}>{c.title} · {c.planned&&'计划 '+c.planned+' · '}{c.actual?c.actual.replace('T',' '):'未完成'}{c.note&&' · '+c.note}</div>)}</div>)}</details>}</div>)}
      {!archived&&<button className="text-link" onClick={()=>setEdit({nodeId:t.id})}><Icon name="plus" size={16}/> 添加二级任务</button>}
      {edit?.nodeId===t.id&&!edit.step&&!edit.parent&&!archived&&<StepForm key={t.id} nodeId={t.id} busy={busy} submit={change} cancel={()=>setEdit(null)}/>}
    </details>)}
    {importing&&!archived&&<ImportDialog tasks={tasks} api={api} base={base} onClose={()=>openImport(false)} onImported={async result=>{openImport(false);report('已导入 '+result.added+' 个步骤，新建 '+result.createdNodes+' 个节点，跳过 '+result.skipped+' 个重复步骤。');try{await reload();}catch(e){fail(e.message);}}}/>}
  </section>;
}
