import { catalogEntries } from './collection-model.js';
import { timeLabel } from './timepoints.js';
import { presentGrowth } from './growth.js';

const normalize = s => String(s ?? '').normalize('NFKC').trim().toLowerCase();
const source = (kind,id) => ({kind,id});
const labels = {training:'训练', article:'图文', video:'视频', reflection:'复盘', announcement:'公告', learning_post:'资料'};
const ordinal = /^[第]?([一二三四五六七八九十]|\d+)(?:个|条|篇|段|项)$/;

export function parseRequest(raw) {
  const text = raw.trim().replace(/^(?:请你?|麻烦你?|帮我|给我|我想要?|能不能)+/,'').trim();
  const post = text.match(/^直接发布到队内动态[：:]\s*([\s\S]+)$/);
  if (post) {
    // A correction anywhere in the utterance cancels immediate distribution.
    const review=/不[^，。！？\n]{0,10}(?:发|公开|分享|同步|推送)|别|不要|不用|不想|暂缓|停止|仅限|私下|只给我|本人可见|再发|等我|确认|留着|先留|稍后|看完|先审|先看|先给我|看看|审核|检查|草稿|预览|私人|私密|自己可见|算了|等一下|等等|取消|改成|撤回|再说|[?？]/.test(post[1]);
    return {action:review?'draft':'publish',body:post[1]};
  }
  const draft = text.match(/^(?:写|新建|记|整理|编辑)(?:一篇|一个|一下|下)?(?:复盘|思路|笔记)[，,：:\s]+([\s\S]+)$/);
  if (draft) return {action:'draft',body:draft[1]};
  const web = text.match(/^(?:联网搜(?:索)?|上网查|全网搜)[，,：:\s]*(.+)$/);
  if (web) return {action:'web',query:web[1]};
  const save = text.match(/^把(.+?)收藏(?:起来)?[。！!]?$/);
  const intent = save ? [text,'收藏',save[1]] : text.match(/^(取消收藏|收藏|打开|编辑)\s*(.*)$/);
  if (intent) {
    const target=intent[2].replace(/[。！!]+$/,'').trim();
    const index=target.match(ordinal)?.[1];
    const action=({'取消收藏':'remove','收藏':'bookmark','打开':'open','编辑':'edit'})[intent[1]];
    if (index) return {action,index:(Number(index)||'零一二三四五六七八九十'.indexOf(index))-1};
    if (/^(?:当前|这个|这篇|这条|本条|刚才的|刚才那|这|它)(?:的)?(?:训练|视频|影片|笔记|复盘|合集|图文|内容|片段|一段)?$/.test(target))
      return {action,current:true,clip:/片段|一段/.test(target),subject:target};
    if(target && !/(?:不要|别发|还是|先不|等等|算了|[？?，,])/.test(target)) return {action,query:target};
  }
  return {action:'search',query:text};
}

export function keywords(raw, now=new Date()) {
  const month=(offset,day=false)=>{
    const d=new Date(now.getFullYear(),now.getMonth()+(day?0:offset),day?now.getDate()+offset:1);
    return [d.getFullYear(),d.getMonth()+1,...(day?[d.getDate()]:[])].map(s=>String(s).padStart(2,'0')).join('-');
  };
  const q=normalize(raw).replace(/^(?:帮我|给我|我想|请|查找|搜一下|找一下|搜索|找出|找|查|看一下|看看|之前|上次|最近|我们|队里|的)+/,'')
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

export function resultEntry({id,kind,title,video,at,comment,excerpt}) {
  const params = new URLSearchParams();
  if(video) params.set('video',video);
  if(at!=null) params.set('t',String(at));
  if(comment) params.set('comment',comment);
  const base=kind==='reflection'?'/notes/':kind==='announcement'?'/announcements/':'/trainings/';
  return {title:title||'无标题',to:base+encodeURIComponent(id)+(params.size?'?'+params:''),
    tag:(comment?'讨论':labels[kind])+(at!=null?' · '+timeLabel(at):''), excerpt,
    ref:kind!=='announcement' && source(kind,video||id),at};
}

export function resolveTarget(intent, current, previous, results) {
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
  if(intent.index!=null) return previous[intent.index];
  if(results.length===1) return results[0];
  const exact=results.filter(r=>normalize(r.title)===normalize(intent.query));
  return exact.length===1?exact[0]:null;
}

export async function ensureBookmark(ctx, target, remove=false) {
  if(target?.own) return '自己的复盘已在成长记录中';
  if(!target?.ref) throw Error('请先选择可收藏的内容。');
  const {kind:sourceKind,id:sourceId}=target.ref;
  const rows=await ctx.read('collections');
  const existing=rows.find(r=>r.sourceKind===sourceKind && r.sourceId===sourceId);
  if(!remove && existing) {
    if(existing.source===null) throw Error('收藏的来源已不可用，请重新选择。');
    if(sourceKind==='video' && target.at!=null && existing.timestampSec!==target.at) {
      const where=existing.timestampSec==null?'整条视频':'该视频的 '+timeLabel(existing.timestampSec);
      throw Error('已收藏'+where+'。每条视频只保留一个收藏，未另存 '+timeLabel(target.at)+'。原备注已保留。');
    }
  }
  if(remove && existing) {
    if (target.expected && (target.expected.id!==existing.id || target.expected.version!==existing.version))
      throw Error('收藏或私人备注已发生变化，请重新核对。');
    await ctx.write('collections/'+encodeURIComponent(existing.id),'PATCH',{action:'delete',expectedVersion:existing.version});
  } else if(!remove && !existing) {
    await ctx.write('collections','POST',{sourceKind,sourceId,privateNote:'',
      ...(sourceKind==='video' && target.at!=null ? {timestampSec:target.at}:{}),
    });
  }
  await ctx.refresh();
  return remove?'已取消收藏':existing?'已在收藏中，原备注已保留':'已收藏到成长记录';
}

export function suggestNote(body) {
  return {title:Array.from(body.trim().split(/[，。！？\n]/)[0]||'训练复盘').slice(0,26).join(''),
    category:/联防|战术|防守|进攻/.test(body)?'战术判断':/心态|紧张|着急/.test(body)?'临场心态':
      /配合|沟通|队友/.test(body)?'团队配合':'技术动作',body:body.trim()};
}
