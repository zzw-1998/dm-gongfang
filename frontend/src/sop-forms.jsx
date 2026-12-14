import React,{useEffect,useState} from 'react';
import {FileDropField} from './ui-feedback.jsx';

export function SopForms({api,project,onSaved,onReview,initial=''}){
  const base='projects/'+project.id+'/forms';
  const [forms,setForms]=useState([]),[id,select]=useState(''),[file,pick]=useState(null),[choices,choose]=useState([]),[inputs,setInputs]=useState({}),[preview,show]=useState(null),[busy,wait]=useState(false),[error,fail]=useState(''),[saved,finish]=useState(null);
  const template=forms.find(f=>f.id===id);
  useEffect(()=>{let live=true;api(base).then(r=>{if(live){setForms(r);select(r.find(f=>initial&&initial.includes(f.name))?.id||'');}}).catch(e=>{if(live)fail(e.message);});return()=>{live=false;};},[api,base,initial]);
  function reset(){show(null);finish(null);fail('');}
  async function run(action){
    wait(true);fail('');try{const data=new FormData();data.set('template',id);data.set('choices',JSON.stringify(choices));data.set('inputs',JSON.stringify(inputs));if(file)data.set('file',file);else data.set('source',template.source);
      if(action==='export'){data.set('approved','yes');data.set('digest',preview.digest);}
      const result=await api(base+'/'+action,data);if(action==='preview'){show(result);finish(null);}else{finish(result);show(null);await onSaved(result);}
    }catch(e){fail(e.message);show(null);}finally{wait(false);}
  }
  return <fieldset disabled={busy} className="stack review-fields"><legend>节点附件</legend>
    <label>流程与模板<select value={id} onChange={e=>{select(e.target.value);pick(null);choose([]);setInputs({});reset();}}><option value="">选择流程附件</option>{forms.map(f=><option key={f.id} value={f.id}>{f.id} · {f.name}</option>)}</select></label>
    {template&&<><FileDropField key={id} label="已核准的空白原件" accept={template.ext} onFiles={file=>{pick(file);reset();}}/>
      {template.source&&!file&&<small>已匹配本机知识库中的原件。</small>}
      {template.fields.map(k=><label key={k}>{{name:'项目名称',code:'项目编号',short_name:'项目简称'}[k]}<input readOnly value={project[k]||''}/></label>)}
      {template.inputs?.map(inp=><label key={inp.key}>{inp.label}<input value={inputs[inp.key]||''} placeholder="选填" onChange={e=>{setInputs(values=>({...values,[inp.key]:e.target.value}));reset();}}/></label>)}
      {template.options.map(o=><label key={o.label} className="approval-check"><input type={o.group==='multi'?'checkbox':'radio'} name={o.group} checked={choices.includes(o.label)} onChange={e=>{const rest=choices.filter(x=>x!==o.label&&(o.group==='multi'||template.options.find(y=>y.label===x)?.group!==o.group));choose(e.target.checked?[...rest,o.label]:rest);reset();}}/>{o.label}</label>)}
      {!!choices.length&&<button className="text-link" onClick={()=>{choose([]);reset();}}>清空勾选</button>}
      <button className="button secondary" disabled={!file&&!template.source} onClick={()=>run('preview')}>预览填写位置</button></>}
    {preview&&<><details open><summary>将修改 {preview.changes.length} 处</summary>{preview.changes.map((c,i)=><p key={i}>{c.field} · {c.value} <small>{c.part}</small></p>)}</details><button type="button" className="button secondary" onClick={()=>onReview('请核对以下表单填写范围，列出待人工确认项。模板：'+template.name+'。拟填写字段：'+preview.changes.filter(c=>c.value!=='已选').map(c=>c.field).filter((v,i,a)=>a.indexOf(v)===i).join('、')+'。业务选项：'+(choices.join('、')||'未选择')+'。项目编号及名称已省略。')}>将开放字段交给工作区 AI 初筛</button><button className="button primary" onClick={()=>run('export')}>确认并保存到工作区</button></>}
    {saved&&<a className="text-link" href={'/api/projects/'+project.id+'/workspace/versions/'+saved.id} download>下载项目副本 · V{saved.version}</a>}
    {error&&<p role="alert" className="error">{error}</p>}</fieldset>;
}
