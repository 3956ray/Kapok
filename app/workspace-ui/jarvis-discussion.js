import { isPlaybackSecond, isReferenceSecond, timeLabel } from './timepoints.js';
import { ensureBookmark } from './jarvis-model.js';

const kinds={复盘:'reflection',公告:'announcement',训练:'training',图文:'article'};

export function conversationPreview(intent, active, capture) {
  const {action,subject='',body}=intent;
  const mark=action==='mark', reply=action==='reply';
  if(!active)throw Error('请打开可参与讨论的详情页，等留言加载后重试。');
  if(!mark && active.readOnly)throw Error('当前内容只可阅读，不能发送评论。');
  const label=Object.keys(kinds).find(key=>subject.includes(key));
  if((label && kinds[label]!==active.kind) || (/视频|影片/.test(subject) && !active.media))
    throw Error('当前页面和你说的内容不一致，请打开目标再试。');
  if(mark && !active.videoId)throw Error('私人时间标记仅支持训练或比赛录像。可使用收藏保存整条资料。');
  const linked=reply?active.linked:null;
  if(reply&&!linked)throw Error('请从动态或搜索结果打开要回复的那条评论。');
  const source=linked?.source||active.source;
  const at=intent.at??((mark||intent.here) && active.videoId && capture?.ref?.id===active.videoId?capture.at:null);
  if((mark||intent.here)&&at==null)
    throw Error('无法读取当前播放时间。请说出具体时间，例如「在两分五秒做个标记」。');
  if(at!=null) {
    if(!active.media || !['video','post'].includes(source.kind))throw Error('这条讨论无法引用视频时间。');
    if(!isPlaybackSecond(at))throw Error('请检查视频时间。');
    if(active.measure?.duration && !isReferenceSecond(at,active.measure.duration))throw Error('时间超过视频总时长。');
  }
  if(body.length>2000)throw Error('请将发言或备注控制在 2000 字以内。');
  const identity=JSON.stringify([source.write,active.media,active.version,active.expected,linked?.id,linked?.version,active.title]);
  return {intent,identity,body,at,title:active.title||'未命名内容',source,linked,mark,
    label:mark?'保存私人标记':reply?'发送回复':'发送评论'};
}

export async function sendConversation(ctx, preview, active, capture) {
  const current=conversationPreview(preview.intent,active,capture);
  if(current.identity!==preview.identity || current.at!==preview.at)throw Error('讨论或视频已变化，请重新确认。');
  const {source,linked,mark,at}=current;
  const text=preview.body.trim();
  if((!mark&&!text)||text.length>2000)throw Error('请检查正文，最多 2000 字。');
  if(at!=null && !isReferenceSecond(at,active.measure?.duration)) {
    active.measure?.read(Boolean(active.measure.unavailable));
    throw Error('请等视频片长读取完成，再确认时间点并发送。');
  }
  if(mark) {
    const result=await ensureBookmark(ctx,{ref:{kind:'video',id:active.videoId},at,privateNote:text});
    return result+' · '+timeLabel(at);
  }
  const payload={text,...active.expected,
    ...(linked && {rootId:linked.root||linked.id,replyToId:linked.id}),
    ...(at!=null && {timestampSec:at,referenceTimes:[at],...(source.kind==='post' && {mediaUrl:active.media})})};
  // Retain the same key on an ambiguous response, even after closing Jarvis.
  // This is session memory only. Never replay a comment from chat history.
  const pending=ctx.historyBox.current.commentKeys??=new Map();
  const signature=JSON.stringify([source.write,payload]);
  if(!pending.has(signature)) {
    if(pending.size>=20)throw Error('还有未确认的留言，请刷新并核对讨论记录。');
    pending.set(signature,crypto.randomUUID());
  }
  const receipt=await ctx.write(source.write,'POST',payload,pending.get(signature));
  if(!receipt?.id)throw Error('未收到发布回执，请核对后重试。');
  pending.delete(signature);
  active.reload();
  return linked?'回复已发布':'评论已发布';
}
