import assert from 'node:assert/strict';
import test from 'node:test';
import { parseSampleText } from '../src/lib/sampleText.ts';

test('splits a pasted chat shipping line and removes the compact torque from the model', () => {
  const parsed = parseSampleText('2026年12月8日 17:02\n吉林省长春市汽开区测试大路8939长春测试汽车部件有限公司张小雨13800138000\nMike Wang\n2026年12月8日 17:02\n发这里吗\nT013B750g 30个');
  assert.equal(parsed.customer, '长春测试汽车部件有限公司');
  assert.deepEqual(parsed.recipient, { address: '吉林省长春市汽开区测试大路8939', name: '张小雨', phone: '13800138000' });
  assert.deepEqual(parsed.items, [{ model: 'T013B', requestedTorque: '750 gf·cm', torqueSource: '750g 30个', quantity: 30 }]);
  assert.equal(parsed.sampleOn, undefined);
});

test('reads explicit company and recipient labels and leaves standalone model codes intact', () => {
  const parsed = parseSampleText('客户名称：测试部件有限公司，收件人：李小华，电话：13800138000，型号：T013B750G');
  assert.equal(parsed.customer, '测试部件有限公司');
  assert.equal(parsed.recipient.name, '李小华');
  assert.deepEqual(parsed.items, [{ model: 'T013B750G' }]);
});

test('reads three torque and quantity combinations for one model at the end of the request', () => {
  const parsed = parseSampleText('650g 10个700 750各20个T013B');
  assert.deepEqual(parsed.items.map(({ model, requestedTorque, quantity }) => [model, requestedTorque, quantity]), [
    ['T013B', '650 gf·cm', 10],
    ['T013B', '700 gf·cm', 20],
    ['T013B', '750 gf·cm', 20],
  ]);
  assert.equal(parsed.unassignedTorque, undefined);
  assert.equal(parsed.quantityNeedsReview, false);
});

test('does not apply a per-variant count when OCR has lost the batch boundaries', () => {
  const parsed = parseSampleText('650g 107700 750 各 20 个 T013B');
  assert.equal(parsed.quantityNeedsReview, true);
  assert.equal(parsed.items[0]?.model, 'T013B');
  assert.equal(parsed.items[0]?.quantity, undefined);
});

test('reads the named sample owner separately from the recipient', () => {
  assert.deepEqual(parseSampleText('跟单人 王文涛，寄到测试路1号，型号 T013B').leadNames, ['王文涛']);
  assert.deepEqual(parseSampleText('罗文雪 或 王文涛跟单 T013B').leadNames, ['王文涛', '罗文雪']);
  assert.deepEqual(parseSampleText('收件人：王文涛，13800138000\n罗文雪跟单 T013B').leadNames, ['罗文雪']);
  assert.deepEqual(parseSampleText('跟 单 人 : 王 文 涛\n650g 10 个 700 750 各 20 个 T013B').leadNames, ['王文涛']);
  assert.deepEqual(parseSampleText('T013B 650g 10个').leadNames, []);
});
