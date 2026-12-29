import {test} from 'node:test';
import assert from 'node:assert/strict';
import {previousGeneral,sameOrder,storedTurn,addTurn} from '../../app/workspace-ui/jarvis-history.js';
import {createSharingFixture,principals} from '../helpers/sharing-browser-fixture.mjs';

const {admin,author,member,outsider}=principals;
const say=(prompt,time=1)=>({id:crypto.randomUUID(),time,kind:'general',prompt,reply:'通用答案'});
async function fixture(t){
  const {db,service,dispose,ids}=await createSharingFixture();
  t.after(dispose);
  const epoch=(await service.me(member)).membership.epoch;
  const request=(body,actor=member)=>service.jarvis(actor,'history',{epoch,...body});
  const read=(id,version)=>request({action:'read',id,version});
  const append=(id,turn,create=false)=>request({action:'append',id,turn,create});
  const remove=(id,version)=>request({action:'remove',id,version});
  return {db,service,ids,request,read,append,remove,epoch};
}
test('history only follows its authenticated owner, including exports, never a team administrator',async t=>{
  const {service,db,ids,request,append,read,epoch}=await fixture(t);
  const id=crypto.randomUUID(),turn={...say('个人对话'),kind:'team',rows:[{title:'临时标题'}],answer:'临时答案',count:1};
  const {version}=await append(id,turn,true);
  assert.deepEqual(await request({action:'check'}),{active:true});
  const live=await read();
  assert.equal(live.threads[0].title,'个人对话');
  assert.equal(live.turns[0].id,turn.id);
  assert.doesNotMatch(JSON.stringify(live),/临时|通用答案/);
  assert.equal((await service.exportOwnData(member)).jarvisHistory[0].turn.prompt,turn.prompt);
  for(const actor of [admin,author]){
    const as=body=>request({...body,epoch:undefined},actor);
    await assert.rejects(as({action:'read',id}));
    const theirEpoch=(await service.me(actor)).membership.epoch;
    const other=body=>request({...body,epoch:theirEpoch},actor);
    assert.deepEqual(await other({action:'read',id}),{threads:[],turns:[]});
    assert.deepEqual((await service.exportOwnData(actor)).jarvisHistory,[]);
    await assert.rejects(other({action:'append',create:true,id,turn}),{code:'VERSION_CONFLICT'});
    await assert.rejects(other({action:'remove',id,version}),{code:'VERSION_CONFLICT'});
  }
  await assert.rejects(request({action:'read',ownerId:ids.member}),{code:'INVALID_INPUT'});
  await assert.rejects(request({action:'read',epoch:epoch+1}),{code:'FORBIDDEN'});
  await assert.rejects(request({action:'read'},outsider));
  await assert.rejects(request({action:'read'},null));
  assert.equal((await read()).turns.length,1);
  await db.prepare("UPDATE memberships SET status='paused' WHERE user_id=?").bind(ids.member).run();
  await assert.rejects(request({action:'check'}),{code:'FORBIDDEN'});
  await assert.rejects(read(id));
  await assert.rejects(append(id,say('暂停')));
  assert.deepEqual((await service.exportOwnData(member)).jarvisHistory,[]);
});
test('two devices append once each, deletion checks revisions and fences offline retries',async t=>{
  const {read,append,remove,service,db}=await fixture(t);
  const id=crypto.randomUUID(),first=say('手机');
  const a=await append(id,first,true);
  assert.deepEqual(await append(id,first,true),a);
  await assert.rejects(append(id,{...first,prompt:'篡改'}),{code:'VERSION_CONFLICT'});
  assert.deepEqual((await read(id,a.version)).turns,[]);
  await Promise.all([append(id,say('电脑')),append(id,say('继续'))]);
  const fourth=say('手机再次输入');
  const ack=await append(id,fourth);
  const result=await read(id,a.version);
  assert.deepEqual(JSON.parse(ack.seen),result.turns.map(t=>t.id));
  assert.deepEqual(result.turns.map(t=>t.prompt).sort(),['手机','电脑','继续','手机再次输入'].sort());
  await assert.rejects(remove(id,a.version),{code:'VERSION_CONFLICT'});
  const latest=result.threads[0].version;
  assert.ok((await remove(id,latest)).removed);
  assert.ok((await remove(id,latest)).removed);
  await assert.rejects(append(id,first,true),{code:'VERSION_CONFLICT'});
  await assert.rejects(append(id,say('电脑')), {code:'VERSION_CONFLICT'});
  assert.deepEqual(await read(),{threads:[],turns:[]});
  assert.deepEqual((await service.exportOwnData(member)).jarvisHistory,[]);
  assert.equal(await db.prepare('SELECT count(*) n FROM jarvis_turns').first('n'),0);
});

test('history stores submitted prompts and stable positions without snapshots or executable links',()=>{
  const turn={...say('最近视频'),kind:'team',answer:'隐藏队内答案',rows:[{title:'隐藏标题'}],count:1,order:['/trainings/id']};
  assert.doesNotMatch(JSON.stringify(storedTurn(turn)),/隐藏|通用答案/);
  assert.equal(storedTurn({...turn,recent:{kind:'video',count:3,mine:false,filter:''},terms:[['未发送的复盘']]}).terms,undefined);
  assert.equal(sameOrder(turn.order,[{to:'/trainings/id'}]),true);
  assert.equal(sameOrder(turn.order,[{to:'/trainings/other'}]),false);
  const repeated=addTurn([{id:'a',turns:[turn]}],'a',{...turn,rows:[],count:0});
  assert.equal(repeated[0].turns[0].rows,undefined);
  const web=storedTurn({...say('公开关键词'),kind:'web',sources:[
    {title:'unsafe',url:'javascript:void(0)',excerpt:'foo'},
    {title:'safe',url:'https://example.org/',excerpt:'bar'}
  ]});
  assert.deepEqual(web.sources.map(s=>s.title),['safe']);
  assert.equal(storedTurn({...turn,time:Number.MAX_SAFE_INTEGER}),null);
});

test('general context is bounded to two consecutive general replies and never includes receipts, team results or web pages',()=>{
  const general=[say('一'),say('二'),say('三')];
  assert.deepEqual(previousGeneral(general).map(x=>x.question),['二','三']);
  for(const kind of ['receipt','web','team']){
    const privateTurn={...say('排除'),kind};
    assert.deepEqual(previousGeneral([...general,privateTurn]),[]);
    assert.deepEqual(previousGeneral([...general,privateTurn,say('新')]),[{question:'新',reply:'通用答案'}]);
  }
});

test('retained history is bounded per account and thread, including the export',async t=>{
  const {append,read,service,db}=await fixture(t);
  let id;
  for(let i=1;i<=41;i++)await append(id=crypto.randomUUID(),say('对话'+i,i),true);
  const evicted=say('过期首轮');
  await append(id,evicted);
  for(let i=42;i<=101;i++)await append(id,say('问题'+i,i));
  await assert.rejects(append(id,evicted),{code:'VERSION_CONFLICT'});
  assert.equal(await db.prepare('SELECT payload FROM jarvis_turns WHERE turn_id=?').bind(evicted.id).first('payload'),null);
  const latest=await read();
  assert.equal(latest.threads.length,40);
  assert.equal(latest.turns.length,60);
  assert.equal(latest.turns[0].prompt,'问题42');
  assert.equal((await service.exportOwnData(member)).jarvisHistory.length,99);
});
