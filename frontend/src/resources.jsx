import {projectLabel} from './overview-data.js';
import React,{useEffect,useState} from 'react';
import {PackCatalog} from './workflow-packs.jsx';
import {BatchLibrary} from './batch-library.jsx';
import {IndexEditor,KnowledgeSearch} from './knowledge.jsx';
import {FileDropField,useUiFeedback} from './ui-feedback.jsx';
import {Icon} from './icon.jsx';

export function LibraryPage({api,projects,projectId=''}){
  const [files,setFiles]=useState([]),[query,search]=useState(''),[kind,setKind]=useState('其他'),[version,setVersion]=useState(''),[kindFilter,setKindFilter]=useState('');
  const [project,select]=useState(projectId),[error,setError]=useState(''),[busy,setBusy]=useState(false),[upload,show]=useState(false);
  const [editing,editIndex]=useState(null),[message,notify]=useState(''),[revision,refresh]=useState(0);
  function indexed(msg){notify(msg);refresh(n=>n+1);}
  useEffect(()=>{api('library').then(setFiles).catch(e=>setError(e.message));},[api]);
  async function save(e){
    e.preventDefault();const form=new FormData(e.currentTarget);setBusy(true);setError('');
    try{setFiles(await api('library/upload',form));show(false);setVersion('');}catch(ex){setError(ex.message);}finally{setBusy(false);}
  }
  const coreKinds=['SOP','DS','ECS','方案','标准','其他'];
  const scoped=files.filter(f=>!projectId||f.project_id===projectId);
  const extras=[...new Set(scoped.map(f=>f.kind).filter(k=>k&&!coreKinds.includes(k)))];
  const kindPills=[...coreKinds.filter(k=>scoped.some(f=>f.kind===k)),...extras];
  const q=query.trim().toLowerCase();
  const visible=scoped.filter(f=>(!q||[f.name,f.kind,f.version].some(v=>String(v||'').toLowerCase().includes(q)))&&(!kindFilter||f.kind===kindFilter));
  return <div className="library-layout"><section className="card stack library-documents"><div className="section-head"><h2>{projectId?'项目资料':'本机资料'} <span className="count">{visible.length}</span></h2><button className="button primary" onClick={()=>show(!upload)}>{upload?'收起':'添加资料'}</button></div>
    {upload&&<form className="record-form stack" onSubmit={save}><FileDropField label="文件（最多 32 MB）" name="file" required/><div className="form-grid"><label>分类<select name="kind" value={kind} onChange={e=>setKind(e.target.value)}>{['DS','ECS','方案','SOP','标准','其他'].map(k=><option key={k}>{k}</option>)}</select></label><label>版本<input name="version" maxLength={64} value={version} onChange={e=>setVersion(e.target.value)}/></label><label>关联项目<select name="project_id" value={project} onChange={e=>select(e.target.value)}>{!projectId&&<option value="">通用资料</option>}{projects.filter(p=>!projectId||p.id===projectId).map(p=><option key={p.id} value={p.id}>{projectLabel(p)}</option>)}</select></label></div><button className="button primary" disabled={busy}>保存资料</button></form>}
    {upload&&<BatchLibrary key={project} api={api} project={project} onDone={async()=>{setFiles(await api('library'));refresh(n=>n+1);}}/>}
    {error&&<p role="alert" className="error">{error}</p>}
    {files.length>0&&<label className="search"><Icon name="search" size={16}/><input className="seam" aria-label="搜索资料" placeholder="按文件名、分类或版本搜索" value={query} onChange={e=>search(e.target.value)}/></label>}
    {scoped.length>0&&<div className="status-pills" role="group" aria-label="按分类筛选"><button type="button" aria-pressed={kindFilter===''} onClick={()=>setKindFilter('')}>全部 {scoped.length}</button>{kindPills.map(k=><button type="button" key={k} aria-pressed={kindFilter===k} onClick={()=>setKindFilter(k)}>{k} {scoped.filter(f=>f.kind===k).length}</button>)}</div>}
    {visible.length?<ul className="list">{visible.map(f=><li key={f.id} className="section-head"><span className="doc-kind-badge">{f.kind}</span><div className="doc-copy"><strong>{f.name}</strong><small>{[f.version,projectLabel(projects.find(p=>p.id===f.project_id))||'通用资料'].filter(Boolean).join(' · ')}</small></div><div className="switches"><button className="text-link" onClick={()=>{editIndex(f);notify('');}}>管理索引</button><a className="text-link" href={'/api/library/'+f.id+'/file'} download>下载</a></div></li>)}</ul>:<div className="quiet-empty"><span className="quiet-mark"><Icon name="storage" size={20}/></span><p>{query||kindFilter?'没有匹配资料':'暂无资料'}</p>{!query&&!kindFilter&&<small>添加资料后即可建立索引，并在右侧检索。</small>}</div>}
    {editing&&<IndexEditor key={editing.id} file={editing} api={api} onClose={()=>editIndex(null)} onUpdate={indexed}/>}
    {message&&<p role="status">{message}</p>}

    {projectId&&<a className="text-link" href={'#projects/'+projectId}>返回项目</a>}
  </section><div className="card library-search"><KnowledgeSearch api={api} projects={projects} projectId={projectId} revision={revision}/></div></div>;
}

export function CatalogPage({api,section='tools'}){
  const current=['tools','packs','plugins','remote','other'].includes(section)?section:'tools';
  const [extensionSha,enterSha]=useState('');
  const [catalog,set]=useState({local:[],remote:[],lastChecked:''}),[registered,reg]=useState([]),[busy,wait]=useState(false),[error,fail]=useState('');
  const {confirm}=useUiFeedback();
  const readRegistered=()=>api('addons').then(r=>reg(r.addons.filter(a=>!a.local&&!a.managed)));
  useEffect(()=>{Promise.all([api('catalog').then(set),readRegistered()]).catch(e=>fail(e.message));},[api]);
  async function act(fn){wait(true);fail('');try{await fn();}catch(e){fail(e.message);}finally{wait(false);}}
  const change=(id,action,version)=>act(async()=>{set(await api('catalog/lifecycle',{id,action,version}));await readRegistered();});
  return <div className="addons-stage">
    {error&&<p className="error" role="alert">{error}</p>}
    {current==='tools'&&<section className="card stack"><div className="section-head"><h2>本机工具</h2><span className="count">{catalog.local.length}</span></div>
      {catalog.local.map(t=><div className="addon-row section-head" key={t.id}><strong>{t.name}</strong><div className="switches">{t.enabled&&<a href={'#tools/'+t.id} className="button primary">打开</a>}<button className="button secondary" disabled={busy} onClick={()=>act(async()=>set(await api('catalog/toggle',{id:t.id,enabled:!t.enabled})))}>{t.enabled?'停用':'启用'}</button></div></div>)}
      {!catalog.local.length&&<p className="hint">尚未安装本机工具包。</p>}</section>}
    {current==='packs'&&<PackCatalog api={api}/>}
    {current==='plugins'&&<section className="card stack"><h2>插件管理</h2>
      <details><summary>导入独立扩展入口</summary><label>发行方提供的入口 ZIP SHA-256<input maxLength={64} value={extensionSha} onChange={e=>enterSha(e.target.value)} placeholder="64 位十六进制指纹"/></label></details>
      <FileDropField label="安装已核准的 ZIP" accept=".zip" disabled={busy} onFiles={file=>{if(file)act(async()=>{const data=new FormData();data.append('package',file);if(extensionSha.trim())data.append('extensionSha',extensionSha);set(await api('catalog/install-local',data));enterSha('');await readRegistered();});}}/>
      {catalog.packages?.map(p=><div className="addon-row stack" key={p.id}><strong>{p.name} {p.version}</strong>
        <span>{{ready:'依赖就绪',degraded:'部分可选依赖缺失',missing:'必需运行环境未就绪',fault:'校验失败',available:'可安装',uninstalled:'已卸载'}[p.health]}{p.version&&(p.enabled?' · 已启用':' · 已停用')}</span>
        {!!p.dependencies?.length&&<small>{p.dependencies.map(d=>d.id+' '+(d.present?'可用':'缺失')).join(' / ')}</small>}
        <div className="switches">{p.versions.filter(v=>v!==p.version||p.health==='uninstalled').map(v=><button className="button secondary" disabled={busy} key={v} onClick={()=>change(p.id,'install',v)}>安装 {v}</button>)}
          {p.version&&p.health!=='fault'&&<button className="button secondary" disabled={busy} onClick={()=>change(p.id,p.enabled?'disable':'enable')}>{p.enabled?'停用整包':'启用整包'}</button>}
          {p.previous&&<button className="button secondary" disabled={busy} onClick={()=>change(p.id,'rollback')}>回滚至 {p.previous}</button>}
          {p.version&&<button className="text-link" disabled={busy} onClick={async()=>{if(await confirm({title:'卸载插件',message:'卸载此插件？项目文件、运行历史及插件业务数据会保留。',danger:true}))change(p.id,'uninstall');}}>卸载插件</button>}</div></div>)}
      {catalog.faults?.map((f,i)=><p key={i} className="error" role="status">{f.id} {f.version} · {f.message}</p>)}</section>}
    {current==='remote'&&<section className="card stack"><div className="section-head"><h2>已发布组件</h2><button className="button secondary" disabled={busy} onClick={()=>act(async()=>set(await api('catalog/refresh',{})))}>{busy?'处理中…':'刷新在线目录'}</button></div>
      {catalog.remote.length?catalog.remote.map(a=><div className="section-head addon-row" key={a.id}><strong>{a.name} · {a.version}</strong><div className="switches"><a className="button secondary" href={'/api/catalog/assets/'+a.assetId} download>下载</a>{a.native?<button className="button secondary" disabled={busy} onClick={()=>act(async()=>{set(await api('catalog/install-remote',{id:a.id}));await readRegistered();})}>校验并安装</button>:<button className="button secondary" disabled={busy} onClick={()=>act(async()=>{await api('catalog/register',{id:a.id});await readRegistered();})}>登记本机入口</button>}</div></div>):<p className="hint">{catalog.lastChecked?'仓库中暂无独立发布的组件包。':'刷新后查看可下载的组件。'}</p>}
      {catalog.lastChecked&&<small>上次刷新 {new Date(catalog.lastChecked).toLocaleString('zh-CN')}</small>}</section>}
    {current==='other'&&<section className="card stack"><h2>其他组件</h2><FileDropField label="导入组件 JSON 清单" accept=".json" onFiles={file=>{if(file)act(async()=>{if(file.size>8192)throw Error('清单过大。');await api('addons/register',JSON.parse(await file.text()));await readRegistered();});}}/>
      {registered.map(a=><div key={a.id} className="section-head"><a className="text-link" href={a.entry} target="_blank" rel="noreferrer">{a.name} · {a.version}</a><button className="button secondary" disabled={busy} onClick={()=>act(async()=>{await api('addons/remove',{id:a.id});await readRegistered();})}>取消登记</button></div>)}
      {!registered.length&&<p className="hint">尚未登记其他组件。</p>}</section>}
  </div>;
}

function ToolInput({role,label,ext,required=false,embedded,files,initial,preferKind,onChoose}){
  const choices=files.filter(f=>ext.split(',').some(s=>f.name.toLowerCase().endsWith(s))).map(f=>({...f,versions:f.versions.filter(v=>!['invalid','archived'].includes(v.state))})).filter(f=>f.versions.length);
  const [ref,select]=useState(()=>{
    if(!embedded)return '';
    if(initial&&choices.some(f=>f.versions.some(v=>v.id===initial)))return initial;
    const matching=choices.filter(f=>f.kind===preferKind);
    return matching.length===1?matching[0].versions[0].id:'';
  });
  useEffect(()=>{if(embedded)onChoose?.(ref);},[embedded,onChoose,ref]);
  return <div className="stack tool-input">{embedded?<label>{label} · 工作区版本<select name={role+'Version'} value={ref} required={required} onChange={e=>select(e.target.value)}>
    <option value="">{required?'选择已登记版本':'未选择'}</option>{choices.map(f=><optgroup key={f.id} label={f.kind+' / '+f.name}>{f.versions.map(v=><option value={v.id} key={v.id}>{f.name} · V{v.version}</option>)}</optgroup>)}
  </select></label>:<FileDropField label={label} name={role} accept={ext} required={required} onFiles={file=>onChoose?.(file)}/>}</div>;
}
function ToolParameters({tool,project,source}){
  const [values,set]=useState({}),[paths,offer]=useState([]);
  useEffect(()=>{let live=true;offer([]);if(!source)return;
    async function read(){
      const response=typeof source==='string'?await fetch('/api/projects/'+encodeURIComponent(project)+'/workspace/versions/'+encodeURIComponent(source)):null;
      if(response&&!response.ok)return;
      const blob=response?await response.blob():source;if(blob.size>12*1024*1024)return;
      const doc=JSON.parse(await blob.text());if(live&&Array.isArray(doc.variable_catalog))offer(doc.variable_catalog.map(v=>v.path).filter(v=>typeof v==='string'));
    }
    read().catch(()=>{});return()=>{live=false;};
  },[source,project]);
  return <div className="form-grid"><datalist id="tool-variable-paths">{paths.map(p=><option key={p} value={p}/>)}</datalist>{tool.parameters.filter(p=>!p.when||p.when.values.includes(values[p.when.field]||tool.parameters.find(x=>x.name===p.when.field)?.options?.[0]?.value)).map(p=><label key={p.name}>{p.label}
    {p.options?<select name={p.name} value={values[p.name]??p.options[0].value} onChange={e=>set(v=>({...v,[p.name]:e.target.value}))}>{p.options.map(o=><option key={o.value} value={o.value}>{o.label}</option>)}</select>:
      <input name={p.name} list={p.paths?'tool-variable-paths':undefined} required={p.required} maxLength={500} value={values[p.name]||''} onChange={e=>set(v=>({...v,[p.name]:e.target.value}))}/>}</label>)}</div>;
}
export function ToolPage({api,id,projectId='',projects,embedded=false,workspaceFiles=[],initialSource='',onResult}){
  const [tool,setTool]=useState(null),[project,choose]=useState(projectId),[history,setHistory]=useState([]),[error,fail]=useState(''),[busy,wait]=useState(false);
  const [review,setReview]=useState(null),[confirmed,setConfirmed]=useState([]);
  const [source,setSource]=useState(null);
  const [projectFiles,setProjectFiles]=useState([]),files=embedded?workspaceFiles:projectFiles;
  useEffect(()=>{let live=true;setProjectFiles([]);if(project&&!embedded)api('projects/'+project+'/workspace').then(w=>{if(live)setProjectFiles(w.files);}).catch(e=>{if(live)fail(e.message);});return()=>{live=false;};},[api,project,embedded]);
  useEffect(()=>{api('catalog').then(c=>{const t=c.local.find(t=>t.id===id&&t.enabled);if(!t)throw Error('组件未安装或已停用。');setTool(t);}).catch(e=>fail(e.message));},[id,api]);
  useEffect(()=>{let active=true;setHistory([]);api('tool-runs?tool='+encodeURIComponent(id)+'&project='+encodeURIComponent(project)).then(h=>{if(active)setHistory(h);}).catch(e=>{if(active)fail(e.message);});return()=>{active=false;};},[id,project,api]);
  async function run(e){
    e.preventDefault();const body=new FormData(e.currentTarget);body.set('action',e.nativeEvent.submitter?.value||'convert');
    if(review&&body.get('action')==='convert'&&confirmed.length){body.set('binding',JSON.stringify(review.binding));body.set('confirmations',JSON.stringify(confirmed));}
    wait(true);fail('');try{const job=await api('local-tools/'+id+'/run',body);setHistory(h=>[job,...h]);if(body.get('action')==='preview'){setReview(job.review);setConfirmed([]);}if(onResult)await onResult(job.saved);}catch(ex){fail(ex.message);}finally{wait(false);}
  }
  return <div className="stack">{!embedded&&<a className="text-link" href={projectId?'#projects/'+projectId:'#addons'}>‹ {projectId?'返回项目':'返回组件目录'}</a>}
    {tool&&<form className="card stack" onSubmit={run} onChange={e=>{if(e.target.type==='file'||e.target.name==='project_id'||e.target.name?.endsWith('Version')){setReview(null);setConfirmed([]);}}}><h2>{tool.name}</h2>
      {embedded?<input type="hidden" name="project_id" value={projectId}/>:<label>关联项目<select name="project_id" value={project} disabled={busy} onChange={e=>choose(e.target.value)}><option value="">独立运行</option>{projects.filter(p=>p.status==='active').map(p=><option key={p.id} value={p.id}>{projectLabel(p)}</option>)}</select></label>}
      <ToolInput key={project+'source'} role="source" label="来源文件" ext={tool.accept?.join(',')||tool.source} required embedded={!!project} files={files} initial={initialSource} onChoose={tool.parameters?setSource:undefined} preferKind={tool.preferred_kind||(id==='crf-ds-handoff'?'数据字典':tool.source==='.docx'?'已脱敏 CRF':tool.source==='.xlsx'?(id==='ecs-to-import'?'ECS':'DS'):undefined)}/>
      {tool.parameters&&<ToolParameters key={id+project} tool={tool} project={project} source={source}/>}
      {tool.template&&<ToolInput key={project+'template'} role="template" label="目标模板（导出必需）" ext=".xlsx" embedded={!!project} files={files} preferKind="目标模板"/>}
      {tool.companion&&<ToolInput key={project+'companion'} role="companion" label="配套 DS（可选）" ext=".xlsx" embedded={!!project} files={files}/>}
      {tool.plugin_id==='dm-conversion'&&tool.source!=='.json'&&<details><summary>映射或规则配置（可选）</summary><ToolInput key={project+'mapping'} role="mapping" label="配置 JSON" ext=".json" embedded={!!project} files={files}/></details>}
      {!project&&<label className="approval-check"><input type="checkbox" required name="intakeApproved" value="yes"/>仅为本次运行临时登记这些输入，已核对可处理范围</label>}
      {review?.decisions.length>0&&<details open><summary>预检待确认项（{confirmed.length}/{review.decisions.length}）</summary>{review.decisions.map(d=><label className="decision-row" key={d.id}><input type="checkbox" checked={confirmed.includes(d.id)} onChange={e=>setConfirmed(values=>e.target.checked?[...values,d.id]:values.filter(v=>v!==d.id))}/><span>{d.object} · {d.field} = {String(d.value)} · {d.reason}</span></label>)}</details>}
      {tool.template&&<label>输出方式<select name="qc"><option value="standard">标准 · 错误须处理</option><option value="strict">严格 · 错误和警告须处理</option><option value="loose">核对草稿 · DRAFT</option></select></label>}
      <div className="switches">{tool.actions?.includes('preview')&&<button className="button secondary" value="preview" disabled={busy}>预检</button>}<button className="button primary" value={tool.actions?.includes('validate')?'validate':'convert'} disabled={busy}>{busy?'处理中…':tool.action_label||(tool.actions?.includes('validate')?'校验文件':id==='ds-to-ecs'?'生成规格草稿':tool.template?'转换并导出':tool.name)}</button></div></form>}
    {error&&<p className="error" role="alert">{error}</p>}
    {history.map(r=><section key={r.id} className="card stack"><div className="section-head"><h3>运行结果</h3><span>{new Date(r.at).toLocaleString('zh-CN')}</span></div><p>{r.message||r.status}</p>
      {!!r.inputs?.length&&<small>{r.inputs.map(v=>v.name+' · V'+v.version).join(' / ')}</small>}
      {r.profile_pending&&<p>正式候选需绑定已确认的目标模板版本。</p>}
      <div className="switches">{r.files.map((f,i)=><a key={f} className="text-link" href={'/api/tool-runs/'+r.id+'/'+i} download>{f}</a>)}</div>
      {r.issues.length>0&&<details><summary>检查提示（最多显示 50 项）</summary>{r.issues.map((v,i)=><p key={i}>{[v.severity,v.location,v.message].filter(Boolean).join(' · ')}</p>)}</details>}</section>)}</div>;
}
