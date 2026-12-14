import test from 'node:test';
import assert from 'node:assert/strict';
import {milestoneStatus,overviewRows} from '../frontend/src/overview-data.js';

test('概览保留零入组、待登记和真实进度，待办定位至相应里程碑或台账',()=>{
  const projects=[{id:'p',name:'模拟',created_at:'2026-01-01',enrolled:0},{id:'q',name:'第二项目',created_at:'2026-01-02',enrolled:null}];
  const node={id:'m',title:'启动',done:0,steps:[{title:'检查',planned:'2026-01-03',actual:''}]};
  const confirm={id:'n',title:'准备',done:0,steps:[{title:'整理',actual:'2026-01-04'}]};
  const details={p:{tasks:[node,confirm],ledger:{summary:{target:10},contracts:[{id:'c',name:'合同',end:'2026-02-01'}],invoices:[{contract_id:'c',plan_date:'2026-01-05',issued:''}],centers:[]},
    workspace:{files:[{name:'表单.docx',versions:[{version:2,at:'2026-01-05T12:00:00Z'}]}]}}};
  const {alerts,overdue,enrollment,recent,events}=overviewRows(projects,details,'2026-01-05');
  assert.equal(overdue,1);assert.equal(alerts[0].url,'#projects/p/milestones/m');assert.equal(alerts[0].title,'检查');
  assert(alerts.some(a=>a.tag==='今天'&&a.url.endsWith('/finance')));assert(alerts.some(a=>a.tag==='待确认'&&a.url.endsWith('/milestones/n')));
  assert.equal(alerts.filter(a=>a.tag==='待登记').length,1);assert.equal(enrollment[0].enrolled,0);assert.equal(enrollment[1].enrolled,null);
  assert.equal(recent[0].id,'p');assert.equal(events[0].detail,'表单.docx · V2');assert.equal(milestoneStatus(confirm),'1/1 已完成 · 待确认');
  assert.deepEqual(overviewRows([],{},'2026-01-05').events,[]);
});
