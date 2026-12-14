import React,{useEffect,useRef,useState} from 'react';

const suggestions={
  'api.openai.com':['gpt-5-mini','gpt-4.1-mini'],
  'api.deepseek.com':['deepseek-flash','deepseek-v4-pro'],
  'api.anthropic.com':['claude-opus-5-5'],
  'dashscope.aliyuncs.com':['qwen-plus','qwen-flash'],
  'generativelanguage.googleapis.com':['gemini-4-hydrogen'],
  'api.mistral.ai':['mistral-small-latest','mistral-large-latest']
};
function presetModels(base){try{return suggestions[new URL(base).hostname]||[];}catch{return [];}}
const distinct=items=>[...new Set(items.filter(Boolean))];
const notChat=/embedding|whisper|transcrib|tts|moderation|dall-e|gpt-image|realtime|rerank|sora/i;
export function ModelPicker({api,profile,draft=false,value,onChange,label='调用模型',disabled=false,revision=0}){
  const [state,set]=useState(null),[manual,write]=useState(false),[retry,refresh]=useState(0);
  const serial=useRef(0),explicit=useRef(false);
  const id=profile?.id||'',base=profile?.base||'',proxy=profile?.proxy||'',key=draft?profile?.key||'':'';
  const scope=JSON.stringify([id,base,proxy,key,revision]);
  const current=useRef(scope);current.current=scope;
  useEffect(()=>{
    const ticket=++serial.current,asked=explicit.current;explicit.current=false;
    let live=true;const update=v=>{if(live&&serial.current===ticket&&current.current===scope)set({...v,scope});};
    if(!asked&&(draft||!id||id==='local-cli')){update({});return;}
    update({loading:true});
    const endpoint=draft?'connections/draft-models':id==='local-cli'?'review/models':'connections/models';
    const payload=draft?{id,base,key,proxy}:id==='local-cli'?{id}:{id,expectedBase:base};
    api(endpoint,payload).then(r=>{
      const models=distinct(r.models||[]).sort((a,b)=>Number(notChat.test(a))-Number(notChat.test(b))||a.localeCompare(b));
      update({models,capabilities:r.capabilities||[],error:models.length?'':'服务返回了空的模型目录。'});
    }).catch(e=>update({error:e.message}));
    return()=>{live=false;};
  },[api,scope,id,base,key,proxy,draft,retry]);
  const active=state?.scope===scope?state:{},models=active.models||[],local= models.length?[]:presetModels(base);
  const selected=distinct([value]).filter(v=>!models.includes(v)&&!local.includes(v));
  const preferred=presetModels(base).filter(v=>models.includes(v));
  const other=models.filter(v=>!preferred.includes(v)&&!notChat.test(v)),special=models.filter(v=>!preferred.includes(v)&&notChat.test(v));
  const cap=active.capabilities?.find(c=>c.id===value);
  return <div className="stack model-picker"><label>{label}
    {manual?<input aria-label={label} value={value||''} maxLength={200} disabled={disabled} onChange={e=>onChange(e.target.value)} placeholder="模型 ID"/>:
    <select aria-label={label} value={value||''} disabled={disabled} onChange={e=>onChange(e.target.value)}><option value="">选择模型…</option>
      {!!selected.length&&<optgroup label="当前选择">{selected.map(v=><option key={v}>{v}</option>)}</optgroup>}
      {[[preferred,'账号目录 · 常用对话模型'],[other,'接口返回'],[special,'音频、图像、嵌入等模型']].map(([group,title])=>group.length>0&&<optgroup key={title} label={title}>{group.map(v=><option key={v}>{v}</option>)}</optgroup>)}
      {!!local.length&&<optgroup label="厂商预设 · 待账号验证">{local.map(v=><option key={v}>{v}</option>)}</optgroup>}
    </select>}</label><div className="switches">
    <button type="button" className="text-link" disabled={disabled||active.loading||(!id&&!base)} onClick={()=>{explicit.current=true;refresh(n=>n+1);}}>{active.loading?'正在读取…':models.length?'刷新模型列表':'获取模型列表'}</button>
    <button type="button" className="text-link" disabled={disabled} onClick={()=>write(!manual)}>{manual?'从列表选择':'手填模型 ID'}</button></div>
    {active.error&&<small role="status">{active.error}{local.length?' 可选择厂商预设。':' 可手填模型 ID。'}</small>}
    {models.length>0&&<small>接口返回 {models.length} 个模型</small>}
    {cap&&(cap.context||cap.tools!=null||cap.multimodal!=null)&&<small>上下文 {cap.context??'未报告'} · 工具 {cap.tools==null?'未报告':cap.tools?'支持':'不支持'} · 多模态 {cap.multimodal==null?'未报告':cap.multimodal?'支持':'不支持'}</small>}
  </div>;
}
