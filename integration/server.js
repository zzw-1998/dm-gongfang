import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {createStore} from './data-root.js';
import {workflowPacks,manageWorkflowPack} from './workflow-presets.js';
import {coreServices} from './services.js';
import {systemProxyCandidate} from './proxy.js';
import {attestations,policyVersion} from './clinical-policy.js';
import {knowledgeBatch} from './knowledge-batch.js';
import {crfIntake,mappingDictionary} from './crf-intake.js';
import {sopForms} from './sop-forms.js';
import {qcZone} from './qc.js';
import {library} from './files.js';
import {knowledge} from './knowledge.js';
import {projectFileExcerpt} from './knowledge-adapters.js';
import {fixedReviews} from './review.js';
import {mcpBridge} from './mcp.js';
import {componentCatalog} from './catalog.js';
import {appId,buildId,coreVersion} from './plugin-contract.js';
import {projectWorkspace} from './workspace.js';
import {localDesks} from './local-desks.js';
import {backups} from './backup.js';
import {describeLayout,resolveLayout} from './layout.js';

const exec = promisify(execFile);
const appDir = fileURLToPath(new URL('..', import.meta.url));
const media = {'.html':'text/html; charset=utf-8','.js':'application/javascript','.css':'text/css','.png':'image/png'};

async function pickFolder() {
  if (process.platform !== 'win32') return {notice:'当前系统没有 Windows 文件夹选择器。请在输入框中填写完整路径。'};
  const script = [
    '[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)',
    'Add-Type -AssemblyName System.Windows.Forms',
    '$d = New-Object System.Windows.Forms.FolderBrowserDialog',
    '$w = New-Object System.Windows.Forms.Form',
    '$w.TopMost = $true',
    'try { if ($d.ShowDialog($w) -eq "OK") { [Console]::Write($d.SelectedPath) } } finally { $d.Dispose(); $w.Dispose() }'
  ].join('\n');
  const {stdout} = await exec('powershell.exe',['-NoProfile','-STA','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],{windowsHide:true,timeout:300000});
  return stdout.trim();
}

export function createServer({software = appDir, home, componentsDir, pluginsDir, settingsFile, defaultRoot, override=process.env.DM_WORKBENCH_DATA, chooseFolder=pickFolder,apiFetch,crypt,catalogOptions,workspaceOptions,frontendRoot,reviewOptions,deskOptions}={}) {
  const layout=resolveLayout({software,home,componentsDir,pluginsDir,defaultRoot,settingsFile});
  const installRoot=layout.layered?path.join(process.env.LOCALAPPDATA||os.homedir(),'DMWorkbench','plugin-programs'):path.join(path.dirname(layout.defaultRoot),'plugin-programs');
  const store = createStore({software:layout.software,settingsFile:layout.settingsFile,defaultRoot:layout.defaultRoot,override,componentsDir:layout.components});
  const services=coreServices(store,{apiFetch,crypt,componentsDir:layout.components});
  const backup=backups(store);
  const desks=localDesks(path.join(path.dirname(layout.settingsFile),'local-launchers.json'),deskOptions);
  const index=knowledge(store);
  const kb=library(store),workspace=projectWorkspace(store,workspaceOptions),catalog=componentCatalog(store,layout.software,{...catalogOptions,workspace,plugins:{installRoot,bundledDirs:layout.pluginDirs,...catalogOptions?.plugins}});
  const batches=knowledgeBatch(store,kb,index);
  const forms=sopForms(store,kb,workspace,{layoutFile:path.join(path.dirname(layout.settingsFile),'form-layouts.json'),componentsDir:layout.components});
  const qc=qcZone(store);
  const dist = frontendRoot?path.resolve(frontendRoot):path.join(layout.software,'dist');
  const review=fixedReviews(store,workspace,index,services,{...reviewOptions,sourceBytes:kb.bytes});
  const mcp=mcpBridge(store,workspace,index,catalog,kb);
  return http.createServer(async (req,res) => {
    function json(code, value) {
      res.writeHead(code,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});
      res.end(JSON.stringify(value));
    }
    const host = '127.0.0.1:' + req.socket.localPort;
    if (req.headers.host !== host) return json(403,{error:'仅允许本机访问。'});
    const pathname = new URL(req.url,'http://'+host).pathname;
    try {
      if(pathname==='/mcp')return await mcp.handle(req,res,'http://'+host);
      if(req.method==='GET'&&pathname==='/api/mcp/state')return json(200,mcp.state());
      if(req.method==='GET'&&pathname==='/api/clinical/policy')return json(200,{policyVersion,checks:attestations});
      if (req.method==='GET' && pathname==='/api/identity') return json(200,{app:appId,version:coreVersion,build:buildId});
      if (req.method==='GET' && pathname==='/api/state') {const current=store.state();return json(200,{...current,layout:describeLayout(layout,current.root)});}
      if (req.method==='GET' && pathname==='/api/backups') return json(200,backup.list());
      if(req.method==='GET'&&pathname==='/api/local-desks')return json(200,desks.list());
      if(req.method==='GET'&&pathname==='/api/workflow-packs')return json(200,store.withDb(db=>workflowPacks(db,layout.components)));
      if(req.method==='GET' && pathname==='/api/connections') return json(200,services.connections());
      if(req.method==='GET'&&pathname==='/api/review/profiles')return json(200,review.profiles());
      if(req.method==='GET' && pathname==='/api/addons'){
        const c=catalog.listing(),managed=new Set(c.packages.map(p=>p.id));
        return json(200,{addons:[...services.addons().filter(a=>!managed.has(a.id)),...c.extensions,...c.local.filter(t=>t.enabled)]});
      }
      if(req.method==='GET' && pathname==='/api/catalog') return json(200,catalog.listing());
      if(req.method==='GET' && pathname==='/api/runs')return json(200,catalog.runs.list(new URL(req.url,'http://'+host).searchParams.get('project')));
      if(req.method==='GET' && pathname==='/api/library')return json(200,kb.list());
      const libraryFile=pathname.match(/^\/api\/library\/([\w-]+)\/file$/),asset=pathname.match(/^\/api\/catalog\/assets\/(\d+)$/);
      if(req.method==='GET'&&libraryFile)return kb.download(libraryFile[1],res);
      if(req.method==='GET'&&asset)return await catalog.downloadPackage(asset[1],res);
      const toolFile=pathname.match(/^\/api\/tool-runs\/([\w-]+)\/(\d+)$/);
      if(req.method==='GET'&&toolFile)return catalog.file(toolFile[1],Number(toolFile[2]),res);
      const toolRoute=pathname.match(/^\/api\/local-tools\/([\w-]+)\/run$/);
      const space=pathname.match(/^\/api\/projects\/([\w-]+)\/workspace(?:\/(import|edit|commit|from-run|versions|drafts|lineage|mark|review-context|excerpt)(?:\/([\w-]+))?)?$/);
      if(req.method==='GET'&&space){
        if(!space[2])return json(200,workspace.list(space[1]));
        if(space[2]==='versions'&&space[3])return workspace.download(space[1],space[3],res);
        if(space[2]==='excerpt'&&space[3])return json(200,projectFileExcerpt(workspace.getVersion(space[1],space[3])));
        if(space[2]==='drafts'&&space[3])return workspace.downloadDraft(space[1],space[3],res);
        if(space[2]==='lineage'&&space[3])return json(200,workspace.lineage(space[1],space[3]));
      }
      const projectRoute=pathname.match(/^\/api\/projects\/([\w-]+)\/(tasks|ledger|edit|archive|restore|add-task|set-task|task-dates|seed-tasks|apply-workflow|arrange-workflow|save-step|toggle-step|next-step-round|save-child|toggle-child|preview-steps|import-steps|save-contract|save-invoice|save-center)$/);
      if(req.method==='GET' && ['tasks','ledger'].includes(projectRoute?.[2])) return json(200,store.projectAction(projectRoute[1],projectRoute[2]));
      if(req.method==='GET'&&pathname==='/api/tool-runs'){
        const query=new URL(req.url,'http://'+host).searchParams;
        return json(200,store.records('tool-run.').filter(r=>r.tool===query.get('tool')&&r.project===(query.get('project')||'')).sort((a,b)=>b.at.localeCompare(a.at)));
      }
      const aliases=pathname.match(/^\/api\/projects\/([\w-]+)\/crf-aliases$/);
      if(req.method==='GET'&&aliases)return json(200,mappingDictionary(store,aliases[1]));
      const formRoute=pathname.match(/^\/api\/projects\/([\w-]+)\/forms(?:\/(preview|export))?$/);
      const qcRoute=pathname.match(/^\/api\/projects\/([\w-]+)\/qc(?:\/([a-z-]+))?$/);
      if(req.method==='GET'&&formRoute&&!formRoute[2])return json(200,forms.list(formRoute[1]));
      if(req.method==='GET'&&qcRoute&&!qcRoute[2])return json(200,qc.list(qcRoute[1]));
      if (req.method==='POST') {
        if (req.headers.origin!=='http://'+host) return json(403,{error:'请从本机 DM 工坊执行操作。'});
        if(['preview','commit'].some(op=>pathname==='/api/library/batch/'+op))return json(200,await batches.fileAction(req,pathname.endsWith('/commit')));
        const intake=pathname.match(/^\/api\/projects\/([\w-]+)\/crf-intake\/(preview|export)$/);
        if(intake)return json(200,await crfIntake(store,workspace,catalog,intake[1],intake[2],req));
        if(formRoute?.[2])return json(200,await forms.handle(formRoute[1],formRoute[2],req));
        if(qcRoute?.[2]==='parse-docx')return json(200,await qc.parseDocx(qcRoute[1],req));
        if(pathname==='/api/library/upload')return json(201,await kb.upload(req));
        if(pathname==='/api/catalog/install-local')return json(201,await catalog.installLocal(req));
        if(space?.[2]==='import'&&!space[3])return json(201,await workspace.upload(space[1],req));
        if(toolRoute)return json(201,await catalog.run(req,toolRoute[1]));
        if(req.headers['content-type']?.split(';')[0]!=='application/json')return json(415,{error:'不支持的请求格式。'});
        let body='', size=0;
        req.setEncoding('utf8');
        const limit=pathname.endsWith('/review/chat-save')?192*1024:pathname==='/api/workflow-packs/import'?1024*1024:['preview-steps','import-steps'].includes(projectRoute?.[2])?8*1024*1024:qcRoute?.[2]==='import-items'?4*1024*1024:qcRoute?.[2]==='parse-text'?1024*1024:65536;
        for await (const chunk of req) {size+=Buffer.byteLength(chunk);if(size>limit) return json(413,{error:'输入过长。'});body+=chunk;}
        const input=JSON.parse(body||'{}');
        if(qcRoute?.[2]){
          const [,project,action]=qcRoute;
          const run={'save-topic':()=>qc.saveTopic(project,input),'delete-topic':()=>qc.deleteTopic(project,input),'save-round':()=>qc.saveRound(project,input),'save-slice':()=>qc.saveSlice(project,input),'delete-slice':()=>qc.deleteSlice(project,input),'parse-text':()=>qc.parseText(project,input),'import-items':()=>qc.importItems(project,input),'save-item':()=>qc.saveItem(project,input),'batch-status':()=>qc.batchStatus(project,input),'delete-item':()=>qc.deleteItem(project,input)}[action];
          if(!run)return json(404,{error:'未找到操作。'});
          return json(200,run());
        }
        const launch=pathname.match(/^\/api\/local-desks\/([a-z0-9-]{1,64})\/open$/);
        if(launch){if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).length)return json(400,{error:'打开扩展台仅接受已登记的程序标识。'});return json(200,await desks.open(launch[1]));}
        if(aliases)return json(200,mappingDictionary(store,aliases[1],input));
        if(pathname==='/api/library/batch/history')return json(200,batches.history(input.project));
        if(pathname==='/api/library/batch/undo')return json(200,batches.undo(input));
        if(pathname==='/api/mcp/access')return json(200,mcp.access(input));
        const reviewAction=pathname.match(/^\/api\/projects\/([\w-]+)\/review\/(preview|run|save|chat-save)$/);
        if(reviewAction){const [,project,action]=reviewAction;
          if(action==='chat-save')return json(201,review.chatSave(project,input));
          if(action==='preview')return json(200,review.prepare(project,input));
          if(action==='run')return json(200,await review.run(project,input));
          return json(201,review.save(project,input));
        }
        if(pathname==='/api/review/models')return json(200,await review.models(input.id));
        const kbAction=pathname.match(/^\/api\/library\/([\w-]+)\/(preview|confirm|invalidate)$/);
        if(kbAction){
          const [,id,action]=kbAction;
          if(action==='preview')return json(200,index.preview(id));
          if(action==='confirm')return json(200,index.confirm(id,input));
          return json(200,index.invalidate(id,input.base));
        }
        if(pathname==='/api/knowledge/search')return json(200,index.search(input));
        if(pathname==='/api/knowledge/cite')return json(200,index.cite(input));
        if(space&&!space[3]){
          if(space[2]==='edit')return json(200,await workspace.edit(space[1],input));
          if(space[2]==='commit')return json(200,workspace.commit(space[1],input));
          if(space[2]==='from-run')return json(201,workspace.fromRun(space[1],input));
          if(space[2]==='mark')return json(200,workspace.mark(space[1],input));
          if(space[2]==='review-context')return json(200,workspace.reviewContext(space[1],input));
        }
        if (pathname==='/api/choose-folder') {
          const picked=await chooseFolder();
          if(picked&&typeof picked==='object')return json(200,{path:'',notice:String(picked.notice||'请在输入框中填写完整路径。')});
          return json(200,{path:picked||''});
        }
        if (pathname==='/api/root') return json(200,store.select(input.path,input.mode));
        if(pathname==='/api/backups/create')return json(201,backup.create());
        if(pathname==='/api/backups/restore')return json(201,backup.restore(input.id,input.target));
        if (pathname==='/api/projects') return json(201,store.addProject(input));
        if(pathname==='/api/catalog/refresh')return json(200,await catalog.refresh());
        if(pathname==='/api/catalog/register')return json(200,services.install(catalog.manifest(input.id)));
        if(pathname==='/api/catalog/toggle')return json(200,catalog.toggle(input.id,input.enabled));
        if(pathname==='/api/catalog/lifecycle')return json(200,catalog.lifecycle(input));
        if(pathname==='/api/runs/cancel')return json(200,catalog.runs.cancel(input.id));
        if(pathname==='/api/catalog/install-remote')return json(201,await catalog.installRemote(input.id));
        if(projectRoute && projectRoute[2]!=='tasks') return json(200,store.projectAction(projectRoute[1],projectRoute[2],input));
        if(pathname==='/api/connections/proxy-candidate')return json(200,await systemProxyCandidate());
        if(pathname==='/api/connections/save') return json(200,services.save(input));
        if(pathname==='/api/connections/remove') {services.remove('api.profile.',input.id);return json(200,services.connections());}
        if(pathname==='/api/connections/draft-models')return json(200,await services.draftModels(input));
        if(pathname==='/api/connections/models') return json(200,await services.call(input,true));
        if(pathname==='/api/workflow-packs/import'||pathname==='/api/workflow-packs/toggle'||pathname==='/api/workflow-packs/remove')return json(200,manageWorkflowPack(store,pathname.split('/').pop(),input,layout.components));
        if(pathname==='/api/ask/preview')return json(200,services.preview(input));
        if(pathname==='/api/ask') return json(200,await services.call(input));
        if(pathname==='/api/addons/register') return json(200,services.install(input));
        if(pathname==='/api/addons/remove') {services.remove('addon.',input.id);return json(200,{addons:services.addons()});}
        return json(404,{error:'未找到操作。'});
      }
      if (req.method!=='GET' || pathname.startsWith('/api/')) return json(404,{error:'未找到页面。'});
      const file = path.resolve(dist,'.'+(pathname==='/'?'/index.html':decodeURIComponent(pathname)));
      if (!file.startsWith(dist+path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return json(404,{error:'页面未构建或不存在。'});
      res.writeHead(200,{'Content-Type':media[path.extname(file)]||'application/octet-stream','Cache-Control':'no-cache','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',
        'Content-Security-Policy':"default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'"});
      fs.createReadStream(file).on('error',()=>res.destroy()).pipe(res);
    } catch(error) {
      if(res.headersSent){res.destroy();return;}
      const message = error.code ? '无法访问所选目录或本机组件，请检查路径、权限及文件状态。' : error.message;
      json(400,{error:message});
    }
  });
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url) {
  const port=Number(process.env.DM_WORKBENCH_PORT||3026);
  if (!Number.isInteger(port)||port<1||port>65535) throw Error('端口须在 1 至 65535 之间。');
  const server=createServer();
  server.on('error',e=>{console.error(e.code==='EADDRINUSE'?'该端口已被占用，请设置 DM_WORKBENCH_PORT 后重试。':e.message);process.exitCode=1;});
  server.listen(port,'127.0.0.1',()=>console.log('DM 工坊 http://127.0.0.1:'+port));
}
