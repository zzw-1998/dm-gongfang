import {randomUUID} from 'node:crypto';

export const milestones=['合同签订','项目启动','项目执行','项目结束'];
export function text(value,max,required=true){
  const v=typeof value==='string'?value.trim():'';
  if(v.length>max||(required&&!v))throw Error('请核对必填项和文字长度。');
  return v;
}
export function date(value,required=false){
  if(!value&&!required)return '';
  const v=text(value,10),d=new Date(v+'T00:00:00Z');
  if(!/^\d{4}-\d{2}-\d{2}$/.test(v)||!Number.isFinite(+d)||d.toISOString().slice(0,10)!==v)throw Error('日期无效。');
  return v;
}
function cents(value){
  const v=String(value??'').trim();
  if(!/^\d{1,11}(\.\d{1,2})?$/.test(v))throw Error('金额须为非负数，最多两位小数。');
  const [yuan,fen='']=v.split('.');
  return Number(yuan)*100+Number(fen.padEnd(2,'0'));
}
function count(value){
  if(value===''||value===null||value===undefined)return null;
  if(!/^\d{1,8}$/.test(String(value)))throw Error('人数须为非负整数。');
  return Number(value);
}
export const hasTable=(db,name)=>!!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);
export function prepareTasks(db){
  db.exec(`CREATE TABLE IF NOT EXISTS project_details(id TEXT PRIMARY KEY,notes TEXT NOT NULL,status TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS project_tasks(id TEXT PRIMARY KEY,project_id TEXT NOT NULL,title TEXT NOT NULL,done INTEGER NOT NULL DEFAULT 0);
    CREATE INDEX IF NOT EXISTS idx_project_tasks_project ON project_tasks(project_id);
    CREATE TABLE IF NOT EXISTS task_dates(task_id TEXT PRIMARY KEY,planned TEXT NOT NULL DEFAULT '',actual TEXT NOT NULL DEFAULT '')`);
}
export function seedTasks(db,id){
  for(const title of milestones){
    if(!db.prepare('SELECT 1 FROM project_tasks WHERE project_id=? AND title=?').get(id,title))
      db.prepare('INSERT INTO project_tasks(id,project_id,title) VALUES(?,?,?)').run(randomUUID(),id,title);
  }
}
export function identify(db,id,input){
  db.exec('CREATE TABLE IF NOT EXISTS project_identity(project_id TEXT PRIMARY KEY,code TEXT NOT NULL UNIQUE COLLATE NOCASE,short_name TEXT NOT NULL)');
  const code=text(input.code,64),short=text(input.short_name,100);
  if(db.prepare('SELECT 1 FROM project_identity WHERE code=? AND project_id<>?').get(code,id))throw Error('项目编号已被使用。');
  db.prepare('INSERT INTO project_identity VALUES(?,?,?) ON CONFLICT(project_id) DO UPDATE SET code=excluded.code,short_name=excluded.short_name').run(id,code,short);
}
function prepare(db){
  db.exec(`CREATE TABLE IF NOT EXISTS pm_contracts(id TEXT PRIMARY KEY,project_id TEXT NOT NULL,name TEXT NOT NULL,amount INTEGER NOT NULL,start TEXT NOT NULL,end TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS pm_invoices(id TEXT PRIMARY KEY,project_id TEXT NOT NULL,contract_id TEXT NOT NULL,planned INTEGER NOT NULL,plan_date TEXT NOT NULL,actual INTEGER,issued TEXT NOT NULL,received TEXT NOT NULL,reason TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS pm_enrollment(id TEXT PRIMARY KEY,project_id TEXT NOT NULL,center TEXT NOT NULL COLLATE NOCASE,target INTEGER,screened INTEGER,enrolled INTEGER NOT NULL,as_of TEXT NOT NULL,UNIQUE(project_id,center))`);
}
export function ledger(db,id){
  const rows=table=>hasTable(db,table)?db.prepare('SELECT * FROM '+table+' WHERE project_id=? ORDER BY rowid').all(id):[];
  const contracts=rows('pm_contracts'),invoices=rows('pm_invoices'),centers=rows('pm_enrollment');
  const sum=(list,key)=>list.reduce((n,row)=>n+(row[key]??0),0);
  const amount=sum(contracts,'amount'),billed=sum(invoices,'actual'),enrolled=sum(centers,'enrolled');
  const target=centers.length&&centers.every(c=>c.target!==null)?sum(centers,'target'):null;
  const screened=centers.length&&centers.every(c=>c.screened!==null)?sum(centers,'screened'):null;
  return {contracts,invoices,centers,summary:{amount,billed,balance:amount-billed,planned:sum(invoices,'planned'),
    received:sum(invoices.filter(i=>i.received),'actual'),enrolled:centers.length?enrolled:null,screened,target,
    percent:target>0?Math.round(enrolled*1000/target)/10:null}};
}
export function saveLedger(db,project,action,input){
  prepare(db);
  const tables={'save-contract':'pm_contracts','save-invoice':'pm_invoices','save-center':'pm_enrollment'};
  const table=tables[action];if(!table)throw Error('未知台账类型。');
  const id=input.id||randomUUID();
  if(input.id&&!db.prepare('SELECT 1 FROM '+table+' WHERE id=? AND project_id=?').get(id,project))throw Error('记录不属于当前项目。');
  if(action==='save-contract'){
    const name=text(input.name,100),amount=cents(input.amount),start=date(input.start,true),end=date(input.end,true);
    if(end<start)throw Error('合同结束日期不能早于开始日期。');
    const billed=db.prepare('SELECT COALESCE(SUM(actual),0) n FROM pm_invoices WHERE contract_id=?').get(id).n;
    if(amount<billed)throw Error('合同金额不能低于已开票金额。');
    db.prepare('INSERT OR REPLACE INTO pm_contracts VALUES(?,?,?,?,?,?)').run(id,project,name,amount,start,end);
  }else if(action==='save-invoice'){
    const contract=db.prepare('SELECT amount FROM pm_contracts WHERE id=? AND project_id=?').get(input.contract_id||'',project);
    if(!contract)throw Error('请选择本项目合同。');
    const planned=cents(input.planned),planDate=date(input.plan_date,true),issued=date(input.issued),received=date(input.received);
    const actual=issued?cents(input.actual):null,reason=text(input.reason,200,false);
    if(!issued&&input.actual!=null&&input.actual!=='')throw Error('填写实际金额时需同时登记实际开票日期。');
    const today=new Date().toLocaleDateString('sv-SE');
    if(issued>today||received>today||received&&(!issued||received<issued))throw Error('请核对实际开票及到账日期。');
    if(!planned||actual===0)throw Error('开票金额须大于零。');
    if(issued&&actual!==planned&&!reason)throw Error('计划与实际金额不一致，请说明差异。');
    const billed=db.prepare('SELECT COALESCE(SUM(actual),0) n FROM pm_invoices WHERE contract_id=? AND id<>?').get(input.contract_id,id).n;
    if(billed+(actual??0)>contract.amount)throw Error('累计实开金额超过该合同金额。');
    db.prepare('INSERT OR REPLACE INTO pm_invoices VALUES(?,?,?,?,?,?,?,?,?)').run(id,project,input.contract_id,planned,planDate,actual,issued,received,reason);
  }else{
    const center=text(input.center,100),target=count(input.target),screened=count(input.screened),enrolled=count(input.enrolled),asOf=date(input.as_of,true);
    if(enrolled===null||screened!==null&&enrolled>screened)throw Error('请核对累计入组及筛选人数。');
    if(asOf>new Date().toLocaleDateString('sv-SE'))throw Error('统计日期不能在未来。');
    if(db.prepare('SELECT 1 FROM pm_enrollment WHERE project_id=? AND center=? AND id<>?').get(project,center,id))throw Error('该中心已登记，请编辑原记录更新累计人数。');
    db.prepare('INSERT OR REPLACE INTO pm_enrollment VALUES(?,?,?,?,?,?,?)').run(id,project,center,target,screened,enrolled,asOf);
  }
}
