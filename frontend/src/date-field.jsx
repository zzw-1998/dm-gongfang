import React,{useEffect,useId,useRef,useState} from 'react';

const iso=d=>[String(d.getFullYear()).padStart(4,'0'),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
function parse(value){
  const s=String(value??'').normalize('NFKC').trim().replace(/年|月/g,'-').replace(/日$/,'');
  if(!s)return '';
  const m=s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/)||s.match(/^(\d{4})(\d{2})(\d{2})$/);
  if(!m)return null;
  const d=new Date(+m[1],+m[2]-1,+m[3]);
  return d.getFullYear()===+m[1]&&d.getMonth()===+m[2]-1&&d.getDate()===+m[3]?iso(d):null;
}
export function DateField({label,value='',onChange,required=false,max}){
  const id=useId(),wrap=useRef(null),input=useRef(null);
  const today=iso(new Date());
  const [draft,setDraft]=useState(value),[open,setOpen]=useState(false),[align,setAlign]=useState(false);
  const [month,setMonth]=useState(()=>new Date(today+'T12:00'));
  useEffect(()=>{
    if(document.activeElement===input.current)return;
    setDraft(value||'');
    const day=parse(value);
    input.current?.setCustomValidity(day===null||max&&day>max?'请核对日期。':'');
  },[value,max]);
  function change(raw){
    const day=parse(raw);
    const valid=day!==null&&(!max||!day||day<=max);
    input.current.setCustomValidity(valid?'':max&&day&&day>max?'日期不能晚于 '+max:'请输入有效日期，例如 2026-12-01。');
    setDraft(raw);onChange(day??raw);
  }
  function show(){
    setMonth(new Date((parse(draft)||today)+'T12:00'));
    setAlign(wrap.current.getBoundingClientRect().left+270>window.innerWidth-8);
    setOpen(true);
  }
  function choose(day){change(day);input.current.focus();setDraft(day);setOpen(false);}
  useEffect(()=>{
    if(!open)return;
    const outside=e=>{if(!wrap.current?.contains(e.target))setOpen(false);};
    document.addEventListener('pointerdown',outside);document.addEventListener('focusin',outside);
    return ()=>{document.removeEventListener('pointerdown',outside);document.removeEventListener('focusin',outside);};
  },[open]);
  const y=month.getFullYear(),m=month.getMonth(),offset=(new Date(y,m,1).getDay()+6)%7;
  return <div className="date-field" ref={wrap} onKeyDown={e=>{if(e.key==='Escape'&&open){e.preventDefault();e.stopPropagation();input.current.focus();setOpen(false);}}}>
    <label htmlFor={id}>{label}</label><input id={id} ref={input} type="text" required={required} value={draft} autoComplete="off" placeholder="YYYY-MM-DD"
      aria-expanded={open} aria-controls={open?id+'-calendar':undefined} aria-haspopup="dialog"
      onFocus={show} onClick={()=>{if(!open)show();}} onChange={e=>change(e.target.value)}
      onBlur={()=>{const v=parse(draft);if(v!==null)setDraft(v);}}
      onKeyDown={e=>{if(e.key==='ArrowDown'){e.preventDefault();if(!open)show();requestAnimationFrame(()=>(wrap.current?.querySelector('button[data-current]:not(:disabled)')||wrap.current?.querySelector('.calendar-grid button:not(:disabled)'))?.focus());}
        if(e.key==='Enter'&&open){e.preventDefault();if(input.current.reportValidity()){setDraft(parse(draft));setOpen(false);}}}}/>
    {open&&<div role="dialog" aria-label={label+'日历'} className={'calendar-popup'+(align?' align-end':'')} id={id+'-calendar'}>
      <div className="calendar-nav"><button type="button" aria-label="上一年" onClick={()=>setMonth(new Date(y-1,m,1))}>«</button><button type="button" aria-label="上一月" onClick={()=>setMonth(new Date(y,m-1,1))}>‹</button><strong aria-live="polite">{y} 年 {m+1} 月</strong><button type="button" aria-label="下一月" onClick={()=>setMonth(new Date(y,m+1,1))}>›</button><button type="button" aria-label="下一年" onClick={()=>setMonth(new Date(y+1,m,1))}>»</button></div>
      <div className="calendar-grid">{[...'一二三四五六日'].map(w=><small key={w}>{w}</small>)}{Array.from({length:42},(_,i)=>{
        const d=new Date(y,m,i-offset+1),day=iso(d);
        return <button type="button" key={day} aria-label={day} aria-pressed={day===parse(draft)} disabled={!!max&&day>max} data-current={day===(parse(draft)||today)||undefined}
          className={d.getMonth()!==m?'adjacent':day===today?'today':''} onClick={()=>choose(day)}>{d.getDate()}</button>;
      })}</div><div className="calendar-foot"><button type="button" onClick={()=>choose(today)} disabled={!!max&&today>max}>今天</button><button type="button" onClick={()=>choose('')}>清空</button></div>
    </div>}
  </div>;
}
