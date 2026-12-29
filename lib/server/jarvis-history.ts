import type { Principal } from '../contracts/index';
import { MAX_THREADS, MAX_TURNS, storedTurn, validId } from '../jarvis-turn.js';
import { DomainError } from './domain.ts';
import { identityTuple } from './identity.ts';
import type { LearningDependencies } from './learning';

type Member=Awaited<ReturnType<LearningDependencies['activeMember']>>;
const invalid=()=>new DomainError('INVALID_INPUT','对话请求无效，请重新打开。');
const stale=()=>new DomainError('VERSION_CONFLICT','对话已在其他设备更新或删除，请重新同步。',409);

// Only the authenticated identity chooses the owner. Recheck it inside each D1 transaction.
// Turn IDs are idempotency keys. A removed thread retains only a marker to fence late retries.
export async function history(db:D1Database,p:Principal|null,account:Member,body:object) {
  const {membership:m,user}=account;
  const {action,id,epoch,turn,create,version}=body as Record<string,unknown>;
  if(!p||epoch!==m.epoch)throw new DomainError('FORBIDDEN','成员状态已变化，请重新登录。',403);
  const permitted=action==='append'?['turn','create']:['version'];
  if(Object.keys(body).some(k=>!['action','id','epoch',...permitted].includes(k)))throw invalid();
  if(id!==undefined && (typeof id!=='string'||!validId(id)))throw invalid();
  if(action==='check')return {active:true};
  const args=[m.teamId,user.id,m.id,m.epoch,...identityTuple(p)];
  const active=`EXISTS(SELECT 1 FROM memberships m JOIN users u ON u.id=m.user_id
    JOIN auth_identities a ON a.user_id=u.id WHERE m.team_id=? AND m.user_id=? AND m.id=? AND m.epoch=?
    AND m.status='active' AND u.status='active' AND a.provider=? AND a.issuer=? AND a.subject=?)`;
  const mine=`team_id=? AND owner_id=? AND `+active;
  const actor=[m.teamId,user.id,...args];
  const own=`id=? AND `+mine;
  const stmt=(sql:string,...params:unknown[])=>db.prepare(sql).bind(...params);
  if(action==='read') {
    if(version!==undefined && (!Number.isSafeInteger(version)||!id))throw invalid();
    // A single snapshot: only summaries for other conversations, only the selected thread's turns.
    const [list,messages]=await db.batch<Record<string,unknown>>([
      stmt(`SELECT h.id,h.latest AS version,last.created_at AS updated,
        (SELECT substr(json_extract(x.payload,'$.prompt'),1,60) FROM jarvis_turns x WHERE x.thread_id=h.id AND x.payload IS NOT NULL ORDER BY x.seq LIMIT 1) title
        FROM jarvis_threads h JOIN jarvis_turns last ON last.seq=h.latest AND last.thread_id=h.id
        WHERE removed=0 AND ${mine} ORDER BY h.latest DESC LIMIT ${MAX_THREADS}`,...actor),
      stmt(`WITH chosen AS (SELECT id,latest FROM jarvis_threads WHERE removed=0 AND ${mine}
        AND (? IS NULL OR id=?) ORDER BY latest DESC LIMIT 1)
        SELECT t.payload,t.created_at AS time FROM jarvis_turns t JOIN chosen c ON c.id=t.thread_id
        WHERE c.latest<>? AND t.payload IS NOT NULL ORDER BY t.seq LIMIT ${MAX_TURNS}`,...actor,id??null,id??null,version??-1)
    ]);
    return {threads:list.results,turns:messages.results.map(row=>({...JSON.parse(String(row.payload)),time:row.time}))};
  }
  if(typeof id!=='string')throw invalid();
  const purge=stmt(`DELETE FROM jarvis_turns WHERE thread_id IN
    (SELECT id FROM jarvis_threads WHERE removed=1 AND ${mine})`,...actor);
  if(action==='remove') {
    if(typeof version!=='number'||!Number.isSafeInteger(version)||version<=0)throw invalid();
    const [, ,removed]=await db.batch([
      stmt(`UPDATE jarvis_threads SET removed=1 WHERE ${own} AND latest=? AND removed=0`,id,...actor,version),
      purge,
      stmt(`SELECT 1 FROM jarvis_threads WHERE ${own} AND latest=? AND removed=1`,id,...actor,version)
    ]);
    if(!removed.results.length)throw stale();
    return {removed:true};
  }
  if(action!=='append'||typeof create!=='boolean')throw invalid();
  const clean=storedTurn(turn);
  if(!clean)throw invalid();
  const payload=JSON.stringify(clean);
  if(payload.length>20000)throw invalid();
  const statements=[
    stmt(`INSERT INTO jarvis_turns(thread_id,turn_id,payload,created_at)
      SELECT id,?,?,? FROM jarvis_threads WHERE ${own} AND removed=0
      ON CONFLICT(thread_id,turn_id) DO NOTHING`,clean.id,payload,Date.now(),id,...actor),
    stmt(`UPDATE jarvis_threads SET latest=(SELECT max(seq) FROM jarvis_turns WHERE thread_id=? AND payload IS NOT NULL)
      WHERE ${own} AND removed=0`,id,id,...actor),
    // Retain the uniqueness key without text so an evicted turn cannot be replayed.
    stmt(`UPDATE jarvis_turns SET payload=NULL,created_at=0 WHERE payload IS NOT NULL
      AND thread_id IN (SELECT id FROM jarvis_threads WHERE ${own} AND removed=0)
      AND seq NOT IN (SELECT seq FROM jarvis_turns WHERE thread_id=? AND payload IS NOT NULL
        ORDER BY seq DESC LIMIT ${MAX_TURNS})`,id,...actor,id),
    stmt(`UPDATE jarvis_threads SET removed=1 WHERE id IN (SELECT id FROM jarvis_threads WHERE ${mine}
      AND removed=0 ORDER BY latest DESC LIMIT -1 OFFSET ${MAX_THREADS})`,...actor),
    purge,
    stmt(`SELECT h.latest AS version,t.created_at AS time,t.seq,
        (SELECT json_group_array(turn_id) FROM (SELECT turn_id FROM jarvis_turns
          WHERE thread_id=h.id AND payload IS NOT NULL ORDER BY seq)) AS seen
      FROM jarvis_threads h
      JOIN jarvis_turns t ON t.thread_id=h.id WHERE ${own} AND h.removed=0 AND t.turn_id=? AND t.payload=?`,id,...actor,clean.id,payload)
  ];
  if(create)statements.unshift(stmt(`INSERT INTO jarvis_threads(id,team_id,owner_id)
    SELECT ?,?,? WHERE ${active} ON CONFLICT(id) DO NOTHING`,id,m.teamId,user.id,...args));
  const result=(await db.batch(statements)).at(-1)?.results[0];
  if(!result)throw stale();
  return result;
}
