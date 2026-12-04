import assert from 'node:assert/strict';
import test from 'node:test';
import { createAutomationStore } from '../server/services/automation-data.ts';
import { createYunPlcClient } from '../server/services/yunplc.ts';

test('YunPLC only reads via HTTPS, preserving a real zero and a missing sample', async () => {
  const replies = [
    '<meta http-equiv="refresh" content="0; url=https://ds8.yunplc.com:7443/ni?SID=example"/>',
    'OK\r\n2,100,0,20261126120000,20261126120001,500',
    'OK\r\nY,0,1,N,20261126120000,20261126120001,500\r\n1,20261126120000,0,#NAN#,3,4,5,6',
    'OK\r\n5\r\n12\r\n6\r\n5\r\n1\r\n0',
    'OK\r\n13\r\n1\r\n0\r\n0\r\n1\r\n0\r\n81\r\n0\r\n#NAN#\r\n0\r\n1210\r\n1340\r\n1190\r\n1320',
  ];
  const calls = [];
  const client = createYunPlcClient('013', 'example', async (url, options) => {
    calls.push([new URL(url), options]);
    return new Response(replies.shift());
  });
  const session = await client.login();
  assert.equal((await session.historyRange())?.oldest, '20261126120000');
  assert.deepEqual((await session.history('20261126120000','20261126120001')).rows[0].values, [0,null,3,4,5,6]);
  assert.deepEqual(await session.counts(), [12,6,5,1,0]);
  const signals = await session.device();
  assert.equal(signals.started, true);
  assert.equal(signals.emergency, false);
  assert.deepEqual(signals.lights, [false, null, false]);
  assert.deepEqual(signals.limits, [{ lower:1210, upper:1340 }, { lower:1190, upper:1320 }]);
  assert.deepEqual(calls.map(([url]) => url.searchParams.get('OP')), [null, 'HG', 'H', 'R', 'R']);
  assert.ok(calls.every(([url, options]) => url.protocol === 'https:' && options.redirect === 'error'));
  assert.match(calls[3][1].body, /生产产量/);
});

test('history ingestion deduplicates and keeps device data isolated', () => {
  const store = createAutomationStore(':memory:');
  const row = {time:'20261126120000', values:[0,null,3,4,5,6]};
  store.saveHistory('013', [row], null);
  store.saveHistory('013', [row], ['20261126120000','20261126120100']);
  const page = store.records('013','test','20261126000000','20261126235959',1);
  assert.deepEqual(page, {total:1, rows:[{...row, values:[null,null,3,4,5,6]}]});
  assert.equal(store.records('014','test','20261126000000','20261126235959',1).total, 0);
  assert.equal(store.cursor('013'), row.time);
  assert.deepEqual(store.status('013').gap, ['20261126120000','20261126120100']);
});

test('statistics use in-range snapshots and detect intermediate counter resets', () => {
  const store = createAutomationStore(':memory:');
  const times = ['20261126000000','20261126000500','20261126001000'];
  store.saveSnapshot('013', times[0], [10,4,3,2,1]);
  assert.equal(store.summary('013',times[0],times[2]).total, null);
  store.saveSnapshot('013', times[1], [15,2,5,3,2]);
  store.saveSnapshot('013', times[2], [22,5,7,4,3]);
  const summary = store.summary('013',times[0],times[2]);
  assert.deepEqual(summary, {coverage:[times[0],times[2]], counterDiscontinuity:true, total:7, ok:5, ng:2, yieldRate:5/7, stations:[{ok:3,ng:1},{ok:2,ng:1}]});
});

test('statistics sum confirmed increments across a device reset and do not bridge missing counts', () => {
  const store = createAutomationStore(':memory:');
  const dates = ['20261201193000', '20261201194000', '20261201194500', '20261201195000'];
  const values = [
    [10000, 3000, 1600, 4000, 1400],
    [10287, 3043, 1675, 4106, 1463],
    [1, 0, 0, 1, 0],
    [11, 2, 3, 3, 3],
  ];
  values.forEach((row, index) => store.saveSnapshot('013', dates[index], row));
  const stats = store.summary('013', dates[0], dates[3]);
  assert.deepEqual(stats, {
    coverage: [dates[0], dates[3]], counterDiscontinuity: true, total: 297,
    ok: 123, ng: 174, yieldRate: 123 / 297, stations: [{ ok: 45, ng: 108 }, { ok: 78, ng: 66 }],
  });
  assert.equal(store.summary('013', dates[1], dates[2]).total, null);
  store.saveSnapshot('gap', dates[0], [0, 0, 0, null, 0]);
  store.saveSnapshot('gap', dates[1], [5, 2, 1, 1, 1]);
  assert.equal(store.summary('gap', dates[0], dates[1]).total, null);
  assert.equal(store.summary('gap', dates[0], dates[1]).yieldRate, null);
  assert.equal(store.summary('gap', dates[0], dates[1]).counterDiscontinuity, true);
  store.saveSnapshot('mismatch', dates[0], [0, 0, 0, 0, 0]);
  store.saveSnapshot('mismatch', dates[1], [4, 2, 1, 1, 1]);
  assert.equal(store.summary('mismatch', dates[0], dates[1]).yieldRate, null);
  assert.equal(store.summary('mismatch', dates[0], dates[1]).counterDiscontinuity, true);
  assert.equal(store.summary('013', dates[0], dates[1]).counterDiscontinuity, false);
});

test('history retry resumes from the last saved page', async () => {
  const { syncAutomationHistory } = await import('../server/services/automation-sync.ts');
  const store = createAutomationStore(':memory:');
  const [oldest, middle, newest] = ['20261126120000','20261126120001','20261126120002'];
  const row = time => ({ time, values:[1,2,3,4,5,6] });
  const calls = [];
  const session = {
    historyRange: async () => ({ oldest, newest }),
    history: async from => {
      calls.push(from);
      if (from === oldest) return { rows:[row(oldest), row(middle)], clipped:true };
      if (calls.length === 2) throw new Error('request interrupted');
      return { rows:[row(middle), row(newest)], clipped:false };
    },
  };
  await assert.rejects(syncAutomationHistory(store, '013', session), /interrupted/);
  assert.equal(store.cursor('013'), middle);
  await syncAutomationHistory(store, '013', session);
  assert.deepEqual(calls, [oldest, middle, middle]);
  assert.equal(store.records('013','test',oldest,newest,1).total, 3);
});

test('raw history preserves empty samples and the default records view still filters them', () => {
  const store = createAutomationStore(':memory:');
  const from = '20261126120000', to = '20261126120001';
  store.saveHistory('013', [
    {time:from, values:[0,null,3,0,0,0]},
    {time:to, values:[0,null,0,0,null,0]},
  ], null);
  assert.equal(store.cursor('013'), to);
  assert.deepEqual(store.records('013','test',from,to,1), {
    total:1, rows:[{time:from, values:[null,null,3,null,null,null]}],
  });
  const raw = store.records('013','test',from,to,1,true);
  assert.equal(raw.total, 2);
  assert.deepEqual(raw.rows[0].values, [0,null,0,0,null,0]);
});

test('startup takes precedence over cycle standby and emergency still takes precedence', async () => {
  const { machineState } = await import('../server/services/automation-device.ts');
  const snapshot = { time:'20261126120000', started:true, emergency:false, testing:false, standby:true };
  assert.equal(machineState(snapshot, true, new Date('2026-11-26T04:01:00Z')), 'running');
  assert.equal(machineState({...snapshot, testing:true}, true, new Date('2026-11-26T04:01:00Z')), 'running');
  assert.equal(machineState({...snapshot, started:false}, true, new Date('2026-11-26T04:01:00Z')), 'standby');
  assert.equal(machineState({...snapshot, emergency:true}, true, new Date('2026-11-26T04:01:00Z')), 'emergency');
  assert.equal(machineState({...snapshot, started:false, standby:false}, true, new Date('2026-11-26T04:01:00Z')), 'stopped');
  assert.equal(machineState(snapshot, true, new Date('2026-11-26T04:11:00Z')), 'stale');
  assert.equal(machineState(null, true), 'unknown');
});


test('initial history collection stops after the allowed number of pages and resumes', async () => {
  const { syncAutomationHistory } = await import('../server/services/automation-sync.ts');
  const store = createAutomationStore(':memory:');
  const oldest = '20261126120000', newest = '20261126120010';
  const calls = [];
  const session = {
    historyRange: async () => ({ oldest, newest }),
    history: async from => {
      calls.push(from);
      const end = String(Number(from)+1);
      return { rows:[{time:from,values:[0]}, {time:end,values:[0]}], clipped:true };
    },
  };
  await syncAutomationHistory(store, '013', session, 2);
  assert.deepEqual(calls, [oldest,'20261126120001']);
  assert.equal(store.cursor('013'),'20261126120002');
  await syncAutomationHistory(store, '013', session, 2);
  assert.deepEqual(calls, [oldest,'20261126120001','20261126120002','20261126120003']);
});

test('backup uploads a restorable snapshot before its checksum manifest and removes the local staging copy', async () => {
  const { mkdtemp, readFile, access, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { createHash } = await import('node:crypto');
  const { backupAutomationDatabase } = await import('../server/services/automation-backup.ts');
  const directory = await mkdtemp(join(tmpdir(), 'teao-backup-test-'));
  try {
    const filename = join(directory, 'source.db');
    const time = '20261128000000';
    createAutomationStore(filename).saveHistory('013', [{time,values:[0,0,null,0,0,0]}], null);
    const uploaded = [];
    const target = 's3://private-test/automation';
    const result = await backupAutomationDatabase(filename, target, async (file, destination) => {
      if (uploaded.length === 0) {
        const restored = createAutomationStore(file, true);
        assert.equal(restored.records('013','test',time,time,1,true).total, 1);
      }
      uploaded.push({file, destination, bytes:await readFile(file)});
    }, new Date('2026-11-28T00:00:00Z'));
    assert.match(uploaded[0].destination, /automation-data\.db$/);
    assert.match(uploaded[1].destination, /manifest\.json$/);
    const manifest = JSON.parse(uploaded[1].bytes);
    assert.equal(manifest.bytes, result.bytes);
    assert.equal(manifest.sha256, createHash('sha256').update(uploaded[0].bytes).digest('hex'));
    await assert.rejects(access(uploaded[0].file), {code:'ENOENT'});
  } finally {
    await rm(directory, {recursive:true, force:true});
  }
});
