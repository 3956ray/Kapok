import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Check, History, MessageSquare, SquarePen, Trash2, X } from 'lucide-react';
import { addTurn, historyKey, persistTurn, readThreads, storedTurn } from './jarvis-history.js';

export function useConversations(ctx) {
  const prefix=historyKey(ctx);
  const pointer='kapok:ui:'+ctx.actorId+':jarvis-thread';
  const [state,setState]=useState(()=>{
    try {
      const threads=readThreads(localStorage,prefix);
      const selected=sessionStorage.getItem(pointer);
      const current=threads.find(t=>t.id===selected)??(selected==null?threads[0]:null);
      return {threads,id:current?.id||crypto.randomUUID()};
    }catch{return {threads:[],id:crypto.randomUUID(),warning:'本机存储不可用，对话仅在本次打开时保留。'};}
  });
  const [browsing,setBrowsing]=useState(false);
  const [confirm,setConfirm]=useState(null);
  const stateRef=useRef(state);
  function commit(next) {
    stateRef.current=next;setState(next);
    try {sessionStorage.setItem(pointer,next.id);}catch{ /* Optional tab preference. */ }
  }
  useEffect(()=>{
    function sync(event) {
      if(event.key && !event.key.startsWith(prefix))return;
      try{
        const threads=readThreads(localStorage,prefix);
        const old=stateRef.current;
        const removed=old.threads.some(t=>t.id===old.id)&&!threads.some(t=>t.id===old.id);
        const next={threads,id:removed?crypto.randomUUID():old.id};
        stateRef.current=next;setState(next);
      }catch{ /* Keep unsaved turns until this dialog closes. */ }
    }
    window.addEventListener('storage',sync);
    return ()=>window.removeEventListener('storage',sync);
  },[prefix]);
  const current=state.threads.find(t=>t.id===state.id);
  function append(payload) {
    if(ctx.signal.aborted || stateRef.current.id!==state.id)return;
    const turn={...payload,prompt:payload.prompt.trim().slice(0,500),id:crypto.randomUUID(),time:Date.now()};
    const old=stateRef.current;
    let warning=old.warning;
    try {persistTurn(localStorage,prefix,old.id,turn,old.threads.some(t=>t.id===old.id));}
    catch {warning='本轮未能保存到浏览器。请检查存储空间或隐私设置。';}
    commit({...old,threads:addTurn(old.threads,old.id,turn),warning});
  }
  function choose(id) {
    setConfirm(null);setBrowsing(false);
    // Drop in-memory excerpts when leaving a thread. Returning rechecks access.
    const threads=state.threads.map(t=>t.id===state.id && t.id!==id?{...t,turns:t.turns.map(storedTurn).filter(Boolean)}:t);
    commit({...state,threads,id:id||crypto.randomUUID()});
  }
  function remove(id) {
    if(ctx.signal.aborted)return;
    try{localStorage.removeItem(prefix+id);}
    catch{commit({...state,warning:'未能删除对话，请检查浏览器存储。'});return;}
    setConfirm(null);
    commit({...state,threads:state.threads.filter(t=>t.id!==id),id:state.id===id?crypto.randomUUID():state.id});
  }
  return {...state,turns:current?.turns||[],append,browsing,setBrowsing,confirm,setConfirm,choose,remove};
}

export function ChatTools({chat,disabled}) {
  return <div className="chat-tools">
    <button type="button" aria-label="历史对话" title="历史对话" className="icon-button chat-history-toggle"
      aria-expanded={chat.browsing} disabled={disabled} onClick={()=>{chat.setConfirm(null);chat.setBrowsing(!chat.browsing);}}><History size={19}/></button>
    <button type="button" aria-label="新对话" title="新对话" className="icon-button" disabled={disabled} onClick={()=>chat.choose()}><SquarePen size={18}/><span>新对话</span></button>
  </div>;
}
function dayName(epoch) {
  const time=new Date(epoch);
  const today=new Date();today.setHours(0,0,0,0);
  if(time>=today)return '今天';
  today.setDate(today.getDate()-1);
  if(time>=today)return '昨天';
  return time.toLocaleDateString('zh-CN',{month:'long',day:'numeric',...(time.getFullYear()!==new Date().getFullYear()?{year:'numeric'}:{})});
}
export function HistoryPanel({chat,disabled}) {
  return <aside className="chat-history" aria-label="历史对话列表">
    <h3>历史对话</h3>
    <div className="chat-thread-list">
      {!chat.threads.length&&<p>发送第一条消息后，对话会保留在这里。</p>}
      {chat.threads.map(({id,turns},i)=>{
        const title=turns[0].prompt.slice(0,60),label=dayName(turns.at(-1).time);
        return <div key={id}>
          {(!i||label!==dayName(chat.threads[i-1].turns.at(-1).time))&&<h4>{label}</h4>}
          {chat.confirm===id?<div className="chat-thread confirm">
            <span>删除这段对话？</span>
            <button disabled={disabled} aria-label="取消删除" onClick={()=>chat.setConfirm(null)}><X size={17}/></button>
            <button disabled={disabled} aria-label="确认删除对话" onClick={()=>chat.remove(id)}><Check size={17}/></button>
          </div>:<div className="chat-thread" data-selected={chat.id===id}>
            <button disabled={disabled} aria-current={chat.id===id?'true':undefined} onClick={()=>chat.choose(id)} title={title}>
              <MessageSquare size={14}/><span>{title}</span>
            </button>
            <button disabled={disabled} aria-label={'删除对话 '+title} onClick={()=>chat.setConfirm(id)}><Trash2 size={15}/></button>
          </div>}
        </div>;
      })}
    </div>
    <p className="chat-storage">仅保存在此浏览器，退出登录后清除。最多保留 40 段对话，每段 60 轮。</p>
  </aside>;
}

export function PublicSources({sources}) {
  return sources.map(item=><a className="jarvis-link" key={item.url} href={item.url} target="_blank" rel="noreferrer">
    <strong>{item.title} <ArrowUpRight size={14}/></strong><small>{new URL(item.url).hostname}</small>{item.excerpt}</a>);
}
