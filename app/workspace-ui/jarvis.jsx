import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUp, ArrowUpRight, Bookmark, BookOpen, Check, ChevronRight, Clapperboard, Globe, NotebookPen, Search, Square } from 'lucide-react';
import { useNav } from './router';
import { day, useData } from './store';
import { Modal } from './ui';
import { prepareSave, saveNote } from './growth.js';
import { withholdWeb } from '../../lib/jarvis-web.js';
import { Voice } from './jarvis-voice';
import { timeLabel } from './timepoints.js';
import { catalog, recentLabels, requiresReview, ensureBookmark, followsTeamSearch, freshBookmarks, keywords, localMatches, matchesSubject, parseRequest, pendingPublication, removalMismatch, resolveTarget, resultEntry, suggestNote } from './jarvis-model.js';

import { ChatTools, HistoryPanel, PublicSources, useConversations } from './jarvis-chat';
import { previousGeneral, sameOrder } from './jarvis-history.js';
import { trainingVideo, videoOrder, sameVideos } from './jarvis-sequence.js';
import { conversationPreview, sendConversation } from './jarvis-discussion.js';
import { suggestedComment } from './jarvis-spoken.js';

const pages = [
  ['训练室','/trainings'],['成长记录','/growth'],['队内动态','/activity'],['队伍成员','/members'],
  ['想和写','/notes/new','操作'],['训练合集','/collections'],['我的收藏','/growth?filter=bookmarks'],
  ['新建合集','/collections/new','操作'],['新建','/trainings/new','操作'],['我的发布','/account/published'],['我的账户','/account'],
];
const modes={team:'问一问',draft:'想和写',web:'联网'};
const actions={bookmark:'收藏',remove:'取消收藏',edit:'编辑',open:'打开'};
const linkFor = r => r.ref?.kind==='video'?'video:'+r.ref.id:r.ref?.kind==='reflection'?'reflection:'+r.ref.id:
  ['training','learning_post'].includes(r.ref?.kind)?r.ref.id:null;

export function Jarvis({close}) {
  const {ctx}=useData();
  const chat=useConversations(ctx);
  return <Conversation key={chat.id} close={close} chat={chat}/>;
}

function Conversation({close,chat}) {
  const {db, ctx, setDb, notify, noteCategoryNames, reader, discussion} = useData();
  const {go,pathname}=useNav();
  const [mode,setMode]=useState('team');
  const [value,setValue]=useState('');
  const [ime,setIme]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [extended,setExtended]=useState(null);
  const feed=useRef(null);
  const [restored,setRestored]=useState(null);
  const [previous,setPrevious]=useState([]);
  const [sending,setSending]=useState('');
  const [draft,setDraft]=useState(null);
  const [review,setReview]=useState(null);
  const [active,setActive]=useState(0);
  const [selection,setSelection]=useState([]);
  const [removal,setRemoval]=useState(null);
  const [capture,setCapture]=useState(()=>reader.current?.());
  const captureNow=()=>setCapture(reader.current?.());
  const input=useRef(null);
  const unsent=useRef({team:'',web:''});
  const running=useRef(null);
  const pending=useRef(null);
  const previewTimer=useRef(null);
  const selectedByKey=useRef(false);
  const latest=chat.turns.at(-1);
  useEffect(()=>{
    if(input.current && mode!=='draft') {
      input.current.style.height='auto';
      input.current.style.height=Math.min(input.current.scrollHeight,116)+'px';
    }
  },[value,mode,draft,review]);
  const searchTurn=chat.turns.findLast(turn=>turn.kind!=='receipt');
  const sensitive=useRef(null);
  useEffect(()=>ctx.subscribe(()=>{
    running.current?.abort();
    if(sensitive.current)sensitive.current.hidden=true;
  }),[ctx]);
  useEffect(()=>{
    if(searchTurn?.rows)return;
    setPrevious([]);setRestored(null);
    if(!searchTurn || searchTurn.kind!=='team'|| !searchTurn.order?.length)return;
    const job=new AbortController();
    // Restore only the last list, never replay a model, write or external search.
    const {id,order,recent,terms}=searchTurn;
    const restore=recent?ctx.ask('recent',recent,job.signal)
      :terms?.length?ctx.ask('search',{terms,discover:true},job.signal):null;
    if(restore) restore.then(raw=>{
      if(job.signal.aborted)return;
      const all=raw.map(resultEntry);
      const rows=recent?all:order.map(to=>all.find(row=>row.to===to)).filter(Boolean);
      if(!sameOrder(order,rows) || (recent?.kind==='training'&&!sameVideos(searchTurn.videoOrder,rows)))return;
      setRestored({id,rows});setPrevious(rows);
    }).catch(()=>{ /* Stale sources stay collapsed. */ });
    return ()=>job.abort();
  },[searchTurn,ctx]);
  useEffect(()=>{
    if(!feed.current)return;
    const panel=feed.current;
    const row=panel.querySelector('[data-latest="true"]');
    if(row)panel.scrollTop=row.offsetTop-16;
    else panel.scrollTop=panel.scrollHeight;
  },[latest?.id,sending,restored?.id,chat.browsing]);
  const entries=useMemo(()=>catalog(db,pages),[db]);
  const {saved,savedCollections}=db;
  const current=capture || entries.find(e=>e.to===pathname);
  const request=useMemo(()=>parseRequest(value),[value]);
  const trainingBookmark=request.action==='sequence'||(request.action==='bookmark' && (request.session!=null ||
    (request.index!=null && request.subject==='视频' && searchTurn?.recent?.kind==='training')));
  const query=request.query ?? '';
  const words=useMemo(()=>keywords(query),[query]);
  const recent=request.recent;
  const remote=extended?.value===value?extended:null;
  const results=useMemo(()=>{
    if(!value.trim()||mode!=='team'||!['search','open','bookmark','remove','edit'].includes(request.action)) return [];
    if(request.current || request.index!=null || request.session!=null) return [resolveTarget(request,current,previous,[])].filter(Boolean);
    if(recent || remote?.exact) return remote?.rows || [];
    const local=localMatches(entries,query,remote?.terms || words);
    const byPath=new Map(local.map(r=>[r.to,r]));
    for (const row of remote?.rows||[]) if(!byPath.has(row.to)) byPath.set(row.to,row);
    return Array.from(byPath.values());
  },[entries,mode,request,query,words,remote,current,previous,recent,value]);

  useEffect(()=>()=>running.current?.abort(),[]);
  useEffect(()=>{
    if(!value || !selectedByKey.current)return;
    const el=document.getElementById('cmd-'+active);
    el?.scrollIntoView({block:'nearest'});
  },[active,value]);
  // Typing may only search Kapok. Sending reuses an in-flight read even before debounce.
  const readTeam=useCallback(signal=>{
    if (pending.current?.value===value && !pending.current.signal.aborted) return pending.current.promise;
    const promise=recent
      ? ctx.ask('recent',recent,signal).then(rows=>({value,rows:rows.map(resultEntry),recent}))
      : Promise.all([ctx.ask('search',{terms:words,discover:request.action==='search'},signal),freshBookmarks(ctx,{saved,savedCollections},query,words,signal)])
        .then(([rows,bookmarks])=>({value,rows:[...rows.map(resultEntry),...bookmarks]}));
    pending.current={value,signal,promise};
    const release=()=>{if(pending.current?.promise===promise) pending.current=null;};
    promise.then(release,release);
    return promise;
  },[ctx,query,recent,request.action,saved,savedCollections,value,words]);
  const canRead=!!recent || !!words.length && words.length<=6 && words.flat().every(s=>s.length<=64);
  useEffect(()=>{
    if(ime||!value.trim()||mode!=='team'||!canRead||!['search','open','bookmark','edit','remove'].includes(request.action)) return;
    const controller=new AbortController();
    const timer=setTimeout(()=>{
      if(running.current) return;
      readTeam(controller.signal).then(next=>{
        if(!controller.signal.aborted) setExtended(old=>old?.value===value && old.exact?old:next);
      }).catch(()=>{if(!controller.signal.aborted) setExtended(old=>old?.value===value && old.exact?old:{value,failed:true});});
    },recent?100:/[?？。！!]$/.test(value.trim())?40:300);
    previewTimer.current=timer;
    return ()=>{clearTimeout(timer);controller.abort();};
  },[ime,mode,request.action,value,recent,canRead,readTeam]);
  function change(next) {
    clearTimeout(previewTimer.current);
    pending.current=null;selectedByKey.current=false;
    setValue(next);setExtended(null);setSelection([]);setActive(0);setError('');setRemoval(null);setReview(null);
  }
  function changeMode(next) {
    if(next===mode || (mode==='draft'&&!mayDiscard()))return;
    if(mode!=='draft')unsent.current[mode]=value;
    const text=unsent.current[next]||'';
    delete unsent.current[next];
    switchMode(next,text);
  }
  function switchMode(next,text='') {
    change(text);setIme(false);setMode(next);
    requestAnimationFrame(()=>input.current?.focus());
  }
  function visit(to) { close(); go(to); }
  async function perform(work) {
    if(running.current) return;
    const job=new AbortController();
    running.current=job; setBusy(true);setError('');
    try { await work(job.signal); }
    catch(e) { if(!job.signal.aborted) setError(e.message||'请重试。'); }
    finally { if(!job.signal.aborted) {running.current=null;setBusy(false);setSending('');} }
  }
  function remember(rows=results) {
    // Remember locators, never the previous result text or snippets.
    setPrevious(rows.map(({to,ref,at,own,edit,genre,tag,clips})=>({to,ref,at,own,edit,
      clips:clips?.map(({to,ref,genre})=>({to,ref,genre})),
      genre:genre||(tag==='视频'?'video':tag==='图文'?'article':undefined)})));
  }
  function choose(row,action,signal) {
    if(!row) {setError('没有可确定的目标，请先选中一条内容。');return;}
    if(value && !request.current && request.index==null) remember();
    if(action==='edit'&&!row.edit) {setError('请在我的发布中选择自己可以编辑的内容。');return;}
    if(action==='remove') {
      const expected=[...Object.values(db.saved),...Object.values(db.savedCollections)].find(s=>s.sourceKind===row.ref?.kind && s.sourceId===row.ref?.id);
      if(!expected) {setError('未找到这条收藏，请刷新后再试。');return;}
      const mismatch=removalMismatch(row,expected);
      if(mismatch){setRemoval(null);setError(mismatch);return;}
      const stamp=expected.timestampSec==null?'':' · '+timeLabel(expected.timestampSec);
      setRemoval({...row,label:expected.title+stamp,expected:{id:expected.id,version:expected.version}});return;
    }
    if(action==='bookmark') {
      const work=async job=>{
        const message=await ensureBookmark(ctx,row);
        if(!job.aborted) {
          chat.append({kind:'receipt',prompt:'收藏',reply:message});
          notify(message);close();
        }
      };
      return signal ? work(signal) : perform(work);
    } else visit(action==='edit'?row.edit:row.to);
  }
  function show(rows,options={}) {
    const {prompt=value,general,answer,recent,terms}=options;
    if(general) chat.append({kind:'general',prompt,reply:general});
    else chat.append({kind:'team',prompt,rows,count:rows.length,recent,terms:recent?undefined:(terms||words),
      order:rows.map(row=>row.to),videoOrder:recent?.kind==='training'?videoOrder(rows):undefined,answer});
    setRestored(null);remember(rows);change('');
    requestAnimationFrame(()=>input.current?.focus());
  }
  async function lookup(signal) {
    const input=value.trim();
    if(input.length>500) {setError('查询请控制在 500 字内。长文可以直接切换到「想和写」。');return;}
    const context=previousGeneral(chat.turns);
    const plan=await ctx.ask('interpret',context.length?{input,context}:{input},signal);
    if(signal.aborted)return;
    if(plan.mode==='comment_preview'||plan.mode==='reply_preview') {
      setError('想要留言，请打开对应内容后输入「评论」加正文。');return;
    }
    if(plan.mode==='draft') {switchMode('draft',input);return;}
    if(plan.mode==='recent' && /最近|最新|刚|更新|新上|新传|发布|上传|列出|有哪些/.test(input)) {
      const list={kind:plan.kind,mine:/我(?:的|发|上传|最近)/.test(input),count:10,filter:''};
      const rows=await ctx.ask('recent',list,signal);
      if(!signal.aborted)show(rows.map(resultEntry),{recent:list});
      return;
    }
    const terms=plan.keywords.flatMap(word=>keywords(word)).slice(0,6);
    if(terms.length) {
      if (question && await answerQuestion(terms,signal))return;
      if(signal.aborted)return;
      const hits=await ctx.ask('search',{terms},signal);
      if(signal.aborted)return;
      if(hits.length) return show(hits.map(resultEntry),{terms});
    }
    if(plan.mode==='general' && plan.reply) return show([],{general:plan.reply});
    show([],{terms});
  }
  const question=/怎么|如何|为什么|总结|分析|讲了什么|说了什么|哪些要点/.test(value);
  async function answerQuestion(terms,signal) {
    const response=await ctx.ask('answer',{terms,input:value.trim(),discover:true},signal).catch(async error=>{
      if(error.code!=='SERVICE_UNAVAILABLE')throw error;
      // The first results may have been withdrawn while the model was unavailable.
      return {rows:await ctx.ask('search',{terms,discover:true},signal)};
    });
    if(signal.aborted)return true;
    if(!response.rows.length)return false;
    show(response.rows.map(resultEntry),{answer:response.answer,terms});
    return true;
  }
  async function find(signal) {
    if(selectedByKey.current && results[active])return choose(results[active],'open');
    // Only reuse a request that has not finished. A preview may since have been withdrawn.
    const timeline=remote?.recent||recent;
    if(!timeline && searchTurn?.kind==='team' && searchTurn.terms?.length && !searchTurn.recent &&
        followsTeamSearch(value) &&
        await answerQuestion(searchTurn.terms,signal))return;
    setExtended(null);setSelection([]);remember([]);
    if(timeline && timeline!==recent) {
      const rows=await ctx.ask('recent',timeline,signal);
      if(!signal.aborted)show(rows.map(resultEntry),{recent:timeline});
      return;
    }
    // The answer endpoint already retrieves the sources. Avoid waiting for a separate
    // search before asking, and use fresh private bookmark results only as a fallback.
    const asking=question && !recent && value.length<=500 && canRead;
    if(asking && await answerQuestion(words,signal))return;
    if(signal.aborted)return;
    const data=asking?{rows:await freshBookmarks(ctx,{saved,savedCollections},query,words,signal)}:
      canRead?await readTeam(signal):null;
    if(signal.aborted)return;
    if(recent) return show(data.rows,{recent,answer:request.assumed?'我先按查询最近的训练档案理解，没有创建训练。':undefined});
    const local=localMatches(entries,query,words);
    const found=Array.from(new Map([...local,...(data?.rows||[])].map(row=>[row.to,row])).values());
    if(found.length) return show(found);
    if(!signal.aborted)await lookup(signal);
  }
  function collect() {
    const rows=request.all?previous:request.indices.map(i=>previous[i]);
    if(!rows.length || rows.some((r,i)=>!matchesSubject(r,request.all?request.subject:request.subjects[i])||!linkFor(r))) {setError('请先查找视频、图文或复盘，再指定刚才的序号。');return;}
    const ids=[...new Set(rows.map(linkFor))];
    if(ids.length>30) {setError('一次最多选择 30 项。');return;}
    chat.append({kind:'receipt',prompt:value,reply:'已为合集选入 '+ids.length+' 项，需在编辑器确认。'});
    visit('/collections/new?'+new URLSearchParams([...ids.map(id=>['pick',id]),['batch',crypto.randomUUID()]]));
  }
  function saveDraft(note, direct=false) {
    const id=crypto.randomUUID();
    const key='new:jarvis:'+id;
    const training=note.training||'';
    const videoId=training && capture?.parent===training && capture.ref?.kind==='video'?capture.ref.id:null;
    const resume='/notes/new?jarvis='+id+(training?'&training='+encodeURIComponent(training):'')+(videoId?'&video='+encodeURIComponent(videoId):'');
    const fields={...note,training,scope:direct?'team':'private',publish:direct,resume};
    const op=direct?prepareSave(fields,null,{trainingId:training||null,videoId,sourceRef:null},day()):null;
    if(op) {
      const pending=pendingPublication(db.drafts,op);
      if(pending) {
        notify('这篇复盘还有待核对的发布结果，请先确认。');
        visit(pending.resume);return;
      }
    }
    setDb(old=>({...old,drafts:{...old.drafts,[key]:{...fields,operation:op}}}),true);
    if(!op) {visit(resume);return;}
    return (async()=>{
      let saved;
      let stage='保存结果未确认，请从本机草稿继续核对。';
      try {
        saved=await saveNote(ctx,op,record=>{
          stage=record.scope==='team'?'队员已可阅读，动态发布结果未确认。':'复盘已保存，队内阅读权限未确认。';
        });
      }
      catch(e) {
        if(ctx.signal.aborted) return;
        const warning=e.beforeSave?(e.message||'未能保存，原文已保留。'):stage;
        setDb(old=>({...old,drafts:{...old.drafts,[key]:{...fields,warning,operation:e.beforeSave?null:op}}}));
        notify(warning);
        visit(resume);
        return;
      }
      setDb(old=>{const drafts={...old.drafts};delete drafts[key];return {...old,drafts};});
      const fresh=await ctx.refresh().then(()=>true,()=>false);
      chat.append({kind:'receipt',prompt:'发布复盘',reply:'已发布到队内动态。'});
      notify(fresh?'已发布到队内动态':'已发布，请刷新列表');
      visit('/notes/'+saved.id);
    })();
  }
  function previewDiscussion(intent) {
    const active=discussion.current;
    const next=conversationPreview(intent,active,capture);
    if(next.at!=null && !active.measure?.duration)active.measure?.read(true);
    setReview(next);
  }
  async function sendReviewed(signal) {
    const reply=await sendConversation(ctx,review,discussion.current,capture);
    if(signal.aborted)return;
    chat.append({kind:'receipt',prompt:review.label,reply});
    notify(reply); close();
  }
  async function saveTrainingVideo(signal) {
    const combined=request.action==='sequence';
    const range=combined?request.recent:searchTurn?.recent;
    if(range?.kind!=='training')throw Error('请先查找训练，再指定训练里的视频。');
    clearTimeout(previewTimer.current);
    const rows=(await ctx.ask('recent',range,signal)).map(resultEntry);
    if(signal.aborted)return;
    if(combined)show(rows,{recent:range});
    else if(!sameOrder(searchTurn.order,rows)||!sameVideos(searchTurn.videoOrder,rows))
      throw Error('训练或视频列表已变化，请重新查询后再收藏。');
    const target=trainingVideo(rows,request);
    if(!target)throw Error('无法确定唯一的视频，未收藏。请按列表中的视频编号指定，或说「第二次训练的第一个视频」。');
    const number=videoOrder(rows).indexOf(target.to)+1;
    const reply=await ensureBookmark(ctx,target,false,signal);
    if(signal.aborted)return;
    chat.append({kind:'receipt',prompt:'收藏视频 '+number,reply:'视频 '+number+' · '+reply});
    notify('《'+target.title+'》'+reply);
    change('');
  }
  async function submit(signal) {
    const text=value.trim();
    if(!text)return;
    if(mode==='team' && request.action==='hold') {setError(request.message);return;}
    if(mode==='team' && ['mark','comment','reply'].includes(request.action))return previewDiscussion(request);
    if(mode==='team' && request.action==='assist') {
      if(!discussion.current)throw Error('请先打开要留言的内容。');
      if(text.length>500)throw Error('较长的留言请直接输入「评论」和正文。');
      setSending(text);
      const plan=await ctx.ask('interpret',{input:text},signal);
      if(!signal.aborted)previewDiscussion(suggestedComment(text,plan));
      return;
    }
    if((mode==='team' && request.action==='withhold') || (mode==='web' && withholdWeb(text))) {
      setError('未发送联网请求。请单独输入一组公开关键词，或回到「问一问」查队内资料。');return;
    }
    if(mode==='web'||mode==='team'&&request.action==='web') {
      const query=mode==='web'?text:request.query;
      if(query.length>200){setError('联网搜索请缩短到 200 字以内。');return;}
      setSending(text);
      const res=await ctx.ask('web',{input:query},signal);
      if(signal.aborted) return;
      chat.append({kind:'web',prompt:text,sources:res.sources});remember([]);setRestored(null);
      change(mode==='web'?unsent.current.team||'':'');delete unsent.current.team;setMode('team');
      if(!res.sources.length)setError('没有找到可引用的公开来源。');
      return;
    }
    const composing=mode==='team' && request.action==='draft';
    if(composing) {
      switchMode('draft',request.body);
      if(!request.body || requiresReview(request.body))return;
    }
    if(mode==='draft'||composing) {
      const original=composing?request.body:text;
      let note=suggestNote(original), fallback=false;
      try {note=await ctx.ask('draft',{input:original},signal);}
      catch(e) {if(signal.aborted)return;if(e.code!=='SERVICE_UNAVAILABLE') throw e;fallback=true;}
      if(!signal.aborted) {
        setDraft({...note,training:capture?.parent||''});
        if(fallback)setError('智能整理暂不可用，已保留原文并建议标题和分类。');
      }
      return;
    }
    if(trainingBookmark)return saveTrainingVideo(signal);
    if(request.action==='collect') return collect();
    // The generic submit path can never publish, including dictation, Enter and IME.
    if(request.action==='publish') {
      setDraft({...suggestNote(request.body),training:capture?.parent||''});
      return;
    }
    if(request.action==='search') {
      // A fast reply can finish before React cleans up the pending preview effect.
      clearTimeout(previewTimer.current);
      setSending(text);return find(signal);
    }
    if(request.clip && !resolveTarget(request,current,previous,[])) {
      setError('没有可核实的播放时刻，请从带时间点的讨论或章节选择。');return;
    }
    if(['bookmark','remove'].includes(request.action) && request.query && !remote) {
      setError('请核对搜索结果，点选要操作的内容。');return;
    }
    const target=resolveTarget(request,current,previous,results);
    if(!target && results.length>1) {setError('找到了多条内容，请点选具体一条。');return;}
    return choose(target,request.action,signal);
  }
  function stopReading() {
    if(!sending || !running.current)return;
    running.current.abort();running.current=null;
    pending.current=null;
    setBusy(false);setSending('');
    requestAnimationFrame(()=>input.current?.focus());
  }
  const submitAction=()=>perform(submit);
  function select(row) {
    const ref=linkFor(row);
    if(selection.length>=30 && !selection.includes(ref)) {setError('一次最多选择 30 项。');return;}
    setSelection(prev=>prev.includes(ref)?prev.filter(v=>v!==ref):[...prev,ref]);
  }
  const command=actions[request.action];
  const direct=mode==='team' && request.action==='publish';
  const list=remote?.recent||recent;
  const writing=mode==='draft' && value.trim() && !requiresReview(value);
  const empty=!chat.loading&&!chat.turns.length && !sending;
  useEffect(()=>{
    chat.hold.current=!!(busy||value||draft||review||selection.length||removal||chat.confirm||mode!=='team');
  });
  const preview=mode==='team' && !!value.trim() && !sending && (results.length>0 || command ||
    request.action==='search' && (list || remote));
  // History actions must not consume or overwrite unsent text in the composer.
  const composing=!!value.trim();
  function mayDiscard() {
    return !composing || window.confirm('这段文字还没发送。要放弃输入吗？');
  }
  const guarded={...chat,choose:id=>{
    if(id===chat.id || mayDiscard())chat.choose(id);
  },remove:id=>{
    if(id!==chat.id || mayDiscard())chat.remove(id);
  }};
  function rowList(rows,live,action) {
    const locked=busy||(!live&&composing);
    const order=videoOrder(rows);
    return <div className="command-results" aria-label="搜索结果">
      {rows.map((row,i)=><div className="jarvis-row" key={row.to+i}>
        <button type="button" id={live?'cmd-'+i:undefined} disabled={locked}
          className={live&&selectedByKey.current&&active===i?'highlight':''}
          onFocus={()=>{if(live)setActive(i);}} onClick={()=>live&&trainingBookmark&&action==='bookmark'?submitAction():choose(row,action||'open')}>
          <span className="jarvis-index">{i+1}</span><span>{row.title||'上次选择的内容'}{row.excerpt&&<em>{row.excerpt}</em>}
            {row.clips?.map(clip=><em key={clip.to}>视频 {order.indexOf(clip.to)+1} · {clip.title}</em>)}
            {row.clips?.length===0&&<em>暂无视频</em>}</span>
          <small>{actions[action]||row.tag}</small><ChevronRight size={14}/>
        </button>
        {!action && row.ref && <button type="button" disabled={locked} aria-label={'收藏 '+row.title} title="收藏" onClick={()=>choose(row,'bookmark')}><Bookmark size={16}/></button>}
        {!action && linkFor(row) && <button type="button" disabled={locked} aria-pressed={selection.includes(linkFor(row))} aria-label={'选入合集 '+row.title} title="选入合集" onClick={()=>select(row)}>
          {selection.includes(linkFor(row))?<Check size={16}/>:<BookOpen size={16}/>}</button>}
      </div>)}
    </div>;
  }
  function repeat(turn) {
    if(busy || turn.kind!=='team')return;
    switchMode('team',turn.prompt);
  }
  function transcript(turn) {
    const rows=turn.rows||((restored?.id===turn.id)&&restored.rows);
    const last=searchTurn===turn;
    return <article className="chat-turn" key={turn.id} data-latest={turn===latest&&!sending}>
      <p className="chat-prompt" aria-label="我">{turn.prompt}</p>
      <div className="chat-reply">
        <div className="chat-byline"><strong>Jarvis</strong>
          <span>{({web:'公开网络',general:'GPT 通用回答',team:'队内',receipt:'操作记录'})[turn.kind]}</span>
          <time dateTime={new Date(turn.time).toISOString()}>{new Date(turn.time).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false})}</time>
        </div>
        {turn.reply&&<p>{turn.reply}</p>}
        {turn.kind==='web'&&(turn.sources.length?<PublicSources sources={turn.sources}/>:<p>没有找到可引用的公开来源。</p>)}
        {turn.kind==='team'&&<>
          {turn.answer&&<p>{turn.answer}</p>}
          {!turn.answer&&<p>{turn.count?(turn.recent?'最近的'+recentLabels[turn.recent.kind]+' · '+turn.count+' 条，按'+(turn.recent.kind==='training'?'训练日期':'发布时间')+'从新到旧':'找到 '+turn.count+' 条队内资料。'):(turn.recent?'没有找到符合条件的'+recentLabels[turn.recent.kind]+'。':'没有找到可核对的队内内容。')}</p>}
          {rows?.length>0 && rowList(rows,last&&!value.trim())}
          {turn.count>0&&!rows&&<p className="chat-caption">重新查询可查看当前有权限的资料。</p>}
          {!composing&&<div className="chat-inline">
            {(!rows?.length || !last)&&<button disabled={busy} onClick={()=>repeat(turn)}>重新提问</button>}
            {!turn.count && <button disabled={busy} onClick={()=>switchMode('web',turn.prompt)}>转到联网搜索</button>}
            {last && turn.recent?.count===10 && turn.count===10&&
              <button disabled={busy} onClick={()=>perform(async signal=>{
                const more={...turn.recent,count:30};
                const items=await ctx.ask('recent',more,signal);
                if(!signal.aborted)show(items.map(resultEntry),{recent:more,prompt:'查看更多'+recentLabels[more.kind]});
              })}>查看更多</button>}
          </div>}
        </>}
      </div>
    </article>;
  }
  return <Modal open onOpenChange={visible=>{if(!visible&&(!busy||sending))close();}} title="Jarvis"
    data-kapok-sensitive="" className={'search-modal jarvis chat-dialog'+(chat.browsing?' browsing':'')+(draft||review?' reviewing':'')}
    headerActions={!draft&&!review&&<ChatTools chat={guarded} disabled={busy}/>}
    onOpenAutoFocus={event=>{event.preventDefault();if(!window.matchMedia('(pointer:coarse)').matches)input.current?.focus();}}>
    <div ref={sensitive} className="chat-layout">
    {chat.loading ? <p className="chat-caption" role="status">正在同步对话…</p> : review ? <div className="jarvis-review">
      <strong>{review.title}{review.at!=null && ' · '+timeLabel(review.at)}</strong>
      <p className="chat-caption">{review.mark?'仅自己可见，保存在成长记录中。':'发送后，有权阅读这条内容的队友可以看到。'}</p>
      {review.linked&&<p>回复 {review.linked.authorName||'队友'}「{review.linked.text.slice(0,80)}」</p>}
      <label>{review.mark?'私人备注（选填）':review.linked?'回复内容':'评论内容'}
        <textarea rows={4} maxLength={2000} disabled={busy} value={review.body}
          onChange={e=>setReview({...review,body:e.target.value})}/></label>
      {error&&<p role="alert">{error}</p>}
      <div className="jarvis-actions">
        <button className="btn" disabled={busy} onClick={()=>{setReview(null);setError('');}}>返回原文</button>
        <button className="btn primary" disabled={busy||(!review.mark&&!review.body.trim())}
          onClick={()=>perform(sendReviewed)}>{review.label}</button>
      </div>
    </div> : draft ? <div className="jarvis-review">
      <label>标题<input maxLength={60} value={draft.title} onChange={e=>setDraft({...draft,title:e.target.value})}/></label>
      <label>正文<textarea rows={6} maxLength={5000} value={draft.body} onChange={e=>setDraft({...draft,body:e.target.value})}/></label>
      <label>类别<select value={draft.category} onChange={e=>setDraft({...draft,category:e.target.value})}>
        {noteCategoryNames.map(c=><option key={c}>{c}</option>)}</select></label>
      <label>关联训练<select value={draft.training} onChange={e=>setDraft({...draft,training:e.target.value})}>
        <option value="">不关联</option>{db.trainings.filter(t=>t.kind==='training'&&['published','archived'].includes(t.status)).map(t=>
          <option key={t.id} value={t.id}>{t.title}</option>)}</select></label>
      <div className="jarvis-actions">
        <button className="btn" disabled={busy} onClick={()=>{setDraft(null);setError('');}}>返回原文</button>
        <button className="btn" disabled={busy||!draft.title.trim()||!draft.body.trim()} onClick={()=>perform(()=>saveDraft(draft))}>继续编辑</button>
        <button className="btn primary" disabled={busy||!draft.title.trim()||!draft.body.trim()} onClick={()=>perform(()=>saveDraft(draft,true))}>发布到队内动态</button>
      </div>
    </div> : <>
      <HistoryPanel chat={guarded} disabled={busy}/>
      <section className="chat-main" aria-label="当前对话">
        <div className="chat-feed" ref={feed} role="log" aria-label="对话消息" aria-relevant="additions">
          {empty&&!composing&&<div className="chat-welcome">
            <h3>今天想聊点什么？</h3>
            <div>
              <button disabled={busy} onClick={()=>switchMode('team','查询最近发的视频有哪些。')}><Clapperboard size={17}/>最近发布的视频<ArrowUpRight size={16}/></button>
              <button disabled={busy} onClick={()=>switchMode('team','我们之前是怎么破联防的？')}><Search size={17}/>我们之前怎么破联防？<ArrowUpRight size={16}/></button>
              <button disabled={busy} onClick={()=>switchMode('draft')}><NotebookPen size={17}/>写一篇训练复盘<ArrowUpRight size={16}/></button>
            </div>
          </div>}
          {chat.turns.map(transcript)}
          {sending&&<article className="chat-turn" data-latest="true">
            <p className="chat-prompt">{sending}</p>
            <p role="status">{mode==='web'||request.action==='web'?'正在查找公开资料…':request.action==='assist'?'正在辨认留言原文…':'正在查找答案…'}</p>
          </article>}
        </div>
        <div className="chat-dock">
          {preview&&<div className="chat-preview" aria-label="输入建议">
            {list&&!remote&&!busy&&!error&&<p role="status">正在查询最近的{recentLabels[list.kind]}…</p>}
            {rowList(results,true,command?request.action:null)}
            {!results.length&&!busy&&!remote?.failed&&!request.clip&&(remote||command)&&<p className="command-empty">
              {command?'请先确定要操作的内容。':list?'没有找到符合条件的'+recentLabels[list.kind]+'。':'发送问题，继续智能检索。'}</p>}
            {request.clip&&!results.length&&<p className="jarvis-help">当前无法核实播放时刻，请选带时间点的讨论或章节。</p>}
            {remote?.failed&&<p className="jarvis-help">深度检索暂不可用，仅显示当前工作区。</p>}
            {request.action==='search'&&<div className="chat-inline">
              {!!results.length&&<button disabled={busy} onClick={()=>show(results,{recent:list})}>接着说</button>}
              {!list&&<button disabled={busy} onClick={()=>perform(lookup)}>智能检索</button>}
            </div>}
          </div>}
          {chat.warning&&<p role="status">{chat.warning} <button disabled={busy||chat.saving} onClick={chat.retry}>重新同步</button></p>}
          {error&&<p role="alert">{error}</p>}
          {busy&&!sending&&<p role="status">正在处理…</p>}
          {mode==='team'&&<>
        {['mark','comment','reply'].includes(request.action)&&<p className="jarvis-help">
          {request.action==='mark'?'将在成长记录中做私人标记。':'将打开队内'+(request.action==='reply'?'回复':'评论')+'预览，确认后才发送。'}
        </p>}
        {direct && <div className="jarvis-actions">
          <span>回车预览。直接发布后全队可读。</span>
          <button className="btn primary" type="button" disabled={busy}
            onClick={()=>perform(()=>saveDraft(suggestNote(request.body),true))}>发布到队内动态</button>
        </div>}
        {!value && current?.ref && <button className="jarvis-current" onClick={()=>choose(current,'bookmark')} disabled={busy}>
          <Bookmark size={16}/>收藏当前{current.tag} · {current.title}</button>}
        {removal && <div className="jarvis-actions"><span>取消收藏「{removal.label}」将移除私人备注。</span>
          <button className="btn" onClick={()=>setRemoval(null)}>保留</button>
          <button className="btn" disabled={busy} onClick={()=>perform(async()=>{notify(await ensureBookmark(ctx,removal,true));close();})}>确认取消收藏</button></div>}

          </>}
        {selection.length>0 && <button className="btn primary" onClick={()=>visit('/collections/new?'+new URLSearchParams([...selection.map(id=>['pick',id]),['batch',crypto.randomUUID()]]))}>整理为合集 · {selection.length}</button>}

          {mode==='web' && <p className="jarvis-help">仅提交公开关键词。不会附带对话记录和队内资料。</p>}
          {mode==='team'&&request.action==='web'&&<p className="jarvis-help">发送后将用「{request.query}」搜索公开网络。</p>}
          {mode==='draft' && <p className="jarvis-help">整理后可修改内容，确认发布后全队可读。</p>}
          <form className="command-input" onSubmit={e=>{e.preventDefault();submitAction();}}>
            <textarea key={mode} ref={input} rows={mode==='draft'?4:1} aria-label={mode==='web'?'公开搜索词':mode==='draft'?'复盘原文':'搜索训练、复盘或页面'}
              maxLength={mode==='web'?200:5000} placeholder={mode==='web'?'输入公开搜索词':mode==='draft'?'说说训练中的发现…':empty?'问 Jarvis，或输入要找的内容…':'接着问 Jarvis…'}
              value={value} disabled={busy} onChange={e=>change(e.target.value)}
              onCompositionStart={()=>setIme(true)} onCompositionEnd={()=>setIme(false)}
              onKeyDown={e=>{
                if(ime||e.nativeEvent.isComposing||e.keyCode===229)return;
                if(e.key==='Enter'&&!e.shiftKey&&mode!=='draft'){e.preventDefault();if(value.trim())submitAction();}
                if(mode==='team'&&results.length&&!value.includes('\n')&&(e.key==='ArrowDown'||e.key==='ArrowUp')){
                  e.preventDefault();selectedByKey.current=true;
                  setActive(i=>Math.max(0,Math.min(results.length-1,i+(e.key==='ArrowDown'?1:-1))));
                }
              }}/>
            <div className="chat-controls">
              <div className="jarvis-modes" role="group" aria-label="选择范围">
                {Object.entries(modes).map(([k,label])=><button key={k} type="button" aria-pressed={mode===k} disabled={busy}
                  onClick={()=>changeMode(k)}>{k==='web'&&<Globe size={14}/>}{label}</button>)}
              </div>
              {mode!=='web'&&<Voice key={mode} ctx={ctx} disabled={busy} onStart={captureNow} onError={setError} onText={t=>change((input.current?.value??value)+t)}/>}
              {sending?<button className="jarvis-send" type="button" aria-label="停止回答" onClick={event=>{event.preventDefault();stopReading();}}><Square size={14} fill="currentColor"/></button>:
                <button className="jarvis-send" type="submit" aria-label={mode==='draft'?'整理成复盘':mode==='web'?'搜索公开资料':direct?'预览复盘':({comment:'预览评论',reply:'预览回复',mark:'预览私人标记'})[request.action]||'执行指令'} disabled={busy||!value.trim()}><ArrowUp size={18}/></button>}
            </div>
          </form>
      {mode==='draft' && <div className="jarvis-actions"><button className="btn" disabled={busy||!value.trim()}
        onClick={()=>setDraft({...suggestNote(value),training:capture?.parent||''})}>保留原文</button>
        {writing&&<button className="btn" disabled={busy} onClick={()=>perform(()=>saveDraft({...suggestNote(value.trim()),training:capture?.parent||''},true))}>原文发到队内动态</button>}
        <button className="btn primary" disabled={busy||!value.trim()} onClick={submitAction}>整理成复盘</button></div>}
          {empty&&<p className="chat-caption">对话随账号同步，仅自己可见 · 语音由 Cloudflare 转写</p>}
        </div>
      </section>
    </>}
    {draft&&error&&<p role="alert">{error}</p>}
    </div>
  </Modal>;
}
