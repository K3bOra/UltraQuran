"""Run against the built shell (python -m http.server in docs) with local synthetic audio bytes.
Does not use real recordings, hit external services, or remove existing downloads."""
from playwright.sync_api import sync_playwright
import os
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.environ.get("CHROMIUM"),args=["--no-sandbox","--autoplay-policy=no-user-gesture-required","--use-fake-device-for-media-stream","--use-fake-ui-for-media-stream"],headless=True)
 ctx=b.new_context(permissions=["microphone"], viewport={"width":390,"height":844})
 page=ctx.new_page(); errors=[]
 page.on("pageerror",lambda e:errors.append(str(e)))
 page.route("**/*",lambda r:r.continue_() if "127.0.0.1:8765" in r.request.url else r.abort())
 page.goto("http://127.0.0.1:8765/#/",wait_until="domcontentloaded")
 page.wait_for_selector(".home",timeout=15000)
 assert "عادل الحضري" in page.locator("#view").inner_text()
 page.wait_for_function("navigator.serviceWorker.controller !== null",timeout=15000)
 # 15 independent chunks plus legacy recording; simulated corruption is detected.
 data=page.evaluate("""async ()=>{
 const base=location.origin+"/test-audio-";let tracks=[];
 for(let i=0;i<15;i++){
   const u=base+i+".mp3";
   const buf=new Uint8Array(i===0?UQAudio.CHUNK_SIZE+300:1000+i);
   buf.fill(i+12);
   const t=await UQAudio.write(u,{u,t:"سورة اختبار "+i,s:"قارئ اختبار "+(i%3)},new Response(buf,{headers:{"Content-Type":"audio/mpeg","Content-Length":String(buf.length)}}));
   tracks.push(t);
 }
 const old=base+"old.mp3"; await (await caches.open("uq-audio")).put(old,new Response(new Uint8Array(75),{headers:{"Content-Type":"audio/mpeg","Content-Length":"75"}}));
 const t=tracks[0],ok=await UQAudio.verify(t);
 const r=await UQAudio.serve(new Request(UQAudio.mediaURL(t.u),{headers:{Range:"bytes=2097148-2097156"}}));
 const bytes=new Uint8Array(await r.arrayBuffer());
 const cache=await caches.open(UQAudio.CHUNKS);
 const key=UQAudio.chunkURL(t.chunkId,1);const res=await cache.match(key);const snapshot=await res.arrayBuffer();
 await cache.put(key,new Response(new Uint8Array(300)));
 const rejected=!(await UQAudio.verify(t));await cache.put(key,new Response(snapshot));
 return {ok,rejected,range:r.status,length:bytes.length,correct:bytes.every(x=>x===12),count:(await (await caches.open(UQAudio.INDEX)).keys()).length};
 }""")
 assert data==dict(ok=True,rejected=True,range=206,length=9,correct=True,count=15),data
 page.reload(wait_until="domcontentloaded");page.wait_for_selector(".home")
 for route,title in [("tools","صحة التطبيق"),("saved/downloads","خيارات التحميل الذكي"),("health","فحص المحفوظات"),("packs","حفظ الحزمة"),("topics/0","الصبر"),("stats","دقيقة استماع"),("practice","ابدأ التسجيل"),("myradio","استماع متتابع")]:
  page.evaluate("(h)=>location.hash='#/'+h",route)
  page.wait_for_function("(value)=>document.querySelector('#view')?.innerText.includes(value)",arg=title,timeout=10000)
  print("PASS",route)
 page.evaluate("location.hash='#/saved'")
 page.wait_for_selector(".saved-reader-card",timeout=15000)
 assert page.locator(".saved-reader-card").count()==4,page.locator(".saved-reader-card").count()
 ctx.set_offline(True)
 page.reload(wait_until="domcontentloaded");page.wait_for_selector(".saved-reader-card",timeout=15000)
 assert page.locator(".saved-reader-card").count()==4
 assert not errors, errors
 print("PASS offline reopen: 15 new recordings + 1 legacy; checksum & cross-chunk range; primary routes")
 ctx.set_offline(False)
 page.evaluate("location.hash='#/health'");page.wait_for_selector("#uq105-check")
 page.click("#uq105-check");page.wait_for_function("document.querySelector('#uq105-health-result').innerText.includes('لم يُحذف')")
 print("PASS",page.locator("#uq105-health-result").inner_text())
 page.evaluate("location.hash='#/practice'");page.wait_for_selector("#uq105-record")
 page.click("#uq105-record");page.wait_for_function("!document.querySelector('#uq105-stop-record').disabled",timeout=10000)
 page.wait_for_timeout(1200);page.click("#uq105-stop-record");page.wait_for_function("!document.querySelector('#uq105-record-player').hidden",timeout=10000)
 page.click("#uq105-record-delete")
 assert page.locator("#uq105-record-player").is_hidden()
 print("PASS local microphone record/stop/delete")
 assert not errors,errors
 # V106: local catalogue is usable without loading remote indices; mock speech callbacks.
 page.evaluate("location.hash='#/search'")
 page.wait_for_selector("#uq-voice-search")
 page.locator("#q").fill("سورة البقرة")
 page.wait_for_selector("#res a[href='#/mushaf/2']")
 page.locator("#q").fill("الشيخ محمد صديق المنشاوي")
 page.wait_for_selector("#res a[href='#/r/112']")
 assert "السور في المصحف" not in page.locator("#res").inner_text()
 page.evaluate("""() => {
   window.SpeechRecognition=class {
     start(){this.onstart?.();setTimeout(()=>{const result=[{transcript:"سورة البقرة"}];result.isFinal=true;this.onresult?.({results:[result]});this.onend?.();},20);}
     stop(){this.onend?.();}abort(){}
   };
 }""")
 page.click("#uq-voice-search")
 page.wait_for_function("document.querySelector('#uq106-voice-status').textContent.includes('سمعت: سورة البقرة')")
 page.wait_for_selector("#res a[href='#/mushaf/2']")
 page.evaluate("""() => {window.SpeechRecognition=class { start(){this.onstart?.();setTimeout(()=>this.onend?.(),20);} stop(){} abort(){} };}""")
 page.click("#uq-voice-search")
 page.wait_for_function("document.querySelector('#uq106-voice-status').textContent.includes('لم يصل نص واضح')")
 assert not errors,errors
 print("PASS V106 voice result and empty-result feedback, local catalogue")
 # Reproduce the exact user-reported voice query; final callback WITHOUT onend.
 page.evaluate("""() => {window.SpeechRecognition=class {
   start(){this.onstart?.();setTimeout(()=>{const result=[{transcript:"شغل سورة البقرة بصوت المنشاوي\u200f"}];result.isFinal=true;this.onresult?.({results:[result]});},10);}
   stop(){} abort(){}
 };}""")
 page.click("#uq-voice-search")
 page.wait_for_function("document.querySelector('#uq106-voice-status').textContent.includes('سمعت: شغل سورة البقرة بصوت المنشاوي') && document.querySelector('#uq-voice-search').getAttribute('aria-pressed') === 'false'",timeout=10000)
 page.wait_for_selector("#uq106-recordings button[aria-label*='محمد صديق المنشاوي']",timeout=4000)
 assert "تسجيلات مطابقة" in page.locator("#res").inner_text()
 assert "تلاوة رقم 2" not in page.locator("#uq106-recordings").inner_text()
 assert page.locator("#uq-voice-search").get_attribute("aria-pressed")=="false"
 assert page.locator("#uq106-recordings").evaluate("(e)=>e.parentElement.firstElementChild===e")
 # Cold/offline catalogue still supplies verified entries; do not contact a recording server.
 ctx.set_offline(True)
 page.locator("#q").fill("سورة الفاتحة بصوت الحصري")
 page.wait_for_selector("#uq106-recordings button[aria-label*='محمود خليل الحصري']",timeout=4000)
 assert page.locator("#uq106-recordings button[aria-label*='المنشاوي']").count()==0
 page.locator("#q").fill("سورة يس بصوت قارئ غير موجود")
 page.wait_for_function("document.querySelector('#uq106-recordings').textContent.includes('لم نتعرف')")
 assert page.locator("#uq106-recordings button[data-play]").count()==0
 page.locator("#q").fill("سورة البقرة")
 page.wait_for_selector("#res a[href='#/mushaf/2']")
 assert "q=" in page.locator("[data-search-scope=quran]").get_attribute("href")
 ctx.set_offline(False)
 page.evaluate("location.hash='#/quran'")
 page.wait_for_selector(".gallery .person")
 page.locator("#q").fill("عبدالباسط")
 assert page.locator(".gallery .person[href='#/r/51']").is_visible()
 assert not errors,errors
 print("PASS voice final without onend, exact compound query, offline seed, unknown reader, changing query, query scope, gallery")
 # V109: preserve the theme palettes, card assets and share only the actual profile URL.
 page.evaluate("location.hash='#/r/112'")
 page.wait_for_selector('[data-act=sharePerson]')
 page.evaluate("""() => {Object.defineProperty(navigator,'share',{configurable:true,value:async data=>{window.__shared109=data;}});}""")
 page.click('[data-act=sharePerson]')
 page.wait_for_function("window.__shared109?.url.endsWith('/#/r/112')")
 assert "المنشاوي" in page.evaluate("window.__shared109.title")
 for theme in ("royal","emerald","light"):
  page.evaluate("(t)=>UQ_ROYAL.applyTheme(t,false)",theme)
  assert page.locator("html").get_attribute("data-theme")==theme
  chip=page.locator(".uq-fchip.active").first
  assert chip.count()
  assert chip.evaluate("(e)=>getComputedStyle(e).color")=="rgb(22, 17, 8)"
  assert "linear-gradient" in chip.evaluate("(e)=>getComputedStyle(e).backgroundImage")
  assert page.locator('[data-act=sharePerson]').is_visible()
 page.evaluate("location.hash='#/'")
 page.wait_for_selector(".home > .uq-dedication-card:first-child")
 assert page.locator(".uq-dedication-card img").first.get_attribute("src")=="adel-elhadary.webp"
 assert page.locator(".uq-dedication-card [data-act=playDedication]").is_visible()
 page.set_viewport_size({"width":1200,"height":900})
 assert page.locator(".royal-app-card").count()==2
 cards=page.locator(".royal-app-card").evaluate_all("(xs)=>xs.map(x=>({w:x.getBoundingClientRect().width,y:x.getBoundingClientRect().y}))")
 assert abs(cards[0]["w"]-cards[1]["w"])<2 and abs(cards[0]["y"]-cards[1]["y"])<2,cards
 page.reload(wait_until="domcontentloaded");page.wait_for_selector(".home")
 assert page.locator("html").get_attribute("data-theme")=="light"
 page.set_viewport_size({"width":390,"height":844})
 page.evaluate("location.hash='#/quran'");page.wait_for_selector(".gallery .person")
 assert page.locator(".gallery .person").first.evaluate("(e)=>getComputedStyle(e).backdropFilter")=="none"
 assert not errors, errors
 print("PASS V109 share profile, active contrast in 3 themes, memorial first, equal install cards, retained light theme and no per-reader blur")
 import subprocess
 subprocess.run(["node","tools/search-v106.cjs"],check=True)
 b.close()
