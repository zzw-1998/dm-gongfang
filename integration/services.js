import {readAddonFiles,removeAddonFile,validateAddonManifest,writeAddonFile} from './components.js';
import {policyIssues,policyVersion,riskSignals,systemPrompt} from './clinical-policy.js';
import {proxyAddress,tunnelFetch} from './proxy.js';
import {createHash,randomUUID} from 'node:crypto';
import {spawnSync} from 'node:child_process';

export const presets = {
  DeepSeek:'https://api.deepseek.com/v1',
  '千问 · 北京':'https://dashscope.aliyuncs.com/compatible-mode/v1',
  OpenAI:'https://api.openai.com/v1',
  Claude:'https://api.anthropic.com/v1',
  Gemini:'https://generativelanguage.googleapis.com/v1beta/openai',
  Mistral:'https://api.mistral.ai/v1',
  'Ollama · 本机':'http://127.0.0.1:11434/v1'
};
function textField(value,max,label) {
  if(typeof value!=='string'||!value.trim()||value.trim().length>max) throw Error('请核对'+label+'。');
  return value.trim();
}
function local(url) { return ['127.0.0.1','localhost','[::1]'].includes(url.hostname); }
function parseAddress(value) {
  let url;
  try { url=new URL(textField(value,2048,'连接地址')); } catch { throw Error('请输入完整的接口地址。'); }
  if(url.username||url.password||url.search||url.hash||!(url.protocol==='https:'||(url.protocol==='http:'&&local(url)))) throw Error('远程服务需使用 HTTPS，地址中不能包含凭据、查询参数或片段。');
  return url;
}
function modelBase(url){
  const u=new URL(url.href);
  if(['platform.openai.com','chatgpt.com'].includes(u.hostname))throw Error('请填写 OpenAI API 地址 https://api.openai.com/v1。');
  let path=u.pathname.replace(/\/+$/,'').replace(/\/(?:chat\/completions|models)$/,'');
  const preset=Object.values(presets).map(p=>new URL(p)).find(p=>p.origin===u.origin);
  if(!path&&preset)path=preset.pathname;
  if(!path&&local(u)&&u.port==='11434')path='/v1';
  return u.origin+path;
}
function sameModelBase(old,base){try{return !!old&&modelBase(parseAddress(old))===base;}catch{return false;}}
const sessionSecrets=new Map();
function protect(value,decrypt=false) {
  if(process.platform==='win32'){
    const method=decrypt?'Unprotect':'Protect';
    const source=decrypt?value:Buffer.from(value).toString('base64');
    const script=`Add-Type -AssemblyName System.Security; $b=[Convert]::FromBase64String([Console]::In.ReadToEnd()); [Console]::Write([Convert]::ToBase64String([Security.Cryptography.ProtectedData]::${method}($b,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)))`;
    const result=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],{input:source,encoding:'utf8',windowsHide:true,timeout:15000});
    if(result.status!==0||!result.stdout?.trim()) throw Error('当前 Windows 账户无法处理此密钥，请重新配置连接。');
    return decrypt?Buffer.from(result.stdout.trim(),'base64').toString('utf8'):result.stdout.trim();
  }
  if(decrypt){
    if(value==='env:DM_GONGFANG_API_KEY'){
      const key=process.env.DM_GONGFANG_API_KEY;
      if(typeof key!=='string'||!key.trim()||/[\r\n\0]/.test(key))throw Error('环境变量 DM_GONGFANG_API_KEY 未设置或包含换行。非 Windows 系统不会把密钥写入磁盘。');
      return key.trim();
    }
    const key=typeof value==='string'?sessionSecrets.get(value):undefined;
    if(!key)throw Error('此密钥只保存在当前进程内存中，重启后已失效。请重新填写，或设置环境变量 DM_GONGFANG_API_KEY。密钥不会写入磁盘。');
    return key;
  }
  const handle='session:'+randomUUID();
  sessionSecrets.set(handle,value);
  return handle;
}
function idOf(input) {
  const id=textField(input,64,'标识');
  if(!/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(id)) throw Error('标识格式无效。');
  return id;
}
const safeProfile=({id,name,base,model,sealed,region,allowProjectCloud,proxy=''})=>({id,name,base,model,proxy,hasKey:!!sealed,region:region||'',allowProjectCloud:allowProjectCloud===true});

export function coreServices(store,{apiFetch=fetch,crypt=protect,proxyFetch=tunnelFetch,componentsDir=''}={}) {
  const previews=new Map(),signals=new Map();
  const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
  function assess(input,profile,content,context={}){
    const channel=digest([store.activeRoot(),profile.base,context.project||'ordinary']);
    const flags=signals.get(channel)||[];
    const relaxed=context.workspaceChat===true||context.reviewMode===true;
    const target=context.reviewMode===true&&typeof context.scanText==='string'?context.scanText:content;
    const issues=policyIssues({content:target,safety:input.safety,prior:flags,projectMaterial:context.projectMaterial,advisory:relaxed,
      cloudAllowed:local(new URL(profile.base))||!!(profile.allowProjectCloud&&profile.region)});
    if(input.safety?.kind==='yellow'){
      const projects=store.state().projects.filter(p=>!context.project||p.id===context.project);
      if(projects.some(p=>[p.code,p.short_name,p.name].some(v=>typeof v==='string'&&v.trim().length>=3&&target.includes(v.trim()))))issues.push('发送片段出现本机登记的项目标识。');
      if(projects.some(p=>store.records('clinical.aliases.'+p.id).some(dict=>dict.project===p.id&&dict.entries.some(r=>target.includes(r.term)))))issues.push('发送片段仍含项目词典中的原词。');
    }
    return {issues,channel,stamp:digest([policyVersion,channel,safeProfile(profile),input.model,input.safety,content,flags])};
  }
  function preview(input){
    const profile=profiles().find(p=>p.id===idOf(input.id));if(!profile||profile.base!==input.expectedBase)throw Error('连接已变更。');
    const prompt=textField(input.prompt,12000,'发送内容'),result=assess(input,profile,prompt);
    const token=randomUUID();for(const [k,v] of previews)if(v.until<Date.now())previews.delete(k);
    if(previews.size>=100)previews.delete(previews.keys().next().value);
    if(!result.issues.length)previews.set(token,{stamp:result.stamp,until:Date.now()+600000});
    return {token,blockers:result.issues,policyVersion,destination:profile.base,proxy:profile.proxy||'',prompt};
  }
  const profiles=()=>store.records('api.profile.');
  const addons=()=>{
    const files=componentsDir?readAddonFiles(componentsDir).items:[];
    const seen=new Set(files.map(item=>item.id));
    return [...files,...store.records('addon.').filter(item=>item&&!seen.has(item.id)).map(item=>({...item,source:'db'}))];
  };
  function connections() {return {profiles:profiles().map(safeProfile),presets};}
  function save(input) {
    const id=input.id?idOf(input.id):randomUUID(),url=parseAddress(input.base);
    const base=modelBase(url);
    const name=textField(input.name,80,'连接名称'),model=String(input.model||'').trim();
    if(model.length>200) throw Error('模型名称过长。');
    store.updateRecord('api.profile.'+id,old=>{
      if(input.id&&!old) throw Error('连接已被移除。');
      let sealed=old&&sameModelBase(old.base,base)?old.sealed:'';
      if(input.key) {
        const key=textField(input.key,4096,'密钥');
        if(/[\r\n\0]/.test(key)) throw Error('密钥包含非法字符。');
        sealed=crypt(key);
      }else if(!sealed&&!local(url)&&crypt===protect&&process.platform!=='win32'&&process.env.DM_GONGFANG_API_KEY){
        sealed='env:DM_GONGFANG_API_KEY';
      }
      if(!local(url)&&!sealed) throw Error('请输入此地址的 API 密钥。');
      return {id,name,base,model,proxy:proxyAddress(input.proxy??old?.proxy??''),sealed:sealed||'',region:String(input.region||'').trim().slice(0,100),allowProjectCloud:input.allowProjectCloud===true};
    });
    return {id,...connections()};
  }
  async function draftModels(input){
    const url=parseAddress(input.base),base=modelBase(url),stored=input.id?profiles().find(p=>p.id===idOf(input.id)):null;
    let key=input.key?textField(input.key,4096,'密钥'):'';
    if(/[\r\n\0]/.test(key))throw Error('密钥包含非法字符。');
    if(!key&&stored?.sealed&&sameModelBase(stored.base,base))key=crypt(stored.sealed,true);
    if(!local(url)&&!key)throw Error('请填写该地址的 API 密钥。');
    return request({base,proxy:proxyAddress(input.proxy||'')},{},true,null,key);
  }
  async function call(input,models=false,context=null) {
    const profile=profiles().find(p=>p.id===idOf(input.id));
    if(!profile) throw Error('请选择已保存的连接。');
    if(input.expectedBase!==profile.base) throw Error('连接地址已变更，请重新载入并核对。');
    return request(profile,input,models,context);
  }
  async function request(profile,input,models,context,draftKey){
    const headers={'Content-Type':'application/json'};
    let disclosure;
    const options={headers,redirect:'error',signal:AbortSignal.timeout(models?15000:context?.reviewMode?120000:90000)};
    if(!models) {
      if(input.confirm!==true) throw Error('请确认将这段文字发往所选服务。');
      const maxPrompt=Number.isInteger(context?.maxPrompt)&&context.maxPrompt>=12000&&context.maxPrompt<=64000?context.maxPrompt:12000;
      const model=textField(input.model||profile.model,200,'模型'),prompt=textField(input.prompt,maxPrompt,'发送内容');
      const result=assess(input,profile,prompt,context||{});
      const relaxed=context?.workspaceChat===true||context?.reviewMode===true;
      const outstanding=result.issues.filter(issue=>!relaxed||!context.reviewedWarnings?.includes(issue));
      if(outstanding.length)throw Error('发送已拦截 · '+outstanding.join(' / '));
      if(!context){const saved=previews.get(input.token);if(!saved||saved.until<Date.now()||saved.stamp!==result.stamp)throw Error('请重新预检发送内容。');previews.delete(input.token);}
      const messages=[{role:'system',content:systemPrompt}];
      if(context?.instruction)messages.push({role:'system',content:context.instruction});
      messages.push({role:'user',content:context?.payload??prompt});
      disclosure={channel:result.channel,flags:riskSignals(prompt)};
      Object.assign(options,{method:'POST',body:JSON.stringify({model,messages,stream:false})});
    }
    const credential=draftKey??(profile.sealed?crypt(profile.sealed,true):'');
    const endpoint=modelBase(parseAddress(profile.base)),parsed=new URL(endpoint);
    const claude=models&&parsed.origin==='https://api.anthropic.com';
    if(claude){headers['x-api-key']=credential;headers['anthropic-version']='2023-06-01';}
    else if(credential)headers.Authorization='Bearer '+credential;
    const proxy=local(new URL(profile.base))?'':profile.proxy;
    const ollama=models&&local(parsed)&&parsed.port==='11434'&&parsed.pathname==='/v1';
    const url=ollama?parsed.origin+'/api/tags':endpoint+(models?(claude?'/models?limit=1000':'/models'):'/chat/completions');
    if(disclosure&&!context?.workspaceChat&&input.safety.kind==='yellow'){
      const refs=['permit','proof','preparer','reviewer'];
      const present=refs.some(k=>typeof input.safety[k]==='string'&&input.safety[k].trim());
      if(!context?.reviewMode||present){
        const value=k=>context?.reviewMode?(typeof input.safety[k]==='string'?input.safety[k]:''):input.safety[k];
        store.updateRecord('ai.clearance.'+randomUUID(),()=>({policy:policyVersion,connection:profile.id,model:input.model||profile.model,project:context?.project||'',at:new Date().toISOString(),category:'yellow',permit:value('permit'),proof:value('proof'),preparer:value('preparer'),reviewer:value('reviewer'),packetDigest:digest(input.prompt)}));
      }
    }
    if(disclosure)signals.set(disclosure.channel,[...new Set([...(signals.get(disclosure.channel)||[]),...disclosure.flags])]);
    let response;
    try {response=proxy?await proxyFetch(url,options,proxy):await apiFetch(url,options);}
    catch(e){if(/CERT|TLS|SELF_SIGNED|VERIFY|ALTNAME/i.test(e.code||e.cause?.code||''))throw Error('TLS 证书验证失败。');
      throw Error(proxy?'本机代理或 CONNECT 隧道连接失败。':'连接未完成，请核对网络、服务地址或超时设置。');}
    if(!response.ok){const why=({401:'请核对 API 密钥。',403:'请核对区域及账户权限。',404:models?'此地址没有模型目录，请核对 API 基础路径或使用预设。':'请核对地址与模型。',429:'请核对额度和请求频率。'})[response.status]||'请核对服务地址和模型。';throw Error('模型服务返回 HTTP '+response.status+'。'+why);}
    let data;
    try{data=await response.json();}catch{throw Error('模型服务未返回可读取的 JSON。');}
    if(models) {
      const rows=ollama?(Array.isArray(data?.models)?data.models.map(m=>({id:m.model||m.name})):null):data?.data;
      if(!Array.isArray(rows))throw Error('服务返回的内容不是模型目录，请检查基础地址或使用预设。');
      const items=[...new Map(rows.filter(m=>typeof m?.id==='string'&&m.id.trim()&&m.id.length<=200).map(m=>[m.id,m])).values()].slice(0,1000);
      return {models:items.map(m=>m.id),capabilities:items.map(m=>({id:m.id,context:Number.isSafeInteger(m.context_length||m.context_window)?(m.context_length||m.context_window):null,
        tools:typeof m.capabilities?.tools==='boolean'?m.capabilities.tools:null,multimodal:typeof m.capabilities?.vision==='boolean'?m.capabilities.vision:null}))};
    }
    const reply=data?.choices?.[0]?.message?.content;
    if(typeof reply!=='string'||!reply.trim()) throw Error('响应中没有文本结果。');
    return {reply};
  }
  function install(manifest) {
    const item=validateAddonManifest(manifest);
    if(componentsDir){writeAddonFile(componentsDir,item);store.updateRecord('addon.'+item.id,()=>null);}
    else store.updateRecord('addon.'+item.id,()=>({id:item.id,name:item.name,version:item.version,entry:item.entry}));
    return {addons:addons()};
  }
  function remove(prefix,id) {
    const key=idOf(id);
    if(prefix==='addon.'&&componentsDir)removeAddonFile(componentsDir,key);
    store.updateRecord(prefix+key,()=>null);
  }
  return {connections,save,call,draftModels,preview,assess,addons,install,remove};
}
