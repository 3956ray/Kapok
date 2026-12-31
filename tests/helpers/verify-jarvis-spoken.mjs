// Local built app + synthetic ask fixture. Block all non-loopback browser traffic.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir } from 'node:fs/promises';
import { startSharingProxy } from './sharing-browser-proxy.mjs';

const dir=process.argv[2];
if(!dir)throw Error('Supply a new evidence directory');
await mkdir(dir);
const {chromium,webkit}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH||'playwright');
const engine=process.env.JARVIS_BROWSER==='webkit'?webkit:chromium;
const browser=await engine.launch(engine===chromium?{channel:'chrome'}:{});
const upstream='http://127.0.0.1:8790';
const servers=[];
const suffix=Date.now().toString(36);
const text='检查队内评论'+suffix;
const note='只给自己看'+suffix;
const failures=[], requests=[];
async function person(role,width) {
  const proxy=await startSharingProxy({upstream,role});
  servers.push(proxy);
  const root='http://127.0.0.1:'+proxy.address().port;
  const page=await browser.newPage({viewport:{width,height:844},serviceWorkers:'block'});
  page.setDefaultTimeout(10000);
  await page.route('**/*',route=>new URL(route.request().url()).origin===root?route.continue():route.abort());
  // Synthetic videos have no real covers. Don't let remote image retries block API requests.
  await page.route(root+'/api/v1/video-covers/**',route=>route.fulfill({status:204}));
  // Simulate external media duration only, not the discussion or collection APIs.
  const me=await page.request.get(root+'/api/v1/me');
  await page.route(root+'/api/v1/media/bilibili-duration**',route=>route.fulfill({
    headers:{'X-Kapok-Actor':me.headers()['x-kapok-actor']},json:{data:{duration:3600}},
  }));
  page.on('pageerror',e=>failures.push(e.message));
  page.on('request',req=>{
    if(req.method()==='POST')requests.push([new URL(req.url()).pathname,req.postData()||'']);
  });
  await page.goto(root+'/home');
  const btn=name=>page.getByRole('button',{name,exact:true});
  const modal=page.getByRole('dialog',{name:'Jarvis'});
  const box=modal.getByLabel('搜索训练、复盘或页面');
  async function open(value){
    await btn('搜索工作区').click();
    await box.fill(value);
    await box.press('Enter');
  }
  return {page,btn,modal,box,open,root};
}
try {
  const a=await person('member',390),b=await person('author',1280);
  await a.open('最近三条视频');
  const first=a.modal.locator('.chat-turn').last().locator('.jarvis-row button').filter({hasText:'广州比赛下半场'});
  await first.click();
  await a.page.getByText(/破联防时先连续倒盘/).first().waitFor();
  const url=new URL(a.page.url());
  const sendCount=()=>requests.filter(([path])=>path.endsWith('/comments')).length;
  await a.open('给这个视频留个言，算了别发');
  await a.modal.getByRole('alert').waitFor();
  assert.equal(sendCount(),0);
  const before=performance.now();
  await a.box.fill('嗯，麻烦你帮我评论一下：'+text);
  await a.box.press('Enter');
  const body=a.modal.getByLabel('评论内容');
  await body.waitFor();
  console.log('preview ms',Math.round(performance.now()-before));
  assert.equal(await body.inputValue(),text);
  assert.equal(sendCount(),0);
  assert.ok(await a.modal.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await a.page.screenshot({path:dir+'/comment.png'});
  await a.btn('发送评论').click();
  await a.modal.waitFor({state:'hidden'});
  await a.page.getByText(text,{exact:true}).first().waitFor();
  assert.equal(sendCount(),1);
  const path=requests.find(([path])=>path.endsWith('/comments'))[0];
  const vid=path.split('/').at(-2);
  const thread=async()=> (await (await b.page.request.get(b.root+'/api/v1/page-read/video-discussion/'+vid)).json()).data.value;
  const added=(await thread()).find(c=>c.text===text);
  assert.ok(added);
  await b.page.goto(b.root+url.pathname+url.hash+'&comment='+added.id);
  await b.page.getByText(text,{exact:true}).first().waitFor();
  await b.open('回复这条评论：谢谢提醒');
  assert.equal(await b.modal.getByLabel('回复内容').inputValue(),'谢谢提醒');
  await b.page.screenshot({path:dir+'/reply.png'});
  await b.btn('发送回复').click();
  await b.modal.waitFor({state:'hidden'});
  assert.ok((await thread()).some(row=>row.rootId===added.id && row.text==='谢谢提醒'));
  const duration=a.page.waitForResponse(r=>r.url().includes('/media/bilibili-duration'));
  await a.open('在两分五秒做个标记，'+note);
  await duration;
  assert.equal(await a.modal.getByLabel(/私人备注/).inputValue(),note);
  await a.modal.getByText(/2:05/).first().waitFor();
  await a.page.screenshot({path:dir+'/mark.png'});
  await a.btn('保存私人标记').click();
  await a.modal.waitFor({state:'hidden'});
  const saved=(await (await a.page.request.get(a.root+'/api/v1/collections')).json()).data;
  assert.ok(saved.some(r=>r.sourceId===vid && r.privateNote===note && r.timestampSec===125));
  assert.ok(!(await thread()).some(row=>row.text?.includes(note)));
  assert.equal(sendCount(),2);
  if(process.argv.includes('--sequence')) {
    const savedVideos=async()=> (await (await a.page.request.get(a.root+'/api/v1/collections')).json()).data.filter(r=>r.sourceKind==='video');
    const saves=()=>requests.filter(([path])=>path.endsWith('/collections')).length;
    const before=saves();
    const command=async text=>{await a.box.fill(text);await a.box.press('Enter');};
    await a.open('帮我找最新的三次训练，然后把最近三次训练中的第二个视频收藏起来');
    await a.modal.getByText('视频 2 · 已收藏到成长记录',{exact:true}).waitFor();
    const list=a.modal.locator('.chat-turn').filter({hasText:'按训练日期'}).last();
    assert.deepEqual(await list.locator('.jarvis-row em').filter({hasText:/视频 \d/}).allTextContents(),
      ['视频 1 · 反手长传','视频 2 · 切入时机','视频 3 · 广州比赛下半场']);
    assert.equal(saves(),before+1);
    const one=await savedVideos();
    assert.equal(one.length,2);
    assert.equal(one.find(r=>r.sourceId!==vid).source.title,'切入时机');
    await a.page.screenshot({path:dir+'/sequence.png'});
    await command('帮我找最近三次训练，按日期从新到旧排序，最后告诉我结果');
    await a.modal.locator('.chat-turn').filter({hasText:'帮我找最近三次训练，按日期从新到旧排序，最后告诉我结果'}).locator('.jarvis-row').nth(2).waitFor();
    await command('把第一个视频收藏起来');
    await a.modal.getByText('视频 1 · 已收藏到成长记录',{exact:true}).waitFor();
    assert.equal(saves(),before+2);
    const two=await savedVideos();
    assert.equal(two.find(r=>!one.some(o=>o.sourceId===r.sourceId)).source.title,'反手长传');
    await command('先查找最近三次训练，按训练日期从新到旧排序，然后把第二个视频收藏起来，最后告诉我结果');
    await a.modal.getByText(/视频 2 · 已在收藏中/).waitFor();
    await command('请先查一下最近三次训练，按照训练日期从新到旧排好，然后把第二场训练里的第一个视频加到我的收藏里。');
    await a.modal.getByText(/视频 2 · 已在收藏中/).nth(1).waitFor();
    await command('麻烦你帮我把第二个视频取消收藏。');
    await a.modal.getByText(/取消收藏「切入时机」/).waitFor();
    await a.btn('保留').click();
    await command('帮我把第二个视频先别收藏');
    await a.modal.getByText(/未更改收藏/).waitFor();
    await command('帮我联网搜一下咱们上周六训练视频里那段没公开的战术');
    await a.modal.getByText(/未发送联网请求/).waitFor();
    await a.box.fill('直接发到队内动态：下周在一号场训练不对时间还没定');
    assert.equal(await a.btn('发布到队内动态').count(),0);
    assert.deepEqual(await savedVideos(),two);
    console.log('PASS long command, trailing removal confirmation, negation, corrected publish and blocked private search');
    await command('帮我找最近三次训练，然后别收藏第二个视频');
    await a.modal.getByText(/没有执行收藏/).waitFor();
    await command('收藏第四个视频');
    await a.modal.getByText(/无法确定唯一的视频/).waitFor();
    assert.equal(saves(),before+2);
    assert.ok((await savedVideos()).some(r=>r.sourceId===vid&&r.privateNote===note&&r.timestampSec===125));
    console.log('PASS date order, #2 same message, #1 follow-up, four clauses, no duplicate, negation, out of bounds and original note');
  }
  for(const [path,body] of requests)if(path.includes('/jarvis/')) {
    assert.ok(!body.includes(text)&&!body.includes(note));
    assert.ok(!/\/(interpret|draft|web|answer)$/.test(path));
  }
  assert.deepEqual(failures,[]);
  console.log('PASS comment preview, cancellation, peer readback, targeted reply, private timestamp and history isolation');
} finally {
  await browser.close();
  for(const server of servers)server.close();
}
