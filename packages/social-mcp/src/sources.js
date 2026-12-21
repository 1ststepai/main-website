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
 const channels=[...new Set(input.channels || [])].sort();
 if(!channels.length || channels.some(c=>!CHANNELS.has(c))) throw mcpError('unsupported_operation','Choose x, linkedin or youtube review drafts. Email is export only; other destinations are not in this import slice.');
 const sha256=createHash('sha256').update(text,'utf8').digest('hex');
 // One immutable import per brand/content/channel selection; renamed files dedupe.
 const id='src_'+createHash('sha256').update(JSON.stringify([profile.id,sha256,channels])).digest('hex').slice(0,32);
 const stamp=new Date(now).toISOString();
 const first=text.trim().split(/\r?\n/).find(line=>line.trim()) || name;
 const source={id,profile_id:profile.id,name,sha256,text,channels,created_at:stamp,method:'selected_text_upload',generator:'deterministic-excerpt-v1',email_export:text};
 const drafts=channels.map(platform=>({id:store.newId('post'),profile_id:profile.id,platform,status:'draft',title:first.slice(0,100),
 caption:text.trim().slice(0,platform==='x'?280:2200),description:text.trim().slice(0,5000),tags:[],privacy_status:platform==='youtube'?'private':'public',media:[],media_path:null,media_url:null,
 scheduled_at:null,published_url:null,platform_post_id:null,error:null,approval:null,source_id:id,review_only:true,created_at:stamp,updated_at:stamp}));
 return {source,drafts};
}
