import { MAX_THREADS, MAX_TURNS, storedTurn } from '../../lib/jarvis-turn.js';
export { storedTurn };

export function addTurn(threads,threadId,turn) {
  const old=threads.find(t=>t.id===threadId);
  const before=(old?.turns||[]).map(entry=>entry.kind==='team' && turn.kind==='team' &&
    (entry.prompt===turn.prompt || (entry.recent && entry.recent.kind===turn.recent?.kind))?storedTurn(entry):entry);
  const turns=[...before,turn].slice(-MAX_TURNS);
  return [{id:threadId,turns},...threads.filter(t=>t!==old)].slice(0,MAX_THREADS);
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
