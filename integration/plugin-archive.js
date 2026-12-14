import fs from 'node:fs';
import path from 'node:path';
import {crc32,inflateRawSync} from 'node:zlib';
import {safeRelative} from './plugin-contract.js';

// The distribution format is a non-encrypted, single-disk ZIP (stored or deflated).
// Only a newly created private staging directory is written; the caller verifies
// the package against its external trust anchor before installation.
export const maxArchiveBytes=256*1024*1024;
export function archiveEntries(bytes,{maxExpanded=512*1024*1024,maxEntry=128*1024*1024}={}){
  const invalid=()=>{throw Error('ZIP 结构、路径或内容校验失败。');};
  if(!Buffer.isBuffer(bytes)||bytes.length<22||bytes.length>maxArchiveBytes)invalid();
  let end=bytes.length-22;
  while(end>=Math.max(0,bytes.length-65557)){
    if(bytes.readUInt32LE(end)===0x06054b50&&end+22+bytes.readUInt16LE(end+20)===bytes.length)break;
    end--;
  }
  if(end<Math.max(0,bytes.length-65557)||bytes.readUInt32LE(end+4)!==0)invalid();
  const count=bytes.readUInt16LE(end+10),central=bytes.readUInt32LE(end+16);
  if(!count||count>4096||bytes.readUInt16LE(end+8)!==count||central+bytes.readUInt32LE(end+12)!==end)invalid();
  let pos=central,total=0;
  const files=[],paths=new Set(),decoder=new TextDecoder('utf-8',{fatal:true});
  for(let i=0;i<count;i++){
    if(pos+46>end||bytes.readUInt32LE(pos)!==0x02014b50)invalid();
    const flags=bytes.readUInt16LE(pos+8),method=bytes.readUInt16LE(pos+10),crc=bytes.readUInt32LE(pos+16);
    const packed=bytes.readUInt32LE(pos+20),size=bytes.readUInt32LE(pos+24),nameBytes=bytes.readUInt16LE(pos+28);
    const offset=bytes.readUInt32LE(pos+42),attributes=bytes.readUInt32LE(pos+38);
    const next=pos+46+nameBytes+bytes.readUInt16LE(pos+30)+bytes.readUInt16LE(pos+32);
    if(next>end||(flags&1)||![0,8].includes(method)||size>maxEntry||(attributes>>>28)===10||(attributes&0x400))invalid();
    const raw=decoder.decode(bytes.subarray(pos+46,pos+46+nameBytes));
    const directory=raw.endsWith('/'),name=directory?raw.slice(0,-1):raw;
    if(!safeRelative(name)||paths.has(name.toLowerCase()))invalid();paths.add(name.toLowerCase());
    if(offset+30>central||bytes.readUInt32LE(offset)!==0x04034b50)invalid();
    const localNameEnd=offset+30+bytes.readUInt16LE(offset+26),start=localNameEnd+bytes.readUInt16LE(offset+28);
    if(start+packed>central||decoder.decode(bytes.subarray(offset+30,localNameEnd))!==raw||bytes.readUInt16LE(offset+8)!==method)invalid();
    total+=size;if(total>maxExpanded)invalid();
    if(!directory)files.push({name,method,start,packed,size,crc});
    pos=next;
  }
  if(pos!==end||!files.length)invalid();
  function read(f){
    const input=bytes.subarray(f.start,f.start+f.packed);
    const content=f.method===0?input:inflateRawSync(input,{maxOutputLength:f.size+1});
    if(content.length!==f.size||crc32(content)!==f.crc)invalid();
    return content;
  }
  return new Map(files.map(f=>[f.name,()=>read(f)]));
}
export function extractPlugin(bytes,destination){
  const files=archiveEntries(bytes);
  const invalid=()=>{throw Error('组件 ZIP 根目录无效。');};
  if(fs.readdirSync(destination).length)throw Error('组件暂存目录须为空。');
  for(const [name,read] of files){
    const dest=path.join(destination,name);
    fs.mkdirSync(path.dirname(dest),{recursive:true});fs.writeFileSync(dest,read(),{flag:'wx'});
  }
  if(fs.existsSync(path.join(destination,'plugin.json'))||fs.existsSync(path.join(destination,'bundle.json')))return destination;
  const roots=fs.readdirSync(destination,{withFileTypes:true});
  if(roots.length!==1||!roots[0].isDirectory())invalid();
  return path.join(destination,roots[0].name);
}
