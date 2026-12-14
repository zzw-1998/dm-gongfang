import {columnName} from './roster-xlsx.js';

const roles=['record','study','study2','id','date','site'];
export const fieldNames={record:'Record_ID',study:'Study_ID',study2:'Study_ID2',id:'通用 ID',date:'预约日期',site:'地点'};
const names={
  record:['recordid','recordno','redcaprecordid','recrodid','记录号','记录编号','记录id'],
  study:['studyid','studyid1','studyno','stduyid','研究id','研究号','儿童研究号'],
  study2:['studyid2','study2id','第二研究编号','备用研究编号'],
  id:['id','id号','受试者id','受试者编号','受试者号码','研究编号','subjectid','participantid'],
  date:['预约日期','访视日期','随访日期','预约时间','日期','appointmentdate','visitdate','followupdate','date'],
  site:['地点','中心','基地','院区','随访地点','预约地点','随访中心','location','site']
};
const idRoles=roles.slice(0,4),aliases=new Map(Object.entries(names).flatMap(([r,list])=>list.map(n=>[n,r])));
const nonId=new Set(['序号','序','行号','编号序次','index','no','年龄','age','月龄','手机号','电话','姓名','name','备注']);
const string=v=>String(v??'').trim(),text=v=>string(v).normalize('NFKC');
const key=v=>text(v).toLowerCase().replace(/[\s_\-.（）()：:*]/g,'');
const missing=v=>!text(v)||/^(?:#N\/A|#REF!|#VALUE!|#DIV\/0!|#NUM!|#NAME\?|#NULL!|#无缓存|N\/A|NA|NAN|NAT|—|-|\/)$/i.test(text(v));
function role(v){
  const exact=aliases.get(key(v));if(exact)return exact;
  const parts=text(v).split(/[()/\n]/).map(key).filter(s=>s&&!['必填','选填','yyyymmdd'].includes(s)),found=new Set(parts.map(p=>aliases.get(p)));
  if(found.size===1)return [...found][0];if(found.has('id')&&found.size===2){found.delete('id');return [...found][0];}
}
function studyKey(v){
  if(missing(v))return '';
  const raw=text(v).replace(/\.0$/,'');if(!/^[A-Za-z0-9][A-Za-z0-9\s./_-]*$/.test(raw))return '';
  return raw.toUpperCase().replace(/[^A-Z0-9]/g,'').replace(/^0+/,'');
}
function recordKey(v){
  const s=text(v);if(!/^\d+(?:\.0+)?$/.test(s))return '';
  return s.split('.')[0].replace(/^0+/,'');
}
const sitePattern=/^(?:上门|线上|线下)$|^[\u3400-\u9fffA-Za-z0-9· -]{1,18}(?:院区|医院|社区|中心|基地|门诊|分院)$/;
function aliasSet(list){
  const out=new Set();
  if(!Array.isArray(list))return out;
  for(const item of list)if(typeof item==='string'){const s=text(item);if(s)out.add(s);}
  return out;
}
function siteValue(v,aliases){const s=text(v);return sitePattern.test(s)||aliases.has(s);}
const narrative=v=>/单独.{0,10}文件|文件.{0,10}单独|另发|暂缓|改期|待确认|取消随访|请.{1,}|发给|不要/.test(text(v));

// The installed report normalizes its first ID column before looking up study aliases.
function reportKey(v){
  return string(v).replace(/\.0$/,'').replace(/[^A-Za-z0-9]/g,'').toUpperCase().replace(/^0+/,'');
}
export function legacyDashboard(sheets){
  const sheet=sheets[0],header=sheet?.rows.find(r=>r.n===1)?.cells||[];
  const cols=['Record_ID','Study_ID','Study_ID2'].map(label=>header.reduce((a,v,i)=>v===label?[...a,i]:a,[]));
  if(!sheet?.visible||cols.some(v=>v.length!==1))throw Error('请选择旧版报告实际使用的 Dashboard。其第一张表的第一行须有唯一的 Record_ID、Study_ID 和 Study_ID2。');
  const [rc,ac,bc]=cols.map(c=>c[0]),studies=new Map(),reportStudies=new Map(),records=new Set(),aliasesByRecord=new Map();
  for(const r of sheet.rows){if(r.n===1)continue;const raw=r.cells[rc],rid=recordKey(raw);
    if(!rid){
      if(/^\d+$/.test(reportKey(raw)))throw Error('Dashboard 第 '+r.n+' 行的 Record_ID 格式不明确。');
      continue;
    }
    if(reportKey(raw)!==rid)throw Error('Dashboard 第 '+r.n+' 行的 Record_ID 与旧版可读格式不一致。');
    records.add(rid);
    for(const c of [ac,bc]){const value=string(r.cells[c]);if(!value)continue;
      const old=reportKey(value),k=studyKey(value);
      if(old&&reportStudies.has(old)&&reportStudies.get(old)!==rid)throw Error('Dashboard 第 '+r.n+' 行的研究号在旧版中对应多条记录。');
      if(old)reportStudies.set(old,rid);
      if(!k)continue;
      if(studies.has(k)&&studies.get(k)!==rid)throw Error('Dashboard 第 '+r.n+' 行的研究号对应多条记录，需先核对映射。');
      studies.set(k,rid);if(!aliasesByRecord.has(rid))aliasesByRecord.set(rid,[]);aliasesByRecord.get(rid).push(value);
    }
  }
  if(!records.size||!studies.size)throw Error('Dashboard 没有有效的研究号与记录号映射。');
  return {records,studies,reportStudies,aliasesByRecord};
}
function matches(v,type,map){
  const r=recordKey(v),s=map.studies.get(studyKey(v)),out=new Set();
  if(type!=='record'&&s!==undefined)out.add(s);
  if(['record','id'].includes(type)&&map.records.has(r))out.add(r);
  return out;
}
function lookupToken(record,map){
  // The installed report resolves its first ID field against study IDs before numeric record IDs.
  if(!map.reportStudies.has(record)||map.reportStudies.get(record)===record)return record;
  const alias=(map.aliasesByRecord.get(record)||[]).find(s=>map.reportStudies.get(reportKey(s))===record);
  if(!alias)throw Error('此 Record_ID 与另一人的研究号重名，Dashboard 中没有可交给旧版的唯一研究号。');
  return alias;
}
export function dateValue(v,date1904=false){
  if(missing(v))return '';
  const s=text(v);let y,m,d;
  const full=/^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?(?:[ T](?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?Z?)?$/.exec(s)||/^(\d{4})(\d{2})(\d{2})$/.exec(s);
  if(full){[,y,m,d]=full.map(Number);}
  else if(/^\d{5}(?:\.\d+)?$/.test(s)&&Number(s)>=20000&&Number(s)<=80000){
    const dt=new Date(Date.UTC(date1904?1904:1899,date1904?0:11,date1904?1:30)+Math.floor(Number(s))*86400000);
    y=dt.getUTCFullYear();m=dt.getUTCMonth()+1;d=dt.getUTCDate();
  }else throw Error('日期需核对');
  const check=new Date(Date.UTC(y,m-1,d));if(y<1900||y>2199||check.getUTCFullYear()!==y||check.getUTCMonth()!==m-1||check.getUTCDate()!==d)throw Error('日期无效');
  return String(y)+String(m).padStart(2,'0')+String(d).padStart(2,'0');
}
export function suggest(sheet,map,headerOverride,siteAliases=[]){
  const aliases=aliasSet(siteAliases);
  const sample=sheet.rows.slice(0,180);
  let h=0,best=0;
  for(const row of sample.slice(0,80)){const types=row.cells.map(role),n=types.filter(r=>idRoles.includes(r)).length;
    const score=n?6+n+Number(types.includes('date'))+Number(types.includes('site')):types.includes('date')||types.includes('site')||row.cells.some(c=>nonId.has(key(c)))?1:0;
    if(score>best){best=score;h=row.n;}
  }
  if(headerOverride!=null)h=headerOverride;
  const labels=sample.find(r=>r.n===h)?.cells||sheet.rows.find(r=>r.n===h)?.cells||[],fields={},problems=[];
  for(const r of roles){const cols=labels.reduce((a,v,i)=>role(v)===r?[...a,i]:a,[]);
    if(cols.length===1)fields[r]=cols[0];else if(cols.length>1)problems.push(r);
  }
  const after=sample.filter(r=>r.n>h),stats=new Map();
  for(const row of after)row.cells.forEach((v,i)=>{
    if(missing(v)||role(labels[i])||nonId.has(key(labels[i])))return;
    const a=stats.get(i)||{used:0,study:0,record:0,any:0,site:0,date:0};stats.set(i,a);a.used++;
    if(matches(v,'study',map).size)a.study++;if(matches(v,'record',map).size)a.record++;if(matches(v,'id',map).size)a.any++;
    if(siteValue(v,aliases))a.site++;if(!/^\d{5}(?:\.0+)?$/.test(text(v)))try{if(dateValue(v,sheet.date1904))a.date++;}catch{/* not a date */}
  });
  const inferred=[...stats].filter(([,v])=>v.any/v.used>=.5);
  if(!idRoles.some(r=>fields[r]!=null)&&!problems.some(r=>idRoles.includes(r))){
    if(inferred.length===1)fields.id=inferred[0][0];
    else if(inferred.length===2){
      const s=inferred.find(([,v])=>v.study&&!v.record),r=inferred.find(([,v])=>v.record&&!v.study);
      if(s&&r){fields.study=s[0];fields.record=r[0];}
    }
  }else{
    // An unnamed companion column is useful only if paired data corroborates it.
    const typed=idRoles.filter(r=>fields[r]!=null);
    const companion=fields.record==null?'record':fields.study==null&&fields.study2==null?'study':'';
    if(companion){
      const possible=inferred.filter(([,a])=>a[companion]/a.used>=.7);
      const candidates=possible.filter(([i])=>after.some(row=>{
        const own=matches(row.cells[i],companion,map);
        return own.size===1&&typed.some(r=>{const other=matches(row.cells[fields[r]],r,map);return other.size===1&&other.has([...own][0]);});
      }));
      if(possible.length===1&&candidates.length===1)fields[companion]=candidates[0][0];
      else if(possible.length)problems.push(companion);
    }
  }
  for(const r of ['date','site'])if(fields[r]==null&&!problems.includes(r)){
    const c=[...stats].filter(([i,d])=>!Object.values(fields).includes(i)&&d[r]/d.used>=.6);
    if(c.length===1)fields[r]=c[0][0];else if(c.length>1)problems.push(r);
  }
  // Do not drop a real ID above a later repeated heading.
  if(headerOverride==null&&h&&sample.some(row=>row.n<h&&idRoles.some(r=>fields[r]!=null&&matches(row.cells[fields[r]],r,map).size)))h=0;
  return {header:h,fields,problems:[...new Set(problems)],plausible:idRoles.some(r=>fields[r]!=null)&&after.some(row=>idRoles.some(r=>fields[r]!=null&&!missing(row.cells[fields[r]])))};
}
function groupCell(sheet,row,col){
  if(col==null)return '';const own=row.cells[col];if(string(own))return own;
  return sheet.merges.find(m=>m.col===col&&m.top<row.n&&m.bottom>=row.n)?.value||'';
}
export function analyzeSheet(sheet,layout,map){
  const {fields,header}=layout,cols=idRoles.filter(k=>Number.isInteger(fields[k])),titles=sheet.rows.find(r=>r.n===header)?.cells||[];
  if(!cols.length)throw Error('请选择至少一个 ID 列。');
  const used=Object.values(fields).filter(Number.isInteger);if(new Set(used).size!==used.length)throw Error('同一列被选为两个字段。');
  const rows=[];
  for(const row of sheet.rows){
    if(row.n<=header)continue;
    if(titles.length&&cols.some(k=>idRoles.includes(role(row.cells[fields[k]])))&&
       Array.from({length:Math.max(titles.length,row.cells.length)},(_,i)=>string(titles[i])===string(row.cells[i])).every(Boolean)&&
       !cols.some(k=>matches(row.cells[fields[k]],k,map).size))continue;
    const found=new Set(),issues=[],source=[];
    for(const k of cols){const v=string(row.cells[fields[k]]);if(!v)continue;source.push(columnName(fields[k])+'='+v);if(missing(v))continue;
      let hit=matches(v,k,map);if(!hit.size&&k!=='id'){hit=matches(v,'id',map);if(hit.size)issues.push('编号类型与表头不符');}
      if(!hit.size)issues.push('有编号未在 Dashboard 找到');for(const x of hit)found.add(x);
    }
    if(!found.size)issues.push('缺少可回查的 ID');else if(found.size>1)issues.push('同一行指向不同 Record_ID');
    let rawDate=groupCell(sheet,row,fields.date),date='';try{date=dateValue(rawDate,sheet.date1904);}catch{date=string(rawDate);issues.push('日期需核对');}
    const rawSite=groupCell(sheet,row,fields.site);let site=missing(rawSite)?'':text(rawSite);
    if(text(rawDate).startsWith('#')||text(rawSite).startsWith('#'))issues.push('分组列含 Excel 错误，请核对');
    const notes=row.cells.filter(v=>narrative(v));if(notes.length){issues.push('有单独安排或备注');if(narrative(site))site='';}
    if(row.hidden)issues.push('源行已隐藏');
    rows.push({n:row.n,ids:source.join(' / '),record:found.size===1?[...found][0]:'',date,site,notes:notes.join(' / '),issues:[...new Set(issues)]});
  }return rows;
}
export function finishRows(rows, map) {
  const output = [];
  const seen = new Set();
  let skipped = 0;
  for (const row of rows) {
    if (row.skip) {
      skipped++;
      continue;
    }
    const location = row.where + ' 第 ' + row.n + ' 行';
    if ((row.issues.length || row.edited) && !row.confirmed) {
      throw Error(location + '尚待人工核对。');
    }
    const record = recordKey(row.record);
    if (!record || !map.records.has(record)) {
      throw Error(location + '的 Record_ID 不在 Dashboard。');
    }
    if (text(row.date).startsWith('#') || text(row.site).startsWith('#')) {
      throw Error(location + '的 Excel 错误值需清空或修正。');
    }
    let date;
    try {
      date = dateValue(row.date);
    } catch {
      throw Error(location + '的日期无效。');
    }
    const site = text(row.site);
    const reservedName = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i;
    if (/[<>:"/\\|?*\x00-\x1f]/.test(site) || site.endsWith('.') || reservedName.test(site)) {
      throw Error(location + '的地点不能用于归档分组。');
    }
    const key = JSON.stringify([record, date, site]);
    if (!seen.has(key)) {
      seen.add(key);
      output.push({token: lookupToken(record, map), record, date, site});
    }
  }
  if (!output.length) throw Error('请至少保留一条已核对的记录。');
  return {
    output,
    skipped,
    duplicates: rows.length - skipped - output.length,
    subjects: new Set(output.map(row => row.record)).size
  };
}
