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
const id=Date.now().toString(36);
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
}
async function send(p,task,action=()=>btn(p,'执行指令').click()){
  const next=p.waitForResponse(r=>r.url().endsWith('/jarvis/'+task));
  await action();
  const response=await next;
  assert.equal(response.status(),200,task);
  return (await response.json()).data;
}
async function screenshot(p,label){
  assert.ok(await modal(p).evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await p.screenshot({path:join(dir,label+'.png'),animations:'disabled'});
  console.log('PASS',label);
}
let m;
try{
  m=await person('member',390);
  const a=await person('author',1280);
  const q='查询最近发的视频有哪些。';
  const list=async ()=>{
    await open(m,q);
    await btn(m,'执行指令').click();
    await modal(m).locator('#cmd-2').waitFor();
    const titles=await modal(m).locator('.chat-turn').last().locator('.jarvis-row button:first-child').allTextContents();
    assert.deepEqual(titles.map(t=>['广州比赛下半场','正手出盘示范','反手长传'].find(v=>t.includes(v))),['广州比赛下半场','正手出盘示范','反手长传']);
    assert.ok(!m.url().includes('/trainings/'));
  };
  await list();
  assert.ok(!events.some(e=>e[1].includes('/jarvis/')&&!e[1].endsWith('/recent')&&!e[1].endsWith('/history')));
  await screenshot(m,'recent');
  // A new submission, after the preview settles, must fetch the latest visibility.
  await box(m).fill(q);
  await modal(m).locator('.chat-preview #cmd-2').waitFor();
  await m.route('**/api/v1/jarvis/recent',async route=>{
    const response=await route.fetch();
    const json=await response.json();
    assert.equal(json.data.length,3);
    await route.fulfill({response,json:{...json,data:[]}});
  },{times:1});
  await box(m).press('Enter');
  await modal(m).getByText(/没有找到符合条件的视频/).waitFor();
  assert.equal(await modal(m).locator('.jarvis-row').count(),0);
  await box(m).fill(q);
  await box(m).press('Enter');
  await modal(m).locator('#cmd-2').waitFor();
  const actions=()=>events.filter(e=>!e[1].endsWith('/history')).length;
  const prior=actions();
  await box(m).fill('收藏第二篇复盘');
  await box(m).press('Enter');
  await modal(m).getByText(/没有可确定的目标/).waitFor();
  await box(m).fill('把第一个视频和第二个复盘整理成合集');
  await box(m).press('Enter');
  await modal(m).getByText(/再指定刚才的序号/).waitFor();
  assert.equal(actions(),prior);
  await box(m).fill('把第二个视频加入收藏');
  await box(m).press('Enter');
  await modal(m).waitFor({state:'hidden'});
  await m.reload();
  const saved=(await (await m.context().request.get(new URL('/api/v1/collections',m.url()).href)).json()).data;
  assert.equal(saved.filter(r=>r.sourceKind==='learning_post' && r.source?.title==='正手出盘示范').length,1);
  console.log('PASS bookmark readback');
  await list();
  await box(m).fill('把第一个和第二个整理成合集');
  await box(m).press('Enter');
  await m.waitForURL(/#\/collections\/new\?pick=/);
  const selected=m.getByRole('region',{name:'已选目录'}).getByRole('listitem');
  await selected.nth(1).waitFor();
  assert.deepEqual(await selected.locator('strong').allTextContents(),['广州比赛下半场','正手出盘示范']);
  console.log('PASS collection selection');
  await open(m,'我们之前是怎么破联防的？');
  const answer=await send(m,'answer');
  assert.equal(answer.rows[0].at,215);
  assert.match(answer.rows[0].excerpt,/弱侧/);
  await modal(m).locator('#cmd-0').waitFor();
  await screenshot(m,'answer');
  await m.keyboard.press('Escape');
  const note='传接回顾'+id;
  await open(m,'直接发：'+note+'。注意沟通。');
  await btn(m,'发布到队内动态').click();
  await m.getByRole('heading',{name:note,exact:true}).waitFor();
  const verify=async q=>{
    await open(a);
    const response=a.waitForResponse(r=>r.url().endsWith('/jarvis/search')&&r.request().postDataJSON().terms.flat().includes(q));
    await box(a).fill(q);
    assert.equal((await (await response).json()).data.length,1);
    await modal(a).locator('#cmd-0').click();
    await a.getByRole('heading',{name:q,exact:true}).waitFor();
    console.log('PASS teammate readback',q);
  };
  await verify(note);
  await open(m);
  await btn(m,'想和写').click();
  await m.getByLabel('复盘原文').fill('这场比赛我们在防守的时候没有及时沟通，下次要提醒队友。');
  const draft=await send(m,'draft',()=>btn(m,'整理成复盘').last().click());
  assert.match(draft.body,/没|未|不/);
  const review='防守复盘'+id;
  await modal(m).getByLabel('标题').fill(review);
  await screenshot(m,'review');
  await btn(m,'发布到队内动态').click();
  await m.getByRole('heading',{name:review,exact:true}).waitFor();
  await verify(review);
  await open(m);
  await btn(m,'想和写').click();
  const raw='原文直发'+id;
  await m.getByLabel('复盘原文').fill(raw+'。多提醒身边队友。');
  await btn(m,'原文发到队内动态').click();
  await m.getByRole('heading',{name:raw,exact:true}).waitFor();
  await verify(raw);
  await open(m);
  for(const mode of ['问一问','联网']) {
    await btn(m,mode).click();
    const field=mode==='联网'?modal(m).getByLabel('公开搜索词'):box(m);
    for(const suffix of ['算了不要联网','别把这段发到网上','改成只在队里查','还是别了']) {
      await field.fill('联网查一下测试，'+suffix);
      await field.press('Enter');
      await modal(m).getByText(/未发送联网请求/).waitFor();
    }
  }
  await btn(m,'问一问').click();
  assert.ok(!events.some(e=>e[1].endsWith('/jarvis/web')));
  await box(m).fill('联网查一下 WFDF Ultimate rules 2025');
  const web=await send(m,'web');
  assert.ok(web.sources.length>0);
  await modal(m).locator('.jarvis-link').first().waitFor();
  await screenshot(m,'web');
  assert.ok(await box(m).isVisible());
  await m.keyboard.press('Escape');
  await open(m,'什么是飞盘比赛中的联防？');
  await send(m,'interpret');
  await modal(m).getByText(/GPT 通用回答/).waitFor();
  const follow='换一种说法解释一下';
  await box(m).fill(follow);
  const request=m.waitForRequest(r=>r.url().endsWith('/jarvis/interpret'));
  await send(m,'interpret');
  const body=(await request).postDataJSON();
  assert.equal(body.input,follow);
  assert.equal(body.context.length,1);
  assert.equal(body.context[0].question,'什么是飞盘比赛中的联防？');
  assert.ok(body.context[0].reply.length>0);
  await modal(m).locator('.chat-turn').last().getByText(/GPT 通用回答/).waitFor();
  await screenshot(m,'general');
  await m.keyboard.press('Escape');
  await open(m,'帮我直接发：今天要注意换防，还是先不要发。');
  assert.equal(await btn(m,'发布到队内动态').count(),0);
  await box(m).press('Enter');
  await m.getByLabel('复盘原文').waitFor();
  assert.equal(await btn(m,'原文发到队内动态').count(),0);
  assert.equal(events.filter(e=>e[1].endsWith('/publication')&&e[2]===200).length,3);
  assert.deepEqual(failures,[]);
  console.log('PASS',engine.name());
} catch(e){
  if(m)await m.screenshot({path:join(dir,'failure.png')}).catch(()=>{});
  console.error(e.message.slice(0,380));process.exitCode=1;
} finally{
  await writeFile(join(dir,'result.json'),JSON.stringify({events,failures},null,2));
  await browser.close();
  proxies.forEach(s=>s.close());
}
