import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import express from '../server/node_modules/express/index.js';

test('automation source metadata excludes the password and only administrators can reveal it', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'teao-automation-source-'));
  Object.assign(process.env, {
    DATA_DIR: directory, AUTOMATION_DATA_DIR: directory, NODE_ENV:'production',
    JWT_SECRET: 'fixture-automation-jwt-secret-123456789',
    INITIAL_ADMIN_PASSWORD: 'FixtureAdmin2026!',
    YUNPLC_DEVICE_SERIAL: '11111111111', YUNPLC_DEVICE_PASSWORD: 'fixture-device-password',
    YUNPLC_ADDITIONAL_DEVICES: JSON.stringify([{serial:'22222222222',label:'自动化014测试机',passwordEnv:'YUNPLC_014_PASSWORD'}]),
    YUNPLC_014_PASSWORD:'fixture-second-device-password',
  });
  const { createAutomationStore } = await import('../server/services/automation-data.ts');
  const store = createAutomationStore(join(directory,'automation-data.db'));
  const time = '20261128100000';
  store.saveHistory('11111111111', [{time,values:[101]}], null);
  store.saveHistory('22222222222', [{time,values:[202]}], null);
  const { registerAutomationDataRoutes } = await import('../server/routes/automation-data.ts');
  const users = await import('../server/services/users.js');
  const app = express();
  registerAutomationDataRoutes(app);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    await users.initDefaultAdmin();
    await users.registerUser({username:'viewer',name:'Viewer',password:'FixtureViewer2026!'});
    await users.approveUser(users.listUsers().find(user => user.username === 'viewer').id);
    const admin = await users.loginUser({username:'admin',password:process.env.INITIAL_ADMIN_PASSWORD});
    const viewer = await users.loginUser({username:'viewer',password:'FixtureViewer2026!'});
    const base = 'http://127.0.0.1:' + server.address().port + '/api/automation-data';
    const headers = session => ({Authorization:'Bearer ' + session.token});
    const metadata = await fetch(base+'?from=2026-11-28&to=2026-11-28',{headers:headers(viewer)});
    assert.equal(metadata.status,200);
    const body = await metadata.json();
    assert.deepEqual(body.devices, [
      {id:'11111111111',label:'自动化013测试机'}, {id:'22222222222',label:'自动化014测试机'},
    ]);
    assert.equal(body.records.rows[0].values[0],101);
    const second = await (await fetch(base+'?from=2026-11-28&to=2026-11-28&device=22222222222',{headers:headers(viewer)})).json();
    assert.equal(second.source.account,'22222222222');
    assert.equal(second.device.label,'自动化014测试机');
    assert.equal(second.records.rows[0].values[0],202);
    const trendQuery = new URLSearchParams({
      from:String(Date.parse('2026-11-28T09:59:00+08:00')),
      to:String(Date.parse('2026-11-28T10:01:00+08:00')),
      device:'22222222222', metric:'realtime',
    });
    const trendUrl = base+'/trend?'+trendQuery;
    assert.equal((await fetch(trendUrl)).status,401);
    const trendResponse = await fetch(trendUrl,{headers:headers(viewer)});
    assert.equal(trendResponse.status,200);
    const trend = await trendResponse.json();
    assert.equal(trend.points[0].stations[0].average,202);
    assert.equal(trend.points[0].stations[1],null);
    assert.equal((await fetch(trendUrl.replace('realtime','invalid'),{headers:headers(viewer)})).status,400);
    assert.equal(body.source.account,'11111111111');
    assert.equal(body.source.url,'https://www.yunplc.com/');
    assert.equal(body.source.passwordConfigured,true);
    assert.equal(JSON.stringify(body).includes(process.env.YUNPLC_DEVICE_PASSWORD),false);

    const reveal = base+'/source/password';
    assert.equal((await fetch(reveal,{method:'POST'})).status,401);
    assert.equal((await fetch(reveal,{method:'POST',headers:headers(viewer)})).status,403);
    const permitted = await fetch(reveal,{method:'POST',headers:headers(admin)});
    assert.equal(permitted.status,200);
    assert.equal(permitted.headers.get('Cache-Control'),'no-store');
    assert.equal((await permitted.json()).password,process.env.YUNPLC_DEVICE_PASSWORD);
    const other = await fetch(reveal+'?device=22222222222',{method:'POST',headers:headers(admin)});
    assert.equal((await other.json()).password,process.env.YUNPLC_014_PASSWORD);
    const unknown = await fetch(reveal+'?device=unknown',{method:'POST',headers:headers(admin)});
    assert.equal(unknown.status,404);
  } finally {
    await new Promise(resolve => server.close(resolve));
    await rm(directory,{recursive:true,force:true});
  }
});
