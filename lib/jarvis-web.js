// The external search service accepts one public query. Never trim off a
// correction and send the rest. Apply the same gate before UI and server I/O.
/** @param {string} text */
export function withholdWeb(text) {
  const normalized=text.normalize('NFKC').trim().replace(/[!?。]+$/u,'');
  if (!normalized || /[,;!?。\r\n]/u.test(normalized)) return true;
  if (/\b(?:cancel|stop|wait|never\s*mind|private|internal|do\s+not|don['’]?t)\b/i.test(normalized))return true;
  const q=normalized.replace(/[\s\p{Cf}]/gu,'');
  if (/队内|队里|队中|站内|内部|私下|本人|私密|私人|隐私|保密|我的(?:笔记|复盘|收藏|草稿)|仅限|本地|公开吗/.test(q))return true;
  if (/取消|撤销|撤回|暂停|停止|算了|算啦|等等|等一?下|还是|先缓|重来|算我没说|改为|改成|再说|打住|作罢|收回|禁止|拒绝|放弃|会不会|能不能|能否|可以吗/.test(q))return true;
  return /别|勿|不要|不用|不想|不必|不许|不准|不行|先不|不对|不能|不可|不再|不发|不查|不搜|不联|不传|不上|不外|免了|无需|仅在|只在|只查|只搜|只看/.test(q.replace(/[区分识级性类特]别/g,''));
}
