import readXlsx from 'read-excel-file/universal';
import Papa from 'papaparse';

const columns={
  node:['项目节点','里程碑','所属里程碑','所属节点','节点名称','节点','阶段','阶段/类别','模块'],
  title:['步骤名称','二级任务','二级任务名称','小步骤','任务名称','步骤','检查项'],
  planned:['计划完成日期','计划日期','计划完成时间'],
  actual:['实际完成时间','实际完成日期','完成时间','完成日期'],
  note:['备注','说明','完成标准/关键动作'],
  repeatable:['可重复','是否可重复','可重复执行']
};
export const templateHeaders=Object.values(columns).map(names=>names[0]);
function plain(v){
  if(v==null)return '';
  if(v instanceof Date||typeof v!=='object')return v;
  if('formula' in v||'sharedFormula' in v){
    if(v.result==null)throw Error('公式没有缓存结果，请先粘贴为值。');
    return plain(v.result);
  }
  if(v.richText)return v.richText.map(item=>item.text).join('');
  if(v.text!==undefined)return String(v.text);
  throw Error('单元格包含错误或不支持的值。');
}
function dateCell(v,withTime){
  if(v==null||v==='')return '';
  if(typeof v==='number')throw Error('请把数字日期设为 Excel 日期格式，或填写 YYYY-MM-DD。');
  if(v instanceof Date){
    const iso=v.toISOString();
    return withTime&&iso.slice(11,19)!=='00:00:00'?iso.slice(0,16):iso.slice(0,10);
  }
  const s=String(v).trim(),parts=s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::\d{2})?)?$/);
  if(!parts)return s;
  return parts[1]+'-'+parts[2].padStart(2,'0')+'-'+parts[3].padStart(2,'0')+(withTime&&parts[4]?'T'+parts[4].padStart(2,'0')+':'+parts[5]:'');
}
function readSheet(name,rows){
  let header=-1,map;
  for(let i=0;i<Math.min(rows.length,32);i++){
    const labels=(rows[i]||[]).map(v=>typeof v==='string'?v.trim().replace(/^\uFEFF/,''):'');
    map=Object.fromEntries(Object.entries(columns).map(([key,names])=>[key,labels.indexOf(names.find(n=>labels.includes(n))??'__missing__')]));
    if(map.title>=0){header=i;break;}
  }
  if(header<0)return null;
  const entries=[];
  for(let i=header+1;i<rows.length;i++){
    const cells=rows[i]||[],entry={row:i+1};
    if(!Object.values(map).some(idx=>idx>=0&&cells[idx]!=null&&String(cells[idx]).trim()!==''))continue;
    for(const [key,idx] of Object.entries(map)){
      try{
        const v=idx<0?'':plain(cells[idx]);
        entry[key]=key==='planned'||key==='actual'?dateCell(v,key==='actual'):String(v??'').trim();
      }catch(e){entry.problem=e.message;entry[key]='';}
    }
    entries.push(entry);
    if(entries.length>1000)throw Error('工作表“'+name+'”超过 1000 行，请分批导入。');
  }
  return {name,entries};
}
export async function readStepFile(file){
  if(file.size>5*1024*1024)throw Error('文件超过 5 MB，请只保留要导入的工作表。');
  const bytes=await file.arrayBuffer();
  if(/\.csv$/i.test(file.name)){
    let source;
    try{source=new TextDecoder('utf-8',{fatal:true}).decode(bytes);}catch{source=new TextDecoder('gb18030').decode(bytes);}
    const parsed=Papa.parse(source,{delimiter:',',skipEmptyLines:false});
    if(parsed.errors.length)throw Error('CSV 格式无效：'+parsed.errors[0].message);
    const sheet=readSheet(file.name,parsed.data);
    if(!sheet)throw Error('找不到“步骤名称”或“任务名称”表头。');
    return [sheet];
  }
  if(!/\.xlsx$/i.test(file.name))throw Error('请选择 .xlsx 或 .csv 文件。');
  let workbook;
  try{workbook=await readXlsx(bytes);}catch{throw Error('无法读取工作簿，请另存为未加密的 .xlsx 文件。');}
  const sheets=workbook.map(s=>readSheet(s.sheet,s.data)).filter(Boolean);
  if(!sheets.length)throw Error('找不到含“步骤名称”或“任务名称”的工作表。');
  return sheets;
}
