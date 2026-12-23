import {CrfIntake} from './crf-intake.jsx';
import {SopForms} from './sop-forms.jsx';
import React,{useEffect,useRef,useState} from 'react';
import {ToolPage} from './resources.jsx';
import {ApiPanel} from './api-panel.jsx';
import {ArtifactReview,FileExcerpt,statusLabel} from './artifact-review.jsx';
import {ReviewContext} from './review-context.jsx';
import {WorkspaceChat} from './workspace-chat.jsx';
import {Icon} from './icon.jsx';
import {FileDropField,useUiFeedback} from './ui-feedback.jsx';

const kinds=['其他资料','已脱敏 CRF','数据字典','DS','ECS','SDTM','QC','审阅报告','项目报告','目标模板'];
const extensions='.xlsx,.json,.csv,.pdf,.docx,.txt,.md,.log';
const actionTitles={file:'文件与版本',tools:'项目工具',upload:'导入文件',register:'登记产物',history:'运行与产物',answer:'AI 结果草稿',preflight:'发送核对',connections:'模型连接'};
const matches=(tool,file)=>!!file&&(tool?.accept||[tool?.source]).some(ext=>ext&&file.name.toLowerCase().endsWith(ext));
const usable=v=>v&&!['archived','invalid'].includes(v.state);
const fileExt=name=>name.split('.').at(-1).toUpperCase();
const dateTime=at=>new Date(at).toLocaleString('zh-CN');
function storedSplit(){
  try{const n=Number(localStorage.getItem('dm.ws.split'));return Number.isFinite(n)?Math.min(62,Math.max(28,Math.round(n))):44;}catch{return 44;}
}
function loadRecent(){
  try{
    const raw=JSON.parse(localStorage.getItem('dm.ws.recentTools')||'[]');
    if(!Array.isArray(raw))return [];
    const ids=[];
    for(const id of raw)if(typeof id==='string'&&id&&!ids.includes(id))ids.push(id);
    return ids.slice(0,3);
  }catch{return [];}
}
function saveSplit(n){try{localStorage.setItem('dm.ws.split',String(n));}catch{}}
function saveRecent(ids){try{localStorage.setItem('dm.ws.recentTools',JSON.stringify(ids));}catch{}}

function IntakeForm({mode,file,runItem,busy,onSave,onCancel}){
  const newVersion=mode==='version',output=mode==='register';
  return <form className="stack intake-form" onSubmit={e=>{e.preventDefault();onSave(new FormData(e.currentTarget));}}>
    {newVersion&&<strong>上传新版 · {file.name}</strong>}
    {output?<strong>{runItem.name}</strong>:<FileDropField label="选择文件" name="file" required accept={newVersion?'.'+fileExt(file.name).toLowerCase():extensions}/>}
    <label className="approval-check"><input type="checkbox" name="approved" value="yes" required/>已核对可留存内容（含隐藏页、批注及属性）</label>
    {!newVersion&&<details className="desk-details"><summary>文件用途与版本（选填）</summary><div className="stack">
      <label>文件用途<select name="kind" defaultValue="其他资料">{kinds.map(k=><option key={k}>{k}</option>)}</select></label>
      <label>标准版本<input name="standardVersion" maxLength={100}/></label><label>模板版本<input name="profileVersion" maxLength={100}/></label>
    </div></details>}
    <div className="switches"><button className="button primary" disabled={busy}>{output?'登记产物':'确认保存'}</button>
    <button className="button secondary" type="button" disabled={busy} onClick={onCancel}>取消</button></div></form>;
}

export function WorkspacePane({project,api,addons,formNode=''}){
  const {confirm}=useUiFeedback();
  const base='projects/'+project.id+'/workspace',activityUrl='runs?project='+encodeURIComponent(project.id),archived=project.status==='archived';
  const [tree,setTree]=useState({files:[],runs:[],library:[]}),[activity,setActivity]=useState([]),[busy,wait]=useState(false),[loading,setLoading]=useState(true);
  const [picked,pick]=useState(''),[versionId,pickVersion]=useState(''),[side,show]=useState(formNode?'tools':''),[toolId,setTool]=useState(formNode?'@forms':''),[source,setSource]=useState('');
  const [runItem,setRunItem]=useState(null),[message,report]=useState(''),[error,fail]=useState(''),[query,search]=useState(''),[status,filter]=useState('');
  const [profilesRevision,refreshProfiles]=useState(0),pane=useRef(null),desk=useRef(null),opener=useRef(null);
  const uploadBase=useRef(null),[formQuestion,setFormQuestion]=useState(null);
  const [previewHost,setPreviewHost]=useState(null);
  const [drafts,setDrafts]=useState([]),[draftId,chooseDraft]=useState(''),[session,newSession]=useState(0),[toolMenu,setToolMenu]=useState(false);
  const [split,setSplit]=useState(storedSplit),[focusRight,setFocusRight]=useState(false),[chatExpanded,setChatExpanded]=useState(false),[fresh,setFresh]=useState(false),[recent,setRecent]=useState(loadRecent);
  const freshTimer=useRef(0);
  const answer=drafts.find(d=>d.id===draftId)||drafts.at(-1);
  const file=tree.files.find(f=>f.id===picked),version=file?.versions.find(v=>v.id===versionId)||file?.versions[0],latest=file?.versions[0];
  const local=addons.filter(t=>t.local&&t.enabled!==false),tool=addons.find(t=>t.id===toolId&&t.enabled!==false);
  const visible=tree.files.filter(f=>f.name.toLowerCase().includes(query.trim().toLowerCase())&&(!status||f.versions.some(v=>v.state===status)));
  const read=()=>Promise.all([api(base),api(activityUrl)]);
  const reload=async()=>{const [t,r]=await read();setTree(t);setActivity(r);};
  useEffect(()=>{let active=true;read().then(([t,r])=>{if(active){setTree(t);setActivity(r);}}).catch(e=>{if(active)fail(e.message);}).finally(()=>{if(active)setLoading(false);});return()=>{active=false;};},[api,base,activityUrl]);
  function markFresh(){setFresh(true);window.clearTimeout(freshTimer.current);freshTimer.current=window.setTimeout(()=>setFresh(false),1200);}
  useEffect(()=>()=>window.clearTimeout(freshTimer.current),[]);
  function persistSplit(n){const v=Math.min(62,Math.max(28,Math.round(Number(n))));if(!Number.isFinite(v))return;setSplit(v);saveSplit(v);}
  function rememberTool(id){if(!id)return;setRecent(prev=>{const next=[id,...prev.filter(item=>item!==id)].slice(0,3);saveRecent(next);return next;});}
  function dragSplit(event){
    if(event.button!==0||!pane.current)return;
    event.preventDefault();
    const bounds=pane.current.getBoundingClientRect();
    const move=ev=>persistSplit(((ev.clientX-bounds.left)/bounds.width)*100);
    const end=()=>{window.removeEventListener('pointermove',move);window.removeEventListener('pointerup',end);window.removeEventListener('pointercancel',end);};
    window.addEventListener('pointermove',move);window.addEventListener('pointerup',end);window.addEventListener('pointercancel',end);
  }
  function open(view){
    if(!desk.current?.contains(document.activeElement))opener.current=document.activeElement;
    show(view);fail('');report('');
    if(view==='answer'||view==='preflight')markFresh();
    requestAnimationFrame(()=>{if(matchMedia('(max-width: 850px)').matches)desk.current?.scrollIntoView({block:'start'});});
  }
  function focusDraft(){open('answer');requestAnimationFrame(()=>requestAnimationFrame(()=>desk.current?.focus()));}
  function close(){show('');requestAnimationFrame(()=>{(opener.current?.isConnected?opener.current:pane.current)?.focus();});}
  async function act(fn){wait(true);fail('');report('');try{await fn();await reload();}catch(e){fail(e.message);}finally{wait(false);}}
  function chooseFile(f){
    const v=status?f.versions.find(row=>row.state===status):f.versions[0];pick(f.id);pickVersion(v.id);
    if(side==='tools'&&tool?.local&&matches(tool,f)&&usable(v))setSource(v.id);
    else open('file');
  }
  function chooseTool(id){
    const t=local.find(item=>item.id===id);setTool(id);setToolMenu(false);setSource(matches(t,file)&&usable(version)?version.id:'');
    if(id)rememberTool(id);
  }
  function selectLatest(f){const v=f.versions[0];if(!v)return null;pick(f.id);pickVersion(v.id);return v;}
  function quickReview(f,event){event.stopPropagation();if(!selectLatest(f))return;chooseTool('@review');open('tools');}
  function quickVersion(f,event){event.stopPropagation();const v=selectLatest(f);if(!v)return;uploadBase.current={file:f.id,version:v.id};open('version');}
  useEffect(()=>{
    if(!toolMenu)return;
    const closeMenu=event=>{if(event.key==='Escape')setToolMenu(false);};
    const away=event=>{if(!event.target.closest('.tool-switch'))setToolMenu(false);};
    document.addEventListener('keydown',closeMenu);document.addEventListener('mousedown',away);
    return()=>{document.removeEventListener('keydown',closeMenu);document.removeEventListener('mousedown',away);};
  },[toolMenu]);
  const builtins=[
    {id:'@intake',name:'CRF 解析与人工脱敏',blurb:'读取空白 CRF，逐项确认脱敏范围',icon:'shield',group:'flow',show:!archived&&local.some(item=>item.id==='crf-precheck')},
    {id:'@forms',name:'节点附件预填',blurb:'预填节点开放字段并保存到工作区',icon:'fileText',group:'flow',show:!archived},
    {id:'@review',name:'准备专业审阅',blurb:'核对材料范围后发起专业审阅',icon:'sparkles',group:'flow',show:true}
  ].filter(item=>item.show);
  const bucket=item=>{const text=((item.name||'')+' '+(item.id||'')).toLowerCase();if(/九表|字典|脱敏自查/.test(text)||(/crf|字典/.test(text)&&/qc|自查|解析/.test(text)))return 'crf';if(/dataset|ecs|规则|结构转换|工作室|sdtm/.test(text))return 'ds';return 'other';};
  function toolBlurb(item){
    const text=((item.name||'')+' '+(item.id||'')).toLowerCase();
    if(/九表/.test(item.name||''))return '核对 CRF 字段与填写完整性';
    if(/字典/.test(item.name||''))return '检查字典编码与受控术语';
    if(/脱敏/.test(item.name||''))return '扫描脱敏范围并登记自查结果';
    if(/ecs/.test(text))return '校验 ECS 结构与编辑检查规则';
    if(/sdtm|转换|dataset/.test(text))return '核对数据集结构与标准映射';
    if(/规则|qc/.test(text))return '运行规则校验并查看提示';
    if(/工作室/.test(item.name||''))return '打开配套工作室处理当前文件';
    return '在当前项目中运行此组件';
  }
  const pluginCards=addons.filter(item=>item.enabled!==false&&item.local).map(item=>{const group=bucket(item);return {id:item.id,name:item.name,blurb:toolBlurb(item),icon:group==='crf'?'fileText':group==='ds'?'layers':'wrench',group,tool:item};});
  const recommended=file&&usable(version)?pluginCards.filter(item=>matches(item.tool,file)):[];
  const catalog=[...builtins,...pluginCards];
  const recentVisible=recent.map(id=>catalog.find(item=>item.id===id)).filter(Boolean);
  const currentTool=catalog.find(item=>item.id===toolId);
  const toolName=currentTool?.name||'项目工具';
  const blocks=[['flow','常用工作流',builtins],['crf','CRF 与字典 QC',pluginCards.filter(item=>item.group==='crf')],['ds','DS / ECS 与标准校验',pluginCards.filter(item=>item.group==='ds')],['other','其他工具',pluginCards.filter(item=>item.group==='other')]].filter(([, ,items])=>items.length);
  function renderTools(items,menu){return <div className={menu?'tool-menu-group':'tool-grid'}>{items.map(item=>{const on=toolId===item.id;return <button type="button" role={menu?'menuitem':undefined} className={(menu?'menu-row':'tool-card')+' tone-'+(item.group||'flow')+(on?' is-current':'')} key={item.id} onClick={()=>chooseTool(item.id)}><span className="tool-glyph"><Icon name={item.icon||'wrench'} size={menu?16:20}/></span><span className="tool-copy"><strong>{item.name}</strong><small>{item.blurb}</small></span>{menu?<span className="menu-mark">{on&&<Icon name="check" size={16}/>}</span>:<Icon name="chevron" size={16}/>}</button>;})}</div>;}
  function toolGroups(menu){return <div className={menu?'tool-menu-list':'tool-catalog'}>{recommended.length>0&&<section className="tool-group is-recommend"><h3>推荐用于当前文件</h3>{renderTools(recommended,menu)}</section>}{blocks.map(([key,title,items])=><section className={'tool-group tone-'+key} key={key}><h3>{title}</h3>{renderTools(items,menu)}</section>)}</div>;}
  function toolsForFile(){setTool('');setSource(usable(version)?version.id:'');open('tools');}
  function imported(data){
    act(async()=>{
      let out;
      if(side==='register')out=await api(base+'/from-run',{runId:runItem.id,index:runItem.index,kind:data.get('kind')||'其他资料',standardVersion:data.get('standardVersion'),profileVersion:data.get('profileVersion'),approved:data.get('approved')==='yes'});
      else{
        if(side==='version'){data.set('fileId',uploadBase.current.file);data.set('base',uploadBase.current.version);}
        out=await api(base+'/import',data);
      }
      pick(out.fileId);pickVersion(out.id);show('file');search('');filter('');
      report(out.unchanged?'相同内容已登记。':'已保存 V'+out.version+'。');
    });
  }
  function clearChat(){setDrafts([]);chooseDraft('');setFormQuestion(null);newSession(n=>n+1);if(side==='answer')close();}
  function askResult(r,packet){
    const entry={id:r.resultId,ticket:r.ticket,content:r.reply,name:'AI 结果-'+r.resultId.slice(0,8)+'.md',refs:packet.inputs,model:packet.model};
    setDrafts(old=>[...old,entry]);chooseDraft(entry.id);open('answer');
  }
  function editDraft(key,value){setDrafts(old=>old.map(d=>d.id===answer.id?{...d,[key]:value}:d));}
  async function openSaved(out){
    await reload();if(!out)return;
    search('');filter('');pick(out.fileId);pickVersion(out.id);open('file');report('已保存到项目文件 · V'+out.version);
  }
  async function saveDraft(){
    if(!answer||busy)return;wait(true);fail('');
    try{const out=await api('projects/'+project.id+'/review/chat-save',{ticket:answer.ticket,content:answer.content,name:answer.name,confirm:true});
      clearChat();await openSaved(out);
    }catch(e){fail(e.message);}finally{wait(false);}
  }
  async function edit(reset=false){
    if(reset&&!(await confirm({title:'重建工作副本',message:'用最新版重建工作副本？请先保留副本中需要的修改。',danger:true})))return;
    act(async()=>{const out=await api(base+'/edit',{fileId:file.id,base:latest.id,reset});report(out.notice||'已请求本机软件打开工作副本。保存后可在这里确认新版。');});
  }
  const deskTitle=side==='version'?'上传新版':actionTitles[side];
  return <aside className={'workspace-pane studio'+(side?' desk-open':'')+(side&&focusRight?' focus-right':'')+(chatExpanded?' chat-expanded':'')} style={side&&!focusRight?{'--ws-left':split+'%'}:undefined} aria-label="项目工作区" id="project-workspace" tabIndex={-1} ref={pane}>
    <div className="workspace-center">
      <section className="desk-files" aria-label="项目文件">
        <div className="section-head"><div className="section-name"><Icon name="folder"/><h2>项目文件</h2><small className="count">{tree.files.length}</small></div>
          {!archived&&<button className="button secondary" disabled={busy} onClick={()=>open('upload')}><Icon name="plus" size={16}/>导入文件</button>}</div>
        <div className="desk-toolbar"><label className="desk-search"><Icon name="search" size={16}/><input className="seam" aria-label="筛选文件名" placeholder="搜索文件" value={query} onChange={e=>search(e.target.value)}/></label>
          <button className="button secondary tool-launch" onClick={toolsForFile}><Icon name="grid" size={16}/>工具</button></div>
        {tree.files.length>0&&<div className="status-pills" role="group" aria-label="按产物状态筛选"><button type="button" aria-pressed={status===''} onClick={()=>filter('')}>全部</button>{Object.entries(statusLabel).map(([k,n])=><button type="button" key={k} aria-pressed={status===k} onClick={()=>filter(k)}>{n}</button>)}</div>}
        <div className="desk-file-list">{visible.map(f=>{const v=status?f.versions.find(row=>row.state===status):f.versions[0];const head=f.versions[0];if(!v)return null;return <div key={f.id} className={'desk-file'+(f.id===picked?' is-current':'')}><button type="button" className="desk-file-main" aria-pressed={f.id===picked} onClick={()=>chooseFile(f)}><span className={'file-format format-'+fileExt(f.name).toLowerCase()}>{fileExt(f.name)}</span><span className="file-name">{f.name}</span><small>V{v.version}</small></button>{head&&<span className="desk-file-actions"><a className="chip-link" href={'/api/'+base+'/versions/'+head.id} download onClick={e=>e.stopPropagation()}>下载</a><button type="button" className="chip-link" onClick={e=>quickReview(f,e)}>审阅</button>{!archived&&<button type="button" className="chip-link" onClick={e=>quickVersion(f,e)}>新版</button>}</span>}</div>;})}
        {!visible.length&&<div className="quiet-empty">{loading?<p>正在读取文件…</p>:<><span className="quiet-mark"><Icon name={tree.files.length?'search':'folder'} size={20}/></span><p>{tree.files.length?'没有匹配的文件':'暂无项目文件'}</p>{!tree.files.length&&<small>导入文件后即可预览、筛选，并交给右侧工具处理。</small>}</>}</div>}</div>
        <div className="file-sources"><button className="chip-link" type="button" onClick={()=>open('history')}><Icon name="layers" size={16}/>运行与产物{activity.length?'（'+activity.length+'）':''}</button>
          <a className="chip-link" href={'#library/'+project.id}><Icon name="storage" size={16}/>项目知识库{tree.library.length?'（'+tree.library.length+'）':''}</a></div>
      </section>
      <WorkspaceChat key={session} draft={formQuestion} api={api} project={project} files={tree.files} configure={()=>open('connections')} profilesRevision={profilesRevision} previewHost={previewHost} onPreflight={()=>open('preflight')} hasDrafts={!!drafts.length} onResult={askResult} onClear={clearChat} onShow={id=>{if(id)chooseDraft(id);open('answer');}} expanded={chatExpanded} onToggleExpand={()=>setChatExpanded(value=>!value)} onFocusDraft={focusDraft}/>
      {error&&!side&&<p role="alert" className="error">{error}</p>}
    </div>
    {side&&!focusRight&&<div className="studio-resizer" role="separator" aria-orientation="vertical" aria-label="调整左右栏宽度" aria-valuemin={28} aria-valuemax={62} aria-valuenow={split} tabIndex={0} onPointerDown={dragSplit} onDoubleClick={()=>persistSplit(44)} onKeyDown={event=>{if(event.key==='ArrowLeft'){event.preventDefault();persistSplit(split-2);}else if(event.key==='ArrowRight'){event.preventDefault();persistSplit(split+2);}}}/>}
    {side&&<section className={'desk-surface'+(fresh?' is-fresh':'')} ref={desk} tabIndex={-1} aria-label="工具与编辑区">
      <header className="section-head desk-heading desk-head"><h2>{deskTitle}</h2><div className="desk-head-actions"><button type="button" className="chip-link" aria-pressed={focusRight} title={focusRight?'恢复双栏':'专注右侧'} onClick={()=>setFocusRight(value=>!value)}><Icon name="panelLeft" size={16}/>{focusRight?'退出专注':'专注右侧'}</button><button className="icon-button" aria-label="关闭操作区" onClick={close}><Icon name="close" size={16}/></button></div></header>
      {side==='tools'&&toolId&&<div className="tool-top"><button type="button" className="chip-link" onClick={()=>chooseTool('')}><Icon name="back" size={16}/>全部工具</button><div className="tool-current">{currentTool&&<span className={'tool-glyph tone-'+(currentTool.group||'flow')}><Icon name={currentTool.icon||'wrench'} size={16}/></span>}<h2>{toolName}</h2></div><div className="tool-switch"><button type="button" className="button secondary" aria-expanded={toolMenu} aria-haspopup="menu" onClick={()=>setToolMenu(value=>!value)}>切换工具 <Icon name="chevron" size={16}/></button>{toolMenu&&<div className="tool-popover glass-layer" role="menu">{toolGroups(true)}</div>}</div></div>}
      <div className="desk-body">{message&&<p role="status" className="notice-inline">{message}</p>}{error&&<p role="alert" className="error">{error}</p>}
      {['upload','version','register'].includes(side)&&!archived&&<IntakeForm key={side+picked} mode={side} file={file} runItem={runItem} busy={busy} onSave={imported} onCancel={close}/>}
      {side==='file'&&file&&version&&<section key={version.id} className="file-inspector stack">
        <div className="inspected-file"><span className={'file-format format-'+fileExt(file.name).toLowerCase()}>{fileExt(file.name)}</span><h3>{file.name}</h3></div>
        <label>确认版本<select value={version.id} onChange={e=>pickVersion(e.target.value)}>{file.versions.map(v=><option value={v.id} key={v.id}>V{v.version} · {dateTime(v.at)}</option>)}</select></label>
        <FileExcerpt base={base} version={version} api={api}/>
        <div className="switches">{!archived&&usable(version)&&local.some(t=>matches(t,file))&&<button className="button primary" onClick={toolsForFile}>选择处理工具</button>}
          <a className="button secondary" href={'/api/'+base+'/versions/'+version.id} download>下载此版</a></div>
        {!archived&&version.id===latest.id&&<div className="switches">{/\.(xlsx|docx)$/i.test(file.name)&&<button className="button secondary" disabled={busy} onClick={()=>edit()}>编辑工作副本</button>}
          <button className="text-link" disabled={busy} onClick={()=>{uploadBase.current={file:file.id,version:latest.id};open('version');}}>上传新版</button></div>}
        {file.editing&&<div className="stack"><a className="text-link" href={'/api/'+base+'/drafts/'+file.id} download>下载工作副本</a>
          {!archived&&(file.editing===latest.id?<button className="button secondary" disabled={busy} onClick={()=>act(async()=>{const v=await api(base+'/commit',{fileId:file.id});pickVersion(v.id);report(v.unchanged?'工作副本与当前版一致。':'已确认 V'+v.version+'。');})}>确认工作副本为新版</button>:<button className="button secondary" onClick={()=>edit(true)}>从最新版本重建副本</button>)}</div>}
        <ArtifactReview base={base} file={file} version={version} api={api} archived={archived} reload={reload}/>
      </section>}
      {side==='preflight'&&<div ref={setPreviewHost}/>}
      {side==='answer'&&answer&&<section className="stack answer-sheet"><div className="section-head"><h3>本次答复</h3><small>{answer.model}</small></div>
        {drafts.length>1&&<label>本次会话草稿<select disabled={busy} value={answer.id} onChange={e=>chooseDraft(e.target.value)}>{drafts.map((d,i)=><option value={d.id} key={d.id}>第 {i+1} 次答复</option>)}</select></label>}
        {answer.refs.length>0&&<details><summary>引用文件 · {answer.refs.length}</summary>{answer.refs.map((v,i)=><p key={v.id}>F{i+1} · {v.name} · V{v.version}</p>)}</details>}
        <label>结果文件名<input aria-label="结果文件名" maxLength={150} value={answer.name} onChange={e=>editDraft('name',e.target.value)} disabled={busy}/></label>
        <label>正文<textarea aria-label="正文" rows={14} maxLength={32000} value={answer.content} onChange={e=>editDraft('content',e.target.value)} disabled={busy}/></label>
        <small>支持 .md、.txt、.docx。保存选中的结果后清空本次会话和其余草稿。</small>
        <div className="switches"><button type="button" className="button primary" disabled={busy||archived||!answer.content.trim()} onClick={saveDraft}>确认保存到工作区</button><button type="button" className="text-link" disabled={busy} onClick={clearChat}>放弃并清空会话</button></div></section>}
      {side==='tools'&&<div className="stack tool-stage">
        {!toolId&&!!recentVisible.length&&<div className="recent-tools" aria-label="最近使用工具"><span>最近使用</span>{recentVisible.map(item=><button type="button" key={item.id} onClick={()=>chooseTool(item.id)}>{item.name}</button>)}</div>}
        {!toolId&&toolGroups(false)}
        {toolId==='@intake'&&!archived&&<CrfIntake api={api} project={project} onSaved={openSaved}/>}
        {toolId==='@forms'&&!archived&&<SopForms onReview={question=>{setFormQuestion({question});pane.current?.querySelector('.chat-compose textarea')?.focus();}} api={api} project={project} onSaved={openSaved} initial={formNode}/>}
        {toolId==='@review'&&<ReviewContext key={version?.id||'project'} initialVersion={version?.id} initialKind={file?.kind} project={project} tree={tree} api={api}/>}
        {tool?.local&&!archived&&<ToolPage key={tool.id+source} api={api} id={tool.id} projects={[project]} projectId={project.id} embedded workspaceFiles={tree.files} initialSource={source} onResult={openSaved}/>}
        {tool?.local&&archived&&<p>项目已归档，可在运行记录中下载产物。</p>}
        {tool&&!tool.local&&<a className="button secondary" href={tool.entry} target="_blank" rel="noopener noreferrer">打开 {tool.name}</a>}
      </div>}
      {side==='connections'&&<ApiPanel api={api} project={project} embedded manageOnly onProfilesChanged={()=>refreshProfiles(n=>n+1)}/>}
      {side==='history'&&<div className="stack"><button className="text-link" disabled={busy} onClick={()=>act(async()=>{})}>刷新运行记录</button>
        {!activity.length&&!tree.runs.length&&<div className="quiet-empty"><span className="quiet-mark"><Icon name="layers" size={20}/></span><p>暂无运行记录</p></div>}
        {tree.runs.map(r=><details className="desk-details" key={r.id}><summary>{local.find(t=>t.id===r.tool)?.name||r.tool} · {dateTime(r.at)}</summary>
          {r.inputs?.length>0&&<p>{r.inputs.map(i=>i.name+' V'+i.version).join(' / ')}</p>}
          {r.files.map((name,i)=>{const registered=tree.files.find(f=>f.versions.some(v=>v.origins.some(o=>o.run_id===r.id&&o.output_index===i)));return <div key={i} className="section-head output-row"><a className="text-link" href={'/api/tool-runs/'+r.id+'/'+i} download>{name}</a>{registered?<button className="text-link" onClick={()=>{const v=registered.versions.find(v=>v.origins.some(o=>o.run_id===r.id&&o.output_index===i));pick(registered.id);pickVersion(v.id);filter('');search('');open('file');}}>在文件树中查看</button>:!archived&&<button className="text-link" onClick={()=>{setRunItem({id:r.id,index:i,name});open('register');}}>归入文件树</button>}</div>;})}</details>)}
        {activity.map(r=><div className="section-head output-row" key={r.id}><small>{r.capability} · {r.status} · {dateTime(r.started)}</small>{r.status==='running'&&<button className="text-link" onClick={()=>act(()=>api('runs/cancel',{id:r.id}))}>取消运行</button>}</div>)}</div>}
      </div></section>}
  </aside>;
}
