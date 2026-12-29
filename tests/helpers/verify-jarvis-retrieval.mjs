// Test a local build and synthetic account only. No team or external traffic.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {startSharingProxy} from './sharing-browser-proxy.mjs';
import {timeLabel} from '../../app/workspace-ui/timepoints.js';

const [key,dir]=process.argv.slice(2);
if(!/^retrieval-\d+$/.test(key||'')||!dir)throw Error('Supply the local fixture name and a fresh report directory.');
await mkdir(dir);
const {docs,queries}=JSON.parse(await readFile(new URL('../fixtures/jarvis-retrieval.json',import.meta.url),'utf8'));
const targets=JSON.parse(await readFile('.sites-runtime/'+key+'/targets.json','utf8'));
const {chromium,webkit}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH||'playwright');
const engine=process.env.JARVIS_BROWSER==='webkit'?webkit:chromium;
const browser=await engine.launch(engine===chromium?{channel:'chrome'}:{});
const proxy=await startSharingProxy({role:'member',upstream:'http://127.0.0.1:8790'});
const url='http://127.0.0.1:'+proxy.address().port;
const p=await browser.newPage({viewport:{width:engine===webkit?390:1280,height:844},serviceWorkers:'block'});
const failures=[],queriesSent=[],trials=[],local=[];
p.setDefaultTimeout(12000);
p.on('pageerror',e=>failures.push(e.message));
p.on('request',r=>{
  if(r.url().includes('/api/v1/jarvis/'))queriesSent.push(r.url().split('/').pop());
});
const p95=times=>[...times].sort((a,b)=>a-b)[Math.ceil(times.length*.95)-1];
try{
  await p.route('**/*',route=>new URL(route.request().url()).origin===url?route.continue():route.abort());
  await p.goto(url+'/home');
  await p.getByRole('button',{name:'搜索工作区'}).click();
  const modal=p.getByRole('dialog',{name:'Jarvis'});
  const input=modal.getByLabel('搜索训练、复盘或页面');
  await input.waitFor();
  // Reusing a fixture may restore another browser's last result and recheck it.
  await modal.getByRole('button',{name:'新对话',exact:true}).click();
  await modal.locator('.chat-welcome').waitFor();
  queriesSent.length=0;
  // Measure from input to the frame after the local result is rendered. No service call needed.
  for(let i=0;i<30;i++){
    const title=docs[i%6][1];
    local.push(await input.evaluate(async (el,text)=>{
      const start=performance.now();
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(el,text);
      el.dispatchEvent(new Event('input',{bubbles:true}));
      const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
      do{
        await frame();
        if(performance.now()-start>2000)throw Error('Expected local result missing');
      }while(!document.querySelector('.chat-preview #cmd-0')?.textContent.includes(text));
      await frame();
      return Math.round(performance.now()-start);
    },title));
  }
  await input.fill('');
  assert.ok(queriesSent.every(x=>x==='history'));
  for(const [text,index] of queries){
    if(!trials.length){
      await input.dispatchEvent('compositionstart');
      await input.fill('zhengshou');
      await p.waitForTimeout(390);
      assert.ok(queriesSent.every(k=>k==='history'),'IME preview sent a partial word');
    }
    const start=performance.now();
    const response=p.waitForResponse(r=>r.url().endsWith('/jarvis/search'));
    await input.fill(text);
    if(!trials.length)await input.dispatchEvent('compositionend',{data:text});
    assert.equal((await response).status(),200);
    await modal.locator('.chat-preview .chat-inline').waitFor();
    const rows=await modal.locator('.chat-preview .jarvis-row > button:first-child').allTextContents();
    const [kind,title]=docs[index];
    const stamp=new URL(targets[index],url).searchParams.get('t');
    const label=kind==='clip'?'讨论 · '+timeLabel(Number(stamp)):({reflection:'复盘',training:'训练',announcement:'公告'})[kind];
    const rank=rows.findIndex(r=>r.includes(title)&&r.endsWith(label))+1;
    trials.push({index,text,rank,ms:Math.round(performance.now()-start)});
    if(index===16)await p.screenshot({path:dir+'/related.png',animations:'disabled'});
    await input.fill('');
  }
  assert.ok(queriesSent.every(k=>['history','search'].includes(k)));
  const summary={engine:engine.name(),top1:trials.filter(r=>r.rank===1).length,top3:trials.filter(r=>r.rank>0&&r.rank<=3).length,
    localP95:p95(local),previewP95:p95(trials.map(t=>t.ms)),searches:queriesSent.filter(k=>k==='search').length};
  console.log(JSON.stringify(summary));
  assert.equal(summary.searches,queries.length);
  assert.ok(summary.top3>=36);
  assert.ok(summary.localP95<100);
  // In this local build no assistant is bound. A submitted question goes directly
  // to answer, then retrieves fresh sources once if the model is unavailable.
  const sent=queriesSent.length;
  const unavailable=p.waitForResponse(r=>r.url().endsWith('/jarvis/answer'));
  await input.fill('如何练习三人杯横移和补位？');
  await input.press('Enter');
  assert.equal((await unavailable).status(),503);
  await modal.locator('.chat-turn .jarvis-row').filter({hasText:docs[3][1]}).first().waitFor();
  assert.deepEqual(queriesSent.slice(sent).filter(k=>k!=='history'),['answer','search']);
  console.log('PASS no partial IME lookup and fresh retrieval on unavailable model');
  const [question,target]=queries.find(([,i])=>i===16);
  // The new topic starts with 那 and should use the same terms shown in preview.
  await input.fill('那'+question);
  await input.press('Enter');
  const result=modal.locator('.chat-turn .jarvis-row > button:first-child').filter({hasText:docs[target][2]});
  await result.first().click();
  await p.waitForURL(u=>u.hash==='#'+targets[target]);
  console.log('PASS correct video, comment and timestamp after switching topics');
  // Bookmark the first of two moments in the same video. Only an explicit
  // confirmation for the matching moment may remove this synthetic bookmark.
  const patches=[];
  p.on('request',r=>{
    if(r.method()==='PATCH'&&r.url().includes('/api/v1/collections/'))patches.push(r.url());
  });
  const moments=async()=>{
    await p.getByRole('button',{name:'搜索工作区'}).click();
    await modal.getByRole('button',{name:'新对话',exact:true}).click();
    await modal.locator('.chat-welcome').waitFor();
    await input.fill('阿树反手假动作走步的片段在哪儿');
    await input.press('Enter');
    const rows=modal.locator('.chat-turn .jarvis-row');
    await rows.nth(1).waitFor();
    assert.ok((await rows.nth(0).textContent()).includes('14:07'));
    assert.ok((await rows.nth(1).textContent()).includes('14:54'));
  };
  await p.goto(url+'/home');
  await moments();
  await input.fill('收藏第一个视频');
  await input.press('Enter');
  await modal.waitFor({state:'hidden'});
  await moments();
  await input.fill('取消收藏第二个视频');
  await input.press('Enter');
  await modal.getByRole('alert').filter({hasText:/14:07.*14:54.*保留/}).waitFor();
  const confirm=modal.getByRole('button',{name:'确认取消收藏',exact:true});
  assert.equal(await confirm.count(),0);
  assert.equal(patches.length,0);
  await input.fill('取消收藏第一个视频');
  await input.press('Enter');
  await confirm.waitFor();
  assert.ok((await modal.locator('.jarvis-actions').textContent()).includes('14:07'));
  await confirm.click();
  await modal.waitFor({state:'hidden'});
  assert.equal(patches.length,1);
  assert.deepEqual(failures,[]);
  console.log('PASS no cross-timestamp deletion and explicit matching removal');
}catch(e){
  await p.screenshot({path:dir+'/failure.png'}).catch(()=>{});
  throw e;
}finally{
  await writeFile(dir+'/result.json',JSON.stringify({trials,local,failures,queriesSent},null,2));
  await browser.close();proxy.close();
}
