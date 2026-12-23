import { createHash } from 'node:crypto';
import { mcpError } from './errors.js';
const CHANNELS = new Set(['x', 'linkedin', 'youtube']);
// Content upload only. No path is ever opened, traversed, watched or executed.
export function sourceBundle(input, { store, now = Date.now() }) {
 if (["path", "source_path", "folder", "directory"].some(key => input[key] !== undefined)) throw mcpError("invalid_source", "Filesystem paths and symlink traversal are not supported; supply selected text bytes only.");
 const profile=store.getProfile(input.profile_id);
 if(!profile) throw mcpError('unknown_profile','Select an existing brand in this workspace.',404);
 if (typeof input.name !== "string" || typeof input.text !== "string" || !Array.isArray(input.channels)) throw mcpError("invalid_source", "Supply a file name, plain text and explicit channel list.");
 const name=String(input.name || '');
 if(!/^[^\\/:\x00-\x1f]{1,120}\.(txt|md)$/i.test(name) || name.includes('..')) throw mcpError('invalid_source','Select a plain .txt or .md file name; server paths and relative paths are not accepted.');
 const text=String(input.text || '');
 if(!text.trim() || Buffer.byteLength(text,'utf8')>24000 || text.includes('\0')) throw mcpError('invalid_source','Source must contain 1-24000 bytes of plain text.');
 const channels=[...new Set(input.channels || [])].sort((a,b)=>String(a).localeCompare(String(b)));
 if(!channels.length || channels.some(c=>!CHANNELS.has(c))) throw mcpError('unsupported_operation','Choose x, linkedin or youtube review drafts. Email is export only; other destinations are not in this import slice.');
 let recording=null;
 if(input.recording) {
  const r=input.recording;
  if(Object.keys(r).some(k=>!['name','sha256','bytes','last_modified','duration_seconds'].includes(k)) || typeof r.name!=='string' || !/^[^\\/:\x00-\x1f]{1,120}\.(mp4|mov|mkv|webm|mp3|wav|m4a)$/i.test(r.name) || r.name.includes('..') || !/^[a-f0-9]{64}$/.test(r.sha256 || '') || !Number.isSafeInteger(r.bytes) || r.bytes<=0 || !Number.isFinite(r.duration_seconds) || r.duration_seconds<=0 || !Number.isFinite(Date.parse(r.last_modified))) throw mcpError('invalid_recording','Supply basename, SHA-256, byte count, original timestamp and duration; paths are forbidden.');
  recording={name:r.name,sha256:r.sha256,bytes:r.bytes,last_modified:r.last_modified,duration_seconds:r.duration_seconds,verification:'OWNER_SUPPLIED_REFERENCE_NOT_STAGED'};
 }
 const cues=input.cues || [];
 if(!Array.isArray(cues) || cues.length>20 || (cues.length && !recording) || cues.some(c=>!c || typeof c!=="object" || !Number.isFinite(c.start_seconds)||!Number.isFinite(c.end_seconds)||c.start_seconds<0||c.end_seconds<=c.start_seconds||c.end_seconds>recording.duration_seconds||typeof c.label!=='string'||c.label.length>120)) throw mcpError('invalid_cues','Provide up to 20 explicit start/end second ranges within the referenced recording duration.');
 const cueSheet=cues.map(c=>({start_seconds:c.start_seconds,end_seconds:c.end_seconds,label:c.label}));
 const sha256=createHash('sha256').update(text,'utf8').digest('hex');
 // One immutable import per brand/content/channel selection; renamed files dedupe.
 const id='src_'+createHash('sha256').update(JSON.stringify([profile.id,sha256,channels,...(recording?[recording.sha256,cueSheet]:[])])).digest('hex').slice(0,32);
 const stamp=new Date(now).toISOString();
 const first=text.trim().split(/\r?\n/).find(line=>line.trim()) || name;
 const source={id,profile_id:profile.id,name,sha256,text,channels,created_at:stamp,method:'selected_text_upload',generator:'deterministic-excerpt-v1',email_export:text,...(recording?{recording,cues:cueSheet}:{})};
 const drafts=channels.map(platform=>({id:store.newId('post'),profile_id:profile.id,platform,status:'draft',title:first.slice(0,100),
 caption:text.trim().slice(0,platform==='x'?280:2200),description:text.trim().slice(0,5000),tags:[],privacy_status:platform==='youtube'?'private':'public',media:[],media_path:null,media_url:null,
 scheduled_at:null,published_url:null,platform_post_id:null,error:null,approval:null,source_id:id,review_only:true,created_at:stamp,updated_at:stamp}));
 return {source,drafts};
}
