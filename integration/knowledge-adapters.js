import path from 'node:path';
import {Parser,csv} from './knowledge-codecs.js';
import {archiveEntries} from './plugin-archive.js';

export const zones={SOP:'SOP 与规范',CDISC:'CDISC 标准',CT:'CDISC 标准',DS:'历史项目',ECS:'质量与规则',历史案例:'历史项目',FMEA:'质量与规则',模板:'模板与映射'};
const signatures={
  SOP:/\bSOP\b|标准操作规程|作业指导/i, CT:/controlled terminology|受控术语|\bdecode\b/i,
  CDISC:/\b(CDASH|SDTM|CDISC)\b|标准变量/i, ECS:/\b(ECS|rule[ _]?id)\b|质疑文本|规则编号/i,
  FMEA:/\bFMEA\b|失效模式/i, 模板:/模板映射|映射模板|目标系统|\bprofile\b/i,
  历史案例:/历史案例|历史项目|适用限制|经验教训/i, DS:/\bDS\b|变量组|Variable[ _]?OID|ItemOID/i
};
const headers={
  event:'Event|EventOID|StudyEventOID|访视|事件编号',form:'Form|FormOID|表单|表单编号',group:'Group|GroupOID|ItemGroupOID|变量组',
  variable:'Variable|VariableOID|ItemOID|变量名|变量编号|变量OID|变量|标准变量',oid:'OID|对象标识',label:'Label|标签|变量标签|问题文本',
  type:'Type|DataType|数据类型|变量类型',length:'Length|长度',unit:'Unit|单位',codelist:'Codelist|CodelistOID|代码表|值列表',
  code:'Code|CodedValue|编码',decode:'Decode|DecodedValue|解码|译码',repeat:'Repeating|可重复|重复性',
  domain:'Domain|域',mapping:'Mapping|映射关系|字段映射',target:'Target|TargetPath|目标路径|目标字段',
  rule:'RuleID|规则编号|规则ID',condition:'Condition|条件|逻辑条件',direction:'Direction|方向',query:'Query|QueryText|质疑文本|质疑说明',
  enabled:'Active|Status|启用状态|激活状态|失效状态',variables:'Variables|变量引用|关联变量',source:'Source|来源|源字段',
  failure:'FailureMode|失效模式',cause:'Cause|原因',effect:'Effect|影响',severity:'S|严重度',occurrence:'O|发生度',detection:'D|探测度',
  control:'Control|控制措施',evidence:'Evidence|测试证据',study:'StudyType|项目类型',area:'Area|领域',feature:'Feature|设计特征',
  difference:'Difference|字段差异',limits:'Limitations|适用限制|适用条件',validation:'Validation|验证状态',system:'TargetSystem|目标系统',
  version:'Version|Release|版本|发布版本',effective:'EffectiveDate|生效日期',template:'Template|模板类型'
};
const norm=s=>s.toLowerCase().replace(/[\s_-]+/g,'');
const aliases=new Map(Object.entries(headers).flatMap(([key,values])=>values.split('|').map(v=>[norm(v),key])));
const office='http://schemas.openxmlformats.org/';
const spreadsheet=office+'spreadsheetml/2006/main',word=office+'wordprocessingml/2006/main';
function scanXML(xml,namespaces,open,close,characters){
  if(/<!DOCTYPE|<!ENTITY/i.test(xml))throw Error('文件含外部实体声明，请另存为普通文档。');
  const p=new Parser();p.ns(namespaces);
  p.on('error',()=>{throw Error('资料 XML 结构无效。');});
  p.on('openTag',(name,attrs)=>open?.(name,attrs()));
  p.on('closeTag',name=>close?.(name));
  p.on('text',(value,decode)=>characters?.(decode(value)));p.parse(xml);
}
function staticParts(bytes){
  const entries=archiveEntries(bytes,{maxExpanded:48*1024*1024,maxEntry:16*1024*1024});
  const xml=k=>{const read=entries.get(k);if(!read)throw Error('资料缺少必要文档部件。');return read().toString('utf8');};
  return {entries,xml};
}
function officeParts(bytes){
  const {entries,xml}=staticParts(bytes);
  for(const key of entries.keys()){
    if(/vbaProject|embeddings\/|activeX\/|externalLinks\//i.test(key)||key.endsWith('.rels')&&/TargetMode\s*=\s*["']External/i.test(xml(key)))
      throw Error('资料含宏、嵌入对象或外部引用，请先保存一份已核对的静态副本。');
  }
  return {entries,xml};
}
function columnNumber(ref){return [...ref].reduce((n,c)=>n*26+c.charCodeAt(0)-64,0);}
function columnName(n){let s='';while(n>0){n--;s=String.fromCharCode(65+n%26)+s;n=Math.floor(n/26);}return s;}
function workbook(parts){
  const sheets=[],rels=new Map(),shared=[];
  const relNS=office+'officeDocument/2006/relationships';
  scanXML(parts.xml('xl/workbook.xml'),{[spreadsheet]:'x',[relNS]:'r'},(n,a)=>{
    if(n==='x:sheet'&&(!a.state||a.state==='visible'))sheets.push({name:a.name,id:a['r:id']});
  });
  scanXML(parts.xml('xl/_rels/workbook.xml.rels'),{[office+'package/2006/relationships']:'p'},(n,a)=>{
    if(n==='p:Relationship'&&a.TargetMode!=='External')rels.set(a.Id,a.Target);
  });
  if(parts.entries.has('xl/sharedStrings.xml')){
    let str='',inside=false;
    scanXML(parts.xml('xl/sharedStrings.xml'),{[spreadsheet]:'x'},n=>{if(n==='x:si')str='';if(n==='x:t')inside=true;},
      n=>{if(n==='x:t')inside=false;if(n==='x:si')shared.push(str);},v=>{if(inside)str+=v;});
  }
  return sheets.map(sheet=>{
    const target=rels.get(sheet.id)||'',part=path.posix.normalize(target.startsWith('/')?target.slice(1):'xl/'+target);
    if(!part.startsWith('xl/worksheets/'))throw Error('工作表引用无效。');
    const rows=[],hiddenCols=[];let row,cell=null,taking=false;
    scanXML(parts.xml(part),{[spreadsheet]:'x'},(n,a)=>{
      if(n==='x:col'&&a.hidden==='1')hiddenCols.push([Number(a.min),Number(a.max)]);
      if(n==='x:row')row={number:Number(a.r),hidden:a.hidden==='1',values:[]};
      if(n==='x:c'&&row){const ref=/^([A-Z]{1,3})([1-9]\d*)$/.exec(a.r||'');if(!ref||Number(ref[2])!==row.number)throw Error('单元格位置不完整。');
        cell={col:columnNumber(ref[1]),type:a.t,value:'',formula:false};}
      if(n==='x:f'&&cell)cell.formula=true;
      if(n==='x:t'||n==='x:v')taking=true;
    },n=>{
      if(n==='x:t'||n==='x:v')taking=false;
      if(n==='x:c'&&cell){if(!row.hidden&&!hiddenCols.some(([l,h])=>cell.col>=l&&cell.col<=h)&&!cell.formula&&cell.type!=='e'){
        row.values[cell.col-1]=cell.type==='s'?(shared[Number(cell.value)]??''):cell.value;
      }cell=null;}
      if(n==='x:row'&&row){if(!row.hidden&&row.values.some(Boolean))rows.push(row);row=null;}
    },v=>{if(taking&&cell)cell.value+=v;});
    return {name:sheet.name,rows};
  });
}
function wordLines(parts){
  const lines=[],stack=[];let count=0,taking=false,skip=0,hidden=false;
  scanXML(parts.xml('word/document.xml'),{[word]:'w'},(n,a)=>{
    if(n==='w:del'||n==='w:moveFrom'||n==='w:instrText')skip++;
    if(n==='w:p'){count++;stack.push({value:'',style:'',count});}
    if(n==='w:pStyle'&&stack.length)stack.at(-1).style=a['w:val']||'';
    if(n==='w:r')hidden=false;
    if(n==='w:vanish'&&a['w:val']!=='0'&&a['w:val']!=='false')hidden=true;
    if(n==='w:t')taking=true;
    if((n==='w:tab'||n==='w:br'||n==='w:cr')&&stack.length)stack.at(-1).value+=' ';
  },n=>{
    if(n==='w:t')taking=false;
    if(n==='w:del'||n==='w:moveFrom'||n==='w:instrText')skip--;
    if(n==='w:p'){const frame=stack.pop();if(frame?.value.trim())lines.push({value:frame.value.trim(),at:'段落 '+frame.count,heading:/Heading|标题/i.test(frame.style)});}
  },v=>{const frame=stack.at(-1);if(frame&&taking&&!skip&&!hidden)frame.value+=v;});
  return lines;
}
function tableEntries(sheets){
  const out=[];for(const sheet of sheets){
    const header=sheet.rows.slice(0,35).find(row=>row.values.some(v=>aliases.has(norm(v))));
    if(!header)continue;
    for(const row of sheet.rows){
      if(row.number<=header.number)continue;
      const fields={},parts=[],coords=[];row.values.forEach((v,i)=>{
        const h=header.values[i];if(!h||!v)return;
        const key=aliases.get(norm(h))||h;if(Object.hasOwn(fields,key))throw Error('表头含重复字段，请核对列名。');
        if(['__proto__','constructor','prototype'].includes(key))return;
        fields[key]=v;coords.push(columnName(i+1)+row.number);parts.push(h+'='+v);
      });
      if(parts.length)out.push({locator:sheet.name+'!'+coords[0]+(coords.length>1?':'+coords.at(-1):''),fields,body:parts.join(' · ')});
    }
  }return out;
}
function sections(lines){
  let section='';return lines.map(({value,at,heading})=>{
    if(heading||/^#{1,6}\s|^第[一二三四五六七八九十\d]+[章节]|^\d+(\.\d+)*[、. ]+\S/.test(value))section=value.replace(/^#+\s*/,'');
    const fields={section};
    const pair=value.match(/^([^:：]{1,30})[:：]\s*(.+)$/);
    if(pair)fields[aliases.get(norm(pair[1]))||pair[1]]=pair[2];
    return {locator:(section?section+' · ':'')+at,fields,body:value};
  });
}
const dictionaryHead=['Field_ID','Form_ID','Variable_Name','Variable_Label','Data_Type','Length','Unit','Codelist','Required','Question_Text','Source_Location','ItemOID','变量名','变量标签','数据类型','长度','单位','代码表'];
const preferredColumns=new Map(dictionaryHead.map((s,i)=>[norm(s),i]));
function sampleWorkbook(sheets,options){
  const describe=sheet=>{
    let header=null,score=0;
    for(const row of sheet.rows.slice(0,35)){
      const fields=new Set(row.values.filter(v=>preferredColumns.has(norm(v))).map(norm));
      if(fields.size>score){score=fields.size;header=row;}
    }
    return {sheet,header:score>=2?header:null,score:score>=2?score:0};
  };
  const candidates=sheets.map(describe),known=/^(variabledictionary|字段字典|变量字典)$/i;
  const preferred=candidates.find(c=>c.sheet.rows.length&&known.test(norm(c.sheet.name)))||
    candidates.filter(c=>c.score>0).sort((a,b)=>b.score-a.score)[0]||candidates.find(c=>c.sheet.rows.length)||candidates[0];
  const chosen=options.sheet?candidates.find(c=>c.sheet.name===options.sheet):preferred;
  if(!chosen&&options.sheet)throw Error('所选工作表不存在或已隐藏，请重新选择。');
  if(!chosen)return {rows:[],count:0};
  const {sheet,header}=chosen,start=options.start??(header?header.number+1:sheet.rows[0]?.number||1);
  const take=Number.isInteger(options.limit)&&options.limit>0?options.limit:12;
  const eligible=sheet.rows.filter(r=>r.number>=start),result=eligible.slice(0,take).map(r=>{
    let cells=r.values.map((value,i)=>({i,label:String(header?.values[i]||''),value:String(value??'')})).filter(c=>c.value.trim());
    if(header&&r.number>header.number)cells.sort((a,b)=>(preferredColumns.get(norm(a.label))??999)-(preferredColumns.get(norm(b.label))??999));
    return {locator:sheet.name+' · 行 '+r.number,cells:cells.slice(0,12).map(c=>(header&&r.number>header.number&&c.label?c.label+'=':'')+c.value.slice(0,120))};
  });
  return {rows:result,count:eligible.length,worksheet:{sheet:sheet.name,options:sheets.map(s=>s.name),start,last:sheet.rows.at(-1)?.number||0}};
}
export function projectFileExcerpt(file,{staticTextOnly=false,worksheetSample,start=1,limit=12,maxCell=200}={}){
  const readParts=staticTextOnly?staticParts:officeParts;
  const ext=path.extname(file.name).toLowerCase(),bytes=Buffer.from(file.bytes);
  const cap=staticTextOnly?24*1024*1024:8*1024*1024;
  if(bytes.length>cap)return {rows:[],note:staticTextOnly?'此版本超过 24 MB，请下载查看。':'此版本超过 8 MB，请下载查看。'};
  const rows=[];
  let count=0;
  function add(locator,cells){
    count++;
    if(count>=start&&rows.length<limit)rows.push({locator,cells:Array.from(cells.slice(0,12),v=>String(v??'').slice(0,maxCell))});
  }
  if(ext==='.xlsx'){
    const sheets=workbook(readParts(bytes));
    if(worksheetSample)return sampleWorkbook(sheets,{...worksheetSample,limit:worksheetSample.limit??limit});
    for(const sheet of sheets)for(const row of sheet.rows)add(sheet.name+' · 行 '+row.number,row.values);
  }else if(ext==='.docx'){
    for(const line of wordLines(readParts(bytes)))add(line.at,[line.value]);
  }else if(['.txt','.md','.log','.csv','.json'].includes(ext)){
    let raw;try{raw=new TextDecoder('utf-8',{fatal:true}).decode(bytes);}catch{raw=new TextDecoder('gb18030').decode(bytes);}
    raw.split(/\r\n|\r|\n/).forEach((line,i)=>{if(line.trim())add('行 '+(i+1),[line]);});
  }else return {rows:[],note:'此格式请下载查看。'};
  return {rows,count,note:rows.length?'':'未找到可预览文字。'};
}
export function clinicalTables(file){
  const ext=path.extname(file.name).toLowerCase();
  if(ext==='.xlsx')return workbook(officeParts(file.bytes)).map(s=>s.rows.map(r=>r.values));
  if(ext==='.csv'||ext==='.tsv'){
    const text=new TextDecoder('utf-8',{fatal:true}).decode(file.bytes);
    const result=csv.parse(text,{delimiter:ext==='.csv'?',':'\t',skipEmptyLines:true});
    if(result.errors.length)throw Error('无法完整核对分隔表。');return [result.data];
  }
  if(ext!=='.docx')return [];
  const sheets=[];let table=[],row=[],cell='',inCell=false,inText=false;
  scanXML(officeParts(file.bytes).xml('word/document.xml'),{[word]:'w'},n=>{
    if(n==='w:tbl'){table=[];sheets.push(table);}
    if(n==='w:tr'){row=[];table.push(row);}
    if(n==='w:tc'){inCell=true;cell='';}
    if(n==='w:t')inText=true;
  },n=>{if(n==='w:t')inText=false;if(n==='w:tc'){row.push(cell);inCell=false;}},v=>{if(inCell&&inText)cell+=v;});
  return sheets;
}
export function extractKnowledge(file,{staticTextOnly=false}={}){
  const readParts=staticTextOnly?staticParts:officeParts;
  const ext=path.extname(file.name).toLowerCase(),bytes=Buffer.from(file.bytes);
  let entries,hint='';
  if(ext==='.xlsx'){const sheets=workbook(readParts(bytes));hint=sheets.map(s=>s.name+' '+s.rows.slice(0,5).map(r=>r.values.join(' ')).join(' ')).join(' ');entries=tableEntries(sheets);}
  else if(ext==='.docx')entries=sections(wordLines(readParts(bytes)));
  else if(['.md','.txt','.csv','.tsv'].includes(ext)){
    let raw;try{raw=new TextDecoder('utf-8',{fatal:true}).decode(bytes);}catch{raw=new TextDecoder('gb18030',{fatal:true}).decode(bytes);}
    if(raw.includes('\0'))throw Error('资料含二进制内容。');
    if(ext==='.csv'||ext==='.tsv'){
      const rows=[];let line=1,offset=0;
      csv.parse(raw,{delimiter:ext==='.csv'?',':'\t',step:r=>{
        if(r.errors.length)throw Error('表格分隔符或引号无效。');
        rows.push({number:line,values:r.data});line+=(raw.slice(offset,r.meta.cursor).match(/\r\n|\n|\r/g)||[]).length;offset=r.meta.cursor;
      }});hint=rows.slice(0,5).map(r=>r.values.join(' ')).join(' ');entries=tableEntries([{name:file.name,rows}]);
    }else entries=sections(raw.split(/\r\n|\n|\r/).flatMap((v,i)=>v.trim()?[{value:v.trim(),at:'行 '+(i+1)}]:[]));
  }else throw Error('此格式仅支持保存原件。可导入有文字的 DOCX、XLSX、CSV、TSV、Markdown 或 TXT 建立索引。');
  if(!entries.length||entries.length>30000||entries.some(e=>e.body.length>24000))throw Error('没有可定位的条目或超过单份索引容量，请核对表头或分段导入。');
  const sample=file.name+' '+hint+' '+entries.slice(0,10).map(e=>e.body).join(' ');
  const detected=Object.keys(signatures).find(k=>signatures[k].test(sample))||({标准:'CDISC',方案:'历史案例'}[file.kind]||file.kind);
  const adapter=Object.hasOwn(zones,detected)?detected:'';
  const version=file.version||sample.match(/(?:版本|version|release|\bv)\s*[:：]?\s*(\d+(?:[.-]\d+){0,3})/i)?.[1]||'';
  const effective=sample.match(/(?:生效日期|effective date)\s*[:：=]?\s*(\d{4}-\d\d-\d\d)/i)?.[1]||'';
  const front=Object.assign(Object.create(null),...entries.slice(0,30).map(e=>e.fields));
  const first=entries[0].fields.section;
  return {entries,suggestion:{adapter,title:front['标题']||first||path.basename(file.name,ext),version:file.version||front.version||version,
    effective:front.effective||effective,source:front.source||'',scope:front.limits||front['适用范围']||'',standard:front['标准版本']||'',profile:front['模板版本']||'',trust:'历史参考',status:'待确认'}};
}

