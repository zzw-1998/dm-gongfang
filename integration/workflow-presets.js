import {readWorkflowFiles,removeWorkflowFile,writeWorkflowFile} from './components.js';

const setupDM=['确认数据管理范围与交付计划','审阅方案并定稿 CRF','制定 DMP 和数据核查计划','编制 DS、ECS 与访视配置','完成数据库 UAT 与上线审批'];
const runDM=['复核采集数据与质疑','核对外部数据及安全性数据','复核医学编码和方案偏离','评估数据库变更并复测'];
const closeDM=['清理未结质疑并进行盲态数据审核','完成冻结、锁库与数据交付','归档数据管理文件'];
const setupRandom=['确认随机化范围、分层与盲态职责','核对分配规格与配额设置','完成随机化模块测试与上线确认'];
const runRandom=['复核入组、配额与随机化运行记录','登记随机化变更并复核权限'];
const closeRandom=['核对随机化关闭条件与交付清单','归档随机化配置及运行记录'];
const rows=(node,items,repeatable=false)=>items.map(title=>({node,title,repeatable}));
function pack(id,name,dm,random){
  return {format:'dm-workflow-pack-v1',id,name,version:'1.0',rows:[
    ...rows('前期',[...(dm?setupDM:[]),...(random?setupRandom:[])]),
    ...rows('中期',[...(dm?runDM:[]),...(random?runRandom:[])],true),
    ...rows('后期',[...(dm?closeDM:[]),...(random?closeRandom:[])]),
    ...rows('全程',['复核阶段交付、风险与变更记录'],true)
  ]};
}
const builtins=[pack('randomization','单纯随机化',false,true),pack('data-management','完整数据管理',true,false),pack('combined','随机化 + 数据管理',true,true)];
const builtinIds=new Set(builtins.map(item=>item.id));
const packKey='workflow.pack.',toggleKey='workflow.disabled.';
export function builtinWorkflowPacks(){return JSON.parse(JSON.stringify(builtins));}
function packBody(p){return {format:p.format,id:p.id,name:p.name,version:p.version,rows:p.rows};}
export function workflowPacks(db,componentsDir=''){
  const records=prefix=>db.prepare('SELECT value FROM integrated_meta WHERE key GLOB ? ORDER BY key').all(prefix+'*').map(r=>JSON.parse(r.value));
  const disabled=new Set(records(toggleKey));
  const files=componentsDir?readWorkflowFiles(componentsDir,validatePack).items:[];
  const fileBuiltin=new Map(),custom=[];
  for(const item of files){if(builtinIds.has(item.id)){if(!fileBuiltin.has(item.id))fileBuiltin.set(item.id,item);}else custom.push(item);}
  const seen=new Set(),packs=[];
  for(const item of builtinWorkflowPacks()){
    const file=fileBuiltin.get(item.id);
    const next=file?{...file,builtin:true,source:'file',file:file.file}:{...item,builtin:true,source:'builtin'};
    packs.push(next);seen.add(next.id);
  }
  for(const item of custom){if(seen.has(item.id))continue;packs.push({...item,builtin:false,source:'file',file:item.file});seen.add(item.id);}
  for(const item of records(packKey)){if(!item||typeof item.id!=='string'||seen.has(item.id))continue;packs.push({...item,builtin:false,source:'db'});seen.add(item.id);}
  return packs.map(p=>({...p,enabled:!disabled.has(p.id)}));
}
function validText(s,max){return typeof s==='string'&&s.trim()&&s.length<=max&&!/[\u0000-\u001f]/.test(s);}
export function validatePack(p){
  if(!p||p.format!=='dm-workflow-pack-v1'||typeof p.id!=='string'||!/^[a-z0-9][a-z0-9-]{0,63}$/.test(p.id)||!validText(p.name,80)||!validText(p.version,30)||!Array.isArray(p.rows)||!p.rows.length||p.rows.length>500)throw Error('流程包需要有效的标识、名称、版本及 1 至 500 条步骤。');
  const seen=new Set(),phases=new Map();
  const clean=p.rows.map(r=>{
    if(!r||!validText(r.node,120)||!validText(r.title,200)||r.repeatable!=null&&typeof r.repeatable!=='boolean')throw Error('请核对节点、任务名称和可重复标记。');
    const phase=r.node.trim(),phaseKey=phase.normalize('NFKC').toLowerCase();
    if(phases.has(phaseKey)&&phases.get(phaseKey)!==phase)throw Error('同一节点使用了不同的拼写。');phases.set(phaseKey,phase);
    const key=JSON.stringify([r.node.trim(),r.title.trim()]).normalize('NFKC').toLowerCase();
    if(seen.has(key))throw Error('同一节点中存在重复步骤。');seen.add(key);
    const checks=r.checks??[];
    if(!Array.isArray(checks)||checks.length>50||checks.some(s=>!validText(s,200))||new Set(checks.map(s=>s.trim().normalize('NFKC').toLowerCase())).size!==checks.length)throw Error('请核对小步骤名称及重复项。');
    return {node:r.node.trim(),title:r.title.trim(),repeatable:r.repeatable===true,checks:checks.map(s=>s.trim())};
  });
  return {format:p.format,id:p.id,name:p.name.trim(),version:p.version.trim(),rows:clean};
}
export function manageWorkflowPack(store,action,input,componentsDir=''){
  if(action==='import'){
    const p=validatePack(input.pack);
    if(p.id==='basic'||builtinIds.has(p.id))throw Error('自定义流程包请使用独立标识。');
    if(componentsDir){
      const old=store.withDb(db=>workflowPacks(db,componentsDir).find(item=>item.id===p.id));
      if(old&&old.version===p.version&&JSON.stringify(packBody(old))!==JSON.stringify(p))throw Error('此版本内容已改变，请使用新版本号。');
      writeWorkflowFile(componentsDir,p);
      store.updateRecord(packKey+p.id,()=>null);
    }else store.updateRecord(packKey+p.id,old=>{if(old&&old.version===p.version&&JSON.stringify(old)!==JSON.stringify(p))throw Error('此版本内容已改变，请使用新版本号。');return p;});
  }else if(action==='remove'){
    if(typeof input?.id!=='string'||!input.id.trim())throw Error('请选择已登记的流程包。');
    if(builtinIds.has(input.id))throw Error('内置流程包只能停用，不能移除。');
    if(componentsDir)removeWorkflowFile(componentsDir,input.id);
    store.updateRecord(packKey+input.id,()=>null);
    store.updateRecord(toggleKey+input.id,()=>null);
  }else{
    if(typeof input.enabled!=='boolean'||!store.withDb(db=>workflowPacks(db,componentsDir).some(p=>p.id===input.id)))throw Error('请选择已登记的流程包。');
    store.updateRecord(toggleKey+input.id,()=>input.enabled?null:input.id);
  }
  return store.withDb(db=>workflowPacks(db,componentsDir));
}
