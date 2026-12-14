import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import {Readable} from 'node:stream';
import ExcelJS from 'exceljs';
import {zipSync,strToU8} from 'fflate';
import {createStore} from '../integration/data-root.js';
import {knowledge} from '../integration/knowledge.js';
import {library} from '../integration/files.js';
import {extractKnowledge} from '../integration/knowledge-adapters.js';
import {backups} from '../integration/backup.js';

async function xlsx(){
  const w=new ExcelJS.Workbook(),s=w.addWorksheet('变量设计');
  s.getCell('B4').value='VariableOID';s.getCell('D4').value='标签';s.getCell('G4').value='Codelist';
  s.getCell('B7').value='DEMOYN';s.getCell('D7').value='模拟复核项';s.getCell('G7').value='NY';
  s.getCell('B8').value='HIDDEN';s.getRow(8).hidden=true;
  return Buffer.from(await w.xlsx.writeBuffer());
}
async function setup(t){
  const temp=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'dm-knowledge-')));t.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
  const software=path.join(temp,'app');fs.mkdirSync(software);
  const opts={software,settingsFile:path.join(temp,'settings.json'),defaultRoot:path.join(temp,'data'),override:''};
  const store=createStore(opts),p=store.addProject('示例甲').createdProjectId,other=store.addProject('示例乙').createdProjectId,k=knowledge(store),lib=library(store);
  async function upload(name,bytes,project='',version='1',kind='其他'){
    const f=new FormData();f.set('file',new Blob([bytes]),name);f.set('project_id',project);f.set('version',version);f.set('kind',kind);
    const r=new Request('http://localhost/',{method:'POST',body:f}),req=Readable.fromWeb(r.body);req.headers={'content-type':r.headers.get('content-type')};
    return (await lib.upload(req)).find(v=>v.name===name&&v.project_id===project&&v.version===version);
  }
  function index(f,extra={}){
    const v=k.preview(f.id),meta={...v.metadata,status:'现行',source:'合成资料',scope:'模拟研究',...extra};
    return k.confirm(f.id,{sha:v.sha,base:v.revision,checked:true,metadata:meta});
  }
  return {store,p,other,k,upload,index,temp,opts};
}
test('SOP、DS、ECS、标准、术语、质量、历史与映射各有可复核的原件位置',async t=>{
  const {p,other,k,upload,index}=await setup(t);
  const samples=[
    ['SOP.md','# SOP 资料核查\n\n## 第二章 复核\n逐项核对 DEMOYN。','SOP','章节','行 4','已确认 SOP'],
    ['演示_DS.xlsx',await xlsx(),'DS','variable','变量设计!B7:G7','已确认项目规范'],
    ['ECS.csv','RuleID,目标路径,质疑文本\nR_DEMO,DEMOYN,请核对','ECS','rule','A2:C2','已确认规则'],
    ['SDTM.csv','Domain,Variable,Type,Codelist\nDM,DEMOYN,char,NY','CDISC','domain','A2:D2','官方标准'],
    ['术语.csv','Codelist,Code,Decode\nNY,Y,Yes','CT','decode','A2:C2','官方标准'],
    ['历史案例.md','# 历史案例\n适用限制：只在合成情景中使用','历史案例','limits','行 2','历史参考'],
    ['FMEA.csv','失效模式,S,O,D,控制措施\n漏填,3,2,1,复核','FMEA','failure','A2:E2','已确认规则'],
    ['模板映射.csv','源字段,目标字段,目标系统\nDEMOYN,TESTYN,演示','模板','target','A2:C2','已确认规则']
  ];
  for(const [name,b,adapter,key,loc,trust] of samples){
    const f=await upload(name,b,adapter==='DS'?p:''),v=k.preview(f.id);assert.equal(v.metadata.adapter,adapter,name);
    assert(v.sample.some(e=>e.locator.includes(loc)&&(key==='章节'||e.fields[key])),name);
    assert.equal(k.search({q:name,project:p}).length,0);
    index(f,{trust});const raw=Buffer.from(b);const sha=(await import('node:crypto')).createHash('sha256').update(raw).digest('hex');assert.equal(v.sha,sha);
  }
  const results=k.search({q:'DEMOYN',project:p});
  assert.equal(results[0].adapter,'DS');const cited=k.cite({project:p,id:results[0].id});
  assert.equal(cited.fields.variable,'DEMOYN');assert(cited.related.some(v=>v.name==='ECS.csv'));assert.equal(cited.sha.length,64);
  assert.throws(()=>k.cite({id:cited.id,project:other}),/范围/);
  assert(!k.search({q:'DEMOYN',project:other}).some(r=>r.adapter==='DS'));assert(!k.search({q:'HIDDEN',project:p}).length);
  assert(!k.search({q:'DEMOYN',project:p,files:[]}).length);
});
test('人工纠错、增量确认、现行冲突、历史引用、停用重建与恢复保留原始证据',async t=>{
  const {store,p,k,upload,index,temp,opts}=await setup(t);
  const one=await upload('材料.md','# 检查\n合成标记','','1','其他'),two=await upload('材料.md','# 检查\n合成标记','','2','其他');
  assert.equal(k.preview(one.id).metadata.adapter,'');const m={adapter:'SOP',zone:'SOP 与规范',title:'资料核查',trust:'已确认 SOP'};
  const first=index(one,m);assert.equal(index(one,m).revision,first.revision);
  index(two,m);let rows=k.search({project:p,q:'合成标记'});assert.equal(rows.length,2);assert.equal(rows[0].conflicts.length,1);
  const ref=rows.find(r=>r.file===one.id);index(one,{...m,status:'历史'});
  assert.equal(k.cite({id:ref.id}).active,false);assert.equal(k.cite({id:ref.id}).version,'1');
  rows=k.search({q:'合成标记'});assert.equal(rows[0].file,two.id);assert.equal(rows[0].conflicts.length,0);
  k.invalidate(two.id,k.preview(two.id).revision);assert.equal(k.search({q:'合成标记'}).length,1);index(two,m);
  assert.equal(k.search({q:'合成标记'}).length,2);
  assert.throws(()=>k.confirm(one.id,{checked:true,sha:one.sha,base:first.revision,metadata:k.preview(one.id).metadata}),/已变/);
  const backup=backups(store),target=path.join(temp,'restored');backup.restore(backup.create().id,target);
  const copy=createStore(opts);copy.select(target,'open');assert.equal(knowledge(copy).cite({id:ref.id}).sha,one.sha);
});
test('Word 段落锚点与静态资料安全检查',()=>{
  const make=(entries)=>Buffer.from(zipSync(Object.fromEntries(Object.entries(entries).map(([n,v])=>[n,strToU8(v)]))));
  const doc='<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>模拟 SOP</w:t></w:r></w:p><w:p><w:r><w:t>核对&amp;保留</w:t></w:r></w:p></w:body></w:document>';
  const f={name:'SOP.docx',kind:'SOP',version:'1',bytes:make({'word/document.xml':doc})};
  const parsed=extractKnowledge(f);assert.equal(parsed.entries[1].body,'核对&保留');assert.match(parsed.entries[1].locator,/模拟 SOP · 段落 2/);
  assert.throws(()=>extractKnowledge({...f,bytes:make({'word/document.xml':doc,'word/_rels/document.xml.rels':'<x TargetMode="External"/>'})}),/外部引用/);
  assert.throws(()=>extractKnowledge({...f,name:'扫描件.pdf'}),/仅支持保存/);
});

