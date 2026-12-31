import type { Principal } from '../contracts/index';
import { history } from './jarvis-history.ts';
import { discovery,discoveryQuery } from './jarvis-discovery.ts';
import { withholdWeb } from '../jarvis-web.js';
import { DomainError } from './domain.ts';
import { accessMembershipFence } from './identity.ts';
import { learningPostVisible, type LearningDependencies } from './learning.ts';
import { teamReadableReflection } from './reflection-visibility.ts';
import { topicVideoVisible, topicVisible } from './topic-collections.ts';

// Query the current published sources, not an asynchronously refreshed copy.
// Keep compound groups small for D1. Personal drafts / bookmarks stay in the
// caller's existing account-scoped workspace, never in a shared search index.
const common = `
  WITH scope AS (SELECT ? AS team WHERE __FENCE__),
  trainings_view AS (
    SELECT t.*,coalesce(a.disc_name,'')||' '||coalesce(a.jersey_number,'')||'号 '||t.date||' 训练' meta
    FROM trainings t JOIN scope s ON t.team_id=s.team LEFT JOIN profiles a ON a.user_id=t.publisher_id WHERE t.status IN ('published','archived')
  ), media AS (
    SELECT v.id,v.title,v.position,v.publisher_id,t.title training_title,t.id parent,t.workspace_details details,t.meta||' '||t.title||' 视频' meta,coalesce(v.url,'/api/v1/videos/'||v.id||'/media') media_key
    FROM trainings_view t JOIN videos v ON v.training_id=t.id WHERE ${topicVideoVisible}
  ), posts AS (
    SELECT lpub.*,lp.owner_id publisher_id,coalesce(a.disc_name,'')||' '||coalesce(a.jersey_number,'')||'号 '||
      coalesce(json_extract(lpub.workspace_details,'$.date'),substr(lpub.published_at,1,10))||' '||
      (CASE WHEN lpub.kind='video' THEN '视频' ELSE '图文' END) meta
    FROM learning_posts lp JOIN scope s ON lp.team_id=s.team LEFT JOIN profiles a ON a.user_id=lp.owner_id
    JOIN learning_post_publications lpub ON lpub.post_id=lp.id WHERE ${learningPostVisible}
  ), notes AS (
    SELECT r.*,coalesce(a.disc_name,'')||' '||coalesce(a.jersey_number,'')||'号 '||r.date||' 复盘' meta
    FROM reflections r JOIN scope s ON r.team_id=s.team LEFT JOIN profiles a ON a.user_id=r.owner_id WHERE ${teamReadableReflection}
  ), notices AS (
    SELECT a.* FROM announcements a JOIN scope s ON a.team_id=s.team WHERE a.status='published'
  )`;
const entries = ', entries(kind,id,title,body,video,at,comment,meta) AS (';
// Video publish time is the first time teammates could actually watch it.
const recent = `, recent(kind,id,title,video,publishedAt,caption,owner,genre) AS `;
const timeline = `(
  SELECT 'video',m.parent,m.title,m.id,e.published_at,m.training_title,m.publisher_id,'video'
    FROM media m JOIN video_events e ON e.video_id=m.id
  UNION ALL SELECT 'learning_post',post_id,title,NULL,published_at,category,publisher_id,
    CASE WHEN kind='video' THEN 'video' ELSE 'article' END FROM posts
  UNION ALL SELECT 'reflection',id,coalesce(nullif(title,''),'未命名复盘'),NULL,published_at,category,owner_id,'reflection'
    FROM notes WHERE published_at IS NOT NULL
  UNION ALL SELECT 'announcement',id,title,NULL,published_at,'公告',NULL,'announcement' FROM notices
  UNION ALL SELECT 'topic_collection',tc.id,tcp.title,NULL,tcp.published_at,tcp.category,tc.owner_id,'topic_collection'
    FROM topic_collections tc JOIN scope s ON tc.team_id=s.team
    JOIN topic_collection_publications tcp ON tcp.collection_id=tc.id WHERE ${topicVisible}
 )`;
const trainingDates = `(SELECT 'training',id,title,NULL,date,'训练日期',publisher_id,'training' FROM trainings_view)`;
const groups = [
  `SELECT 'reflection',id,coalesce(nullif(title,''),'未命名复盘'),text,NULL,NULL,NULL,meta FROM notes
   UNION ALL SELECT 'announcement',id,title,text,NULL,NULL,NULL,'公告' FROM notices
   UNION ALL SELECT 'learning_post',post_id,title,body,NULL,NULL,NULL,meta FROM posts
   UNION ALL SELECT 'training',id,title,description||' '||coalesce(json_extract(workspace_details,'$.body'),''),NULL,NULL,NULL,meta FROM trainings_view
   UNION ALL SELECT 'video',parent,title,'',id,NULL,NULL,meta FROM media`,
  `SELECT 'video',m.parent,m.title,c.text,m.id,stamp.value,c.id,m.meta
     FROM video_comments c JOIN media m ON c.video_id=m.id
     JOIN json_each(coalesce(c.reference_times,json_array(c.timestamp_sec))) stamp WHERE c.status='active' AND c.team_id=(SELECT team FROM scope)
   UNION ALL SELECT 'learning_post',p.post_id,p.title,c.text,NULL,stamp.value,c.id,p.meta
     FROM learning_comments c JOIN posts p ON c.post_id=p.post_id
     JOIN json_each(CASE WHEN p.video_url=c.media_url THEN coalesce(c.reference_times,json_array(c.timestamp_sec)) ELSE '[null]' END) stamp WHERE c.status='active' AND c.team_id=(SELECT team FROM scope)
   UNION ALL SELECT 'training',t.id,t.title,d.body,NULL,NULL,d.id,t.meta
     FROM training_discussions d JOIN trainings_view t ON d.training_id=t.id WHERE d.status='active'
   UNION ALL SELECT 'reflection',r.id,r.title,d.body,NULL,NULL,d.id,r.meta FROM reader_discussions d JOIN notes r
     ON d.source_id=r.id AND d.team_id=r.team_id AND d.discussion_epoch=r.discussion_epoch WHERE d.source_kind='reflection' AND d.status='active'
   UNION ALL SELECT 'announcement',a.id,a.title,d.body,NULL,NULL,d.id,'公告' FROM reader_discussions d JOIN notices a
     ON d.source_id=a.id AND d.team_id=a.team_id AND d.discussion_epoch=a.discussion_epoch WHERE d.source_kind='announcement' AND d.status='active'`,
  `SELECT 'video',m.parent,m.title,json_extract(point.value,'$.title'),m.id,json_extract(point.value,'$.at'),NULL,m.meta
     FROM media m, json_each(m.details,'$.chapters') ch, json_each(ch.value) point WHERE ch.key=m.media_key
   UNION ALL SELECT 'learning_post',p.post_id,p.title,json_extract(point.value,'$.title'),NULL,json_extract(point.value,'$.at'),NULL,p.meta
     FROM posts p, json_each(p.workspace_details,'$.chapters') ch, json_each(ch.value) point WHERE ch.key=p.video_url`,
];

export function createJarvis({db, activeMember}: Pick<LearningDependencies,'db'|'activeMember'>, assistant?: Fetcher, limit?: RateLimit) {
  return async (p:Principal|null, task:string, payload:unknown) => {
    const before = await activeMember(p);
    const invalid = () => new DomainError('INVALID_INPUT','请检查 Jarvis 请求。');
    if (!payload || typeof payload !== 'object') throw invalid();
    const external = async (task:string,input:string,context?:Array<{question:string;reply:string}>) => {
      const unavailable = () => new DomainError('SERVICE_UNAVAILABLE',task==='web'?'联网服务暂不可用，可继续查队内内容。':'智能服务暂不可用，可继续使用文字搜索和编辑。',503,true);
      if (!assistant || !limit) throw unavailable();
      if (!(await limit.limit({key: before.user.id})).success)
        throw new DomainError('SERVICE_UNAVAILABLE','智能请求过于频繁，请稍后重试。',429,true);
      try {
        const response = await assistant.fetch('https://jarvis.internal/'+task,{
          method:'POST',body:JSON.stringify({input,context}),signal:AbortSignal.timeout(19000),
        });
        if (!response.ok) throw unavailable();
        return await response.json();
      } catch { throw unavailable(); }
    };
    const guard=accessMembershipFence(p,before);
    const scope=common.replace('__FENCE__',guard.predicate);
    let result: unknown;
    if (task==='history') {
      result=await history(db,p,before,payload);
    } else if (task==='recent') {
      const {kind, count, mine=false, filter=''}=payload as {kind:string;count:number;mine?:boolean;filter?:string};
      if (!['video','reflection','training','announcement','topic_collection','article','all'].includes(kind)
        || !Number.isInteger(count) || count<1 || count>30 || typeof mine!=='boolean'
        || typeof filter!=='string' || filter.length>64) throw invalid();
      // Keep the training limit independent of the number of videos in each session.
      const clips=kind==='training'?`, (SELECT json_group_array(json_object('id',id,'title',title))
          FROM (SELECT id,title FROM media WHERE parent=recent.id ORDER BY position,id)) AS clips`:'';
      const list=await db.prepare(scope+recent+(kind==='training'?trainingDates:timeline)+`
        SELECT kind,id,title,video,publishedAt,caption,genre${clips} FROM recent
        WHERE (?='all' OR genre=?)
          AND (?=0 OR owner=?) AND instr(lower(title||' '||coalesce(caption,'')),lower(?))>0
        ORDER BY publishedAt DESC,kind,id,video LIMIT ?`)
        .bind(before.membership.teamId,...guard.values,kind,kind,Number(mine),before.user.id,filter.trim(),count).all();
      result=kind==='training'?list.results.map(row=>({...row,clips:JSON.parse(String(row.clips))})):list.results;
    } else if (task === 'search' || task==='answer') {
      const {terms} = payload as {terms:string[][]};
      if (!Array.isArray(terms) || !terms.length || terms.length>6 || terms.some(list=>!Array.isArray(list)
        || !list.length || list.length>5 || list.some(w=>typeof w!=='string'||!w.trim()||w.length>64))) throw invalid();
      const filter = terms.map(list=>'('+list.map(()=> 'instr(lower(meta||char(10)||title||char(10)||coalesce(body,\'\')),?)>0').join(' OR ')+')').join(' AND ');
      // A matching title alone is not evidence for every timestamp in the video.
      const evidence = terms.flat().map(()=> "instr(lower(coalesce(body,'')),?)>0").join(' OR ');
      const values = terms.flat().map(s=>s.toLowerCase());
      type Match={title:string;excerpt:string|null;at:number|null;relevance?:number;hits?:number};
      const plan='discover' in payload && payload.discover===true?discovery(terms):undefined;
      const exact = () => db.batch<Match>(groups.map((group,i)=>db.prepare(scope + entries + group + `)
        SELECT kind,id,title,substr(body,1,125) AS excerpt,video,at,comment FROM entries
        WHERE ${filter} ${i?'AND ('+evidence+')':''}
        ORDER BY (at IS NOT NULL) DESC, title,id,video,at,comment LIMIT 30`)
        .bind(before.membership.teamId,...guard.values,...values,...(i?values:[]))));
      const read=async()=>{
        if(!plan)return (await exact()).flatMap(r=>r.results);
        const stmt=db.prepare(scope+discoveryQuery(groups,filter,evidence))
          .bind(before.membership.teamId,...guard.values,...values,...values,plan.tokens,plan.hint,plan.minHits);
        const [result]=await db.batch<Match>([stmt]);
        return result.results;
      };
      const rows=await read();
      if (task==='search') result=rows;
      else {
        const {input}=payload as {input:string};
        if (typeof input!=='string'||!input.trim()||input.length>500) throw invalid();
        // Use only server-selected, currently readable extracts. Never send draft or bookmark text.
        const excerpts=rows.filter(row=>row.excerpt);
        if(!rows[0]?.relevance)excerpts.sort((a,b)=>Number(b.at!=null)-Number(a.at!=null));
        const evidence=excerpts.slice(0,6);
        // One partial clue can suggest a source, but is too weak for an automatic summary.
        if (!evidence.length || (evidence[0].hits===1 && !plan?.specific)) result={rows,answer:''};
        else {
          const prompt=JSON.stringify({question:input,documents:evidence.map(({title,excerpt,at},i)=>
            ({n:i+1,title:String(title).slice(0,100),excerpt,seconds:at}))});
          let summary;
          try { summary=await external('answer',prompt); }
          catch(error) {
            if (!(error instanceof DomainError) || error.code!=='SERVICE_UNAVAILABLE') throw error;
            // No second client round trip on degraded AI. A withdrawal during
            // generation must also be reflected in the evidence-only response.
            summary=null;
          }
          // A grant, note or comment may have changed while GPT was working.
          const current=await read();
          if (summary && JSON.stringify(rows)!==JSON.stringify(current))
            throw new DomainError('FORBIDDEN','资料或权限已变化，请重新查询。',403);
          result={rows:summary?evidence:current,answer:summary && typeof summary==='object' && 'answer' in summary &&
            typeof summary.answer==='string' ? summary.answer : ''};
        }
      }
    } else {
      const {input}=payload as {input:string};
      const max = task==='web' ? 200 : task==='transcribe' ? 4000000 : task==='interpret' ? 500 :
        (task==='draft'||task==='keywords') ? 5000 : 0;
      if (typeof input!=='string'||!input.trim()||input.length>max) throw invalid();
      if(task==='web' && withholdWeb(input)) throw new DomainError('INVALID_INPUT','请单独提交一组公开关键词。');
      if(task==='interpret' && 'context' in payload) {
        const context=(payload as {context:unknown}).context;
        if(!Array.isArray(context)||context.length>2||context.some(pair=>!pair ||
          typeof pair.question!=='string'||pair.question.length>500||typeof pair.reply!=='string'||pair.reply.length>600))throw invalid();
        result=await external('interpret',input,context.map(({question,reply})=>({question,reply})));
      } else result=await external(task,input);
    }
    const after = await activeMember(p);
    if (before.user.id!==after.user.id || before.membership.teamId!==after.membership.teamId ||
        before.membership.epoch!==after.membership.epoch || before.membership.role!==after.membership.role)
      throw new DomainError('FORBIDDEN','账号或权限已变化，请重新打开。',403);
    return result;
  };
}
