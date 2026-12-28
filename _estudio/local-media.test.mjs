import test from 'node:test';
import assert from 'node:assert/strict';
import { startLocal } from './local.mjs';

test('local demo video: correct metadata, range streaming and allowlist',async t=>{
 const {server,url}=await startLocal({port:0,stateFile:':memory:'});
 t.after(()=>new Promise(r=>server.close(r)));
 const src=url+'/demo-media/consulta-objetivos.mp4';
 const full=await fetch(src), bytes=new Uint8Array(await full.arrayBuffer());
 assert.equal(full.status,200);assert.equal(full.headers.get('content-type'),'video/mp4');
 assert.equal(full.headers.get('accept-ranges'),'bytes');
 assert.equal(full.headers.get('cache-control'),'no-store');
 assert.equal(new TextDecoder().decode(bytes.slice(4,8)),'ftyp');
 const first=await fetch(src,{headers:{Range:'bytes=0-1'}});
 assert.equal(first.status,206);
 assert.equal(first.headers.get('content-range'),'bytes 0-1/'+bytes.length);
 assert.deepEqual(new Uint8Array(await first.arrayBuffer()),bytes.slice(0,2));
 const last=await fetch(src,{headers:{Range:'bytes=-12'}});
 assert.equal(last.status,206);assert.deepEqual(new Uint8Array(await last.arrayBuffer()),bytes.slice(-12));
 const head=await fetch(src,{method:'HEAD',headers:{Range:'bytes=0-23'}});
 assert.equal(head.status,206);assert.equal(head.headers.get('content-length'),'24');
 assert.equal(await head.text(),'');
 for(const range of ['bytes='+bytes.length+'-','bytes=-0','bytes=99-0','bytes=1-2,4-5','bytes=-']){
   const invalid=await fetch(src,{headers:{Range:range}});
   assert.equal(invalid.status,416);assert.equal(invalid.headers.get('content-range'),'bytes */'+bytes.length);
 }
 assert.equal((await fetch(url+'/demo-media/not-allowed.mp4')).status,404);
 const second=await fetch(url+'/demo-media/privacidad-fotos.mp4');
 assert.equal(second.status,200);assert.notDeepEqual(new Uint8Array(await second.arrayBuffer()),bytes);
});
