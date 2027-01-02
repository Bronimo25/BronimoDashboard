// pi/common/supabase_live.py mod en lille efterligning af Supabase Realtime.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

test('pi: vågner ved ændringer og spørger selv, når forbindelsen er nede', () => {
  const r = spawnSync('python3', [fileURLToPath(new URL('./pi_live_check.py', import.meta.url))], { encoding: 'utf8', timeout: 60000 });
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test('pi: tjenesterne starter med python3 -I, som i systemd', () => {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const code = `
import runpy, shutil, sys, tempfile
sys.dont_write_bytecode = True
for script in ('sonos-search/sonos_search.py', 'unifi-sync/unifi_sync.py', 'bambu-sync/bambu_sync.py'):
    d = tempfile.mkdtemp()  # sådan ligger filerne på Pi'en efter install.sh
    path = shutil.copy(sys.argv[1] + 'pi/' + script, d)
    shutil.copy(sys.argv[1] + 'pi/common/supabase_live.py', d)
    runpy.run_path(path)
    del sys.modules['supabase_live']
    sys.path.remove(d)
`;
  const r = spawnSync('python3', ['-I', '-c', code, root], { encoding: 'utf8', timeout: 30000 });
  assert.equal(r.status, 0, r.stdout + r.stderr);
});
