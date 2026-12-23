import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {verifyFolder} from '../integration/plugin-contract.js';
import {archiveEntries} from '../integration/plugin-archive.js';
import {validateAddonManifest,validateFormLayout} from '../integration/components.js';
import {validatePack} from '../integration/workflow-presets.js';
import {componentsMarker,pluginsMarker,softwareMarker} from '../integration/layout.js';
const digest=b=>createHash('sha256').update(b).digest('hex');
const origin=fileURLToPath(new URL('..',import.meta.url));
const launcherDigest='e6fb7997d69e99f246ca326d4c833b8a20f39cfa78aed419cf5006f8d04e1479';
const nodeDigest='b3094d0b49f9ad602262a9921551737bb97637c05dd357a06ae98188d7290aa3';
const base=['DM工坊.exe','README.md','PROJECT_HANDOFF.md','package.json','dist/task-steps.xlsx','dist/index.html','dist/zongzi.png','runtime/node.exe',
  ...'server.js data-root.js services.js ledger.js catalog.js files.js workflow.js workspace.js backup.js plugin-contract.js plugin-host.js plugin-archive.js plugin-trust.json job-isolation.js plugin-runner.mjs runs.js knowledge.js knowledge-adapters.js knowledge-codecs.js review.js mcp.js local-desks.js workflow-presets.js clinical-policy.js proxy.js crf-intake.js crf-intake.py sop-forms.js knowledge-batch.js qc.js layout.js components.js'.split(' ').map(n=>'integration/'+n),
  ...'Node react react-dom scheduler read-excel-file fflate saxen worker-f unzipper-esm papaparse'.split(' ').map(n=>'licenses/'+n+'.txt')];
export const releaseBase=base;
const secret=/(?:github_pat_[A-Za-z0-9_]{24,}|gh[pousr]_[A-Za-z0-9]{24,}|sk-[A-Za-z0-9_-]{24,}|[A-Z]:[\\/]+(?:Users|Documents and Settings)[\\/]+[^\\/]+)/i;
const textName=name=>/\.(?:js|mjs|css|md|txt|json|yaml|yml|py|r|html)$/i.test(name);
const sensitiveDir=/^(?:data|library|secrets|backups)$/i;
function releaseDigests(overrides={}){
  const allowDigest=new Map();
  for(const name of base.filter(n=>n==='README.md'||n==='PROJECT_HANDOFF.md'||n==='package.json'||n.startsWith('integration/')&&!n.endsWith('knowledge-codecs.js')))allowDigest.set(name,digest(fs.readFileSync(path.join(origin,name))));
  allowDigest.set('runtime/node.exe',overrides.nodeDigest||nodeDigest);
  allowDigest.set('DM工坊.exe',overrides.launcherDigest||launcherDigest);
  allowDigest.set('dist/zongzi.png',digest(fs.readFileSync(path.join(origin,'frontend/public/zongzi.png'))));
  return allowDigest;
}
function denialTerms(){return process.env.DM_RELEASE_DENYLIST?fs.readFileSync(process.env.DM_RELEASE_DENYLIST,'utf8').split(/\r?\n/).filter(Boolean):[];}
function inspect(text,terms=true){
  if((terms&&denialTerms().some(s=>text.includes(s)))||secret.test(text))throw Error('发行内容含需复核的本机路径或隐私标记。');
}
function inspectWorkbook(buf){
  const archive=archiveEntries(buf),sheet=archive.get('xl/worksheets/sheet1.xml')?.().toString('utf8')||'';
  if((sheet.match(/<row\b/g)||[]).length!==1||[...archive.keys()].filter(k=>/^xl\/worksheets\/sheet\d+\.xml$/.test(k)).length!==1)throw Error('随包模板应只有一行表头。');
  for(const [key,read] of archive)if(key.endsWith('.xml'))inspect(read().toString('utf8'));
}
function assertNoLink(entry){if(entry.isSymbolicLink())throw Error('发行包不允许链接。');}
function rejectSensitive(dir,pre=''){
  for(const entry of fs.readdirSync(dir,{withFileTypes:true})){
    assertNoLink(entry);
    const name=pre+entry.name;
    if(entry.isDirectory()){
      if(sensitiveDir.test(entry.name))throw Error('发行包不允许数据或敏感目录：'+name);
      rejectSensitive(path.join(dir,entry.name),name+'/');
      continue;
    }
    if(!entry.isFile()||entry.name.toLowerCase()==='local-launchers.json'||/\.(?:sqlite|db|docx|pdf|dpapi|env)$/i.test(entry.name))throw Error('发行包不允许此文件：'+name);
  }
}
function sameJson(value,expected,message){
  if(JSON.stringify(value)!==JSON.stringify(expected))throw Error(message);
}
function readJson(file){
  try{return JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));}
  catch{throw Error('组件文件无效：'+path.basename(file));}
}
function auditTeam(stage,overrides={}){
  const files=[],packages=[],pins=overrides.pins||JSON.parse(fs.readFileSync(path.join(origin,'integration/plugin-trust.json'))),allowDigest=releaseDigests(overrides);
  const expectedExe=overrides.launcherDigest||launcherDigest;
  const top=fs.readdirSync(stage,{withFileTypes:true});
  for(const entry of top)assertNoLink(entry);
  const names=new Set(top.map(entry=>entry.name));
  for(const name of names){
    if(!['DM工坊.exe','README-使用说明.txt','app','components','plugins'].includes(name))throw Error(sensitiveDir.test(name)?'发行包不允许数据或敏感目录：'+name:'未核准的发行文件：'+name);
  }
  for(const name of ['DM工坊.exe','README-使用说明.txt','app','components','plugins'])if(!names.has(name))throw Error('发行包文件不完整。');
  rejectSensitive(stage);
  const exeName='DM工坊.exe',exe=fs.readFileSync(path.join(stage,exeName)),exeSha=digest(exe);
  if(exeSha!==expectedExe)throw Error('软件指纹不一致：'+exeName);
  files.push({name:exeName,sha:exeSha,size:exe.length});
  const readme=fs.readFileSync(path.join(stage,'README-使用说明.txt'),'utf8');
  if(readme.trim().length<20)throw Error('发行包文件不完整。');
  inspect(readme);
  const version=JSON.parse(fs.readFileSync(path.join(origin,'package.json'),'utf8')).version;
  const html=fs.readFileSync(path.join(stage,'app/dist/index.html'),'utf8');
  const assets=[...html.matchAll(/(?:src|href)="\/assets\/(index-[\w-]+\.(?:js|css))"/g)].map(m=>'dist/assets/'+m[1]);
  if(assets.length!==2||!assets.some(n=>n.endsWith('.css'))||!assets.some(n=>n.endsWith('.js')))throw Error('界面入口资源无效。');
  const software=new Set(base.filter(name=>name!==exeName));
  assets.forEach(name=>software.add(name));
  software.add('app.json');
  const seen=new Set();
  function walkApp(dir,pre=''){
    for(const entry of fs.readdirSync(dir,{withFileTypes:true})){
      assertNoLink(entry);
      const name=pre+entry.name,at=path.join(dir,entry.name);
      if(entry.isDirectory()){
        if(![...software].some(item=>item.startsWith(name+'/')))throw Error('发行目录不在白名单：app/'+name);
        walkApp(at,name+'/');
        continue;
      }
      if(!entry.isFile()||!software.has(name))throw Error('未核准的发行文件：app/'+name);
      const buf=fs.readFileSync(at),sha=digest(buf);
      if(allowDigest.has(name)&&allowDigest.get(name)!==sha)throw Error('软件指纹不一致：app/'+name);
      if(textName(name))inspect(buf.toString('utf8'));
      if(name==='app.json')sameJson(JSON.parse(buf.toString('utf8').replace(/^\uFEFF/,'')),softwareMarker(version),'软件层标记无效。');
      if(name==='dist/task-steps.xlsx')inspectWorkbook(buf);
      seen.add(name);
      files.push({name:'app/'+name,sha,size:buf.length});
    }
  }
  walkApp(path.join(stage,'app'));
  if(seen.size!==software.size)throw Error('发行包文件不完整。');
  const componentDir=path.join(stage,'components');
  let marker=false;
  for(const entry of fs.readdirSync(componentDir,{withFileTypes:true})){
    assertNoLink(entry);
    if(entry.isDirectory())throw Error('组件目录不允许子目录：'+entry.name);
    if(!entry.isFile()||entry.name.startsWith('.'))throw Error('未核准的组件文件：'+entry.name);
    const at=path.join(componentDir,entry.name),text=fs.readFileSync(at,'utf8');
    if(entry.name==='components.json'){sameJson(readJson(at),componentsMarker(),'组件目录标记无效。');marker=true;}
    else if(entry.name.endsWith('.workflow.json')){const value=readJson(at);try{validatePack(value);}catch(error){throw Error('组件文件无效：'+entry.name+' '+error.message);}inspect(text);}
    else if(entry.name.endsWith('.form.json')){const value=readJson(at);try{validateFormLayout(value);}catch(error){throw Error('组件文件无效：'+entry.name+' '+error.message);}inspect(text,false);}
    else if(entry.name.endsWith('.addon.json')){const value=readJson(at);try{validateAddonManifest(value);}catch(error){throw Error('组件文件无效：'+entry.name+' '+error.message);}inspect(text);}
    else throw Error('未核准的组件文件：'+entry.name);
    files.push({name:'components/'+entry.name,sha:digest(fs.readFileSync(at)),size:fs.statSync(at).size});
  }
  if(!marker)throw Error('组件目录标记无效。');
  const pluginRoot=path.join(stage,'plugins');
  let pluginMarker=false;
  for(const entry of fs.readdirSync(pluginRoot,{withFileTypes:true})){
    assertNoLink(entry);
    if(entry.name==='plugins.json'){
      if(!entry.isFile())throw Error('插件目录标记无效。');
      sameJson(readJson(path.join(pluginRoot,entry.name)),pluginsMarker(),'插件目录标记无效。');
      pluginMarker=true;
      continue;
    }
    if(!entry.isDirectory())throw Error('未核准的发行文件：plugins/'+entry.name);
    const folder=path.join(pluginRoot,entry.name);
    const verified=verifyFolder(folder,pins);
    if(verified.manifest.plugin_id!==entry.name||verified.manifest.category!=='first_party')throw Error('套装插件类别或标识无效。');
    packages.push({id:entry.name,version:verified.manifest.version,pin:verified.fingerprint});
    const allowed=new Set(['plugin.json',...verified.inventory.map(item=>item.path)]);
    function walkPlugin(dir,pre=''){
      for(const child of fs.readdirSync(dir,{withFileTypes:true})){
        assertNoLink(child);
        const rel=pre+child.name;
        if(child.isDirectory()){walkPlugin(path.join(dir,child.name),rel+'/');continue;}
        if(!child.isFile()||!allowed.has(rel))throw Error('未核准的发行文件：plugins/'+entry.name+'/'+rel);
        const buf=fs.readFileSync(path.join(dir,child.name));
        if(textName(child.name))inspect(buf.toString('utf8'));
        files.push({name:'plugins/'+entry.name+'/'+rel,sha:digest(buf),size:buf.length});
      }
    }
    walkPlugin(folder);
  }
  if(!pluginMarker)throw Error('插件目录标记无效。');
  if(!packages.length)throw Error('Team 套装缺少第一方组件。');
  return {edition:'Team',count:files.length,packages,files};
}
export function auditRelease(stage,edition,overrides={}){
 if(!['Core','Personal','Team'].includes(edition))throw Error('未知发行类型。');
 if(edition==='Team')return auditTeam(stage,overrides);
 const files=[],allowed=new Set(base),allowDigest=releaseDigests(overrides),pins=overrides.pins||JSON.parse(fs.readFileSync(path.join(origin,'integration/plugin-trust.json'))),packages=[];
 const html=fs.readFileSync(path.join(stage,'dist/index.html'),'utf8'),assets=[...html.matchAll(/(?:src|href)="\/assets\/(index-[\w-]+\.(?:js|css))"/g)].map(m=>'dist/assets/'+m[1]);
 if(assets.length!==2||!assets.some(n=>n.endsWith('.css'))||!assets.some(n=>n.endsWith('.js')))throw Error('界面入口资源无效。');assets.forEach(n=>allowed.add(n));
 const add=path.join(stage,'optional');if(fs.existsSync(add)){
   if(edition==='Core')throw Error('核心包出现插件。');
   for(const id of fs.readdirSync(add)){const verified=verifyFolder(path.join(add,id),pins);if(verified.manifest.plugin_id!==id||verified.manifest.category!=='first_party')throw Error('套装插件类别或标识无效。');
     packages.push({id,version:verified.manifest.version,pin:verified.fingerprint});allowed.add('optional/'+id+'/plugin.json');
     for(const v of verified.inventory){const name='optional/'+id+'/'+v.path;allowed.add(name);allowDigest.set(name,v.sha256);}
   }
 }if(edition==='Personal'&&!packages.length)throw Error('个人套装缺少第一方组件。');
 function walk(dir,pre=''){
   for(const e of fs.readdirSync(dir,{withFileTypes:true})){
     if(e.isSymbolicLink())throw Error('发行包不允许链接。');
     const name=pre+e.name,at=path.join(dir,e.name);
     if(e.isDirectory()){if(![...allowed].some(n=>n.startsWith(name+'/')))throw Error('发行目录不在白名单：'+name);walk(at,name+'/');continue;}
     if(!e.isFile()||!allowed.has(name)||name!=='dist/task-steps.xlsx'&&/\.(?:docx?|xlsx?|sqlite|db|csv|pdf|dpapi|env)$/i.test(name))throw Error('未核准的发行文件：'+name);
     const buf=fs.readFileSync(at),sha=digest(buf);
     if(allowDigest.has(name)&&allowDigest.get(name)!==sha)throw Error('软件指纹不一致：'+name);
     if(textName(name))inspect(buf.toString('utf8'));
     if(name==='dist/task-steps.xlsx')inspectWorkbook(buf);
     files.push({name,sha,size:buf.length});
   }
 }
 walk(stage);if(files.length!==allowed.size)throw Error('发行包文件不完整。');
 return {edition,count:files.length,packages,files};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const result=auditRelease(path.resolve(process.argv[2]),process.argv[3]);
 if(process.argv[4])fs.writeFileSync(process.argv[4],JSON.stringify(result,null,2),{flag:'wx'});
 console.log(result.edition+' verified '+result.count+' files');
}
