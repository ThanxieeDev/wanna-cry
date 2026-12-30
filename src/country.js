'use strict';
const { getCountries, getCountryCallingCode, parsePhoneNumberFromString } = require('libphonenumber-js');
const displayNames = new Intl.DisplayNames(['en'], { type: 'region' });
const isoCountries = require('i18n-iso-countries');
isoCountries.registerLocale(require('i18n-iso-countries/langs/en.json'));
function flagForCountry(iso2) {
  return String(iso2 || '').toUpperCase().replace(/[A-Z]/g, letter => String.fromCodePoint(letter.charCodeAt(0) + 127397));
}
function listCountries() {
  return getCountries().map(iso2 => ({ iso2, iso3: isoCountries.alpha2ToAlpha3(iso2) || '', name: displayNames.of(iso2) || iso2, callingCode: '+' + getCountryCallingCode(iso2), flag: flagForCountry(iso2) })).sort((a,b) => a.name.localeCompare(b.name));
}
function normalizePhoneNumber(value, defaultCountry) {
  const input = String(value || '').trim();
  const compact = input.replace(/[\\s()-]/g, '');
  const country = String(defaultCountry || '').toUpperCase();
  const raw = compact.startsWith('+') ? compact : (/^[0-9]{8,15}$/.test(compact) && !/^[A-Z]{2}$/.test(country) ? '+' + compact : compact);
  if (!raw) throw new Error('Enter a WhatsApp phone number.');
  const parsed = parsePhoneNumberFromString(raw, /^[A-Z]{2}$/.test(country) ? country : undefined);
  if (!parsed || !parsed.isValid()) throw new Error('Enter a valid phone number and select its country code.');
  return parsed.number.slice(1);
}
module.exports = { listCountries, normalizePhoneNumber, flagForCountry };
