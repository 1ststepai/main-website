import {approvalIsValid,draftContentHash} from './approval.js';
import {clipAssetView,readVerifiedClip} from './sourceClipAssets.js';
import {accountIdentity} from './desk/public/scheduleModel.js';
import {receiptSummary} from './distribution.js';
export function reviewQueueSnapshot(store,profile_id,now=Date.now()) {
 const posts=store.listPosts({profileId:profile_id}).filter(p=>p.profile_id===profile_id);
 return {profile_id,worker:{state:'responding',observed_at:new Date(now).toISOString(),stale_after_ms:30000,always_on:false},posts:posts.map(post=>{
  const connection=store.listConnections(profile_id).find(c=>c.platform===post.platform);
  const clips=(post.media||[]).map(id=>store.getAsset(id)).filter(a=>a?.source_id && a.source_id===post.source_id&&a.profile_id===profile_id).map(asset=>{let available=false;try{readVerifiedClip(store,asset,{profile_id,source_id:post.source_id});available=true;}catch{}return {...clipAssetView(asset),available};});
  return {id:post.id,profile_id,platform:post.platform,title:post.title,caption:post.caption,status:post.status,source_id:post.source_id||null,content_hash:draftContentHash(post),owner_approved:approvalIsValid(post),scheduled_at:post.scheduled_at||null,account_id:post.delivery_target?.account_id||accountIdentity(connection),account_label:post.delivery_target?.account_label||connection?.account_label||null,clips,receipt:receiptSummary(post),review_path:post.source_id?`/owner/sources?brand=${encodeURIComponent(profile_id)}`:`/owner/post/${encodeURIComponent(post.id)}`};
 })};
}
