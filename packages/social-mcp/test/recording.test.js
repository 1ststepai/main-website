import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync,rmSync,readFileSync,statSync,mkdirSync,symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { createEngine } from '../src/engine.js';
import { createStore } from '../src/store.js';
import { exportSourceCue } from '../src/sourceClip.js';
const hash=b=>createHash('sha256').update(b).digest('hex');
const recording=fileURLToPath(new URL('../../../docs/qa/postpath-private-owner-test.mp4',import.meta.url));
const bytes=readFileSync(recording),stat=statSync(recording);
const reference={name:'selected-fixture.mp4',sha256:hash(bytes),bytes:bytes.length,last_modified:stat.mtime.toISOString(),duration_seconds:3};
test('recording/cues stay stable in isolated source queue; invalid timestamps/ranges/paths are rejected',async()=>{
 const home=mkdtempSync(join(tmpdir(),'postpath-recording-'));const engine=createEngine({home,env:{}});
 try {for(const id of ['alpha','beta'])await engine.upsertProfile({id,name:id});
 const input={profile_id:'alpha',name:'cue-notes.txt',text:'Owner reviewed cue transcript.',channels:['youtube'],recording:reference,cues:[{start_seconds:.5,end_seconds:1.5,label:'Owner selected excerpt'}]};
 const first=await engine.importSource(input);const repeated=await engine.importSource({...input,name:'renamed.txt',recording:{...reference,name:'renamed.mp4'}});
 assert.equal(repeated.source.id,first.source.id);assert.equal(repeated.deduplicated,true);assert.equal(first.source.recording.last_modified,reference.last_modified);assert.equal(first.source.cues[0].start_seconds,.5);
 assert.notEqual((await engine.importSource({...input,profile_id:'beta'})).source.id,first.source.id);
 for(const change of [{recording:{...reference,path:recording}},{recording:{...reference,last_modified:'unknown'}},{cues:[{start_seconds:2,end_seconds:1,label:'bad'}]},{cues:[{start_seconds:0,end_seconds:4,label:'out of duration'}]}]) await assert.rejects(engine.importSource({...input,...change}));
 }finally{rmSync(home,{recursive:true,force:true});}
});
test('existing FFmpeg exports a real checksum-bound fixture cue once without changing original',t=>{
 if(spawnSync('ffmpeg',['-version'],{windowsHide:true}).status!==0 || spawnSync('ffprobe',['-version'],{windowsHide:true}).status!==0){t.skip('Local FFmpeg/ffprobe absent; references remain supported, no clip claim.');return;}
 const root=mkdtempSync(join(tmpdir(),'postpath-clip-'));
 const source={id:'src_'+'a'.repeat(32),profile_id:'alpha',recording:reference,cues:[{start_seconds:.5,end_seconds:1.5,label:'Fixture excerpt'}]};
 try {
 const result=exportSourceCue({source,recordingPath:recording,outputRoot:root});assert.equal(result.status,'LOCAL_CLIP_EXPORTED_NOT_PUBLISHED');assert.ok(result.output.includes('alpha'));assert.ok(result.duration_seconds>=.9&&result.duration_seconds<=1.25);assert.equal(hash(readFileSync(recording)),reference.sha256);assert.equal(statSync(recording).mtimeMs,stat.mtimeMs);
 assert.equal(exportSourceCue({source,recordingPath:recording,outputRoot:root}).reused,true);
 const workspace=join(root,'workspace');const store=createStore({home:workspace,env:{}});store.upsertProfile({id:'alpha',name:'Alpha'});store.importSourceBundle(source,[]);
 const cli=spawnSync(process.execPath,[fileURLToPath(new URL('../bin/export-source-clip.js',import.meta.url)),'--home',workspace,'--brand','alpha','--source',source.id,'--recording',recording,'--cue','0'],{encoding:'utf8',windowsHide:true,timeout:60000});
 assert.equal(cli.status,0,cli.stderr);assert.equal(JSON.parse(cli.stdout).status,'LOCAL_CLIP_EXPORTED_NOT_PUBLISHED');
 assert.throws(()=>exportSourceCue({source:{...source,recording:{...reference,sha256:'0'.repeat(64)}},recordingPath:recording,outputRoot:root}),/checksum/);
 const outside=join(root,'outside');mkdirSync(outside);const linked=join(root,'junction');
 try{symlinkSync(outside,linked,process.platform==='win32'?'junction':'dir');assert.throws(()=>exportSourceCue({source,recordingPath:recording,outputRoot:linked}),/Symlinks/);}catch(error){if(!['EPERM','EACCES'].includes(error.code))throw error;}
 }finally{rmSync(root,{recursive:true,force:true});}
});
