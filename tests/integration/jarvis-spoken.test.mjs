import {test} from 'node:test';
import assert from 'node:assert/strict';
import examples from '../fixtures/jarvis-spoken.json' with {type:'json'};
import {parseRequest} from '../../app/workspace-ui/jarvis-model.js';
import {suggestedComment,spokenSecond} from '../../app/workspace-ui/jarvis-spoken.js';
import {conversationPreview,sendConversation} from '../../app/workspace-ui/jarvis-discussion.js';
import {discussionSources} from '../../app/workspace-ui/discussion-sources.js';

const active={title:'上半场',kind:'training',videoId:'v',source:discussionSources('training','t','v')[0],
  media:'https://media.example/1',measure:{duration:200},reload(){}};
function session(){
  const writes=[];
  return {writes,historyBox:{current:{}},read:async()=>[],refresh:async()=>{},
    write:async(...args)=>{writes.push(args);return {id:'ok'};}};
}
test('recognizes spoken requests, corrections, questions and explicit network intent',()=>{
  for(const [text,kind] of examples){
    const parsed=parseRequest(text);
    assert.equal(parsed.recent && !parsed.recent.filter?'recent':parsed.action,kind,text);
  }
  assert.equal(parseRequest('幫我在這篇復盤下面留言：下次一起練！').body,'下次一起練！');
  assert.equal(parseRequest('幫我發到隊內動態，今天練了換防').body,'今天練了換防');
  assert.equal(parseRequest('给视频留个言：没换防').body,'没换防');
  assert.equal(parseRequest('今天这段配合真的好，可以帮我放到评论里吗？').body,'今天这段配合真的好');
  assert.equal(parseRequest('我希望你替我回复这条评论，我们下周再练一次。').action,'reply');
  assert.equal(parseRequest('评论第二条视频：哈哈').action,'hold');
  for(const input of ['评论：今天的防守，别公开','标记 1分半','标记 2:05.5','标记两分五秒到三分四十秒','标记 2:05～3:04',
      '我打算在这篇复盘下面留一句，今天防守不行，别公开','这个别公开，可以帮我放到评论里吗？'])
    assert.equal(parseRequest(input).action,'hold',input);
  for(const input of ['幫我上網查一下隊友的復盤','上網搜一下我昨天的復盤','上網查一下隊員的復盤','上網查一下隊裏的復盤'])
    assert.equal(parseRequest(input).action,'withhold',input);
});
test('GPT only extracts a literal message for review and cannot silently change a reply into a new comment',()=>{
  const text='我打算在这篇复盘下面留一句，弱侧跑位非常及时。';
  assert.equal(parseRequest(text).action,'assist');
  const plan={mode:'comment_preview',reply:'弱侧跑位非常及时'};
  assert.equal(suggestedComment(text,plan).body,'弱侧跑位非常及时。');
  for(const input of [text+'，算了',text.replace('复盘','回复这条评论'),text.replace('这篇','第二条')])
    assert.throws(()=>suggestedComment(input,plan));
  assert.throws(()=>suggestedComment(text,{...plan,reply:'模型编造的留言'}));
  assert.throws(()=>suggestedComment(text,{...plan,mode:'publish'}));
  assert.throws(()=>suggestedComment('我打算在这篇复盘下面留一句，今天没有及时沟通',{...plan,reply:'及时沟通'}));
});
test('private marks use the selected video and never post to a thread or silently overwrite another mark',async()=>{
  assert.equal(spokenSecond('一小时零二分三秒'),3723);
  assert.equal(spokenSecond('三分十五秒'),195);
  assert.equal(spokenSecond('01:05'),65);
  assert.ok(Number.isNaN(spokenSecond('两分六十秒')));
  const ctx=session();
  const intent=parseRequest('帮我在两分五秒做个标记，留意弱侧');
  const preview=conversationPreview(intent,active);
  assert.equal(ctx.writes.length,0);
  await assert.rejects(sendConversation(ctx,preview,{...active,measure:{duration:0,read(){}}}),/片长/);
  await sendConversation(ctx,preview,active);
  assert.deepEqual(ctx.writes,[['collections','POST',{sourceKind:'video',sourceId:'v',timestampSec:125,privateNote:'留意弱侧'}]]);
  ctx.read=async()=>[{sourceKind:'video',sourceId:'v',timestampSec:125,privateNote:'原文'}];
  await assert.rejects(sendConversation(ctx,preview,active),/原备注/);
  assert.equal(ctx.writes.length,1);
  assert.throws(()=>conversationPreview(parseRequest('标记一下这里'),active),/说出具体时间/);
  assert.equal(conversationPreview(parseRequest('标记一下这里'),active,{ref:{id:'v'},at:0}).at,0);
  assert.throws(()=>conversationPreview(intent,{...active,videoId:null}),/仅支持/);
  assert.throws(()=>conversationPreview({...intent,at:201},active),/超过/);
});
test('discussion targets and authorization must match the preview, response loss retries the same operation',async()=>{
  const expected={expectedDiscussionEpoch:3,expectedMembershipEpoch:5};
  const target={kind:'reflection',title:'下次换防',source:discussionSources('reflection','r')[0],expected,reload(){}};
  const ctx=session();
  const preview=conversationPreview(parseRequest('给这篇复盘留言：谢谢'),target);
  assert.throws(()=>conversationPreview(preview.intent,active),/不一致/);
  assert.throws(()=>conversationPreview(preview.intent,null),/请打开/);
  assert.throws(()=>conversationPreview(preview.intent,{...target,readOnly:true}),/阅读/);
  await assert.rejects(sendConversation(ctx,preview,{...target,expected:{...expected,expectedDiscussionEpoch:4}}),/已变化/);
  assert.equal(ctx.writes.length,0);
  const save=ctx.write;
  ctx.write=async(...args)=>{await save(...args);throw Error('lost');};
  await assert.rejects(sendConversation(ctx,preview,target),/lost/);
  ctx.write=save;
  await sendConversation(ctx,{...preview,body:'不同的内容'},target);
  await sendConversation(ctx,preview,target);
  assert.equal(ctx.writes[0][3],ctx.writes[2][3]);
  assert.notEqual(ctx.writes[0][3],ctx.writes[1][3]);
  assert.deepEqual(ctx.writes[0].slice(0,3),['reflections/r/discussion','POST',{text:'谢谢',...expected}]);
  assert.equal(ctx.historyBox.current.commentKeys.size,0);
});
test('reply targets the selected active comment and timed comments bind to the correct media',async()=>{
  const ctx=session();
  const reply=parseRequest('回复这条评论：收到');
  assert.throws(()=>conversationPreview(reply,active),/打开/);
  const linked={id:'c',root:'r',source:active.source,version:1};
  const thread={...active,linked};
  const preview=conversationPreview(reply,thread);
  await assert.rejects(sendConversation(ctx,preview,{...thread,linked:{...linked,id:'x'}}),/变化/);
  await sendConversation(ctx,preview,thread);
  assert.deepEqual(ctx.writes[0].slice(0,3),['videos/v/comments','POST',{text:'收到',rootId:'r',replyToId:'c'}]);
  const post={...active,kind:'video',videoId:null,source:discussionSources('video','p',null,2)[0]};
  const timed=conversationPreview(parseRequest('在这个视频的三分十五秒评论，注意左侧'),post);
  await sendConversation(ctx,timed,post);
  assert.deepEqual(ctx.writes[1].slice(0,3),['learning/posts/p/comments','POST',{text:'注意左侧',timestampSec:195,referenceTimes:[195],mediaUrl:post.media}]);
  await assert.rejects(sendConversation(ctx,timed,{...post,media:'new'}),/已变化/);
  assert.equal(ctx.writes.length,2);
});
