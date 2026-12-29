import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSharingFixture, principals, versions, syntheticContent } from '../helpers/sharing-browser-fixture.mjs';
import { createService } from '../../lib/server/domain.ts';
import { actorKey } from '../helpers/identity-fixture.mjs';
import { dispatchApi } from '../../lib/server/http.ts';
import { saveNote, prepareSave } from '../../app/workspace-ui/growth.js';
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
  await db.prepare("UPDATE video_comments SET status='deleted' WHERE id=?").bind(c.id).run();
  assert.deepEqual(await find(),[]);
  await db.prepare('UPDATE trainings SET workspace_details=? WHERE id=?').bind(JSON.stringify({chapters:{
    [url]:[{title:'破联防',at:175}],'old-url':[{title:'破联防',at:500}]
  }}),tr.id).run();
  assert.deepEqual((await find()).map(r=>[r.video,r.at]),[[v.id,175]]);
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
  await assert.rejects(service.jarvis(member,'unknown',{input:'term'}));
  for(const task of ['web','keywords','draft','transcribe'])
    await assert.rejects(service.jarvis(member,task,{input:'YQ=='}),{status:429});
  assert.ok(Array.isArray(await service.jarvis(member,'search',{terms:[['换防']]})));
  assert.deepEqual(keys,Array(4).fill(ids.member));
});

test('Jarvis HTTP requires bound actor, forwards only input, rechecks membership after remote work',async t=>{
  const {db,ids}=await fixture(t);
  let calls=0;
  const s=createService({db,jarvisLimit:{async limit(){return {success:true};}},jarvis:{async fetch(url,options){
    assert.equal(url,'https://jarvis.internal/web');
    assert.deepEqual(JSON.parse(options.body),{input:'zone offense'});
    calls++;
    if(calls===2) await db.prepare("UPDATE memberships SET status='suspended' WHERE user_id=?").bind(ids.member).run();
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
  assert.notEqual((await invoke(member)).status,200);
  assert.equal(calls,2);
});

test('Jarvis resolves follow-ups by explicit position and never picks an ambiguous mutation',async()=>{
  const rows=[{title:'训练甲'},{title:'训练乙'}];
  assert.equal(resolveTarget(parseRequest('帮我把第二个收藏起来'),null,rows,[]),rows[1]);
  assert.equal(resolveTarget(parseRequest('收藏训练'),null,[],rows),null);
  assert.equal(parseRequest('收藏这个视频').current,true);
  assert.equal(parseRequest('取消收藏这篇复盘').action,'remove');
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
