import {unzipSync,zipSync,strFromU8,strToU8} from 'fflate';
import {Parser} from 'saxen';

const ns='http://schemas.openxmlformats.org/',sheetNS=ns+'spreadsheetml/2006/main';
const relNS=ns+'officeDocument/2006/relationships',pkgNS=ns+'package/2006/relationships';
export function columnName(n){let out='';for(n++;n>0;n=Math.floor((n-1)/26))out=String.fromCharCode(65+(n-1)%26)+out;return out;}
function coord(s){
  const m=/^([A-Z]{1,3})([1-9]\d{0,6})$/.exec(s||'');if(!m)throw Error('工作表单元格位置无效。');
  const col=[...m[1]].reduce((v,c)=>v*26+c.charCodeAt(0)-64,0)-1,row=Number(m[2]);
  if(col>=16384||row>1048576)throw Error('工作表范围无效。');return {col,row};
}
function xml(bytes,open,close,text){
  if(!bytes)throw Error('工作簿缺少必要文件。');
  const raw=strFromU8(bytes);if(/<!DOCTYPE|<!ENTITY/i.test(raw))throw Error('请使用常规 Excel 工作簿。');
  const p=new Parser();p.ns({[sheetNS]:'x',[relNS]:'r',[pkgNS]:'p'});
  p.on('error',()=>{throw Error('工作簿 XML 无效。');});
  p.on('openTag',(name,attrs,decode)=>{const a=attrs();open?.(name,a,decode);});
  p.on('closeTag',n=>close?.(n));p.on('text',(v,decode)=>text?.(decode(v)));p.parse(raw);
}
export function readRosterBook(input,{dashboardOnly=false}={}){
  const bytes=new Uint8Array(input);if(bytes.length>32*1024*1024)throw Error('请使用 32 MB 以内的工作簿。');
  let total=0;
  function unpack(wanted){return unzipSync(bytes,{filter:entry=>{
    if(!wanted.has(entry.name))return false;
    total+=entry.originalSize;if(total>96*1024*1024)throw Error('工作簿过大，请分开读取。');return true;
  }});}
  const parts=unpack(new Set(['xl/workbook.xml','xl/_rels/workbook.xml.rels','xl/sharedStrings.xml']));
  const sheets=[],relations=new Map(),shared=[];let date1904=false;
  xml(parts['xl/workbook.xml'],(n,a,decode)=>{
    if(n==='x:workbookPr')date1904=['1','true'].includes(a.date1904);
    if(n==='x:sheet')sheets.push({name:decode(a.name),rid:a['r:id'],visible:!a.state||a.state==='visible'});
  });
  xml(parts['xl/_rels/workbook.xml.rels'],(n,a,decode)=>{if(n==='p:Relationship'&&a.TargetMode!=='External'&&a.Type===relNS+'/worksheet')relations.set(a.Id,decode(a.Target));});
  if(parts['xl/sharedStrings.xml']){
    let value='',inText=false,phonetic=false;
    xml(parts['xl/sharedStrings.xml'],n=>{if(n==='x:si')value='';if(n==='x:rPh')phonetic=true;if(n==='x:t')inText=!phonetic;},
      n=>{if(n==='x:t')inText=false;if(n==='x:rPh')phonetic=false;if(n==='x:si')shared.push(value);},v=>{if(inText)value+=v;});
  }
  const candidates=sheets.filter(s=>relations.has(s.rid));
  const selected=dashboardOnly?candidates.slice(0,1):candidates.filter(s=>s.visible);
  const targets=selected.map(s=>{
    const target=relations.get(s.rid),part=target.startsWith('/')?target.slice(1):'xl/'+target.replace(/^\.\//,'');
    if(!/^xl\/worksheets\/[^/]+\.xml$/.test(part))throw Error('工作表引用无效。');
    return part;
  });
  const worksheets=unpack(new Set(targets));
  const tables=selected.map((s,i)=>{
    const rows=[],merges=[];let width=0,row=null,cell=null,reading=false,phonetic=false;
    xml(worksheets[targets[i]],(n,a)=>{
      if(n==='x:row')row={n:Number(a.r),cells:[],hidden:['1','true'].includes(a.hidden)};
      if(n==='x:c'&&row){const pos=coord(a.r);if(pos.row!==row.n)throw Error('工作表行号不一致。');cell={col:pos.col,type:a.t,value:'',formula:false,cached:false};}
      if(n==='x:rPh')phonetic=true;
      if(cell&&n==='x:f')cell.formula=true;
      if(cell&&(n==='x:v'||n==='x:t'&&!phonetic)){reading=true;cell.cached=true;}
      if(n==='x:mergeCell'){const [left,right]=String(a.ref).split(':').map(coord);if(right&&left.col===right.col&&right.row>left.row)merges.push({col:left.col,top:left.row,bottom:right.row});}
    },n=>{
      if(n==='x:v'||n==='x:t')reading=false;if(n==='x:rPh')phonetic=false;
      if(n==='x:c'&&cell){let v=cell.value;
        if(cell.type==='s'&&v!==''){if(!/^\d+$/.test(v)||Number(v)>=shared.length)throw Error('单元格文字索引无效。');v=shared[Number(v)];}
        if(cell.formula&&(!cell.cached||v===''))v='#无缓存';
        if(v!==''){row.cells[cell.col]=v;width=Math.max(width,cell.col+1);}cell=null;
      }
      if(n==='x:row'&&row){if(row.cells.length)rows.push(row);row=null;}
    },v=>{if(cell&&reading)cell.value+=v;});
    const anchors=new Map(rows.map(r=>[r.n,r.cells]));
    return {name:s.name,visible:s.visible,rows,width,date1904,merges:merges.map(m=>({...m,value:anchors.get(m.top)?.[m.col]||''}))};
  });
  if(!tables.length)throw Error('工作簿中没有可读取的工作表。');return tables;
}
const escape=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
export function standardRoster(rows){
  const data=[['受试者ID','预约日期','地点','Record_ID'],...rows.map(r=>[r.token,r.date,r.site,r.record])];
  const body=data.map((r,i)=>'<row r="'+(i+1)+'">'+r.map((v,j)=>'<c r="'+columnName(j)+(i+1)+'" t="inlineStr"><is><t xml:space="preserve">'+escape(v)+'</t></is></c>').join('')+'</row>').join('');
  const parts={
    '[Content_Types].xml':'<Types xmlns="'+ns+'package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
    '_rels/.rels':'<Relationships xmlns="'+pkgNS+'"><Relationship Id="rId1" Type="'+relNS+'/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    'xl/workbook.xml':'<workbook xmlns="'+sheetNS+'" xmlns:r="'+relNS+'"><sheets><sheet name="标准名单" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels':'<Relationships xmlns="'+pkgNS+'"><Relationship Id="rId1" Type="'+relNS+'/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/worksheets/sheet1.xml':'<worksheet xmlns="'+sheetNS+'"><cols><col min="1" max="4" width="20" customWidth="1"/></cols><sheetData>'+body+'</sheetData></worksheet>'
  };
  return zipSync(Object.fromEntries(Object.entries(parts).map(([k,v])=>[k,strToU8(v)])));
}
