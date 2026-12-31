// Keep only explicitly submitted turns. A previously visible source isn't a grant.
export const MAX_THREADS=40, MAX_TURNS=60;
const string=(value,max)=>typeof value==='string' && value.length<=max;
export const validId=value=>string(value,36)&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
const kinds=['team','general','web','receipt'];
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
  if(!turn || !validId(turn.id) || turn.time<0 || turn.time>8640000000000000 || !kinds.includes(turn.kind) || !string(turn.prompt,500) ||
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
    if(safe.recent?.kind==='training' && Array.isArray(turn.videoOrder) && turn.videoOrder.length<=120 &&
       turn.videoOrder.every(v=>string(v,260)))safe.videoOrder=turn.videoOrder;
  } else if(kind==='web') {
    safe.sources=Array.isArray(turn.sources)?turn.sources.slice(0,5).flatMap(publicLink):[];
  } else if(string(turn.reply,1000))safe.reply=turn.reply;
  else return null;
  return safe;
}
