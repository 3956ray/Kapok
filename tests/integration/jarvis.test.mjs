import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSharingFixture, principals, versions, syntheticContent } from '../helpers/sharing-browser-fixture.mjs';
import { createService } from '../../lib/server/domain.ts';
import { actorKey } from '../helpers/identity-fixture.mjs';
import { dispatchApi } from '../../lib/server/http.ts';
import { saveNote, prepareSave } from '../../app/workspace-ui/growth.js';
import { sameVideos, trainingVideo, videoOrder } from '../../app/workspace-ui/jarvis-sequence.js';
import { storedTurn } from '../../lib/jarvis-turn.js';
import { catalog, freshBookmarks, pendingPublication, localMatches, keywords, parseRequest, resolveTarget, resultEntry, ensureBookmark, suggestNote } from '../../app/workspace-ui/jarvis-model.js';

const {admin,author,member,outsider}=principals;
async function fixture(t) {
  const f=await createSharingFixture();
  t.after(f.dispose);
  return f;
}
test('Jarvis search honors current read grants, private notes, epoch and announcement status',async t=>{
  const {service:s}=await fixture(t);
  const find=()=>s.jarvis(member,'search',{terms:[['破联防']]});
  let n=await s.saveReflection(author,null,{...syntheticContent,text:'破联防'},'n');
  assert.deepEqual(await find(),[]);
  n=await s.shareReflection(author,n.id,{...versions(n),scope:'team'},'share');
  assert.deepEqual((await find()).map(x=>x.id),[n.id]);
  assert.deepEqual((await s.jarvis(member,'search',{terms:[['07号'],['2026-10-19'],['复盘']]})).map(x=>x.id),[n.id]);
  await s.saveCollection(member,null,{sourceKind:'reflection',sourceId:n.id,privateNote:'私人标记',timestampSec:null},'saved');
  assert.deepEqual(await s.jarvis(admin,'search',{terms:[['私人标记']]}),[]);
  const cached={saved:{x:{title:n.title,href:'/notes/'+n.id,note:'私人标记',sourceKind:'reflection',sourceId:n.id}},savedCollections:{}};
  const lookup=q=>freshBookmarks({read:()=>s.listCollections(member)},cached,q,keywords(q));
  assert.equal((await lookup('私人标记'))[0].to,'/notes/'+n.id);
  assert.equal((await lookup(n.title))[0].title,n.title);
  await s.shareReflection(author,n.id,{...versions(n),scope:'private'},'unshare');
  assert.deepEqual(await lookup(n.title),[]);
  assert.deepEqual(await lookup('私人标记'),[]);
  await s.saveAnnouncement(admin,null,{title:'公告',text:'破联防',status:'draft'},'a');
  assert.deepEqual(await find(),[]);
  await assert.rejects(s.jarvis(outsider,'search',{terms:[['破联防']]}));
  await assert.rejects(s.jarvis(member,'search',{terms:[['']]}),{code:'INVALID_INPUT'});
  await assert.rejects(s.jarvis(member,'web',{input:'资料'}),{code:'SERVICE_UNAVAILABLE'});
});

test('real mobile wording lists videos by publication, mixes both sources and fences withdrawn rows',async t=>{
  const {service:s,db,ids}=await fixture(t);
  const q='查询最近发的视频有哪些。';
  const request=parseRequest(q);
  assert.deepEqual(request.recent,{kind:'video',count:10,mine:false,filter:''});
  for (const text of ['最近小伙伴上传了啥片子？','我们最近上传了哪些视频？','看下最新的录像','有哪些新视频','视频有哪些',
    '告诉我最近发的视频有哪些','请问，最近队伍发了哪些视频','请查最近发的视频都有些什么？',
    '请问最近发了什么视频？','我想知道最近发的视频有哪些','可以帮我查一下最近都发了什么视频嘛']) {
    assert.deepEqual(parseRequest(text).recent,request.recent,text);
  }
  assert.equal(parseRequest('最近的长传视频').recent.filter,'长传');
  assert.equal(parseRequest('我最近发的比赛视频').recent.mine,true);
  assert.equal(parseRequest('最近三条视频').recent.count,3);
  assert.equal(parseRequest('最近的复盘有哪些？').recent.kind,'reflection');
  const find=(who=member,params={})=>s.jarvis(who,'recent',{...request.recent,...params});
  assert.deepEqual(await find(),[]);
  await assert.rejects(find(outsider));
  await assert.rejects(find(member,{count:31}),{code:'INVALID_INPUT'});
  await assert.rejects(find(member,{kind:'bogus'}),{code:'INVALID_INPUT'});
  const add=async (title,date,key)=>{
    const tr=await s.saveTraining(admin,null,{title,description:'练习',date,status:'published'},'training-'+key);
    return s.addVideo(admin,tr.id,{title,source:'bilibili',url:'https://www.bilibili.com/video/'+key+'/',position:0},key);
  };
  const old=await add('后记事，先发布','2026-12-31','BV1xx411c7mD');
  const fresh=await add('比赛：新发布','2026-09-01','BV1xx411c7mE');
  const post=await s.saveLearningPost(author,null,{kind:'video',category:'基本功',title:'反手示范',video:{source:'youtube',url:'https://youtu.be/dQw4w9WgXcQ'}},'post');
  await s.publishLearningPost(author,post.id,{expectedVersion:post.version,expectedMembershipEpoch:post.membershipEpoch},'pub');
  await db.prepare("UPDATE video_events SET published_at=CASE video_id WHEN ? THEN '2021-01-01' ELSE '2030-02-01' END").bind(old.id).run();
  const rows=await find();
  assert.deepEqual(rows.map(r=>r.title),['比赛：新发布','反手示范','后记事，先发布']);
  assert.equal(resultEntry(rows[0]).ref.id,fresh.id);
  assert.equal(resultEntry(rows[1]).to,'/trainings/'+post.id);
  assert.equal((await find(member,{count:1})).length,1);
  assert.equal((await find(member,{filter:'比赛'})).length,1);
  assert.deepEqual((await find(author,{mine:true})).map(r=>r.id),[post.id]);
  await db.prepare("UPDATE memberships SET status='paused' WHERE user_id=?").bind(ids.author).run();
  await db.prepare("UPDATE videos SET status='deleted' WHERE id=?").bind(fresh.id).run();
  assert.deepEqual((await find()).map(r=>r.video),[old.id]);
});

test('training commands compose reads, date ordering and exactly one scoped bookmark',()=>{
  const request={kind:'training',count:3,mine:false,filter:''};
  assert.deepEqual(parseRequest('查询训练档案').recent,{...request,count:10});
  assert.equal(parseRequest('把第12个视频收藏起来').index,11);
  for(const phrase of ['把第1、2个视频收藏起来','把第１，２个视频收藏起来','收藏第1 2个视频',
    '把第一个和第二个视频收藏起来','找最新的三次训练，按时间排序，再把第1、2个视频收藏起来'])
    assert.equal(parseRequest(phrase).action,'hold',phrase);
  for(const phrase of ['帮我找最近的三次训练','在一次对话当中帮我做三次训练',
    '帮我找最近的三次训练，查询训练档案，根据最新的时间来归类，给我反馈结果']) {
    assert.deepEqual(parseRequest(phrase).recent,request,phrase);
  }
  for(const phrase of ['帮我找最新的三次训练，然后把最近三次训练中的第二个视频收藏起来',
    '先查找最近三次训练，按训练日期从新到旧排序，然后把第二个视频收藏起来，最后告诉我结果',
    '查询训练档案，最近三次训练按时间从新到旧，收藏第二个视频，再反馈给我',
    '幫我找最近的三次訓練，然後把其中的第二個視頻收藏起來。',
    '从训练档案里找最近3次训练，再收藏第2个视频']) {
    assert.deepEqual(parseRequest(phrase),{action:'sequence',recent:request,session:null,index:1,subject:'视频'},phrase);
  }
  for(const rest of ['不要收藏第二个视频','把第二个视频收藏起来，算了','收藏第一个视频，改成第二个',
    '把最近五次训练中的第二个视频收藏起来','收藏第二个视频并发布动态','收藏第二个视频吗？',
    '把第一和第二个视频收藏起来','按日期从旧到新排序，收藏第二个视频']) {
    assert.equal(parseRequest('帮我找最近三次训练，然后'+rest).action,'hold',rest);
  }
  assert.equal(parseRequest('想和写，帮我找最近三次训练然后收藏第一个视频').action,'draft');
  assert.equal(parseRequest('评论：帮我找最近三次训练然后收藏第一个视频').action,'comment');
});

test('long speech separates the session from the video, and a correction cannot turn into a save or publish',()=>{
  const recent={kind:'training',count:3,mine:false,filter:''};
  assert.deepEqual(parseRequest('请先查一下最近三次训练，按照训练日期从新到旧排好，然后把第二场训练里的第一个视频加到我的收藏里。'),
    {action:'sequence',recent,session:1,index:0,subject:'视频'});
  assert.deepEqual(parseRequest('帮我看看最近三次训练，按训练时间从新到旧排序，然后把第二个视频加入收藏，再告诉我结果。'),
    {action:'sequence',recent,session:null,index:1,subject:'视频'});
  assert.deepEqual(parseRequest('麻烦你帮我把第二个视频取消收藏。'),parseRequest('取消收藏第二个视频'));
  for(const phrase of ['把这个视频先别收藏','把第二个视频暂时不收藏','把这个视频不收藏','把第二个视频先别取消收藏',
    '第一个视频我已经看过了，不用收藏，你把刚才列出来的第二个视频收藏起来就行。',
    '我说的是上周第二场训练里的第一个视频，别搞成第一场训练里的第二个，帮我收藏一下。',
    '先帮我看看最近三次训练，按日期从新到旧排好，然后把第二个视频收藏起来，哦不对我是想说第三个。']){
    assert.equal(parseRequest(phrase).action,'hold',phrase);
  }
  for(const body of ['周六集合时间推迟半小时，哦不对，时间我还没跟教练核实。','下周在一号场训练哦不对时间还没定','下周在一号场训练，不对我还没跟教练核实','下周在一号场训练不对时间还没定']){
    assert.deepEqual(parseRequest('请你直接发到队内动态：'+body),{action:'draft',body});
  }
  assert.equal(parseRequest('写复盘：教练说把第二个视频收藏起来，我当时没听清，想下次再问。').action,'draft');
  assert.equal(parseRequest('联网查一下极限飞盘比赛中破区域联防时持盘人如何利用横传调动防线').action,'web');
});

test('training video ordinals use visible clips in session order and fail closed when restored order changes',async t=>{
  const {service:s,db}=await fixture(t);
  const training=day=>s.saveTraining(admin,null,{title:'场次 '+day,description:'',date:'2026-09-'+day,status:'published'},'t'+day);
  const add=(tr,position,key)=>s.addVideo(admin,tr.id,{title:key,source:'bilibili',url:'https://www.bilibili.com/video/BV1xx411c7m'+key+'/',position},key);
  const newest=await training(24),empty=await training(23),older=await training(22);
  const second=await add(newest,2,'E'),first=await add(newest,1,'D'),third=await add(older,0,'F');
  await add(await training(21),0,'G');
  const recent=parseRequest('最近三次训练').recent;
  const get=async()=> (await s.jarvis(member,'recent',recent)).map(resultEntry);
  const rows=await get();
  assert.deepEqual(rows.map(r=>r.ref.id),[newest.id,empty.id,older.id]);
  assert.equal(trainingVideo(rows,parseRequest('找最近三次训练，然后收藏第二个视频')).ref.id,second.id);
  const follow=text=>resolveTarget(parseRequest(text),null,rows,[]);
  assert.equal(follow('把第一个视频收藏起来').ref.id,first.id);
  assert.equal(follow('收藏第三次训练的第一个视频').ref.id,third.id);
  assert.equal(follow('收藏第三个视频').ref.id,third.id);
  assert.equal(follow('收藏第一次训练的视频'),null);
  assert.equal(follow('收藏第二次训练的第一个视频'),null);
  assert.equal(follow('收藏第四个视频'),null);
  const turn=storedTurn({id:crypto.randomUUID(),time:1,kind:'team',prompt:'最近三次训练',recent,order:rows.map(r=>r.to),videoOrder:videoOrder(rows)});
  assert.ok(sameVideos(turn.videoOrder,rows));
  assert.ok(!sameVideos(undefined,rows));
  await db.prepare("UPDATE videos SET status='deleted' WHERE id=?").bind(first.id).run();
  const changed=await get();
  assert.ok(!sameVideos(turn.videoOrder,changed));
  assert.equal(videoOrder(changed).length,2);
});

test('Jarvis returns evidence from the correct video and only active time comments',async t=>{
  const {service:s,db}=await fixture(t);
  const tr=await s.saveTraining(admin,null,{title:'比赛',description:'传盘',date:'2026-10-19',status:'published'},'tr');
  const url='https://www.bilibili.com/video/BV1xx411c7mD/';
  const v=await s.addVideo(admin,tr.id,{title:'下半场',source:'bilibili',url,position:0},'v');
  const c=await s.saveComment(author,v.id,null,{text:'这里破联防',timestampSec:215,referenceTimes:[215,832],rootId:null},'c');
  const find=()=>s.jarvis(member,'search',{terms:keywords('我们之前是怎么破联防的？')});
  const rows=await find();
  assert.deepEqual(rows.map(x=>x.at),[215,832]);
  assert.deepEqual((await s.jarvis(member,'search',{terms:[['下半场']]})).map(x=>x.at),[null]);
  assert.equal(resultEntry(rows[0]).to,'/trainings/'+tr.id+'?video='+v.id+'&t=215&comment='+c.id);
  let calls=0;
  const answering=createService({db,jarvisLimit:{async limit(){return {success:true};}},jarvis:{async fetch(url,options){
    const sent=JSON.parse(JSON.parse(options.body).input);
    assert.equal(url,'https://jarvis.internal/answer');
    assert.deepEqual(sent.documents.map(d=>d.seconds),[215,832]);
    assert.ok(!options.body.includes(v.id) && !options.body.includes('私密'));
    if(++calls===2) await db.prepare("UPDATE video_comments SET status='deleted' WHERE id=?").bind(c.id).run();
    return Response.json({answer:'查看讨论 [1]'});
  }}});
  const ask=()=>answering.jarvis(member,'answer',{terms:[['破联防']],input:'如何破联防？',documents:['私密']});
  assert.equal((await ask()).answer,'查看讨论 [1]');
  await assert.rejects(ask(),{code:'FORBIDDEN'});
  assert.deepEqual(await ask(),{rows:[],answer:''});
  assert.equal(calls,2);
  assert.deepEqual(await find(),[]);
  await db.prepare('UPDATE trainings SET workspace_details=? WHERE id=?').bind(JSON.stringify({chapters:{
    [url]:[{title:'破联防',at:175}],'old-url':[{title:'破联防',at:500}]
  }}),tr.id).run();
  assert.deepEqual((await find()).map(r=>[r.video,r.at]),[[v.id,175]]);
});

test('context is bounded, limited to interpretation and never sent to web search',async t=>{
  const {db}=await fixture(t);
  const calls=[];
  const service=createService({db,jarvisLimit:{async limit(){return {success:true};}},
    jarvis:{async fetch(url,options){calls.push(JSON.parse(options.body));return Response.json({});}}});
  const context=[{question:'什么是联防',reply:'按区域防守',hidden:'private'}];
  await service.jarvis(member,'interpret',{input:'举例',context});
  await service.jarvis(member,'web',{input:'飞盘规则',context});
  assert.deepEqual(calls,[{input:'举例',context:[{question:'什么是联防',reply:'按区域防守'}]},{input:'飞盘规则'}]);
  for(const bad of [true,[null],[...context,...context,...context],[{question:'x',reply:'a'.repeat(601)}]])
    await assert.rejects(service.jarvis(member,'interpret',{input:'举例',context:bad}),{code:'INVALID_INPUT'});
  assert.equal(calls.length,2);
});

test('remote calls share a per-member allowance and leave local search usable',async t=>{
  const {db,ids}=await fixture(t);
  const keys=[];
  let sent=false;
  const missing=createService({db,jarvis:{async fetch(){sent=true;return Response.json({});}}});
  await assert.rejects(missing.jarvis(member,'web',{input:'term'}),{status:503});
  assert.equal(sent,false);
  const service=createService({db,
    jarvisLimit:{async limit({key}) { keys.push(key); return {success:false}; }},
    jarvis:{async fetch(){assert.fail('must not reach the assistant');}}
  });
  await assert.rejects(service.jarvis(outsider,'web',{input:'term'}));
  for(const suffix of ['别把这段发到网上','改成只在队里查','还是别了','不要传到外面','先不联网','只搜内部','cancel']) {
    for(const sep of ['','，']) {
      const input='飞盘战术'+sep+suffix;
      assert.equal(parseRequest('联网查一下'+input).action,'withhold',input);
      await assert.rejects(service.jarvis(member,'web',{input}),{code:'INVALID_INPUT'});
    }
  }
  for(const input of ['我们最近三次训练里讨论最多的那个破联防办法','咱们上周六训练视频里那段没公开的战术','不公开的队伍战术简报',
    '我们上周六训练的视频里那段不允许公开的战术','我们上周六训练的视频里那段严禁外传的战术','严禁外传的战术材料','不允许公开的队伍安排']){
    assert.equal(parseRequest('请你帮我联网搜一下'+input).action,'withhold',input);
    await assert.rejects(service.jarvis(member,'web',{input}),{code:'INVALID_INPUT'});
  }
  assert.equal(parseRequest('联网查一下飞盘和极限飞盘有什么区别？').action,'web');
  await assert.rejects(service.jarvis(member,'unknown',{input:'term'}));
  for(const task of ['web','keywords','draft','transcribe','interpret'])
    await assert.rejects(service.jarvis(member,task,{input:'YQ=='}),{status:429});
  assert.ok(Array.isArray(await service.jarvis(member,'search',{terms:[['换防']]})));
  assert.deepEqual(keys,Array(5).fill(ids.member));
});

test('Jarvis HTTP requires bound actor, forwards only input, rechecks membership after remote work',async t=>{
  const {db,ids}=await fixture(t);
  let calls=0;
  const s=createService({db,jarvisLimit:{async limit(){return {success:true};}},jarvis:{async fetch(url,options){
    assert.equal(url,'https://jarvis.internal/web');
    assert.deepEqual(JSON.parse(options.body),{input:'zone offense'});
    calls++;
    if(calls===2) await db.prepare("UPDATE memberships SET status='paused' WHERE user_id=?").bind(ids.member).run();
    return Response.json({sources:[]});
  }}});
  const invoke=async who=>dispatchApi(new Request('https://kapok.test/api/v1/jarvis/web',{
    method:'POST',headers:{'Content-Type':'application/json',Origin:'https://kapok.test','X-Kapok-Actor':await actorKey(who)},
    body:JSON.stringify({input:'zone offense',context:'private',role:'admin'}),
  }),['jarvis','web'],member,s);
  assert.notEqual((await invoke(admin)).status,200);
  assert.equal(calls,0);
  const ok=await invoke(member);
  assert.equal(ok.status,200,await ok.clone().text());
  assert.match(ok.headers.get('cache-control'),/no-store/);
  assert.equal((await invoke(member)).status,403);
  assert.equal(calls,2);
});

test('Jarvis resolves follow-ups by explicit position and never picks an ambiguous mutation',async()=>{
  const rows=[{title:'训练甲'},{title:'训练乙'}];
  assert.equal(resolveTarget(parseRequest('帮我把第二个收藏起来'),null,rows,[]),rows[1]);
  assert.equal(resolveTarget(parseRequest('收藏训练'),null,[],rows),null);
  assert.equal(parseRequest('收藏这个视频').current,true);
  assert.equal(parseRequest('取消收藏这篇复盘').action,'remove');
  assert.equal(parseRequest('帮我直接发：今天练了接盘').action,'publish');
  assert.equal(parseRequest('帮我直接发：今天练了接盘，还是先不要发').action,'draft');
  assert.deepEqual(parseRequest('把第二个视频加入收藏'),{action:'bookmark',index:1,subject:'视频'});
  assert.deepEqual(parseRequest('把第一个和第二个整理成合集'),{action:'collect',indices:[0,1],subjects:[undefined,undefined]});
  assert.deepEqual(parseRequest('联网查一下飞盘规则'),{action:'web',query:'飞盘规则'});
  for(const text of ['联网查一下队里消息，算了不要联网','联网搜一下A，还是只看队内','联网搜一下这段，不要发出去','联网查个东西，先别查了']) {
    assert.equal(parseRequest(text).action,'withhold',text);
  }
  assert.equal(parseRequest('联网会不会泄漏隐私').action,'search');
  const videos=[null,resultEntry({kind:'learning_post',genre:'video',title:'片子',id:'p'})];
  const notes=[null,resultEntry({kind:'reflection',title:'笔记',id:'r'})];
  assert.equal(resolveTarget(parseRequest('收藏第二个视频'),null,notes,[]),undefined);
  assert.equal(resolveTarget(parseRequest('收藏第二个视频'),null,videos,[]),videos[1]);
  assert.equal(resolveTarget(parseRequest('收藏第二条笔记'),null,videos,[]),undefined);
  assert.equal(parseRequest('不要收藏这个视频').action,'search');
  assert.equal(parseRequest('写复盘：直接发布到队内动态：内容').action,'draft');
  assert.equal(parseRequest('直接发布到队内动态：耐心倒盘').action,'publish');
  assert.equal(parseRequest('联网搜索飞盘战术').query,'飞盘战术');
  assert.equal(suggestNote('不要编造比分。').body,'不要编造比分。');
  const writes=[];
  let stored=[];
  const ctx={read:async()=>stored,write:async(...args)=>writes.push(args),refresh:async()=>{}};
  const row={ref:{kind:'video',id:'v'},at:125};
  await ensureBookmark(ctx,row);
  stored=[{sourceKind:'video',sourceId:'v',id:'bookmark',privateNote:'不能丢',version:3,timestampSec:125}];
  await ensureBookmark(ctx,row);
  assert.equal(writes.length,1);
  assert.equal(writes[0][2].timestampSec,125);
  await assert.rejects(ensureBookmark(ctx,{...row,at:832}),/2:05.*未另存 13:52/);
  assert.equal(writes.length,1);
  const second=resolveTarget(parseRequest('取消收藏第二个视频'),null,[row,{...row,at:832}],[]);
  await assert.rejects(ensureBookmark(ctx,{...second,expected:{id:'bookmark',version:3}},true),/2:05.*13:52.*保留/);
  await assert.rejects(ensureBookmark(ctx,{...row,at:0},true),/保留/);
  await assert.rejects(ensureBookmark(ctx,{...row,expected:{id:'bookmark',version:2}},true),/变化/);
  assert.equal(writes.length,1);
  await ensureBookmark(ctx,row,true);
  assert.deepEqual(writes[1],['collections/bookmark','PATCH',{action:'delete',expectedVersion:3}]);
});

test('Jarvis handles dates across years, absolute dates, names, team numbers and aliases locally',()=>{
  const db={trainings:[{id:'t',title:'耐心倒盘破联防训练',kind:'training',author:'小木',ownerId:'me',date:'2026-12-30'}],
    people:[{id:'me',number:'85',name:'小木'}],allNotes:[{id:'n',title:'长传心得',ownerId:'me',author:'小木',created:'2026-12-31'}],
    saved:{x:{title:'资料',href:'/notes/x',note:'我的特殊标记'}},savedCollections:{},collections:[],remoteCollections:[],
    drafts:{local:{title:'临时想法',resume:'/notes/new'}}};
  const rows=catalog(db,[]);
  assert.ok(!rows.some(r=>r.to==='/notes/x'),'a stale bookmark must not be in the instant result set');
  for(const [to,queries] of [
    ['/trainings/t',['帮我找上次破联防的训练','我们之前是怎么破联防的？','zone offense','12月30日的训练','上个月的训练','前天的训练','小木的训练','85号的训练']],
    ['/notes/n',['昨天的复盘','85号之前分享的复盘','小木的笔记','长传心得']],
    ['/notes/new',['临时想法']],['/members?person=me',['小木','85号']],
  ]) for(const q of queries) {
    const hits=localMatches(rows,q,keywords(q,new Date(2027,0,1)));
    assert.ok(hits.slice(0,3).some(r=>r.to===to),q);
  }
});

test('corrections never grant direct publish and context references do not invent a clip',()=>{
  for (const text of ['先不往队里发','暂不向全队公开','这条不同步到动态','停止发布','仅限我看','今天练了三次换防，先留着，等我确认再发','先不要发','给我预览','等等','算了','别发布了','改成草稿','先给我看看','取消发布','先不发','仅自己可见','需要审核','可以吗？'])
    assert.equal(parseRequest('直接发布到队内动态：这次传得很好，'+text).action,'draft',text);
  const video={tag:'视频',ref:{kind:'video',id:'v'},parent:'t',at:null};
  assert.equal(resolveTarget(parseRequest('收藏刚才那一段'),video,[],[]),null);
  assert.equal(resolveTarget(parseRequest('收藏这个片段'),{...video,at:7},[],[]).at,7);
  assert.equal(resolveTarget(parseRequest('收藏这个训练'),video,[],[]).ref.id,'t');
  assert.equal(resolveTarget(parseRequest('收藏这篇复盘'),video,[],[]),null);
  assert.equal(resolveTarget(parseRequest('收藏第九个'),video,[video],[video]),undefined);
});

test('lost publication response preserves the confirmed grant and resumes with the original receipt keys',async t=>{
  const {service:s}=await fixture(t);
  const op=prepareSave({...suggestNote('接应队友'),scope:'team',publish:true},null,{},'2026-10-19');
  let interrupted=false;
  const receipts=[],keys=[];
  const ctx={write:async(path,method,body,key)=>{
    keys.push(key);
    const [,id,step]=path.split('/');
    if(!step)return s.saveReflection(author,null,body,key);
    if(step==='grants')return s.shareReflection(author,id,body,key);
    const saved=await s.publishReflection(author,id,body,key);
    if(!interrupted){interrupted=true;throw Error('response lost');}
    return saved;
  }};
  await assert.rejects(saveNote(ctx,op,row=>receipts.push(row.scope)),/response lost/);
  assert.deepEqual(receipts,['private','team']);
  const drafts={pending:{resume:'/notes/new?jarvis=original',operation:op}};
  const recreated={...op,key:'new-key'};
  assert.equal(pendingPublication(drafts,recreated),drafts.pending);
  for (const change of [{title:'另一篇'},{trainingId:'different'},{category:'技术动作'}])
    assert.equal(pendingPublication(drafts,{...recreated,body:{...op.body,...change}}),undefined);
  const result=await saveNote(ctx,op);
  assert.equal(result.published,true);
  assert.equal(keys[0],keys[3]);
  assert.equal((await s.jarvis(member,'search',{terms:[['接应队友']]})).length,1);
});
