import './styles.css';
import './glass.css';
import {Overview,ProjectList,ProjectSearch} from './overview.jsx';
import {version as workbenchVersion} from '../../package.json';
import React, {useCallback, useEffect, useRef, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {ProjectPanel,ProjectNav} from './core.jsx';
import {LocalDesks} from './local-desks.jsx';
import {ApiPanel} from './api-panel.jsx';
import {BackupPanel} from './backup-panel.jsx';
import {CatalogPage,LibraryPage,ToolPage} from './resources.jsx';
import {McpPanel} from './mcp-panel.jsx';

import {projectLabel} from './overview-data.js';
import {PresetFields} from './workflow-packs.jsx';
import {Icon} from './icon.jsx';
import {UiFeedbackProvider} from './ui-feedback.jsx';

const nav={overview:['home','概览'],projects:['folder','我的项目'],library:['storage','知识库'],assistant:['layers','API 调用'],addons:['grid','附加组件'],desks:['layers','扩展台'],settings:['settings','设置']};
const themes=[['mint','淡青绿'],['blue','淡蓝'],['dark','夜雾深色']];
const addonSections=[['tools','本机工具'],['packs','任务流程包'],['plugins','插件管理'],['remote','已发布组件'],['other','其他组件']];
const pageFromHash=()=>{
  const hash=location.hash.slice(1);
  return Object.hasOwn(nav,hash)||/^projects\/[a-z0-9-]+\/(?:workspace(?:\/[a-z0-9-]+)?|finance|enrollment|qc|milestones(?:\/[a-z0-9-]+)?)$/i.test(hash)||/^(projects|assistant|library)\/[a-z0-9-]+$/i.test(hash)||/^tools\/[a-z0-9-]+(?:\/[a-z0-9-]+)?$/i.test(hash)||/^addons(?:\/(?:tools|packs|plugins|remote|other))?$/.test(hash)?hash:'overview';
};
function AddonsNav({section}){
  return <div className="project-branches" role="group" aria-label="附加组件">{addonSections.map(([slug,label])=><a key={slug} href={'#addons/'+slug} aria-current={section===slug?'page':undefined}>{label}</a>)}</div>;
}
async function api(name,input,{signal}={}){
  const options=input instanceof FormData?{method:'POST',body:input}:input?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)}:{};
  const response=await fetch('/api/'+name,{...options,signal}),data=await response.json();
  if(!response.ok) throw Error(data.error||'操作失败，请重试。');
  return data;
}
function Action({children,onClick,kind='primary',icon,disabled=false,type='button'}){
  return <button type={type} className={'button '+kind} onClick={onClick} disabled={disabled}>{icon&&<Icon name={icon} size={17}/>} {children}</button>;
}
function Editor({mode,state,onSave,onClose}){
  const [preset,setPreset]=useState({});
  const dialog=useRef(null),field=useRef(null),isProject=mode==='project';
  const [code,setCode]=useState(''),[short,setShort]=useState('');
  const [value,setValue]=useState(isProject?'':state.status==='unavailable'?state.root:''),[error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false);
  useEffect(()=>{dialog.current.showModal();field.current.focus();},[]);
  function dismiss(){dialog.current.close();onClose();}
  const title=isProject?'新建项目':'关联已有数据';
  async function browse(){
    setError('');setNotice('');setBusy(true);
    try{const result=await api('choose-folder',{});if(result.path)setValue(result.path);if(result.notice)setNotice(result.notice);}catch(e){setError(e.message);}finally{setBusy(false);}
  }
  async function save(e){
    e.preventDefault();if(!value.trim())return;
    setError('');setBusy(true);
    try{onSave(await api(isProject?'projects':'root',isProject?{name:value,code,short_name:short,...preset}:{mode,path:value}));}catch(ex){setError(ex.message);setBusy(false);}
  }
  return <dialog ref={dialog} aria-labelledby="dialog-title" onCancel={e=>{e.preventDefault();if(!busy)dismiss();}}>
    <form onSubmit={save}>
      <div className="section-head"><h2 id="dialog-title">{title}</h2><button type="button" className="icon-button" aria-label="关闭" onClick={dismiss} disabled={busy}><Icon name="close"/></button></div>
      {isProject&&<div className="form-grid"><label>项目编号<input ref={field} required maxLength={64} value={code} onChange={e=>setCode(e.target.value)}/></label><label>项目简称<input required maxLength={100} value={short} onChange={e=>setShort(e.target.value)}/></label></div>}
      <label htmlFor="input">{isProject?'项目名称':'已有个人版数据目录'}</label><div className="field-row"><input id="input" ref={isProject?undefined:field} required maxLength={isProject?100:1024} value={value} onChange={e=>setValue(e.target.value)} placeholder={isProject?undefined:'选择文件夹或粘贴完整路径'}/>{!isProject&&<Action kind="secondary" onClick={browse} disabled={busy}>浏览…</Action>}</div>
      {isProject&&<PresetFields api={api} value={preset} onChange={setPreset}/>}
      {notice&&<p className="hint" role="status">{notice}</p>}
      {error&&<p role="alert" className="error">{error}</p>}
      <div className="dialog-actions"><Action kind="secondary" onClick={dismiss} disabled={busy}>取消</Action><Action type="submit" disabled={busy||!value.trim()||isProject&&(!code.trim()||!short.trim()||preset.preset&&!preset.selected?.length)}>{busy?'处理中…':isProject?'创建项目':'关联数据'}</Action></div>
    </form>
  </dialog>;
}
function CommandPalette({projects,onClose,changeTheme}){
  const dialog=useRef(null),field=useRef(null),list=useRef(null);
  const [q,setQ]=useState(''),[cursorKey,setCursorKey]=useState('view:overview');
  const query=q.trim().toLowerCase();
  const views=Object.entries(nav).map(([id,[,label]])=> ({key:'view:'+id,group:'页面',label,run:()=>{location.hash=id;}}));
  const themeRows=themes.map(([value,label])=>({key:'theme:'+value,group:'外观',label:'外观：'+label,run:()=>changeTheme(value)}));
  const jumps=project=>{
    const short=project.short_name||project.code||project.name||'项目';
    return [['','概况'],['milestones','里程碑'],['qc','质控区'],['workspace','文件工作区']].map(([slug,name])=>({
      key:'jump:'+project.id+':'+(slug||'home'),group:short,label:short+' · '+name,
      run:()=>{location.hash='projects/'+project.id+(slug?'/'+slug:'');}
    }));
  };
  const matchProject=project=>[project.code,project.short_name,project.name].some(value=>String(value||'').toLowerCase().includes(query));
  const activeProjects=(projects||[]).filter(project=>project.status!=='archived');
  const recent=(activeProjects.length?activeProjects:projects||[]).slice(0,5);
  const pool=query?(projects||[]).filter(matchProject):recent;
  const base=[];
  views.forEach(item=>{if(!query||item.label.toLowerCase().includes(query))base.push(item);});
  if(query)pool.forEach(project=>base.push(...jumps(project)));
  else pool.forEach(project=>base.push({key:'proj:'+project.id,group:project.code||'项目',label:projectLabel(project)||project.name,kind:'project',project,run:()=>{location.hash='projects/'+project.id;}}));
  themeRows.forEach(item=>{if(query&&(item.label.toLowerCase().includes(query)||item.key.toLowerCase().includes(query)))base.push(item);});
  const focusId=cursorKey.startsWith('proj:')?cursorKey.slice(5):cursorKey.startsWith('jump:')?cursorKey.split(':')[1]:'';
  const focusAt=!query?base.findIndex(item=>item.kind==='project'&&item.project.id===focusId):-1;
  const items=focusAt>=0?[...base.slice(0,focusAt+1),...jumps(base[focusAt].project),...base.slice(focusAt+1)]:base;
  const active=Math.max(0,items.findIndex(item=>item.key===cursorKey));
  useEffect(()=>{const node=dialog.current;if(node&&!node.open)node.showModal();field.current?.focus();},[]);
  useEffect(()=>{list.current?.querySelector('.is-active')?.scrollIntoView({block:'nearest'});},[cursorKey,q,items.length]);
  function choose(item){if(!item)return;item.run();onClose();}
  function move(delta){
    if(!items.length)return;
    const index=items.findIndex(item=>item.key===cursorKey);
    const from=index<0?0:index;
    setCursorKey(items[(from+delta+items.length)%items.length].key);
  }
  return <dialog className="cmd-dialog" ref={dialog} aria-label="快捷跳转" onCancel={e=>{e.preventDefault();onClose();}} onMouseDown={e=>{if(e.target===dialog.current)onClose();}}>
    <form onSubmit={e=>{e.preventDefault();choose(items[active]);}}>
      <label className="cmd-search"><Icon name="search" size={16}/><input ref={field} className="seam" autoFocus aria-label="快捷跳转" placeholder="跳转到页面、项目或外观" value={q} onChange={e=>{setQ(e.target.value);setCursorKey('');}} onKeyDown={e=>{if(e.key==='ArrowDown'){e.preventDefault();move(1);}else if(e.key==='ArrowUp'){e.preventDefault();move(-1);}}}/></label>
      <div className="cmd-list" ref={list} role="listbox">{items.map((item,index)=><button type="button" role="option" aria-selected={index===active} className={'cmd-item'+(index===active?' is-active':'')} key={item.key} onMouseEnter={()=>setCursorKey(item.key)} onClick={()=>choose(item)}><span>{item.label}</span><small>{item.group}</small></button>)}
        {!items.length&&<p className="cmd-empty">没有匹配的跳转</p>}</div>
    </form>
  </dialog>;
}
function App(){
  const [theme,setTheme]=useState(()=>{try{const saved=localStorage.getItem('dm-appearance');return ['mint','blue','dark'].includes(saved)?saved:'mint';}catch{return 'mint';}});
  const [palette,setPalette]=useState(false);
  const [day,setDay]=useState(()=>new Date());
  useEffect(()=>{const next=new Date(day);next.setHours(24,0,0,0);const timer=setTimeout(()=>setDay(new Date()),Math.max(1,next-Date.now()));return()=>clearTimeout(timer);},[day]);
  function changeTheme(value){setTheme(value);try{localStorage.setItem('dm-appearance',value);}catch{}}
  useEffect(()=>{const onKey=e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){e.preventDefault();setPalette(open=>!open);}};window.addEventListener('keydown',onKey,true);return()=>window.removeEventListener('keydown',onKey,true);},[]);
  const [route,setPage]=useState(pageFromHash),[state,setState]=useState(null),[loadError,setLoadError]=useState(''),[editor,setEditor]=useState(null);
  const [page,child,toolProject,nodeId]=route.split('/');
  const projectId=page==='tools'?toolProject:child;
  const project=state?.projects.find(item=>item.id===projectId);
  const heading=useRef(null);
  const [collapsed,setCollapsed]=useState(false),[resume,setResume]=useState(null);
  const reportResume=useCallback(project=>setResume(project),[]);
  const workspaceButton=useRef(null),workspaceOpen=page==='projects'&&toolProject==='workspace';
  function toggleWorkspace(){location.hash='projects/'+projectId+(workspaceOpen?'':'/workspace');if(workspaceOpen)workspaceButton.current?.focus();}
  const refresh=()=>api('state').then(data=>{setState(data);setLoadError('');}).catch(e=>setLoadError(e.message));
  useEffect(()=>{refresh();const change=()=>{setPage(pageFromHash());setEditor(null);};window.addEventListener('hashchange',change);return()=>window.removeEventListener('hashchange',change);},[]);
  useEffect(()=>{heading.current?.blur();},[projectId]);
  const ready=state?.status==='ready';
  const navItem=id=><a key={id} title={nav[id][1]} href={'#'+id} aria-label={nav[id][1]} aria-current={page===id?'page':undefined} className={'nav-item '+(page===id?'active':'')}><Icon name={nav[id][0]}/><span>{nav[id][1]}</span></a>;
  return <div data-theme={theme} className={'shell page-'+page+(workspaceOpen?' workspace-open':'')+(collapsed?' sidebar-collapsed':'')}>
    <aside className="sidebar glass-layer"><div className="brand"><img src="/zongzi.png" alt="双粽子标识"/><div><strong>DM 工坊</strong></div><button type="button" className="icon-button sidebar-toggle" title={collapsed?'展开侧栏':'收起侧栏'} aria-label={collapsed?'展开侧栏':'收起侧栏'} onClick={()=>setCollapsed(value=>!value)}><Icon name="panelLeft" size={16}/></button></div>
      <nav aria-label="主导航"><small className="nav-group">工作</small>{navItem('overview')}{navItem('projects')}{project&&page==='projects'&&<ProjectNav id={project.id} section={toolProject}/>}<small className="nav-group">工具</small>{navItem('library')}{navItem('assistant')}{navItem('addons')}{page==='addons'&&<AddonsNav section={child||'tools'}/>}{navItem('desks')}</nav><div className="sidebar-bottom"><button type="button" className="cmd-trigger" title="快捷跳转" onClick={()=>setPalette(true)}><Icon name="search" size={14}/><span>快捷跳转</span><kbd>Ctrl K</kbd></button>{navItem('settings')}</div></aside>
    <div className="main">
    <main key={page}><header className="title-row"><div><h1 ref={heading} tabIndex={-1}>{page==='projects'&&projectId?(projectLabel(project)||'项目详情'):page==='overview'?'工坊概览':page==='tools'?'建库工具':nav[page][1]}</h1>
      {project&&page==='projects'&&projectId&&<span className="title-meta"><span className="status-tag">{project.status==='archived'?'已归档':'进行中'}</span><span className="count">{project.code||'待补编号'}</span><span className="count">节点 {project.completed}/{project.total}</span></span>}
      <span className="date">{day.toLocaleDateString('zh-CN',{month:'long',day:'numeric'})+' · '+day.toLocaleDateString('zh-CN',{weekday:'long'})}</span></div>
      <div className="page-actions">{ready&&page==='overview'&&<ProjectSearch projects={state.projects}/>}
        {ready&&page==='overview'&&resume&&<a className="button secondary resume-chip" href={'#projects/'+resume.id}><span>继续 · {projectLabel(resume)}</span><Icon name="arrow" size={16}/></a>}
        {ready&&(page==='overview'||page==='projects'&&!projectId)&&<Action icon="plus" onClick={()=>setEditor('project')}>新建项目</Action>}
        {page==='projects'&&project&&<button className="button primary" ref={workspaceButton} aria-expanded={workspaceOpen} aria-controls="project-workspace" onClick={toggleWorkspace}><Icon name="layers" size={17}/>{workspaceOpen?'收起工作区':'打开工作区'}</button>}</div></header>
    {loadError?<div className="card error" role="alert">{loadError} <button className="text-link" onClick={refresh}>重试</button></div>:!state?<p role="status">正在读取工作区…</p>:<>
    {!ready&&<div className="notice" role="alert">{state.message||'当前服务需要更新，请重新启动 DM 工坊。'} <button className="text-link" onClick={refresh}>重试</button>{page!=='settings'&&<a className="text-link" href="#settings">查看存储设置</a>}</div>}
    {ready&&page==='overview'&&<Overview projects={state.projects} api={api} today={day.toLocaleDateString('sv-SE')} onCreate={()=>setEditor('project')} onResume={reportResume}/>}
    {ready&&page==='projects'&&(projectId?(project?<ProjectPanel key={project.id} project={project} api={api} refresh={refresh} section={toolProject} nodeId={nodeId} workspaceOpen={workspaceOpen} closeWorkspace={toggleWorkspace}/>:<div className="card">未找到此项目。<a className="text-link" href="#projects">返回项目列表</a></div>):<><ProjectList projects={state.projects}/></>)}
    {ready&&page==='assistant'&&<ApiPanel key={route} api={api} project={project}/>}
    {page==='desks'&&<LocalDesks api={api}/>}
    {ready&&page==='addons'&&<div className="compact-project-nav"><AddonsNav section={child||'tools'}/></div>}
    {ready&&page==='addons'&&<CatalogPage api={api} section={child||'tools'}/>}
    {ready&&page==='library'&&<LibraryPage key={route} api={api} projects={state.projects} projectId={projectId}/>}
    {ready&&page==='tools'&&<ToolPage key={route} api={api} projects={state.projects} id={child} projectId={projectId}/>}
    {page==='settings'&&<div className="settings-layout"><section className="card config stack"><div className="section-head"><div className="section-name"><span className="tile"><Icon name="storage"/></span><h2>本机存储</h2></div><span className="status-tag">版本 {workbenchVersion}</span></div>{state.layout?<dl className="path"><dt>软件层</dt><dd>{state.layout.software}</dd><dt>组件目录</dt><dd>{state.layout.components||'未启用独立组件目录（使用内置与数据内配置）'}</dd><dt>插件目录</dt><dd>{state.layout.plugins}</dd><dt>数据目录</dt><dd>{state.root||'暂时无法读取存储位置'}</dd></dl>:<div className="path">{state.root||'暂时无法读取存储位置'}</div>}<div className="actions"><Action kind="secondary" icon="folder" onClick={()=>setEditor('open')}>关联已有数据</Action></div></section>
    <section className="card config appearance"><div className="section-head"><h2>外观</h2></div><div className="theme-options" aria-label="主题配色">{themes.map(([value,label])=><button className="button secondary" key={value} aria-pressed={theme===value} onClick={()=>changeTheme(value)}><span className={'theme-swatch '+value}/>{label}</button>)}</div></section>
    {ready&&<BackupPanel api={api}/>}
    {ready&&<McpPanel api={api} projects={state.projects}/>}</div>}
    </>}</main></div>
    {editor&&<Editor mode={editor} state={state} onClose={()=>setEditor(null)} onSave={data=>{setState(data);setEditor(null);if(data.createdProjectId)location.hash='projects/'+data.createdProjectId;}}/>}
    {palette&&<CommandPalette projects={state?.projects||[]} onClose={()=>setPalette(false)} changeTheme={changeTheme}/>}
  </div>;
}
createRoot(document.getElementById('root')).render(<UiFeedbackProvider><App/></UiFeedbackProvider>);
