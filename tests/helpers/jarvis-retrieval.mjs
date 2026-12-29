// Synthetic only. Keep the expected answers independent of the search implementation.
import {principals,createSharingFixture,versions,syntheticContent} from './sharing-browser-fixture.mjs';
import {keywords,parseRequest,resultEntry} from '../../app/workspace-ui/jarvis-model.js';

const {admin,author,member}=principals;
export async function seedRetrieval(service,docs) {
  const targets=[],clips=new Map(),trainings=new Map();
  for(const [i,[kind,title,body]] of docs.entries()){
    const key='retrieval-'+i;
    if(kind==='reflection'){
      const row=await service.saveReflection(author,null,{...syntheticContent,title,text:body},key);
      await service.shareReflection(author,row.id,{...versions(row),scope:'team'},key+'share');
      targets.push({kind,id:row.id});
    }else if(kind==='announcement'){
      const row=await service.saveAnnouncement(admin,null,{title,text:body,status:'published'},key);
      targets.push({kind,id:row.id});
    }else if(kind==='training'){
      const row=await service.saveTraining(admin,null,{title,description:body,date:'2026-10-19',status:'published'},key);
      trainings.set(title,row);
      targets.push({kind,id:row.id});
    }else if(kind==='clip'){
      if(!clips.has(title)){
        const training=trainings.get(title)??await service.saveTraining(admin,null,{title,description:'合成回看',date:'2026-10-25',status:'published'},key);
        const url='https://www.bilibili.com/video/BV1xx411c7m'+'DEFGHJKLMNPQRSTUVWXYZ'[clips.size]+'/';
        const video=await service.addVideo(admin,training.id,{title,source:'bilibili',url,position:0},key+'video');
        clips.set(title,{video:video.id,id:training.id});
      }
      const {id,video}=clips.get(title);
      const marker=body.match(/^(\d+):(\d\d) /);
      const at=marker?Number(marker[1])*60+Number(marker[2]):95+i*47;
      const comment=await service.saveComment(author,video,null,{text:body,timestampSec:at,referenceTimes:[at],rootId:null},key+'moment');
      targets.push({kind:'video',id,video,at,comment:comment.id});
    }else throw Error('Unknown source kind '+kind);
  }
  return targets.map(target=>resultEntry(target).to);
}

export async function measureRetrieval({docs,queries},discover=true){
  const {service,dispose}=await createSharingFixture();
  try{
    const targets=await seedRetrieval(service,docs);
    const results=[];
    for(const [input,index] of queries){
      if(!targets[index])throw Error('Invalid reference '+index);
      const {action,query,recent}=parseRequest(input);
      const start=performance.now();
      const rows=action!=='search'?[]:recent?await service.jarvis(member,'recent',recent):
        await service.jarvis(member,'search',{terms:keywords(query),discover});
      const rank=rows.findIndex(row=>resultEntry(row).to===targets[index])+1;
      results.push({input,index,rank,ms:Math.round(performance.now()-start),top:rows.slice(0,3).map(r=>targets.indexOf(resultEntry(r).to))});
    }
    return results;
  }finally{await dispose();}
}
