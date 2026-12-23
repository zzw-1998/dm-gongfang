import React,{useEffect,useMemo,useState} from 'react';
import {Icon} from './icon.jsx';
import {overviewRows,projectLabel} from './overview-data.js';

const count=n=>n.toLocaleString('zh-CN');
export const projectTitle=projectLabel;
const matches=(p,q)=>[p.code,p.short_name,p.name].some(s=>s?.toLowerCase().includes(q.trim().toLowerCase()));

export function ProjectSearch({projects}){
  const [query,set]=useState(''),[focused,focus]=useState(false);
  const rows=query.trim()?projects.filter(p=>matches(p,query)):[];
  return <form className="project-finder" role="search" onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))focus(false);}} onSubmit={e=>{e.preventDefault();if(rows[0]){location.hash='projects/'+rows[0].id;set('');}}}>
    <label><Icon name="search" size={16}/><input className="seam" aria-label="搜索项目" placeholder="搜索项目…" value={query} onFocus={()=>focus(true)} onChange={e=>{set(e.target.value);focus(true);}} onKeyDown={e=>{if(e.key==='Escape'){set('');focus(false);}}}/></label>
    {focused&&query.trim()&&<div className="finder-results">{rows.length?rows.slice(0,8).map(p=><a key={p.id} href={'#projects/'+p.id} onClick={()=>set('')}><strong>{projectTitle(p)}</strong></a>):<p role="status">没有匹配项目</p>}</div>}
  </form>;
}

export function ProjectRow({p}){
  const title=projectTitle(p);
  return <a className="project-row" href={'#projects/'+p.id}><span className="folder-mini"><Icon name="folder" size={19}/></span><span className="project-row-copy">
    <strong>{title}</strong><small>{p.completed} / {p.total} 个节点</small>
    {!!p.total&&<progress aria-label={title+'节点进度'} value={p.completed} max={p.total}/>}</span>
    <span className="status-tag">{p.status==='archived'?'已归档':'进行中'}</span><Icon name="arrow" size={16}/></a>;
}

function Panel({title,countLabel,action,className='',children}){
  return <section className={'card dash-panel '+className}><div className="section-head"><div className="section-name"><h2>{title}</h2>{countLabel!=null&&<span className="count">{countLabel}</span>}</div>{action}</div>{children}</section>;
}
export function Overview({projects,api,onCreate,today,onResume}){
  const active=useMemo(()=>projects.filter(p=>p.status==='active'),[projects]);
  const [reading,setReading]=useState({details:{},busy:true,errors:0}),[attempt,retry]=useState(0);
  useEffect(()=>{
    const controller=new AbortController(),data={};let next=0,errors=0;
    setReading({details:{},busy:true,errors:0});
    async function worker(){
      while(next<active.length&&!controller.signal.aborted){
        const p=active[next++],part={};
        for(const topic of ['tasks','ledger','workspace']){
          if(controller.signal.aborted)return;
          try{part[topic]=await api('projects/'+p.id+'/'+topic,undefined,{signal:controller.signal});}catch{if(!controller.signal.aborted)errors++;}
        }
        data[p.id]=part;
      }
    }
    Promise.all(Array.from({length:Math.min(3,active.length)},worker)).then(()=>{if(!controller.signal.aborted)setReading({details:data,busy:false,errors});});
    return()=>controller.abort();
  },[api,active,attempt]);
  const {recent,alerts,events,enrollment,overdue}=useMemo(()=>overviewRows(active,reading.details,today),[active,reading.details,today]);
  useEffect(()=>{onResume?.(recent[0]||null);},[recent,onResume]);
  const reported=active.filter(p=>p.enrolled!=null);
  const sum=(group,key)=>group.reduce((s,p)=>s+p[key],0);
  const metrics=[
    ['folder','进行中项目',count(active.length),null,active.slice(0,2).map(projectTitle).join(' · ')||'暂无进行中项目'],
    ['check','已完成 / 总节点',count(sum(active,'completed')),count(sum(active,'total')),'按已确认的里程碑统计'],
    ['users','已登记入组人数',reported.length?count(sum(reported,'enrolled')):'待登记',null,reported.length?'各中心累计入组人数':'可在项目台账登记'],
    ['grid','已报入组项目',count(reported.length),count(active.length),'已登记中心累计数的项目']
  ];
  const none=(msg,icon)=><div className="quiet-empty"><span className="quiet-mark"><Icon name={icon} size={20}/></span><p>{reading.busy?'正在汇总…':reading.errors?'部分记录暂时无法读取':msg}</p></div>;
  return <div className="dashboard">
    <section className="summary-cards" aria-label="进行中项目汇总">{metrics.map(([icon,label,value,denom,sub])=><div className="summary-card glass-layer" key={label}><span className="stat-badge"><Icon name={icon} size={16}/></span><span className="stat-label">{label}</span><strong className={value==='待登记'?'unreported':''}>{value}{denom!=null&&<small> / {denom}</small>}</strong><p>{sub}</p></div>)}</section>
    {reading.errors>0&&<p className="read-error" role="status">部分项目记录暂时无法读取。 <button className="text-link" onClick={()=>retry(n=>n+1)}>重新读取</button></p>}
    <div className="dashboard-board">
      <Panel title="最近项目" className="recent-projects" countLabel={active.length} action={<a className="text-link" href="#projects">查看全部 <Icon name="arrow" size={14}/></a>}>
        {recent.length?<ul className="dash-list">{recent.slice(0,4).map(p=><li key={p.id}><ProjectRow p={p}/></li>)}</ul>:none('暂无进行中项目','folder')}</Panel>
      <Panel title="待办提醒" className="reminders" countLabel={overdue?overdue+' 逾期':null}>
        {alerts.length?<ul className="dash-list">{alerts.map((a,i)=><li key={i}><a className={'reminder-row '+a.urgency} href={a.url}><span className="state-dot"/><span><strong>{a.project} · {a.title}</strong><small>{a.detail}</small></span><em>{a.tag}</em></a></li>)}</ul>:none('暂无待办提醒','check')}</Panel>
      <Panel title="入组进度" className="enrollment-overview" countLabel="汇总">
        {enrollment.length?<ul className="dash-list">{enrollment.map(e=><li key={e.id}><a className="enrollment-row" href={e.url}><span><strong>{e.project}</strong><small>{e.enrolled==null?'待登记':count(e.enrolled)+' 人'}{e.target!=null?' / 目标 '+count(e.target):' · 目标待登记'}</small></span>
          {e.target>0&&e.enrolled!=null?<progress aria-label={e.project+'入组进度'} value={Math.min(e.enrolled,e.target)} max={e.target}/>:<span className="unreported-line" aria-hidden="true"/>}</a></li>)}</ul>:none('暂无项目入组记录','users')}</Panel>
      <Panel title="最近动态" className="recent-events">{events.length?<ul className="dash-list">{events.slice(0,15).map((e,i)=><li key={i}><a className="event-row" href={e.url}><time dateTime={e.at}>{new Date(e.time).toLocaleDateString('zh-CN',{month:'numeric',day:'numeric'})}</time><span><strong>{e.project}</strong> · {e.title}{e.detail&&<small>{e.detail}</small>}</span></a></li>)}</ul>:none('暂无项目动态','sparkles')}</Panel>
    </div></div>;
}
function storedProjectView(){
  try{return localStorage.getItem('dm.projects.view')==='list'?'list':'cards';}catch{return 'cards';}
}
function ProjectCard({p}){
  const title=projectTitle(p),pct=p.total?Math.round(p.completed*100/p.total):null;
  return <article className="project-card">
    <div className="project-card-top"><span className="count">{p.code||'待补编号'}</span><span className="status-tag">{p.status==='archived'?'已归档':'进行中'}</span></div>
    <a className="project-card-title" href={'#projects/'+p.id}>{title}</a>
    {p.name&&p.name!==title&&<p className="project-card-sub">{p.name}</p>}
    <div className="project-card-progress"><span>节点 {p.completed}/{p.total}</span><span>{pct==null?'':pct+'%'}</span>
      {!!p.total&&<progress aria-label={title+'节点进度'} value={p.completed} max={p.total}/>}
      <span className="project-card-enrolled">入组 {p.enrolled??'待登记'}</span></div>
    <div className="project-card-links"><a href={'#projects/'+p.id+'/milestones'}>里程碑</a><a href={'#projects/'+p.id+'/qc'}>质控区</a><a href={'#projects/'+p.id+'/workspace'}>工作区</a></div>
  </article>;
}
function ProjectListRow({p}){
  const title=projectTitle(p);
  return <div className="project-row project-list-row">
    <a className="project-row-main" href={'#projects/'+p.id}><span className="folder-mini"><Icon name="folder" size={19}/></span><span className="project-row-copy">
      <strong>{title}</strong><small>{p.completed} / {p.total} 个节点</small>
      {!!p.total&&<progress aria-label={title+'节点进度'} value={p.completed} max={p.total}/>}</span>
      <span className="status-tag">{p.status==='archived'?'已归档':'进行中'}</span></a>
    <span className="project-card-links"><a href={'#projects/'+p.id+'/milestones'}>里程碑</a><a href={'#projects/'+p.id+'/qc'}>质控区</a><a href={'#projects/'+p.id+'/workspace'}>工作区</a></span>
    <a className="project-row-go" href={'#projects/'+p.id} aria-label={'打开 '+title}><Icon name="arrow" size={16}/></a>
  </div>;
}
export function ProjectList({projects}){
  const [query,setQuery]=useState(''),[status,setStatus]=useState('all'),[view,setView]=useState(storedProjectView);
  const counts={all:projects.length,active:projects.filter(p=>p.status==='active').length,archived:projects.filter(p=>p.status==='archived').length};
  const matching=status==='all'?projects:projects.filter(p=>p.status===status),visible=matching.filter(p=>matches(p,query));
  function chooseView(next){setView(next);try{localStorage.setItem('dm.projects.view',next);}catch{}}
  return <section className="card projects project-directory"><div className="section-head"><div className="section-name"><h2>项目列表</h2><span className="count">{visible.length}</span></div>
    <div className="list-controls project-controls"><label className="search"><Icon name="search" size={16}/><input className="seam" aria-label="搜索项目" value={query} onChange={e=>setQuery(e.target.value)} placeholder="搜索编号、简称或名称"/></label>
    <div className="status-pills" role="group" aria-label="按项目状态筛选">{[['all','全部'],['active','进行中'],['archived','已归档']].map(([value,label])=><button type="button" key={value} aria-pressed={status===value} onClick={()=>setStatus(value)}>{label} {counts[value]}</button>)}</div>
    <div className="segmented" role="group" aria-label="项目视图">{[['cards','卡片'],['list','列表']].map(([value,label])=><button type="button" className="button" key={value} aria-pressed={view===value} onClick={()=>chooseView(value)}>{label}</button>)}</div></div></div>
    {visible.length?view==='cards'?<div className="project-cards">{visible.map(p=><ProjectCard key={p.id} p={p}/>)}</div>:<ul className="dash-list">{visible.map(p=><li key={p.id}><ProjectListRow p={p}/></li>)}</ul>:<div className="quiet-empty"><span className="quiet-mark"><Icon name="folder" size={20}/></span><p>{query?'没有匹配的项目':status==='archived'?'暂无已归档项目':status==='active'?'暂无进行中的项目':'暂无项目'}</p></div>}</section>;
}
