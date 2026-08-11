// Cross-engine / viewport / locale / theme matrix QA for KEPwise landing.
// Read-only. Outputs screenshots + a compact JSON report.
import { chromium, webkit } from 'playwright';
import fs from 'node:fs';

const BASE = 'http://localhost:3000';
const OUT = 'qa/run-2026-07-26/evidence';
const LOCALES = { de:'de-DE', ru:'ru-RU', ro:'ro-RO', en:'en-US', tr:'tr-TR', pl:'pl-PL' };
const report = { generatedAt: 'run', engines: {} };

const DE_STOP = ['und','oder','nicht','Ihre','Ihren','mit','für','ohne','wird','werden','Sprache','kostenlos','Fahrer','Fuhrpark','anfragen','ansehen','Bericht','täglich','Sprachen','Ihrer','sofort'];
const KEY_RE = /\b[a-z][a-z0-9]*(?:\.[a-z][a-z0-9_]*){2,}\b/g;
const ALLOW_DOTS = /kepwise|pq-kep|wa\.me|vercel|gmail|\.png|\.webp|\.svg|\.ico|window\.|document\.|e\.g|z\.b/i;

function bucket(){ return { console:[], pageerrors:[], failed:[], http:[], }; }
function attach(page, b){
  page.on('console', m => { const t=m.type(); if(t==='error'||t==='warning') b.console.push(`[${t}] ${m.text()}`.slice(0,300)); });
  page.on('pageerror', e => b.pageerrors.push(String(e).slice(0,300)));
  page.on('requestfailed', r => { const u=r.url(); if(!u.startsWith('data:')) b.failed.push(`${r.method()} ${u} :: ${r.failure()?.errorText}`.slice(0,300)); });
  page.on('response', r => { if(r.status()>=400) b.http.push(`${r.status()} ${r.url()}`.slice(0,300)); });
}
async function reveal(page){
  await page.evaluate(async () => {
    await new Promise(res => { let y=0; const t=setInterval(()=>{ window.scrollTo(0,y); y+=500; if(y>document.body.scrollHeight+800){clearInterval(t);res();} }, 50); });
  });
  await page.waitForTimeout(700);
  await page.evaluate(()=>window.scrollTo(0,0));
  await page.waitForTimeout(200);
}
async function overflow(page){
  return await page.evaluate(()=>({ sw: document.documentElement.scrollWidth, iw: window.innerWidth, horiz: document.documentElement.scrollWidth > window.innerWidth + 1 }));
}
function i18nScan(text, loc){
  const keys = [...new Set((text.match(KEY_RE)||[]).filter(m=>!ALLOW_DOTS.test(m)))];
  let de = [];
  if(loc!=='de'){ for(const w of DE_STOP){ const re=new RegExp('(^|[^\\p{L}])'+w+'([^\\p{L}]|$)','u'); if(re.test(text)) de.push(w); } }
  return { keys, deLeftover: de };
}

async function run(engineName, launcher){
  const eng = report.engines[engineName] = { locales:{}, overflow:{}, special:{} };
  const browser = await launcher.launch();
  try {
    // 1) All 6 locales @ desktop 1440: console/network + i18n scan + fullpage screenshot
    for(const [loc, accept] of Object.entries(LOCALES)){
      const ctx = await browser.newContext({ locale: accept, viewport:{width:1440,height:900}, deviceScaleFactor:1 });
      const page = await ctx.newPage(); const b = bucket(); attach(page,b);
      const resp = await page.goto(BASE+'/', { waitUntil:'networkidle', timeout:45000 });
      const htmlLang = await page.getAttribute('html','lang');
      await reveal(page);
      const text = await page.evaluate(()=>document.body.innerText);
      const scan = i18nScan(text, loc);
      await page.screenshot({ path:`${OUT}/mx-${engineName}-home-${loc}-1440.png`, fullPage:true });
      eng.locales[loc] = { status: resp.status(), htmlLang, console:b.console, pageerrors:b.pageerrors, failed:b.failed, http:b.http, i18nKeys:scan.keys, deLeftover:scan.deLeftover, textLen:text.length };
      fs.writeFileSync(`${OUT}/text-${engineName}-${loc}.txt`, text);
      await ctx.close();
    }
    // 2) Overflow sweep @ de across widths
    for(const w of [320,375,390,768,1024,1440,1920,2560]){
      const ctx = await browser.newContext({ locale:'de-DE', viewport:{width:w,height:800} });
      const page = await ctx.newPage(); await page.goto(BASE+'/', {waitUntil:'domcontentloaded'}); await reveal(page);
      eng.overflow[w] = await overflow(page);
      if(eng.overflow[w].horiz){ await page.screenshot({ path:`${OUT}/mx-${engineName}-overflow-${w}.png`, fullPage:true }); }
      await ctx.close();
    }
    // 3) Special modes @ chromium mainly (still run per engine, de locale)
    // dark theme
    for(const scheme of ['dark','light']){
      const ctx = await browser.newContext({ locale:'de-DE', viewport:{width:1440,height:900}, colorScheme:scheme });
      const page = await ctx.newPage(); await page.goto(BASE+'/',{waitUntil:'domcontentloaded'}); await reveal(page);
      await page.screenshot({ path:`${OUT}/mx-${engineName}-theme-${scheme}.png`, fullPage:true });
      await ctx.close();
    }
    // reduced motion
    { const ctx = await browser.newContext({ locale:'de-DE', viewport:{width:1440,height:900}, reducedMotion:'reduce' });
      const page = await ctx.newPage(); const b=bucket(); attach(page,b); await page.goto(BASE+'/',{waitUntil:'domcontentloaded'}); await reveal(page);
      const heroVisible = await page.evaluate(()=>{ const els=[...document.querySelectorAll('.opacity-0')]; return { stillHidden: els.length, sample: els.slice(0,3).map(e=>getComputedStyle(e).opacity) }; });
      await page.screenshot({ path:`${OUT}/mx-${engineName}-reducedmotion.png`, fullPage:true });
      eng.special.reducedMotion = { console:b.console, ...heroVisible };
      await ctx.close();
    }
    // JS disabled
    { const ctx = await browser.newContext({ locale:'de-DE', viewport:{width:1440,height:900}, javaScriptEnabled:false });
      const page = await ctx.newPage(); await page.goto(BASE+'/',{waitUntil:'domcontentloaded'}); await page.waitForTimeout(500);
      const vis = await page.evaluate(()=>{ const hidden=[...document.querySelectorAll('.opacity-0')].length; const bodyText=document.body.innerText.length; const heroH1=document.querySelector('h1')?.getBoundingClientRect().height||0; return { hiddenSections:hidden, bodyTextLen:bodyText, heroH1 }; });
      await page.screenshot({ path:`${OUT}/mx-${engineName}-nojs.png`, fullPage:true });
      eng.special.noJs = vis;
      await ctx.close();
    }
  } finally { await browser.close(); }
}

await run('chromium', chromium);
await run('webkit', webkit);
fs.writeFileSync(`${OUT}/matrix-report.json`, JSON.stringify(report,null,2));
console.log(JSON.stringify(report,null,2));
