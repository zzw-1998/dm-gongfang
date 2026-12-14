import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createStore} from '../integration/data-root.js';
import {readStepFile} from '../frontend/src/workflow-files.js';
import ExcelJS from 'exceljs';
import {zipSync,unzipSync,strToU8,strFromU8} from 'fflate';

function setup(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'dm-steps-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const software=path.join(root,'app');fs.mkdirSync(software);
  const opts={software,settingsFile:path.join(root,'settings.json'),defaultRoot:path.join(root,'data'),override:''};
  const store=createStore(opts),id=store.addProject('测试项目').createdProjectId;
  return {store,id,opts,act:(name,data)=>store.projectAction(id,name,data)};
}
test('四节点十个步骤，按项目独立记录日期与备注，旧节点按需补齐',t=>{
  const {act,store,id,opts}=setup(t);
  const nodes=act('tasks');assert.deepEqual(nodes.map(n=>n.steps.length),[2,3,3,2]);
  const node=nodes[1],step=node.steps[0];
  act('save-step',{nodeId:node.id,id:step.id,title:step.title,planned:'2025-03-05',actual:'2025-03-06T11:17',note:'人工复核'});
  act('task-dates',{taskId:node.id,planned:'2025-03-07',actual:'',note:'等待项目确认'});
  const reopened=createStore(opts).projectAction(id,'tasks')[1];
  assert.equal(reopened.done,0);assert.equal(reopened.note,'等待项目确认');assert.equal(reopened.steps[0].actual,'2025-03-06T11:17');assert.equal(reopened.steps[0].note,'人工复核');
  act('toggle-step',{nodeId:node.id,id:step.id,done:false});assert.equal(act('tasks')[1].steps[0].actual,'');
  act('toggle-step',{nodeId:node.id,id:step.id,done:true});assert.match(act('tasks')[1].steps[0].actual,/T\d\d:\d\d$/);
  const other=store.addProject('其他项目').createdProjectId;
  assert.throws(()=>store.projectAction(other,'toggle-step',{nodeId:node.id,id:step.id,done:true}),/本项目/);
  store.withDb(db=>{db.prepare('DELETE FROM workflow_steps WHERE node_id=?').run(nodes[0].id);},false);
  act('set-task',{taskId:nodes[0].id,done:true});act('seed-tasks');
  assert.equal(act('tasks')[0].steps.length,0);assert.equal(act('tasks')[1].steps[0].note,'人工复核');
  act('archive');assert.throws(()=>act('save-step',{nodeId:node.id,title:'新步骤'}),/归档/);
});
test('导入预览只读，错误按源行返回，重复跳过且批量原子写入',t=>{
  const {act}=setup(t);
  const rows=[{row:4,node:'临时节点',title:'清点交付文档',planned:'2025-03-01',actual:'2025-03-04',note:'已清点'},
    {row:5,node:'临时节点',title:'清点交付文档',note:'不要覆盖'}, {row:7,node:'临时节点',title:'确认归档',actual:'2025-02-30'}];
  const preview=act('preview-steps',{rows});assert.deepEqual(preview.rows.map(r=>r.status),['add','skip','error']);assert.equal(preview.rows[2].row,7);
  assert.equal(act('tasks').length,4);assert.throws(()=>act('import-steps',{rows}),/第 7 行/);assert.equal(act('tasks').length,4);
  assert.deepEqual(act('import-steps',{rows:rows.slice(0,2)}),{added:1,createdNodes:1,skipped:1});
  assert.deepEqual(act('import-steps',{rows:rows.slice(0,2)}),{added:0,createdNodes:0,skipped:2});
  const node=act('tasks').at(-1);assert.equal(node.steps[0].actual,'2025-03-04');assert.equal(node.steps[0].note,'已清点');
  act('add-task',{title:'临时节点'});
  assert.match(act('preview-steps',{rows:[rows[0]]}).rows[0].reason,/同名项目节点/);
  assert.equal(act('import-steps',{nodeId:node.id,rows:[{row:2,title:'新一步'}]}).added,1);
  const some=[{node:'另一个节点',title:'同名步骤'}];
  act('preview-steps',{rows:some});act('import-steps',{rows:some});assert.equal(act('import-steps',{rows:some}).added,0);
});
test('解析 Excel 多工作表、日期单元格、旧式表头和带引号换行的 CSV',async()=>{
  const w=new ExcelJS.Workbook();w.addWorksheet('封面').addRow(['说明']);
  const s=w.addWorksheet('步骤');s.addRow(['某工作流']);s.addRow(['阶段','任务名称','实际完成时间','完成标准/关键动作']);
  s.addRow(['启动','检查参数',new Date('2025-07-01T10:23:00Z'),'按方案核对']);s.getCell('C3').numFmt='yyyy-mm-dd hh:mm';
  const a=w.addWorksheet('自定义');a.addRow(['项目节点','步骤名称']);a.addRow(['结束','交付']);
  const [one,two]=await readStepFile(new File([await w.xlsx.writeBuffer()],'test.xlsx'));
  assert.equal(one.entries[0].actual,'2025-07-01T10:23');assert.equal(one.entries[0].row,3);assert.equal(one.entries[0].note,'按方案核对');assert.equal(two.name,'自定义');
  const [csv]=await readStepFile(new File(['\uFEFF项目节点,步骤名称,备注\r\n执行,复核,"甲,乙\n换行"\r\n'],'test.csv'));
  assert.equal(csv.entries[0].note,'甲,乙\n换行');
  await assert.rejects(readStepFile(new File(['无关,其他\n1,2'],'test.csv')),/表头/);
});
test('带命名空间前缀的旧工作流 Excel 仍能识别第二行表头',async()=>{
  const book=new ExcelJS.Workbook(),sheet=book.addWorksheet('任务模板');
  sheet.addRow(['任务清单']);sheet.addRow(['阶段','任务名称','备注']);sheet.addRow(['试验阶段','测试步骤','合成数据']);
  const parts=unzipSync(new Uint8Array(await book.xlsx.writeBuffer()));
  for(const name of ['xl/workbook.xml','xl/worksheets/sheet1.xml']){
    parts[name]=strToU8(strFromU8(parts[name]).replace(/<(\/?)([\w.-]+)(?=[\s/>])/g,'<$1x:$2').replace('xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"','xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'));
  }
  const sheets=await readStepFile(new File([zipSync(parts)],'workflow.xlsx'));
  assert.equal(sheets[0].entries[0].row,3);assert.equal(sheets[0].entries[0].title,'测试步骤');
});
