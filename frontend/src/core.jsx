import React,{useEffect,useState} from 'react';
import {LedgerPanel} from './ledger.jsx';
import {WorkflowPanel} from './workflow.jsx';
import {WorkspacePane} from './workspace.jsx';
import {QcPanel} from './qc.jsx';
import {projectLabel} from './overview-data.js';
import {useUiFeedback} from './ui-feedback.jsx';

const money=n=>new Intl.NumberFormat('zh-CN',{style:'currency',currency:'CNY'}).format((Number(n)||0)/100);
const figure=n=>Number(n||0).toLocaleString('zh-CN');
const closedQc=new Set(['已处理','不采纳']);
function byPlanned(a,b){
  if(!a.planned&&!b.planned)return 0;
  if(!a.planned)return 1;
  if(!b.planned)return -1;
  return a.planned<b.planned?-1:a.planned>b.planned?1:0;
}
function upcomingWork(tasks){
  const steps=[];
  for(const node of tasks||[]){
    if(node.done)continue;
    for(const step of node.steps||[]){
      if(!step.actual)steps.push({key:step.id||node.id+':'+step.title,nodeId:node.id,title:step.title,hint:node.title,planned:(step.planned||'').slice(0,10)});
    }
  }
  const bare=(tasks||[]).filter(node=>!node.done&&!(node.steps||[]).length).map(node=>({key:node.id,nodeId:node.id,title:node.title,hint:'',planned:(node.planned||'').slice(0,10)}));
  const pool=steps.length?[...steps,...bare]:(tasks||[]).filter(node=>!node.done).map(node=>({key:node.id,nodeId:node.id,title:node.title,hint:'',planned:(node.planned||'').slice(0,10)}));
  pool.sort(byPlanned);
  return {rows:pool.slice(0,5),done:(tasks||[]).length>0&&(tasks||[]).every(node=>node.done)};
}
function qcSnapshot(data){
  const topics=data?.topics||[];
  const items=topics.flatMap(topic=>topic.items||[]);
  return {topics:topics.length,items:items.length,open:items.filter(item=>!closedQc.has(item.status)).length};
}

export function ProjectNav({id,section}){
  const links=[['','项目概况'],['milestones','项目里程碑'],['finance','合同与开票'],['enrollment','入组进度'],['qc','质控区'],['workspace','文件工作区']];
  return <div className="project-branches" role="group" aria-label="项目目录">{links.map(([slug,label])=><a key={slug} href={'#projects/'+id+(slug?'/'+slug:'')} aria-current={(section||'')===slug?'page':undefined}>{label}</a>)}</div>;
}
export function ProjectPanel({project,api,refresh,section,nodeId,workspaceOpen,closeWorkspace}){
  const {toast}=useUiFeedback();
  const [editing,edit]=useState(false),[name,setName]=useState(project.name),[notes,setNotes]=useState(project.notes||'');
  const [tasks,setTasks]=useState([]),[tasksReady,setTasksReady]=useState(false),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const [addons,setAddons]=useState([]);
  const [code,setCode]=useState(project.code),[short,setShort]=useState(project.short_name);
  const [ledger,setLedger]=useState(undefined),[qc,setQc]=useState(undefined);
  const base='projects/'+project.id+'/';
  const archived=project.status==='archived';
  useEffect(()=>{
    let current=true;
    setTasksReady(false);
    api(base+'tasks').then(rows=>{if(current)setTasks(rows);}).catch(e=>{if(current)setError(e.message);}).finally(()=>{if(current)setTasksReady(true);});
    return ()=>{current=false;};
  },[project.id,base,api]);
  useEffect(()=>{
    let current=true;
    api('addons').then(result=>{if(current)setAddons(result.addons||[]);}).catch(e=>{if(current)setError(e.message);});
    return ()=>{current=false;};
  },[api]);
  useEffect(()=>{
    if(section)return;
    let current=true;
    api(base+'ledger').then(data=>{if(current)setLedger(data);}).catch(()=>{if(current)setLedger(null);});
    api(base+'qc').then(data=>{if(current)setQc(data);}).catch(()=>{if(current)setQc(null);});
    return ()=>{current=false;};
  },[section,project.id,base,api]);
  async function reloadTasks(){setTasks(await api(base+'tasks'));await refresh();}
  async function change(action,input={}){
    setBusy(true);setError('');
    try{
      await api(base+action,input);
      await reloadTasks();
      if(action==='edit'){edit(false);toast('已保存项目信息');}
      if(action==='archive')toast('项目已归档');
      if(action==='restore')toast('项目已恢复');
    }
    catch(e){setError(e.message);}finally{setBusy(false);}
  }
  if(workspaceOpen)return <div className="project-frame with-workspace"><WorkspacePane formNode={tasks.find(t=>t.id===nodeId)?.title||tasks.flatMap(t=>t.steps||[]).find(s=>s.id===nodeId)?.title||(nodeId?'节点':'')} key={project.id+'-'+(nodeId||'')} project={project} api={api} addons={addons} onClose={closeWorkspace}/>{error&&<p role="alert" className="error">{error}</p>}</div>;
  const ledgerReady=!!ledger;
  const centerCount=ledgerReady?(ledger.centers?.length||0):(project.centers||0);
  const enrolledValue=ledgerReady?ledger.summary?.enrolled:(project.enrolled??null);
  const financeKnown=ledger!==undefined;
  const financeEmpty=!ledgerReady||!ledger.contracts?.length;
  const milestonePct=project.total?Math.round(project.completed*100/project.total):null;
  const qcStats=qcSnapshot(qc);
  const next=upcomingWork(tasks);
  const today=new Date().toLocaleDateString('sv-SE');
  const formHref=tasks[0]?.id?'#projects/'+project.id+'/workspace/'+tasks[0].id:'#projects/'+project.id+'/workspace';
  const showEdit=editing&&!archived;
  return <div className="project-page"><div className="compact-project-nav"><ProjectNav id={project.id} section={section}/></div>
    {!section&&<section className="card proj-hero">
      {showEdit?<form className="stack" onSubmit={e=>{e.preventDefault();change('edit',{name,notes,code,short_name:short});}}>
        <label>项目编号<input required maxLength={64} value={code} onChange={e=>setCode(e.target.value)}/></label>
        <label>项目简称<input required maxLength={100} value={short} onChange={e=>setShort(e.target.value)}/></label>
        <label>项目名称<input value={name} maxLength={100} required onChange={e=>setName(e.target.value)}/></label>
        <label>项目备注<textarea value={notes} maxLength={4000} onChange={e=>setNotes(e.target.value)}/></label>
        <div className="actions"><button className="button primary" disabled={busy}>保存修改</button><button type="button" className="button secondary" onClick={()=>edit(false)}>取消</button></div>
      </form>:<>
        <div className="section-head">
          <div className="proj-hero-id"><h2>{projectLabel(project)}</h2><span className="count">{project.code||'待补'}</span><span className="status-tag">{archived?'已归档':'进行中'}</span><span className="count">建立日期 {new Date(project.created_at).toLocaleDateString('zh-CN')}</span></div>
          <div className="actions">{!archived&&<button className="button secondary" onClick={()=>{setName(project.name);setNotes(project.notes);setCode(project.code);setShort(project.short_name);edit(true);}}>编辑项目</button>}
          <button className="button secondary" disabled={busy} onClick={()=>change(archived?'restore':'archive')}>{archived?'恢复项目':'归档项目'}</button></div>
        </div>
        <details className="desk-details"><summary>查看项目全称</summary><p>{project.name}</p></details>
        {project.notes&&<p className="result-text">{project.notes}</p>}
        <div className="proj-quick-actions">
          <a className="chip-link" href={'#projects/'+project.id+'/workspace'}>打开文件工作区</a>
          <a className="chip-link" href={'#projects/'+project.id+'/qc'}>进入质控区</a>
          <a className="chip-link" href={formHref}>节点附件预填</a>
        </div>
      </>}
    </section>}
    {!section&&!showEdit&&<div className="proj-kpis" aria-label="项目指标">
      <a className="proj-kpi" href={'#projects/'+project.id+'/milestones'}><span className="proj-kpi-label">里程碑进度</span><strong>{project.completed} / {project.total}{milestonePct!=null&&<small> · {milestonePct}%</small>}</strong><progress aria-label="里程碑进度" value={project.completed} max={project.total||1}/><small>已完成 {project.completed} 项节点</small></a>
      <a className="proj-kpi" href={'#projects/'+project.id+'/enrollment'}><span className="proj-kpi-label">入组进度</span><strong className={enrolledValue==null?'unreported':''}>{enrolledValue==null?'待登记':figure(enrolledValue)}</strong><small>{centerCount} 个分中心</small></a>
      <a className="proj-kpi" href={'#projects/'+project.id+'/finance'}><span className="proj-kpi-label">合同与开票</span><strong className={financeEmpty?'unreported':''}>{!financeKnown?'…':financeEmpty?'待登记':money(ledger.summary?.amount)}</strong><small>{!financeKnown?'正在读取':financeEmpty?'尚未登记合同':'已登记 '+((ledger.invoices?.length)||0)+' 笔开票'}</small></a>
      <a className="proj-kpi" href={'#projects/'+project.id+'/qc'}><span className="proj-kpi-label">质控待处理</span><strong className={qc===undefined?'unreported':''}>{qc===undefined?'…':figure(qcStats.open)}</strong><small>{qc===undefined?'正在读取':'共 '+qcStats.items+' 条意见 · '+qcStats.topics+' 个主题'}</small></a>
    </div>}
    {!section&&!showEdit&&<section className="card proj-next"><div className="section-head"><h2>即将进行</h2></div>
      {!tasksReady?<div className="ui-skeleton" role="status" aria-label="正在读取里程碑"><span/><span/><span/></div>:next.done?<p className="result-text">当前里程碑节点已全部完成</p>:next.rows.length?<ul className="proj-next-list">{next.rows.map(row=>{const overdue=!!row.planned&&row.planned<today;return <li key={row.key}><a href={'#projects/'+project.id+'/milestones/'+row.nodeId}><span><strong>{row.title}</strong>{row.hint&&row.hint!==row.title&&<small>{row.hint}</small>}</span><span className={'proj-date'+(overdue?' is-overdue':'')}>{row.planned||'未排期'}</span></a></li>;})}</ul>:<p className="result-text">暂无里程碑节点</p>}
    </section>}
    {section==='milestones'&&(tasksReady?<WorkflowPanel workflow={project.workflow} tasks={tasks} archived={archived} api={api} base={base} reload={reloadTasks} focusNode={nodeId}/>:<section className="card"><div className="ui-skeleton" role="status" aria-label="正在读取项目里程碑"><span/><span/><span/></div></section>)}
    {['finance','enrollment'].includes(section)&&<LedgerPanel key={section} project={project} api={api} initialTab={section} standalone onSaved={refresh}/>}
    {section==='qc'&&<QcPanel project={project} api={api} archived={archived} />}
    {error&&<p role="alert" className="error">{error}</p>}
    <a className="text-link" href="#projects">返回项目列表</a>
  </div>;
}
