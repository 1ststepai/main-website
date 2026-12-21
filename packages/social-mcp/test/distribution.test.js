import test from 'node:test';
import assert from 'node:assert/strict';
import { operationReadiness, receiptSummary } from '../src/distribution.js';

test('readiness isolates exact brands and never equates a stored connection with live verification', () => {
 const rows = operationReadiness({id:'alpha'}, [
  {profile_id:'beta',platform:'facebook',page_id:'beta-page'},
  {profile_id:'alpha',platform:'instagram',instagram_id:'alpha-ig',expires_at:'2000-01-01'}]);
 assert.equal(rows.find(r=>r.operation==='Page video').account_id,null);
 assert.match(rows.find(r=>r.operation==='Reel').reason,/expiry/);
 assert.equal(rows.find(r=>r.operation==='Group post').status,'UNSUPPORTED');
 assert.ok(rows.every(r=>!r.live_verified && r.status!=='READY'));
 const mapped=operationReadiness({id:'beta'},[{profile_id:'beta',platform:'facebook',page_id:'beta-page'}]);
 assert.equal(mapped.find(r=>r.operation==='Page video').status,'BLOCKED');
 assert.match(mapped.find(r=>r.operation==='Page video').reason,/unverified/);
});
test('receipt separates handoff, uncertain and adapter acceptance from a verified permalink', () => {
 const p={id:'p',profile_id:'alpha',platform:'facebook',status:'published',platform_post_id:'123',published_url:'https://www.facebook.com/watch/?v=123',delivery_target:{account_id:'attempted-page'}};
 assert.equal(receiptSummary(p).verification,'ADAPTER_ACCEPTED_UNVERIFIED');
 assert.equal(receiptSummary(p).verified_permalink,null);
 assert.equal(receiptSummary(p).target.account_id,'attempted-page');
 assert.equal(receiptSummary({...p,status:'handed_off'}).verification,'HANDOFF_ONLY');
 assert.equal(receiptSummary({...p,delivery_uncertain:true}).verification,'UNKNOWN_OUTCOME');
 for(const published_url of ['javascript:alert(1)','https://www.facebook.com.evil.test/x','https://u:p@facebook.com/x']) assert.equal(receiptSummary({...p,published_url}).candidate_url,null);
});


test('null backend, label-only identity, stale expiry and absent grant evidence fail closed', () => {
 assert.deepEqual(operationReadiness(null, null, null), []);
 const absent=operationReadiness({id:'alpha'},null,null);
 assert.match(absent.find(r=>r.operation==='Page video').reason,/mapping is missing/);
 const stale=operationReadiness({id:'alpha'},[{profile_id:'alpha',platform:'facebook',page_id:'exact',expires_at:'invalid'}]);
 assert.match(stale.find(r=>r.operation==='Page video').reason,/expiry/);
 assert.match(stale.find(r=>r.operation==='Page video').grants,/unverified/);
 const label=operationReadiness({id:'alpha'},[{profile_id:'alpha',platform:'facebook',account_label:'Friendly label'}]);
 assert.equal(label.find(r=>r.operation==='Page video').account_id,null);
 const fixture=operationReadiness({id:'alpha'},null,null,Date.now(),{fixture:true});
 assert.equal(fixture.find(r=>r.operation==='Page video').evidence,'FIXTURE_ONLY');
 assert.ok(fixture.every(r=>r.status!=='READY' && !r.live_verified));
});
