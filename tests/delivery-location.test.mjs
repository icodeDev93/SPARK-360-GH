// Delivery locations: reading positions from pasted links, GhanaPost codes, Google Maps links and
// the WhatsApp message/number sent to the rider.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

const jiti = createJiti(import.meta.url);
const {
  parseLocation, isShortMapsLink, parseGhanaPostCode, mapsLink, directionsLink, whatsappNumber, deliveryMessage, whatsappLink,
} = await jiti.import('../src/lib/deliveryLocation.ts');

test('reads a position from the links people paste', () => {
  const at = { latitude: 5.635, longitude: -0.161 };
  assert.deepEqual(parseLocation('https://maps.google.com/maps?q=5.635%2C-0.161&z=17&hl=en'), at); // WhatsApp shared location
  assert.deepEqual(parseLocation('https://www.google.com/maps/place/Shell/@5.6,-0.2,17z/data=!3m1!4b1!4m6!3m5!3d5.635!4d-0.161'), at);
  assert.deepEqual(parseLocation('https://www.google.com/maps/@5.635,-0.161,15z'), at);
  assert.deepEqual(parseLocation('https://www.google.com/maps/search/?api=1&query=5.635,-0.161'), at);
  assert.deepEqual(parseLocation('https://www.google.com/maps/dir/?api=1&destination=5.635,-0.161'), at);
  assert.deepEqual(parseLocation(' 5.635, -0.161 '), at);
  assert.deepEqual(parseLocation('geo:5.635,-0.161'), at);
});

test('ignores text without a usable position', () => {
  assert.equal(parseLocation(''), null);
  assert.equal(parseLocation('East Legon, behind Shell'), null);
  assert.equal(parseLocation('0, 0'), null);
  assert.equal(parseLocation('95, 10'), null);
  assert.equal(parseLocation('https://maps.app.goo.gl/AbCdEf123'), null);
});

test('spots short Google Maps links for the server to open', () => {
  assert.equal(isShortMapsLink('https://maps.app.goo.gl/AbCdEf123'), true);
  assert.equal(isShortMapsLink('https://goo.gl/maps/xyz'), true);
  assert.equal(isShortMapsLink('https://goo.gl/other'), false);
  assert.equal(isShortMapsLink('https://evil.example/maps.app.goo.gl'), false);
  assert.equal(isShortMapsLink('not a link'), false);
});

test('tidies GhanaPost GPS codes', () => {
  assert.equal(parseGhanaPostCode('ga-123-4567'), 'GA-123-4567');
  assert.equal(parseGhanaPostCode('AK 0039 5028'), 'AK-0039-5028');
  assert.equal(parseGhanaPostCode('GA1234567'), 'GA-123-4567');
  assert.equal(parseGhanaPostCode('hello'), '');
});

test('Google Maps links use the pin, else the address', () => {
  assert.equal(mapsLink({ latitude: 5.635, longitude: -0.161, address: 'x' }), 'https://www.google.com/maps/search/?api=1&query=5.635%2C-0.161');
  assert.match(directionsLink({ latitude: null, longitude: null, address: 'East Legon', locationCode: 'GA-123-4567' }), /destination=East%20Legon%2C%20GA-123-4567/);
});

test('WhatsApp numbers get the Ghana code', () => {
  assert.equal(whatsappNumber('024 123 4567'), '233241234567');
  assert.equal(whatsappNumber('+233 24 123 4567'), '233241234567');
  assert.equal(whatsappNumber('00233241234567'), '233241234567');
  assert.equal(whatsappNumber('241234567'), '233241234567');
  assert.equal(whatsappNumber('12'), '');
  assert.equal(whatsappNumber(''), '');
});

test('the rider message carries the details and the map link', () => {
  const message = deliveryMessage({
    businessName: 'Eben Foods', receiptNo: 'R-0012', customerName: 'Ama', customerPhone: '024 000 0000',
    itemsSummary: '2 × Jollof rice', address: 'East Legon, behind Shell', locationCode: 'GA-123-4567',
    latitude: 5.635, longitude: -0.161, notes: 'Call on arrival',
  });
  assert.match(message, /^\*Delivery from Eben Foods\* \(R-0012\)\n\n/);
  assert.match(message, /\*Items:\* 2 × Jollof rice/);
  assert.match(message, /\*GhanaPost GPS:\* GA-123-4567/);
  assert.match(message, /query=5\.635%2C-0\.161/);
  assert.match(message, /\*Notes:\* Call on arrival$/);
  assert.ok(!message.includes('undefined'));
  assert.match(whatsappLink('024 123 4567', message), /^https:\/\/wa\.me\/233241234567\?text=/);
  assert.match(whatsappLink('', message), /^https:\/\/wa\.me\/\?text=/);
});

const { addressQueries } = await jiti.import('../src/lib/placeSearch.ts');

test('written addresses become short place searches', () => {
  assert.deepEqual(addressQueries('East Legon, behind the Shell filling station'), ['East Legon Shell', 'East Legon']);
  assert.deepEqual(addressQueries('Spintex, opposite Accra Mall'), ['Spintex Accra Mall', 'Spintex']);
  assert.deepEqual(addressQueries('Tema Community 25'), ['Tema Community 25']);
  assert.deepEqual(addressQueries('ab'), []);
});
