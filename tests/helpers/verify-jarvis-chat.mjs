// Explicit opt-in. Synthetic data and prompts only, through a loopback application.
import {createRequire} from 'node:module';
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {startSharingProxy} from './sharing-browser-proxy.mjs';

const dir=process.argv[2];
if(!dir||!process.argv.includes('--synthetic')) throw Error('Supply a fresh directory and --synthetic');
await mkdir(dir);
const {chromium,webkit}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH||'playwright');
const engine=process.env.JARVIS_BROWSER==='webkit'?webkit:chromium;
const browser=await engine.launch(engine===chromium?{channel:'chrome'}:{});
const proxies=[],events=[],failures=[];
const btn=(p,name)=>p.getByRole('button',{name,exact:true});
const modal=p=>p.getByRole('dialog',{name:'Jarvis'});
const box=p=>modal(p).getByLabel('搜索训练、复盘或页面');
const person=async (role,width)=>{
  const proxy=await startSharingProxy({role,upstream:'http://127.0.0.1:8790'});
  proxies.push(proxy);
  const url='http://127.0.0.1:'+proxy.address().port;
  const p=await browser.newPage({viewport:{width,height:844},serviceWorkers:'block'});
  p.setDefaultTimeout(22000);
  p.on('pageerror',e=>failures.push(e.message.slice(0,80)));
  p.on('response',r=>{
    const path=new URL(r.url()).pathname;
    if(r.request().method()!=='GET'&&path.startsWith('/api/v1'))events.push([role,path,r.status()]);
  });
  await p.route('**/*',route=>new URL(route.request().url()).origin===url?route.continue():route.abort());
  await p.goto(url+'/home');
  await btn(p,'搜索工作区').waitFor();
  return p;
};
async function open(p,text=''){
  await btn(p,'搜索工作区').click();
  await box(p).fill(text);
  await synced(p);
}
async function synced(p){
  await modal(p).locator('button[aria-label="新对话"]:enabled').waitFor({state:'attached'});
}
async function screenshot(p,label){
  assert.ok(await modal(p).evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await p.screenshot({path:join(dir,label+'.png'),animations:'disabled'});
  console.log('PASS',label);
}
let m;
try {
  const desktop=process.argv.includes('--desktop');
  m=await person('member',desktop?1280:390);
  const p=modal(m);
  const turns=p.locator('.chat-turn');
  const input=box(m);
  const submit=async text=>{
    await input.fill(text);
    await btn(m,'执行指令').click();
    await p.locator('textarea:enabled').first().waitFor();
    await synced(m);
  };
  const toggle=async()=>{if(!desktop)await btn(m,'历史对话').click();};
  const start=async()=>{await btn(m,'新对话').click();await p.locator('.chat-welcome').waitFor();};
  const q=desktop?'最近发布的视频有哪些？':'查询最近发的视频有哪些。';
  await open(m);
  if(await turns.count())await start();
  const baseline=await p.locator('.chat-thread').count();
  await screenshot(m,'empty');
  await input.fill('还未发送的内容');
  await btn(m,'联网').click();
  assert.equal(await p.getByLabel('公开搜索词').inputValue(),'');
  await btn(m,'问一问').click();
  assert.equal(await input.inputValue(),'还未发送的内容');
  await btn(m,'联网').click();
  await p.getByLabel('公开搜索词').fill('公开的飞盘规则');
  await btn(m,'问一问').click();
  assert.equal(await input.inputValue(),'还未发送的内容');
  await btn(m,'联网').click();
  assert.equal(await p.getByLabel('公开搜索词').inputValue(),'公开的飞盘规则');
  await p.getByLabel('公开搜索词').fill('');
  await btn(m,'问一问').click();
  await input.fill('');
  // The batch commits but the client loses the receipt. Retrying must only save history once.
  let dropped=false;
  await m.route('**/api/v1/jarvis/history',async route=>{
    if(dropped||route.request().postDataJSON().action!=='append')return route.continue();
    dropped=true;
    const receipt=await route.fetch();
    assert.equal(receipt.status(),200);
    await route.abort();
  });
  await input.fill(q);
  await btn(m,'执行指令').click();
  await p.locator('.chat-main').getByText('重新同步',{exact:true}).click();
  await synced(m);
  assert.ok(dropped);
  assert.equal(await turns.count(),1);
  await p.locator('#cmd-2').waitFor();
  await screenshot(m,'recent');
  await btn(m,'想和写').click();
  const unsent='收藏今天训练的私人思路';
  await p.getByLabel('复盘原文').fill(unsent);
  assert.equal(await btn(m,'收藏 正手出盘示范').isDisabled(),true);
  await btn(m,'新对话').click(); // Browser dismisses a confirm without an explicit accept.
  assert.equal(await p.getByLabel('复盘原文').inputValue(),unsent);
  await p.getByLabel('复盘原文').fill('');
  await btn(m,'问一问').click();
  assert.equal(await input.inputValue(),'');
  await submit('最近的复盘有哪些？');
  assert.equal(await turns.count(),2);
  await screenshot(m,'conversation');
  // Independent browser contexts with no shared cookies, local state or origin.
  const other=await person('member',1280);
  await open(other);
  const remote=modal(other);
  await remote.locator('.chat-turn').nth(1).waitFor();
  assert.equal(await remote.locator('.chat-feed').getByText(q,{exact:true}).count(),1);
  const admin=await person('admin',1280);
  await open(admin);
  assert.equal(await modal(admin).getByText(q,{exact:true}).count(),0);
  assert.equal(await btn(admin,q).count(),0);
  await admin.close();
  // Keep the first device busy so it cannot have read the other device's new round.
  await input.fill('最近的图文有哪些？');
  await box(other).fill('最近的训练有哪些？');
  await btn(other,'执行指令').click();
  await remote.locator('.chat-turn').nth(2).waitFor();
  await synced(other);
  await m.bringToFront();
  await m.evaluate(()=>window.dispatchEvent(new Event('focus')));
  assert.equal(await input.inputValue(),'最近的图文有哪些？');
  await btn(m,'执行指令').click();
  await p.locator('.chat-main').getByText(/另一台设备有新消息/).waitFor();
  assert.ok(await p.locator('.chat-thread button[aria-label^="删除对话"]').first().isDisabled());
  await p.locator('.chat-main').getByText('重新同步',{exact:true}).click();
  await turns.nth(3).waitFor();
  assert.equal(await turns.nth(2).locator('.chat-prompt').innerText(),'最近的训练有哪些？');
  await screenshot(m,'synced');
  await start();
  await submit('收藏第二个');
  await p.getByText(/没有可确定的目标/).waitFor();
  assert.equal(events.filter(e=>e[1]==='/api/v1/collections').length,0);
  await submit('最近三条视频');
  await p.locator('#cmd-2').waitFor();
  await toggle();
  await screenshot(m,'history');
  const history=p.getByRole('complementary');
  assert.equal(await history.locator('.chat-thread').count(),baseline+2);
  await btn(history,q).click();
  await turns.nth(3).waitFor();
  await m.reload();
  await open(m);
  await turns.first().waitFor();
  assert.equal(await p.getByText('还未发送的内容').count(),0);
  await toggle();
  await btn(history,'最近三条视频').click();
  await p.locator('#cmd-2').waitFor();
  await screenshot(m,'restored');
  await input.fill('把第二个视频加入收藏');
  await input.press('Enter');
  await p.waitFor({state:'hidden'});
  const saved=(await (await m.context().request.get(new URL('/api/v1/collections',m.url()).href)).json()).data;
  assert.equal(saved.filter(r=>r.sourceKind==='learning_post'&&r.source?.title==='正手出盘示范').length,1);
  await open(m);
  await toggle();
  assert.equal(await btn(history,'删除对话 '+q).count(),0);
  await btn(history,q).click();
  await turns.nth(3).waitFor();
  await toggle();
  await btn(history,'删除对话 '+q).click();
  await btn(history,'取消删除').click();
  await btn(history,'删除对话 '+q).click();
  await btn(history,'确认删除对话').click();
  await synced(m);
  await other.bringToFront();
  await other.evaluate(()=>window.dispatchEvent(new Event('focus')));
  await remote.locator('.chat-welcome').waitFor();
  assert.equal(await btn(other,q).count(),0);
  // A denial on the next poll must remove loaded history even while the user is typing.
  await btn(remote,'最近三条视频').click();
  await remote.locator('.chat-turn').first().waitFor();
  await other.route('**/api/v1/jarvis/history',route=>route.abort(),{times:1});
  await other.evaluate(()=>window.dispatchEvent(new Event('focus')));
  await remote.locator('.chat-main').getByText(/对话未同步/).waitFor();
  await box(other).fill('尚未发送');
  await other.route('**/api/v1/jarvis/history',async route=>{
    assert.equal(route.request().postDataJSON().action,'check');
    const req=route.request();
    await route.fulfill({status:403,headers:{'X-Kapok-Actor':req.headers()['x-kapok-actor']},
      json:{error:{code:'FORBIDDEN',message:'账号已暂停',retryable:false},requestId:'test'}});
  });
  await other.evaluate(()=>window.dispatchEvent(new Event('focus')));
  await remote.waitFor({state:'hidden'});
  await other.close();
  await m.reload();await open(m);await toggle();
  assert.equal(await history.locator('.chat-thread').count(),baseline+1);
  assert.equal(await btn(history,q).count(),0);
  await start();
  let hold;
  const pending=new Promise(resolve=>{hold=resolve;});
  await m.route('**/api/v1/jarvis/recent',async route=>{
    await pending;
    await route.abort().catch(()=>{});
  },{times:1});
  const started=m.waitForRequest(r=>r.url().endsWith('/jarvis/recent'));
  await input.fill('最近三条视频');
  await btn(m,'执行指令').click();
  await started;
  await btn(m,'停止回答').click();
  hold();
  assert.equal(await input.inputValue(),'最近三条视频');
  assert.equal(await turns.count(),0);
  assert.ok(events.every(e=>!e[1].endsWith('/web')&&!e[1].endsWith('/publication')));
  assert.deepEqual(failures,[]);
  console.log('PASS history, restore, delete, scoped actions',engine.name());
} catch(e){
  if(m)await m.screenshot({path:join(dir,'failure.png')}).catch(()=>{});
  console.error(e.stack.slice(0,600),failures);process.exitCode=1;
} finally{
  await writeFile(join(dir,'result.json'),JSON.stringify({events,failures},null,2));
  await browser.close();
  proxies.forEach(s=>s.close());
}
