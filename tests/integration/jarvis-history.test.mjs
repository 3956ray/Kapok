import {test} from 'node:test';
import assert from 'node:assert/strict';
import {historyKey,readThreads,persistTurn,previousGeneral,sameOrder,storedTurn,addTurn} from '../../app/workspace-ui/jarvis-history.js';
import {clearActorDrafts} from '../../lib/client/session-guard.ts';

function local(){
  const map=new Map();
  return {get length(){return map.size;},key:i=>Array.from(map.keys())[i],getItem:k=>map.get(k),
    setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)};
}
const scope=(actorId,epoch=1)=>historyKey({actorId,account:{membership:{id:'m',teamId:'t',epoch,role:'member'}}});
const say=(prompt,time=1)=>({id:crypto.randomUUID(),time,kind:'general',prompt,reply:'通用答案'});

test('Jarvis threads are personal, epoch scoped, removable, and logout clears only one actor',()=>{
  const storage=local(),id=crypto.randomUUID();
  persistTurn(storage,scope('A'),id,say('甲'),false);
  persistTurn(storage,scope('A:B'),id,say('乙'),false);
  assert.equal(readThreads(storage,scope('A',2)).length,0);
  assert.equal(readThreads(storage,scope('A'))[0].turns[0].prompt,'甲');
  assert.equal(readThreads(storage,scope('A:B'))[0].turns[0].prompt,'乙');
  clearActorDrafts(storage,'A');
  assert.equal(readThreads(storage,scope('A')).length,0);
  assert.equal(readThreads(storage,scope('A:B')).length,1);
  assert.throws(()=>persistTurn(storage,scope('A'),id,say('late'),true));
  assert.equal(readThreads(storage,scope('A')).length,0);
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
  const store=local();
  store.setItem(scope('A')+crypto.randomUUID(),'{broken');
  assert.deepEqual(readThreads(store,scope('A')),[]);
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

test('storage bounds the history and isolates quota errors',()=>{
  const storage=local(),prefix=scope('A');
  let id;
  for(let i=1;i<=41;i++)persistTurn(storage,prefix,id=crypto.randomUUID(),say('对话'+i,i),false);
  assert.equal(storage.length,40);
  for(let i=42;i<=101;i++)persistTurn(storage,prefix,id,say('问题'+i,i),true);
  const latest=readThreads(storage,prefix)[0];
  assert.equal(latest.turns.length,60);
  assert.equal(latest.turns[0].prompt,'问题42');
  storage.setItem=()=>{throw Error('full');};
  assert.throws(()=>persistTurn(storage,prefix,id,say('extra'),true),/full/);
  assert.deepEqual(readThreads(storage,prefix)[0],latest);
});
