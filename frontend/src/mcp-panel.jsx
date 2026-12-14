import {projectLabel} from './overview-data.js';
import React,{useEffect,useState} from 'react';
export function McpPanel({api,projects}){
  const [project,choose]=useState(''),[tree,show]=useState([]),[docs,setDocs]=useState([]),[versions,pick]=useState([]),[files,refs]=useState([]),[analysis,permit]=useState(false);
  const [category,setCategory]=useState('');
  const [connection,set]=useState(null),[error,fail]=useState(''),[busy,wait]=useState(false);
  useEffect(()=>{api('mcp/state').then(set).catch(e=>fail(e.message));},[api]);
  useEffect(()=>{let live=true;pick([]);refs([]);show([]);setDocs([]);
    if(project)Promise.all([api('projects/'+project+'/workspace'),api('library')]).then(([t,lib])=>{if(live){show(t.files);setDocs(lib.filter(f=>!f.project_id||f.project_id===project));}}).catch(e=>{if(live)fail(e.message);});
    return()=>{live=false;};},[project,api]);
  async function change(enabled){fail('');wait(true);try{set(await api('mcp/access',{enabled,project,versions,files,analysis,category}));}catch(e){fail(e.message);}finally{wait(false);}}
  return <section className="card stack"><h2>本机 MCP 访问</h2>{connection?.enabled?<><p>授权有效至 {new Date(connection.expires).toLocaleTimeString('zh-CN')}。</p>
    <label>服务地址<input readOnly value={location.origin+'/mcp'}/></label>{connection.token&&<label>Bearer 令牌<input readOnly value={connection.token} onFocus={e=>e.target.select()}/></label>}
    <button className="button secondary" disabled={busy} onClick={()=>change(false)}>撤销授权</button></>:<>
    <label>授权项目<select value={project} aria-label="授权项目" onChange={e=>choose(e.target.value)}><option value="">选择项目</option>{projects.map(p=><option key={p.id} value={p.id}>{projectLabel(p)}</option>)}</select></label>
    {project&&<><label>可读取的登记版本<select multiple value={versions} onChange={e=>pick([...e.target.selectedOptions].map(o=>o.value))}>{tree.flatMap(f=>f.versions.map(v=><option value={v.id} key={v.id}>{f.kind} · {f.name} · V{v.version}</option>))}</select></label>
    <label>可检索的已索引知识资料<select multiple value={files} onChange={e=>refs([...e.target.selectedOptions].map(o=>o.value))}>{docs.map(d=><option value={d.id} key={d.id}>{d.name} · {d.version}</option>)}</select></label>
    <label className="approval-check"><input type="checkbox" checked={analysis} onChange={e=>permit(e.target.checked)}/>允许对所选版本执行临时分析</label></>}
    <label>项目材料范围<select value={category} onChange={e=>setCategory(e.target.value)}><option value="">请选择</option><option value="synthetic">整个项目为合成演练</option><option value="public">整个项目已公开</option></select></label>
    <button className="button secondary" disabled={!project||!category||busy} onClick={()=>change(true)}>授权访问一小时</button></>}
    {error&&<p role="alert" className="error">{error}</p>}</section>;
}

