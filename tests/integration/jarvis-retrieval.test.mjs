import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {measureRetrieval,seedRetrieval} from '../helpers/jarvis-retrieval.mjs';
import {createSharingFixture,principals,versions,syntheticContent} from '../helpers/sharing-browser-fixture.mjs';
import {createService} from '../../lib/server/domain.ts';
import {discovery} from '../../lib/server/jarvis-discovery.ts';
import {keywords,resultEntry} from '../../app/workspace-ui/jarvis-model.js';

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
