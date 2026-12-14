import React,{useEffect,useState} from 'react';
import readXlsx from 'read-excel-file/universal';

export const statusLabel={registered:'已登记输入',draft:'草稿',pending:'待确认',confirmed:'已确认',archived:'已归档',invalid:'已失效'};
async function content(base,v,name){
  if(v.size>8*1024*1024)throw Error('超过本机轻量预览上限，请下载该版本查看。');
  const response=await fetch('/api/'+base+'/versions/'+v.id);if(!response.ok)throw Error('版本读取或指纹核对失败。');
  const bytes=await response.arrayBuffer(),rows=new Map();
  if(name.toLowerCase().endsWith('.xlsx')){
    const sheets=await readXlsx(bytes);
    for(const sheet of sheets)for(const [r,row] of sheet.data.entries())for(const [c,value] of row.entries()){
      if(value==null||value==='')continue;
      if(rows.size>=200000)throw Error('工作簿超出单元格比较上限，请下载后核对。');
      rows.set(sheet.sheet+' · R'+(r+1)+'C'+(c+1),value instanceof Date?value.toISOString():String(value));
    }
  }else if(/\.(csv|json|txt|md|log)$/i.test(name)){
    const lines=new TextDecoder().decode(bytes).split(/\r?\n/);
    if(lines.length>200000)throw Error('文本超出逐行比较上限。');
    lines.forEach((line,i)=>rows.set('第 '+(i+1)+' 行',line));
  }else throw Error('此格式支持下载和指纹核对，可选择解析插件生成可预览的结构化结果。');
  return rows;
}
export function FileExcerpt({base,version,api}){
  const [sample,set]=useState(null),[error,fail]=useState('');
  useEffect(()=>{let live=true;api(base+'/excerpt/'+version.id).then(v=>{if(live)set(v);}).catch(e=>{if(live)fail(e.message);});return()=>{live=false;};},[api,base,version.id]);
  return <div className="excerpt-box"><div className="section-head"><h4>内容预览</h4>{sample?.rows.length>0&&<small>{sample.count>sample.rows.length?'前 '+sample.rows.length+' 行':'V'+version.version}</small>}</div>
    {sample?.rows.length>0?<div className="excerpt-scroll"><table aria-label="文件内容预览"><tbody>{sample.rows.map((r,i)=><tr key={i}><th scope="row">{r.locator}</th>{r.cells.map((v,c)=><td key={c}>{v}</td>)}</tr>)}</tbody></table></div>:<p>{error||sample?.note||'正在读取…'}</p>}</div>;
}
export function ArtifactReview({base,file,version,api,archived,reload}){
  const others=file.versions.filter(v=>v.id!==version.id);
  const comparable=/\.(xlsx|csv|json|txt|md|log)$/i.test(file.name);
  const [other,select]=useState(others[0]?.id||''),[lines,setLines]=useState([]),[summary,report]=useState(''),[graph,setGraph]=useState(null);
  const [state,setState]=useState('confirmed'),[note,setNote]=useState(''),[busy,wait]=useState(false),[error,fail]=useState('');
  async function act(fn){wait(true);fail('');try{await fn();}catch(e){fail(e.message);}finally{wait(false);}}
  async function preview(compare){
    setLines([]);report('');const next=await content(base,version,file.name);
    if(!compare){setLines([...next].slice(0,40).map(([key,val])=>[key,val]));report(next.size+' 个非空单元格或文本行，最多展示前 40 项。');return;}
    const older=file.versions.find(v=>v.id===other);if(!older)throw Error('请选择对照版本。');
    const before=await content(base,older,file.name),sample=[];let count=0;
    for(const key of new Set([...before.keys(),...next.keys()]))if(before.get(key)!==next.get(key)){count++;if(sample.length<40)sample.push([key,before.get(key)??'（空）',next.get(key)??'（空）']);}
    setLines(sample);report('V'+older.version+' → V'+version.version+'：'+count+' 处值差异。仅比较读取到的值，最多展示前 40 项。');
  }
  return <details className="stack"><summary>预览、版本差异与依据</summary><div className="stack">
    <p className="endpoint">{statusLabel[version.state]||'已登记'}{version.superseded_by?' · 已有后继版本':''} · {version.size} 字节<br/>SHA-256 {version.sha}</p>
    {(version.profile_version||version.standard_version)&&<p>模板 {version.profile_version||'未指定'} · 标准 {version.standard_version||'未指定'}</p>}
    <div className="switches">{comparable&&<button className="button secondary" disabled={busy} onClick={()=>act(()=>preview(false))}>预览此版</button>}
      <button className="button secondary" disabled={busy} onClick={()=>act(async()=>setGraph(await api(base+'/lineage/'+version.id)))}>追溯输入</button></div>
    {comparable&&others.length>0&&<div className="field-row"><select aria-label="对照版本" value={other} onChange={e=>select(e.target.value)}>{others.map(v=><option key={v.id} value={v.id}>V{v.version}</option>)}</select><button className="button secondary" disabled={busy} onClick={()=>act(()=>preview(true))}>比较内容</button></div>}
    {summary&&<p role="status">{summary}</p>}{lines.length>0&&<div className="table-scroll"><table><tbody>{lines.map(row=><tr key={row[0]}>{row.map((s,i)=><td key={i}>{String(s).slice(0,500)}</td>)}</tr>)}</tbody></table></div>}
    {graph&&<ul>{graph.nodes.map(n=><li key={n.id}>{n.name} · V{n.version}{n.legacy?'（旧登记）':''}</li>)}{graph.edges.map((e,i)=><li key={i}>{graph.nodes.find(n=>n.id===e.from)?.name||'历史输入'} → {graph.nodes.find(n=>n.id===e.to)?.name} · {e.role}</li>)}</ul>}
    {!archived&&<form className="stack" onSubmit={e=>{e.preventDefault();act(async()=>{await api(base+'/mark',{version:version.id,state,note});await reload();setNote('');report('版本状态已更新。');});}}>
      <label>人工登记状态<select value={state} onChange={e=>setState(e.target.value)}><option value="confirmed">已确认</option><option value="archived">已归档</option><option value="invalid">已失效</option></select></label>
      <label>处理说明<input value={note} maxLength={500} required onChange={e=>setNote(e.target.value)}/></label><button disabled={busy||!note.trim()} className="button secondary">保存状态</button></form>}
    {error&&<p role="alert" className="error">{error}</p>}</div></details>;
}
