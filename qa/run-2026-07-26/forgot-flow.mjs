// Forgot-password: request reset (enumeration check) in clean context.
import { chromium } from 'playwright';
import fs from 'node:fs';
const OUT='qa/run-2026-07-26/evidence', BASE='http://localhost:3000';
const out={};
const br=await chromium.launch();
async function request(email){
  const ctx=await br.newContext({locale:'de-DE',viewport:{width:390,height:844}});
  const p=await ctx.newPage();
  await p.goto(BASE+'/login/forgot',{waitUntil:'domcontentloaded'});
  const form=await p.evaluate(()=>({ title:document.title, heading:document.querySelector('h1,h2,p')?.innerText?.slice(0,60), hasEmail:!!document.querySelector('input[type=email]') }));
  await p.fill('input[type=email]', email);
  const btn=(await p.$$('button')).find?.(()=>false); const btns=await p.$$('button');
  for(const b of btns){ const t=(await b.innerText()).toLowerCase(); if(/senden|zurücksetzen|link|weiter|absenden|reset/.test(t)){ await b.click(); break; } }
  await p.waitForTimeout(2000);
  const msg=await p.evaluate(()=>document.body.innerText.slice(0,400));
  await p.screenshot({path:`${OUT}/forgot-${email.split('@')[0].slice(0,10)}.png`});
  await ctx.close();
  return {form, msgAfter:msg};
}
out.existing = await request('qa-max-invite@kepwise.local');
out.nonexistent = await request('nobody-xyz-9988@example.com');
await br.close();
fs.writeFileSync(`${OUT}/forgot-flow-report.json`,JSON.stringify(out,null,2));
console.log(JSON.stringify(out,null,2));
