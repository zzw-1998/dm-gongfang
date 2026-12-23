import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function softwareMarker(version){
  return {layer:'software',app:'dm-gongfang',version};
}
export function componentsMarker(){
  return {layer:'components',format:'dm-components-dir-v1',naming:{workflow:'*.workflow.json',form:'*.form.json',addon:'*.addon.json'}};
}
export function pluginsMarker(){
  return {layer:'plugins',format:'dm-plugins-dir-v1'};
}
function samePath(left,right){
  const a=path.resolve(left),b=path.resolve(right);
  return process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
}
function uniquePaths(list){
  const out=[],seen=new Set();
  for(const item of list){
    if(!item)continue;
    const resolved=path.resolve(item);
    const key=process.platform==='win32'?resolved.toLowerCase():resolved;
    if(seen.has(key))continue;
    seen.add(key);
    out.push(resolved);
  }
  return out;
}
function directory(target){
  try{return !!target&&fs.existsSync(target)&&fs.statSync(target).isDirectory();}catch{return false;}
}
function markedSoftware(softwareRoot){
  if(path.basename(softwareRoot).toLowerCase()!=='app')return false;
  const file=path.join(softwareRoot,'app.json');
  if(!fs.existsSync(file))return false;
  try{return JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''))?.layer==='software';}catch{return false;}
}
export function resolveLayout({software,home,componentsDir,pluginsDir,defaultRoot,settingsFile}={}){
  const softwareRoot=path.resolve(software);
  const hinted=home||process.env.DM_WORKBENCH_HOME;
  let layered=false;
  if(hinted){
    const hintedHome=path.resolve(hinted),hintedApp=path.resolve(hintedHome,'app');
    if(samePath(hintedApp,softwareRoot)||fs.existsSync(path.join(hintedHome,'app','app.json'))&&samePath(hintedApp,softwareRoot))layered=true;
  }
  if(!layered&&markedSoftware(softwareRoot))layered=true;
  const homeRoot=layered?path.resolve(home||process.env.DM_WORKBENCH_HOME||path.dirname(softwareRoot)):softwareRoot;
  const resolvedComponents=componentsDir!==undefined?componentsDir:(process.env.DM_WORKBENCH_COMPONENTS||(layered?path.join(homeRoot,'components'):(directory(path.join(softwareRoot,'components'))?path.join(softwareRoot,'components'):'')));
  const resolvedPlugins=pluginsDir!==undefined?pluginsDir:(process.env.DM_WORKBENCH_PLUGINS||(layered?path.join(homeRoot,'plugins'):(directory(path.join(softwareRoot,'plugins'))?path.join(softwareRoot,'plugins'):path.join(softwareRoot,'optional'))));
  const resolvedDefaultRoot=defaultRoot||(layered?path.join(homeRoot,'data'):path.join(process.env.LOCALAPPDATA||os.homedir(),'DMWorkbench','data'));
  return {
    layered,home:homeRoot,software:softwareRoot,components:resolvedComponents,plugins:resolvedPlugins,
    pluginDirs:uniquePaths([resolvedPlugins,path.join(softwareRoot,'optional')]),
    defaultRoot:resolvedDefaultRoot,
    settingsFile:settingsFile||path.join(process.env.APPDATA||os.homedir(),'DMWorkbench','settings.json')
  };
}
export function describeLayout(layout,dataRoot){
  return {layered:layout.layered,home:layout.home,software:layout.software,components:layout.components,plugins:layout.plugins,data:dataRoot||layout.defaultRoot};
}
