import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {archiveEntries} from './plugin-archive.js';
import {zipSync} from './knowledge-codecs.js';
import {multipart} from './files.js';
import {readFormFiles} from './components.js';

function userLayouts(filename) {
  try {
    return JSON.parse(fs.readFileSync(filename, 'utf8').replace(/^\uFEFF/, ''));
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw Error('无法读取本机附件定位配置，请核对 form-layouts.json。');
  }
}
const hash=value=>createHash('sha256').update(value).digest('hex');
const names={code:'项目编号',short_name:'项目简称',name:'项目名称'};
const projectFields=new Set(['code','short_name','name']);
const escape=value=>value.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const openSlots=layout=>layout.slots.filter(slot=>slot.length===5);
function fields(layout){return [...new Set(openSlots(layout).map(slot=>slot[3]).filter(key=>projectFields.has(key)))];}
function customInputs(layout){
  const seen=new Set(),inputs=[];
  for(const key of openSlots(layout).map(slot=>slot[3])){
    if(projectFields.has(key)||seen.has(key))continue;
    seen.add(key);
    inputs.push({key,label:layout.fieldLabels?.[key]||key});
  }
  return inputs;
}
function options(layout){return [...new Map(layout.slots.filter(slot=>slot[5]).map(slot=>[slot[3],{label:slot[3],group:slot[5]}])).values()];}
function elementBounds(xml,charPos,tag){
  const re=new RegExp('<'+tag+'(?:\\s[^>]*)?>|</'+tag+'>','g'),stack=[];
  let match;
  while((match=re.exec(xml))){
    if(match[0].startsWith('</')){
      const open=stack.pop();
      if(open!==undefined&&open<=charPos&&match.index+match[0].length>=charPos)return [open,match.index+match[0].length];
    }else stack.push(match.index);
  }
  return null;
}
function grabRPr(fragment){
  const match=fragment.match(/<w:rPr(?:\s[^>]*)?\/>|<w:rPr(?:\s[^>]*)?>[\s\S]*?<\/w:rPr>/);
  return match?match[0]:'';
}
function stripBold(rPr){
  return rPr.replace(/<w:bCs\b[^>]*\/>/g,'').replace(/<w:bCs\b[^>]*>[\s\S]*?<\/w:bCs>/g,'').replace(/<w:b\b[^>]*\/>/g,'').replace(/<w:b\b[^>]*>[\s\S]*?<\/w:b>/g,'');
}
function runPrBefore(para,localPos){
  const head=para.slice(0,localPos),starts=[],re=/<w:r(?:\s[^>]*)?>/g;
  let match;
  while((match=re.exec(head)))starts.push(match.index);
  let found='';
  for(let i=0;i<starts.length;i++){
    const rPr=grabRPr(head.slice(starts[i],i+1<starts.length?starts[i+1]:head.length));
    if(rPr)found=rPr;
  }
  return found;
}
function pPrRun(para){
  const pPr=para.match(/<w:pPr(?:\s[^>]*)?>[\s\S]*?<\/w:pPr>/);
  return pPr?grabRPr(pPr[0]):'';
}
function prevCellRun(xml,charPos){
  const rowBounds=elementBounds(xml,charPos,'w:tr');
  if(!rowBounds)return '';
  const row=xml.slice(rowBounds[0],rowBounds[1]),local=charPos-rowBounds[0],re=/<w:tc(?:\s[^>]*)?>[\s\S]*?<\/w:tc>/g;
  let match,previous='';
  while((match=re.exec(row))){
    if(match.index+match[0].length<=local)previous=match[0];
    else break;
  }
  return previous?grabRPr(previous):'';
}
function inheritRunPr(sourceBuf,bytePos){
  const head=sourceBuf.subarray(0,bytePos).toString('utf8');
  const xml=head+sourceBuf.subarray(bytePos).toString('utf8'),charPos=head.length,bounds=elementBounds(xml,charPos,'w:p');
  let rPr='';
  if(bounds){
    const para=xml.slice(bounds[0],bounds[1]);
    rPr=runPrBefore(para,charPos-bounds[0])||pPrRun(para);
  }
  if(!rPr)rPr=prevCellRun(xml,charPos);
  return rPr?stripBold(rPr):'';
}
function runInsert(sourceBuf,bytePos,value){
  return '<w:r>'+inheritRunPr(sourceBuf,bytePos)+'<w:t xml:space="preserve">'+value+'</w:t></w:r>';
}
function parseRuns(para){
  const runs=[],re=/<w:r(?:\s[^>]*)?>[\s\S]*?<\/w:r>/g;
  let match;
  while((match=re.exec(para))){
    const xml=match[0],rPr=grabRPr(xml),texts=[],textRe=/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g;
    let text;
    while((text=textRe.exec(xml))){
      const offset=text[0].indexOf('>')+1;
      texts.push({contentStart:match.index+text.index+offset,contentEnd:match.index+text.index+offset+text[1].length,text:text[1]});
    }
    runs.push({start:match.index,end:match.index+xml.length,rPr,texts});
  }
  return runs;
}
function textNode(text){return '<w:t'+(text.includes(' ')?' xml:space="preserve"':'')+'>'+text+'</w:t>';}
function spliceSpan(para,from,to,withTab){
  const runs=parseRuns(para).filter(run=>run.texts.some(text=>text.contentStart<to&&text.contentEnd>from));
  if(!runs.length)return para;
  let tabDone=false;
  const parts=runs.map(run=>{
    const pieces=[];
    for(const text of run.texts){
      let mode='',buf='';
      const flush=()=>{if(buf)pieces.push([mode,buf]);buf='';};
      for(let i=0;i<text.text.length;i++){
        const pos=text.contentStart+i,next=pos<from?'before':pos>=to?'after':'gap';
        if(mode&&next!==mode)flush();
        mode=next;buf+=text.text[i];
      }
      flush();
    }
    const emit=list=>list.length?'<w:r>'+run.rPr+list.map(([,text])=>textNode(text)).join('')+'</w:r>':'';
    let xml=emit(pieces.filter(piece=>piece[0]==='before'));
    if(withTab&&!tabDone&&pieces.some(piece=>piece[0]==='gap')){tabDone=true;xml+='<w:r>'+run.rPr+'<w:tab/></w:r>';}
    return xml+emit(pieces.filter(piece=>piece[0]==='after'));
  });
  return para.slice(0,runs[0].start)+parts.join('')+para.slice(runs[runs.length-1].end);
}
function stripTrail(para){
  const chars=[];
  for(const run of parseRuns(para))for(const text of run.texts)for(let i=0;i<text.text.length;i++)chars.push({pos:text.contentStart+i,ch:text.text[i]});
  let count=0;
  for(let i=chars.length-1;i>=0&&chars[i].ch===' ';i--)count++;
  if(count<4)return para;
  return spliceSpan(para,chars[chars.length-count].pos,chars[chars.length-1].pos+1,false);
}
function styleTabPositions(entries,para){
  const read=entries.get('word/styles.xml'),pStyle=para.match(/<w:pStyle\b[^>]*\bw:val="([^"]+)"/);
  if(!read||!pStyle)return [];
  const styles=read().toString('utf8'),id=pStyle[1].replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  const block=styles.match(new RegExp('<w:style\\b[^>]*\\bw:styleId="'+id+'"[\\s\\S]*?<\\/w:style>'));
  if(!block)return [];
  const tabs=block[0].match(/<w:tabs(?:\s[^>]*)?>[\s\S]*?<\/w:tabs>/);
  if(!tabs)return [];
  return [...new Set([...tabs[0].matchAll(/<w:tab\b[^>]*\bw:pos="(\d+)"[^>]*\/>/g)].map(m=>m[1]))];
}
function ensureRightTab(para,width,clearPositions){
  const clears=clearPositions.filter(pos=>pos!==width).map(pos=>'<w:tab w:val="clear" w:pos="'+pos+'"/>').join('');
  const tabsXml='<w:tabs>'+clears+'<w:tab w:val="right" w:pos="'+width+'"/></w:tabs>';
  if(para.includes('<w:pPr')){
    if(/<w:tabs\b/.test(para))return para.replace(/<w:tabs(?:\s[^>]*)?>[\s\S]*?<\/w:tabs>/,tabsXml);
    const anchor=para.match(/<w:pPr(?:\s[^>]*)?>[\s\S]*?<\/w:pPr>/);
    if(anchor){
      const pPr=anchor[0],before=pPr.search(/<(?:w:spacing|w:ind|w:contextualSpacing|w:mirrorIndents|w:suppressOverlap|w:jc|w:textDirection|w:textAlignment|w:textboxTightWrap|w:outlineLvl|w:divId|w:cnfStyle|w:rPr)\b|<\/w:pPr>/);
      const nextPPr=pPr.slice(0,before)+tabsXml+pPr.slice(before);
      return para.slice(0,anchor.index)+nextPPr+para.slice(anchor.index+pPr.length);
    }
    return para.replace('</w:pPr>',tabsXml+'</w:pPr>');
  }
  return para.replace(/<w:p(?:\s[^>]*)?>/,match=>match+'<w:pPr>'+tabsXml+'</w:pPr>');
}
function headerParagraph(para,anchor,width,entries){
  const seq=[];
  for(const run of parseRuns(para))for(const text of run.texts)for(let i=0;i<text.text.length;i++)if(text.contentStart+i>=anchor)seq.push({ch:text.text[i],pos:text.contentStart+i});
  const gap=/ {10,}(?=\S)/.exec(seq.map(item=>item.ch).join(''));
  if(!gap)return para;
  const from=seq[gap.index].pos,to=seq[gap.index+gap[0].length-1].pos+1;
  return ensureRightTab(stripTrail(spliceSpan(para,from,to,true)),width,styleTabPositions(entries,para));
}
function polishHeader(buf,anchors,width,entries){
  let xml=buf.toString('utf8');
  for(const point of anchors.map(bytePos=>buf.subarray(0,bytePos).toString('utf8').length).sort((a,b)=>b-a)){
    const bounds=elementBounds(xml,point,'w:p');
    if(!bounds)continue;
    const para=xml.slice(bounds[0],bounds[1]),next=headerParagraph(para,point-bounds[0],width,entries);
    if(next!==para)xml=xml.slice(0,bounds[0])+next+xml.slice(bounds[1]);
  }
  return Buffer.from(xml);
}
function pageContentWidth(entries){
  let xml='';
  const read=entries.get('word/document.xml');
  if(read)xml=read().toString('utf8');
  const size=xml.match(/<w:pgSz\b[^>]*\/?>/),margin=xml.match(/<w:pgMar\b[^>]*\/?>/);
  const width=size&&size[0].match(/\bw:w="(\d+)"/),left=margin&&margin[0].match(/\bw:left="(\d+)"/),right=margin&&margin[0].match(/\bw:right="(\d+)"/);
  if(width&&left&&right)return String(Number(width[1])-Number(left[1])-Number(right[1]));
  return '8306';
}
function readInputs(raw,layout){
  if(raw==null||raw==='')return {};
  let parsed;
  try{parsed=JSON.parse(raw);}catch{throw Error('自定义字段格式无效。');}
  if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))throw Error('自定义字段格式无效。');
  const allowed=new Set(customInputs(layout).map(item=>item.key)),safe={};
  for(const [key,value] of Object.entries(parsed)){
    if(!allowed.has(key))throw Error('自定义字段不在模板允许范围。');
    if(typeof value!=='string'||value.length>240||/[\x00-\x1f]/.test(value))throw Error('自定义字段含无效字符或长度超限。');
    if(value)safe[key]=value;
  }
  return safe;
}
export function fillForm(layout,bytes,values,selected){
  if(hash(bytes)!==layout.sha)throw Error('与已核准的空白模板指纹不符，已停止填写。');
  const allowed=options(layout);
  if(!Array.isArray(selected)||selected.some(value=>!allowed.some(item=>item.label===value)))throw Error('勾选项不在模板允许范围。');
  for(const group of ['audit','type','scope'])if(allowed.filter(item=>item.group===group&&selected.includes(item.label)).length>1)throw Error('同组业务选项只能选择一项。');
  const entries=archiveEntries(bytes,{maxExpanded:64*1024*1024,maxEntry:64*1024*1024});
  const contentWidth=pageContentWidth(entries),output={},changes=[];
  for(const [part,read] of entries){
    const source=read(),edits=[];
    for(const [key,pos,length,field,mode,group] of layout.slots){
      if(key!==part||group&&!selected.includes(field))continue;
      const raw=values[field];if(!group&&!raw)continue;
      if(!group&&(typeof raw!=='string'||raw.length>240||/[\x00-\x1f]/.test(raw)))throw Error('项目字段含无效字符或长度超限。');
      const value=group?'':escape(mode==='print'?raw.replaceAll('&','&&'):raw);
      const insert={text:value,print:value,run:runInsert(source,pos,value),box:'☒',mark:'☒</w:t><w:tab/><w:t>',unlist:'0',
        blankCell:' t="inlineStr"><is><t>'+value+'</t></is></c>',labelCell:' t="inlineStr"><is><t>研究编号：'+value+'</t></is></c>'}[mode];
      edits.push({pos,length,insert,mode});if(mode!=='unlist')changes.push({part,field:group?field:(names[field]||layout.fieldLabels?.[field]||field),value:group?'已选':raw,position:pos});
    }
    const chunks=[];let last=0,delta=0;const anchors=[];
    for(const edit of edits.sort((a,b)=>a.pos-b.pos)){
      if(edit.pos<last||edit.pos+edit.length>source.length)throw Error('模板位置发生冲突。');
      const inserted=Buffer.from(edit.insert);
      chunks.push(source.subarray(last,edit.pos),inserted);
      if(edit.mode==='text')anchors.push(edit.pos+delta+inserted.length);
      delta+=inserted.length-edit.length;last=edit.pos+edit.length;
    }
    let next=edits.length?Buffer.concat([...chunks,source.subarray(last)]):source;
    if(/^word\/header\d+\.xml$/.test(part)&&anchors.length)next=polishHeader(next,anchors,contentWidth,entries);
    output[part]=next;
  }
  return {bytes:Buffer.from(zipSync(output,{level:6,mtime:new Date(2000,0,1)})),changes};
}
export function sopForms(store,kb,workspace,layoutSource){
  const layoutFile=typeof layoutSource==='string'||layoutSource==null?layoutSource||'':layoutSource.layoutFile||'';
  const componentsDir=layoutSource&&typeof layoutSource==='object'?layoutSource.componentsDir||'':'';
  function layouts(){
    const files=componentsDir?readFormFiles(componentsDir).items:[];
    const seen=new Set(files.map(item=>item.id));
    return [...files,...userLayouts(layoutFile).filter(item=>!seen.has(item.id))];
  }
  function list(project){
    const library=kb.list().filter(file=>!file.project_id||file.project_id===project);
    return layouts().filter(layout=>layout.disabled!==true).map(layout=>({id:layout.id,name:layout.name,ext:layout.ext,fields:fields(layout),options:options(layout),inputs:customInputs(layout),source:library.find(file=>file.sha===layout.sha)?.id||''}));
  }
  async function handle(project,action,req){
    const root=store.activeRoot(),form=await multipart(req),layout=layouts().find(item=>item.id===form.get('template'));
    if(!layout||layout.disabled===true||root!==store.activeRoot())throw Error('模板或项目位置已变更。');
    const projectRecord=store.state().projects.find(item=>item.id===project&&item.status!=='archived');
    if(!projectRecord)throw Error('请选择可编辑的项目。');
    const file=form.get('file'),bytes=file&&typeof file!=='string'?Buffer.from(await file.arrayBuffer()):kb.bytes(form.get('source'),project);
    const selected=JSON.parse(form.get('choices')||'[]');
    if(root!==store.activeRoot())throw Error('数据根已切换。');
    const values={...readInputs(form.get('inputs'),layout),code:projectRecord.code,short_name:projectRecord.short_name,name:projectRecord.name};
    const result=fillForm(layout,bytes,values,selected);
    const name=layout.name+'-项目副本'+layout.ext;
    const previous=workspace.list(project).files.find(item=>item.kind==='其他资料'&&item.name===name)?.versions[0]?.id||'';
    const digest=hash(JSON.stringify([root,project,layout.sha,previous,result.changes]));
    if(action==='preview')return {digest,changes:result.changes};
    if(form.get('digest')!==digest||form.get('approved')!=='yes')throw Error('请重新预览并核对变化。');
    return workspace.saveForm(project,name,result.bytes,layout.sha);
  }
  return {list,handle};
}
