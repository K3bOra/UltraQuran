const assert = require('node:assert/strict');
const path = require('node:path');
global.location = new URL('https://test.invalid/UltraQuran/');
const maps = new Map();
global.caches = {
  async open(name) {
    if(!maps.has(name)) maps.set(name,new Map());
    const m=maps.get(name);
    const key=k=>typeof k==='string'?new URL(k,location).href:k.url;
    return {async put(k,r){m.set(key(k),r.clone())},async match(k){return m.get(key(k))?.clone()},async delete(k){return m.delete(key(k))},async keys(){return Array.from(m.keys(),k=>new Request(k))}};
  },
  async keys(){return [...maps.keys()]},async has(n){return maps.has(n)}
};
require(path.resolve(__dirname,'../docs/offline-audio.js'));
(async()=>{
  const U=global.UQAudio;
  const keys=Array.from({length:15},(_,i)=>new URL('audio-'+i+'.mp3',location).href);
  const ts=await Promise.all(keys.map((key,i)=>{
    const b=new Uint8Array(i===0?U.CHUNK_SIZE+300:500+i).fill(12+i);
    return U.write(key,{t:'test '+i,s:'reader '+(i%3)},new Response(b,{headers:{'Content-Type':'audio/mpeg','Content-Length':String(b.length)}}));
  }));
  const idx=await caches.open(U.INDEX);
  assert.equal((await idx.keys()).length,15);
  for(const t of ts)assert(await U.verify(t));
  let r=await U.serve(new Request(U.mediaURL(keys[0]),{headers:{Range:'bytes=2097148-2097156'}}));
  assert.equal(r.status,206);assert.deepEqual([...new Uint8Array(await r.arrayBuffer())],Array(9).fill(12));
  r=await U.serve(new Request(U.mediaURL(keys[0]),{headers:{Range:'bytes=999999999-'}}));assert.equal(r.status,416);
  const chunk=await caches.open(U.CHUNKS),k=U.chunkURL(ts[0].chunkId,1),original=await chunk.match(k);
  await chunk.put(k,new Response(new Uint8Array(300)));assert.equal(await U.verify(ts[0]),false);
  await chunk.put(k,original);assert(await U.verify(ts[0]));
  const old=await caches.open(U.LEGACY),oldKey=new URL('legacy.mp3',location).href;
  await old.put(oldKey,new Response(Uint8Array.from([1,2,3,4,5]),{headers:{'Content-Length':'5','Content-Type':'audio/mpeg'}}));
  r=await U.serve(new Request(U.mediaURL(oldKey),{headers:{Range:'bytes=2-3'}}));assert.equal(r.status,206);assert.deepEqual([...new Uint8Array(await r.arrayBuffer())],[3,4]);
  const invalid=new URL('truncated.mp3',location).href;
  await assert.rejects(U.write(invalid,{t:'bad'},new Response(new Uint8Array(100),{headers:{'Content-Length':'101'}})));
  assert.equal(await idx.match(invalid),undefined);
  const cancelled=new URL('cancelled.mp3',location).href,c=new AbortController();c.abort();
  await assert.rejects(U.write(cancelled,{},new Response(new Uint8Array(100)),null,c.signal));assert.equal(await idx.match(cancelled),undefined);
  assert.equal((await idx.keys()).length,15);assert(await old.match(oldKey));
  console.log('PASS: 15 concurrent recordings, cross-chunk seek, legacy seek, checksum corruption, truncation and cancel; no existing entries lost');
})().catch(e=>{console.error(e);process.exitCode=1});
