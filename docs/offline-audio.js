/* Offline audio v86. Large recordings are written as bounded chunks, with metadata
 * committed only after all bytes are received. Existing recordings remain untouched.
 * This file runs in both the page and the service worker. */
(function (root) {
  "use strict";
  const CHUNKS = "uq-audio-chunks-v1", INDEX = "uq-audio-index", LEGACY = "uq-audio";
  const CHUNK_SIZE = 2 * 1024 * 1024;
  const base = () => root.registration?.scope || new URL("./", root.location.href).href;
  const chunkURL = (id, n) => new URL("__uq_audio_chunk__/" + id + "/" + n, base()).href;
  const mediaURL = (key) => new URL("__uq_audio_v86__/?key=" + encodeURIComponent(key), base()).href;
  const metadata = (t) => new Response(JSON.stringify(t), {headers:{"Content-Type":"application/json"}});
  const valid = (t) => t?.storage === "chunks-v1" && /^[a-z0-9-]+$/.test(t.chunkId) &&
    Number.isSafeInteger(t.size) && t.size > 0 && t.chunkCount === Math.ceil(t.size/CHUNK_SIZE);
  async function discard(cache, id, n) {
    for (let i=0;i<n;i++) await cache.delete(chunkURL(id,i)).catch(()=>{});
  }
  async function digest(bytes) {
    if(!root.crypto?.subtle)return null;
    const hash=await root.crypto.subtle.digest("SHA-256",bytes);
    return Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,"0")).join("");
  }
  async function verify(t) {
    if(!valid(t))return false;
    const cache=await caches.open(CHUNKS);
    for(let i=0;i<t.chunkCount;i++){
      const res=await cache.match(chunkURL(t.chunkId,i));if(!res)return false;
      const bytes=new Uint8Array(await res.arrayBuffer());
      if(bytes.length!==Math.min(CHUNK_SIZE,t.size-i*CHUNK_SIZE))return false;
      if(t.hashes?.[i]&&await digest(bytes)!==t.hashes[i])return false;
    }
    return true;
  }
  async function write(key, track, response, onProgress, signal) {
    if (!response.ok || response.status === 206 || !response.body) throw new Error("invalid audio response");
    const mime = response.headers.get("Content-Type") || "audio/mpeg";
    if (/^(text\/|application\/(json|xml|xhtml))/i.test(mime)) throw new Error("invalid media");
    const expected = Number(response.headers.get("Content-Length")) || 0;
    const cache = await caches.open(CHUNKS), index = await caches.open(INDEX);
    const id = Date.now().toString(36) + "-" + (root.crypto?.randomUUID?.() || Math.random().toString(36).slice(2));
    const reader = response.body.getReader();
    let count=0, total=0, used=0, buffer=new Uint8Array(CHUNK_SIZE), progressAt=0;const hashes=[];
    const check=()=>{if(signal?.aborted) throw new DOMException("download interrupted","AbortError");};
    const flush=async()=>{check();const part=used===buffer.length?buffer:buffer.slice(0,used);
      await cache.put(chunkURL(id,count),new Response(part, {headers:{"Content-Type":"application/octet-stream"}}));hashes.push(await digest(part));
      count++;buffer=new Uint8Array(CHUNK_SIZE);used=0;
    };
    try {
      while(true) {
        check();const {done,value}=await reader.read();if(done)break;
        if(!value?.length)continue;
        for(let offset=0;offset<value.length;) {
          const take=Math.min(buffer.length-used,value.length-offset);
          buffer.set(value.subarray(offset,offset+take),used); used+=take;offset+=take;total+=take;
          if(used===buffer.length)await flush();
        }
        if(Date.now()-progressAt>500){progressAt=Date.now();onProgress?.(total,expected);}
      }
      if(used)await flush();
      check();
      if(!total || (expected && !response.headers.get("Content-Encoding") && total!==expected))throw new Error("incomplete audio");
      const saved={...track,u:key,size:total,at:Date.now(),mime,storage:"chunks-v1",chunkId:id,chunkCount:count,hashes};
      // Do not report success until the small authoritative index entry is durable.
      await index.put(key,metadata(saved));
      onProgress?.(total,total);
      return saved;
    } catch(e) {
      await reader.cancel().catch(()=>{});await discard(cache,id,count);throw e;
    } finally {reader.releaseLock();}
  }
  async function remove(t) {
    if(!valid(t))return;
    const cache=await caches.open(CHUNKS);await discard(cache,t.chunkId,t.chunkCount);
  }
  function parseRange(header,size) {
    if(!header)return {start:0,end:size-1,partial:false};
    const m=/^bytes=(\d*)-(\d*)$/i.exec(header.trim());
    if(!m || (!m[1]&&!m[2]))return null;
    let start=m[1]?Number(m[1]):Math.max(0,size-Number(m[2]));
    let end=m[1]&&m[2]?Math.min(size-1,Number(m[2])):size-1;
    if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||start>=size||end<start)return null;
    return {start,end,partial:true};
  }
  function headersFor(mime,size,range) {
    const h=new Headers({"Content-Type":mime||"audio/mpeg","Content-Length":String(range.end-range.start+1),
      "Accept-Ranges":"bytes","Cache-Control":"no-store"});
    if(range.partial)h.set("Content-Range", "bytes "+range.start+"-"+range.end+"/"+size);
    return h;
  }
  function invalidRange(size) {return new Response(null,{status:416,headers:{"Content-Range":"bytes */"+size}});}
  async function serve(request) {
    const key=new URL(request.url).searchParams.get("key");
    if(!key || !/^https?:\/\//i.test(key)) return new Response(null,{status:404});
    const index=await caches.open(INDEX);
    let track=null;
    try{track=await (await index.match(key))?.json();}catch{}
    const reqRange=request.headers.get("Range");
    if(valid(track)) {
      const range=parseRange(reqRange,track.size);if(!range)return invalidRange(track.size);
      const c=await caches.open(CHUNKS);let pos=range.start;
      const stream=new ReadableStream({async pull(ctrl) {
        if(pos>range.end){ctrl.close();return;}
        const n=Math.floor(pos/CHUNK_SIZE),offset=pos%CHUNK_SIZE;
        try {
          const res=await c.match(chunkURL(track.chunkId,n));if(!res)throw new Error("Missing chunk");
          const bytes=new Uint8Array(await res.arrayBuffer());
          if(bytes.length!==Math.min(CHUNK_SIZE,track.size-n*CHUNK_SIZE))throw new Error("Invalid chunk length");
          if(track.hashes?.[n]&&await digest(bytes)!==track.hashes[n])throw new Error("Corrupt chunk checksum");
          const count=Math.min(bytes.length-offset,range.end-pos+1);
          if(count<=0)throw new Error("Corrupt chunk");
          ctrl.enqueue(bytes.subarray(offset,offset+count));pos+=count;
          if(pos>range.end)ctrl.close();
        }catch(e){ctrl.error(e);}
      }});
      return new Response(stream,{status:range.partial?206:200,headers:headersFor(track.mime,track.size,range)});
    }
    // Older versions stored entire files in Cache Storage. Read only the requested
    // range as a stream: never create a massive Blob when listing or playing.
    const old=await (await caches.open(LEGACY)).match(key);
    if(!old)return new Response(null,{status:404});
    const size=Number(old.headers.get("Content-Length"))||Number(track?.size)||0;
    if(!size || !old.body) return old;
    const range=parseRange(reqRange,size);
    if(!range){old.body.cancel().catch(()=>{});return invalidRange(size);}
    const reader=old.body.getReader();let pos=0,remaining=range.end-range.start+1;
    const stream=new ReadableStream({async pull(ctrl){
      try {
        while(remaining>0){
          const {done,value}=await reader.read();
          if(done){if(remaining)ctrl.error(new Error("Incomplete cached recording"));else ctrl.close();return;}
          const offset=Math.max(0,range.start-pos);pos+=value.length;
          if(offset>=value.length)continue;
          const count=Math.min(value.length-offset,remaining);
          ctrl.enqueue(value.subarray(offset,offset+count));remaining-=count;
          if(!remaining){ctrl.close();reader.cancel().catch(()=>{});}return;
        }
      }catch(e){ctrl.error(e);}
    },cancel(){return reader.cancel().catch(()=>{});}});
    return new Response(stream,{status:range.partial?206:200,headers:headersFor(old.headers.get("Content-Type"),size,range)});
  }
  root.UQAudio={CHUNKS,INDEX,LEGACY,CHUNK_SIZE,valid,write,remove,serve,mediaURL,chunkURL,parseRange,metadata,verify,digest};
})(typeof self!=="undefined"?self:globalThis);
