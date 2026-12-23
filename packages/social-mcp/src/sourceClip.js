import { createHash } from 'node:crypto';
import { lstatSync, realpathSync, readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync, existsSync, renameSync } from 'node:fs';
import { resolve, dirname, join, parse, relative, isAbsolute } from 'node:path';
import { spawnSync } from 'node:child_process';
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
export function noLinks(path) {
 let current=resolve(path);
 while(current!==parse(current).root) {if(lstatSync(current).isSymbolicLink())throw new Error('Symlinks/junctions are not accepted for selected files or output.');current=dirname(current);}
 return realpathSync(path);
}
function run(tool,args) {
 const result=spawnSync(tool,args,{encoding:'utf8',windowsHide:true,timeout:60000,maxBuffer:1024*1024});
 if(result.error || result.status!==0)throw new Error(`${tool} unavailable or conversion failed. No clip is verified; originals are unchanged.`);
 return result.stdout;
}
// Local owner CLI only. Never exposed as a path-reading MCP/HTTP tool.
export function exportSourceCue({source,recordingPath,outputRoot,cueIndex=0}) {
 if(!source?.recording || !/^[a-z0-9_-]{2,64}$/.test(source.profile_id) || !/^src_[a-f0-9]{32}$/.test(source.id))throw new Error('Select an existing brand source recording reference.');
 const cue=source.cues?.[cueIndex];if(!cue || !Number.isFinite(cue.start_seconds)||!Number.isFinite(cue.end_seconds)||cue.start_seconds<0||cue.end_seconds<=cue.start_seconds||cue.end_seconds-cue.start_seconds>60)throw new Error('Select an owner cue between 0 and 60 seconds.');
 const selected=noLinks(recordingPath); const stat=lstatSync(selected);
 if(!stat.isFile() || stat.size>256*1024*1024 || stat.size!==source.recording.bytes)throw new Error('Selected recording size/type does not match reference (256 MB local limit).');
 const bytes=readFileSync(selected);if(hash(bytes)!==source.recording.sha256)throw new Error('Selected recording checksum does not match the source reference.');
 const root=noLinks(outputRoot);
 const directory=join(root,source.profile_id,source.id);if(!existsSync(join(root,source.profile_id)))mkdirSync(join(root,source.profile_id));
 noLinks(join(root,source.profile_id));
 if(!existsSync(directory))mkdirSync(directory);
 const canonical=noLinks(directory);const boundary=relative(root,canonical);if(boundary.startsWith('..')||isAbsolute(boundary))throw new Error('Output outside selected root.');
 const key=hash(JSON.stringify([source.recording.sha256,cue.start_seconds,cue.end_seconds,'h264-aac-v1'])).slice(0,24);
 const output=join(canonical,`cue-${key}.mp4`),receiptPath=output+'.json';
 if(existsSync(output)||existsSync(receiptPath)) {
  noLinks(output);noLinks(receiptPath);const receipt=JSON.parse(readFileSync(receiptPath,'utf8'));
  if(receipt.source_id!==source.id || receipt.profile_id!==source.profile_id || receipt.recording_sha256!==source.recording.sha256 || JSON.stringify(receipt.cue)!==JSON.stringify(cue) || receipt.output_sha256!==hash(readFileSync(output)))throw new Error('Existing export differs; refusing overwrite.');
  return {...receipt,output,receipt:receiptPath,reused:true};
 }
 const temporary=mkdtempSync(join(canonical,'.clip-'));
 try {
  const input=join(temporary,'selected-recording');writeFileSync(input,bytes,{flag:'wx'});
  const probe=JSON.parse(run('ffprobe',['-v','error','-protocol_whitelist','file,pipe','-show_entries','format=duration','-of','json',input]));
  const duration=Number(probe.format?.duration);if(!Number.isFinite(duration)||cue.end_seconds>duration+.05)throw new Error('Cue exceeds probed recording duration.');
  const pending=join(temporary,'export.mp4');
  run('ffmpeg',['-nostdin','-v','error','-protocol_whitelist','file,pipe','-i',input,'-ss',String(cue.start_seconds),'-t',String(cue.end_seconds-cue.start_seconds),'-map','0:v:0','-map','0:a?','-threads','1','-filter_threads','1','-c:v','libx264','-preset','ultrafast','-c:a','aac','-movflags','+faststart','-n',pending]);
  const exported=JSON.parse(run('ffprobe',['-v','error','-show_entries','format=duration','-of','json',pending]));
  const actual=Number(exported.format?.duration);if(!Number.isFinite(actual)||Math.abs(actual-(cue.end_seconds-cue.start_seconds))>.25)throw new Error('Export duration did not match cue; no completed receipt.');
  const receipt={source_id:source.id,profile_id:source.profile_id,recording_sha256:source.recording.sha256,owner_supplied_source_timestamp:source.recording.last_modified,selected_file_modified_at:stat.mtime.toISOString(),cue,output_sha256:hash(readFileSync(pending)),duration_seconds:actual,status:'LOCAL_CLIP_EXPORTED_NOT_PUBLISHED'};
  renameSync(pending,output);writeFileSync(receiptPath,JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});
  return {...receipt,output,receipt:receiptPath,reused:false};
 }finally{rmSync(temporary,{recursive:true,force:true});}
}
