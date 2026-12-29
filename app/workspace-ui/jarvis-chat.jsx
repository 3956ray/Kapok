import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { ArrowUpRight, Check, History, MessageSquare, SquarePen, Trash2, X } from 'lucide-react';
import { addTurn, storedTurn } from './jarvis-history.js';
import { MAX_THREADS } from '../../lib/jarvis-turn.js';

// Keep the outbox only for this verified login. Closing a dialog must not abort a receipt,
// and retrying history must never replay a bookmark, publication, model call or web search.
function flush(ctx) {
  const box=ctx.historyBox.current;
  if(!box.saving)box.saving=(async()=>{
    while(box.pending.length){
      const entry=box.pending[0];
      try {
        box.receipt=await ctx.ask('history',entry);
        box.pending.shift();
      }catch(error){
        if(error.code==='VERSION_CONFLICT')box.pending=box.pending.filter(item=>item.id!==entry.id);
        throw error;
      }
    }
  })().finally(()=>{box.saving=null;});
  return box.saving;
}

export function useConversations(ctx) {
  const [state,setState]=useState(()=>({id:crypto.randomUUID(),threads:[],turns:[],loading:true}));
  const [browsing,setBrowsing]=useState(false);
  const [confirm,setConfirm]=useState(null);
  const current=useRef(state);
  const read=useRef(null);
  const mounted=useRef(false);
  const hold=useRef(false);
  const epoch=ctx.account.membership.epoch;
  function commit(change) {
    if(!mounted.current || ctx.signal.aborted)return;
    current.current={...current.current,...change};
    setState(current.current);
  }
  async function sync(id,background=false) {
    const old=current.current;
    if(background && (old.loading||old.saving||read.current))return;
    if(background && (old.warning||hold.current)){
      // Keep checking access even when the composer or failed outbox prevents replacement.
      // ctx.ask conceals and revalidates on an explicit denial.
      try{await ctx.ask('history',{action:'check',epoch});}catch{ /* Retry on focus or next tick. */ }
      return;
    }
    read.current?.abort();
    const task=new AbortController();
    read.current=task;
    if(!background)commit({loading:true,warning:''});
    try {
      const box=ctx.historyBox.current;
      if(box.pending.length)await flush(ctx);
      if(task.signal.aborted)return;
      const version=id && old.id===id?old.version:undefined;
      const result=await ctx.ask('history',{action:'read',epoch,id,version},task.signal);
      if(task.signal.aborted)return;
      if(background && hold.current)return;
      const {threads,turns}=result;
      const match=id?threads.find(t=>t.id===id):threads[0];
      const same=match && match.id===old.id;
      // Preserve live source cards only when no remote turn has changed.
      const unchanged=same && (match.version===version || (old.turns.length===turns.length &&
        turns.every((t,i)=>t.id===old.turns[i].id)));
      const blank=id===old.id&&!old.turns.length;
      commit({threads,id:match?.id||(blank?old.id:crypto.randomUUID()),version:match?.version,
        turns:unchanged?old.turns:turns,loading:false,saving:false,warning:''});
    }catch(error){
      if(task.signal.aborted)return;
      commit({loading:false,saving:false,warning:error.code==='VERSION_CONFLICT'?
        '对话已在其他设备删除，本轮未保存。':'对话未同步，请检查网络后重试。'});
    }finally{
      if(read.current===task)read.current=null;
    }
  }
  const open=useEffectEvent(()=>sync());
  useEffect(()=>{
    mounted.current=true;
    void open();
    return ()=>{mounted.current=false;read.current?.abort();};
  },[]);
  const refresh=useRef(null);
  useEffect(()=>{
    refresh.current=()=>{
      if(!document.hidden)void sync(current.current.id,true);
    };
  });
  useEffect(()=>{
    const update=()=>refresh.current();
    const timer=setInterval(update,20000);
    window.addEventListener('focus',update);
    document.addEventListener('visibilitychange',update);
    return ()=>{
      clearInterval(timer);
      window.removeEventListener('focus',update);
      document.removeEventListener('visibilitychange',update);
    };
  },[]);
  function append(payload) {
    const old=current.current;
    if(ctx.signal.aborted || !mounted.current || old.id!==state.id || old.loading)return;
    read.current?.abort();
    const turn={...payload,prompt:payload.prompt.trim().slice(0,500),id:crypto.randomUUID(),time:Date.now()};
    const clean=storedTurn(turn);
    const turns=addTurn([{id:old.id,turns:old.turns}],old.id,turn)[0].turns;
    if(!clean){commit({turns,warning:'本轮内容无法同步。'});return;}
    const box=ctx.historyBox.current;
    box.pending.push({action:'append',id:old.id,turn:clean,epoch,create:!old.turns.length});
    commit({turns,saving:true,warning:''});
    const work=flush(ctx);
    work.then(()=>{
      const now=current.current;
      if(!mounted.current || old.id!==now.id || now.turns.at(-1)?.id!==turn.id)return;
      const {version,time,seen}=box.receipt;
      // A write receipt can include previously unseen messages from another device.
      // Never authorize a deletion at that revision until the local transcript matches it.
      const unseen=JSON.stringify(now.turns.map(t=>t.id))!==seen;
      const summary={id:old.id,title:now.turns[0].prompt.slice(0,60),updated:time,version,unseen};
      commit({saving:false,version:unseen?now.version:version,
        threads:[summary,...now.threads.filter(t=>t.id!==old.id)].slice(0,MAX_THREADS),
        warning:unseen?'另一台设备有新消息，请同步后查看。':''});
    },error=>commit({saving:false,warning:error.code==='VERSION_CONFLICT'?
      '对话已在其他设备删除，本轮未保存。':'对话未同步，请检查网络后重试。'}));
  }
  function choose(id) {
    setConfirm(null);setBrowsing(false);
    if(id){void sync(id);return;}
    read.current?.abort();
    commit({id:crypto.randomUUID(),turns:[],version:undefined,warning:'',loading:false});
  }
  async function remove(id) {
    const thread=state.threads.find(t=>t.id===id);
    if(!thread||id!==state.id||thread.version!==state.version||thread.unseen||ctx.signal.aborted)return;
    read.current?.abort();
    commit({saving:true});
    try {
      await ctx.ask('history',{action:'remove',id,version:thread.version,epoch});
      if(!mounted.current)return;
      setConfirm(null);
      if(state.id===id)commit({id:crypto.randomUUID(),turns:[],version:undefined});
      commit({threads:state.threads.filter(t=>t.id!==id),saving:false});
    }catch(error){
      setConfirm(null);
      commit({saving:false,warning:error.code==='VERSION_CONFLICT'?
        '其他设备已更新对话，请同步后重新确认删除。':'未能确认删除，请重新同步。'});
    }
  }
  return {...state,append,browsing,setBrowsing,confirm,choose,remove,hold,
    setConfirm:id=>{if(id)read.current?.abort();setConfirm(id);},
    refresh:()=>refresh.current(),
    pending:!!state.warning && !!ctx.historyBox.current.pending.length,
    retry:()=>sync(state.turns.length?state.id:undefined)};
}

export function ChatTools({chat,disabled:busy}) {
  const disabled=busy||chat.saving||chat.loading;
  return <div className="chat-tools">
    <button type="button" aria-label="历史对话" title="历史对话" className="icon-button chat-history-toggle"
      aria-expanded={chat.browsing} disabled={disabled} onClick={()=>{chat.setConfirm(null);if(!chat.browsing)chat.refresh();chat.setBrowsing(!chat.browsing);}}><History size={19}/></button>
    <button type="button" aria-label="新对话" title="新对话" className="icon-button" disabled={disabled||chat.pending} onClick={()=>chat.choose()}><SquarePen size={18}/><span>新对话</span></button>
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
export function HistoryPanel({chat,disabled:busy}) {
  const disabled=busy||chat.saving||chat.loading||chat.pending;
  return <aside className="chat-history" aria-label="历史对话列表">
    <h3>历史对话</h3>
    {chat.warning&&<p role="status">{chat.warning} <button disabled={chat.loading||chat.saving} onClick={chat.retry}>重新同步</button></p>}
    <div className="chat-thread-list">
      {!chat.loading&&!chat.warning&&!chat.threads.length&&<p>发送第一条消息后，对话会保留在这里。</p>}
      {chat.threads.map(({id,title,updated,unseen},i)=>{
        const label=dayName(updated);
        return <div key={id}>
          {(!i||label!==dayName(chat.threads[i-1].updated))&&<h4>{label}</h4>}
          {chat.confirm===id?<div className="chat-thread confirm">
            <span>删除这段对话？</span>
            <button disabled={disabled} aria-label="取消删除" onClick={()=>chat.setConfirm(null)}><X size={17}/></button>
            <button disabled={disabled} aria-label="确认删除对话" onClick={()=>chat.remove(id)}><Check size={17}/></button>
          </div>:<div className="chat-thread" data-selected={chat.id===id}>
            <button disabled={disabled} aria-current={chat.id===id?'true':undefined} onClick={()=>chat.choose(id)} title={title}>
              <MessageSquare size={14}/><span>{title}</span>
            </button>
            {id===chat.id&&<button disabled={disabled||unseen||chat.version!==chat.threads[i].version} aria-label={'删除对话 '+title} onClick={()=>chat.setConfirm(id)}><Trash2 size={15}/></button>}
          </div>}
        </div>;
      })}
    </div>
    <p className="chat-storage">随账号同步，仅自己可见。保留最近 40 段，每段最多 60 轮。打开对话后可删除。</p>
  </aside>;
}

export function PublicSources({sources}) {
  return sources.map(item=><a className="jarvis-link" key={item.url} href={item.url} target="_blank" rel="noreferrer">
    <strong>{item.title} <ArrowUpRight size={14}/></strong><small>{new URL(item.url).hostname}</small>{item.excerpt}</a>);
}
