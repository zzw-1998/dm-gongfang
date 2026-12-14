import {randomBytes,timingSafeEqual,randomUUID,createHash} from 'node:crypto';
import {Readable} from 'node:stream';
import {extractKnowledge} from './knowledge-adapters.js';
import {inspectSource,inspectText,riskSignals} from './clinical-policy.js';
import {coreVersion} from './plugin-contract.js';

const protocol='2025-11-25';
const specs={
 'project.list':['列出授权项目',{}], 'project.summary':['项目里程碑与入组汇总',{}],
 'workspace.list_artifacts':['列出授权的登记版本',{}],
 'workspace.read_registered_artifact':['读取登记版本的结构预览',{version:'string'}],
 'knowledge.search':['查找授权资料中已确认的知识条目',{query:'string'}],
 'report.preview':['预览授权报告',{version:'string'}],
 'ds.inspect':['对已登记 DS 执行临时预检',{version:'string'}],
 'ecs.validate':['对已登记 ECS 执行临时预检',{version:'string'}],
 'crf.parse':['处理已脱敏 CRF 并返回聚合数',{version:'string'}],
 'cdisc.core_validate':['运行已安装的离线 CORE 验证',{version:'string',standard:'string'}]
};
const analysis={'ds.inspect':['ds-to-import','preview','DS'],'ecs.validate':['ecs-to-import','preview','ECS'],'crf.parse':['crf-parse','convert','已脱敏 CRF'],'cdisc.core_validate':['dm-cdisc-core','validate','SDTM']};
const digest=v=>createHash('sha256').update(v).digest();
function argsOK(args,fields){
  return !!args&&typeof args==='object'&&!Array.isArray(args)&&Object.keys(args).length===Object.keys(fields).length&&Object.keys(fields).every(k=>typeof args[k]==='string'&&args[k].length>0&&args[k].length<=180);
}
export function mcpBridge(store,ws,kb,catalog,library){
  let grant;
  function active(){if(grant&&(grant.until<=Date.now()||grant.root!==store.activeRoot()))grant=null;return grant;}
  function state(){const g=active();return {enabled:!!g,project:g?.project||'',expires:g?.until||null};}
  function access(input){
    if(input.enabled===false){grant=null;return state();}
    if(input.enabled!==true||!store.state().projects.some(p=>p.id===input.project)||!Array.isArray(input.versions)||input.versions.length>100||!Array.isArray(input.files)||input.files.length>30)throw Error('请明确选择项目、文件版本和知识范围。');
    if(!['public','synthetic'].includes(input.category))throw Error('未受控 MCP 客户端仅支持经核实的公开或完全合成演练项目。');
    for(const id of input.versions){if(inspectSource(ws.getVersion(input.project,id)).length)throw Error('选定文件未通过完整安全复扫。');}
    for(const f of input.files){const source=kb.sources(input.project,f)[0];if(!source)throw Error('参考资料未索引或不属于本项目。');if(inspectSource({name:source.name,bytes:library.bytes(f,input.project)}).length)throw Error('资料原件未通过完整安全复扫。');}
    const token=randomBytes(32).toString('base64url');
    grant={hash:digest(token),root:store.activeRoot(),project:input.project,versions:new Set(input.versions),files:input.files,signals:[],analysis:input.analysis===true,until:Date.now()+3600000};
    return {...state(),token};
  }
  function available(g){
    const tools=g.analysis?catalog.listing().local.filter(t=>t.enabled):[];
    return Object.entries(specs).filter(([name])=>!analysis[name]||g.analysis&&tools.some(t=>t.id===analysis[name][0]&&t.actions.includes(analysis[name][1]))).map(([name,[description,fields]])=>({name,description,
      inputSchema:{type:'object',properties:Object.fromEntries(Object.keys(fields).map(k=>[k,{type:'string',maxLength:180}])),required:Object.keys(fields),additionalProperties:false},
      annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:false}}));
  }
  async function invoke(name,args,g){
    if(!available(g).some(t=>t.name===name)||!argsOK(args,specs[name][1]))throw Error('工具或参数未获授权。');
    const p=store.state().projects.find(v=>v.id===g.project);
    if(name==='project.list')return [{id:p.id,code:p.code,name:p.short_name||p.name}];
    if(name==='project.summary')return {project:p.id,total:p.total,completed:p.completed,centers:p.centers,enrolled:p.enrolled};
    if(name==='workspace.list_artifacts')return ws.list(p.id).files.flatMap(f=>f.versions.filter(v=>g.versions.has(v.id)).map(v=>({id:v.id,name:f.name,kind:f.kind,version:v.version,sha:v.sha,state:v.state})));
    if(name==='knowledge.search')return kb.search({project:p.id,q:args.query,files:g.files}).map(r=>({id:r.id,title:r.title,source:r.source,version:r.version,locator:r.locator,body:r.body.slice(0,350),trust:r.trust}));
    if(!g.versions.has(args.version))throw Error('文件版本未获授权。');
    const v=ws.getVersion(p.id,args.version);
    if(name==='report.preview'&&!['审阅报告','项目报告','QC'].includes(v.kind))throw Error('所选版本不是报告。');
    if(analysis[name]){
      const [tool,action,kind]=analysis[name];if(kind!==v.kind)throw Error('文件类型不适用。');
      const f=new FormData();f.set('project_id',p.id);f.set('sourceVersion',v.id);f.set('action',action);
      if(name==='cdisc.core_validate'){if(!['3-2','3-3','3-4'].includes(args.standard))throw Error('标准版本无效。');f.set('standardChoice',args.standard);}
      const request=new Request('http://localhost/',{method:'POST',body:f}),req=Readable.fromWeb(request.body);req.headers={'content-type':request.headers.get('content-type')};
      const result=await catalog.run(req,tool,{ephemeral:true});
      if(active()!==g)throw Error('授权已结束。');return result;
    }
    const out={name:v.name,kind:v.kind,id:v.id,version:v.version,sha:v.sha};
    if(v.name.endsWith('.json')){
      const content=JSON.parse(v.bytes);return {...out,keys:Object.keys(content).slice(0,40),...(name==='report.preview'?{findings:(content.findings||content.issues||[]).slice(0,20).map(f=>({rule:f.rule,location:f.locator||f.location,suggestion:String(f.suggestion||f.message||'').slice(0,350)}))}:{})};
    }
    try{return {...out,excerpt:extractKnowledge({name:v.name,kind:v.kind,bytes:v.bytes}).entries.slice(0,8).map(r=>({locator:r.locator,text:r.body.slice(0,240)}))};}
    catch{return {...out,coverage:'此格式仅返回登记元数据'};}
  }
  async function handle(req,res,origin){
    const send=(code,value)=>{res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(value===undefined?'':JSON.stringify(value));};
    const g=active();if(!g||req.headers.origin&&req.headers.origin!==origin)return send(403,{error:'未授权'});
    if(!timingSafeEqual(digest((req.headers.authorization||'').replace(/^Bearer /,'')),g.hash)||!req.headers.authorization?.startsWith('Bearer '))return send(401,{error:'需要授权凭据'});
    if(req.method!=='POST')return send(405,{error:'仅支持 JSON-RPC POST'});
    if(req.headers['content-type']?.split(';')[0]!=='application/json')return send(415,{error:'需要 JSON'});
    let rpc;try{const chunks=[];let size=0;for await(const chunk of req){size+=chunk.length;if(size>32768)return send(413,{error:'请求过大'});chunks.push(chunk);}rpc=JSON.parse(Buffer.concat(chunks));}catch{return send(400,{error:'无效 JSON'});}
    if(active()!==g)return send(403,{error:'授权已结束'});
    const id=rpc?.id,err=(code,message)=>send(200,{jsonrpc:'2.0',id:id??null,error:{code,message}});
    if(!rpc||rpc.jsonrpc!=='2.0'||typeof rpc.method!=='string')return err(-32600,'无效请求');
    if(rpc.method==='notifications/initialized'&&id===undefined)return send(202);
    if(typeof id!=='string'&&!Number.isSafeInteger(id))return err(-32600,'请求标识无效');
    let value;
    if(rpc.method==='initialize')value={protocolVersion:protocol,capabilities:{tools:{listChanged:false}},serverInfo:{name:'personal-dm-workbench',version:coreVersion}};
    else if(req.headers['mcp-protocol-version']!==protocol)return send(400,{error:'协议版本不匹配'});
    else if(rpc.method==='ping')value={};
    else if(rpc.method==='tools/list')value={tools:available(g)};
    else if(rpc.method==='tools/call'){
      const start=Date.now(),name=rpc.params?.name;let status='denied';
      try{const item=await invoke(name,rpc.params?.arguments||{},g);const text=JSON.stringify(item);if(active()!==g||inspectText(text,g.signals).length)throw Error('输出拦截');g.signals=[...new Set([...g.signals,...riskSignals(text)])];status='completed';value={content:[{type:'text',text:JSON.stringify(item)}]};}
      catch{value={isError:true,content:[{type:'text',text:'未获授权、输入不可用或未通过工具预检。'}]};}
      finally{store.updateRecord('mcp.event.'+randomUUID(),()=>({tool:Object.hasOwn(specs,name)?name:'unknown',status,at:new Date().toISOString(),duration_ms:Date.now()-start}),g.root);}
    }else return err(-32601,'未知方法');
    send(200,{jsonrpc:'2.0',id,result:value});
  }
  return {access,state,handle};
}

