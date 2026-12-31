import {test} from 'node:test';
import assert from 'node:assert/strict';
import {runTask} from './tasks.mjs';
import worker from './worker.mjs';
import {parallelResults, webSearch} from './search.mjs';

test('model output is data only, with no actor, publish instruction or tool',async()=>{
  const data={title:'耐心出盘',body:'我认为需要耐心倒盘。',category:'战术判断'};
  const draft=output=>runTask('draft','原文',{generate:async({prompt})=>{assert.equal(prompt,'原文');return output;}});
  assert.deepEqual(await draft(data),data);
  for(const extra of [{action:'publish'},{scope:'team'},{actor:'admin'},{category:'任意指令'},{body:''}])
    await assert.rejects(draft({...data,...extra}));
  await assert.rejects(runTask('publish','anything',{}));
  await assert.rejects(runTask('keywords','foo',{generate:()=>({keywords:['abc'],tool:'write'})}));
});
test('transcript is inert even with publish wording and never invokes generation',async()=>{
  assert.deepEqual(await runTask('transcribe','audio',{transcribe:async()=>({text:' 直接发布到队内动态：练习 ',action:'publish'})}),
    {text:'直接发布到队内动态：练习'});
  await assert.rejects(runTask('transcribe','audio',{transcribe:async()=>({text:' '})}));
});
test('external references are deduplicated https links and plain excerpts only',async()=>{
  const query='ultimate frisbee';
  const rows=['https://example.com','https://example.com/','javascript:alert(1)','https://member:secret@example.com','data:,text','http://example.com','not a URL'];
  const out=await runTask('web',query,{search:async q=>{
    assert.equal(q,query);
    return {results:rows.map(url=>({title:'T',url,content:'X'.repeat(300),action:'publish'}))};
  }});
  assert.deepEqual(out,{sources:[{title:'T',url:'https://example.com/',excerpt:'X'.repeat(220)}]});
});

test('rejects ungrounded keywords, non-speech and bad draft titles',async()=>{
  const input='今天练习破联防，先耐心倒盘。';
  for(const title of ['Why','，']) {
    const draft=await runTask('draft',input,{generate:()=>({title,category:'战术判断',body:input})});
    assert.equal(draft.title,'今天练习破联防');
  }
  for (const clause of ['这场比赛我们在防守的时候没有及时沟通','很长的口述'.repeat(20)]) {
    const result=await runTask('draft',clause+',下次要提醒队友。',{generate:()=>({
      title:'Why',body:clause,category:'团队配合'
    })});
    assert.equal(result.title,clause.length<=30 ? clause : '团队配合复盘');
  }
  const original='嗯换防沟通更好了,下次要提醒队友。';
  const rewritten=await runTask('draft',original,{generate:()=>({
    title:'下场比赛',category:'团队配合',body:'下次比赛，我会提醒队友 3 次。'
  })});
  assert.equal(rewritten.body,original);
  assert.equal(rewritten.title,'换防沟通更好了');
  const terms=keywords=>runTask('keywords',input,{generate:()=>({keywords})});
  await assert.rejects(terms(['长传']));
  assert.deepEqual(await terms(['破联防','长传','破联防']),{keywords:['破联防']});
  for(const text of ['...','请点赞订阅转发打赏'])
    await assert.rejects(runTask('transcribe','audio',{transcribe:()=>({text})}));
});

test('search accepts JSON and event streams, only sends the submitted query and never follows redirects',async()=>{
  const query='WFDF rules';
  const payload=JSON.stringify({results:[{url:'https://example.com',title:'Rules',excerpts:['## Rules','of Ultimate']}]});
  const message=JSON.stringify({id:1,result:{content:[{type:'text',text:payload}]}});
  const expected={results:[{url:'https://example.com',title:'Rules',content:'Rules of Ultimate'}]};
  assert.deepEqual(parallelResults(message),expected);
  assert.deepEqual(await webSearch(query,{secret:'private'},async (url,init)=>{
    assert.equal(url,'https://mcp.parallel.ai/mcp');
    assert.equal(init.redirect,'manual');
    assert.equal(init.headers['x-api-key'],undefined);
    assert.deepEqual(JSON.parse(init.body).params,{name:'web_search',arguments:{objective:query,search_queries:[query]}});
    return new Response(': ping\r\n\r\nevent: message\r\ndata: '+message+'\r\n\r\n');
  }),expected);
  for(const bad of ['{}','{"id":1,"error":{}}','{"id":1,"result":{"isError":true}}','data: not JSON'])
    assert.throws(()=>parallelResults(bad));
  for(const env of [{},{TAVILY_API_KEY:'example'}]){
    const urls=[];
    await assert.rejects(webSearch(query,env,async url=>{urls.push(url);return Response.redirect('https://example.com');}));
    assert.deepEqual(urls,[env.TAVILY_API_KEY?'https://api.tavily.com/search':'https://mcp.parallel.ai/mcp']);
  }
});

test('indirect suggestions must be verbatim, cannot report a successful action or provide a destination',async()=>{
  const input='我打算在这篇复盘下面留一句，今天没有及时沟通。';
  const suggest=(reply,extra={})=>runTask('interpret',input,{generate:()=>({
    mode:'comment_preview',kind:'reflection',keywords:[],reply,...extra,
  })});
  assert.deepEqual(await suggest('今天没有及时沟通'),{mode:'comment_preview',kind:'all',keywords:[],reply:'今天没有及时沟通'});
  assert.equal((await suggest('今天及时沟通')).reply,'');
  assert.equal((await suggest(input)).reply,'');
  await assert.rejects(suggest('今天没有及时沟通',{target:'injected'}));
  assert.equal((await suggest('已经帮你发布评论',{mode:'general'})).reply,'');
});

test('only conversation interpretation uses the supplied general context',async()=>{
  const context=[{question:'什么是联防',reply:'以区域为单位的防守'}];
  const result=await runTask('interpret','再举个例子',{context,generate:({prompt})=>{
    assert.deepEqual(JSON.parse(prompt),{context,question:'再举个例子'});
    return {mode:'general',kind:'all',keywords:[],reply:'例如分区保护场地。'};
  }});
  assert.match(result.reply,/分区/);
  await runTask('web','飞盘规则',{context,search:q=>{assert.equal(q,'飞盘规则');return {results:[]};}});
});

test('GPT may propose read or compose, never run a tool or invent team results',async()=>{
  const plan={mode:'general',kind:'video',keywords:['上传','编造'],reply:'最近上传了三部短片'};
  const ask=reply=>runTask('interpret','最近小伙伴上传了啥片子？',{generate:()=>reply});
  assert.deepEqual(await ask(plan),{mode:'search',kind:'video',keywords:['上传'],reply:''});
  for(const mode of ['web','publish','bookmark','remove'])await assert.rejects(ask({...plan,mode}));
  await assert.rejects(ask({...plan,actor:'admin'}));
  const prompt=JSON.stringify({question:'怎么破联防',documents:[{n:1,excerpt:'耐心倒盘后向前传。'}]});
  const read=quote=>runTask('answer',prompt,{generate:()=>({n:1,answer:'先耐心倒盘',quote})});
  assert.equal((await read('耐心倒盘')).answer,'先耐心倒盘 [1]');
  assert.equal((await read('冲刺')).answer,'');
  assert.equal((await read('')).answer,'');
  const docs=JSON.stringify({documents:[{n:1,excerpt:'倒盘后直传。'},{n:2,excerpt:'耐心倒盘，注意弱侧。'}]});
  const cite=(n,answer,quote='注意弱侧')=>runTask('answer',docs,{generate:()=>({n,quote,answer})});
  assert.equal((await cite(2,'注意弱侧')).answer,'注意弱侧 [2]');
  assert.equal((await cite(1,'注意弱侧','注意弱侧')).answer,'');
  assert.equal((await cite(1,'注意弱侧','倒盘')).answer,'');
  for(const msg of ['见 09:30','三分十五秒','已发布','已帮你加入收藏','见 https://example.com']) {
    assert.equal((await cite(2,msg)).answer,'',msg);
  }
});

test('installed AI SDK encodes a typed request for the binding and rejects malformed replies',async()=>{
  const input='换防时需要沟通。';
  const note={title:'换防',category:'团队配合',body:input};
  const calls=[];
  const invoke=async(task,output)=>worker.fetch(new Request('https://jarvis.internal/'+task,{
    method:'POST',body:JSON.stringify({input:task==='transcribe'?'YQ==':input}),
  }),{AI:{run(model,body,options){
    calls.push({model,body,options});
    return task==='transcribe'?{text:input}:Response.json({response:JSON.stringify(output)});
  }}});
  assert.deepEqual(await (await invoke('draft',note)).json(),note);
  assert.equal(calls[0].model,'@cf/openai/gpt-oss-20b');
  assert.equal(calls[0].body.response_format.type,'json_schema');
  assert.equal(calls[0].options.returnRawResponse,true);
  assert.equal((await invoke('draft',{...note,body:null})).status,502);
  assert.deepEqual(await (await invoke('keywords',{keywords:['换防']})).json(),{keywords:['换防']});
  assert.deepEqual(await (await invoke('transcribe')).json(),{text:input});
  assert.equal(calls.at(-1).body.audio,'YQ==');
  assert.equal(calls.at(-1).body.vad_filter,true);
  assert.equal((await invoke('publish')).status,502);
  assert.equal(calls.length,4);
});
