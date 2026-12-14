import http from 'node:http';
import https from 'node:https';
import tls from 'node:tls';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';

export function proxyAddress(value){
  if(!value)return '';
  let proxy;
  try{proxy=new URL(value);}catch{throw Error('请输入本机 HTTP 代理地址和端口。');}
  if(proxy.protocol!=='http:'||!['127.0.0.1','localhost','[::1]'].includes(proxy.hostname)||proxy.username||proxy.password||proxy.pathname!=='/'||proxy.search||proxy.hash)
    throw Error('代理须为回环 HTTP 地址，例如 http://127.0.0.1:端口。');
  return proxy.origin;
}
export function parseSystemProxy(enabled,target){
  if(!/\bProxyEnable\s+REG_DWORD\s+0x1\b/i.test(enabled))return '';
  const address=/\bProxyServer\s+REG_SZ\s+([^\r\n]+)/i.exec(target)?.[1]?.trim()||'';
  const options=address.includes('=')?['https','http'].map(s=>address.split(';').find(t=>t.trim().toLowerCase().startsWith(s+'='))?.split('=').slice(1).join('=')): [address];
  for(const v of options){if(!v)continue;try{return proxyAddress(v.includes('://')?v:'http://'+v);}catch{/* A proxy candidate must satisfy the connection policy. */}}
  return '';
}
export async function systemProxyCandidate(){
  if(process.platform!=='win32')return {address:''};
  const read=promisify(execFile),key='HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings';
  try{
    const data=await Promise.all(['ProxyEnable','ProxyServer'].map(v=>read('reg.exe',['query',key,'/v',v],{windowsHide:true,timeout:3000,maxBuffer:16384})));
    return {address:parseSystemProxy(data[0].stdout,data[1].stdout)};
  }catch{return {address:''};}
}
export async function tunnelFetch(target,options,address){
  const url=new URL(target),proxy=new URL(proxyAddress(address));
  if(url.protocol!=='https:')throw Error('代理目标须为 HTTPS。');
  const authority=url.hostname+':'+(url.port||443);
  const agent=new https.Agent({keepAlive:false});
  agent.createConnection=(_opts,callback)=>{
    const connect=http.request(proxy,{method:'CONNECT',path:authority,headers:{Host:authority},agent:false,signal:options.signal});
    connect.once('error',e=>callback(e));
    connect.once('connect',(res,socket,head)=>{
      if(res.statusCode!==200||head.length){socket.destroy();return callback(Error('CONNECT refused'));}
      const secure=tls.connect({socket,servername:url.hostname,rejectUnauthorized:true});
      const abort=()=>secure.destroy(Error('Timeout'));
      options.signal?.addEventListener('abort',abort,{once:true});
      secure.once('close',()=>options.signal?.removeEventListener('abort',abort));
      const failed=e=>callback(e);
      secure.once('error',failed);
      secure.once('secureConnect',()=>{secure.removeListener('error',failed);callback(null,secure);});
    });connect.end();
  };
  try{return await new Promise((resolve,reject)=>{
    const req=https.request(url,{agent,method:options.method||'GET',headers:options.headers,signal:options.signal},res=>{
      const chunks=[];let size=0;res.on('error',reject);
      res.on('data',chunk=>{size+=chunk.length;if(size>8*1024*1024)res.destroy(Error('Response too large'));else chunks.push(chunk);});
      res.on('end',()=>resolve(new Response(Buffer.concat(chunks),{status:res.statusCode})));
    });req.on('error',reject);req.end(options.body);
  });}finally{agent.destroy();}
}
