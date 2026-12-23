import React,{useEffect,useRef,useState} from 'react';
import {DateField} from './date-field.jsx';
import {Icon} from './icon.jsx';
import {useUiFeedback} from './ui-feedback.jsx';

const money=n=>new Intl.NumberFormat('zh-CN',{style:'currency',currency:'CNY'}).format(n/100);
const missing=n=>n??'—';
const fields={
  contract:[['name','合同名称'],['amount','本份合同金额（元）','money'],['start','合同开始日期','date'],['end','合同结束日期','date']],
  invoice:[['contract_id','所属合同','contract'],['plan_date','计划开票日期','date'],['planned','计划开票金额（元）','money'],['issued','实际开票日期','date',true],['actual','实际开票金额（元）','money',true],['received','到账日期','date',true],['reason','金额差异原因','text',true]],
  center:[['center','中心名称'],['target','目标入组人数','count',true],['screened','累计筛选人数','count',true],['enrolled','累计入组人数','count'],['as_of','统计日期','date']]
};
function Table({headers,rows}){
  return rows.length?<div className="table-scroll"><table><thead><tr>{headers.map(h=><th key={h}>{h}</th>)}</tr></thead><tbody>{rows.map(({id,cells})=><tr key={id}>{cells.map((cell,i)=><td key={i}>{cell}</td>)}</tr>)}</tbody></table></div>:<div className="quiet-empty"><span className="quiet-mark"><Icon name="fileText" size={20}/></span><p>暂无记录</p></div>;
}
export function LedgerPanel({project,api,initialTab,standalone=false,onSaved}){
  const {toast}=useUiFeedback();
  const [data,setData]=useState(null),[tab,setTab]=useState(initialTab||'finance'),[form,setForm]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const base='projects/'+project.id+'/';
  const panel=useRef(null),ready=!!data;
  useEffect(()=>{if(initialTab&&ready){setTab(initialTab);setForm(null);panel.current?.scrollIntoView({block:'nearest'});}},[initialTab,ready]);
  useEffect(()=>{let alive=true;api(base+'ledger').then(d=>{if(alive)setData(d);}).catch(e=>{if(alive)setError(e.message);});return()=>{alive=false;};},[api,base]);
  const writable=project.status!=='archived';
  function edit(type,row={}){
    const values={};for(const [key,,kind] of fields[type]){
      values[key]=row[key]==null?'':kind==='money'?(row[key]/100).toFixed(2):String(row[key]);
    }
    if(type==='invoice'&&!row.id)values.contract_id=data.contracts[0]?.id||'';
    if(type==='contract'&&!row.id&&!data.contracts.length)values.name='主合同';
    if(type==='center'&&!row.id)values.as_of=new Date().toLocaleDateString('sv-SE');
    setError('');setForm({type,id:row.id,values});
  }
  async function save(e){
    e.preventDefault();setBusy(true);setError('');
    try{await api(base+'save-'+form.type,{...form.values,id:form.id});setData(await api(base+'ledger'));setForm(null);await onSaved?.();toast('已保存台账记录');}
    catch(ex){setError(ex.message);}finally{setBusy(false);}
  }
  const button=(type,row)=>writable?<button className="text-link" onClick={()=>edit(type,row)}>编辑</button>:null;
  if(!data)return <section className="card wide"><p role="status">{error||'正在读取项目台账…'}</p></section>;
  const {summary:s,contracts,invoices,centers}=data;
  const emptyFinance=tab==='finance'&&!contracts.length;
  return <section className="card wide stack ledger-panel" ref={panel}><div className="section-head"><h2>{standalone?(tab==='finance'?'合同与开票':'入组进度'):'项目台账'}</h2>{!standalone&&<div className="switches" aria-label="台账视图">{[['finance','合同与开票'],['enrollment','入组进度']].map(([key,label])=><button key={key} className="button secondary" aria-pressed={tab===key} onClick={()=>{setTab(key);setForm(null);setError('');}}>{label}</button>)}</div>}</div>
    {!emptyFinance&&<div className="metrics">{(tab==='finance'?[['合同总额',money(s.amount)],['实际已开票',money(s.billed)],['剩余可开票',money(s.balance)],['已到账',money(s.received)]]:[['目标人数',missing(s.target)],['已筛选',missing(s.screened)],['已入组',missing(s.enrolled)],['入组完成率',s.percent===null?'—':s.percent+'%']]).map(([label,v])=><div key={label}><small>{label}</small><strong>{v}</strong></div>)}</div>}
    {form&&writable&&<form className="record-form" onSubmit={save}><h3>{form.id?'编辑':'新增'}{{contract:'合同',invoice:'开票记录',center:'中心累计数'}[form.type]}</h3><div className="form-grid">{fields[form.type].map(([key,label,type,optional])=>{
      const props={required:!optional,value:form.values[key],onChange:e=>setForm({...form,values:{...form.values,[key]:e.target.value}})};
      if(type==='date')return <DateField key={key} label={label} value={form.values[key]} required={!optional} max={['issued','received','as_of'].includes(key)?new Date().toLocaleDateString('sv-SE'):undefined} onChange={v=>setForm({...form,values:{...form.values,[key]:v}})}/>;
      return <label key={key}>{label}{type==='contract'?<select {...props}>{contracts.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select>:<input {...props} type={['money','count'].includes(type)?'number':'text'} min={['money','count'].includes(type)?0:undefined} step={type==='money'?'0.01':type==='count'?'1':undefined}/>}</label>;
    })}</div><div className="actions"><button className="button primary" disabled={busy}>保存记录</button><button type="button" className="button secondary" disabled={busy} onClick={()=>setForm(null)}>取消</button></div></form>}
    {error&&<div className="error" role="alert">{error}</div>}
    {emptyFinance?(!form&&<div className="ledger-empty"><div className="quiet-empty"><span className="quiet-mark"><Icon name="fileText" size={20}/></span><p>尚未登记合同</p></div>{writable&&<button className="button primary" onClick={()=>edit('contract')}>新增合同</button>}</div>):tab==='finance'?<><div className="section-head"><h3>合同</h3>{writable&&<button className="button secondary" onClick={()=>edit('contract')}>新增合同</button>}</div>
      <Table headers={['合同名称','合同期间','金额','操作']} rows={contracts.map(c=>({id:c.id,cells:[c.name,c.start+' 至 '+c.end,money(c.amount),button('contract',c)]}))}/>
      <div className="section-head"><h3>开票与到账</h3>{writable&&<button className="button secondary" disabled={!contracts.length} onClick={()=>edit('invoice')}>新增开票计划</button>}</div>
      <Table headers={['所属合同','计划开票','计划金额','实际开票','实际金额','到账日期','差异原因','操作']} rows={invoices.map(i=>({id:i.id,cells:[contracts.find(c=>c.id===i.contract_id)?.name,i.plan_date,money(i.planned),i.issued||'待开票',i.actual===null?'—':money(i.actual),i.received||'—',i.reason||'—',button('invoice',i)]}))}/></>:
      <><div className="section-head"><h3>各中心累计数</h3>{writable&&<button className="button secondary" onClick={()=>edit('center')}>登记中心</button>}</div>
      <Table headers={['中心','目标','筛选','入组','截至日期','操作']} rows={centers.map(c=>({id:c.id,cells:[c.center,missing(c.target),missing(c.screened),c.enrolled,c.as_of,button('center',c)]}))}/></>}
  </section>;
}
