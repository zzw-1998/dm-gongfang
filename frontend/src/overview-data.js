export function projectLabel(p){return p?.short_name||p?.code||(p?'未设简称 · '+p.id.slice(0,6):'');}

export function milestoneStatus(node){
  const completed=node.steps.filter(step=>step.actual).length,total=node.steps.length;
  if(!total)return node.done?'已确认完成':'待完成';
  const progress=completed+'/'+total+' 已完成';
  return node.done?progress+' · 已确认':completed===total?progress+' · 待确认':progress;
}

function dateNumber(date){
  if(!date)return NaN;
  const d=date.slice(0,10).split('-').map(Number);
  return Date.UTC(d[0],d[1]-1,d[2])/86400000;
}
export function overviewRows(projects,details,today){
  const alerts=[],events=[],last=new Map(),enrollment=[];
  for(const p of projects){
    const project=projectLabel(p),base='#projects/'+p.id,part=details[p.id]||{};
    function event(at,title,detail,url=base){
      if(!at)return;
      const time=new Date(at.length===10?at+'T00:00:00':at).getTime();
      if(!Number.isFinite(time))return;
      last.set(p.id,Math.max(last.get(p.id)||0,time));
      events.push({project,at,time,title,detail,url});
    }
    function alert(title,detail,tag,rank,url,urgency='normal'){alerts.push({project,title,detail,tag,rank,url,urgency});}
    function due(day,title,detail,url){
      const days=dateNumber(day)-dateNumber(today);
      if(!Number.isFinite(days)||days>7)return;
      alert(title,detail,days<0?'已逾期':days===0?'今天':days+' 天后',days,url,days<0?'late':days===0?'soon':'normal');
    }
    event(p.created_at,'建立项目','');
    for(const node of part.tasks||[]){
      const url=base+'/milestones/'+node.id;
      if(node.done){event(node.actual,'完成里程碑',node.title,url);continue;}
      if(node.steps.length&&node.steps.every(s=>s.actual))alert('确认'+node.title+'里程碑',milestoneStatus(node),'待确认',8,url);
      else due(node.planned,node.title,'里程碑计划日期 '+node.planned,url);
      for(const step of node.steps){
        if(step.actual)event(step.actual,'完成任务',step.title,url);
        else{
          due(step.planned,step.title,node.title+' · 二级任务',url);
          for(const c of step.children||[])if(!c.actual)due(c.planned,c.title,step.title+' · 小步骤',url);
        }
      }
    }
    const ledger=part.ledger;
    if(ledger){
      for(const c of ledger.contracts){
        const days=dateNumber(c.end)-dateNumber(today);
        if(days>=0&&days<=7)alert('合同即将到期',c.name,days===0?'今天':days+' 天后',days,base+'/finance','soon');
      }
      for(const inv of ledger.invoices){
        const name=ledger.contracts.find(c=>c.id===inv.contract_id)?.name||'合同';
        if(!inv.issued)due(inv.plan_date,'核对开票计划',name,base+'/finance');
        event(inv.issued,'已开票',name,base+'/finance');
        event(inv.received,'已到账',name,base+'/finance');
      }
      for(const c of ledger.centers)event(c.as_of,'入组统计',c.center+' · 累计 '+c.enrolled+' 人',base+'/enrollment');
    }
    if(p.enrolled==null)alert('登记入组人数','尚无中心累计数','待登记',9,base+'/enrollment');
    enrollment.push({id:p.id,project,enrolled:p.enrolled,target:ledger?.summary.target??null,url:base+'/enrollment'});
    for(const f of part.workspace?.files||[]){
      const v=f.versions[0];if(v)event(v.at,'登记文件',f.name+' · V'+v.version,base+'/workspace');
    }
  }
  alerts.sort((a,b)=>a.rank-b.rank);events.sort((a,b)=>b.time-a.time);
  const recent=[...projects].sort((a,b)=>(last.get(b.id)||0)-(last.get(a.id)||0));
  return {alerts,events,recent,enrollment,overdue:alerts.filter(a=>a.urgency==='late').length};
}
