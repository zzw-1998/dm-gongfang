import React,{useEffect,useState} from 'react';

import {projectLabel} from './overview-data.js';
import {ModelPicker} from './model-picker.jsx';
import {SafetyFields,useSafety} from './clinical-safety.jsx';
import {useUiFeedback} from './ui-feedback.jsx';
import {Icon} from './icon.jsx';
const blank={name:'',base:'',model:'',key:''};
export function ApiPanel({api,project,embedded=false,manageOnly=false,onProfilesChanged}){
  const [profiles,setProfiles]=useState([]),[presets,setPresets]=useState({}),[id,select]=useState('');
  const [form,setForm]=useState(null),[model,setModel]=useState('');
  const [prompt,setPrompt]=useState(''),[reply,setReply]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const {safety,setSafety,checks}=useSafety(api),[preview,setPreview]=useState(null);
  const {confirm,toast}=useUiFeedback();
  const profile=profiles.find(item=>item.id===id);
  function activate(p){setPreview(null);setSafety({});select(p?.id||'');setModel(p?.model||'');setReply('');setError('');}
  function accept(result,selected){setProfiles(result.profiles);setPresets(result.presets);activate(result.profiles.find(p=>p.id===selected)||result.profiles[0]);}
  useEffect(()=>{let active=true;api('connections').then(result=>{if(active)accept(result);}).catch(e=>{if(active)setError(e.message);});return()=>{active=false;};},[api]);
  async function run(fn){setBusy(true);setError('');try{await fn();}catch(e){setError(e.message);}finally{setBusy(false);}}
  const update=(key,value)=>setForm(old=>({...old,[key]:value}));
  const add=()=>{setForm({...blank});setError('');};
  return <div className="api-layout">
    {project&&!embedded&&<a className="text-link" href={'#projects/'+project.id}>‹ 返回 {projectLabel(project)}</a>}
    <section className="card"><div className="section-head"><h2>模型连接</h2><button className="button secondary" disabled={busy} onClick={add}>添加连接</button></div>
      {form?<form className="stack record-form" onSubmit={e=>{e.preventDefault();run(async()=>{const r=await api('connections/save',form);accept(r,r.id);setForm(null);onProfilesChanged?.();toast('已保存模型连接');});}}>
        <label>厂商预设<select defaultValue="" onChange={e=>{const n=e.target.value;if(n)setForm({...blank,id:form.id,name:n,base:presets[n]});}}><option value="">自定义兼容接口</option>{Object.keys(presets).map(n=><option key={n}>{n}</option>)}</select></label>
        <label>连接名称<input required maxLength={80} value={form.name} onChange={e=>update('name',e.target.value)}/></label>
        <label>API 基础地址<input required type="url" value={form.base} onChange={e=>update('base',e.target.value)}/></label>
        <label>网络路由<select value={form.proxyMode??(form.proxy?'proxy':'direct')} onChange={e=>setForm({...form,proxyMode:e.target.value,proxy:''})}><option value="direct">直连</option><option value="proxy">本机 HTTP 代理</option></select></label>
        {(form.proxyMode==='proxy'||form.proxy)&&<label>代理地址<input required type="url" placeholder="http://127.0.0.1:端口" value={form.proxy||''} onChange={e=>update('proxy',e.target.value)}/></label>}
        {(form.proxyMode==='proxy'||form.proxy)&&<button type="button" className="text-link" onClick={()=>run(async()=>{const r=await api('connections/proxy-candidate',{});if(r.address)update('proxy',r.address);else setError('未找到启用的本机 HTTP 代理，请手动填写。');})}>读取本机代理候选</button>}
        <label>API 密钥<input type="password" autoComplete="new-password" value={form.key} placeholder={form.hasKey?'留空沿用同地址已存密钥':'本机服务可留空'} onChange={e=>update('key',e.target.value)}/></label>
        <ModelPicker api={api} profile={form} draft label="默认模型" value={form.model} onChange={v=>update('model',v)} disabled={busy}/>
        <label>服务区域<input value={form.region||''} maxLength={100} onChange={e=>update('region',e.target.value)}/></label>
        <label className="approval-check"><input type="checkbox" checked={!!form.allowProjectCloud} onChange={e=>update('allowProjectCloud',e.target.checked)}/>允许在逐次确认后向此服务发送项目审阅片段</label>
        <div className="actions"><button className="button primary" disabled={busy}>保存连接</button><button type="button" className="button secondary" onClick={()=>setForm(null)}>取消</button></div>
      </form>:!profile?<div className="quiet-empty"><span className="quiet-mark"><Icon name="layers" size={20}/></span><p>暂无连接</p><small>添加连接后即可预检并发送。</small></div>:<div className="stack">
        <label>当前连接<select value={id} disabled={busy} onChange={e=>activate(profiles.find(p=>p.id===e.target.value))}>{profiles.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
        <p className="endpoint">{profile.base} · {profile.proxy||'直连'}</p><div className="actions"><button className="button secondary" disabled={busy} onClick={()=>setForm({...profile,key:''})}>编辑连接</button>
        <button className="text-link" disabled={busy} onClick={async()=>{if(await confirm({title:'移除连接',message:'移除此连接及其已保存的密钥？',danger:true}))run(async()=>{accept(await api('connections/remove',{id}));onProfilesChanged?.();toast('已移除模型连接');});}}>移除连接</button></div></div>}
    </section>
    {profile&&!form&&!manageOnly&&<section className="card stack"><h2>发送请求</h2>
      <ModelPicker api={api} profile={profile} value={model} onChange={v=>{setPreview(null);setModel(v);}} disabled={busy}/>
      <label>发送内容<textarea value={prompt} maxLength={12000} onChange={e=>{setPreview(null);setPrompt(e.target.value);}} placeholder="输入已确认可发往所选服务的文字"/></label>
      <SafetyFields value={safety} checks={checks} onChange={v=>{setSafety(v);setPreview(null);}}/>
      {preview&&<p role="status">{preview.blockers.join(' / ')||('已通过预检 · '+preview.policyVersion)}</p>}
      <p className="hint">文字将随 DM 工坊基础指令发送至 <strong>{new URL(profile.base).host}</strong>，可能计费。对话仅在本页显示。</p>
      <button className="button primary" disabled={busy||!model.trim()||!prompt.trim()} onClick={()=>run(async()=>{setReply('');const body={id,model,prompt,safety,expectedBase:profile.base};if(!preview||preview.blockers.length){setPreview(await api('ask/preview',body));return;}setPreview(null);const r=await api('ask',{...body,token:preview.token,confirm:true});setReply(r.reply);})}>{busy?'处理中…':preview&&!preview.blockers.length?'确认并发送':'预检发送'}</button>
      {reply&&<div aria-live="polite"><h3>模型回复</h3><p className="result-text">{reply}</p></div>}
    </section>}
    {error&&<p role="alert" className="error">{error}</p>}
  </div>;
}
