'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { DEFAULT_PAIRING_CODE, requestConfiguredPairingCode } = require('../src/pairing-code');

test('THANXIEE is the default custom WhatsApp pairing code', async () => {
  assert.equal(DEFAULT_PAIRING_CODE, 'THANXIEE');
  let received;
  const code = await requestConfiguredPairingCode({ requestPairingCode: async (phone, custom) => { received = { phone, custom }; return custom; } }, '263771234567');
  assert.equal(code, 'THANXIEE');
  assert.deepEqual(received, { phone: '263771234567', custom: 'THANXIEE' });
});

test('custom pairing code must be eight alphanumeric characters', async () => {
  await assert.rejects(() => requestConfiguredPairingCode({ requestPairingCode: async () => '12345678' }, '263771234567', 'THANXIE'));
});

test('pairing fails closed if Baileys returns a different code', async () => {
  await assert.rejects(() => requestConfiguredPairingCode({ requestPairingCode: async () => '12345678' }, '263771234567', 'THANXIEE'), /did not return the configured custom pairing code/);
});


test('the configured code cannot be changed away from THANXIEE', async () => {
  await assert.rejects(() => requestConfiguredPairingCode({ requestPairingCode: async (_phone, custom) => custom }, '263771234567', 'ABCDEFGH'), /locked to THANXIEE/);
});
