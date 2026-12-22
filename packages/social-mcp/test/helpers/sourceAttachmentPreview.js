import {readFileSync,statSync,mkdirSync,existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {startSchedulePreview} from './schedulePreview.js';
import {exportSourceCue} from '../../src/sourceClip.js';
import {registerExportedClip} from '../../src/sourceClipAssets.js';
if((process.argv.includes('--preview-source-attachment')||process.argv.includes('--preview-review-inbox'))) {
 const preview=await startSchedulePreview();
 const path=fileURLToPath(new URL('../../../../docs/qa/postpath-private-owner-test.mp4',import.meta.url));
 const bytes=readFileSync(path);
 const imported=await preview.engine.importSource({profile_id:'alpha',name:'reviewed-recording.txt',text:'Synthetic recording excerpt for owner review. Nothing will publish.',channels:['youtube'],recording:{name:'fixture.mp4',sha256:createHash('sha256').update(bytes).digest('hex'),bytes:bytes.length,last_modified:statSync(path).mtime.toISOString(),duration_seconds:3},cues:[{start_seconds:.5,end_seconds:1.5,label:'Owner reviewed excerpt'}]});
 const root=join(preview.engine.store.homePaths.mediaDir,'source-exports');if(!existsSync(root))mkdirSync(root);
 const result=exportSourceCue({source:imported.source,recordingPath:path,outputRoot:root});
 const asset=registerExportedClip(preview.engine.store,imported.source,result);
 if(process.argv.includes('--preview-review-inbox')) {
 for(const id of ['alpha','beta']){preview.engine.store.saveConnection({profile_id:id,platform:'x',user_id:id+'-fixture',account_label:'@'+id+'-fixture'},{access_token:'fixture-only'});await preview.engine.createDraft({profile_id:id,platform:'x',title:id+' launch update',caption:'Synthetic '+id+' launch update. No publishing.'});}
 preview.engine.store.saveConnection({profile_id:'alpha',platform:'youtube',channel_id:'alpha-fixture-channel',account_label:'Alpha fixture channel'},{access_token:'fixture-only'});
 await preview.engine.attachSourceClip({profile_id:'alpha',post_id:imported.posts[0].id,asset_id:asset.id,sha256:asset.sha256});
 }
 console.log(JSON.stringify({source_id:imported.source.id,asset_id:asset.id,sha256:asset.sha256,url:'http://127.0.0.1:48461/owner/sources'}));
 for(const signal of ['SIGINT','SIGTERM'])process.on(signal,async()=>{await preview.stop();process.exit(0);});
}
