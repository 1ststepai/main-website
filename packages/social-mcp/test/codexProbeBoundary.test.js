import test from 'node:test';
import assert from 'node:assert/strict';
import {codexReadOnlyProbeArgs} from './helpers/codexReadOnlyProbe.js';
test('optional Codex probe command cannot accept draft/provider metadata, paths, credentials or alternate endpoints as arguments',()=>{
 const baseline=codexReadOnlyProbeArgs();
 for(const fixture of [{link_url:'https://fixture.invalid/review',platform_post_id:'synthetic-receipt'},{home:'C:/fixture/brand-beta',url:'https://fixture.invalid/mcp',token:'synthetic-private-token'}])assert.deepEqual(codexReadOnlyProbeArgs(fixture),baseline);
 assert.ok(Object.isFrozen(baseline));assert.throws(()=>baseline.push('extra'));
 assert.equal(baseline.filter(a=>a.startsWith('mcp_servers.postpath.url=')).join(''),'mcp_servers.postpath.url="http://127.0.0.1:48671/mcp"');
 assert.ok(baseline.includes('read-only'));assert.ok(baseline.includes('--ephemeral'));assert.ok(!baseline.includes('-C'));assert.ok(baseline.every(a=>!a.includes('synthetic-private-token')&&!a.includes('fixture.invalid')));
});
