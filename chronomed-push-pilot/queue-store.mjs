import {createCipheriv,createDecipheriv,randomBytes} from 'node:crypto';
import {closeSync,fsyncSync,openSync,readFileSync,renameSync,unlinkSync,writeFileSync} from 'node:fs';
import {isAbsolute} from 'node:path';

// One writer process only. The operator must place this file on a persistent volume.
export function fileQueue(path,keyHex) {
  if(!isAbsolute(path)||!/^[0-9a-f]{64}$/i.test(keyHex))throw Error('Use an absolute queue file and a 32-byte hex key.');
  const key=Buffer.from(keyHex,'hex'), magic=Buffer.from('CMQ1');
  return {
    load(){
      let bytes;
      try{bytes=readFileSync(path);}catch(err){if(err.code==='ENOENT')return new Map();throw err;}
      if(bytes.length<33||!bytes.subarray(0,4).equals(magic))throw Error('Invalid queue snapshot.');
      const cipher=createDecipheriv('aes-256-gcm',key,bytes.subarray(4,16));
      cipher.setAAD(magic);cipher.setAuthTag(bytes.subarray(16,32));
      const entries=JSON.parse(Buffer.concat([cipher.update(bytes.subarray(32)),cipher.final()]));
      return new Map(entries);
    },
    save(jobs){
      const nonce=randomBytes(12), cipher=createCipheriv('aes-256-gcm',key,nonce);
      cipher.setAAD(magic);
      const data=Buffer.concat([cipher.update(JSON.stringify([...jobs])),cipher.final()]);
      const temp=path+'.'+randomBytes(8).toString('hex')+'.tmp';
      let fd;
      try{
        fd=openSync(temp,'wx',0o600);
        writeFileSync(fd,Buffer.concat([magic,nonce,cipher.getAuthTag(),data]));
        fsyncSync(fd);closeSync(fd);fd=undefined;
        renameSync(temp,path);
      }finally{
        if(fd!==undefined)closeSync(fd);
        try{unlinkSync(temp);}catch(err){if(err.code!=='ENOENT')throw err;}
      }
    }
  };
}
