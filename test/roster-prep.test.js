import test from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import {unzipSync,strFromU8} from 'fflate';
import {readRosterBook,standardRoster} from '../frontend/src/roster-xlsx.js';
import {legacyDashboard,suggest,analyzeSheet,finishRows,dateValue} from '../frontend/src/roster-match.js';

const headers=['Record_ID','Study_ID','Study_ID2'];
const dashRows=[headers,[701,'DEMO-A01','ALT-A'],[702,'DEMO-B02','ALT-B'],[703,'DEMO-C03','ALT-C']];
async function workbook(rows,customize=()=>{}){
  const book=new ExcelJS.Workbook(),s=book.addWorksheet('Test & 1');
  s.addRows(rows);customize(s,book);return new Uint8Array(await book.xlsx.writeBuffer());
}
const dashboard=async(rows=dashRows)=>legacyDashboard(readRosterBook(await workbook(rows),{dashboardOnly:true}));
const map=await dashboard();
async function roster(rows,customize){
  const [s]=readRosterBook(await workbook(rows,customize));
  return analyzeSheet(s,suggest(s,map),map).map(r=>({...r,where:s.name}));
}

test('headerless numeric column plus names; header shift, spacer rows and misspelled alias',async()=>{
  const a=await roster([[701,'示例甲'],[702,'示例乙']]);assert.deepEqual(a.map(r=>[r.record,r.issues]),[['701',[]],['702',[]]]);
  const b=await roster([['示例名单'],[],[null,'Stduy ID',null,'预约日期'],[null,'ALT-B',null,20261208]]);
  assert.deepEqual([b[0].n,b[0].record,b[0].date],[4,'702','20261208']);
});

test('record lookup errors can use a second ID; unresolved and conflicting rows have explicit decisions',async()=>{
  const a=await roster([['Study ID','Record ID','地点'],['DEMO-A01',{error:'#N/A'},'甲院区'],[],[null,{error:'#N/A'}],['ALT-A',702],['UNKNOWN',null]]);
  assert.deepEqual(a.map(r=>r.n),[2,4,5,6]);assert.deepEqual([a[0].record,a[0].issues,a[0].site],['701',[],'甲院区']);
  assert.match(a[1].ids,/#N\/A/);assert.ok(a[2].issues.includes('同一行指向不同 Record_ID'));
  assert.throws(()=>finishRows(a,map),/第 4 行/);
  a[1].skip=true;a[2].record='702';a[2].confirmed=true;a[3].record='999';a[3].confirmed=true;
  assert.throws(()=>finishRows(a,map),/第 6 行/);a[3].skip=true;
  assert.deepEqual(finishRows(a,map).output.map(r=>r.record),['701','702']);
});

test('unnamed site, empty site column, note-only grouping and truly blank dates',async()=>{
  const a=await roster([['Study ID','预约日期'],['ALT-A',20261209,'乙院区'],['ALT-B',20261209,'乙院区'],['ALT-C',null,'单独一个文件给我']]);
  assert.deepEqual(a.map(r=>[r.site,r.date]),[['乙院区','20261209'],['乙院区','20261209'],['','']]);assert.match(a[2].notes,/单独/);
  const b=await roster([['Study ID','预约日期'],['ALT-A',20261210],['ALT-B',20261210]]);assert.deepEqual(b.map(r=>r.site),['','']);
});

test('hidden rows, true merges, repeated header and header-like data retain physical positions',async()=>{
  const a=await roster([['Study ID','日期','地点'],['ALT-A',20261210,'模拟中心'],['ALT-B'],['ALT-C'],['Study ID','日期','地点'],['Study ID',20261211,'模拟中心']],s=>{
    s.mergeCells('B2:B3');s.getRow(3).hidden=true;
  });
  assert.deepEqual(a.map(r=>[r.n,r.date]),[[2,'20261210'],[3,'20261210'],[4,''],[6,'20261211']]);
  assert.equal(a[1].site,'');assert.ok(a[1].issues.includes('源行已隐藏'));assert.equal(a[3].record,'');
});

test('multiple visible sheets stay separate, hidden sheets excluded, Dashboard uses first sheet',async()=>{
  const bytes=await workbook([['说明']],(_,w)=>{w.addWorksheet('隐藏').state='hidden';w.addWorksheet('名单一').addRows([['Study ID'],['ALT-A']]);w.addWorksheet('名单二').addRows([['Record ID'],[702]]);});
  const sheets=readRosterBook(bytes);assert.deepEqual(sheets.map(s=>s.name),['Test & 1','名单一','名单二']);assert.deepEqual(sheets.map(s=>suggest(s,map).plausible),[false,true,true]);
  assert.throws(()=>legacyDashboard(readRosterBook(bytes,{dashboardOnly:true})),/第一张表/);
});

test('serial-number and age columns cannot supply an ID; an operator can explicitly remap an uncertain column',async()=>{
  const [s]=readRosterBook(await workbook([['序号','年龄','错写字段'],[701,702,'ALT-C'],[702,701,'ALT-A']]));
  const layout=suggest(s,map);assert.deepEqual(layout.fields,{id:2});
  const rows=analyzeSheet(s,layout,map);assert.deepEqual(rows.map(r=>r.record),['703','701']);
  assert.throws(()=>analyzeSheet(s,{header:1,fields:{id:2,study:2}},map),/同一列/);
  assert.throws(()=>analyzeSheet(s,{header:1,fields:{}},map),/ID 列/);
});

test('cached formulas, missing formula caches, 1904 dates and literal exports',async()=>{
  const a=await roster([['Record ID','日期','地点'],[{formula:'1+700',result:701},new Date(Date.UTC(2026,11,7)),{richText:[{text:'A '},{text:'& B'}]}],[{formula:'1+701'}]],(_,w)=>{w.properties.date1904=true;});
  assert.deepEqual([a[0].record,a[0].date,a[0].site],['701','20261207','A & B']);assert.match(a[1].ids,/#无缓存/);
  assert.equal(dateValue('2026年12月8日'),'20261208');assert.throws(()=>dateValue('20260230'),/无效/);
  const out=finishRows([{...a[0],site:'=1+2 & A'}, {...a[0],site:'=1+2 & A'},{...a[1],skip:true}],map);
  assert.equal(out.skipped,1);assert.equal(out.duplicates,1);assert.equal(out.subjects,1);
  const bytes=standardRoster(out.output),check=new ExcelJS.Workbook();await check.xlsx.load(bytes);
  assert.deepEqual(check.worksheets[0].getRow(1).values.slice(1),['受试者ID','预约日期','地点','Record_ID']);
  assert.deepEqual(check.worksheets[0].getRow(2).values.slice(1),['701','20261207','=1+2 & A','701']);
  const parts=unzipSync(bytes);assert.doesNotMatch(strFromU8(parts['xl/worksheets/sheet1.xml']),/<f[\s>]/);
});

test('numeric study aliases cannot shadow the intended record in the legacy reader',async()=>{
  const m=await dashboard([headers,[701,'DEMO-A',null],[702,'00701','DEMO-B']]);
  const item={where:'名单',n:2,record:'701',issues:[]};
  assert.equal(finishRows([item],m).output[0].token,'DEMO-A');
  const m2=await dashboard([headers,[701,null,null],[702,'00701','DEMO-B']]);
  assert.throws(()=>finishRows([item],m2),/重名/);
  await assert.rejects(dashboard([headers,[701,'A-1',null],[702,'A1',null]]),/多条记录/);
});

test('an unnamed possible second ID that contradicts the first requires a mapping decision',async()=>{
  const [sheet]=readRosterBook(await workbook([['Study ID'],['ALT-A',702],['ALT-B',701]]));
  const layout=suggest(sheet,map);
  assert.deepEqual(layout.problems,['record']);
  layout.fields.record=1;
  assert.ok(analyzeSheet(sheet,layout,map).every(r=>!r.record&&r.issues.includes('同一行指向不同 Record_ID')));
});

test('edits require fresh confirmation; grouping errors and unknown records cannot be exported',async()=>{
  const row={where:'示例',n:4,record:'701',issues:[],edited:true,site:'模拟中心'};
  assert.throws(()=>finishRows([row],map),/第 4 行/);
  assert.throws(()=>finishRows([{...row,confirmed:true,date:'#REF!'}],map),/Excel 错误/);
  assert.throws(()=>finishRows([{...row,confirmed:true,site:'A/B'}],map),/地点/);
  assert.throws(()=>finishRows([{...row,confirmed:true,record:999}],map),/不在 Dashboard/);
});

test('short site aliases come from the caller and are not built in',async()=>{
  const rows=[['Study ID','预约日期'],['ALT-A',20261209,'模拟简称A'],['ALT-B',20261209,'模拟简称A']];
  const [sheet]=readRosterBook(await workbook(rows));
  assert.equal(suggest(sheet,map).fields.site,undefined);
  assert.equal(suggest(sheet,map,undefined,[]).fields.site,undefined);
  const layout=suggest(sheet,map,undefined,['模拟简称A']);
  assert.equal(layout.fields.site,2);
  assert.deepEqual(analyzeSheet(sheet,layout,map).map(r=>r.site),['模拟简称A','模拟简称A']);
  const [plain]=readRosterBook(await workbook([['Study ID','预约日期'],['ALT-A',20261209,'甲乙'],['ALT-B',20261209,'甲乙']]));
  assert.equal(suggest(plain,map).fields.site,undefined);
  const [suffix]=readRosterBook(await workbook([['Study ID','预约日期'],['ALT-A',20261209,'甲院区'],['ALT-B',20261209,'乙院区']]));
  assert.equal(suggest(suffix,map).fields.site,2);
});
