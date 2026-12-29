'use strict';

const DEFAULT_PAIRING_CODE = 'THANXIEE';

async function requestConfiguredPairingCode(sock, phoneNumber, configuredCode = process.env.PAIRING_CODE || DEFAULT_PAIRING_CODE) {
  const requestedCode = String(configuredCode || '').trim().toUpperCase();
  if (!/^[A-Z0-9]{8}$/.test(requestedCode)) throw new Error('PAIRING_CODE must be exactly 8 letters or digits.');
  if (requestedCode !== DEFAULT_PAIRING_CODE) throw new Error('The WANNA-CRY THANXIEE pairing code is locked to THANXIEE for this release.');
  const returnedCode = await sock.requestPairingCode(phoneNumber, requestedCode);
  if (String(returnedCode || '').trim().toUpperCase() !== requestedCode) {
    throw new Error('The installed Baileys version did not return the configured custom pairing code. Pairing was stopped to avoid showing a different code.');
  }
  return requestedCode;
}

module.exports = { DEFAULT_PAIRING_CODE, requestConfiguredPairingCode };
