import React,{useEffect,useState} from 'react';
import {RosterPrep} from './roster-prep.jsx';
import {Icon} from './icon.jsx';

export function LocalDesks({api}){
  const [prepare,showPrep]=useState(null);
  const [groups,setGroups]=useState(null),[error,fail]=useState(''),[status,setStatus]=useState({});
  useEffect(()=>{let live=true;api('local-desks').then(v=>{if(live)setGroups(v);}).catch(e=>{if(live)fail(e.message);});return()=>{live=false;};},[api]);
  const report=(id,value)=>setStatus(old=>({...old,[id]:value}));
  async function open(app){
    const tab=app.kind==='service'?window.open('about:blank','_blank'):null;
    if(tab)tab.opener=null;
    report(app.id,{busy:true});
    try{
      const r=await api('local-desks/'+app.id+'/open',{});
      if(r.notice)report(app.id,{text:r.notice});
      else if(r.url&&tab&&!tab.closed){tab.location.replace(r.url);report(app.id,{text:'已在新窗口打开'});}
      else if(r.url)report(app.id,{url:r.url});
      else report(app.id,{text:r.state==='running'?'程序已打开，可从任务栏切换。':'已请求打开程序。'});
    }catch(e){tab?.close();report(app.id,{error:e.message});}
  }
  if(prepare)return <RosterPrep siteAliases={prepare} onBack={()=>showPrep(null)}/>;
  return <div className="catalog-layout">{error&&<p role="alert" className="error">{error}</p>}
    {groups?.length===0&&<section className="card"><div className="quiet-empty"><span className="quiet-mark"><Icon name="grid" size={20}/></span><p>当前账户尚未登记扩展台。</p><small>下一步：在设置目录（与 settings.json 同级，文件夹名仍是 DMWorkbench）新建 local-launchers.json，格式为 dm-local-desks-v1。Windows 可登记桌面程序；其他系统请登记本机 Node 服务。也可先打开 <a href="#addons">附加组件</a> 使用已安装的本机工具。</small></div></section>}
    {groups?.map(group=><section className="card stack" key={group.id}><div className="section-name"><Icon name="layers"/><h2>{group.name}</h2></div>
      {group.apps.map(app=>{const feedback=status[app.id]||{};return <div className="stack" key={app.id}><div className="section-head output-row"><strong>{app.name}</strong><div className="switches">{app.id==='id-program'&&<button type="button" className="button secondary" onClick={()=>showPrep(Array.isArray(app.siteAliases)?app.siteAliases:[])}>名单预检</button>}<button type="button" className="button secondary" aria-label={'打开'+app.name} disabled={feedback.busy||!app.available} onClick={()=>open(app)}>{feedback.busy?'正在打开…':app.available?'打开':'未找到程序'}</button></div></div>
        {feedback.text&&<small role="status">{feedback.text}</small>}{feedback.error&&<small className="error" role="alert">{feedback.error}</small>}{feedback.url&&<a className="text-link" href={feedback.url} target="_blank" rel="noreferrer">打开已就绪的服务 →</a>}</div>;})}
    </section>)}</div>;
}
