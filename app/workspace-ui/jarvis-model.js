import { withholdWeb } from '../../lib/jarvis-web.js';
import { commandText } from '../../lib/jarvis-language.js';
import { commandPrefix, spokenAction } from './jarvis-spoken.js';
import { trainingSequence, trainingVideo } from './jarvis-sequence.js';
import { catalogEntries } from './collection-model.js';
import { timeLabel } from './timepoints.js';
import { presentGrowth } from './growth.js';

const normalize = s => String(s ?? '').normalize('NFKC').trim().toLowerCase();
const source = (kind,id) => ({kind,id});
const labels = {training:'训练', article:'图文', video:'视频', reflection:'复盘', announcement:'公告', learning_post:'资料'};
const number = s=>Number(s)||'零一二三四五六七八九十'.indexOf(s);
const ordinal = /^第?([一二三四五六七八九十]|\d+)(?:个|条|篇|段|项|部|场|份)(视频|影片|笔记|复盘|训练|内容|合集|图文)?$/;
export const recentLabels = {video:'视频',training:'训练',reflection:'复盘',article:'图文',announcement:'公告',topic_collection:'合集',all:'动态'};

export function recentRequest(raw) {
  let s=normalize(raw).replace(/[\s?,，。!、]/g,'');
  const latest=/最近|近期|最新|刚刚?|新发|新传|新上|新更|新视频|新片|新鲜/.test(s);
  if (!latest && !/有哪些|有啥|有什么|列出|列一下|所有|全部|哪几|看下|看看|列表/.test(s)) return null;
  const kind=/视频|影片|录像|短片|片子|录影/.test(s)?'video':/复盘|笔记|思路/.test(s)?'reflection':
    /公告|通知/.test(s)?'announcement':/合集/.test(s)?'topic_collection':/图文|文章/.test(s)?'article':
    /训练/.test(s)?'training':/动态|内容|更新|发布|发了/.test(s)?'all':null;
  if(!kind) return null;
  const amount=s.match(/([一二三四五六七八九十]|\d{1,2})(?:个|条|部|篇|场|段|份|次)/);
  if(kind==='training')s=s.replace(/([一二三四五六七八九十]|\d{1,2})次/,'').replace(/训练档案/g,'训练');
  const mine=/我(?:自己)?(?:的|发|上传|分享|录|传|最近|新)/.test(s.replace(/帮我|给我|让我|告诉我/g,''));
  s=s.replace(/(?:最新|最近|近期|刚刚?|新鲜|知道|告诉我|能看到|能看|可以|帮忙|查询|查看|列出|列一下|请问|有没有|有什么|有哪些|有哪几|都有啥|哪些|有啥|啥|什么|看一下|看看|看下|帮我|给我|让我|想看|搜索|找一下|所有|全部|我们队伍?|我们|队伍|队里|队内|队友们?|大家|小伙伴们?|球队|全队|我自己|我的|我|公开|上传|更新|发布|分享|发表|发出|发了|发|新增|上架|上线|新|视频|录像|影片|片子|短片|录影|动态|内容|列表|一下|一共|哪几|些|是|的|啦|吗|吧|呢|嘛|呀|啊|了|都|查|找|看|搜|有|[一二三四五六七八九十\d]+(?:个|条|部|篇|场|段|份))/g,'');
  if(s==='传')s='';
  if(kind!=='video') s=s.replace(/复盘|笔记|思路|公告|通知|合集|图文|文章|训练/g,'');
  if (!latest && s) return null;
  if (/怎么|为什么|如何|谁|哪天|多少|几点|收藏|编辑|删除|取消|不要|别|整理|加入|写|自己|打开|[年月日]/.test(s)) return null;
  s=s.replace(/那几条|那几个|这几条|这几个/g,'');
  if(s.length>28)return null;
  return {kind,count:amount?Math.max(1,Math.min(30,number(amount[1]))):10,mine,filter:s};
}

export function requiresReview(body) {
  body=commandText(body);
  return /不[^，。！？\n]{0,10}(?:发|公开|分享|同步|推送)|别|不要|不用|不想|暂缓|停止|(?:^|[，,。！!\s]|[哦哎啊])不对|不对(?:[，,。！!\s]|$)|说错了|还没[^，。！？\n]{0,10}核实|再想想|先放着|仅限|私下|只给我|本人可见|再发|等我|确认|留着|先留|稍后|看完|先审|先看|先给我|看看|审核|检查|草稿|预览|私人|私密|自己可见|算了|等一下|等等|取消|改成|撤回|再说|[?？]/.test(body);
}

export function parseRequest(raw) {
  const {text,original}=commandPrefix(raw);
  const after=match=>original.slice(match[0].length).trim();
  const post = text.match(/^(?:直接发(?:布|送)?(?:一条|一篇)?(?:到|上|在)?(?:队内)?(?:动态|复盘)?|发(?:布|送)?到(?:队内)?动态|发一?条(?:队内)?动态)[，,。：:\s]+(?=\S)/);
  if (post) return {action:requiresReview(after(post))?'draft':'publish',body:after(post)};
  const draft = text.match(/^(?:想和写|(?:把(?:刚才|刚刚)?这段(?:话)?)?(?:写进|写|新建|起草|记|整理成|整理|编辑|记录)(?:一篇|一个|一条|个|一下|下)?(?:训练)?(?:复盘|思路|笔记|想法|想和写))[，,。：:\s]*/);
  if (draft) return {action:'draft',body:after(draft)};
  const web = text.match(/^(?:联网(?:搜索|搜|查询|查|找)|上网(?:搜|查|找)(?:索|询)?|全网搜(?:索)?|在网上(?:查|搜|找))(?:一下|一查|一搜|下)?[，,：:\s]*(.+)$/);
  if (web) return withholdWeb(web[1]) ? {action:'withhold'} : {action:'web',query:original.slice(-web[1].length).trim()};
  const spoken=spokenAction(text,original);
  if(spoken)return spoken;
  const sequence=trainingSequence(text);
  if(sequence)return sequence;
  const collect=text.match(/^(?:把|将)?(.+?)(?:加入|放入|收进|收录到|加到|整理成|整理为)(?:一个|同一个|新)?合集[。！!]?$/);
  if (collect) {
    const seq=collect[1].split(/和|、|跟|以及|[,，]/).map(t=>t.trim().match(ordinal));
    if(seq.length<=30 && seq.every(Boolean))return {action:'collect',indices:seq.map(v=>number(v[1])-1),subjects:seq.map(v=>v[2])};
    if (/^(?:这些|刚才的|上面这些|全部)(?:资料|内容|视频|结果)?$/.test(collect[1]))return {action:'collect',all:true,subject:collect[1]};
  }
  // Resolve a trailing cancellation before the more general “把…收藏” form.
  const remove=text.match(/^(?:把|将)(.+?)取消收藏[。！!]?$/);
  const save = text.match(/^(?:把|将)(.+?)(?:加入(?:我的)?收藏(?:夹)?|收藏(?:起来)?|收起来|存一下|存到收藏夹)[。！!]?$/);
  const intent = remove ? [text,'取消收藏',remove[1]] : save ? [text,'收藏',save[1]] : text.match(/^(取消收藏|收藏|打开|编辑|收集|加入收藏)\s*(.*)$/);
  if (intent && !/^(?:收藏夹|收藏的|收藏里)/.test(text)) {
    const target=intent[2].replace(/[。！!]+$/,'').replace(/^(?:一下|下)/,'').trim();
    if((remove||save) && /(?:不$|别(?:再)?$|先别|不要|不再|不用|不必|还是|算了|取消|改成|改为|等等|[？?，,。])/.test(target))
      return {action:'hold',message:'未更改收藏。请单独确认要收藏或取消收藏的内容。'};
    const index=target.match(ordinal);
    const action=({'取消收藏':'remove','收藏':'bookmark','收集':'bookmark','加入收藏':'bookmark','打开':'open','编辑':'edit'})[intent[1]];
    if (index) return {action,index:number(index[1])-1,subject:index[2]};
    if (/^(?:当前|这个|这篇|这条|本条|刚才的|刚才那个|刚才那|这|它)(?:的)?(?:训练|视频|影片|笔记|复盘|合集|图文|内容|片段|一段)?$/.test(target))
      return {action,current:true,clip:/片段|一段/.test(target),subject:target};
    if(target && !/(?:不要|别发|还是|先不|等等|算了|[？?，,])/.test(target)) return {action,query:target};
  }
  const recent=recentRequest(text);
  return recent?{action:'search',query:text,recent}:{action:'search',query:original};
}

// A prefix like “那” or “为什么” can also introduce an entirely new topic.
export function followsTeamSearch(raw) {
  const text=normalize(raw).replace(/[\s，,？?！!。]/g,'');
  return /^(?:那|然后|刚才|再|请|能否|可以|帮我)*(?:然后|为什么|怎么做|还有|举例|举个例子|继续|接着说|展开|再讲|详细说|具体说|总结|分析|解释)(?:一下|一点|具体点|下|呢|吗|啊|吧)*$/.test(text)
    || /^(?:刚才|上面|上一条|上一个)(?:的)?(?:那|这)?(?:条|个|段|些|篇)?(?:资料|内容|结果|视频|复盘|片段|训练|回答)/.test(text);
}

export function keywords(raw, now=new Date()) {
  const month=(offset,day=false)=>{
    const d=new Date(now.getFullYear(),now.getMonth()+(day?0:offset),day?now.getDate()+offset:1);
    return [d.getFullYear(),d.getMonth()+1,...(day?[d.getDate()]:[])].map(s=>String(s).padStart(2,'0')).join('-');
  };
  const q=normalize(raw).replace(/^(?:上次|之前)?(?:训练|比赛)(?:时|中)?我们(?:是)?怎么/,'').replace(/^(?:帮我|给我|我想|请|查询|查找|搜一下|找一下|搜索|找出|找|查|看一下|看看|之前|上次|最近|我们|队里|的)+/,'')
    .replace(/^(?:是)?怎么(?:样)?/,'').replace(/[?？。！!]+$/,'').replace(/(.+)的$/,'$1')
    .replace(/(.+?)的(?:相关)?(?:片段|录像|影片|资料|案例|记录|有哪些)$/,'$1')
    .replace(/(联防|防守|进攻)的(?:训练|视频|比赛)$/,'$1').replace(/比赛录像/g,'比赛')
    .replace(/(今天|昨天|前天|上个月|上月|这个月|本月)(?:的)?/g,(_,s)=>' '+month(s==='昨天'||s.startsWith('上')?-1:s==='前天'?-2:0,s.endsWith('天'))+' ')
    .replace(/(\d+)月(\d+)日(?:的)?/g,(_,m,d)=>' '+m.padStart(2,'0')+'-'+d.padStart(2,'0')+' ')
    .replace(/(\d+)号(?:之前|发布|分享|写|发|的)*/g,'$1号 ')
    .replace(/(.+?)的(复盘|笔记|合集|视频|训练|比赛|图文|收藏|相册)/g,'$1 $2')
    .replace(/(?:zone offense|zone attack)/g,'破联防').replace(/所有|全部的/g,' ');
  return q.split(/\s+/).filter(Boolean).map(w=>/^\d+号$/.test(w)?[w,w.slice(0,-1)+' 号']:w==='破联防' ? [w,'破区域防守','zone offense','zone attack']
    : w==='联防' ? [w,'区域防守','zone'] : w==='影片' ? ['视频','录像'] : w==='笔记' ? ['复盘','笔记'] : [w]);
}

export function pendingPublication(drafts,op) {
  return Object.values(drafts).find(d=>{
    const old=d.operation;
    if(!d.resume || !old?.publish || old.id || !old.body || old.scope!==op.scope) return false;
    // Titles, associations and visibility distinguish otherwise identical text.
    // An unconfirmed operation stays recoverable across midnight.
    return ['title','category','text','trainingId','videoId','sourceRef','photos'].every(field=>
      JSON.stringify(old.body[field]??null)===JSON.stringify(op.body[field]??null));
  });
}

export function catalog(db, pages) {
  const numbers=new Map(db.people.map(p=>[p.id,p.number+'号']));
  const entries=[
    ...pages.map(([title,to,tag='页面'])=>({title,to,tag})),
    ...db.trainings.map(t=>({title:t.title,to:'/trainings/'+t.id,tag:labels[t.kind],date:t.date,
      text:[t.date,t.summary,t.body,t.author,t.category,numbers.get(t.ownerId)].join(' '),
      ref:!t.isDraft && source(t.sourceKind,t.id), edit:t.canEdit && '/trainings/'+t.id+'/edit'})),
    ...db.allNotes.filter(n=>n.ownerId==='me').map(n=>({title:n.title||'未命名复盘',to:'/notes/'+n.id,tag:'我的复盘',date:n.created,
      text:[n.author,n.body,n.category,n.created,numbers.get(n.ownerId)].join(' '),edit:'/notes/'+n.id+'/edit', own:true})),
    ...catalogEntries(db.collections.map(c=>({...c,items:c.items.filter(i=>i.kind!=='reflection')})),db.remoteCollections,db.trainings).map(c=>({
      title:c.title,to:c.href,tag:'合集',text:[c.author,c.category,c.summary,c.contents].join(' '),
      ref:db.collections.some(row=>row.id===c.key && row.published) && source('topic_collection',c.key),
      edit:db.collections.some(row=>row.id===c.key && row.ownerId==='me') && c.href+'/edit',
    })),
    ...db.people.map(p=>({title:p.name+' · '+p.number+' 号',to:'/members?person='+encodeURIComponent(p.id),tag:'队员',text:[p.position,p.number+'号'].join(' ')})),
    ...Object.values(db.drafts).filter(d=>d.resume&&(d.title||d.body)).map(d=>({title:d.title||'未命名草稿',to:d.resume,tag:'本机草稿',text:d.body})),
  ];
  return entries.map(r=>({...r,haystack:normalize([r.title,r.tag,r.text].join(' '))}));
}

// A bookmark is a locator, not a continuing grant. Cached text may only
// trigger a fresh lookup, never render a teammate's revoked title.
export async function freshBookmarks(ctx,db,query,terms,signal) {
  const items=data=>[...Object.values(data.saved),...Object.values(data.savedCollections)]
    .filter(s=>!s.missing && s.href)
    .map(s=>({title:s.title,to:s.href,tag:'我的收藏',ref:source(s.sourceKind,s.sourceId),
      at:s.timestampSec,haystack:normalize([s.title,'我的收藏',s.note].join(' '))}));
  if (!terms.length || !localMatches(items(db),query,terms).length) return [];
  const collections=await ctx.read('collections',signal);
  return localMatches(items(presentGrowth({collections,reflections:[]})),query,terms);
}

export function localMatches(entries, query, terms) {
  if(!terms.length) return query.trim()?[]:entries.slice(0,7);
  const full=normalize(query);
  const rank=r=>normalize(r.title)===full?0:normalize(r.title).includes(full)?1:2;
  return entries.filter(r=>terms.every(group=>group.some(w=>r.haystack.includes(normalize(w)))))
    .sort((a,b)=>rank(a)-rank(b)||(b.date||'').localeCompare(a.date||'')).slice(0,30);
}

export function resultEntry({id,kind,title,video,at,comment,excerpt,genre,caption,publishedAt,relevance,clips}) {
  const params = new URLSearchParams();
  if(video) params.set('video',video);
  if(at!=null) params.set('t',String(at));
  if(comment) params.set('comment',comment);
  const base=kind==='topic_collection'?'/collections/':kind==='reflection'?'/notes/':kind==='announcement'?'/announcements/':'/trainings/';
  return {title:title||'无标题',genre:genre||kind,to:base+encodeURIComponent(id)+(params.size?'?'+params:''),
    tag:(relevance?'相关 · ':'')+(comment?'讨论':recentLabels[genre]||labels[kind])+(at!=null?' · '+timeLabel(at):''), excerpt:genre?[publishedAt?.slice(0,10),caption!==title&&caption].filter(Boolean).join(' · '):excerpt,
    ...(kind==='training' && Array.isArray(clips)?{clips:clips.map(c=>resultEntry({kind:'video',genre:'video',id,video:c.id,title:c.title}))}:{}),
    ref:kind!=='announcement' && source(kind,video||id),at};
}

export function matchesSubject(row,subject='') {
  if(!row) return false;
  const kind=row.genre||row.ref?.kind;
  if(/视频|影片/.test(subject))return kind==='video'||row.tag==='视频';
  if(/复盘|笔记/.test(subject))return kind==='reflection'||!!row.own;
  if(/训练/.test(subject))return kind==='training';
  if(/图文/.test(subject))return kind==='article'||row.tag==='图文';
  if(/合集/.test(subject))return kind==='topic_collection';
  return true;
}

export function resolveTarget(intent, current, previous, results) {
  if(intent.session!=null || (intent.index!=null && intent.subject==='视频' && previous[0]?.clips))
    return trainingVideo(previous,intent);
  if(intent.current) {
    if(!current) return null;
    if(intent.clip && (current.ref?.kind!=='video' || current.at==null)) return null;
    if(/复盘|笔记/.test(intent.subject) && !current.own && current.ref?.kind!=='reflection') return null;
    if(/视频|影片/.test(intent.subject) && current.tag!=='视频' && current.ref?.kind!=='video') return null;
    if(/合集/.test(intent.subject) && current.tag!=='合集') return null;
    if(/训练/.test(intent.subject) && !current.parent && current.ref?.kind!=='training') return null;
    if(/训练/.test(intent.subject) && current.parent) return {...current,ref:source('training',current.parent),to:'/trainings/'+current.parent,at:null};
    return current;
  }
  if(intent.index!=null) {
    const row=previous[intent.index];
    return matchesSubject(row,intent.subject)?row:undefined;
  }
  if(results.length===1) return results[0];
  const exact=results.filter(r=>normalize(r.title)===normalize(intent.query));
  return exact.length===1?exact[0]:null;
}

export function removalMismatch(target,existing) {
  if(target.at==null || existing.timestampSec===target.at)return '';
  const where=existing.timestampSec==null?'整条内容':timeLabel(existing.timestampSec);
  return '收藏的是'+where+'，与所选的 '+timeLabel(target.at)+' 不同。已保留原收藏和备注。';
}

export async function ensureBookmark(ctx, target, remove=false, signal) {
  if(target?.own) return '自己的复盘已在成长记录中';
  if(!target?.ref) throw Error('请先选择可收藏的内容。');
  const {kind:sourceKind,id:sourceId}=target.ref;
  const rows=await ctx.read('collections');
  signal?.throwIfAborted();
  const existing=rows.find(r=>r.sourceKind===sourceKind && r.sourceId===sourceId);
  if(!remove && existing) {
    if(existing.source===null) throw Error('收藏的来源已不可用，请重新选择。');
    if(sourceKind==='video' && target.at!=null && existing.timestampSec!==target.at) {
      const where=existing.timestampSec==null?'整条视频':'该视频的 '+timeLabel(existing.timestampSec);
      throw Error('已收藏'+where+'。每条视频只保留一个收藏，未另存 '+timeLabel(target.at)+'。原备注已保留。');
    }
    if(target.privateNote && target.privateNote!==existing.privateNote) throw Error('已有收藏。请在成长记录中编辑私人备注，原备注已保留。');
  }
  if(remove && existing) {
    const mismatch=removalMismatch(target,existing);
    if(mismatch)throw Error(mismatch);
    if (target.expected && (target.expected.id!==existing.id || target.expected.version!==existing.version))
      throw Error('收藏或私人备注已发生变化，请重新核对。');
    await ctx.write('collections/'+encodeURIComponent(existing.id),'PATCH',{action:'delete',expectedVersion:existing.version});
  } else if(!remove && !existing) {
    await ctx.write('collections','POST',{sourceKind,sourceId,privateNote:target.privateNote||'',
      ...(sourceKind==='video' && target.at!=null ? {timestampSec:target.at}:{}),
    });
  }
  try {await ctx.refresh();} catch {return remove?'已取消收藏，请刷新列表':'收藏已确认，请刷新列表';}
  return remove?'已取消收藏':existing?'已在收藏中，原备注已保留':'已收藏到成长记录';
}

export function suggestNote(body) {
  return {title:Array.from(body.trim().split(/[，。！？\n]/)[0]||'训练复盘').slice(0,26).join(''),
    category:/联防|战术|防守|进攻/.test(body)?'战术判断':/心态|紧张|着急/.test(body)?'临场心态':
      /配合|沟通|队友/.test(body)?'团队配合':'技术动作',body:body.trim()};
}
