import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {zipSync,strToU8} from 'fflate';
import {createServer} from '../integration/server.js';
import {createStore} from '../integration/data-root.js';
import {componentsMarker,pluginsMarker,resolveLayout,softwareMarker} from '../integration/layout.js';
import {readWorkflowFiles,writeFormFile} from '../integration/components.js';
import {manageWorkflowPack,validatePack,workflowPacks} from '../integration/workflow-presets.js';
import {coreServices} from '../integration/services.js';
import {sopForms} from '../integration/sop-forms.js';
import {pluginHost} from '../integration/plugin-host.js';
import {coreVersion,manifestDigest,payloadDigest,payloadInventory} from '../integration/plugin-contract.js';
import {auditRelease,releaseBase} from '../scripts/audit-release.mjs';
import {builtinWorkflowPacks} from '../integration/workflow-presets.js';

const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const layoutEnv=['DM_WORKBENCH_HOME','DM_WORKBENCH_COMPONENTS','DM_WORKBENCH_PLUGINS'];
function tempDir(t,prefix){
  const dir=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),prefix)));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  return dir;
}
function withoutLayoutEnv(){
  const saved=Object.fromEntries(layoutEnv.map(key=>[key,process.env[key]]));
  for(const key of layoutEnv)delete process.env[key];
  return ()=>{for(const key of layoutEnv){if(saved[key]===undefined)delete process.env[key];else process.env[key]=saved[key];}};
}

test('四层目录把数据放在软件旁的 data，且状态接口返回分层路径',async t=>{
  const restore=withoutLayoutEnv();
  t.after(restore);
  const home=tempDir(t,'dm-layout-');
  const software=path.join(home,'app');
  fs.mkdirSync(software);
  const version=JSON.parse(fs.readFileSync(path.join(repo,'package.json'),'utf8')).version;
  fs.writeFileSync(path.join(software,'app.json'),JSON.stringify(softwareMarker(version)));
  const settingsFile=path.join(home,'profile','settings.json');
  const server=createServer({software,settingsFile,override:''});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const state=await (await fetch('http://127.0.0.1:'+server.address().port+'/api/state')).json();
  assert.equal(state.status,'ready');
  assert.equal(state.message,undefined);
  assert.equal(state.layout.layered,true);
  assert.equal(path.resolve(state.layout.home),home);
  assert.equal(path.resolve(state.layout.software),software);
  assert.equal(path.resolve(state.layout.components),path.join(home,'components'));
  assert.equal(path.resolve(state.layout.plugins),path.join(home,'plugins'));
  assert.equal(fs.realpathSync.native(state.root),fs.realpathSync.native(path.join(home,'data')));
  assert.equal(fs.realpathSync.native(state.layout.data),fs.realpathSync.native(state.root));
  assert.equal(fs.existsSync(path.join(home,'data','workbench.json')),true);
  assert.doesNotMatch(JSON.stringify(state),/互相包含/);
});

test('没有软件标记的 app 目录保持原有扁平数据位置',t=>{
  const restore=withoutLayoutEnv();
  t.after(restore);
  const home=tempDir(t,'dm-flat-');
  const software=path.join(home,'app'),data=path.join(home,'data'),settingsFile=path.join(home,'settings.json');
  fs.mkdirSync(software);
  const layout=resolveLayout({software,defaultRoot:data,settingsFile});
  assert.equal(layout.layered,false);
  assert.equal(path.resolve(layout.defaultRoot),path.resolve(data));
  assert.equal(layout.components,'');
  assert.equal(path.resolve(layout.plugins),path.resolve(path.join(software,'optional')));
});

test('单个 JSON 文件承载流程包、表单和附加组件',t=>{
  const restore=withoutLayoutEnv();
  t.after(restore);
  const dir=tempDir(t,'dm-components-');
  const software=path.join(dir,'software'),data=path.join(dir,'data'),components=path.join(dir,'components'),settingsFile=path.join(dir,'settings.json');
  fs.mkdirSync(software);
  const pack={format:'dm-workflow-pack-v1',id:'custom-lab',name:'实验流程',version:'1.0',rows:[{node:'前期',title:'核对范围',repeatable:false,checks:[]}]};
  fs.mkdirSync(components);
  fs.writeFileSync(path.join(components,'alias.workflow.json'),JSON.stringify(pack));
  fs.writeFileSync(path.join(components,'broken.workflow.json'),'{');
  const store=createStore({software,defaultRoot:data,settingsFile,override:'',componentsDir:components});
  const listed=store.withDb(db=>workflowPacks(db,components));
  assert.equal(listed.filter(item=>item.id==='custom-lab').length,1);
  assert.equal(listed.find(item=>item.id==='custom-lab').source,'file');
  assert.equal(listed.find(item=>item.id==='randomization').builtin,true);
  assert.equal(readWorkflowFiles(components,validatePack).faults.some(item=>item.file==='broken.workflow.json'),true);
  const project=store.addProject({name:'样例',short_name:'样',code:'L1',preset:pack.id,presetVersion:pack.version}).createdProjectId;
  assert.equal(store.projectAction(project,'tasks').some(node=>node.steps.some(step=>step.title==='核对范围')),true);
  manageWorkflowPack(store,'import',{pack:{...pack,version:'1.1',name:'实验流程二版'}},components);
  const workflows=fs.readdirSync(components).filter(name=>name.endsWith('.workflow.json')&&name!=='broken.workflow.json');
  assert.deepEqual(workflows,['alias.workflow.json']);
  const saved=JSON.parse(fs.readFileSync(path.join(components,'alias.workflow.json'),'utf8'));
  assert.equal(saved.id,'custom-lab');
  assert.equal(saved.version,'1.1');
  assert.equal(saved.source,undefined);
  manageWorkflowPack(store,'remove',{id:pack.id},components);
  assert.equal(fs.existsSync(path.join(components,'alias.workflow.json')),false);
  const sha='ab'.repeat(32);
  const formName=writeFormFile(components,{id:'SYN-01/1',name:'合成表单',ext:'.docx',sha,slots:[['word/document.xml',8,0,'code','text']]});
  assert.equal(formName,'SYN-01-1.form.json');
  assert.equal(JSON.parse(fs.readFileSync(path.join(components,formName),'utf8')).id,'SYN-01/1');
  const legacy=path.join(dir,'form-layouts.json');
  fs.writeFileSync(legacy,JSON.stringify([
    {id:'SYN-01/1',name:'旧名称',ext:'.docx',sha,slots:[['word/document.xml',8,0,'code','text']]},
    {id:'legacy-form',name:'旧表',ext:'.xlsx',sha,slots:[['sheet',1,0,'name','text']]}
  ]));
  const forms=sopForms(store,{list:()=>[]},{list:()=>({files:[]})},{layoutFile:legacy,componentsDir:components});
  const rows=forms.list(project);
  assert.equal(rows.find(item=>item.id==='SYN-01/1').name,'合成表单');
  assert.equal(rows.some(item=>item.id==='legacy-form'),true);
  fs.writeFileSync(path.join(components,'hook.addon.json'),JSON.stringify({format:'dm-addon-v1',id:'hook',name:'预置组件',version:'1.0',entry:'http://127.0.0.1:4100/'}));
  const services=coreServices(store,{crypt:value=>value,componentsDir:components});
  assert.equal(services.addons().find(item=>item.id==='hook').source,'file');
  assert.throws(()=>services.install({format:'dm-addon-v1',id:'remote',name:'远程',version:'1',entry:'https://example.com/api'}),/本机/);
  services.install({format:'dm-addon-v1',id:'localtool',name:'本机组件',version:'1.0',entry:'http://127.0.0.1:4200/'});
  assert.equal(fs.existsSync(path.join(components,'localtool.addon.json')),true);
  services.remove('addon.','localtool');
  assert.equal(fs.existsSync(path.join(components,'localtool.addon.json')),false);
  assert.equal(services.addons().some(item=>item.id==='localtool'),false);
});

test('plugins 目录优先于 optional，标记文件不进入插件列表',t=>{
  const restore=withoutLayoutEnv();
  t.after(restore);
  const dir=tempDir(t,'dm-plugins-');
  const software=path.join(dir,'software'),plugins=path.join(software,'plugins'),optional=path.join(software,'optional');
  const data=path.join(dir,'data'),settingsFile=path.join(dir,'settings.json'),installRoot=path.join(dir,'programs');
  fs.mkdirSync(software);
  const pins={};
  function writePlugin(folder,id){
    fs.mkdirSync(folder,{recursive:true});
    fs.writeFileSync(path.join(folder,'run.mjs'),'export const id='+JSON.stringify(id));
    const manifest={plugin_id:id,name:id,version:'1.0.0',plugin_api_version:1,workbench_min_version:'0.0.1',workbench_max_version:coreVersion,
      category:'first_party',entrypoints:{kind:'adapter',module:'run.mjs'},
      capabilities:[{id:id+'.inspect',input_schema:{type:'object'},output_schema:{type:'object'},tool:{id:id+'-inspect',name:'检查',source:'.json'}}],
      required_dependencies:[{id:'node',type:'core-node'}],optional_dependencies:[],data_root_scope:'project-run',
      permissions:['registered-input:read','run-output:write'],migrations:[],health_check:{type:'dependencies'},uninstall_policy:'retain-data',
      checksum:payloadDigest(payloadInventory(folder))};
    fs.writeFileSync(path.join(folder,'plugin.json'),JSON.stringify(manifest));
    pins[id]={'1.0.0':manifestDigest(manifest)};
  }
  writePlugin(path.join(plugins,'demo'),'demo');
  fs.cpSync(path.join(plugins,'demo'),path.join(optional,'demo'),{recursive:true});
  writePlugin(path.join(optional,'legacy'),'legacy');
  fs.writeFileSync(path.join(plugins,'plugins.json'),JSON.stringify(pluginsMarker(),null,2));
  fs.writeFileSync(path.join(plugins,'readme.txt'),'not a plugin');
  const store=createStore({software,defaultRoot:data,settingsFile,override:''});
  store.state();
  const layout=resolveLayout({software,defaultRoot:data,settingsFile});
  assert.deepEqual(layout.pluginDirs.map(item=>path.resolve(item)),[path.resolve(plugins),path.resolve(optional)]);
  const snap=pluginHost(store,software,{pins,installRoot,bundledDirs:layout.pluginDirs}).snapshot();
  assert.equal(snap.faults.some(item=>item.id==='bundled'),false);
  assert.deepEqual(snap.packages.map(item=>item.id).sort(),['demo','legacy']);
  assert.deepEqual(snap.packages.find(item=>item.id==='demo').versions,['1.0.0']);
});

test('Team 发行审核接受四层目录，并拒绝数据、文档、路径泄露和损坏的组件',t=>{
  const stage=tempDir(t,'dm-team-stage-');
  const app=path.join(stage,'app');
  const version=JSON.parse(fs.readFileSync(path.join(repo,'package.json'),'utf8')).version;
  const exeStub=Buffer.from('synthetic-launcher-v050'),nodeStub=Buffer.from('synthetic-node-runtime');
  const shaOf=buf=>createHash('sha256').update(buf).digest('hex');
  fs.mkdirSync(app);
  for(const name of releaseBase){
    if(name==='DM工坊.exe'){fs.writeFileSync(path.join(stage,name),exeStub);continue;}
    if(name==='runtime/node.exe'){fs.mkdirSync(path.join(app,'runtime'),{recursive:true});fs.writeFileSync(path.join(app,'runtime','node.exe'),nodeStub);continue;}
    if(name.startsWith('licenses/')){
      const dep=name.slice('licenses/'.length,-'.txt'.length);
      fs.mkdirSync(path.join(app,'licenses'),{recursive:true});
      if(dep==='Node')fs.writeFileSync(path.join(app,'licenses','Node.txt'),'Node.js is licensed for this package.\n'.repeat(40));
      else fs.copyFileSync(path.join(repo,'node_modules',dep,'LICENSE'),path.join(app,'licenses',dep+'.txt'));
      continue;
    }
    if(name.startsWith('dist/'))continue;
    const target=path.join(app,name);
    fs.mkdirSync(path.dirname(target),{recursive:true});
    fs.copyFileSync(path.join(repo,name),target);
  }
  fs.mkdirSync(path.join(app,'dist','assets'),{recursive:true});
  fs.writeFileSync(path.join(app,'dist','index.html'),'<!doctype html><link rel="stylesheet" href="/assets/index-synth.css"><script src="/assets/index-synth.js"></script>');
  fs.writeFileSync(path.join(app,'dist','assets','index-synth.css'),'body{}');
  fs.writeFileSync(path.join(app,'dist','assets','index-synth.js'),'console.log(1);');
  fs.writeFileSync(path.join(app,'dist','task-steps.xlsx'),Buffer.from(zipSync({'xl/worksheets/sheet1.xml':strToU8('<worksheet><sheetData><row r="1"><c r="A1"/></row></sheetData></worksheet>')})));
  fs.copyFileSync(path.join(repo,'frontend','public','zongzi.png'),path.join(app,'dist','zongzi.png'));
  fs.writeFileSync(path.join(app,'app.json'),JSON.stringify(softwareMarker(version)));
  fs.mkdirSync(path.join(stage,'components'));
  fs.writeFileSync(path.join(stage,'components','components.json'),JSON.stringify(componentsMarker(),null,2));
  for(const pack of builtinWorkflowPacks())fs.writeFileSync(path.join(stage,'components',pack.id+'.workflow.json'),JSON.stringify(pack,null,2));
  const sha='cd'.repeat(32);
  fs.writeFileSync(path.join(stage,'components','synth.form.json'),JSON.stringify({format:'dm-form-layout-v1',id:'synth',name:'合成表单',ext:'.docx',sha,slots:[['word/document.xml',0,0,'code','text']]},null,2));
  fs.writeFileSync(path.join(stage,'components','hook.addon.json'),JSON.stringify({format:'dm-addon-v1',id:'hook',name:'合成组件',version:'1.0',entry:'http://127.0.0.1:9/'},null,2));
  fs.mkdirSync(path.join(stage,'plugins'));
  fs.writeFileSync(path.join(stage,'plugins','plugins.json'),JSON.stringify(pluginsMarker(),null,2));
  const pluginDir=path.join(stage,'plugins','demo-tool');
  fs.mkdirSync(pluginDir,{recursive:true});
  fs.writeFileSync(path.join(pluginDir,'run.mjs'),'export const ok=true;');
  const demoManifest={plugin_id:'demo-tool',name:'合成插件',version:'0.1.0',plugin_api_version:1,workbench_min_version:'0.0.1',workbench_max_version:coreVersion,
    category:'first_party',entrypoints:{kind:'adapter',module:'run.mjs'},
    capabilities:[{id:'demo.inspect',input_schema:{type:'object'},output_schema:{type:'object'},tool:{id:'demo-inspect',name:'检查',source:'.json'}}],
    required_dependencies:[{id:'node',type:'core-node'}],optional_dependencies:[],data_root_scope:'project-run',
    permissions:['registered-input:read','run-output:write'],migrations:[],health_check:{type:'dependencies'},uninstall_policy:'retain-data',
    checksum:payloadDigest(payloadInventory(pluginDir))};
  fs.writeFileSync(path.join(pluginDir,'plugin.json'),JSON.stringify(demoManifest,null,2));
  const auditOpts={pins:{'demo-tool':{'0.1.0':manifestDigest(demoManifest)}},launcherDigest:shaOf(exeStub),nodeDigest:shaOf(nodeStub)};
  fs.writeFileSync(path.join(stage,'README-使用说明.txt'),'DM 工坊 Team 安装包。\r\napp 为软件，components 为组件，plugins 为插件。\r\n首次双击后会生成 data 目录。\r\n增删 components 中的 json 文件即可增减组件。\r\n');
  const result=auditRelease(stage,'Team',auditOpts);
  assert.equal(result.edition,'Team');
  assert.equal(result.packages.some(item=>item.id==='demo-tool'&&item.version==='0.1.0'),true);
  function reject(mutate,pattern){
    mutate();
    assert.throws(()=>auditRelease(stage,'Team',auditOpts),pattern);
  }
  const dataDir=path.join(stage,'data');
  reject(()=>fs.mkdirSync(dataDir),/data/);
  fs.rmSync(dataDir,{recursive:true,force:true});
  const library=path.join(stage,'library');
  reject(()=>fs.mkdirSync(library),/library/);
  fs.rmSync(library,{recursive:true,force:true});
  const sqlite=path.join(stage,'notes.sqlite');
  reject(()=>fs.writeFileSync(sqlite,'x'),/sqlite/);
  fs.rmSync(sqlite,{force:true});
  const docx=path.join(stage,'components','blank.docx');
  reject(()=>fs.writeFileSync(docx,'x'),/docx/);
  fs.rmSync(docx,{force:true});
  const workflow=path.join(stage,'components','randomization.workflow.json');
  const original=fs.readFileSync(workflow);
  const leaked=builtinWorkflowPacks().find(item=>item.id==='randomization');
  leaked.rows[0].title=['C:','Users','someone'].join('\\');
  reject(()=>fs.writeFileSync(workflow,JSON.stringify(leaked)),/路径|隐私/);
  fs.writeFileSync(workflow,original);
  const broken=path.join(stage,'components','bad.workflow.json');
  reject(()=>fs.writeFileSync(broken,'{'),/无效|Unexpected|JSON/);
  fs.rmSync(broken,{force:true});
  const term='dm-deny-term-xyz',denyFile=path.join(dirOf(stage),'dm-deny-terms.txt');
  fs.writeFileSync(denyFile,term+'\n');
  const previous=process.env.DM_RELEASE_DENYLIST;
  process.env.DM_RELEASE_DENYLIST=denyFile;
  t.after(()=>{if(previous===undefined)delete process.env.DM_RELEASE_DENYLIST;else process.env.DM_RELEASE_DENYLIST=previous;fs.rmSync(denyFile,{force:true});});
  const form=path.join(stage,'components','synth.form.json');
  const formOriginal=fs.readFileSync(form);
  const formBody=JSON.parse(formOriginal);
  formBody.name=term;
  fs.writeFileSync(form,JSON.stringify(formBody));
  assert.equal(auditRelease(stage,'Team',auditOpts).edition,'Team');
  fs.writeFileSync(form,formOriginal);
  const packBody=JSON.parse(original);
  packBody.rows[0].title=term;
  reject(()=>fs.writeFileSync(workflow,JSON.stringify(packBody)),/路径|隐私/);
  fs.writeFileSync(workflow,original);
  assert.equal(auditRelease(stage,'Team',auditOpts).edition,'Team');
});

function dirOf(stage){return path.dirname(stage);}
