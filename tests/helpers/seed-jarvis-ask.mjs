// Fresh local D1 only. Never attach the sharing-browser proxy to a production origin.
import {mkdir} from 'node:fs/promises';
import {createSharingFixture,principals} from './sharing-browser-fixture.mjs';

const name=process.argv[2]||'ask';
if(!/^ask(?:-\d+)?$/.test(name))throw Error('Use a fresh ask-<number> fixture');
const persist='.sites-runtime/'+name+'/state';
await mkdir('.sites-runtime/'+name,{recursive:true});
await mkdir(persist);
const {admin,author}=principals;
const {service:s,db,dispose}=await createSharingFixture({persist});
try {
  const add=async(title,date,key,published)=>{
    const t=await s.saveTraining(admin,null,{title:'练习 · '+title,description:'合成训练',date,status:'published'},'training-'+key);
    const video=await s.addVideo(admin,t.id,{title,source:'bilibili',url:'https://www.bilibili.com/video/'+key+'/',position:0},key);
    await db.prepare('UPDATE video_events SET published_at=? WHERE video_id=?').bind(published,video.id).run();
    return video;
  };
  await add('反手长传','2026-12-19','BV1xx411c7mD','2026-12-21T12:00:00Z');
  if(process.argv.includes('--sequence'))
    await add('切入时机','2026-11-17','BV1xx411c7mF','2026-11-18T12:00:00Z');
  const game=await add('广州比赛下半场','2026-09-01','BV1xx411c7mE','2026-12-24T12:00:00Z');
  await s.saveComment(author,game.id,null,{text:'破联防时先连续倒盘，耐心等待，弱侧出现空位后再向前传球。',timestampSec:215,referenceTimes:[215],rootId:null},'comment');
  const post=await s.saveLearningPost(author,null,{kind:'video',category:'基本功',title:'正手出盘示范',video:{source:'youtube',url:'https://youtu.be/dQw4w9WgXcQ'}},'post');
  await s.publishLearningPost(author,post.id,{expectedVersion:post.version,expectedMembershipEpoch:post.membershipEpoch},'pub');
  await db.prepare('UPDATE learning_post_publications SET published_at=? WHERE post_id=?').bind('2026-12-22T12:00:00Z',post.id).run();
} finally {await dispose();}
