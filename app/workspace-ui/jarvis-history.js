// Keep only explicitly submitted turns. A previously visible source isn't a grant.
const MAX_THREADS=40, MAX_TURNS=60;
const string=(value,max)=>typeof value==='string' && value.length<=max;
const id=value=>string(value,36)&&/^[a-f0-9-]{36}$/i.test(value);
const kinds=['team','general','web','receipt'];
export function historyKey({actorId,account:{membership:m}}) {
  return 'kapok:jarvis:'+encodeURIComponent(actorId)+':'+
    [m.teamId,m.id,m.epoch,m.role].map(encodeURIComponent).join(':')+':';
}

function publicLink(item) {
  if(!item || !string(item.url,2048) || !string(item.title,140) || !string(item.excerpt,220))return [];
  try {
    const url=new URL(item.url);
    if(url.protocol==='https:' && !url.username && !url.password)
      return [{url:url.href,title:item.title,excerpt:item.excerpt}];
  } catch { /* Reject a damaged local link. */ }
  return [];
}

export function storedTurn(turn) {
  if(!turn || !id(turn.id) || turn.time<0 || turn.time>8640000000000000 || !kinds.includes(turn.kind) || !string(turn.prompt,500) ||
      !turn.prompt.trim() || !Number.isSafeInteger(turn.time)) return null;
  const {id:key,kind,prompt,time}=turn;
  const safe={id:key,kind,prompt,time};
  if(kind==='team') {
    // Never persist titles, snippets, AI summaries of team content or actionable URLs.
    safe.count=Number.isInteger(turn.count)?Math.max(0,Math.min(turn.count,180)):0;
    if(!turn.recent && Array.isArray(turn.terms) && turn.terms.length<=6 && turn.terms.every(g=>Array.isArray(g)&&g.length>0&&
      g.length<=5&&g.every(w=>string(w,64)&&w.trim())))safe.terms=turn.terms;
    if(turn.recent && ['video','training','article','reflection','announcement','topic_collection','all'].includes(turn.recent.kind)
      && Number.isInteger(turn.recent.count) && turn.recent.count>=1 && turn.recent.count<=30 &&
      typeof turn.recent.mine==='boolean' && string(turn.recent.filter,64)) {
      const {kind,count,mine,filter}=turn.recent;
      safe.recent={kind,count,mine,filter};
    }
    // Reconnect an ordinal only if all original targets still match in the same order.
    if(Array.isArray(turn.order)&&turn.order.length<=30&&turn.order.every(v=>string(v,260)))safe.order=turn.order;
  } else if(kind==='web') {
    safe.sources=Array.isArray(turn.sources)?turn.sources.slice(0,5).flatMap(publicLink):[];
  } else if(string(turn.reply,1000))safe.reply=turn.reply;
  else return null;
  return safe;
}

export function readThreads(storage,prefix) {
  const list=[];
  for(let i=0;i<storage.length;i++) {
    const key=storage.key(i);
    if(!key?.startsWith(prefix)||!id(key.slice(prefix.length)))continue;
    let parsed;
    try {parsed=JSON.parse(storage.getItem(key));} catch {continue;}
    if(!Array.isArray(parsed))continue;
    const turns=parsed.slice(-MAX_TURNS).map(storedTurn).filter(Boolean);
    if(turns.length)list.push({id:key.slice(prefix.length),turns});
  }
  return list.sort((a,b)=>b.turns.at(-1).time-a.turns.at(-1).time).slice(0,MAX_THREADS);
}

export function addTurn(threads,threadId,turn) {
  const old=threads.find(t=>t.id===threadId);
  const before=(old?.turns||[]).map(entry=>entry.kind==='team' && turn.kind==='team' &&
    (entry.prompt===turn.prompt || (entry.recent && entry.recent.kind===turn.recent?.kind))?storedTurn(entry):entry);
  const turns=[...before,turn].slice(-MAX_TURNS);
  return [{id:threadId,turns},...threads.filter(t=>t!==old)].slice(0,MAX_THREADS);
}

export function persistTurn(storage,prefix,threadId,turn,exists) {
  if(!id(threadId))throw Error('invalid conversation');
  const current=readThreads(storage,prefix);
  if(exists&&!current.some(t=>t.id===threadId))throw Error('conversation removed');
  const clean=storedTurn(turn);
  if(!clean)throw Error('invalid turn');
  const next=addTurn(current,threadId,clean);
  storage.setItem(prefix+threadId,JSON.stringify(next[0].turns));
  for(const old of current)if(!next.includes(old) && old.id!==threadId)storage.removeItem(prefix+old.id);
}

export function previousGeneral(turns) {
  const context=[];
  for(const turn of turns.slice(-2).reverse()) {
    if(turn.kind!=='general')break;
    context.unshift({question:turn.prompt,reply:turn.reply});
  }
  return context;
}

export function sameOrder(order,rows) {
  return !!order?.length && order.length===rows.length && order.every((to,i)=>to===rows[i].to);
}
