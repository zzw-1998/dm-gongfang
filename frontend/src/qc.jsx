import React,{useEffect,useMemo,useRef,useState} from 'react';
import {Icon} from './icon.jsx';
import {FileDropField,useUiFeedback} from './ui-feedback.jsx';

const kinds=['CRF','DS','ECS','DMP','锁库包','其他'];
const sliceStatuses=['待开始','质控中','已提交'];
const itemStatuses=['待处理','已修改','待外部确认','已处理','不采纳'];
const closedStatus=new Set(['已处理','不采纳']);

function QcDialog({title,wide,onClose,children}){
  const ref=useRef(null);
  useEffect(()=>{if(ref.current&&!ref.current.open)ref.current.showModal();},[]);
  function dismiss(){if(ref.current?.open)ref.current.close();onClose();}
  return <dialog ref={ref} className={'qc-dialog'+(wide?' qc-wide':'')} aria-label={title} onCancel={e=>{e.preventDefault();dismiss();}} onClick={e=>{if(e.target===ref.current)dismiss();}}>
    <div className="section-head"><h2>{title}</h2><button type="button" className="icon-button" aria-label="关闭" onClick={dismiss}><Icon name="close"/></button></div>
    {children}
  </dialog>;
}
function Quote({text}){
  if(!text)return null;
  if(text.length<=36)return <p className="qc-quote">「{text}」</p>;
  return <details className="qc-quote"><summary>「{text.slice(0,36)}…」</summary><p>「{text}」</p></details>;
}
function TopicDialog({initial,onClose,onSubmit}){
  const [title,setTitle]=useState(initial?.title||''),[kind,setKind]=useState(initial?.kind||'CRF'),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  async function save(e){
    e.preventDefault();setBusy(true);setError('');
    try{await onSubmit({id:initial?.id,title,kind});}
    catch(err){setError(err.message);setBusy(false);}
  }
  return <QcDialog title={initial?'重命名质控主题':'新建质控主题'} onClose={onClose}><form className="stack" onSubmit={save}>
    {error&&<p className="error" role="alert">{error}</p>}
    <label>主题名称<input required maxLength={120} value={title} onChange={e=>setTitle(e.target.value)} autoFocus/></label>
    <label>类型<select aria-label="质控类型" value={kind} onChange={e=>setKind(e.target.value)}>{kinds.map(item=><option key={item}>{item}</option>)}</select></label>
    <div className="dialog-actions"><button type="button" className="button secondary" onClick={onClose} disabled={busy}>取消</button><button className="button primary" disabled={busy||!title.trim()}>{initial?'保存':'创建'}</button></div>
  </form></QcDialog>;
}
function RoundDialog({round,versions,onClose,onSubmit}){
  const [label,setLabel]=useState(round?.label||''),[fileId,setFile]=useState(round?.file_version_id||''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  async function save(e){
    e.preventDefault();setBusy(true);setError('');
    try{await onSubmit({id:round?.id,label,file_version_id:fileId});}
    catch(err){setError(err.message);setBusy(false);}
  }
  return <QcDialog title={round?'编辑轮次':'新轮次'} onClose={onClose}><form className="stack" onSubmit={save}>
    {error&&<p className="error" role="alert">{error}</p>}
    <label>轮次说明<input maxLength={80} value={label} onChange={e=>setLabel(e.target.value)} placeholder="例如 V1.0 初稿" autoFocus/></label>
    <label>关联文件版本<select aria-label="关联文件版本" value={fileId} onChange={e=>setFile(e.target.value)}><option value="">不关联</option>{versions.map(file=><option key={file.id} value={file.id}>{file.name} · V{file.version}</option>)}{fileId&&!versions.some(file=>file.id===fileId)&&<option value={fileId}>已关联的版本</option>}</select></label>
    <div className="dialog-actions"><button type="button" className="button secondary" onClick={onClose} disabled={busy}>取消</button><button className="button primary" disabled={busy}>{round?'保存':'创建'}</button></div>
  </form></QcDialog>;
}
function SliceDialog({slice,onClose,onSubmit}){
  const [name,setName]=useState(slice?.name||''),[owner,setOwner]=useState(slice?.owner||''),[status,setStatus]=useState(slice?.status||'待开始'),[note,setNote]=useState(slice?.note||''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  async function save(e){
    e.preventDefault();setBusy(true);setError('');
    try{await onSubmit({id:slice?.id,name,owner,status,note});}
    catch(err){setError(err.message);setBusy(false);}
  }
  return <QcDialog title={slice?'编辑分工':'添加分工'} onClose={onClose}><form className="stack" onSubmit={save}>
    {error&&<p className="error" role="alert">{error}</p>}
    <label>切片名称<input required maxLength={80} value={name} onChange={e=>setName(e.target.value)} autoFocus/></label>
    <label>主责人<input maxLength={40} value={owner} onChange={e=>setOwner(e.target.value)}/></label>
    <label>进度<select aria-label="分工进度" value={status} onChange={e=>setStatus(e.target.value)}>{sliceStatuses.map(item=><option key={item}>{item}</option>)}</select></label>
    <label>备注<textarea maxLength={500} value={note} onChange={e=>setNote(e.target.value)}/></label>
    <div className="dialog-actions"><button type="button" className="button secondary" onClick={onClose} disabled={busy}>取消</button><button className="button primary" disabled={busy||!name.trim()}>保存</button></div>
  </form></QcDialog>;
}
function ItemDialog({item,slices,onClose,onSubmit}){
  const [location,setLocation]=useState(item.location||''),[slice,setSlice]=useState(item.slice||''),[reporter,setReporter]=useState(item.reporter||''),[description,setDescription]=useState(item.description||''),[note,setNote]=useState(item.note||''),[status,setStatus]=useState(item.status||'待处理'),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const names=[...new Set([slice,...slices.map(row=>row.name)].filter(Boolean))];
  async function save(e){
    e.preventDefault();setBusy(true);setError('');
    try{await onSubmit({id:item.id,location,slice,reporter,description,note,status});}
    catch(err){setError(err.message);setBusy(false);}
  }
  return <QcDialog title={'编辑 '+item.code} onClose={onClose}><form className="stack" onSubmit={save}>
    {error&&<p className="error" role="alert">{error}</p>}
    <div className="form-grid">
      <label>位置<input maxLength={200} value={location} onChange={e=>setLocation(e.target.value)}/></label>
      <label>切片<select aria-label="切片" value={slice} onChange={e=>setSlice(e.target.value)}><option value="">不指定</option>{names.map(name=><option key={name}>{name}</option>)}</select></label>
      <label>提出人<input maxLength={80} value={reporter} onChange={e=>setReporter(e.target.value)}/></label>
      <label>状态<select aria-label="条目状态" value={status} onChange={e=>setStatus(e.target.value)}>{itemStatuses.map(itemName=><option key={itemName}>{itemName}</option>)}</select></label>
    </div>
    <label>描述<textarea required maxLength={4000} value={description} onChange={e=>setDescription(e.target.value)}/></label>
    <label>备注<textarea maxLength={500} value={note} onChange={e=>setNote(e.target.value)}/></label>
    <div className="dialog-actions"><button type="button" className="button secondary" onClick={onClose} disabled={busy}>取消</button><button className="button primary" disabled={busy||!description.trim()}>保存</button></div>
  </form></QcDialog>;
}
function ImportDialog({api,base,topic,roundNo,onClose,onSaved}){
  const {toast}=useUiFeedback();
  const rounds=topic.rounds,slices=topic.slices;
  const [roundChoice,setRound]=useState(String(roundNo||rounds.at(-1)?.round_no||1)),[sliceChoice,setSlice]=useState(''),[tab,setTab]=useState('word');
  const [wordRows,setWord]=useState([]),[notes,setNotes]=useState([]),[paste,setPaste]=useState(''),[pasteReporter,setPasteReporter]=useState(''),[pasteRows,setPasteRows]=useState([]),[pasteHint,setPasteHint]=useState('');
  const [manual,setManual]=useState({location:'',reporter:'',description:'',status:'待处理'}),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  function chosen(rows){return rows.filter(row=>row.picked&&row.description.trim());}
  async function parseFiles(list){
    const files=[...list].filter(Boolean);
    if(!files.length)return;
    if(files.length>5){setError('一次最多选择 5 个 .docx 文件。');return;}
    setBusy(true);setError('');setNotes([]);setWord([]);
    const rows=[],messages=[],seen=new Set();
    for(const file of files){
      try{
        const form=new FormData();form.set('file',file);form.set('topicId',topic.id);
        const result=await api(base+'parse-docx',form);
        if(!result.comments.length)messages.push(result.fileName+'：该文件中未检测到批注。');
        result.comments.forEach((comment,index)=>{
          const duplicate=!!comment.duplicate||!!(comment.fingerprint&&seen.has(comment.fingerprint));
          if(comment.fingerprint)seen.add(comment.fingerprint);
          rows.push({key:result.fileName+'#'+index+'#'+comment.fingerprint,picked:!duplicate,duplicate,location:comment.location||'',quote:comment.quote||'',reporter:comment.author||'',description:comment.description||'',replies:comment.replies||'',fingerprint:comment.fingerprint||'',source:'Word批注',sourceFile:result.fileName});
        });
      }catch(err){messages.push(file.name+'：'+err.message);}
    }
    setWord(rows);setNotes(messages);setBusy(false);
  }
  async function previewText(){
    setBusy(true);setError('');setPasteHint('');
    try{
      const result=await api(base+'parse-text',{text:paste,reporter:pasteReporter});
      setPasteRows(result.items.map((item,index)=>({...item,key:'p'+index,picked:true,quote:'',replies:'',fingerprint:'',source:'文本粘贴',sourceFile:''})));
      if(!result.items.length)setPasteHint('未识别到有效条目，请检查粘贴内容。');
    }catch(err){setError(err.message);}finally{setBusy(false);}
  }
  async function commit(rows){
    const items=chosen(rows);
    if(!items.length)return;
    setBusy(true);setError('');
    try{
      const next=await api(base+'import-items',{topicId:topic.id,roundNo:Number(roundChoice),slice:sliceChoice,items:items.map(row=>({location:row.location,quote:row.quote||'',reporter:row.reporter||'',source:row.source,sourceFile:row.sourceFile||'',description:row.description.trim(),replies:row.replies||'',status:'待处理',note:'',fingerprint:row.fingerprint||''}))});
      toast('已导入 '+items.length+' 条意见');
      onSaved(next);
    }catch(err){setError(err.message);setBusy(false);}
  }
  async function addManual(e){
    e.preventDefault();setBusy(true);setError('');
    try{const next=await api(base+'save-item',{topicId:topic.id,roundNo:Number(roundChoice),slice:sliceChoice,location:manual.location,reporter:manual.reporter,description:manual.description,status:manual.status,note:''});toast('已保存条目');onSaved(next);}
    catch(err){setError(err.message);setBusy(false);}
  }
  const wordPicked=chosen(wordRows).length,pastePicked=chosen(pasteRows).length;
  const fresh=wordRows.filter(row=>!row.duplicate).length;
  return <QcDialog title="导入 / 新增" wide onClose={onClose}><div className="qc-import stack">
    {error&&<p className="error" role="alert">{error}</p>}
    <div className="qc-import-meta">
      <label>归属轮次<select aria-label="归属轮次" className="qc-compact" value={roundChoice} onChange={e=>setRound(e.target.value)}>{rounds.map(round=><option key={round.id} value={round.round_no}>R{round.round_no}{round.label?' · '+round.label:''}</option>)}</select></label>
      <label>归属切片<select aria-label="归属切片" className="qc-compact" value={sliceChoice} onChange={e=>setSlice(e.target.value)}><option value="">不指定</option>{slices.map(slice=><option key={slice.id} value={slice.name}>{slice.name}</option>)}</select></label>
    </div>
    <div className="qc-tabs" role="tablist">{[['word','Word 批注 (.docx)'],['text','粘贴文本'],['manual','手动新增']].map(([id,label])=><button type="button" key={id} role="tab" aria-selected={tab===id} className="button secondary qc-mini" onClick={()=>setTab(id)}>{label}</button>)}</div>
    {tab==='word'&&<div className="stack">
      <FileDropField label="选择 Word 文件" hint="最多 5 个 .docx" accept=".docx" multiple disabled={busy} onFiles={parseFiles}/>
      <p className="qc-hint">仅在本地内存解析批注，不保存、不联网、不改动原文件。</p>
      {!!notes.length&&<div className="qc-note-list" role="status">{notes.map(note=><p key={note}>{note}</p>)}</div>}
      {!!wordRows.length&&<>
        <div className="qc-import-actions"><button type="button" className="text-link" onClick={()=>setWord(rows=>rows.map(row=>({...row,picked:!row.duplicate})))}>全选新增</button><button type="button" className="text-link" onClick={()=>setWord(rows=>rows.map(row=>({...row,picked:false})))}>全不选</button><span>共 {wordRows.length} 条 · 新增 {fresh} · 已存在 {wordRows.length-fresh} · 已选 {wordPicked}</span></div>
        <div className="qc-table-wrap qc-preview"><table className="qc-table"><thead><tr><th></th><th>提出人</th><th>位置</th><th>描述</th></tr></thead><tbody>{wordRows.map(row=><tr key={row.key} className={row.duplicate?'is-dup':''}><td><input type="checkbox" checked={row.picked} aria-label={'选择 '+row.description.slice(0,20)} onChange={e=>setWord(list=>list.map(item=>item.key===row.key?{...item,picked:e.target.checked}:item))}/></td><td className="qc-author-cell"><div>{row.reporter||'未署名'}</div>{row.duplicate&&<small className="qc-dup">已存在</small>}</td><td>{row.location||'—'}<Quote text={row.quote}/></td><td><div className="qc-desc">{row.description}</div>{row.replies&&<div className="qc-replies">回复：{row.replies}</div>}</td></tr>)}</tbody></table></div>
        <div className="dialog-actions"><button type="button" className="button secondary" onClick={onClose}>取消</button><button type="button" className="button primary" disabled={busy||!wordPicked} onClick={()=>commit(wordRows)}>确认导入（{wordPicked} 条）</button></div>
      </>}
    </div>}
    {tab==='text'&&<div className="stack">
      <label>提出人<input maxLength={80} value={pasteReporter} onChange={e=>setPasteReporter(e.target.value)} placeholder="可选，应用到本次全部条目"/></label>
      <label>意见文本<textarea value={paste} onChange={e=>{setPaste(e.target.value);setPasteRows([]);setPasteHint('');}} placeholder={'每行一条。可用 1. 或 - 开头，也可用【位置】描述。'}/></label>
      <div className="actions"><button type="button" className="button secondary" disabled={busy||!paste.trim()} onClick={previewText}>识别预览</button></div>
      {pasteHint&&<p className="qc-hint" role="status">{pasteHint}</p>}
      {!!pasteRows.length&&<>
        <div className="qc-table-wrap qc-preview"><table className="qc-table"><thead><tr><th></th><th>位置</th><th>描述</th></tr></thead><tbody>{pasteRows.map(row=><tr key={row.key}><td><input type="checkbox" checked={row.picked} aria-label="选择条目" onChange={e=>setPasteRows(list=>list.map(item=>item.key===row.key?{...item,picked:e.target.checked}:item))}/></td><td><input aria-label="位置" value={row.location} maxLength={200} onChange={e=>setPasteRows(list=>list.map(item=>item.key===row.key?{...item,location:e.target.value}:item))}/></td><td><textarea aria-label="描述" value={row.description} maxLength={4000} onChange={e=>setPasteRows(list=>list.map(item=>item.key===row.key?{...item,description:e.target.value}:item))}/></td></tr>)}</tbody></table></div>
        <div className="dialog-actions"><button type="button" className="button secondary" onClick={onClose}>取消</button><button type="button" className="button primary" disabled={busy||!pastePicked} onClick={()=>commit(pasteRows)}>确认导入（{pastePicked} 条）</button></div>
      </>}
    </div>}
    {tab==='manual'&&<form className="stack" onSubmit={addManual}>
      <label>位置<input maxLength={200} value={manual.location} onChange={e=>setManual({...manual,location:e.target.value})}/></label>
      <label>提出人<input maxLength={80} value={manual.reporter} onChange={e=>setManual({...manual,reporter:e.target.value})}/></label>
      <label>描述<textarea required maxLength={4000} value={manual.description} onChange={e=>setManual({...manual,description:e.target.value})}/></label>
      <label>状态<select aria-label="条目状态" value={manual.status} onChange={e=>setManual({...manual,status:e.target.value})}>{itemStatuses.map(item=><option key={item}>{item}</option>)}</select></label>
      <div className="dialog-actions"><button type="button" className="button secondary" onClick={onClose} disabled={busy}>取消</button><button className="button primary" disabled={busy||!manual.description.trim()}>添加</button></div>
    </form>}
  </div></QcDialog>;
}

export function QcPanel({project,api,archived}){
  const {confirm,toast}=useUiFeedback();
  const base='projects/'+project.id+'/qc';
  const [data,setData]=useState(null),[topicId,setTopicId]=useState(''),[roundNo,setRoundNo]=useState(null),[error,setError]=useState('');
  const [filter,setFilter]=useState('全部'),[query,setQuery]=useState(''),[reporter,setReporter]=useState(''),[sliceFilter,setSliceFilter]=useState(''),[roundFilter,setRoundFilter]=useState('');
  const [openOnly,setOpenOnly]=useState(false),[selected,setSelected]=useState(()=>new Set()),[batch,setBatch]=useState('待处理'),[notice,setNotice]=useState(''),[statusNote,setStatusNote]=useState(''),[editor,setEditor]=useState(null),[busy,setBusy]=useState(false);
  useEffect(()=>{
    let alive=true;
    api(base).then(next=>{if(!alive)return;setData(next);setTopicId(id=>next.topics.some(topic=>topic.id===id)?id:(next.topics[0]?.id||''));}).catch(err=>{if(alive)setError(err.message);});
    return ()=>{alive=false;};
  },[api,base]);
  const topic=data?.topics.find(item=>item.id===topicId)||null;
  useEffect(()=>{
    setSelected(new Set());setFilter('全部');setReporter('');setSliceFilter('');setRoundFilter('');setQuery('');setNotice('');setStatusNote('');setOpenOnly(false);
  },[topicId]);
  useEffect(()=>{if(topic)setRoundNo(topic.rounds.at(-1)?.round_no||1);},[topic?.id]);
  function adopt(next){
    setData({topics:next.topics||[],fileVersions:next.fileVersions||[]});
    setSelected(prev=>{
      const ids=new Set((next.topics||[]).flatMap(item=>item.items.map(row=>row.id)));
      return new Set([...prev].filter(id=>ids.has(id)));
    });
  }
  async function run(fn){setBusy(true);setError('');try{await fn();}catch(err){setError(err.message);}finally{setBusy(false);}}
  const items=topic?.items||[];
  const counts=useMemo(()=>{
    const tally={全部:items.length};
    for(const status of itemStatuses)tally[status]=items.filter(item=>item.status===status).length;
    return tally;
  },[items]);
  const reporters=useMemo(()=>[...new Set(items.map(item=>item.reporter).filter(Boolean))],[items]);
  const visible=useMemo(()=>items.filter(item=>{
    if(roundFilter&&String(item.round_no)!==roundFilter)return false;
    if(sliceFilter&&item.slice!==sliceFilter)return false;
    if(reporter&&item.reporter!==reporter)return false;
    if(filter!=='全部'&&item.status!==filter)return false;
    if(openOnly&&filter==='全部'&&closedStatus.has(item.status))return false;
    if(query.trim()){
      const hay=[item.code,item.location,item.reporter,item.description].join('\n').toLowerCase();
      if(!hay.includes(query.trim().toLowerCase()))return false;
    }
    return true;
  }),[items,roundFilter,sliceFilter,reporter,filter,openOnly,query]);
  const visibleIds=visible.map(item=>item.id);
  const allPicked=visibleIds.length>0&&visibleIds.every(id=>selected.has(id));
  const current=topic?.rounds.find(round=>round.round_no===roundNo)||topic?.rounds.at(-1)||null;
  async function changeStatus(item,status){
    setError('');
    try{
      adopt(await api(base+'/save-item',{id:item.id,status}));
      toast('已更新状态');
      setStatusNote(openOnly&&closedStatus.has(status)?`${item.code} 已标记为${status}，可取消勾选「只看未闭环」找回。`:'');
    }catch(err){setError(err.message);}
  }
  async function remove(kind,id,spec){
    const ok=await confirm(spec);
    if(!ok)return;
    await run(async()=>{
      const next=await api(base+'/delete-'+kind,{id});
      adopt(next);
      if(kind==='topic'){setTopicId(next.topics[0]?.id||'');toast('已删除质控主题');}
      if(kind==='item')toast('已删除条目');
    });
  }
  if(!data)return <section className="card qc-panel"><p role="status">{error||'正在读取质控记录…'}</p></section>;
  if(!topic)return <section className="card qc-panel qc-empty">{error&&<p className="error" role="alert">{error}</p>}<span className="quiet-mark"><Icon name="fileText" size={20}/></span><h2>还没有质控记录</h2><p>用于汇总线下 Word 批注与文字意见，仅保存在本机，不改动原文档。</p>{!archived&&<button type="button" className="button primary" onClick={()=>setEditor({type:'topic'})}>+ 新建质控主题</button>}{editor?.type==='topic'&&<TopicDialog initial={editor.topic} onClose={()=>setEditor(null)} onSubmit={async input=>{const next=await api(base+'/save-topic',input);adopt(next);setTopicId(next.id);setEditor(null);toast('已保存质控主题');}}/>}</section>;
  const submitted=topic.slices.filter(slice=>slice.status==='已提交').length;
  return <div className="qc-panel">
    {error&&<p className="error" role="alert">{error}</p>}
    <section className="card qc-card">
      <div className="qc-head">
        <div className="qc-topic-line">
          <label className="qc-inline">质控主题<select aria-label="质控主题" className="qc-compact" value={topic.id} onChange={e=>setTopicId(e.target.value)}>{data.topics.map(item=><option key={item.id} value={item.id}>{item.title}</option>)}</select></label>
          <span className="qc-kind">{topic.kind}</span>
          {!archived&&<div className="qc-topic-actions"><button type="button" className="button secondary qc-mini" onClick={()=>setEditor({type:'topic'})}>+ 新建</button><button type="button" className="button secondary qc-mini" onClick={()=>setEditor({type:'topic',topic})}>重命名</button><button type="button" className="button secondary qc-mini qc-danger-btn" onClick={()=>remove('topic',topic.id,{title:'删除质控主题',message:'删除「'+topic.title+'」及其轮次、分工和全部条目？',danger:true,confirmText:'删除'})}>删除</button></div>}
        </div>
        <div className="qc-round-line">
          {topic.rounds.length>1?<label className="qc-inline">当前轮次<select aria-label="当前轮次" className="qc-compact" value={current?.round_no||''} onChange={e=>setRoundNo(Number(e.target.value))}>{topic.rounds.map(round=><option key={round.id} value={round.round_no}>R{round.round_no}</option>)}</select></label>:<span className="qc-round-pill">当前轮次：R{current?.round_no||1}</span>}
          {current?.label&&<span className="qc-pill">{current.label}</span>}
          {current?.file_name&&<span className="qc-pill">关联：{current.file_name} · V{current.version}</span>}
          {!archived&&<><button type="button" className="button secondary qc-mini" onClick={()=>setEditor({type:'round',round:current})}>编辑轮次</button><button type="button" className="button secondary qc-mini" onClick={()=>setEditor({type:'round'})}>+ 新轮次</button></>}
        </div>
      </div>
      {notice&&<p className="qc-notice" role="status">{notice}</p>}
    </section>
    <details className="qc-slices-card">
      <summary><span>分工（{topic.slices.length}）{submitted>0?' · 已提交 '+submitted:''}</span></summary>
      <div className="qc-slice-body">
        {topic.slices.length?<div className="qc-table-wrap"><table className="qc-table qc-slice-table"><thead><tr><th>切片名称</th><th>主责人</th><th>进度</th><th>备注</th><th>操作</th></tr></thead><tbody>{topic.slices.map(slice=><tr key={slice.id}><td>{slice.name}</td><td>{slice.owner||'—'}</td><td><select aria-label={slice.name+'进度'} className="qc-status" data-status={slice.status} value={slice.status} disabled={archived||busy} onChange={e=>run(async()=>{adopt(await api(base+'/save-slice',{id:slice.id,topicId:topic.id,name:slice.name,owner:slice.owner,status:e.target.value,note:slice.note}));toast('已更新分工');})}>{sliceStatuses.map(status=><option key={status}>{status}</option>)}</select></td><td>{slice.note||'—'}</td><td className="qc-ops">{!archived&&<><button type="button" className="text-link" onClick={()=>setEditor({type:'slice',slice})}>编辑</button><button type="button" className="text-link qc-danger" onClick={()=>remove('slice',slice.id,{title:'删除分工',message:'删除切片「'+slice.name+'」？已导入条目仍会保留。',danger:true,confirmText:'删除'})}>删除</button></>}</td></tr>)}</tbody></table></div>:<p className="qc-hint">尚未添加分工。</p>}
        {!archived&&<button type="button" className="button secondary qc-mini" onClick={()=>setEditor({type:'slice'})}>+ 添加分工</button>}
      </div>
    </details>
    <section className="card qc-card">
      <div className="qc-pills" role="toolbar" aria-label="进度筛选">{[['全部','全部 '+counts.全部],...itemStatuses.map(status=>[status,status+' '+counts[status]])].map(([status,label])=><button type="button" key={status} aria-pressed={filter===status} onClick={()=>{setFilter(status);if(closedStatus.has(status))setOpenOnly(false);setStatusNote('');}}>{label}</button>)}</div>
      <div className="qc-toolbar">
        {!archived&&<button type="button" className="button primary" onClick={()=>setEditor({type:'import'})}>+ 导入 / 新增</button>}
        <input className="qc-search" type="search" value={query} onChange={e=>setQuery(e.target.value)} placeholder="搜索编号、位置、提出人或描述" aria-label="搜索编号、位置、提出人或描述"/>
        <select aria-label="提出人" className="qc-compact" value={reporter} onChange={e=>setReporter(e.target.value)}><option value="">提出人</option>{reporters.map(name=><option key={name}>{name}</option>)}</select>
        {!!topic.slices.length&&<select aria-label="切片" className="qc-compact" value={sliceFilter} onChange={e=>setSliceFilter(e.target.value)}><option value="">切片</option>{topic.slices.map(slice=><option key={slice.id} value={slice.name}>{slice.name}</option>)}</select>}
        {topic.rounds.length>1&&<select aria-label="轮次" className="qc-compact" value={roundFilter} onChange={e=>setRoundFilter(e.target.value)}><option value="">轮次</option>{topic.rounds.map(round=><option key={round.id} value={round.round_no}>R{round.round_no}</option>)}</select>}
        <label className="qc-check"><input type="checkbox" checked={openOnly} onChange={e=>{setOpenOnly(e.target.checked);if(!e.target.checked){setNotice('');setStatusNote('');}}}/>只看未闭环</label>
      </div>
      {statusNote&&<p className="qc-notice" role="status">{statusNote}</p>}
      {!archived&&selected.size>0&&<div className="qc-batch"><span>已选 {selected.size} 条</span><select aria-label="批量状态" className="qc-compact" value={batch} onChange={e=>setBatch(e.target.value)}>{itemStatuses.map(status=><option key={status}>{status}</option>)}</select><button type="button" className="button primary qc-mini" disabled={busy} onClick={()=>run(async()=>{const ids=[...selected];adopt(await api(base+'/batch-status',{ids,status:batch,topicId:topic.id}));setSelected(new Set());toast('已批量更新 '+ids.length+' 条状态');})}>批量更新</button><button type="button" className="button secondary qc-mini" onClick={()=>setSelected(new Set())}>取消选择</button></div>}
      {visible.length?<div className="qc-table-wrap"><table className="qc-table"><thead><tr>{!archived&&<th className="qc-checkcol"><input type="checkbox" checked={allPicked} aria-label="选择当前条目" onChange={()=>setSelected(prev=>{const next=new Set(prev);if(allPicked)visibleIds.forEach(id=>next.delete(id));else visibleIds.forEach(id=>next.add(id));return next;})}/></th>}<th>编号</th><th>位置</th><th>提出人 / 来源</th><th>描述</th><th>状态</th>{!archived&&<th>操作</th>}</tr></thead><tbody>{visible.map(item=><tr key={item.id}>{!archived&&<td><input type="checkbox" checked={selected.has(item.id)} aria-label={'选择 '+item.code} onChange={()=>setSelected(prev=>{const next=new Set(prev);if(next.has(item.id))next.delete(item.id);else next.add(item.id);return next;})}/></td>}<td><div className="qc-code">{item.code}</div><small className="qc-round-tag">R{item.round_no}</small></td><td><div className="qc-loc">{(item.location||item.slice)?<div className="qc-loc-line">{item.location&&<span>{item.location}</span>}{item.slice&&item.slice!==item.location&&<span className="qc-pill">{item.slice}</span>}</div>:null}<Quote text={item.quote}/>{!item.location&&!item.slice&&!item.quote&&'—'}</div></td><td><div>{item.reporter||'未署名'}</div><small className="qc-source" title={item.source==='Word批注'&&item.source_file?item.source_file:undefined}>{item.source}</small></td><td><div className="qc-desc">{item.description}</div>{item.replies&&<div className="qc-replies">回复：{item.replies}</div>}{item.note&&<div className="qc-note">备注：{item.note}</div>}</td><td><select aria-label={item.code+'状态'} className="qc-status" data-status={item.status} value={item.status} disabled={archived} onChange={e=>changeStatus(item,e.target.value)}>{itemStatuses.map(status=><option key={status}>{status}</option>)}</select></td>{!archived&&<td className="qc-ops"><button type="button" className="text-link" onClick={()=>setEditor({type:'item',item})}>编辑</button><button type="button" className="text-link qc-danger" onClick={()=>remove('item',item.id,{title:'删除条目',message:'删除 '+item.code+'？此操作不可恢复。',danger:true,confirmText:'删除'})}>删除</button></td>}</tr>)}</tbody></table></div>:<div className="qc-empty quiet"><span className="quiet-mark"><Icon name="search" size={20}/></span><p>{items.length?'当前筛选下没有条目。':'还没有质控条目，可导入 Word 批注或粘贴文字意见。'}</p></div>}
    </section>
    {editor?.type==='topic'&&<TopicDialog initial={editor.topic} onClose={()=>setEditor(null)} onSubmit={async input=>{const next=await api(base+'/save-topic',input);adopt(next);setTopicId(next.id);setEditor(null);toast('已保存质控主题');}}/>}
    {editor?.type==='round'&&<RoundDialog round={editor.round} versions={data.fileVersions} onClose={()=>setEditor(null)} onSubmit={async input=>{const creating=!input.id;const next=await api(base+'/save-round',{...input,topicId:topic.id});adopt(next);if(creating){setRoundNo(next.round_no);if(next.round_no>1){setOpenOnly(true);const hidden=(next.topics.find(item=>item.id===topic.id)?.items||[]).filter(item=>closedStatus.has(item.status)).length;setNotice(`已开启 R${next.round_no}，默认仅显示未闭环条目（已隐藏 ${hidden} 条已处理/不采纳），可取消勾选查看全部。`);}}toast(creating?'已创建新轮次':'已保存轮次');setEditor(null);}}/>}
    {editor?.type==='slice'&&<SliceDialog slice={editor.slice} onClose={()=>setEditor(null)} onSubmit={async input=>{adopt(await api(base+'/save-slice',{...input,topicId:topic.id}));toast('已更新分工');setEditor(null);}}/>}
    {editor?.type==='item'&&<ItemDialog item={editor.item} slices={topic.slices} onClose={()=>setEditor(null)} onSubmit={async input=>{adopt(await api(base+'/save-item',input));toast('已保存条目');setEditor(null);}}/>}
    {editor?.type==='import'&&<ImportDialog api={api} base={base+'/'} topic={topic} roundNo={current?.round_no} onClose={()=>setEditor(null)} onSaved={next=>{adopt(next);setEditor(null);}}/>}
  </div>;
}
