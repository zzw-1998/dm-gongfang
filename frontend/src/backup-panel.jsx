import React,{useEffect,useState} from 'react';

export function BackupPanel({api}){
  const [items,setItems]=useState([]),[selected,select]=useState(''),[target,setTarget]=useState('');
  const [busy,wait]=useState(false),[error,fail]=useState(''),[message,report]=useState('');
  useEffect(()=>{let live=true;api('backups').then(rows=>{if(live)setItems(rows);}).catch(e=>{if(live)fail(e.message);});return()=>{live=false;};},[api]);
  async function run(action){
    wait(true);fail('');report('');
    try{await action();setItems(await api('backups'));}catch(e){fail(e.message);}finally{wait(false);}
  }
  return <section className="card config stack"><div className="section-head"><h2>备份与恢复</h2><button className="button secondary" disabled={busy} onClick={()=>run(async()=>{const b=await api('backups/create',{});select(b.id);report('已备份并校验 '+b.files+' 个文件。');})}>创建备份</button></div>
    <p>备份主库、已登记的项目文件和产物、私人资料目录及密钥保护文件。恢复到新的空目录后，可在本机存储中关联。</p>
    {items.length>0&&<><label>备份版本<select value={selected} onChange={e=>select(e.target.value)}><option value="">请选择</option>{items.map(b=><option key={b.id} value={b.id}>{b.error||new Date(b.at).toLocaleString('zh-CN')} · {b.files} 项</option>)}</select></label>
      <label>恢复目标<input value={target} onChange={e=>setTarget(e.target.value)} placeholder="新的空目录完整路径"/></label>
      <button className="button secondary" disabled={busy||!target.trim()||!selected} onClick={()=>run(async()=>{const b=await api('backups/restore',{id:selected,target});report('已校验并恢复到 '+b.target);})}>恢复副本</button></>}
    {error&&<p role="alert" className="error">{error}</p>}{message&&<p role="status">{message}</p>}</section>;
}
