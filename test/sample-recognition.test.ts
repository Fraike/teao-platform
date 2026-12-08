import assert from 'node:assert/strict';
import test from 'node:test';
import { parseSampleText } from '../src/lib/sampleText.ts';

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
