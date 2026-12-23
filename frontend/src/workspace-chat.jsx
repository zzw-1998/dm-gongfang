import React,{useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {ModelPicker} from './model-picker.jsx';
import {Icon} from './icon.jsx';

export function WorkspaceChat({project,api,files,configure,profilesRevision,draft,onResult,onShow,hasDrafts,onClear,previewHost,onPreflight,expanded=false,onToggleExpand,onFocusDraft}){
  const [profiles,setProfiles]=useState([]),[selected,select]=useState(''),[model,setModel]=useState(null);
  const [question,write]=useState(''),[refs,setRefs]=useState([]),[thread,setThread]=useState({scope:'',messages:[]});
  const [ranges,setRanges]=useState({});
  const [preview,setPreview]=useState(null),[busy,wait]=useState(false),[error,fail]=useState('');
  const referenceDialog=useRef(null),connectionDialog=useRef(null);
  const input=useRef(null),log=useRef(null),active=useRef(true),epoch=useRef(0);
  const profile=profiles.find(p=>p.id===selected)||profiles[0],connection=profile?.id||'',modelName=model??profile?.model??'';
  const selectable=files.map(f=>({...f,available:f.versions.filter(v=>!['invalid','archived'].includes(v.state))})).filter(f=>f.available.length);
  const ids=refs.filter(id=>selectable.some(f=>f.available.some(v=>v.id===id)));
  const worksheetRanges=ids.filter(id=>ranges[id]).map(id=>({version:id,...ranges[id]}));
  const scope=JSON.stringify([project.id,ids,worksheetRanges,connection,modelName,profile?.base,profile?.proxy,profilesRevision]);
  const messages=thread.scope===scope?thread.messages:[];
  const request={task:'question',conversation:true,versions:ids,worksheetRanges,connection,model:modelName,question,knowledge:[],
    history:messages.slice(-4).map(m=>({role:m.role,text:m.text.slice(0,700)}))};
  const signature=JSON.stringify([scope,request]),current=useRef(signature);current.current=signature;
  const pending=preview?.signature===signature?preview:null;
  const base='projects/'+project.id+'/review/';
  function resetContext(){epoch.current++;setPreview(null);setThread({scope:'',messages:[]});fail('');}
  useEffect(()=>{active.current=true;return()=>{active.current=false;epoch.current++;};},[]);
  useEffect(()=>{if(draft){resetContext();write(draft.question);setRefs([]);input.current?.focus();}},[draft]);
  useEffect(()=>{let live=true;api('review/profiles').then(list=>{if(live)setProfiles(list);}).catch(e=>{if(live)fail(e.message);});return()=>{live=false;};},[api,profilesRevision]);
  useEffect(()=>{if(log.current)log.current.scrollTop=log.current.scrollHeight;},[thread]);
  function reference(f,id){
    resetContext();setRefs(old=>[...old.filter(v=>!f.versions.some(s=>s.id===v)),...(id?[id]:[])]);
  }
  async function submit(e,fromPreview=false){
    e?.preventDefault();if(busy||!question.trim())return;if(!profile){configure();return;}if(!modelName){connectionDialog.current?.showModal();return;}
    if(pending&&!fromPreview){onPreflight();return;}
    const serial=epoch.current;
    const valid=()=>active.current&&epoch.current===serial&&current.current===signature;
    wait(true);fail('');
    try{
      const packet=pending||await api(base+'preview',request);
      if(!valid())return;
      if(packet.blockers.length||!pending&&(packet.warnings.length||!packet.generalConfirmation||ids.length||messages.length)){
        setPreview({...packet,signature});onPreflight();return;
      }
      const r=await api(base+'run',{...request,token:packet.token,confirm:true,confirmGeneral:packet.generalConfirmation,acknowledgeWarnings:fromPreview&&!!pending&&packet.warnings.length>0,outbound:packet.cloud||packet.cli});
      if(!valid())return;
      setThread({scope,messages:[...messages,{role:'user',text:question},{role:'assistant',text:r.reply,id:r.resultId}]});
      write('');setPreview(null);onResult(r,packet);input.current?.focus();
    }catch(ex){if(valid()){fail(ex.message);setPreview(null);}}finally{if(active.current)wait(false);}
  }
  const preflight=previewHost&&createPortal(<section className="stack chat-review"><h3>{preview?.destination||'发送内容'}</h3>
    {Array.isArray(preview?.coverage)&&preview.coverage.filter(c=>c.worksheet).map(c=>{const w=c.worksheet,r=ranges[c.version];return <fieldset key={c.version} className="stack review-fields"><legend>{c.file} · 表格取样</legend>
      <label>工作表<select aria-label={c.file+' 工作表'} value={r?.sheet||w.sheet} disabled={busy} onChange={e=>setRanges(old=>({...old,[c.version]:{sheet:e.target.value}}))}>{w.options.map(n=><option key={n}>{n}</option>)}</select></label>
      <label>从第几行开始<input aria-label={c.file+' 起始行'} type="number" min="1" max="1048576" placeholder="自动" value={r?.start??''} disabled={busy} onChange={e=>setRanges(old=>({...old,[c.version]:{sheet:r?.sheet||w.sheet,...(e.target.value?{start:Number(e.target.value)}:{})}}))}/></label>
      {pending&&<small>自第 {w.start} 行起取到 {c.read} 条，当前范围有 {c.detectedRows} 条可读记录。</small>}</fieldset>;})}
    {pending&&<><p>{pending.inputs.length?pending.inputs.length+' 份文件 · ':''}{pending.model} · {pending.classification}</p>
    {pending.inputs.map((f,i)=><p key={f.id}>F{i+1} · {f.name} · V{f.version}</p>)}
    {!!pending.rows.length&&<details open><summary>引用片段 · {pending.rows.length} 条</summary><ul className="excerpt-list">{pending.rows.map(r=><li key={r.id}><strong>{r.locator}</strong><p>{r.fields.excerpt}</p></li>)}</ul></details>}
    <details><summary>完整发送文本</summary><pre>{pending.payloadPreview}</pre></details>
    {!!pending.warnings.length&&<details open className="send-advice"><summary>发送提示（{pending.warnings.length}）</summary><ul>{pending.warnings.map(w=><li key={w}>{w}</li>)}</ul></details>}
    {pending.blockers.map((b,i)=><p key={i} className="error">{b}</p>)}</>}
    <button className="button primary" type="button" disabled={busy||!question.trim()||!!pending?.blockers.length} onClick={e=>submit(e,true)}>{busy?'处理中…':pending?(pending.warnings.length?'仅本次仍然发送':'确认发送'):'重新预检'}</button>
  </section>,previewHost);
  return <section className="workspace-chat" aria-label="项目 AI 对话">
    <div className="section-head"><h3><Icon name="sparkles" size={16}/>AI 对话</h3><div className="switches">
      {hasDrafts&&<button type="button" className="chat-draft-badge" onClick={onFocusDraft}>已生成草稿，见右侧 →</button>}
      {onToggleExpand&&<button type="button" className="chip-link" aria-pressed={!!expanded} onClick={onToggleExpand}>{expanded?'收起对话':'展开对话'}</button>}
      {hasDrafts&&<button type="button" className="chip-link" onClick={()=>onShow()}>查看草稿</button>}
      {(messages.length>0||hasDrafts)&&<button type="button" className="chip-link" disabled={busy} onClick={onClear}>清空</button>}
    </div></div>
    {messages.length>0&&<div className="chat-log" role="log" aria-label="本次对话" ref={log}>{messages.map((m,i)=><div key={i} className={'chat-turn '+m.role}>{m.role==='user'?<p>{m.text}</p>:<button type="button" className="chip-link" onClick={()=>onShow(m.id)}>查看答复 →</button>}</div>)}</div>}
    <form className="chat-compose" onSubmit={e=>submit(e)}>
      <textarea aria-label="给 AI 提问" ref={input} rows={3} title="Enter 发送，Shift+Enter 换行" onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing&&e.nativeEvent.keyCode!==229){e.preventDefault();e.currentTarget.form.requestSubmit();}}} maxLength={2500} value={question} disabled={busy} onChange={e=>{write(e.target.value);setPreview(null);}} placeholder="输入问题，也可以引用工作区文件…"/>
<div className="composer-tools"><button type="button" className={'chip-link'+(ids.length?' is-on':'')} disabled={busy} onClick={()=>referenceDialog.current.showModal()}><Icon name="fileText" size={16}/>引用文件{ids.length>0&&<span className="chip-count">{ids.length}</span>}</button><button type="button" className="chip-link connection-chip" disabled={busy} onClick={()=>profile?connectionDialog.current.showModal():configure()}><Icon name="layers" size={16}/>{profile?profile.name+' · '+(modelName||'选择模型'):'连接 AI'}</button><div className="chat-send"><button className="button primary" disabled={busy||!question.trim()} type="submit">
        {busy?'处理中…':!profile?'配置连接':!modelName?'选择模型':pending?'查看发送核对':ids.length||messages.length?'预览发送':'发送'}<Icon name="arrow" size={16}/></button></div></div>
    </form><dialog ref={referenceDialog} aria-label="引用项目文件" className="chat-picker"><div className="section-head"><h3>引用项目文件</h3><button type="button" className="button secondary" onClick={()=>referenceDialog.current.close()}>完成</button></div><div className="reference-list">        {!selectable.length&&<small>暂无可引用的文件版本</small>}
        {selectable.map(f=>{const chosen=f.available.find(v=>ids.includes(v.id));return <div key={f.id} className="reference-choice">
          <label><input type="checkbox" disabled={busy||!chosen&&ids.length>=6} checked={!!chosen} onChange={e=>reference(f,e.target.checked?f.available[0].id:'')}/>{f.name}</label>
          {chosen&&<select aria-label={f.name+' 引用版本'} disabled={busy} value={chosen.id} onChange={e=>reference(f,e.target.value)}>{f.available.map(v=><option key={v.id} value={v.id}>V{v.version}</option>)}</select>}
        </div>;})}
</div></dialog>
<dialog ref={connectionDialog} aria-label="对话连接" className="chat-picker"><div className="section-head"><h3>对话连接</h3><button type="button" className="button secondary" onClick={()=>connectionDialog.current.close()}>完成</button></div><div className="stack">        {profile&&<><select aria-label="AI 连接" disabled={busy} value={connection} onChange={e=>{resetContext();select(e.target.value);setModel(null);}}>{profiles.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select>
        <ModelPicker api={api} profile={profile} revision={profilesRevision} value={modelName} disabled={busy} onChange={v=>{resetContext();setModel(v);}}/></>}
<button type="button" className="text-link" onClick={()=>{connectionDialog.current.close();configure();}}>管理连接</button></div></dialog>{preflight}{error&&<p role="alert" className="error">{error}</p>}
  </section>;
}
