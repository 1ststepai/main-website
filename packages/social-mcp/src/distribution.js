import { approvalIsValid } from './approval.js';
import { accountIdentity } from './desk/public/scheduleModel.js';

// Operations describe this adapter, not the platform's entire API surface.
export const OPERATIONS = [
  ['facebook', 'Page video', true], ['facebook', 'Page text/link', false],
  ['facebook', 'Group post', false], ['instagram', 'Reel', true],
  ['instagram', 'Ordered image carousel', true], ['youtube', 'Video', true],
  ['tiktok', 'Creator inbox handoff', true], ['linkedin', 'Text', true],
  ['x', 'Text', true], ['threads', 'Text', true], ['bluesky', 'Text', true],
  ['google_business', 'Local post', true], ['reddit', 'Subreddit text', true],
  ['pinterest', 'Pin', true], ['snapchat', 'Publish', false],
  ['whatsapp', 'Channel publish', false], ['nextdoor', 'Business post', false],
  ['forum', 'Generic forum post', false],
];

export function operationReadiness(profile, connections = [], posts = [], now = Date.now(), { fixture = false } = {}) {
  connections = Array.isArray(connections) ? connections.filter(Boolean) : [];
  posts = Array.isArray(posts) ? posts.filter(Boolean) : [];
  if (!profile?.id) return [];
  return OPERATIONS.map(([platform, operation, supported]) => {
    const connection = connections.find(c => c.profile_id === profile.id && c.platform === platform);
    const identityKeys = platform === 'instagram' ? ['instagram_id'] : platform === 'facebook' ? ['page_id'] : ['channel_id', 'account_id', 'user_id', 'threads_user_id', 'did', 'handle'];
    const account = connection && identityKeys.some(key => connection[key]) ? accountIdentity(connection) : '';
    const approved = posts.filter(p => p.profile_id === profile.id && p.platform === platform && approvalIsValid(p)).length;
    // Connection metadata cannot prove current permissions, ownership or live acceptance.
    const expired = connection?.expires_at && (!Number.isFinite(Date.parse(connection.expires_at)) || Date.parse(connection.expires_at) <= now);
    const reason = !supported ? (platform === 'facebook' && operation === 'Page text/link' ? 'Platform supports Page Feed text/link; this app adapter is absent and grants are unverified.' : 'No adapter for this operation.') : fixture ? 'Fixture-only evidence; no live connection or delivery verified.' : !account ? 'Exact target account mapping is missing.'
      : expired ? 'Connection metadata reports expiry; owner must reconnect.'
      : 'Account metadata exists; current ownership, permissions and live acceptance are unverified.';
    return { platform, operation, supported, status: supported ? 'BLOCKED' : 'UNSUPPORTED', reason,
      account_id: account || null, account_label: connection?.account_label || null,
      grants: 'Required operation grants are unverified; stored metadata is not current provider evidence.',
      evidence: fixture ? 'FIXTURE_ONLY' : 'LIVE_UNVERIFIED',
      authorization: approved ? `${approved} content-bound approval(s); review each exact operation and target.` : 'No valid content-bound owner approval.',
      live_verified: false };
  });
}

const RECEIPT_HOSTS = { facebook: ['www.facebook.com', 'facebook.com'], instagram: ['www.instagram.com', 'instagram.com'],
  youtube: ['www.youtube.com', 'youtube.com', 'youtu.be'], x: ['x.com', 'twitter.com'],
  linkedin: ['www.linkedin.com'], threads: ['www.threads.net', 'www.threads.com'], bluesky: ['bsky.app'],
  reddit: ['www.reddit.com', 'reddit.com'], pinterest: ['www.pinterest.com', 'pinterest.com'] };
export function receiptSummary(post) {
  let candidate = null;
  try {
    const url = new URL(post.published_url);
    if (url.protocol === 'https:' && !url.username && !url.password && !url.port &&
      RECEIPT_HOSTS[post.platform]?.includes(url.hostname)) candidate = url.href;
  } catch { /* absent or invalid candidate */ }
  const attempted = post.delivery_target || null;
  return { post_id: post.id, profile_id: post.profile_id, platform: post.platform,
    status: post.status, platform_post_id: post.platform_post_id || null,
    target: attempted, candidate_url: candidate, verified_permalink: null,
    verification: post.delivery_uncertain || post.status === 'publishing' ? 'UNKNOWN_OUTCOME'
      : post.status === 'handed_off' ? 'HANDOFF_ONLY'
      : post.status === 'published' ? 'ADAPTER_ACCEPTED_UNVERIFIED' : 'NOT_DELIVERED',
    next_step: 'Owner must reconcile the exact attempted account and remote ID on the official platform. No automatic retry or publication inference.' };
}
