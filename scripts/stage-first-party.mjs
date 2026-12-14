import fs from 'node:fs';
import path from 'node:path';
import {verifyFolder} from '../integration/plugin-contract.js';
const [source,directory]=process.argv.slice(2);
if(!source||!directory)throw Error('请提供已核准插件目录和新的套装暂存目录。');
const trust=JSON.parse(fs.readFileSync(new URL('../integration/plugin-trust.json',import.meta.url),'utf8'));
const p=verifyFolder(path.resolve(source),trust);
if(p.manifest.category!=='first_party')throw Error('个人套装只接收已核准的第一方工具。');
const target=path.join(path.resolve(directory),p.manifest.plugin_id);
fs.mkdirSync(target);
for(const file of p.inventory){
  const to=path.join(target,file.path);
  fs.mkdirSync(path.dirname(to),{recursive:true});
  fs.copyFileSync(path.join(p.folder,file.path),to,fs.constants.COPYFILE_EXCL);
}
fs.writeFileSync(path.join(target,'plugin.json'),JSON.stringify(p.manifest,null,2),{flag:'wx'});
verifyFolder(target,trust);
console.log(p.manifest.plugin_id+' '+p.manifest.version+' '+p.fingerprint);
