// A bounded read, optional ordering and exactly one private bookmark.
// Never split a free-form note or comment into executable commands.
const digit='([一二两三四五六七八九十]|[1-9][0-9]?)';
const count=s=>Number(s)||'零一二三四五六七八九十'.indexOf(s==='两'?'二':s);
const scope=new RegExp('^(?:最近|最新|这|那)的?'+digit+'(?:次|场|条|个)训练(?:档案)?(?:中|里|当中)?的?');
const ordinal=new RegExp('^(?:第'+digit+'(?:次|场|条|个)训练(?:中|里面|里)?的?)?(?:第'+digit+'(?:个|条|段|部))?(视频|影片|录像)$');
const query=new RegExp('^(?:先)?(?:帮我|给我)?(?:从训练档案(?:里|中)?|查询训练档案)?(?:查找|找出|找一下|找|查看|查询|查一下|查|列出|列一下|看一下|看看|看|搜一下|搜索)?(?:最近|最新)的?'+digit+'(?:次|场|条|个)训练(?:档案|记录)?');
const order=/^(?:按(?:照)?|根据)(?:最新的?)?(?:(?:训练|活动)的?)?(?:时间|日期)(?:来)?(?:(?:从新到旧|由近到远|倒序)(?:排序|排列|排好)?|排一下序|排序|排列|归类|整理)/;
const feedback=/(?:然后|并且?|再|最后)?(?:把结果告诉我|告诉我结果|反馈(?:给我)?结果|(?:把结果)?反馈给我|给我反馈结果|告诉我收藏了哪一个|告诉我收藏了哪个|给我看结果)$/;
const join=/^(?:然后再?|并且?|接着|再|最后)(?:请)?(?:帮我|给我)?/;
const hold={action:'hold',message:'没有执行收藏。请核对训练范围和视频序号，再单独说一次。'};
const unclear=new RegExp('^(?:在一次对话(?:当)?中)?(?:帮我)?做'+digit+'次训练$');

export function trainingSequence(text) {
  // Conflicting ordinal requests should not fall through to a title search.
  if(/收藏/.test(text) && /第.{1,24}第/u.test(text) &&
     /(?:不用|不要|先别|先不|暂不)(?:再)?收藏|别搞成|(?:都|一起)收藏/u.test(text))return hold;
  if(!/训练|视频|录像|影片/.test(text)||text.length>500)return null;
  const normalized=text.normalize('NFKC');
  // A dictated list such as “第1、2个” must never turn into video 12.
  if(/收藏/.test(normalized) && /[0-9一二两三四五六七八九十][\s,。!、;]+[0-9一二两三四五六七八九十]/.test(normalized))return hold;
  const compact=normalized.replace(/[\s,。!、;]+/gu,'');
  if(/^(?:查|查询|查看|列出)训练档案$/.test(compact))
    return {action:'search',query:text,recent:{kind:'training',count:10,mine:false,filter:''}};
  // “做三次训练” could mean a plan. Only suggest existing records.
  const ambiguous=compact.match(unclear);
  if(ambiguous && count(ambiguous[1])<=30)
    return {action:'search',query:text,recent:{kind:'training',count:count(ambiguous[1]),mine:false,filter:''},assumed:true};
  const first=compact.match(query);
  const n=first&&count(first[1]);
  if(n>30)return {action:'hold',message:'一次最多查询 30 次训练，请缩小范围。'};
  const recent=first?{kind:'training',count:n,mine:false,filter:''}:null;
  let tail=compact.slice(first?.[0].length||0).replace(feedback,'');
  if(first) {
    tail=tail.replace(join,'').replace(/^查询训练档案/,'').replace(join,'').replace(order,'').replace(join,'');
    if(!tail)return {action:'search',query:text,recent};
  }
  if(!tail.includes('收藏'))return null;
  const save=tail.match(/^(?:把|将)?(.+?)(?:(?:加入|加到)(?:我的)?收藏(?:夹)?(?:里)?|收藏(?:起来|一下)?)$/)||
    tail.match(/^(?:收藏|收集)(?:一下)?(.+)$/);
  const multi=first || /(?:最近|最新|这|那).{1,5}训练.*第/.test(tail) ||
    (!/^取消收藏/.test(tail)&&/第.{1,15}(?:和|与|跟|以及|及|或|到|至).{0,10}(?:视频|影片|录像)/.test(tail));
  if(!save)return multi?hold:null;
  let target=save[1].replace(/^(?:刚才|刚刚|上面)?(?:这些训练中|其中|里面|这里面|刚才|上面)的?/,'');
  const range=target.match(scope);
  if(range) {
    if(!first || count(range[1])!==n)return hold;
    target=target.slice(range[0].length);
  }
  const hit=target.match(ordinal);
  if(!hit||(!hit[1]&&!hit[2]))return multi?hold:null;
  const session=hit[1]?count(hit[1])-1:null;
  const index=hit[2]?count(hit[2])-1:null;
  if(first)return {action:'sequence',recent,session,index,subject:'视频'};
  return {action:'bookmark',...(session==null?{}:{session}),index,subject:'视频'};
}

export const videoOrder=rows=>rows.flatMap(row=>(row.clips||[]).map(clip=>clip.to));

export function sameVideos(order,rows) {
  const current=videoOrder(rows);
  return Array.isArray(order)&&current.length===order.length&&current.every((to,i)=>to===order[i]);
}

export function trainingVideo(rows,{session,index}) {
  if(!rows.length || rows.some(row=>row.genre!=='training'||!Array.isArray(row.clips)))return null;
  if(session!=null) {
    const clips=rows[session]?.clips;
    if(!clips || (index==null && clips.length!==1))return null;
    return clips[index??0]||null;
  }
  return rows.flatMap(row=>row.clips)[index]||null;
}
