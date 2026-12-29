import {useEffect, useRef, useState} from 'react';
import {Mic, Square} from 'lucide-react';

// Voice is opt-in. Never submit a transcript as a command without user input.
export function Voice({ctx,onText,onError,onStart,disabled}) {
  const running=useRef(null);
  const [status,setStatus]=useState('');
  useEffect(()=>()=>{running.current?.abort();},[]);
  async function record() {
    if (running.current) { running.current.stop?.(); return; }
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
      onError('当前环境无法录音。请用 HTTPS 浏览器或键盘听写。'); return;
    }
    onStart();
    onError('');
    const job = new AbortController();
    running.current=job;
    const finish=()=>{ if(running.current===job) { running.current=null; setStatus(''); } };
    setStatus('准备录音');
    let stream;
    try {
      stream=await navigator.mediaDevices.getUserMedia({audio:true});
      const release=()=>stream.getTracks().forEach(track=>track.stop());
      if(job.signal.aborted) { release(); return; }
      const mic=new MediaRecorder(stream,{audioBitsPerSecond:64000});
      const chunks=[];
      job.stop=()=>{if(mic.state==='recording') mic.stop();};
      const timer=setTimeout(job.stop,60000);
      job.signal.addEventListener('abort',()=>{clearTimeout(timer);job.stop();release();});
      mic.ondataavailable=({data})=>chunks.push(data);
      mic.onerror=()=>{job.abort();onError('录音中断，请重试。');finish();};
      mic.onstop=async()=>{
        clearTimeout(timer);
        release();
        if(job.signal.aborted) return;
        setStatus('转写中');
        try {
          const blob=new Blob(chunks);
          if(!blob.size || blob.size>3000000) throw Error('没有收到声音或录音过长，请重新录制。');
          const data=await new Promise((resolve,reject)=>{
            const reader=new FileReader();
            reader.onload=()=>resolve(reader.result.split(',')[1]);
            reader.onerror=()=>reject(Error('无法读取录音。'));
            reader.readAsDataURL(blob);
          });
          const res=await ctx.ask('transcribe',{input:data},job.signal);
          if(!job.signal.aborted) onText(res.text);
        } catch(e) { if(!job.signal.aborted) onError(e.message); }
        finally { if(!job.signal.aborted) finish(); }
      };
      mic.start();
      setStatus('停止录音');
    } catch {
      stream?.getTracks().forEach(t=>t.stop());
      if(!job.signal.aborted) {job.abort();onError('未能启动录音，请检查麦克风权限。');finish();}
    }
  }
  return <button type="button" className={'icon-button jarvis-voice'+(status?' live':'')} aria-label={status||'语音输入'}
    title={status||'语音输入，最多一分钟'} disabled={disabled||!!status&&status!=='停止录音'} onClick={record}>
    {status==='停止录音'?<Square size={16}/>:<Mic size={18}/>}
    {status && <span role="status">{status}</span>}
  </button>;
}
