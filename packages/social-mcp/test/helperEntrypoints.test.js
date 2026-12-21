import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const helper=fileURLToPath(new URL('./helpers/codexReadOnlyProbe.js',import.meta.url));
test('Codex fixture probe is passive during node test discovery and requires explicit flag plus fixture',()=>{
 const discovery=spawnSync(process.execPath,['--test',helper],{encoding:'utf8',windowsHide:true,timeout:10000});
 assert.equal(discovery.status,0,discovery.stdout+discovery.stderr);
 assert.doesNotMatch(discovery.stdout+discovery.stderr,/thread\.started|ACTUAL CODEX PROBE|PROBE BLOCKED|fixture directory/);
 const missing=spawnSync(process.execPath,[helper,'--probe-codex'],{encoding:'utf8',windowsHide:true,timeout:10000});
 assert.notEqual(missing.status,0);
 assert.match(missing.stderr,/Pass the explicit temporary postpath-fresh-owner/);
 assert.doesNotMatch(missing.stdout+missing.stderr,/thread\.started|ACTUAL CODEX PROBE EXIT/);
});
