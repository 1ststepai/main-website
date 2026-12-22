import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { join, relative, isAbsolute, basename } from 'node:path';
import { noLinks } from './sourceClip.js';
import { mcpError } from './errors.js';
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
export function clipAssetView(asset) {
 return {id:asset.id,profile_id:asset.profile_id,source_id:asset.source_id,filename:asset.filename,cue:asset.cue||null,duration_seconds:asset.duration_seconds||null,sha256:asset.sha256,size:asset.size,mime:asset.mime,preview_url:`/media/assets/${encodeURIComponent(asset.id)}`,created_at:asset.created_at};
}
export function readVerifiedClip(store, asset, {profile_id,source_id}={}) {
 if(!asset?.source_id || !asset.profile_id || (profile_id && asset.profile_id!==profile_id) || (source_id && asset.source_id!==source_id))throw mcpError('invalid_media','Clip is not registered to this brand/source.',404);
 try {
  if(asset.id!=='clip_'+hash(JSON.stringify([asset.profile_id,asset.source_id,asset.sha256])).slice(0,32))throw new Error('asset identity');
  const root=noLinks(join(store.homePaths.mediaDir,'source-exports',asset.profile_id,asset.source_id));
  const file=noLinks(asset.media_path);const path=relative(root,file);
  if(path.startsWith('..')||isAbsolute(path)||basename(file)!==asset.filename)throw new Error('boundary');
  const stat=statSync(file);if(!stat.isFile()||stat.size!==asset.size||stat.size>256*1024*1024)throw new Error('size');
  const bytes=readFileSync(file);if(hash(bytes)!==asset.sha256)throw new Error('checksum');return bytes;
 }catch {throw mcpError('media_unavailable','Registered clip is missing, changed, or outside its isolated source directory. Re-export and review; do not dispatch.',409);}
}
// Only invoked by explicit local exporter, not an HTTP path registration API.
export function registerExportedClip(store, source, result) {
 if(!store.listSources(source.profile_id).some(s=>s.id===source.id))throw mcpError('invalid_source','Source is not in this workspace.',404);
 const id='clip_'+hash(JSON.stringify([source.profile_id,source.id,result.output_sha256])).slice(0,32);
 const existing=store.getAsset(id);
 const asset=existing || {id,profile_id:source.profile_id,source_id:source.id,filename:basename(result.output),media_path:result.output,sha256:result.output_sha256,size:statSync(result.output).size,mime:'video/mp4',cue:result.cue||null,duration_seconds:result.duration_seconds||null,created_at:new Date().toISOString()};
 readVerifiedClip(store,asset,{profile_id:source.profile_id,source_id:source.id});
 if(!existing)store.saveAsset(asset);return clipAssetView(asset);
}
