// 2nd wave: Firefox engine + offline PWA + performance metrics. Read-only.
import { firefox, chromium } from 'playwright';
import fs from 'node:fs';
const BASE='http://localhost:3000', OUT='qa/run-2026-07-26/evidence';
const LOCALES={de:'de-DE',ru:'ru-RU',en:'en-US',tr:'tr-TR'};
const report={firefox:{locales:{},overflow:{},special:{}}, offline:{}, perf:{}};

function bucket(){return{console:[],pageerrors:[]};}
function attach(p,b){ p.on('console',m=>{const t=m.type(); if(t==='error'||t==='warning')b.console.push(`[${t}] ${m.text()}`.slice(0,200));}); p.on('pageerror',e=>b.pageerrors.push(String(e).slice(0,200))); }
async function reveal(p){ await p.evaluate(async()=>{await new Promise(r=>{let y=0;const t=setInterval(()=>{window.scrollTo(0,y);y+=500;if(y>document.body.scrollHeight+800){clearInterval(t);r();}},40);});}); await p.waitForTimeout(600); await p.evaluate(()=>window.scrollTo(0,0)); await p.waitForTimeout(150); }

// ---------- FIREFOX ----------
{
  const br=await firefox.launch();
  for(const [loc,acc] of Object.entries(LOCALES)){
    const ctx=await br.newContext({locale:acc,viewport:{width:1440,height:900}});
    const p=await ctx.newPage(); const b=bucket(); attach(p,b);
    const r=await p.goto(BASE+'/',{waitUntil:'networkidle',timeout:45000});
    const lang=await p.getAttribute('html','lang'); await reveal(p);
    await p.screenshot({path:`${OUT}/ff-home-${loc}-1440.png`,fullPage:true});
    report.firefox.locales[loc]={status:r.status(),lang,console:b.console,pageerrors:b.pageerrors};
    await ctx.close();
  }
  for(const w of [320,375,390,768,1440,2560]){
    const ctx=await br.newContext({locale:'de-DE',viewport:{width:w,height:800}});
    const p=await ctx.newPage(); await p.goto(BASE+'/',{waitUntil:'domcontentloaded'}); await reveal(p);
    report.firefox.overflow[w]=await p.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth+1);
    await ctx.close();
  }
  { const ctx=await br.newContext({locale:'de-DE',viewport:{width:1440,height:900},reducedMotion:'reduce'});
    const p=await ctx.newPage(); await p.goto(BASE+'/',{waitUntil:'domcontentloaded'}); await reveal(p);
    report.firefox.special.reducedMotionHidden=await p.evaluate(()=>document.querySelectorAll('.opacity-0').length); await ctx.close(); }
  { const ctx=await br.newContext({locale:'de-DE',viewport:{width:1440,height:900},javaScriptEnabled:false});
    const p=await ctx.newPage(); await p.goto(BASE+'/',{waitUntil:'domcontentloaded'}); await p.waitForTimeout(400);
    report.firefox.special.noJsHidden=await p.evaluate(()=>document.querySelectorAll('.opacity-0').length);
    await p.screenshot({path:`${OUT}/ff-nojs.png`,fullPage:true}); await ctx.close(); }
  await br.close();
}

// ---------- OFFLINE PWA (chromium) ----------
{
  const br=await chromium.launch();
  const ctx=await br.newContext({locale:'de-DE',viewport:{width:390,height:844}});
  const p=await ctx.newPage();
  await p.goto(BASE+'/',{waitUntil:'networkidle'});
  await p.waitForTimeout(2500); // give SW time to register/cache
  const sw=await p.evaluate(async()=>{ const regs=await navigator.serviceWorker?.getRegistrations?.()||[]; return { supported:'serviceWorker' in navigator, count:regs.length, controller:!!navigator.serviceWorker?.controller, scriptURLs:regs.map(r=>r.active?.scriptURL||r.installing?.scriptURL||null) }; });
  // Go offline and try to navigate
  await ctx.setOffline(true);
  let offlineHome={}, offlineDeep={};
  try{ const r=await p.goto(BASE+'/',{waitUntil:'domcontentloaded',timeout:15000}); offlineHome={status:r?.status()??'no-response', bodyLen:(await p.evaluate(()=>document.body.innerText.length))}; await p.screenshot({path:`${OUT}/offline-home.png`}); }
  catch(e){ offlineHome={error:String(e).slice(0,160)}; try{await p.screenshot({path:`${OUT}/offline-home.png`});}catch{} }
  try{ const r=await p.goto(BASE+'/fleet',{waitUntil:'domcontentloaded',timeout:15000}); offlineDeep={status:r?.status()??'no-response', url:p.url(), bodyText:(await p.evaluate(()=>document.body.innerText.slice(0,120)))}; await p.screenshot({path:`${OUT}/offline-deep.png`}); }
  catch(e){ offlineDeep={error:String(e).slice(0,160)}; }
  report.offline={sw,offlineHome,offlineDeep};
  await ctx.close(); await br.close();
}

// ---------- PERF (chromium) ----------
{
  const br=await chromium.launch();
  const ctx=await br.newContext({locale:'de-DE',viewport:{width:1440,height:900}});
  const p=await ctx.newPage();
  let jsBytes=0, imgBytes=0, biggestImg=0, reqCount=0;
  p.on('response', async res=>{ try{ const ct=res.headers()['content-type']||''; const cl=parseInt(res.headers()['content-length']||'0',10)||0; reqCount++; if(/javascript/.test(ct)) jsBytes+=cl; if(/image\//.test(ct)){ imgBytes+=cl; if(cl>biggestImg) biggestImg=cl; } }catch{} });
  await p.goto(BASE+'/',{waitUntil:'load'});
  await reveal(p);
  const metrics=await p.evaluate(async()=>{
    const nav=performance.getEntriesByType('navigation')[0]||{};
    const paints=Object.fromEntries(performance.getEntriesByType('paint').map(e=>[e.name,Math.round(e.startTime)]));
    let lcp=0; try{ await new Promise(r=>{ new PerformanceObserver(list=>{ const es=list.getEntries(); lcp=Math.round(es[es.length-1].startTime); }).observe({type:'largest-contentful-paint',buffered:true}); setTimeout(r,600); }); }catch{}
    let cls=0; try{ new PerformanceObserver(list=>{ for(const e of list.getEntries()){ if(!e.hadRecentInput) cls+=e.value; } }).observe({type:'layout-shift',buffered:true}); }catch{}
    await new Promise(r=>setTimeout(r,300));
    return { ttfb:Math.round(nav.responseStart||0), domContentLoaded:Math.round(nav.domContentLoadedEventEnd||0), load:Math.round(nav.loadEventEnd||0), fcp:paints['first-contentful-paint']||null, lcp, cls:Math.round(cls*1000)/1000, transferSize:nav.transferSize||null };
  });
  report.perf={...metrics, jsBytesKB:Math.round(jsBytes/1024), imgBytesKB:Math.round(imgBytes/1024), biggestImgKB:Math.round(biggestImg/1024), reqCount};
  await ctx.close(); await br.close();
}

fs.writeFileSync(`${OUT}/matrix2-report.json`,JSON.stringify(report,null,2));
console.log(JSON.stringify(report,null,2));
