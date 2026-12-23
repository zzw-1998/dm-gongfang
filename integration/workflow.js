import {workflowPacks} from './workflow-presets.js';
import {randomUUID} from 'node:crypto';
import {date,hasTable,text} from './ledger.js';

const defaults = new Map([
  ['合同签订',['核对服务范围和交付物','确认合同和关键日期']],
  ['项目启动',['确定分工和项目计划','确认 CRF、数据管理计划和核查方案','完成建库测试与上线确认']],
  ['项目执行',['跟踪采集与入组','复核数据并跟进质疑','核对外部数据与阶段交付']],
  ['项目结束',['完成锁库前复核与锁库','交付并归档项目资料']]
]);
const key = value => value.normalize('NFKC').trim().toLowerCase();
function field(value,max,label,required=false){
  if(value==null)value='';
  if(typeof value!=='string'||value.length>max||value.includes('\0')||(required&&!value.trim()))throw Error('请核对'+label+'（最多 '+max+' 字）。');
  return value.trim();
}
function localMinute(){
  const d=new Date();
  return d.toLocaleDateString('sv-SE')+'T'+[d.getHours(),d.getMinutes()].map(n=>String(n).padStart(2,'0')).join(':');
}
function completion(value){
  if(!value)return '';
  const stamp=field(value,16,'实际完成时间').replace(' ','T');
  if(!/^\d{4}-\d{2}-\d{2}(T(?:[01]\d|2[0-3]):[0-5]\d)?$/.test(stamp))throw Error('实际完成时间格式应为 YYYY-MM-DD 或 YYYY-MM-DD HH:mm。');
  date(stamp.slice(0,10),true);
  if(stamp>localMinute())throw Error('实际完成时间不能在未来。');
  return stamp;
}
function prepare(db){
  db.exec(`CREATE TABLE IF NOT EXISTS workflow_steps(
    id TEXT PRIMARY KEY,node_id TEXT NOT NULL,title TEXT NOT NULL,title_key TEXT NOT NULL,
    planned TEXT NOT NULL,actual TEXT NOT NULL,note TEXT NOT NULL,UNIQUE(node_id,title_key));
    CREATE TABLE IF NOT EXISTS workflow_node_notes(node_id TEXT PRIMARY KEY,note TEXT NOT NULL)`);
  db.exec(`CREATE TABLE IF NOT EXISTS step_recurrence(step_id TEXT PRIMARY KEY,enabled INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS step_occurrences(step_id TEXT NOT NULL,round INTEGER NOT NULL,title TEXT NOT NULL,planned TEXT NOT NULL,actual TEXT NOT NULL,note TEXT NOT NULL,PRIMARY KEY(step_id,round));
    CREATE TABLE IF NOT EXISTS workflow_children(id TEXT PRIMARY KEY,step_id TEXT NOT NULL,title TEXT NOT NULL,title_key TEXT NOT NULL,planned TEXT NOT NULL,actual TEXT NOT NULL,note TEXT NOT NULL,UNIQUE(step_id,title_key));
    CREATE TABLE IF NOT EXISTS step_past_checks(step_id TEXT NOT NULL,round INTEGER NOT NULL,checks TEXT NOT NULL,PRIMARY KEY(step_id,round))`);
}
function add(db,node,row){
  const id=randomUUID();
  db.prepare('INSERT INTO workflow_steps VALUES(?,?,?,?,?,?,?)').run(id,node,row.title,key(row.title),row.planned,row.actual,row.note);
  if(row.repeatable)db.prepare('INSERT INTO step_recurrence VALUES(?,1)').run(id);
}
function repeatFlag(value){
  if(value===true||/^是\s*[-－—]\s*\S+/.test(String(value).trim())||['是','可重复','Y','YES','1','TRUE'].includes(String(value).trim().toUpperCase()))return true;
  if(value==null||value===false||['','否','不可重复','N','NO','0','FALSE'].includes(String(value).trim().toUpperCase()))return false;
  throw Error('可重复请填写“是”或“否”。');
}
function values(input){
  return {title:field(input.title,200,'步骤名称',true),planned:date(input.planned),actual:completion(input.actual),note:field(input.note,2000,'备注'),repeatable:repeatFlag(input.repeatable)};
}
export function readNodes(db,project){
  if(!hasTable(db,'project_tasks'))return [];
  const dated=hasTable(db,'task_dates');
  const nodes=db.prepare(`SELECT t.id,t.title,t.done,${dated?"coalesce(d.planned,'') planned,coalesce(d.actual,'') actual":"'' planned,'' actual"}
    FROM project_tasks t ${dated?'LEFT JOIN task_dates d ON d.task_id=t.id':''} WHERE t.project_id=? ORDER BY t.rowid`).all(project);
  const notes=hasTable(db,'workflow_node_notes')?db.prepare('SELECT n.* FROM workflow_node_notes n JOIN project_tasks t ON t.id=n.node_id WHERE t.project_id=?').all(project):[];
  const byId=new Map(nodes.map(node=>[node.id,Object.assign(node,{steps:[],note:''})]));
  for(const row of notes)byId.get(row.node_id).note=row.note;
  if(hasTable(db,'workflow_steps')){
    const rows=db.prepare('SELECT s.id,s.node_id,s.title,s.planned,s.actual,s.note FROM workflow_steps s JOIN project_tasks t ON t.id=s.node_id WHERE t.project_id=? ORDER BY s.rowid').all(project);
    const stepMap=new Map();
    for(const row of rows){row.repeatable=false;row.history=[];row.children=[];stepMap.set(row.id,row);byId.get(row.node_id).steps.push(row);}
    if(hasTable(db,'workflow_children')){
      for(const c of db.prepare('SELECT c.id,c.step_id,c.title,c.planned,c.actual,c.note FROM workflow_children c JOIN workflow_steps s ON s.id=c.step_id JOIN project_tasks t ON t.id=s.node_id WHERE t.project_id=? ORDER BY c.rowid').all(project))stepMap.get(c.step_id).children.push(c);
    }
    if(hasTable(db,'step_recurrence')){
      for(const r of db.prepare('SELECT r.step_id,r.enabled FROM step_recurrence r JOIN workflow_steps s ON s.id=r.step_id JOIN project_tasks t ON t.id=s.node_id WHERE t.project_id=?').all(project))stepMap.get(r.step_id).repeatable=!!r.enabled;
      const hasPast=hasTable(db,'step_past_checks');
      for(const r of db.prepare(`SELECT h.*,${hasPast?'p.checks':'NULL'} AS checks FROM step_occurrences h ${hasPast?'LEFT JOIN step_past_checks p ON p.step_id=h.step_id AND p.round=h.round':''} JOIN workflow_steps s ON s.id=h.step_id JOIN project_tasks t ON t.id=s.node_id WHERE t.project_id=? ORDER BY h.round`).all(project)){
        r.children=JSON.parse(r.checks||'[]');delete r.checks;stepMap.get(r.step_id).history.push(r);
      }
    }
  }
  for(const n of nodes){
    const names=new Set(n.steps.map(s=>key(s.title)));
    n.missing_defaults=!n.done&&(defaults.get(n.title)||[]).some(v=>!names.has(key(v)));
  }
  if(hasTable(db,'workflow_order')){
    const order=new Map(db.prepare('SELECT o.id,o.position FROM workflow_order o JOIN project_tasks t ON t.id=o.id WHERE t.project_id=? UNION ALL SELECT o.id,o.position FROM workflow_order o JOIN workflow_steps s ON s.id=o.id JOIN project_tasks t ON t.id=s.node_id WHERE t.project_id=?').all(project,project).map(r=>[r.id,r.position]));
    const rank=(a,b)=>(order.get(a.id)??Number.MAX_SAFE_INTEGER)-(order.get(b.id)??Number.MAX_SAFE_INTEGER);
    nodes.sort(rank);for(const n of nodes)n.steps.sort(rank);
  }
  return nodes;
}
function unusedStep(s){return !s.planned&&!s.actual&&!s.note&&!s.children.length&&!s.history.length;}
const basicRows=[...defaults].flatMap(([node,titles])=>titles.map(title=>({node,title,repeatable:false})));
function unchangedWorkflow(nodes,rows){
  if(!Array.isArray(rows))return false;
  const phases=[...new Set(rows.map(r=>r.node))];
  return nodes.length===phases.length&&nodes.every((n,i)=>{
    const steps=rows.filter(r=>r.node===n.title);
    return n.title===phases[i]&&!n.done&&!n.actual&&!n.note&&!n.planned&&n.steps.length===steps.length&&n.steps.every((s,j)=>{
      const r=steps[j],checks=r.checks||[];
      return !s.actual&&!s.planned&&!s.note&&!s.history.length&&s.title===r.title&&s.repeatable===!!r.repeatable&&
        s.children.length===checks.length&&s.children.every((c,k)=>!c.planned&&!c.actual&&!c.note&&c.title===checks[k]);
    });
  });
}
function removeWorkflowItem(db,table,id){
  if(table==='step'){
    db.prepare('DELETE FROM workflow_children WHERE step_id=?').run(id);
    db.prepare('DELETE FROM step_recurrence WHERE step_id=?').run(id);
    db.prepare('DELETE FROM workflow_steps WHERE id=?').run(id);
  }else{
    db.prepare('DELETE FROM task_dates WHERE task_id=?').run(id);
    db.prepare('DELETE FROM workflow_node_notes WHERE node_id=?').run(id);
    db.prepare('DELETE FROM project_tasks WHERE id=?').run(id);
  }
  if(hasTable(db,'workflow_order'))db.prepare('DELETE FROM workflow_order WHERE id=?').run(id);
}
function saveOrder(db,ids){
  db.exec('CREATE TABLE IF NOT EXISTS workflow_order(id TEXT PRIMARY KEY,position INTEGER NOT NULL)');
  const write=db.prepare('INSERT OR REPLACE INTO workflow_order VALUES(?,?)');
  ids.forEach((id,i)=>write.run(id,i));
}
export function applyWorkflow(db,project,input,componentsDir=''){
  const p=input.preset==='basic'?{id:'basic',name:'通用四节点',version:'1',rows:basicRows}:workflowPacks(db,componentsDir).find(p=>p.id===input.preset&&p.enabled);
  if(!p||input.presetVersion!==p.version)throw Error('流程包已停用或更新，请重新选择。');
  const indexes=input.selected??p.rows.map((_,i)=>i);
  if(!Array.isArray(indexes)||!indexes.length||indexes.some(i=>!Number.isInteger(i)||!p.rows[i])||new Set(indexes).size!==indexes.length)throw Error('请选择有效的流程步骤。');
  const nodes=readNodes(db,project),selection='workflow.selection.'+project;
  const saved=db.prepare('SELECT value FROM integrated_meta WHERE key=?').get(selection);
  const previous=saved?JSON.parse(saved.value).rows:basicRows;
  const chosen=new Set(indexes),rows=p.rows.filter((_,i)=>chosen.has(i));
  const pristine=unchangedWorkflow(nodes,previous);
  if(pristine){
    for(const n of nodes){
      const next=rows.filter(r=>r.node===n.title);
      for(const s of n.steps.filter(s=>!next.some(r=>r.title===s.title))){
        removeWorkflowItem(db,'step',s.id);
      }
      if(!next.length)removeWorkflowItem(db,'node',n.id);
    }
  }
  const result=importSteps(db,project,{rows},true);
  const targets=readNodes(db,project);
  if(pristine){
    const phases=[...new Set(rows.map(r=>r.node))];
    saveOrder(db,phases.map(phase=>targets.find(n=>n.title===phase).id));
    for(const n of targets){
      const phase=rows.filter(r=>r.node===n.title);
      saveOrder(db,phase.map(r=>n.steps.find(s=>s.title===r.title).id));
      for(const r of phase){
        const s=n.steps.find(s=>s.title===r.title),checks=r.checks||[];
        if(s.repeatable!==!!r.repeatable)db.prepare('INSERT OR REPLACE INTO step_recurrence VALUES(?,?)').run(s.id,Number(!!r.repeatable));
        if(JSON.stringify(checks)!==JSON.stringify(s.children.map(c=>c.title))){
          db.prepare('DELETE FROM workflow_children WHERE step_id=?').run(s.id);s.children=[];
        }
      }
    }
  }
  for(const r of rows.filter(r=>r.checks?.length)){
    const node=targets.find(n=>key(n.title)===key(r.node)),step=node.steps.find(s=>key(s.title)===key(r.title));
    for(const title of r.checks)if(!step.children.some(c=>key(c.title)===key(title)))saveStep(db,project,{nodeId:node.id,id:step.id,title},'save-child');
  }
  db.prepare('INSERT OR REPLACE INTO integrated_meta VALUES(?,?)').run(selection,JSON.stringify({id:p.id,name:p.name,version:p.version,rows}));
  return result;
}
export function arrangeWorkflow(db,project,input){
  prepare(db);
  const nodes=readNodes(db,project),node=nodes.find(n=>n.id===input.nodeId);
  if(!node)throw Error('请选择当前项目的节点。');
  const siblings=input.stepId?node.steps:nodes,id=input.stepId||node.id,index=siblings.findIndex(s=>s.id===id);
  if(index<0)throw Error('任务不属于此节点。');
  if(input.action==='remove'){
    if(input.stepId){
      if(!unusedStep(siblings[index]))throw Error('已有日期、备注、小步骤或执行记录，请保留此任务。');
      removeWorkflowItem(db,'step',id);
    }else{
      if(node.steps.length||node.planned||node.actual||node.done||node.note)throw Error('仅可移除未记录进度的空节点。');
      removeWorkflowItem(db,'node',id);
    }
  }else if(input.action==='rename'&&!input.stepId){
    const title=field(input.title,200,'节点名称',true);
    if(nodes.some(n=>n.id!==id&&key(n.title)===key(title)))throw Error('已有同名节点。');
    db.prepare('UPDATE project_tasks SET title=? WHERE id=?').run(title,id);
  }else{
    if(!['up','down'].includes(input.action))throw Error('未知的排序操作。');
    const to=index+(input.action==='up'?-1:1);
    if(to<0||to>=siblings.length)return;
    [siblings[index],siblings[to]]=[siblings[to],siblings[index]];
    saveOrder(db,siblings.map(s=>s.id));
  }
}
export function seedSteps(db,project){
  prepare(db);
  for(const n of readNodes(db,project)){
    if(!n.missing_defaults)continue;
    const existing=new Set(n.steps.map(s=>key(s.title)));
    for(const title of defaults.get(n.title))if(!existing.has(key(title)))add(db,n.id,{title,planned:'',actual:'',note:''});
  }
}
export function nodeNote(db,id,note){
  prepare(db);
  db.prepare('INSERT OR REPLACE INTO workflow_node_notes VALUES(?,?)').run(id,field(note,2000,'节点备注'));
}
export function saveStep(db,project,input,action){
  prepare(db);
  const node=db.prepare('SELECT id FROM project_tasks WHERE project_id=? AND id=?').get(project,text(input.nodeId,64,true));
  if(!node)throw Error('未找到本项目节点。');
  const old=input.id&&db.prepare('SELECT * FROM workflow_steps WHERE node_id=? AND id=?').get(node.id,input.id);
  if(input.id&&!old)throw Error('未找到该节点的步骤。');
  if(old&&input.round!=null){
    const round=db.prepare('SELECT COUNT(*)+1 AS n FROM step_occurrences WHERE step_id=?').get(old.id).n;
    if(input.round!==round)throw Error('任务已进入下一轮，请刷新后再操作。');
  }
  if(action==='next-step-round'){
    if(!old?.actual||!db.prepare('SELECT enabled FROM step_recurrence WHERE step_id=?').get(old.id)?.enabled)throw Error('请先完成本次可重复任务。');
    db.prepare('INSERT INTO step_occurrences SELECT ?,COALESCE(MAX(round),0)+1,?,?,?,? FROM step_occurrences WHERE step_id=?').run(old.id,old.title,old.planned,old.actual,old.note,old.id);
    const checks=db.prepare('SELECT title,planned,actual,note FROM workflow_children WHERE step_id=? ORDER BY rowid').all(old.id);
    if(checks.length){
      db.prepare('INSERT INTO step_past_checks SELECT ?,MAX(round),? FROM step_occurrences WHERE step_id=?').run(old.id,JSON.stringify(checks),old.id);
      db.prepare("UPDATE workflow_children SET planned='',actual='',note='' WHERE step_id=?").run(old.id);
    }
    db.prepare("UPDATE workflow_steps SET actual='',planned='',note='' WHERE id=?").run(old.id);
    return;
  }
  if(action==='save-child'||action==='toggle-child'){
    if(!old)throw Error('请先选择二级任务。');
    const child=input.childId&&db.prepare('SELECT * FROM workflow_children WHERE step_id=? AND id=?').get(old.id,input.childId);
    if(input.childId&&!child)throw Error('该小步骤不属于当前任务。');
    if(action==='toggle-child'){
      if(!child||typeof input.done!=='boolean')throw Error('小步骤状态无效。');
      db.prepare('UPDATE workflow_children SET actual=? WHERE id=?').run(input.done?(child.actual||localMinute()):'',child.id);return;
    }
    const row=values(input),duplicate=db.prepare('SELECT id FROM workflow_children WHERE step_id=? AND title_key=?').get(old.id,key(row.title));
    if(duplicate&&duplicate.id!==child?.id)throw Error('该任务已有同名小步骤。');
    if(child)db.prepare('UPDATE workflow_children SET title=?,title_key=?,planned=?,actual=?,note=? WHERE id=?').run(row.title,key(row.title),row.planned,row.actual,row.note,child.id);
    else db.prepare('INSERT INTO workflow_children VALUES(?,?,?,?,?,?,?)').run(randomUUID(),old.id,row.title,key(row.title),row.planned,row.actual,row.note);
    return;
  }
  if(action==='toggle-step'){
    if(!old||typeof input.done!=='boolean')throw Error('步骤状态无效。');
    db.prepare('UPDATE workflow_steps SET actual=? WHERE id=?').run(input.done?(old.actual||localMinute()):'',old.id);
    return;
  }
  const row=values(input),duplicate=db.prepare('SELECT id FROM workflow_steps WHERE node_id=? AND title_key=?').get(node.id,key(row.title));
  if(duplicate&&duplicate.id!==old?.id)throw Error('此节点已有同名步骤。');
  if(!old)add(db,node.id,row);
  else {
    db.prepare('UPDATE workflow_steps SET title=?,title_key=?,planned=?,actual=?,note=? WHERE id=?').run(row.title,key(row.title),row.planned,row.actual,row.note,old.id);
    if(Object.hasOwn(input,'repeatable'))db.prepare('INSERT OR REPLACE INTO step_recurrence VALUES(?,?)').run(old.id,Number(row.repeatable));
  }
}
export function importSteps(db,project,input,write=false){
  if(!Array.isArray(input.rows)||!input.rows.length||input.rows.length>1000)throw Error('每次请选择 1 至 1000 行。');
  const nodes=readNodes(db,project),target=input.nodeId?nodes.find(n=>n.id===input.nodeId):null;
  if(input.nodeId&&!target)throw Error('所选节点不属于本项目。');
  const groups=new Map(),seen=new Map();
  for(const n of nodes){
    const k=key(n.title);
    groups.set(k,groups.has(k)?null:n);
    seen.set(n.id,new Set(n.steps.map(s=>key(s.title))));
  }
  const rows=input.rows.map((source,i)=>{
    const number=Number.isSafeInteger(source?.row)&&source.row>0?source.row:i+1;
    try{
      if(!source||typeof source!=='object')throw Error('步骤行无效。');
      if(source.problem)throw Error(field(source.problem,200,'单元格提示'));
      const row=values(source),label=target?.title||field(source.node,200,'项目节点',true),k=key(label);
      if(!target&&groups.get(k)===null)throw Error('存在同名项目节点，请手动指定目标节点。');
      const node=target||groups.get(k),groupKey=node?.id||'new:'+k;
      if(!seen.has(groupKey))seen.set(groupKey,new Set());
      const names=seen.get(groupKey),status=names.has(key(row.title))?'skip':'add';
      names.add(key(row.title));
      return {...row,row:number,node:node?.title||label,nodeId:node?.id||'',newNode:!node,status};
    }catch(error){return {row:number,node:target?.title||source?.node||'',title:source?.title||'',status:'error',reason:error.message};}
  });
  if(!write)return {rows};
  const invalid=rows.find(r=>r.status==='error');
  if(invalid)throw Error('第 '+invalid.row+' 行：'+invalid.reason);
  prepare(db);
  let added=0,createdNodes=0;
  for(const r of rows.filter(r=>r.status==='add')){
    let id=r.nodeId||groups.get(key(r.node))?.id;
    if(!id){
      id=randomUUID();groups.set(key(r.node),{id});createdNodes++;
      db.prepare('INSERT INTO project_tasks(id,project_id,title) VALUES(?,?,?)').run(id,project,r.node);
    }
    add(db,id,r);added++;
  }
  return {added,skipped:rows.length-added,createdNodes};
}
