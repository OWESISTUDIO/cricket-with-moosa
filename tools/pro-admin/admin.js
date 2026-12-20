import { MqttClient } from '../../src/live/mqtt';
import { BROKERS } from '../../src/live/brokers';
import { PRO_PUBLIC_KEY, PRO_CONFIG_TOPIC, DEFAULT_CONFIG } from '../../src/pro/publicConfig';

const form = document.querySelector('#admin');
const phone = document.querySelector('#phone');
const key = document.querySelector('#key');
const status = document.querySelector('#status');
const buttons = [...form.querySelectorAll('button')];
const encode = new TextEncoder();
const hex = (value) => Uint8Array.from(value.match(/../g) ?? [], (byte) => Number.parseInt(byte, 16));
const base64url = (bytes) => btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
const fromBase64url = (value) => Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/')), (char) => char.charCodeAt(0));
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const algorithm = 'Ed25519';
const verifyKey = crypto.subtle?.importKey('raw', hex(PRO_PUBLIC_KEY), algorithm, false, ['verify']).catch(() => null);
let latest = DEFAULT_CONFIG;
let busy = false;
let pending = null;

function report(message, error = false) {
  status.textContent = message;
  status.toggleAttribute('data-error', error);
}

function updateButtons() {
  const online = clients.some((client) => client.isConnected);
  for (const button of buttons) button.disabled = busy || !online;
}

const clients = BROKERS.map((url, index) => new MqttClient({
  url,
  clientId: `cwm-admin-${crypto.randomUUID().slice(0, 12)}`,
  onStatus: () => {
    updateButtons();
    if (!busy && clients.some((client) => client.isConnected) && latest === DEFAULT_CONFIG) {
      report('Connected. Enter a phone code to manage Pro.');
    }
  },
  onMessage: async (_, wire) => {
    try {
      const { c, s } = JSON.parse(wire);
      const publicSigningKey = await verifyKey;
      if (!publicSigningKey || !(await crypto.subtle.verify(algorithm, publicSigningKey, fromBase64url(s), encode.encode(c)))) return;
      const config = JSON.parse(c);
      if (config.v !== 1 || !Number.isSafeInteger(config.issued) || !Array.isArray(config.plans)) return;
      if (config.issued > latest.issued) latest = config;
      if (pending?.wire === wire) pending.confirmed.add(index);
    } catch {
      // Broker topics may contain messages from other clients.
    }
  },
}));
for (const client of clients) client.subscribe(PRO_CONFIG_TOPIC);

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (busy) return;
  const input = phone.value.toUpperCase().replace(/[\s-]/g, '');
  if (!/^[A-HJ-KM-NP-Z2-9]{10}$/.test(input)) {
    report('Enter the 10 characters from the phone code in the app.', true);
    return;
  }
  const code = `${input.slice(0, 4)}-${input.slice(4, 8)}-${input.slice(8)}`;
  const pause = event.submitter.value === 'pause';
  const secret = hex(key.value);
  key.value = '';
  busy = true;
  updateButtons();
  report('Reading the current signed settings…');
  try {
    const publicSigningKey = await verifyKey;
    if (!publicSigningKey) throw new Error('Open this page in a current browser with Ed25519 support.');
    // PKCS#8 wrapping for a raw 32-byte Ed25519 signing seed.
    const wrapped = Uint8Array.of(...hex('302e020100300506032b657004220420'), ...secret);
    const privateKey = await crypto.subtle.importKey('pkcs8', wrapped, algorithm, false, ['sign']);
    wrapped.fill(0);
    secret.fill(0);
    await delay(1500);
    const revoked = new Set(Array.isArray(latest.revoked) ? latest.revoked : []);
    if (pause) revoked.add(code);
    else revoked.delete(code);
    const c = JSON.stringify({ ...latest, issued: Math.max(Date.now(), latest.issued + 1), revoked: [...revoked].sort() });
    const signature = await crypto.subtle.sign(algorithm, privateKey, encode.encode(c));
    if (!(await crypto.subtle.verify(algorithm, publicSigningKey, signature, encode.encode(c)))) {
      throw new Error('This signing key does not match the app.');
    }
    if (!clients.some((client) => client.isConnected)) throw new Error('The relays disconnected. Try again when connected.');
    const wire = JSON.stringify({ c, s: base64url(new Uint8Array(signature)) });
    pending = { wire, confirmed: new Set() };
    for (const client of clients) client.publish(PRO_CONFIG_TOPIC, wire);
    for (let attempt = 0; attempt < 20 && pending.confirmed.size === 0; attempt++) await delay(250);
    if (pending.confirmed.size === 0) throw new Error('No relay confirmed the change. Reconnect and try again.');
    report(`${code} · Pro ${pause ? 'paused' : 'resumed'}. The phone receives the change when it connects.`);
  } catch (error) {
    report(error.message || 'Could not publish the change.', true);
  } finally {
    secret.fill(0);
    pending = null;
    busy = false;
    updateButtons();
  }
});
