import { commandText } from '../../lib/jarvis-language.js';
import { isPlaybackSecond, parseTimeLabel } from './timepoints.js';

const filler=/^(?:(?:嗯+|呃+|那个|麻烦你?|请问|请你?|帮我|替我|给我|我希望你|我想知道|我想要?|能不能|可不可以|可以帮忙|能否)[，,\s]*)+/u;
const target='(?:这里|此处|当前时间|(?:这|那|当前|刚才那|刚刚这|正在看)[一]?(?:个|条|篇|段|场|部)?(?:的)?(?:视频|影片|复盘|公告|训练|图文|片段|评论|留言|内容)?|公告|视频|复盘|训练|图文|它)';
const number='[0-9零〇一二两三四五六七八九十百]+';
const clock='(?:[0-9]{1,5}(?:[:：][0-9]{1,2}){1,2}|(?:'+number+'小时)?(?:'+number+'分(?:钟)?(?:'+number+'秒)?|'+number+'秒))';
const action=new RegExp('^(?:直接)?(?:在|给|对|把|将)?('+target+')?(?:的|下面|底下|下方|里|上|处)?\\s*(?:在|到|第)?('+clock+')?(?:处|这里|的时候|这个位置)?\\s*(?:做个|做一个|加个|加一个|发条|发个|发)?(评论|留言|留个言|说一句|标记|打个点|打点|回复)(?:一下|下)?','u');
const tail=new RegExp('^(?:在|第)?('+clock+')(?:处|这里)?','u');
const afterTarget=new RegExp('^('+target+')','u');
const pause=/不要(?:再)?(?:发|写|存|标|留言|评论|回复)|先不|别(?:再)?(?:发|写|存|标|留言|评论|回复)|不发|算了|等等|等一下|等我|取消|撤回|撤销|先别|打住|不对|改成|改为|还是先|先看|先给我看|只给我|仅自己|仅我|不要公开|私密|暂缓|先留着/u;
const separator=/^[\s,，。:：、]+/u;
const privateOnly=/草稿|仅我可见|私人|私下|自己看|仅限|(?:别|不要|不想|不准|不能|不可以|不向|不让|不对外)(?:再)?(?:公开|分享|发送|发布|给别人)/u;
const withholdComment=text=>pause.test(text)||privateOnly.test(text);

function spokenNumber(value) {
  if(!value)return 0;
  const normalized=value.replace(/[零〇一二两三四五六七八九]/g,c=>String('零一二三四五六七八九'.indexOf(c==='两'?'二':c==='〇'?'零':c)));
  if(/^\d+$/.test(normalized))return Number(normalized);
  const digits=normalized.match(/^(?:(\d)百0?)?(?:(\d?)十)?(\d)?$/);
  if(!digits)return NaN;
  return Number(digits[1]||0)*100+(digits[2]===undefined?0:Number(digits[2]||1))*10+Number(digits[3]||0);
}

export function spokenSecond(text) {
  if(/[:：]/.test(text))return parseTimeLabel(text);
  const parts=text.match(/^(.+?小时)?(?:([^分钟秒]+)分钟?)?(?:([^分钟秒]+)秒)?$/u);
  if(!parts || !text)return NaN;
  const h=spokenNumber(parts[1]?.slice(0,-2)),m=spokenNumber(parts[2]),s=spokenNumber(parts[3]);
  return (parts[1] && m>=60 || parts[2] && s>=60)?NaN:h*3600+m*60+s;
}

export function commandPrefix(raw) {
  const trimmed=raw.trim();
  const words=commandText(trimmed);
  const start=words.match(filler)?.[0].length||0;
  return {original:trimmed.slice(start),text:words.slice(start)};
}

// All results describe a preview. A model response never enters this parser.
export function spokenAction(text,original) {
  const found=text.match(action);
  const hold={action:'hold',message:'已保留原话，没有执行操作。请确认要发出的内容或改用「想和写」。'};
  if(!found) {
    if(/^(?:先别|先不要|不要|别|取消|暂不|先不).{0,5}(?:评论|标记|回复|发动态|留言)/u.test(text))return hold;
    const trailing=text.match(/[，,。]\s*(?:可以|能不能)?(?:帮我|替我)?(?:把这句话)?(?:放到|写到|发到)(?:这条视频的)?评论(?:里|区)(?:吗|吧)?[?？。!！]?$/u);
    if(trailing && trailing.index>0) {
      if(withholdComment(text)||/回复|标记|联网|动态|收藏/.test(text))return hold;
      return {action:'comment',subject:trailing[0].includes('视频')?'视频':'',body:original.slice(0,trailing.index).trim(),at:null,here:false};
    }
    // Only explicit but indirect requests need a model to extract the quoted message.
    if(/评论|留言|留一句|说一句|回复/.test(text) && /帮忙|可否|替我|可以|打算|希望|发到|放到|留下|留一句/.test(text)
        && !/怎么|怎样|哪些|哪条|谁的|多少|查看|查找|找出|搜索|有没有|什么是/.test(text)) {
      if(withholdComment(text)||/隐私|私有|标记|联网|动态|收藏/.test(text))return hold;
      return {action:'assist'};
    }
    return null;
  }
  let [,subject='',time,verb]=found;
  const kind=/标记|打点|打个点/.test(verb)?'mark':verb==='回复'?'reply':'comment';
  let rest=text.slice(found[0].length);
  if(/^(?:区|里|过|的|了什么|有哪些|是什么|怎么|功能|可以吗|吗|[?？])/u.test(rest))return null;
  if(/^(?:第[一二三四五六七八九十\d]+|给|到|在|另一个|上一|下一)/u.test(rest))return {...hold,message:'请先打开具体内容，再说「评论」或「标记」和正文。'};
  if(kind==='mark'?pause.test(text):withholdComment(text))return hold;
  if(!subject) {
    const next=rest.match(afterTarget);
    if(next && (!rest.slice(next[0].length) || separator.test(rest.slice(next[0].length)))) {
      subject=next[1];rest=rest.slice(next[0].length);
    }
  }
  const after=rest.trimStart().match(tail);
  if(after && !time) {
    time=after[1];
    rest=rest.trimStart().slice(after[0].length);
  }
  if(/^(?:[:：]\d|秒|分钟|分之|个小时)/u.test(rest)||/^\s*\d+(?:[.：:]\d+)?\s*(?:分|秒|[:：]\d)/.test(rest))return {...hold,message:'时间格式不清楚，请用 2:05 这样的分秒格式。'};
  if(time && /^\s*(?:半|[.．]\d|到|至|[-–~～—]|[零〇一二两三四五六七八九十百\d]+秒)/u.test(rest))
    return {...hold,message:'请一次指定一个完整时间点，例如「标记一分三十秒」。'};
  const at=time?spokenSecond(time):null;
  if(time&&!isPlaybackSecond(at))return {...hold,message:'请检查时间，例如 2:05 或两分五秒。'};
  if(kind==='reply' && !/评论|留言/.test(subject))return {...hold,message:'请从需要回复的那条评论打开，再说「回复这条评论，…」。'};
  const body=original.slice(original.length-rest.length).replace(separator,'').trim();
  return {action:kind,subject,at,body,here:/这里|此处|片段|这段|当前时间/.test(subject)};
}

export function suggestedComment(input,plan) {
  const action=plan?.mode==='comment_preview'?'comment':plan?.mode==='reply_preview'?'reply':null;
  const body=typeof plan?.reply==='string'?plan.reply.trim():'';
  const text=commandText(input);
  const offset=input.indexOf(body);
  const request=text.slice(0,offset);
  const tail=input.slice(offset+body.length);
  if(!action || !body || offset<1 || withholdComment(text) || !/评论|留言|回复|留一句|说一句/.test(request)
    || !/(?:评论|留言|回复|留一句|说一句)(?:这条评论|这条留言|一下|一句)?[，,。:：、\s]+$/u.test(request)
    || !/^[。！？!?\s]*$/u.test(tail)
    || (action==='reply' ? !/回复(?:这条|当前|刚才那条)/.test(request) : /回复/.test(request))
    || /第.{1,4}[条个篇]|[0-9一二三四五六七八九十两][：:分秒]|换个|另外|上一|下一/.test(request))
    throw Error('还不确定要发送哪句话。请说「评论」加正文，或从原留言打开后说「回复这条评论」加正文。');
  // Include any sentence-final punctuation omitted during extraction.
  return {action,subject:request,body:input.slice(offset).trim(),at:null,here:false};
}
