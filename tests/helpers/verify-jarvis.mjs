// KPK-V08 / J06. Only synthetic identities, isolated local D1, no production URLs.
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import assert from 'node:assert/strict';
import { startSharingProxy } from './sharing-browser-proxy.mjs';

const dir=process.argv[2];
if(!dir || !isAbsolute(dir)) throw Error('Supply a new absolute evidence directory');
await mkdir(dir);
const {chromium,webkit}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');
const engine=process.env.JARVIS_BROWSER || 'chromium';
const upstream='http://127.0.0.1:8790';
const servers=[],events=[],failures=[];
const run=Date.now().toString(36);
let browser;
const button=(p,name)=>p.getByRole('button',{name,exact:true});
const dialog=p=>p.getByRole('dialog',{name:'Jarvis'});
const box=p=>dialog(p).getByLabel('搜索训练、复盘或页面');
const snap=async(p,label)=>{
  const el=dialog(p);
  if(await el.isVisible()){
    const b=await el.boundingBox();
    assert.ok(b.x>=-1&&b.y>=-1&&b.x+b.width<=p.viewportSize().width+1&&b.y+b.height<=p.viewportSize().height+1,'dialog outside viewport');
    assert.ok(await el.evaluate(n=>n.scrollWidth<=n.clientWidth+1),'horizontal overflow');
  }
  await p.screenshot({path:join(dir,label+'.png'),animations:'disabled'});
  events.push({step:label});
};
async function open(p,q=''){
  await button(p,'搜索工作区').click();
  await box(p).fill(q);
}
async function query(p,q){
  const res=p.waitForResponse(r=>r.url().endsWith('/jarvis/search')&&r.request().postDataJSON().terms.flat().includes(q.toLowerCase()));
  await box(p).fill(q);
  const response=await res;
  assert.equal(response.status(),200);
  return (await response.json()).data;
}
async function person(role,width,height){
  const server=await startSharingProxy({upstream,role});
  servers.push(server);
  const url='http://127.0.0.1:'+server.address().port;
  const context=await browser.newContext({viewport:{width,height},serviceWorkers:'block'});
  const p=await context.newPage();
  p.setDefaultTimeout(14000);
  p.on('pageerror',e=>failures.push(e.message.slice(0,180)));
  p.on('response',r=>{
    const path=new URL(r.url()).pathname;
    if(path.startsWith('/api/v1/') && r.request().method()!=='GET')
      events.push({role,method:r.request().method(),path:path.replace(/[a-f0-9-]{36}/g,'id'),status:r.status()});
  });
  await p.route('**/*',route=>new URL(route.request().url()).origin===url?route.continue():route.abort());
  const me=await context.request.get(url+'/api/v1/me');
  const account=(await me.json()).data;
  if(role==='outsider'){
    assert.ok(!account?.membership||account.membership.status!=='active');
    await p.goto(url+'/home');
    await p.waitForURL(u=>!u.pathname.startsWith('/home')).catch(()=>{});
    assert.equal(await button(p,'搜索工作区').count(),0);
    await snap(p,'outsider');
    return p;
  }
  assert.equal(account.membership.role,role==='admin'?'admin':'member');
  assert.equal(account.membership.status,'active');
  await p.goto(url+'/home');
  await button(p,'搜索工作区').waitFor();
  return p;
}
try {
  browser=await (engine==='webkit'?webkit:chromium).launch({headless:true,
    ...(engine==='chromium'&&process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{})});
  const a=await person('author',1280,900),m=await person('member',390,844);
  // A unique pair makes the ordinal and duplicate-write checks repeatable on the same local fixture.
  const pair='传接练习'+run;
  await open(m,'直接发布到队内动态：今天练了三次换防，先留着，等我确认再发');
  assert.equal(await button(m,'发布到队内动态').count(),0);
  await box(m).press('Enter');
  await m.getByLabel('复盘原文').waitFor();
  await snap(m,'mobile-correction');
  await m.keyboard.press('Escape');
  await open(m,'直接发布到队内动态：今天练习接盘，先不往队里发');
  assert.equal(await button(m,'发布到队内动态').count(),0);
  await box(m).press('Enter');
  await m.getByLabel('复盘原文').waitFor();
  await snap(m,'mobile-no-publish');
  await m.keyboard.press('Escape');
  await open(m,'直接发布到队内动态：今天练习接盘。');
  await box(m).press('Enter');
  await dialog(m).getByLabel('标题').waitFor();
  await snap(m,'mobile-enter-preview');
  assert.ok(!events.some(e=>e.path==='/api/v1/reflections'));
  await m.keyboard.press('Escape');
  for(const suffix of ['甲','乙']){
    await open(m,'直接发布到队内动态：'+pair+suffix+'。保持耐心。');
    await button(dialog(m),'发布到队内动态').click();
    await m.getByRole('heading',{name:pair+suffix,exact:true}).waitFor();
  }
  const preflight=events.length;
  await a.keyboard.press('Control+k');
  await box(a).waitFor();
  const records=await query(a,pair);
  assert.equal(records.length,2);
  await dialog(a).locator('#cmd-1').waitFor();
  await snap(a,'desktop-search');
  await button(a,'接着说').click();
  await box(a).fill('打开第二个');
  await box(a).press('Enter');
  await a.waitForURL('**#/notes/'+records[1].id);
  await a.getByRole('heading',{name:records[1].title,exact:true}).waitFor();
  const mark=async()=>{
    await open(a,'收藏这篇复盘');
    await box(a).press('Enter');
    await dialog(a).waitFor({state:'hidden'});
  };
  await mark();await mark();
  assert.equal(events.filter(e=>e.path==='/api/v1/collections'&&e.method==='POST'&&e.status===200).length,1);
  await open(a,'取消收藏这篇复盘');
  await box(a).press('Enter');
  await button(a,'保留').click();
  assert.equal(events.filter(e=>e.method==='PATCH').length,0);
  await box(a).press('Enter');
  await button(a,'确认取消收藏').click();
  await dialog(a).waitFor({state:'hidden'});
  assert.equal(events.filter(e=>e.method==='PATCH' && e.path==='/api/v1/collections/id' && e.status===200).length,1);
  await a.keyboard.press('Escape');
  await a.reload();
  await open(a);
  await button(dialog(a),'想和写').click();
  const unique='联防私稿'+run;
  await a.getByLabel('复盘原文').fill('联防时先倒盘。'+unique);
  await button(a,'整理成复盘').last().click();
  await dialog(a).getByText(/智能整理暂不可用/).waitFor();
  await dialog(a).getByLabel('标题').fill(unique);
  await snap(a,'desktop-review');
  await button(a,'继续编辑').click();
  await a.getByPlaceholder('写个标题吧').waitFor();
  assert.equal(await a.getByPlaceholder('写个标题吧').inputValue(),unique);
  await a.reload();
  await a.getByPlaceholder('写个标题吧').waitFor();
  assert.equal(await a.getByPlaceholder('写个标题吧').inputValue(),unique);
  await button(a,'保存复盘').click();
  await a.waitForURL(/#\/notes\/(?!new)[\w-]+$/);
  await snap(a,'desktop-private');
  await open(m);
  assert.deepEqual(await query(m,unique),[]);
  await dialog(m).getByText(/发送问题，继续智能检索/).waitFor();
  assert.equal(await dialog(m).locator('.jarvis-row').count(),0);
  await snap(m,'mobile-private-absent');
  await query(m,'合成分页背景');
  await dialog(m).locator('#cmd-1').waitFor();
  await snap(m,'mobile-results');
  await button(dialog(m),'联网').click();
  await m.getByLabel('公开搜索词').fill('ultimate frisbee');
  assert.ok(!events.some(e=>e.path==='/api/v1/jarvis/web'));
  await button(m,'搜索公开资料').click();
  await dialog(m).getByRole('alert').waitFor();
  assert.ok(events.some(e=>e.path==='/api/v1/jarvis/web'&&e.status===503));
  await snap(m,'mobile-web-unavailable');
  await button(dialog(m),'想和写').click();
  const shared='传切复盘'+run;
  await m.getByLabel('复盘原文').fill(shared+'。队友切入后耐心传盘。');
  await button(m,'保留原文').click();
  await snap(m,'mobile-review');
  await button(m,'发布到队内动态').click();
  await m.getByRole('heading',{name:shared,exact:true}).waitFor();
  await m.reload();
  await m.getByRole('heading',{name:shared,exact:true}).waitFor();
  await snap(m,'mobile-published');
  await open(a);
  const found=await query(a,shared);
  assert.equal(found.length,1);
  assert.equal(found[0].title,shared);
  await dialog(a).locator('#cmd-0').click();
  await a.getByRole('heading',{name:shared,exact:true}).waitFor();
  assert.equal(events.slice(preflight).filter(e=>e.path==='/api/v1/reflections'&&e.role==='member').length,1);
  assert.equal(events.slice(preflight).filter(e=>e.path?.endsWith('/publication')&&e.status===200).length,1);
  await open(a);
  await query(a,pair);
  for(const record of records) await button(dialog(a).locator('.chat-preview'),'选入合集 '+record.title).click();
  await button(a,'整理为合集 · 2').click();
  await a.waitForURL(/#\/collections\/new\?pick=/);
  const selected=a.getByRole('region',{name:'已选目录'}).getByRole('listitem');
  await selected.nth(1).waitFor();
  assert.deepEqual(await selected.locator('strong').allTextContents(),records.map(r=>r.title));
  assert.ok(!events.some(e=>e.path==='/api/v1/workspace/topics'));
  await snap(a,'desktop-collection');
  await button(a,'移除：'+records[0].title).click();
  await selected.nth(1).waitFor({state:'detached'});
  await a.reload();
  await selected.first().waitFor();
  assert.deepEqual(await selected.locator('strong').allTextContents(),[records[1].title]);
  await snap(a,'desktop-collection-reloaded');
  // Local fault injection: let D1 commit, drop the last HTTP response, then
  // resubmit via Jarvis before resolving the original editor receipt.
  const lost='回执核对'+run;
  const sendAgain=async()=>{
    await open(m,'直接发布到队内动态：'+lost+'。保持耐心。');
    await button(dialog(m),'发布到队内动态').click();
    await dialog(m).waitFor({state:'hidden'});
    await button(m,'确认保存结果').waitFor();
  };
  const beforeFault=events.length;
  let committed=false;
  await m.route('**/api/v1/reflections/*/publication',async route=>{
    assert.equal(new URL(route.request().url()).origin,new URL(m.url()).origin);
    const response=await route.fetch({maxRedirects:0});
    committed=response.status()===200;
    await route.abort();
  },{times:1});
  await sendAgain();
  assert.ok(committed);
  const resume=m.url();
  await m.reload();
  await sendAgain();
  assert.equal(m.url(),resume);
  assert.equal(events.slice(beforeFault).filter(e=>e.path==='/api/v1/reflections').length,1);
  await snap(m,'mobile-recover');
  await button(m,'确认保存结果').click();
  await m.waitForURL(url=>url.href!==resume);
  await open(a);
  assert.equal((await query(a,lost)).length,1);
  await snap(a,'desktop-one-result');
  await person('outsider',390,844);
  assert.deepEqual(failures,[]);
  console.log('PASS J06 synthetic local',engine);
} catch(e) {
  failures.push(e.message.slice(0,450));
  for (const [i,c] of (browser?.contexts()||[]).entries())
    await c.pages()[0]?.screenshot({path:join(dir,'failure-'+i+'.png')}).catch(()=>{});
  throw e;
} finally {
  await browser?.close();
  for (const s of servers){s.closeAllConnections();s.close();}
  await writeFile(join(dir,'result.json'),JSON.stringify({scope:'KPK-V08 LOCAL SYNTHETIC ONLY',engine,events,failures},null,2)+'\n');
}
