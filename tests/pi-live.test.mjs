// pi/common/supabase_live.py mod en lille efterligning af Supabase Realtime.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

test('pi: vågner ved ændringer og spørger selv, når forbindelsen er nede', () => {
  const r = spawnSync('python3', [fileURLToPath(new URL('./pi_live_check.py', import.meta.url))], { encoding: 'utf8', timeout: 60000 });
  assert.equal(r.status, 0, r.stdout + r.stderr);
});
