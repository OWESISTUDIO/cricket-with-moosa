import { describe, expect, it, vi } from 'vitest';
import type { FbTarget } from '../src/accounts/facebookApi';
import { relayPollDelay, resolveFbChatTarget, FB_POLL_MS, FB_RETRY_POLL_MS, FB_WAITING_POLL_MS } from '../src/live/facebookChat';
import {
  CommandGate,
  lockFbChatRelay,
  lockFbChatSend,
  openFbChatRelay,
  openFbChatSend,
  sanitizeFbChatRelaySnapshot,
  signCommand,
  teamKeys,
  MAX_FB_RELAY_MESSAGES,
  MAX_FB_RELAY_SNAPSHOT_CHARS,
  MAX_FB_RELAY_TEXT,
  type FbChatRelaySnapshot,
} from '../src/team/protocol';

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: { getItem: () => Promise.resolve(null), setItem: () => Promise.resolve() },
}));

const bytes = (n: number, seed = 1) => Uint8Array.from({ length: n }, (_, i) => (i * 37 + seed * 11) % 256);
const keys = teamKeys('K7M3PX', 'ABCDEFGHJK');
const watcherKeys = teamKeys('K7M3PX', 'ZZZZZZZZZZ');

const snapshot: FbChatRelaySnapshot = {
  status: 'live',
  notice: null,
  at: 1_700_000_000_000,
  epoch: 1_700_000_000_000,
  messages: [
    { id: 'c1', author: 'Ahmed', text: 'Great shot!', at: 1_700_000_000_000 },
    { id: 'c2', author: 'Cricket Page', text: 'Shukriya!', at: 1_700_000_060_000, mine: true },
  ],
};

describe('facebook chat relay snapshot lock', () => {
  it('round-trips for the joined phone and shows nothing readable on the broker', () => {
    const wire = lockFbChatRelay(keys, snapshot, bytes(24, 3));
    expect(wire).not.toContain('Ahmed');
    expect(wire).not.toContain('Great shot');
    expect(openFbChatRelay(keys, wire)).toEqual(snapshot);
  });

  it('a watcher with only the live code cannot open it, and tampering fails', () => {
    const wire = lockFbChatRelay(keys, snapshot, bytes(24, 4));
    expect(openFbChatRelay(watcherKeys, wire)).toBeNull();
    expect(openFbChatRelay(teamKeys('AAAAAA', 'ABCDEFGHJK'), wire)).toBeNull();
    const tampered = JSON.parse(wire) as { box: string };
    tampered.box = (tampered.box.startsWith('0') ? '1' : '0') + tampered.box.slice(1);
    expect(openFbChatRelay(keys, JSON.stringify(tampered))).toBeNull();
    expect(openFbChatRelay(keys, 'not json')).toBeNull();
  });

  it('never carries a token or live/video id, even if the input object has them', () => {
    const dirty = {
      ...snapshot,
      token: 'page-token-secret',
      liveId: 'live-123',
      videoId: 'video-456',
      messages: snapshot.messages.map((m) => ({ ...m, token: 'page-token-secret' })),
    } as unknown as FbChatRelaySnapshot;
    const wire = lockFbChatRelay(keys, dirty, bytes(24, 5));
    const opened = openFbChatRelay(keys, wire);
    expect(JSON.stringify(opened)).not.toContain('page-token-secret');
    expect(JSON.stringify(opened)).not.toContain('live-123');
    expect(JSON.stringify(opened)).not.toContain('video-456');
    expect(opened).toEqual(snapshot);
  });

  it('caps lines, text and total size so one snapshot stays a small MQTT message', () => {
    const many: FbChatRelaySnapshot = {
      status: 'live',
      notice: 'x'.repeat(1000),
      at: 1,
      messages: Array.from({ length: 200 }, (_, i) => ({
        id: `c${String(i)}`,
        author: 'A'.repeat(200),
        text: 'y'.repeat(5000),
        at: i + 1,
      })),
    };
    const clean = sanitizeFbChatRelaySnapshot(many);
    expect(clean).not.toBeNull();
    expect(clean!.messages.length).toBeLessThanOrEqual(MAX_FB_RELAY_MESSAGES);
    expect(clean!.messages.every((m) => m.text.length <= MAX_FB_RELAY_TEXT && m.author.length <= 80)).toBe(true);
    expect(clean!.notice!.length).toBeLessThanOrEqual(300);
    expect(JSON.stringify(clean).length).toBeLessThanOrEqual(MAX_FB_RELAY_SNAPSHOT_CHARS);
    // Newest lines survive the trim, oldest go first.
    expect(clean!.messages[clean!.messages.length - 1].id).toBe('c199');
  });

  it('refuses garbage snapshots instead of rendering them', () => {
    expect(sanitizeFbChatRelaySnapshot(null)).toBeNull();
    expect(sanitizeFbChatRelaySnapshot({ status: 'hacked', messages: [] })).toBeNull();
    expect(sanitizeFbChatRelaySnapshot({ status: 'live', messages: 'nope' })).toBeNull();
    const clean = sanitizeFbChatRelaySnapshot({
      status: 'waiting',
      notice: null,
      at: 5,
      messages: [{ id: 'c1', text: 'hi', at: 'soon' }, { text: 'no id' }, 'junk', { id: 'c2', author: '', text: '  ' }],
    });
    expect(clean?.messages).toEqual([{ id: 'c1', author: 'Facebook viewer', text: 'hi', at: 0 }]);
  });
});

describe('facebook chat relay reply lock', () => {
  it('round-trips a reply, unreadable on the broker', () => {
    const wire = lockFbChatSend(keys, '  Agli over mein dekhte hain  ', bytes(24, 6));
    expect(wire).not.toBeNull();
    expect(wire!).not.toContain('Agli');
    expect(openFbChatSend(keys, wire!)).toBe('Agli over mein dekhte hain');
    expect(openFbChatSend(watcherKeys, wire!)).toBeNull();
  });

  it('refuses empty and over-long replies on both sides', () => {
    expect(lockFbChatSend(keys, '   ', bytes(24))).toBeNull();
    expect(lockFbChatSend(keys, 'x'.repeat(MAX_FB_RELAY_TEXT + 1), bytes(24))).toBeNull();
    expect(lockFbChatSend(keys, 'x'.repeat(MAX_FB_RELAY_TEXT), bytes(24))).not.toBeNull();
    expect(openFbChatSend(keys, 'junk')).toBeNull();
  });
});

describe('facebook chat relay commands are signed like every command', () => {
  it('the owner gate takes a joined phone’s ask once and refuses a watcher’s forgery', () => {
    const gate = new CommandGate(keys);
    const ask = signCommand(keys, { op: 'fb-chat' }, 'fb1', 1000);
    expect(gate.check(JSON.parse(JSON.stringify(ask)) as unknown, 1500)?.op).toBe('fb-chat');
    expect(gate.check(ask, 1600)).toBeNull(); // replay
    const forged = signCommand(watcherKeys, { op: 'fb-chat-send', payload: 'x' }, 'fb2', 1000);
    expect(gate.check(forged, 1500)).toBeNull();
  });
});

describe('owner-side target resolution (shared with the local screen)', () => {
  const page: FbTarget = { id: 'PAGE1', name: 'Page', kind: 'page', token: 't1' };
  const profile: FbTarget = { id: 'ME1', name: 'Me', kind: 'profile', token: 't2' };
  const targets = [page, profile];

  it('prefers the saved live’s target, then the plan pick', () => {
    expect(resolveFbChatTarget({ savedTargetId: 'ME1', planFacebook: 'account', planTargetId: 'PAGE1', targets })).toBe(profile);
    expect(resolveFbChatTarget({ savedTargetId: null, planFacebook: 'account', planTargetId: 'ME1', targets })).toBe(profile);
  });

  it('stream-key live falls back to the first connected target for discovery', () => {
    expect(resolveFbChatTarget({ planFacebook: 'key', planTargetId: '', targets })).toBe(page);
  });

  it('account mode with no pick, or nothing connected, resolves to nothing', () => {
    expect(resolveFbChatTarget({ planFacebook: 'account', planTargetId: '', targets })).toBeNull();
    expect(resolveFbChatTarget({ planFacebook: 'key', targets: [] })).toBeNull();
    expect(resolveFbChatTarget({ planFacebook: 'off', targets })).toBeNull();
  });
});

describe('relayed panel poll pace', () => {
  it('polls at chat pace while live/waiting, backs off on trouble, stops when ended', () => {
    expect(relayPollDelay('live', true)).toBe(FB_POLL_MS);
    expect(relayPollDelay('waiting', true)).toBe(FB_POLL_MS);
    expect(relayPollDelay('error', true)).toBe(FB_RETRY_POLL_MS);
    expect(relayPollDelay('error', false)).toBe(FB_WAITING_POLL_MS);
    expect(relayPollDelay('ended', true)).toBe(0);
  });
});
