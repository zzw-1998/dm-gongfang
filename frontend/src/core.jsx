import React,{useEffect,useState} from 'react';
import {LedgerPanel} from './ledger.jsx';
import {WorkflowPanel} from './workflow.jsx';
import {WorkspacePane} from './workspace.jsx';
import {QcPanel} from './qc.jsx';
import {projectLabel} from './overview-data.js';
import {Icon} from './icon.jsx';

export function ProjectNav({id,section}){
  const links=[['','项目概况'],['milestones','项目里程碑'],['finance','合同与开票'],['enrollment','入组进度'],['qc','质控区'],['workspace','文件工作区']];
  return <div className="project-branches" role="group" aria-label="项目目录">{links.map(([slug,label])=><a key={slug} href={'#projects/'+id+(slug?'/'+slug:'')} aria-current={(section||'')===slug?'page':undefined}>{label}</a>)}</div>;
}
export function ProjectPanel({project,api,refresh,section,nodeId,workspaceOpen,closeWorkspace}){
  const [editing,edit]=useState(false),[name,setName]=useState(project.name),[notes,setNotes]=useState(project.notes||'');
  const [tasks,setTasks]=useState([]),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const [addons,setAddons]=useState([]);
  const [code,setCode]=useState(project.code),[short,setShort]=useState(project.short_name);
  const base='projects/'+project.id+'/';
  const archived=project.status==='archived';
  useEffect(()=>{
    let current=true;
    Promise.all([api(base+'tasks'),api('addons')]).then(([rows,result])=>{if(current){setTasks(rows);setAddons(result.addons);}}).catch(e=>{if(current)setError(e.message);});
    return ()=>{current=false;};
  },[base,api]);
  async function reloadTasks(){setTasks(await api(base+'tasks'));await refresh();}
  async function change(action,input={}){
    setBusy(true);setError('');
    try{
      await api(base+action,input);
      await reloadTasks();
      if(action==='edit')edit(false);
    }
    catch(e){setError(e.message);}finally{setBusy(false);}
  }
  if(workspaceOpen)return <div className="project-frame with-workspace"><WorkspacePane formNode={tasks.find(t=>t.id===nodeId)?.title||tasks.flatMap(t=>t.steps||[]).find(s=>s.id===nodeId)?.title||(nodeId?'节点':'')} key={project.id+'-'+(nodeId||'')} project={project} api={api} addons={addons} onClose={closeWorkspace}/>{error&&<p role="alert" className="error">{error}</p>}</div>;
  return <div className="project-page"><div className="compact-project-nav"><ProjectNav id={project.id} section={section}/></div>
    {!section&&<section className="card"><div className="section-head"><h2>项目概况</h2><span className="status-tag">{archived?'已归档':'进行中'}</span></div>
      {editing?<form className="stack" onSubmit={e=>{e.preventDefault();change('edit',{name,notes,code,short_name:short});}}>
        <label>项目编号<input required maxLength={64} value={code} onChange={e=>setCode(e.target.value)}/></label>
        <label>项目简称<input required maxLength={100} value={short} onChange={e=>setShort(e.target.value)}/></label>
        <label>项目名称<input value={name} maxLength={100} required onChange={e=>setName(e.target.value)}/></label>
        <label>项目备注<textarea value={notes} maxLength={4000} onChange={e=>setNotes(e.target.value)}/></label>
        <div className="actions"><button className="button primary" disabled={busy}>保存修改</button><button type="button" className="button secondary" onClick={()=>edit(false)}>取消</button></div>
      </form>:<><dl><div><dt>项目编号</dt><dd>{project.code||'待补'}</dd></div><div><dt>简称</dt><dd>{project.short_name||'待补'}</dd></div><div><dt>建立日期</dt><dd>{new Date(project.created_at).toLocaleDateString('zh-CN')}</dd></div>
        <div><dt>节点进度</dt><dd>{project.completed} / {project.total}{project.total?' · '+Math.round(project.completed*100/project.total)+'%':''}</dd></div></dl>
        <details className="desk-details"><summary>查看项目全称</summary><p>{project.name}</p></details>
        {project.notes&&<p className="result-text">{project.notes}</p>}
        <div className="actions">{!archived&&<button className="button secondary" onClick={()=>{setName(project.name);setNotes(project.notes);setCode(project.code);setShort(project.short_name);edit(true);}}>编辑项目</button>}
        <button className="button secondary" disabled={busy} onClick={()=>change(archived?'restore':'archive')}>{archived?'恢复项目':'归档项目'}</button></div></>}
    </section>}
    {section==='milestones'&&<WorkflowPanel workflow={project.workflow} tasks={tasks} archived={archived} api={api} base={base} reload={reloadTasks} focusNode={section==='milestones'?nodeId:null}/>}
    {['finance','enrollment'].includes(section)&&<LedgerPanel key={section} project={project} api={api} initialTab={section} standalone onSaved={refresh}/>}
    {section==='qc'&&<QcPanel project={project} api={api} archived={archived} />}
    {error&&<p role="alert" className="error">{error}</p>}
    <a className="text-link" href="#projects">返回项目列表</a>
  </div>;
}
