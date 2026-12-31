import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {measureRetrieval,seedRetrieval} from '../helpers/jarvis-retrieval.mjs';
import {createSharingFixture,principals,versions,syntheticContent} from '../helpers/sharing-browser-fixture.mjs';
import {createService} from '../../lib/server/domain.ts';
import {discovery} from '../../lib/server/jarvis-discovery.ts';
import {followsTeamSearch,keywords,parseRequest,resultEntry} from '../../app/workspace-ui/jarvis-model.js';

for(const [name,size,goal] of [['retrieval',40,36],['holdout',20,18]]){
  test('Jarvis natural-language source retrieval / '+name,async t=>{
    const sample=JSON.parse(await readFile(new URL('../fixtures/jarvis-'+name+'.json',import.meta.url),'utf8'));
    assert.equal(sample.queries.length,size);
    assert.equal(new Set(sample.queries.map(([question])=>question)).size,size);
    const strict=await measureRetrieval(sample,false);
    const results=await measureRetrieval(sample);
    const misses=results.filter(r=>!r.rank||r.rank>3);
    t.diagnostic(JSON.stringify({size,strictTop3:strict.filter(r=>r.rank>0&&r.rank<=3).length,first:results.filter(r=>r.rank===1).length,top3:size-misses.length,
      missed:misses.map(r=>r.input),localServiceP95ms:results.map(r=>r.ms).sort((a,b)=>a-b)[Math.ceil(size*.95)-1]}));
    assert.ok(size-misses.length>=goal);
  });
}

test('Jarvis ranks both sets among all forty sources, including other similar material',async t=>{
  const [a,b]=await Promise.all(['retrieval','holdout'].map(async name=>
    JSON.parse(await readFile(new URL('../fixtures/jarvis-'+name+'.json',import.meta.url),'utf8'))));
  const docs=[...a.docs,...b.docs];
  const queries=[...a.queries,...b.queries.map(([input,index])=>[input,index+a.docs.length])];
  const scores=await measureRetrieval({docs,queries});
  const hits=rows=>rows.filter(r=>r.rank>0&&r.rank<=3).length;
  const primary=hits(scores.slice(0,a.queries.length)),secondary=hits(scores.slice(a.queries.length));
  t.diagnostic(JSON.stringify({sources:docs.length,primary,secondary}));
  assert.ok(primary>=36 && secondary>=18);
});

test('Jarvis does not substitute team material for unrelated questions sharing a name, day or common word',async t=>{
  const {docs}=JSON.parse(await readFile(new URL('../fixtures/jarvis-retrieval.json',import.meta.url),'utf8'));
  const {service,dispose}=await createSharingFixture();
  t.after(dispose);
  await seedRetrieval(service,docs);
  const unrelated=[
    '圣诞节准备去哪里旅游好？','如何提高英语听力水平？','手机电池要怎么保护才好？',
    '帮忙看看电脑为什么一直闪退？','最近开始学摄影，能不能讲讲构图？','小满这个节气通常在几月？',
    '有什么适合秋天的穿搭建议？','我想了解黑洞里面到底有什么？','阳台能不能种小番茄？',
    '太阳系有几个行星？','怎么报名日语考试？','怎么在家自己做晚上的饭？',
    '为什么今天一直刮风？','怎么给自己做一张名片？','周六机场怎么去火车站？',
    '周日晚上电影院有什么新片？','帮我找一首关于海风的歌。','盘子怎么才能洗得干净？',
    '这周二机票会降价吗？','最近天气怎么样？'
  ];
  const mistaken=[];
  for(const input of unrelated){
    const {action,query,recent}=parseRequest(input);
    assert.equal(action,'search');
    assert.ok(!recent);
    const rows=await service.jarvis(member,'search',{terms:keywords(query),discover:true});
    if(rows.length)mistaken.push(input);
  }
  assert.deepEqual(mistaken,[]);
});

test('Jarvis reuses sources for a follow-up but searches a newly named topic',()=>{
  for(const q of ['那为什么呢？','然后呢？','总结一下','刚才那段视频的重点是什么？','可以展开一下吗？']){
    assert.ok(followsTeamSearch(q),q);
  }
  for(const q of ['那周日晨训怎么练区域防守？','为什么手机电池不耐用？','分析一下周五夜训','总结海风那一场']){
    assert.ok(!followsTeamSearch(q),q);
  }
});

const {admin,member,author}=principals;
test('Jarvis keeps exact, compound, numeric and sensitive searches strict and caps expansion',()=>{
  for(const q of ['85号的训练','昨天的复盘','两人对抗 传盘','反手','收藏的战术','私人草稿正文','https://example.org']){
    assert.equal(discovery(keywords(q)),undefined,q);
  }
  const plan=discovery([['强侧控盘手到端区后怎么破联防，三人杯和回传、切入、横传、长传分别在哪？']]);
  assert.ok(JSON.parse(plan.tokens).length<=24);
});

test('Jarvis approximate matching is opt-in, source-bound, and never invents a timestamp from a title',async t=>{
  const {service,db,dispose,ids}=await createSharingFixture();
  t.after(dispose);
  const targets=await seedRetrieval(service,[
    ['training','中路横传与换防','练习中路接应'],
    ['clip','中路横传与换防','比赛前别忘了热身'],
    ['clip','中路横传与换防','看阿明在弱侧接应，这个回合出盘前连续倒盘'],
    ['reflection','复盘笔记','前文'.repeat(120)+'注意弱侧接应时的脚步。']
  ]);
  const ask=(input,discover=true)=>service.jarvis(member,'search',{terms:keywords(input),discover});
  const q='想看阿明在弱侧连续倒盘的镜头';
  assert.deepEqual(await ask(q,false),[]);
  const hits=await ask(q);
  assert.equal(resultEntry(hits[0]).to,targets[2]);
  assert.match(resultEntry(hits[0]).tag,/相关/);
  assert.match(hits.find(r=>r.kind==='reflection').excerpt,/弱侧/);
  assert.ok(!(await ask('训练中路横传的视频在哪儿')).some(row=>row.at!=null));
  for(const text of ['不存在的宇宙空间站在哪里','请问海底探险的票价是多少','如何用望远镜看木星','85号的横传','弱侧 不存在']){
    assert.deepEqual(await ask(text),[],text);
  }
  assert.ok((await ask('中路横传')).every(r=>!r.relevance));
  let note=await service.saveReflection(author,null,{...syntheticContent,title:'私下练习',text:'海岛营地篝火晚会'},'private');
  const search=()=>ask('海岛营地什么时候开篝火晚会');
  assert.deepEqual(await search(),[]);
  note=await service.shareReflection(author,note.id,{...versions(note),scope:'team'},'publish');
  assert.deepEqual((await search()).map(r=>r.id),[note.id]);
  await service.shareReflection(author,note.id,{...versions(note),scope:'private'},'withdraw');
  assert.deepEqual(await search(),[]);
  await db.prepare("UPDATE video_comments SET status='deleted' WHERE id=?").bind(hits[0].comment).run();
  assert.ok(!(await ask(q)).some(r=>r.at!=null));
  await db.prepare("UPDATE memberships SET status='paused' WHERE user_id=?").bind(ids.member).run();
  await assert.rejects(ask(q),{code:'FORBIDDEN'});
});

test('The short zone offense question retrieves offensive material only and retains the original source',async t=>{
  const {service,db,dispose}=await createSharingFixture();
  t.after(dispose);
  const targets=await seedRetrieval(service,[
    ['training','区域进攻','后场先横传，吸引三人杯整体移动。'],
    ['training','区域防守','练习移动和封堵。'],
    ['clip','区域进攻','注意观察两侧。']
  ]);
  const input='我们之前是怎么破联防的？';
  const terms=keywords(parseRequest(input).query);
  assert.deepEqual(await service.jarvis(member,'search',{terms}),[]);
  let docs;
  const assistant=createService({db,jarvisLimit:{async limit(){return {success:true};}},
    jarvis:{async fetch(_url,init){
      docs=JSON.parse(JSON.parse(init.body).input).documents;
      return Response.json({answer:'先横传 [1]'});
    }}});
  const reply=await assistant.jarvis(member,'answer',{terms,input,discover:true});
  assert.deepEqual(reply.rows.map(r=>resultEntry(r).to),[targets[0]]);
  assert.deepEqual(docs.map(d=>d.title),['区域进攻']);
  assert.equal(reply.answer,'先横传 [1]');
  const offline=await service.jarvis(member,'answer',{terms,input,discover:true});
  assert.equal(offline.answer,'');
  assert.deepEqual(offline.rows,await service.jarvis(member,'search',{terms,discover:true}));
  const failing=createService({db,jarvisLimit:{async limit(){return {success:true};}},
    jarvis:{async fetch(){
      await db.prepare("UPDATE trainings SET status='hidden' WHERE title='区域进攻'").run();
      return new Response(null,{status:503});
    }}});
  assert.deepEqual(await failing.jarvis(member,'answer',{terms,input,discover:true}),{rows:[],answer:''});
});

test('Jarvis uses one retrieval per preview, answer and final grant recheck across 1000 synthetic trainings',async t=>{
  const {db,dispose}=await createSharingFixture();
  t.after(dispose);
  const {team}=await db.prepare('SELECT team_id team FROM memberships LIMIT 1').first();
  await db.prepare(`WITH RECURSIVE seq(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM seq WHERE i<1000)
    INSERT INTO trainings(id,team_id,title,date,description,status,created_at,updated_at)
    SELECT 'fake-'||i,?,'合成训练'||i,'2026-11-15',
      CASE WHEN i%50=0 THEN '换防之前先喊名字，确认后再后撤。' ELSE '' END||?,
      'published','2026-11-15','2026-11-15' FROM seq`).bind(team,'耐心观察队友的跑位，再调整节奏。'.repeat(16)).run();
  const batches=[];
  const counted=new Proxy(db,{get(target,key){
    if(key!=='batch')return target[key];
    return async statements=>{
      batches.push(statements.length);
      return db.batch(statements);
    };
  }});
  const assistant=createService({db:counted,jarvisLimit:{async limit(){return {success:true};}},
    jarvis:{async fetch(){return Response.json({answer:'合成回答 [1]'});}}});
  const input='换防前为什么要喊名字';
  const payload={terms:keywords(input),discover:true,input};
  const preview=await assistant.jarvis(member,'search',payload);
  const reply=await assistant.jarvis(member,'answer',payload);
  assert.equal(preview.length,12);
  assert.equal(reply.answer,'合成回答 [1]');
  assert.deepEqual(reply.rows,preview.slice(0,6));
  assert.deepEqual(batches,[1,1,1]);
});

test('Jarvis related sources are checked again after model calls, and one weak clue cannot generate a summary',async t=>{
  const {service,db,dispose}=await createSharingFixture();
  t.after(dispose);
  const item=await service.saveTraining(admin,null,{title:'防守安排',description:'换防之前先喊名字，确认后再后撤。',date:'2026-10-01',status:'published'},'training');
  let calls=0;
  const assistant=createService({db,jarvisLimit:{async limit(){return {success:true};}},
    jarvis:{async fetch(){
      calls++;
      await db.prepare("UPDATE trainings SET status='hidden' WHERE id=?").bind(item.id).run();
      return Response.json({answer:'掌握换防时机 [1]'});
    }}});
  const reply=input=>assistant.jarvis(member,'answer',{terms:keywords(input),input,discover:true});
  const partial=await reply('哪位负责换防呀');
  assert.equal(partial.rows.length,1);
  assert.equal(partial.answer,'');
  assert.equal(calls,0);
  await assert.rejects(reply('换防前为什么要喊名字'),{code:'FORBIDDEN'});
  assert.equal(calls,1);
});
