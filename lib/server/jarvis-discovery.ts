// Secondary retrieval only. Never use approximate matches to resolve a write target.
// Keep numbers, dates and explicit multi-filter requests on the strict path.
const zoneOffense=['破联防','破区域防守','区域进攻','破区域','破杯','zone offense','zone attack'];
const synonyms=[
  ['区域防守','联防','防区','zone'],zoneOffense,
  ['三人杯','杯子','三人包夹'],['弱侧','弱边'],['强侧','强边'],['端区','得分区'],
  ['回传','安全盘','回盘'],['控盘手','持盘手','handler'],['持盘人','拿盘','持盘手'],
  ['长传','长盘','深区','huck'],['回切','折返','折回'],['切入','短切','内切'],
  ['边线','边路'],['争高','高空盘','高盘','摘盘'],['假动作','晃开','晃人'],
  ['横传','倒盘','横向转移'],['开盘','发盘'],['逆风','顶风'],['顺风','下风'],
  ['断盘','拍掉','碰掉','拦截'],['失误','掉盘','没接住'],['赛后总结','复盘'],
  ['球衣','队服'],['聚餐','吃饭'],['场地','草场','球场','草地'],['体育馆','进馆','室内场'],['集合','碰头'],
  ['正手','forehand','flick'],['反手','backhand'],['竖排','纵排','vertical stack']
];
const common=new Set((
  '训练 练习 比赛 复盘 视频 片段 队员 队友 资料 时候 最后 开始 找到 动作 记录 一下 之前 之后 应该 到底 '+
  '两个 个人 发生 大家 知道 记得 一次 成功 今天 昨天 现在 一直 问题 已经 回看 提醒 接到 中间 对面 里面 '+
  '方面 分析 总结 需要 一个 几个 看看 办法 内容 地方 前面 后面 相关 关于 以前 当时 接住 原因 负责 出来 过去 '+
  '回来 以后 后来 一起 位置 事情 情况 直接 结果 什么 还有 进行'
).split(' '));
const uninformative=/[的呢了啊吗么哪谁啥我你咱它他她与和也都在请帮想找去给说这那有是要着很被能不该才再就还呀]/;

export function discovery(terms:string[][]) {
  if(terms.length!==1)return;
  // Short tactical queries arrive as an already-expanded exact group. Use the
  // whole concept, never the overlapping “联防”/“区域防守” pairs on their own.
  if(terms[0].every(word=>zoneOffense.includes(word))){
    return {minHits:1,tokens:JSON.stringify(zoneOffense.map(word=>[word,4])),hint:'',specific:true};
  }
  if(terms[0].length!==1)return;
  const text=terms[0][0].normalize('NFKC').toLowerCase();
  if(text.length<4 || text.length>100 || /\d|号|https?:|收藏|私[密人]|草稿/.test(text))return;
  const termsByWeight=new Map<string,number>();
  // A single name or generic verb in an unrelated question must not hijack chat.
  const teamContext=/队内|队友|队员|飞盘|训练|晨训|夜训|复盘|比赛|联赛|对抗|换防|攻防|传盘|接盘|出盘|犯规|制胜分|得分|最后一分/.test(text)
    || /正手|反手|联防|边线|回切|端区|三人杯|持盘|横传|回传|假动作|高盘|长传|倒盘|回盘|防区|控盘/.test(text);
  function add(word:string,weight:number){
    if(!common.has(word))termsByWeight.set(word,Math.max(weight,termsByWeight.get(word)??0));
  }
  for(const aliases of synonyms){
    if(aliases.some(token=>text.includes(token)))for(const token of aliases)add(token,text.includes(token)?4:2);
  }
  // Adjacent pairs preserve short names and compound tactics without a dictionary service.
  for(const part of text.match(/[\p{Script=Han}]+|[a-z]{3,}/gu)??[]){
    if(/^[a-z]/.test(part)){add(part,3);continue;}
    const chars=Array.from(part);
    for(let i=1;i<chars.length;i++){
      const pair=chars[i-1]+chars[i];
      if(!uninformative.test(pair))add(pair,/^[往跟从向把又]/.test(pair)?1:3);
    }
  }
  if(!termsByWeight.size)return;
  const hint=/片段|镜头|录像|视频|慢放|慢镜|哪段|哪一段|回看|那球/.test(text)?'clip':
    /复盘|赛后总结/.test(text)?'reflection':/练习|训练|分组|晨训|夜训|练\p{Script=Han}/u.test(text)?'training':
    /通知|公告|报名|集合/.test(text)?'announcement':'';
  return {minHits:teamContext?1:2,tokens:JSON.stringify([...termsByWeight].sort((a,b)=>b[1]-a[1]).slice(0,24)),hint};
}

// Build one permission-fenced snapshot. Split D1 compound selects into small groups.
// Direct matches win across all groups, preserving each group's original limit.
export function discoveryQuery(groups:string[],filter:string,evidence:string) {
  const sources=groups.map((sql,i)=>`, g${i}(kind,id,title,body,video,at,comment,meta) AS (${sql})`).join('');
  const combined=groups.map((_,i)=>`SELECT ${i} section,* FROM g${i}`).join(' UNION ALL ');
  return sources+`,
  entries AS MATERIALIZED (${combined}),
  direct AS MATERIALIZED (
    SELECT kind,id,title,substr(body,1,125) excerpt,video,at,comment,section,
      row_number() OVER (PARTITION BY section ORDER BY (at IS NOT NULL) DESC,title,id,video,at,comment) seq
    FROM entries WHERE ${filter} AND (section=0 OR (${evidence}))
  ),
  tokens AS (SELECT json_extract(value,'$[0]') word,json_extract(value,'$[1]') weight FROM json_each(?)),
  matches AS (
    SELECT kind,id,title,body,video,at,comment,word,weight,
      instr(lower(title),word) title_pos,instr(lower(body),word) body_pos
    FROM entries CROSS JOIN tokens WHERE NOT EXISTS (SELECT 1 FROM direct)
  ), ranked AS (
    SELECT kind,id,title,body,video,at,comment,min(nullif(body_pos,0)) pos,sum(CASE WHEN weight>=2 THEN 1 ELSE 0 END) hits,
      sum(weight+CASE WHEN title_pos>0 THEN 1 ELSE 0 END)
        +CASE WHEN (CASE WHEN at IS NOT NULL THEN 'clip' ELSE kind END)=? THEN 5 ELSE 0 END relevance
    FROM matches WHERE title_pos>0 OR body_pos>0
    GROUP BY kind,id,video,at,comment,title
    HAVING (max(CASE WHEN body_pos>0 THEN weight ELSE 0 END)>=2 OR (at IS NULL AND comment IS NULL AND max(weight)>=3))
      AND hits>=?
      AND max(CASE WHEN word NOT IN ('早上','上午','中午','下午','晚上','周一','周二','周三','周四','周五','周六','周日','周末') THEN weight ELSE 0 END)>=2
  )
  SELECT kind,id,title,excerpt,video,at,comment,relevance,hits FROM (
    SELECT kind,id,title,excerpt,video,at,comment,NULL relevance,NULL hits,section,seq
      FROM direct WHERE seq<=30
    UNION ALL
    SELECT kind,id,title,substr(body,max(1,coalesce(pos,1)-35),125),video,at,comment,relevance,hits,0,0
      FROM ranked ORDER BY section,seq,relevance DESC,title,id,video,at,comment
      LIMIT CASE WHEN EXISTS (SELECT 1 FROM direct) THEN 90 ELSE 12 END
  )`;
}
