import { MqttClient } from '../../src/live/mqtt';
import { BROKERS } from '../../src/live/brokers';

// Trial admin: same one site as Pro Admin, separate page. Reads/writes the
// retained trial record the app uses (src/pro/trial.ts). No secret here:
// ending/resetting a free trial is not a paid-Pro action.
const TRIAL_MS = 3 * 24 * 3600_000;
const form = document.querySelector('#trial');
const phone = document.querySelector('#phone');
const status = document.querySelector('#status');
const buttons = [...form.querySelectorAll('button')];
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let busy = false;
let seen = new Map(); // topic -> newest trial state seen {epoch, startedAt?, resetAt?}

function report(message, error = false) {
  status.textContent = message;
  status.toggleAttribute('data-error', error);
}
function updateButtons() {
  const online = clients.some((client) => client.isConnected);
  for (const button of buttons) button.disabled = busy || !online;
}
const topicFor = (code) => `cricketwithmoosa/v1/trial/${code.replace(/[^A-Z0-9]/g, '')}`;

const clients = BROKERS.map((url) => new MqttClient({
  url,
  clientId: `cwm-trial-admin-${crypto.randomUUID().slice(0, 12)}`,
  onStatus: () => {
    updateButtons();
    if (!busy && clients.some((client) => client.isConnected)) {
      report('Connected. Phone code likh kar trial dekhen.');
    }
  },
  onMessage: (topic, wire) => {
    try {
      const v = JSON.parse(wire);
      if (v?.v !== 1) return;
      const epoch = typeof v.epoch === 'number' && Number.isFinite(v.epoch) ? Math.floor(v.epoch) : 0;
      const state = typeof v.resetAt === 'number'
        ? { epoch, resetAt: v.resetAt }
        : typeof v.startedAt === 'number' ? { epoch, startedAt: v.startedAt } : null;
      if (!state) return;
      const prev = seen.get(topic);
      if (!prev || state.epoch > prev.epoch
        || (state.epoch === prev.epoch && state.startedAt !== undefined
          && (prev.startedAt === undefined || state.startedAt < prev.startedAt))) {
        seen.set(topic, state);
      }
    } catch {
      // Other clients share the relays.
    }
  },
}));

async function serverNow() {
  try {
    const res = await fetch('../', { method: 'HEAD' });
    const t = Date.parse(res.headers.get('date') ?? '');
    if (Number.isFinite(t)) return t;
  } catch {
    // Fall through to the local clock for display only.
  }
  return Date.now();
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (busy) return;
  const input = phone.value.toUpperCase().replace(/[\s-]/g, '');
  if (!/^[A-HJ-KM-NP-Z2-9]{10}$/.test(input)) {
    report('Phone code ke 10 characters likhen.', true);
    return;
  }
  const code = `${input.slice(0, 4)}-${input.slice(4, 8)}-${input.slice(8)}`;
  const topic = topicFor(code);
  const action = event.submitter.value;
  busy = true;
  updateButtons();
  try {
    if (!clients.some((client) => client.isConnected)) throw new Error('Relays connected nahi hain. Dobara try karen.');
    if (action === 'check') {
      seen.delete(topic);
      for (const client of clients) client.subscribe(topic);
      report('Trial record parh raha hai…');
      await delay(2500);
      const current = seen.get(topic);
      const startedAt = current?.startedAt;
      if (startedAt === undefined) {
        report(current?.resetAt !== undefined
          ? `${code}\nTrial reset ho chuka hai. Ye phone dobara 3 din ka trial le sakta hai.`
          : `${code}\nIs phone ka trial abhi shuru nahi hua.`);
      } else {
        const until = startedAt + TRIAL_MS;
        const now = await serverNow();
        report(
          `${code}\nTrial shuru: ${new Date(startedAt).toLocaleString()}\n` +
          `Trial khatam: ${new Date(until).toLocaleString()}\n` +
          (now < until ? 'Halat: trial chal raha hai.' : 'Halat: trial khatam ho chuka hai.'),
        );
      }
    } else if (action === 'end' || action === 'reset') {
      // Read the current generation first: end/reset publish at a HIGHER
      // epoch than anything the phone holds, so its cached old record
      // can never republish over this (issue 47 — an empty clear lost).
      seen.delete(topic);
      for (const client of clients) client.subscribe(topic);
      report('Trial record parh raha hai…');
      await delay(2500);
      const now = await serverNow();
      const epoch = Math.max(now, (seen.get(topic)?.epoch ?? 0) + 1);
      if (action === 'end') {
      const wire = JSON.stringify({ v: 1, device: code, startedAt: now - TRIAL_MS, epoch });
      for (const client of clients) client.publish(topic, wire);
      await delay(800);
      report(`${code}\nTrial khatam kar diya gaya hai. Phone internet se connect hote hi band ho jayega.`);
      } else {
        // Reset = tombstone at the bumped epoch, never an empty clear:
        // the phone's cached old start is an older generation and loses.
        const wire = JSON.stringify({ v: 1, device: code, resetAt: now, epoch });
        for (const client of clients) client.publish(topic, wire);
        seen.set(topic, { epoch, resetAt: now });
        await delay(800);
        report(`${code}\nTrial reset ho gaya hai. Ye phone dobara 3 din ka trial le sakta hai.`);
      }
    }
  } catch (error) {
    report(error.message || 'Kaam nahi ho saka.', true);
  } finally {
    busy = false;
    updateButtons();
  }
});
updateButtons();
