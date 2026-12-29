import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUp, ArrowUpRight, Bookmark, BookOpen, Check, ChevronRight, Globe, Search } from 'lucide-react';
import { useNav } from './router';
import { day, useData } from './store';
import { Modal } from './ui';
import { prepareSave, saveNote } from './growth.js';
import { withholdWeb } from '../../lib/jarvis-web.js';
import { Voice } from './jarvis-voice';
import { catalog, recentLabels, requiresReview, ensureBookmark, freshBookmarks, keywords, localMatches, matchesSubject, parseRequest, pendingPublication, resolveTarget, resultEntry, suggestNote } from './jarvis-model.js';

const pages = [
  ['训练室','/trainings'],['成长记录','/growth'],['队内动态','/activity'],['队伍成员','/members'],
  ['想和写','/notes/new','操作'],['训练合集','/collections'],['我的收藏','/growth?filter=bookmarks'],
  ['新建合集','/collections/new','操作'],['新建','/trainings/new','操作'],['我的发布','/account/published'],['我的账户','/account'],
];
const modes={team:'问一问',draft:'想和写',web:'联网'};
const actions={bookmark:'收藏',remove:'取消收藏',edit:'编辑',open:'打开'};
const linkFor = r => r.ref?.kind==='video'?'video:'+r.ref.id:r.ref?.kind==='reflection'?'reflection:'+r.ref.id:
  ['training','learning_post'].includes(r.ref?.kind)?r.ref.id:null;

export function Jarvis({close,previous,rememberResults}) {
  const {db, ctx, setDb, notify, noteCategoryNames, reader} = useData();
  const {go,pathname}=useNav();
  const [mode,setMode]=useState('team');
  const [value,setValue]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [extended,setExtended]=useState(null);
  const [sources,setSources]=useState([]);
  const [draft,setDraft]=useState(null);
  const [active,setActive]=useState(0);
  const [selection,setSelection]=useState([]);
  const [removal,setRemoval]=useState(null);
  const [capture,setCapture]=useState(()=>reader.current?.());
  const captureNow=()=>setCapture(reader.current?.());
  const input=useRef(null);
  const running=useRef(null);
  const pending=useRef(null);
  const selectedByKey=useRef(false);
  const entries=useMemo(()=>catalog(db,pages),[db]);
  const {saved,savedCollections}=db;
  const current=capture || entries.find(e=>e.to===pathname);
  const request=useMemo(()=>parseRequest(value),[value]);
  const query=request.query ?? '';
  const words=useMemo(()=>keywords(query),[query]);
  const recent=request.recent;
  const remote=extended?.value===value?extended:null;
  const results=useMemo(()=>{
    if(mode!=='team'||!['search','open','bookmark','remove','edit'].includes(request.action)) return [];
    if(request.current || request.index!=null) return [resolveTarget(request,current,previous,[])].filter(Boolean);
    if(recent || remote?.exact) return remote?.rows || [];
    const local=localMatches(entries,query,remote?.terms || words);
    const byPath=new Map(local.map(r=>[r.to,r]));
    for (const row of remote?.rows||[]) if(!byPath.has(row.to)) byPath.set(row.to,row);
    return Array.from(byPath.values());
  },[entries,mode,request,query,words,remote,current,previous,recent]);

  useEffect(()=>()=>running.current?.abort(),[]);
  useEffect(()=>{
    const el=document.getElementById('cmd-'+active);
    el?.scrollIntoView({block:'nearest'});
  },[active,value]);
  // Typing may only search Kapok. Sending reuses an in-flight read even before debounce.
  const readTeam=useCallback(signal=>{
    if (pending.current?.value===value && !pending.current.signal.aborted) return pending.current.promise;
    const promise=recent
      ? ctx.ask('recent',recent,signal).then(rows=>({value,rows:rows.map(resultEntry),recent}))
      : Promise.all([ctx.ask('search',{terms:words},signal),freshBookmarks(ctx,{saved,savedCollections},query,words,signal)])
        .then(([rows,bookmarks])=>({value,rows:[...rows.map(resultEntry),...bookmarks]}));
    pending.current={value,signal,promise};
    const release=()=>{if(pending.current?.promise===promise) pending.current=null;};
    promise.then(release,release);
    return promise;
  },[ctx,query,recent,saved,savedCollections,value,words]);
  const canRead=!!recent || !!words.length && words.length<=6 && words.flat().every(s=>s.length<=64);
  useEffect(()=>{
    if(mode!=='team'||!canRead||!['search','open','bookmark','edit','remove'].includes(request.action)) return;
    const controller=new AbortController();
    const timer=setTimeout(()=>{
      if(running.current) return;
      readTeam(controller.signal).then(next=>{
        if(!controller.signal.aborted) setExtended(old=>old?.value===value && old.exact?old:next);
      }).catch(()=>{if(!controller.signal.aborted) setExtended(old=>old?.value===value && old.exact?old:{value,failed:true});});
    },recent?100:300);
    return ()=>{clearTimeout(timer);controller.abort();};
  },[mode,request.action,value,recent,canRead,readTeam]);
  function change(next) {
    pending.current=null;selectedByKey.current=false;
    setValue(next);setExtended(null);setSelection([]);setActive(0);setError('');setRemoval(null);setSources([]);
  }
  function switchMode(next,text='') {
    change(text);setMode(next);
    requestAnimationFrame(()=>input.current?.focus());
  }
  function visit(to) { close(); go(to); }
  async function perform(work) {
    if(running.current) return;
    const job=new AbortController();
    running.current=job; setBusy(true);setError('');
    try { await work(job.signal); }
    catch(e) { if(!job.signal.aborted) setError(e.message||'请重试。'); }
    finally { if(!job.signal.aborted) {running.current=null;setBusy(false);} }
  }
  function remember(rows=results) {
    // Remember locators, never the previous result text or snippets.
    rememberResults(rows.map(({to,ref,at,own,edit,genre,tag})=>({to,ref,at,own,edit,
      genre:genre||(tag==='视频'?'video':tag==='图文'?'article':undefined)})));
  }
  function choose(row,action,signal) {
    if(!row) {setError('没有可确定的目标，请先选中一条内容。');return;}
    if(!request.current && request.index==null) remember();
    if(action==='edit'&&!row.edit) {setError('请在我的发布中选择自己可以编辑的内容。');return;}
    if(action==='remove') {
      const expected=[...Object.values(db.saved),...Object.values(db.savedCollections)].find(s=>s.sourceKind===row.ref?.kind && s.sourceId===row.ref?.id);
      if(!expected) {setError('未找到这条收藏，请刷新后再试。');return;}
      setRemoval({...row,expected:{id:expected.id,version:expected.version}});return;
    }
    if(action==='bookmark') {
      const work=async job=>{
        const message=await ensureBookmark(ctx,row);
        if(!job.aborted) {notify(message);close();}
      };
      return signal ? work(signal) : perform(work);
    } else visit(action==='edit'?row.edit:row.to);
  }
  function show(rows,options={}) {
    setExtended({value,rows,exact:true,...options});
    setActive(0);setSelection([]);remember(rows);
  }
  async function lookup(signal) {
    const input=value.trim();
    if(input.length>500) {setError('查询请控制在 500 字内。长文可以直接切换到「想和写」。');return;}
    const plan=await ctx.ask('interpret',{input},signal);
    if(signal.aborted)return;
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
      const hits=await ctx.ask('search',{terms},signal);
      if(signal.aborted)return;
      if(hits.length) return show(hits.map(resultEntry),{terms});
    }
    if(plan.mode==='general' && plan.reply) return show([],{general:plan.reply});
    show([],{terms});
  }
  const question=/怎么|如何|为什么|总结|分析|讲了什么|说了什么|哪些要点/.test(value);
  async function answerQuestion(terms,signal) {
    const response=await ctx.ask('answer',{terms,input:value.trim()},signal);
    if(signal.aborted)return true;
    if(!response.rows.length)return false;
    show(response.rows.map(resultEntry),{answer:response.answer,terms});
    return true;
  }
  async function find(signal) {
    if(selectedByKey.current && results[active])return choose(results[active],'open');
    // Only reuse a request that has not finished. A preview may since have been withdrawn.
    const timeline=remote?.recent||recent;
    setExtended(null);setSelection([]);remember([]);
    if(timeline && timeline!==recent) {
      const rows=await ctx.ask('recent',timeline,signal);
      if(!signal.aborted)show(rows.map(resultEntry),{recent:timeline});
      return;
    }
    const data=canRead?await readTeam(signal):null;
    if(signal.aborted)return;
    if(recent) return show(data.rows,{recent});
    const local=localMatches(entries,query,words);
    const found=Array.from(new Map([...local,...(data?.rows||[])].map(row=>[row.to,row])).values());
    if (question && value.length<=500 && found.length && canRead &&
        await answerQuestion(words,signal))return;
    if(found.length) return show(found);
    await lookup(signal);
  }
  function collect() {
    const rows=request.all?previous:request.indices.map(i=>previous[i]);
    if(!rows.length || rows.some((r,i)=>!matchesSubject(r,request.all?request.subject:request.subjects[i])||!linkFor(r))) {setError('请先查找视频、图文或复盘，再指定刚才的序号。');return;}
    const ids=[...new Set(rows.map(linkFor))];
    if(ids.length>30) {setError('一次最多选择 30 项。');return;}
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
      notify(fresh?'已发布到队内动态':'已发布，请刷新列表');
      visit('/notes/'+saved.id);
    })();
  }
  async function submit(signal) {
    const text=value.trim();
    if(!text && mode!=='team') return;
    if((mode==='team' && request.action==='withhold') || (mode==='web' && withholdWeb(text))) {
      setError('未发送联网请求。请单独输入一组公开关键词，或回到「问一问」查队内资料。');return;
    }
    if(mode==='web'||mode==='team'&&request.action==='web') {
      const query=mode==='web'?text:request.query;
      if(query.length>200){setError('联网搜索请缩短到 200 字以内。');return;}
      const res=await ctx.ask('web',{input:query},signal);
      if(signal.aborted) return;
      setSources(res.sources);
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
    if(request.action==='collect') return collect();
    // The generic submit path can never publish, including dictation, Enter and IME.
    if(request.action==='publish') {
      setDraft({...suggestNote(request.body),training:capture?.parent||''});
      return;
    }
    if(request.action==='search') return find(signal);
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
  return <Modal open onOpenChange={visible=>{if(!visible&&!busy)close();}} title="Jarvis" className="search-modal jarvis"
    onOpenAutoFocus={event=>{event.preventDefault();input.current?.focus();}}>
    {!draft && <div className="jarvis-modes" role="group" aria-label="选择范围">
      {Object.entries(modes).map(([k,label])=><button key={k} type="button" aria-pressed={mode===k} disabled={busy}
        onClick={()=>switchMode(k)}>{label}</button>)}
    </div>}
    {draft ? <div className="jarvis-review">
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
      {mode==='web' && <p className="jarvis-help">只输入公开关键词。点击搜索后将发送给外部搜索服务，不附带队内资料。</p>}
      {mode==='team'&&request.action==='web'&&<p className="jarvis-help">发送后将用「{request.query}」搜索公开网络。</p>}
      {mode==='draft' && <p className="jarvis-help">语音停止后交给 Cloudflare 转写。点「整理成复盘」生成草稿，核对后再发布。</p>}
      <form className="command-input" onSubmit={e=>{e.preventDefault();submitAction();}}>
        {mode==='team'?<Search size={18}/>:mode==='web'?<Globe size={18}/>:null}
        {mode==='draft'?<textarea ref={input} rows={5} maxLength={5000} placeholder="说说训练中发生了什么，或写下你的想法…" aria-label="复盘原文"
          disabled={busy} value={value} onChange={e=>change(e.target.value)}/>:
          <input ref={input} aria-label={mode==='web'?'公开搜索词':'搜索训练、复盘或页面'} autoComplete="off"
            maxLength={mode==='web'?200:5000} placeholder={mode==='web'?'例如 飞盘破联防训练方法':'问 Jarvis，查资料、写复盘或联网搜索'}
            value={value} disabled={busy} onChange={e=>change(e.target.value)}
            onKeyDown={e=>{
              if(e.nativeEvent.isComposing) return;
              if(mode==='team' && (e.key==='ArrowDown'||e.key==='ArrowUp')){
                e.preventDefault();selectedByKey.current=true;
                setActive(i=>Math.max(0,Math.min(results.length-1,i+(e.key==='ArrowDown'?1:-1))));
              }
            }}/>}
        {mode!=='web'&&<Voice key={mode} ctx={ctx} disabled={busy} onStart={captureNow} onError={setError} onText={t=>change((input.current?.value??value)+t)}/>}
        <button className="jarvis-send" type="submit" aria-label={mode==='draft'?'整理成复盘':mode==='web'?'搜索公开资料':direct?'预览复盘':'执行指令'} disabled={busy||!value.trim()}><ArrowUp size={18}/></button>
      </form>
      {mode==='draft' && <div className="jarvis-actions"><button className="btn" disabled={busy||!value.trim()}
        onClick={()=>setDraft({...suggestNote(value),training:capture?.parent||''})}>保留原文</button>
        {writing&&<button className="btn" disabled={busy} onClick={()=>perform(()=>saveDraft({...suggestNote(value.trim()),training:capture?.parent||''},true))}>原文发到队内动态</button>}
        <button className="btn primary" disabled={busy||!value.trim()} onClick={submitAction}>整理成复盘</button></div>}
      {sources.map(item=><a className="jarvis-link" key={item.url} href={item.url} target="_blank" rel="noreferrer">
        <strong>{item.title} <ArrowUpRight size={14}/></strong><small>{new URL(item.url).hostname}</small>{item.excerpt}</a>)}
      {mode==='team' && <>
        {direct && <div className="jarvis-actions">
          <span>回车预览。直接发布后全队可读。</span>
          <button className="btn primary" type="button" disabled={busy}
            onClick={()=>perform(()=>saveDraft(suggestNote(request.body),true))}>发布到队内动态</button>
        </div>}
        {!value && current?.ref && <button className="jarvis-current" onClick={()=>choose(current,'bookmark')} disabled={busy}>
          <Bookmark size={16}/>收藏当前{current.tag} · {current.title}</button>}
        {removal && <div className="jarvis-actions"><span>取消收藏将移除私人备注。</span>
          <button className="btn" onClick={()=>setRemoval(null)}>保留</button>
          <button className="btn" disabled={busy} onClick={()=>perform(async()=>{notify(await ensureBookmark(ctx,removal,true));close();})}>确认取消收藏</button></div>}
        {list && value && !remote && !busy && !error && <p role="status">正在查询最近的{recentLabels[list.kind]}…</p>}
        {list && results.length>0 && <p className="jarvis-help" role="status">最近的{recentLabels[list.kind]} · {results.length} 条，按{list.kind==='training'?'训练日期':'发布时间'}从新到旧</p>}
        {remote?.answer&&<p className="jarvis-help" role="status">据队内资料，{remote.answer}</p>}
        {remote?.general&&<p className="jarvis-help" role="status">GPT 通用回答 · {remote.general}</p>}
        <div className="command-results" aria-label="搜索结果">
          {results.map((row,i)=><div className="jarvis-row" key={row.to+i}>
            <button type="button" id={'cmd-'+i} disabled={busy} className={active===i?'highlight':''}
              onFocus={()=>setActive(i)} onClick={()=>choose(row,command?request.action:'open')}>
              <span className="jarvis-index">{i+1}</span><span>{row.title||'上次选择的内容'}{row.excerpt&&<em>{row.excerpt}</em>}</span>
              <small>{command||row.tag}</small><ChevronRight size={14}/>
            </button>
            {!command && value && row.ref && <button type="button" disabled={busy} aria-label={'收藏 '+row.title} onClick={()=>choose(row,'bookmark')}><Bookmark size={16}/></button>}
            {!command && value && linkFor(row) && <button type="button" disabled={busy} aria-pressed={selection.includes(linkFor(row))} aria-label={'选入合集 '+row.title} onClick={()=>select(row)}>
              {selection.includes(linkFor(row))?<Check size={16}/>:<BookOpen size={16}/>}</button>}
          </div>)}
          {!results.length && !busy && !request.clip && !remote?.failed && !remote?.general &&
            request.action==='search' && remote && !list && !remote.exact &&
            <p className="command-empty">发送问题，继续智能检索。</p>}
          {!results.length && !busy && !request.clip && !remote?.failed && !remote?.general &&
            (command || (request.action==='search' && remote && (list||remote.exact))) &&
            <p className="command-empty">{list?'没有找到符合条件的'+recentLabels[list.kind]+'。':'没有找到可核对的队内内容。可以换个关键词，或选择联网。'}</p>}
        </div>
        {selection.length>0 && <button className="btn primary" onClick={()=>visit('/collections/new?'+new URLSearchParams([...selection.map(id=>['pick',id]),['batch',crypto.randomUUID()]]))}>整理为合集 · {selection.length}</button>}
        {request.clip && !results.length && <p className="jarvis-help">当前无法核实播放时刻，请选带时间点的讨论或章节。</p>}
        {remote?.failed && <p className="jarvis-help">深度检索暂不可用，仅显示当前工作区。</p>}
        {value && request.action==='search' && <div className="jarvis-actions">
          {!!results.length && <button disabled={busy} onClick={()=>{remember();change('');input.current?.focus();}}>接着说</button>}
          {list && list.count===10 && results.length===10 &&
            <button disabled={busy} onClick={()=>perform(async signal=>{
              const more={...list,count:30};
              const rows=await ctx.ask('recent',more,signal);
              if(!signal.aborted)show(rows.map(resultEntry),{recent:more});
            })}>查看更多</button>}
          {!list && <button disabled={busy} onClick={()=>perform(lookup)}>智能检索</button>}
          {!list && !results.length && remote?.exact && <button disabled={busy} onClick={()=>switchMode('web',value)}>转到联网搜索</button>}
        </div>}
        {!value && !previous.length && <div className="jarvis-actions">
          {['最近发布的视频','最近的复盘'].map(q=><button key={q} disabled={busy} onClick={()=>change(q)}>{q}</button>)}
        </div>}
        {!value && <p className="jarvis-help">{previous.length?'可以说「收藏第二个」或「打开第一条」。':'可以直接提问、写复盘或说「联网查…」。录音停止后由 Cloudflare 转写。'}</p>}
      </>}
    </>}
    {busy&&<p role="status">正在处理…</p>}
    {error&&<p role="alert">{error}</p>}
  </Modal>;
}
