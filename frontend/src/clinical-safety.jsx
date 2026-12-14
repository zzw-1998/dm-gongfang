import React from 'react';
export function SafetyFields({value,onChange,checks={},fixedKind=false}){
  const change=(k,v)=>onChange({...value,[k]:v});
  return <fieldset className="stack review-fields"><legend>本次发送范围</legend>
    {!fixedKind&&<label>材料类别<select value={value.kind||''} onChange={e=>onChange({kind:e.target.value})}><option value="">请选择</option><option value="public">已公开资料</option><option value="synthetic">完全合成的演练资料</option><option value="yellow">已去标识的黄区资料</option><option value="unknown">红区或尚未确定</option></select></label>}
    {value.kind==='yellow'&&<><div className="form-grid">{[['permit','书面许可编号'],['preparer','脱敏人代号'],['reviewer','第二复核人代号'],['proof','线下复核凭证编号']].map(([k,label])=><label key={k}>{label}<input maxLength={120} value={value[k]||''} onChange={e=>change(k,e.target.value)}/></label>)}</div>
    {Object.entries(checks).map(([k,label])=><label key={k} className="approval-check"><input type="checkbox" checked={!!value[k]} onChange={e=>change(k,e.target.checked)}/>{label}</label>)}</>}
    {value.kind==='unknown'&&<small>此类材料仅供本地处理。</small>}
  </fieldset>;
}
export function useSafety(api){
  const [safety,setSafety]=React.useState({}),[checks,setChecks]=React.useState({});
  React.useEffect(()=>{let live=true;api('clinical/policy').then(r=>{if(live)setChecks(r.checks);}).catch(()=>{});return()=>{live=false;};},[api]);
  return {safety,setSafety,checks};
}
