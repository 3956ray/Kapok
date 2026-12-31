import { commandText } from './jarvis-language.js';

// The external search service accepts one public query. Never trim off a
// correction and send the rest. Apply the same gate before UI and server I/O.
/** @param {string} text */
export function withholdWeb(text) {
  const normalized=commandText(text.normalize('NFKC')).trim().replace(/[!?。]+$/u,'');
  if (!normalized || /[,;!?。\r\n]/u.test(normalized)) return true;
  if (/\b(?:cancel|stop|wait|never\s*mind|private|internal|do\s+not|don['’]?t)\b/i.test(normalized))return true;
  const q=normalized.replace(/[\s\p{Cf}]/gu,'');
  if (/(?:我|我们|咱们|本队|队友|队员|kapok).*(?:复盘|录像|评论|标记|训练档案|私人|笔记|草稿|收藏|动态|公告|留言|资料)/i.test(q))return true;
  if (/(?:没有?|未|不|禁止|严禁|不得|不许|不可|不能|不允许|请勿|切勿)(?:对外)?(?:公开|外传|外发|分享|泄露)/.test(q))return true;
  if (/(?:我们|咱们|本队|kapok).*(?:训练|比赛)的?(?:视频|录像|记录|里|中|时|当中)/i.test(q))return true;
  if (/队内|队里|队中|站内|内部|私下|本人|私密|私人|隐私|保密|我的(?:笔记|复盘|收藏|草稿)|仅限|本地|公开吗/.test(q))return true;
  if (/取消|撤销|撤回|暂停|停止|算了|算啦|等等|等一?下|还是|先缓|重来|算我没说|改为|改成|再说|打住|作罢|收回|禁止|拒绝|放弃|会不会|能不能|能否|可以吗/.test(q))return true;
  return /别|勿|不要|不用|不想|不必|不许|不准|不行|先不|不对|不能|不可|不再|不发|不查|不搜|不联|不传|不上|不外|免了|无需|仅在|只在|只查|只搜|只看/.test(q.replace(/[区分识级性类特]别/g,''));
}
