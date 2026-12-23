import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const dataDir = mkdtempSync(join(tmpdir(), 'teao-self-service-'));
process.env.DATA_DIR = dataDir;
process.env.JWT_SECRET = 'employee-self-service-test-secret-2026';
const require = createRequire(new URL('../server/package.json', import.meta.url));
const { registerAuthRoutes } = await import('../server/routes/auth.js');
const users = await import('../server/services/users.js');
const { writeWecomDirectory } = await import('../server/services/wecom-directory.ts');

let now = Date.now();
let failDelivery = false;
const sent = [];
writeFileSync(join(dataDir, 'users.json'), JSON.stringify({ users: [] }));
const employees = [
  { id: 'e1', employeeNo: '001', name: '张同事', department: '公司/品质部', status: 'active', registrationWecomUserid: 'zhang' },
  { id: 'e2', employeeNo: '002', name: '李同事', status: 'active' },
  { id: 'e3', employeeNo: '003', name: '陈同事', status: 'active' },
  { id: 'e4', employeeNo: '004', name: '陈同事', status: 'active' },
];
writeWecomDirectory([
  { name: '李同事', userId: 'li' },
  { name: '陈同事', userId: 'chen' },
]);
const express = require('express');
const app = express();
app.use(express.json());
registerAuthRoutes(app, {
  employees: () => employees,
  links: () => [],
  now: () => now,
  send: async (userId, message) => {
    sent.push({ userId, code: message.match(/\b\d{6}\b/)[0] });
    if (failDelivery) throw new Error('delivery failed');
  },
});
const server = app.listen(0, '127.0.0.1');
await new Promise(resolve => server.once('listening', resolve));
async function call(endpoint, body, token) {
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/auth/${endpoint}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body && JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}
async function issue(purpose, identity, status = 200) {
  const response = await call('verification-code', { purpose, ...identity });
  assert.equal(response.status, status);
  return response.body;
}
try {
  const name = '张同事';
  const username = 'worker';
  const password = 'Original2026';
  const registration = { name, username, password };
  assert.equal((await call('register', registration)).status, 400);
  const accepted = await issue('register', { name });
  assert.equal(sent.at(-1).userId, 'zhang');
  const code = sent.at(-1).code;
  assert.equal(accepted.message, '验证码已发送，请查收企业微信');
  assert.equal(accepted.resendAfterSeconds, 60);
  assert.equal((await issue('register', { name }, 429)).resendAfterSeconds, 60);
  const ambiguous = await issue('register', { name: '陈同事' }, 400);
  assert.equal((await issue('register', { name: '不存在' }, 400)).error, ambiguous.error);
  assert.equal(sent.length, 1);
  const attempts = await Promise.all([
    call('register', { ...registration, code }),
    call('register', { ...registration, username: 'duplicate', code }),
  ]);
  assert.deepEqual(attempts.map(result => result.status).sort(), [200, 400]);
  const worker = users.listUsers().find(user => user.username === 'worker' || user.username === 'duplicate');
  assert.equal(worker.status, 'active');
  assert.equal(worker.wecomUserid, 'zhang');
  const quality = users.permissionSnapshot().groups.find(group => group.department === '品质部');
  assert.deepEqual(worker.permissions, ['access_v2', ...quality.permissions]);
  employees[0].department = '业务部';
  const login = await call('login', { username: worker.username, password });
  assert.equal(login.status, 200);
  assert.deepEqual(login.body.user.permissions, worker.permissions);
  const nameLogin = await call('login', { username: `  ${name}  `, password });
  assert.equal(nameLogin.status, 200);
  assert.equal(nameLogin.body.user.id, worker.id);
  await users.requestUserPasswordRecovery({ name, newPassword: 'Legacy2026' });
  const recovery = { name, newPassword: 'NewPassword2026' };
  await issue('recover', { name });
  const resetCode = sent.at(-1).code;
  assert.equal((await call('verify-recovery-code', { name: '李同事', code: resetCode })).status, 400);
  assert.equal((await call('register', { ...registration, name: '李同事', code: resetCode })).status, 400);
  assert.equal((await call('recover-password', { ...recovery, code: resetCode })).status, 400);
  const verified = await call('verify-recovery-code', { name, code: resetCode });
  assert.equal(verified.status, 200);
  assert.equal((await call('verify-recovery-code', { name, code: resetCode })).status, 400);
  const resetToken = verified.body.resetToken;
  assert.equal((await call('recover-password', { ...recovery, name: '李同事', resetToken })).status, 400);
  assert.equal((await call('login', { username: worker.username, password })).status, 200);
  assert.equal((await call('recover-password', { ...recovery, resetToken })).status, 200);
  assert.equal((await call('recover-password', { ...recovery, resetToken })).status, 400);
  assert.equal((await call('me', undefined, login.body.token)).status, 401);
  assert.equal((await call('login', { username: worker.username, password })).status, 401);
  assert.equal((await call('login', { username: worker.username, password: recovery.newPassword })).status, 200);
  assert.equal(users.listUsers().find(user => user.id === worker.id).passwordResetRequest, undefined);

  const other = { name: '李同事', username: 'other', password };
  await issue('register', { name: other.name });
  const oldCode = sent.at(-1).code;
  now += 60_001;
  await issue('register', { name: other.name });
  const newCode = sent.at(-1).code;
  assert.notEqual(oldCode, newCode);
  for (let i = 0; i < 5; i++) assert.equal((await call('register', { ...other, code: oldCode })).status, 400);
  assert.equal((await call('register', { ...other, code: newCode })).status, 400);
  now += 300_001;
  await issue('register', { name: other.name });
  const expiredCode = sent.at(-1).code;
  now += 300_001;
  assert.equal((await call('register', { ...other, code: expiredCode })).status, 400);

  failDelivery = true;
  await issue('register', { name: other.name }, 400);
  assert.equal((await call('register', { ...other, code: sent.at(-1).code })).status, 400);
  failDelivery = false;
  now += 300_001;
  await issue('register', { name: other.name });
  employees[1].status = 'resigned';
  assert.equal((await call('register', { ...other, code: sent.at(-1).code })).status, 400);

  now += 300_001;
  await issue('recover', { name });
  const beforeBindingChange = await call('verify-recovery-code', { name, code: sent.at(-1).code });
  assert.equal(beforeBindingChange.status, 200);
  await users.setUserWecomUserid(worker.id, 'changed');
  assert.equal((await call('recover-password', { ...recovery, resetToken: beforeBindingChange.body.resetToken })).status, 400);
  await users.registerUser({ name, username: 'namesake', password });
  const namesake = users.listUsers().find(user => user.username === 'namesake');
  await users.approveUser(namesake.id);
  now += 300_001;
  assert.equal((await issue('recover', { name }, 400)).error, ambiguous.error);
  assert.equal(users.listUsers().length, 2);
  const ambiguousLogin = await call('login', { username: name, password });
  assert.equal(ambiguousLogin.status, 401);
  assert.match(ambiguousLogin.body.error, /同名.*用户名登录/);
  assert.equal((await call('login', { username: 'namesake', password })).status, 200);

  await users.registerUser({ name: worker.username, username: 'alias-owner', password: 'OtherPassword2026' });
  const aliasOwner = users.listUsers().find(user => user.username === 'alias-owner');
  await users.approveUser(aliasOwner.id);
  const exactUsername = await call('login', { username: worker.username, password: recovery.newPassword });
  assert.equal(exactUsername.status, 200);
  assert.equal(exactUsername.body.user.id, worker.id);
  assert.equal((await call('login', { username: worker.username, password: 'OtherPassword2026' })).status, 401);
  console.log('employee self-service registration, recovery, and failure cases passed');
} finally {
  await new Promise(resolve => server.close(resolve));
  rmSync(dataDir, { recursive: true, force: true });
}
