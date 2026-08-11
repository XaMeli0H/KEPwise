// Follow an invite verify link in a clean context → /auth/callback → set password.
import { chromium } from 'playwright';
import fs from 'node:fs';
const OUT='qa/run-2026-07-26/evidence';
const LINK=process.argv[2];
if(!LINK){ console.log('no link'); process.exit(1); }
const out={link:LINK, steps:[]};
const br=await chromium.launch();
const ctx=await br.newContext({locale:'de-DE',viewport:{width:390,height:844}});
const p=await ctx.newPage();
const consoleErr=[]; p.on('console',m=>{if(m.type()==='error')consoleErr.push(m.text().slice(0,160));}); p.on('pageerror',e=>consoleErr.push('PAGEERR '+String(e).slice(0,160)));
try{
  await p.goto(LINK,{waitUntil:'domcontentloaded',timeout:20000});
  await p.waitForTimeout(1500);
  out.afterLink={url:p.url(), title:await p.title(), bodySnippet:(await p.evaluate(()=>document.body.innerText.slice(0,300)))};
  await p.screenshot({path:`${OUT}/invite-callback.png`});
  // Look for password fields
  const pw=await p.evaluate(()=>{ const ins=[...document.querySelectorAll('input[type=password]')]; return ins.map(i=>({name:i.name||i.getAttribute('aria-label')||i.placeholder||'', required:i.required})); });
  out.passwordFields=pw;
  if(pw.length>0){
    const inputs=await p.$$('input[type=password]');
    for(const i of inputs){ await i.fill((process.argv[3]||'NewPass!Test123')); }
    // find submit button
    const btn=await p.$('button[type=submit]') || (await p.$$('button')).find?.(()=>false);
    const btns=await p.$$('button');
    let clicked=false;
    for(const b of btns){ const t=(await b.innerText()).toLowerCase(); if(/speichern|passwort|festlegen|senden|weiter|bestätigen|anmelden|save|set/.test(t)){ await b.click(); clicked=true; break; } }
    if(!clicked && btns.length) { await btns[btns.length-1].click(); clicked=true; }
    out.submitClicked=clicked;
    await p.waitForTimeout(2500);
    out.afterSubmit={url:p.url(), bodySnippet:(await p.evaluate(()=>document.body.innerText.slice(0,300)))};
    await p.screenshot({path:`${OUT}/invite-after-setpw.png`});
  }
  out.consoleErrors=consoleErr;
}catch(e){ out.error=String(e).slice(0,200); out.consoleErrors=consoleErr; try{await p.screenshot({path:`${OUT}/invite-error.png`});}catch{} }
await ctx.close(); await br.close();
fs.writeFileSync(`${OUT}/invite-follow-report.json`,JSON.stringify(out,null,2));
console.log(JSON.stringify(out,null,2));
