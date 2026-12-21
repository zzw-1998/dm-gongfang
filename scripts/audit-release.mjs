import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {verifyFolder} from '../integration/plugin-contract.js';
import {archiveEntries} from '../integration/plugin-archive.js';
const digest=b=>createHash('sha256').update(b).digest('hex');
const origin=fileURLToPath(new URL('..',import.meta.url));
const base=['DM工坊.exe','README.md','PROJECT_HANDOFF.md','package.json','dist/task-steps.xlsx','dist/index.html','dist/zongzi.png','runtime/node.exe',
  ...'server.js data-root.js services.js ledger.js catalog.js files.js workflow.js workspace.js backup.js plugin-contract.js plugin-host.js plugin-archive.js plugin-trust.json job-isolation.js plugin-runner.mjs runs.js knowledge.js knowledge-adapters.js knowledge-codecs.js review.js mcp.js local-desks.js workflow-presets.js clinical-policy.js proxy.js crf-intake.js crf-intake.py sop-forms.js knowledge-batch.js qc.js'.split(' ').map(n=>'integration/'+n),
  ...'Node react react-dom scheduler read-excel-file fflate saxen worker-f unzipper-esm papaparse'.split(' ').map(n=>'licenses/'+n+'.txt')];
export function auditRelease(stage,edition){
 if(!['Core','Personal'].includes(edition))throw Error('未知发行类型。');
 const files=[],allowed=new Set(base),allowDigest=new Map(),pins=JSON.parse(fs.readFileSync(path.join(origin,'integration/plugin-trust.json'))),packages=[];
 const html=fs.readFileSync(path.join(stage,'dist/index.html'),'utf8'),assets=[...html.matchAll(/(?:src|href)="\/assets\/(index-[\w-]+\.(?:js|css))"/g)].map(m=>'dist/assets/'+m[1]);
 if(assets.length!==2||!assets.some(n=>n.endsWith('.css'))||!assets.some(n=>n.endsWith('.js')))throw Error('界面入口资源无效。');assets.forEach(n=>allowed.add(n));
 for(const name of base.filter(n=>n==='README.md'||n==='PROJECT_HANDOFF.md'||n==='package.json'||n.startsWith('integration/')&&!n.endsWith('knowledge-codecs.js')))allowDigest.set(name,digest(fs.readFileSync(path.join(origin,name))));
 allowDigest.set('runtime/node.exe','b3094d0b49f9ad602262a9921551737bb97637c05dd357a06ae98188d7290aa3');allowDigest.set('DM工坊.exe','55c5108794bd07017c58728362eb009e12aa84ddc216b4e1da0a8d9250a9b96f');
 allowDigest.set('dist/zongzi.png',digest(fs.readFileSync(path.join(origin,'frontend/public/zongzi.png'))));
 const add=path.join(stage,'optional');if(fs.existsSync(add)){
   if(edition==='Core')throw Error('核心包出现插件。');
   for(const id of fs.readdirSync(add)){const verified=verifyFolder(path.join(add,id),pins);if(verified.manifest.plugin_id!==id||verified.manifest.category!=='first_party')throw Error('套装插件类别或标识无效。');
     packages.push({id,version:verified.manifest.version,pin:verified.fingerprint});allowed.add('optional/'+id+'/plugin.json');
     for(const v of verified.inventory){const name='optional/'+id+'/'+v.path;allowed.add(name);allowDigest.set(name,v.sha256);}
   }
 }if(edition==='Personal'&&!packages.length)throw Error('个人套装缺少第一方组件。');
 const deny=process.env.DM_RELEASE_DENYLIST?fs.readFileSync(process.env.DM_RELEASE_DENYLIST,'utf8').split(/\r?\n/).filter(Boolean):[];
 const inspect=text=>{if(deny.some(s=>text.includes(s))||/(?:github_pat_[A-Za-z0-9_]{24,}|gh[pousr]_[A-Za-z0-9]{24,}|sk-[A-Za-z0-9_-]{24,}|[A-Z]:[\\/]+(?:Users|Documents and Settings)[\\/][^\\/]+)/i.test(text))throw Error('发行内容含需复核的本机路径或隐私标记。');};
 function walk(dir,pre=''){
   for(const e of fs.readdirSync(dir,{withFileTypes:true})){
     if(e.isSymbolicLink())throw Error('发行包不允许链接。');
     const name=pre+e.name,at=path.join(dir,e.name);
     if(e.isDirectory()){if(![...allowed].some(n=>n.startsWith(name+'/')))throw Error('发行目录不在白名单：'+name);walk(at,name+'/');continue;}
     if(!e.isFile()||!allowed.has(name)||name!=='dist/task-steps.xlsx'&&/\.(?:docx?|xlsx?|sqlite|db|csv|pdf|dpapi|env)$/i.test(name))throw Error('未核准的发行文件：'+name);
     const buf=fs.readFileSync(at),sha=digest(buf);
     if(allowDigest.has(name)&&allowDigest.get(name)!==sha)throw Error('软件指纹不一致：'+name);
     if(/\.(js|mjs|css|md|txt|json|yaml|yml|py|r|html)$/i.test(name))inspect(buf.toString('utf8'));
     if(name==='dist/task-steps.xlsx'){
       const archive=archiveEntries(buf);const sheet=archive.get('xl/worksheets/sheet1.xml')?.().toString('utf8')||'';
       if((sheet.match(/<row\b/g)||[]).length!==1||[...archive.keys()].filter(k=>/^xl\/worksheets\/sheet\d+\.xml$/.test(k)).length!==1)throw Error('随包模板应只有一行表头。');
       for(const [key,read] of archive)if(key.endsWith('.xml'))inspect(read().toString('utf8'));
     }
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

