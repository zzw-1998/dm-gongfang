import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {hasTable,identify,prepareTasks,seedTasks,ledger,saveLedger,date} from './ledger.js';
import {readNodes,seedSteps,applyWorkflow,arrangeWorkflow,saveStep,nodeNote,importSteps} from './workflow.js';

export const schemaVersion = 1;
const directories = ['db', 'projects', 'library/templates', 'secrets/ai-keys', 'backups', 'migration'];
const markerName = 'workbench.json';
const dbFile = root => path.join(root, 'db', 'integrated.sqlite');

function physicalPath(input) {
  if (fs.existsSync(input)) return fs.realpathSync.native(input);
  const parent = path.dirname(input);
  if (parent === input) throw Error('找不到这个磁盘或共享目录。');
  return path.join(physicalPath(parent), path.basename(input));
}

function inside(child, parent) {
  const relative = path.relative(parent, child);
  return relative === '' || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep));
}

export function createStore({software, settingsFile, defaultRoot, override, componentsDir=''}) {
  const softwarePath = physicalPath(software);
  function checked(input) {
    if (typeof input !== 'string' || !path.isAbsolute(input.trim())) throw Error('请输入完整的文件夹路径。');
    const root = physicalPath(path.resolve(input.trim()));
    if (inside(root, softwarePath) || inside(softwarePath, root)) throw Error('数据目录需与软件目录分开放置，不能互相包含。');
    if (override && physicalPath(path.resolve(override)) !== root) throw Error('当前使用环境变量指定的数据目录。');
    return root;
  }
  function selected() {
    if (override) return override;
    if (!fs.existsSync(settingsFile)) return '';
    const settings = JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
    if (typeof settings.dataRoot !== 'string' || !settings.dataRoot) throw Error('设置文件缺少数据目录，请重新选择。');
    return settings.dataRoot;
  }
  function remember(root) {
    if (override) return;
    fs.mkdirSync(path.dirname(settingsFile), {recursive:true});
    const temp = settingsFile + '.' + randomUUID() + '.tmp';
    try {
      fs.writeFileSync(temp, JSON.stringify({dataRoot:root}, null, 2), {flag:'wx'});
      fs.renameSync(temp, settingsFile);
    } finally { fs.rmSync(temp, {force:true}); }
  }
  function activeRoot(stored = selected()) {
    if (stored) return checked(stored);
    const root = checked(defaultRoot);
    if (!fs.existsSync(path.join(root, markerName))) initialize(root);
    connect(root, () => {});
    remember(root);
    return root;
  }
  function connect(root, operation, readOnly = true) {
    const marker = path.join(root, markerName);
    if (!fs.existsSync(marker)) throw Error('未找到个人版数据目录标识。请确认位置或重新连接磁盘。');
    const meta = JSON.parse(fs.readFileSync(marker, 'utf8'));
    // personal-dm is the on-disk workspace marker, not the public app id. Renaming it would hide existing DMWorkbench directories.
    if (meta.format !== 'personal-dm' || !meta.id) throw Error('这个目录不是个人版工作区。');
    if (meta.schema_version !== schemaVersion) throw Error('数据格式版本不兼容，请使用与数据匹配的软件版本。');
    if (!fs.existsSync(dbFile(root))) throw Error('数据目录中的数据库缺失，请重新定位或恢复备份。');
    const db = new DatabaseSync(dbFile(root), {readOnly});
    try {
      const values = Object.fromEntries(db.prepare("SELECT key, value FROM integrated_meta WHERE key IN ('root_id','schema_version')").all().map(r => [r.key,r.value]));
      if (values.root_id !== meta.id || values.schema_version !== String(schemaVersion)) throw Error('数据标识或数据库版本不匹配。');
      return operation(db);
    } finally { db.close(); }
  }
  function initialize(root) {
    if (fs.existsSync(root) && (!fs.statSync(root).isDirectory() || fs.readdirSync(root).length)) {
      throw Error('新建时请选择空文件夹。已有个人版目录请使用“打开已有目录”。');
    }
    fs.mkdirSync(root, {recursive:true});
    const lock = path.join(root, '.initializing');
    fs.writeFileSync(lock, '', {flag:'wx'});
    const created = [];
    try {
      if (fs.readdirSync(root).length !== 1) throw Error('文件夹内容发生变化，请重新选择空目录。');
      for (const relative of directories) {
        let dir = root;
        for (const component of relative.split('/')) {
          dir = path.join(dir, component);
          if (!created.includes(dir)) { fs.mkdirSync(dir); created.push(dir); }
        }
      }
      const id = randomUUID(), db = new DatabaseSync(dbFile(root));
      created.push(dbFile(root));
      try {
        db.exec('CREATE TABLE integrated_meta(key TEXT PRIMARY KEY,value TEXT NOT NULL); CREATE TABLE projects(id TEXT PRIMARY KEY,name TEXT NOT NULL,created_at TEXT NOT NULL)');
        const insert = db.prepare('INSERT INTO integrated_meta VALUES(?,?)');
        insert.run('root_id', id);
        insert.run('schema_version', String(schemaVersion));
      } finally { db.close(); }
      fs.writeFileSync(path.join(root, markerName), JSON.stringify({format:'personal-dm',id,schema_version:schemaVersion,created_at:new Date().toISOString()},null,2), {flag:'wx'});
    } catch (error) {
      for (const file of created.reverse()) {
        if (fs.statSync(file).isDirectory()) fs.rmdirSync(file);
        else fs.unlinkSync(file);
      }
      throw error;
    } finally { fs.unlinkSync(lock); }
  }
  function state() {
    let root='';
    try {
      root = selected();
      root = activeRoot(root);
      const projects = connect(root, db => {
        const extended = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='project_details'").get();
        if (!extended) return db.prepare("SELECT *, '' AS notes, 'active' AS status, 0 AS total, 0 AS completed FROM projects ORDER BY created_at DESC,rowid DESC").all();
        return db.prepare(`SELECT p.*,coalesce(d.notes,'') notes,coalesce(d.status,'active') status,
          count(t.id) total,coalesce(sum(t.done),0) completed FROM projects p
          LEFT JOIN project_details d ON d.id=p.id LEFT JOIN project_tasks t ON t.project_id=p.id
          GROUP BY p.id ORDER BY p.created_at DESC,p.rowid DESC`).all();
      });
      const [identities,centers]=connect(root,db=>[
        hasTable(db,'project_identity')?db.prepare('SELECT * FROM project_identity').all():[],
        hasTable(db,'pm_enrollment')?db.prepare('SELECT project_id,SUM(enrolled) enrolled,COUNT(*) centers FROM pm_enrollment GROUP BY project_id').all():[]
      ]);
      const workflows=new Map(connect(root,db=>db.prepare("SELECT key,value FROM integrated_meta WHERE key GLOB 'workflow.selection.*'").all()).map(r=>[r.key.slice('workflow.selection.'.length),JSON.parse(r.value)]));
      const byId=new Map(identities.map(p=>[p.project_id,p])),enrollment=new Map(centers.map(e=>[e.project_id,e]));
      for(const p of projects){
        const selectedWorkflow=workflows.get(p.id);p.workflow=selectedWorkflow?{id:selectedWorkflow.id,name:selectedWorkflow.name,version:selectedWorkflow.version}:null;
        p.code=byId.get(p.id)?.code||'';p.short_name=byId.get(p.id)?.short_name||'';
        p.enrolled=enrollment.get(p.id)?.enrolled??null;p.centers=enrollment.get(p.id)?.centers||0;
      }
      return {status:'ready',root,projects};
    } catch (error) { return {status:'unavailable',root,projects:[],message:error.message}; }
  }
  function select(input, mode) {
    const root = checked(input);
    if (mode === 'create') initialize(root);
    else if (mode !== 'open') throw Error('未知的目录操作。');
    connect(root, () => {});
    remember(root);
    return state();
  }
  function addProject(input) {
    const rawName=typeof input==='string'?input:input?.name;
    const name=typeof rawName==='string'?rawName.trim():'';
    if (!name || name.length > 100) throw Error('项目名称需为 1 到 100 个字符。');
    const root = activeRoot();
    const id = randomUUID();
    connect(root, db => {
      const directory = path.join(root, 'projects', id);
      fs.mkdirSync(directory);
      try {
        db.exec('BEGIN IMMEDIATE');
        db.prepare('INSERT INTO projects VALUES(?,?,?)').run(id,name,new Date().toISOString());
        if(typeof input!=='string')identify(db,id,input);
        prepareTasks(db);
        if(input?.preset)applyWorkflow(db,id,input,componentsDir);else{seedTasks(db,id);seedSteps(db,id);}
        db.exec('COMMIT');
      } catch (error) { if(db.isTransaction)db.exec('ROLLBACK');fs.rmdirSync(directory);throw error; }
    }, false);
    return {...state(),createdProjectId:id};
  }
  function projectAction(id, action, input = {}) {
    return connect(activeRoot(), db => {
      if (!db.prepare('SELECT 1 FROM projects WHERE id=?').get(id)) throw Error('项目不存在。');
      if(action==='ledger')return ledger(db,id);
      if(action==='tasks')return readNodes(db,id);
      if(action==='preview-steps')return importSteps(db,id,input);
      db.exec('BEGIN IMMEDIATE');
      let result={ok:true};
      try {
        prepareTasks(db);
        const detail=db.prepare('SELECT notes,status FROM project_details WHERE id=?').get(id)||{notes:'',status:'active'};
        if (action==='archive' || action==='restore') {
          db.prepare('INSERT OR REPLACE INTO project_details VALUES(?,?,?)').run(id,detail.notes,action==='archive'?'archived':'active');
        } else {
          if (detail.status==='archived') throw Error('请先恢复已归档的项目。');
          if (action==='edit') {
            const name=typeof input.name==='string'?input.name.trim():'';
            if (!name || name.length>100 || typeof input.notes!=='string' || input.notes.length>4000) throw Error('请核对项目名称和备注长度。');
            db.prepare('UPDATE projects SET name=? WHERE id=?').run(name,id);
            if(Object.hasOwn(input,'code')||Object.hasOwn(input,'short_name'))identify(db,id,input);
            db.prepare('INSERT OR REPLACE INTO project_details VALUES(?,?,?)').run(id,input.notes,detail.status);
          } else if(action==='seed-tasks') {seedTasks(db,id);seedSteps(db,id);}
          else if(['save-step','toggle-step','next-step-round','save-child','toggle-child'].includes(action))saveStep(db,id,input,action);
          else if(action==='apply-workflow')result=applyWorkflow(db,id,input,componentsDir);
          else if(action==='arrange-workflow')arrangeWorkflow(db,id,input);
          else if(action==='import-steps')result=importSteps(db,id,input,true);
          else if(['save-contract','save-invoice','save-center'].includes(action)) {saveLedger(db,id,action,input);}
          else if (action==='add-task') {
            const title=typeof input.title==='string'?input.title.trim():'';
            if (!title || title.length>200) throw Error('任务名称需为 1 到 200 个字符。');
            db.prepare('INSERT INTO project_tasks(id,project_id,title) VALUES(?,?,?)').run(randomUUID(),id,title);
          } else if (action==='set-task') {
            if (typeof input.done!=='boolean' || !db.prepare('UPDATE project_tasks SET done=? WHERE id=? AND project_id=?').run(Number(input.done),input.taskId,id).changes) throw Error('未找到本项目任务。');
            db.prepare("INSERT INTO task_dates(task_id,actual) VALUES(?,?) ON CONFLICT(task_id) DO UPDATE SET actual=CASE WHEN excluded.actual='' OR actual='' THEN excluded.actual ELSE actual END").run(input.taskId,input.done?new Date().toLocaleDateString('sv-SE'):'');
          } else if(action==='task-dates'){
            const t=db.prepare('SELECT done FROM project_tasks WHERE project_id=? AND id=?').get(id,input.taskId);
            if(!t)throw Error('未找到本项目任务。');
            const prior=db.prepare('SELECT actual FROM task_dates WHERE task_id=?').get(input.taskId);
            const planned=date(input.planned),actual=date(input.actual,!!t.done&&!!prior?.actual);
            if(actual&&(!t.done||actual>new Date().toLocaleDateString('sv-SE')))throw Error('请核对完成状态与实际完成日期。');
            db.prepare('INSERT OR REPLACE INTO task_dates VALUES(?,?,?)').run(input.taskId,planned,actual);
            if(Object.hasOwn(input,'note'))nodeNote(db,input.taskId,input.note);
          } else throw Error('未知项目操作。');
        }
        db.exec('COMMIT');
      } catch(error) { db.exec('ROLLBACK'); throw error; }
      return result;
    }, ['tasks','ledger','preview-steps'].includes(action));
  }
  function records(prefix) {
    return connect(activeRoot(), db => db.prepare('SELECT value FROM integrated_meta WHERE key GLOB ? ORDER BY key').all(prefix+'*').map(row=>JSON.parse(row.value)));
  }
  function updateRecord(key, transform, root=activeRoot()) {
    return connect(root, db => {
      db.exec('BEGIN IMMEDIATE');
      try {
        const row=db.prepare('SELECT value FROM integrated_meta WHERE key=?').get(key);
        const next=transform(row ? JSON.parse(row.value) : null);
        if(next===null) db.prepare('DELETE FROM integrated_meta WHERE key=?').run(key);
        else db.prepare('INSERT OR REPLACE INTO integrated_meta(key,value) VALUES(?,?)').run(key,JSON.stringify(next));
        db.exec('COMMIT');
      } catch(error) { db.exec('ROLLBACK'); throw error; }
    },false);
  }
  function restoreTarget(input){
    if(typeof input!=='string'||!path.isAbsolute(input.trim()))throw Error('请提供新数据根的完整路径。');
    const target=physicalPath(path.resolve(input.trim())),root=activeRoot();
    if([root,softwarePath].some(p=>inside(p,target)||inside(target,p)))throw Error('恢复目标须与软件、原数据根分开。');
    if(fs.existsSync(target)&&(!fs.statSync(target).isDirectory()||fs.readdirSync(target).length))throw Error('恢复目标必须为空目录。');
    return target;
  }
  return {state,select,addProject,projectAction,records,updateRecord,activeRoot,restoreTarget,withDb:(operation,readOnly=true)=>connect(activeRoot(),operation,readOnly)};
}
