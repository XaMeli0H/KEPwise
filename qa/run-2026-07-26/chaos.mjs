// a11y keyboard focus, 200% zoom, two-tab locale sync. Read-only, public landing.
import { chromium } from 'playwright';
import fs from 'node:fs';
const BASE='http://localhost:3000', OUT='qa/run-2026-07-26/evidence';
const report={};
const br=await chromium.launch();

// 1) Keyboard focus traversal
{
  const ctx=await br.newContext({locale:'de-DE',viewport:{width:1440,height:900}});
  const p=await ctx.newPage(); await p.goto(BASE+'/',{waitUntil:'networkidle'});
  const order=[];
  for(let i=0;i<10;i++){
    await p.keyboard.press('Tab');
    const info=await p.evaluate(()=>{ const a=document.activeElement; const cs=a?getComputedStyle(a):null; return { tag:a?.tagName, text:(a?.textContent||a?.getAttribute?.('aria-label')||'').trim().slice(0,30), outline:cs?.outlineStyle+' '+cs?.outlineWidth, boxShadow:(cs?.boxShadow||'none').slice(0,30), visibleRing: (cs?.outlineStyle!=='none' && cs?.outlineWidth!=='0px') || (cs?.boxShadow&&cs.boxShadow!=='none') }; });
    order.push(info);
  }
  await p.screenshot({path:`${OUT}/a11y-focus.png`});
  report.keyboard={ focusRingAlwaysVisible: order.every(o=>o.visibleRing), order };
  await ctx.close();
}

// 2) 200% zoom (CSS zoom approximation) + text-scale
{
  const ctx=await br.newContext({locale:'de-DE',viewport:{width:1280,height:800}});
  const p=await ctx.newPage(); await p.goto(BASE+'/',{waitUntil:'networkidle'});
  await p.evaluate(()=>{ document.documentElement.style.zoom='2'; });
  await p.waitForTimeout(300);
  const z=await p.evaluate(()=>({ horiz: document.documentElement.scrollWidth>window.innerWidth+2, sw:document.documentElement.scrollWidth, iw:window.innerWidth }));
  await p.screenshot({path:`${OUT}/zoom200.png`});
  // text-only zoom approximation: bump root font-size
  await p.evaluate(()=>{ document.documentElement.style.zoom=''; document.documentElement.style.fontSize='200%'; });
  await p.waitForTimeout(300);
  const t=await p.evaluate(()=>({ horiz: document.documentElement.scrollWidth>window.innerWidth+2 }));
  await p.screenshot({path:`${OUT}/textzoom200.png`,fullPage:false});
  report.zoom={ cssZoom200:z, textZoom200:t };
  await ctx.close();
}

// 3) Two-tab locale sync (shared context => shared cookies)
{
  const ctx=await br.newContext({locale:'de-DE',viewport:{width:1024,height:768}});
  const p1=await ctx.newPage(); await p1.goto(BASE+'/',{waitUntil:'domcontentloaded'});
  const p2=await ctx.newPage(); await p2.goto(BASE+'/',{waitUntil:'domcontentloaded'});
  const lang1before=await p1.getAttribute('html','lang');
  const lang2before=await p2.getAttribute('html','lang');
  // switch p1 to ru
  await p1.selectOption('select[aria-label="Sprache / Language"]','ru');
  await p1.waitForTimeout(400);
  const lang1after=await p1.getAttribute('html','lang');
  const cookieAfter=await p1.evaluate(()=>document.cookie);
  // p2 without reload
  const lang2noReload=await p2.getAttribute('html','lang');
  // p2 after reload
  await p2.reload({waitUntil:'domcontentloaded'});
  const lang2afterReload=await p2.getAttribute('html','lang');
  report.twoTab={ lang1before, lang2before, lang1after, cookieAfter, lang2noReload, lang2afterReload };
  await ctx.close();
}

await br.close();
fs.writeFileSync(`${OUT}/chaos-report.json`,JSON.stringify(report,null,2));
console.log(JSON.stringify(report,null,2));
