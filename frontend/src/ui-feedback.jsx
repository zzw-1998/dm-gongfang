import React,{createContext,useContext,useEffect,useRef,useState} from 'react';
import {Icon} from './icon.jsx';

const FeedbackContext=createContext(null);
export function useUiFeedback(){
  const value=useContext(FeedbackContext);
  if(!value)throw Error('界面反馈尚未就绪。');
  return value;
}
function assignFiles(input,list){
  if(!input)return;
  const bag=new DataTransfer();
  for(const file of list)bag.items.add(file);
  input.files=bag.files;
}
export function FileDropField({label,hint='拖放到此处，或点击选择',accept,multiple=false,directory=false,name,required=false,disabled=false,onFiles}){
  const box=useRef(null);
  const [names,setNames]=useState([]);
  function apply(list){
    const files=[...(list||[])];
    assignFiles(box.current?.querySelector('input[type=file]'),files);
    setNames(files.map(file=>file.name));
    onFiles?.(multiple||directory?files:files[0]||null);
  }
  return <label className={'dropzone'+(disabled?' is-disabled':'')} ref={box} onDragOver={e=>{e.preventDefault();e.dataTransfer.dropEffect='copy';}} onDrop={e=>{e.preventDefault();if(!disabled)apply(e.dataTransfer.files);}}>
    <span className="quiet-mark"><Icon name="upload" size={20}/></span><strong>{label}</strong><small>{hint}</small>
    <input type="file" name={name} accept={accept} multiple={multiple||directory||undefined} required={required} disabled={disabled} {...(directory?{webkitdirectory:''}:{})} onChange={e=>apply(e.target.files)}/>
    {!!names.length&&<span className="file-pills">{names.slice(0,3).map(item=><em key={item}>{item}</em>)}{names.length>3&&<em>共 {names.length} 个</em>}</span>}
  </label>;
}
export function UiFeedbackProvider({children}){
  const [toasts,setToasts]=useState([]);
  const [dialog,setDialog]=useState(null);
  const field=useRef(null),sheet=useRef(null),serial=useRef(0);
  useEffect(()=>{if(!dialog)return;sheet.current?.showModal();field.current?.focus();},[dialog]);
  function toast(message,kind='ok'){
    const key=++serial.current;
    setToasts(list=>[...list,{key,message,kind}]);
    setTimeout(()=>setToasts(list=>list.filter(item=>item.key!==key)),3400);
  }
  function open(spec){return new Promise(resolve=>setDialog({...spec,resolve}));}
  function finish(result){dialog?.resolve(result);setDialog(null);}
  const confirm=spec=>open({...spec,mode:'confirm'});
  const prompt=spec=>open({...spec,mode:'prompt'});
  return <FeedbackContext.Provider value={{toast,confirm,prompt}}>
    {children}
    <div className="toast-stack" aria-live="polite">{toasts.map(item=><p key={item.key} role="status" className={'toast toast-'+item.kind}>{item.message}</p>)}</div>
    {dialog&&<dialog className="ui-sheet" ref={sheet} onCancel={e=>{e.preventDefault();finish(dialog.mode==='prompt'?null:false);}} aria-labelledby="ui-sheet-title">
      <form onSubmit={e=>{e.preventDefault();finish(dialog.mode==='prompt'?field.current.value:true);}}>
        <h2 id="ui-sheet-title">{dialog.title}</h2>
        {dialog.message&&<p>{dialog.message}</p>}
        {dialog.mode==='prompt'&&<label>{dialog.label||'请输入'}<input ref={field} defaultValue={dialog.defaultValue||''} required autoFocus/></label>}
        <div className="dialog-actions">
          <button type="button" className="button secondary" onClick={()=>finish(dialog.mode==='prompt'?null:false)}>取消</button>
          <button className={'button '+(dialog.danger?'danger':'primary')}>{dialog.confirmText||(dialog.mode==='prompt'?'确定':'继续')}</button>
        </div>
      </form>
    </dialog>}
  </FeedbackContext.Provider>;
}
