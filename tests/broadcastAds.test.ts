import { beforeEach, describe, expect, it, vi } from 'vitest';

// No disk and no native modules: an in-memory store, and expo-file-system stubbed out.
const disk = new Map<string, string>();
let getCalls = 0;
let failNextGet = false;
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: (k: string) => {
      getCalls += 1;
      if (failNextGet) {
        failNextGet = false;
        return Promise.reject(new Error('read failed'));
      }
      return Promise.resolve(disk.get(k) ?? null);
    },
    setItem: (k: string, v: string) => {
      disk.set(k, v);
      return Promise.resolve();
    },
    getAllKeys: () => Promise.resolve([...disk.keys()]),
    multiGet: (keys: string[]) => Promise.resolve(keys.map((k) => [k, disk.get(k) ?? null])),
    removeItem: (k: string) => {
      disk.delete(k);
      return Promise.resolve();
    },
  },
}));
const deletedFiles: string[] = [];
vi.mock('expo-file-system', () => ({
  Directory: class {
    uri = 'file:///doc/broadcast-ads';
    constructor(..._args: unknown[]) {}
    create(): void {}
  },
  File: class {
    uri = '';
    constructor(...args: unknown[]) {
      this.uri = typeof args[0] === 'string' ? args[0] : `file:///doc/broadcast-ads/${String(args[1])}`;
    }
    copy(): void {}
    delete(): void {
      deletedFiles.push(this.uri);
    }
  },
  Paths: { document: {} },
}));

beforeEach(() => {
  disk.clear();
  deletedFiles.length = 0;
  getCalls = 0;
  failNextGet = false;
  vi.resetModules();
});

const KEY = 'cwm:broadcast-ads';

describe('loadBroadcastAds — a failed read must stay retryable', () => {
  it('loads saved ticker and ads, then does not re-read', async () => {
    disk.set(
      KEY,
      JSON.stringify({
        tickerOn: true,
        tickerText: 'Hello world',
        tickerPos: 'top',
        ads: [{ id: 'a1', name: 'A', kind: 'image', uri: 'file:///a.png' }],
      }),
    );
    const store = await import('../src/store/broadcastAds');
    await store.loadBroadcastAds();
    expect(store.getBroadcastAds().tickerText).toBe('Hello world');
    expect(store.getBroadcastAds().tickerPos).toBe('top');
    expect(store.getBroadcastAds().ads).toHaveLength(1);
    await store.loadBroadcastAds();
    expect(getCalls).toBe(1);
  });

  it('a failed read leaves the store retryable on the next load call', async () => {
    disk.set(
      KEY,
      JSON.stringify({ tickerOn: true, tickerText: 'Retry me', tickerPos: 'bottom', ads: [] }),
    );
    failNextGet = true;
    const store = await import('../src/store/broadcastAds');
    await store.loadBroadcastAds();
    // Defaults kept after the failure — but the store must not be stuck on them.
    expect(store.getBroadcastAds().tickerText).not.toBe('Retry me');
    await store.loadBroadcastAds();
    expect(store.getBroadcastAds().tickerText).toBe('Retry me');
    expect(getCalls).toBe(2);
  });

  it('malformed saved JSON recovers empty and is set aside, not retryable forever', async () => {
    // Pass 19D: damaged JSON never fixes itself; staying unloaded meant
    // no ad/ticker change ever persisted again. Recover like
    // teams/tournaments do, keeping the damaged text aside.
    disk.set(KEY, '{not json');
    const store = await import('../src/store/broadcastAds');
    await store.loadBroadcastAds();
    store.setTicker({ tickerText: 'Recovered' });
    await vi.waitFor(() => expect(JSON.parse(disk.get(KEY) ?? '{}').tickerText).toBe('Recovered'));
    expect([...disk.keys()].some((k) => k.startsWith(`${KEY}:damaged`))).toBe(true);
  });

  it('migrates a stored old-default ticker (with a phone number) to the new generic default', async () => {
    disk.set(
      KEY,
      JSON.stringify({
        tickerOn: true,
        tickerText: 'Live cricket match kelye rabta karen: 03001234567',
        tickerPos: 'bottom',
        ads: [],
      }),
    );
    const store = await import('../src/store/broadcastAds');
    await store.loadBroadcastAds();
    expect(store.getBroadcastAds().tickerText).toBe('Live cricket match');
  });

  it('no saved data still marks the store loaded (nothing to retry)', async () => {
    const store = await import('../src/store/broadcastAds');
    await store.loadBroadcastAds();
    await store.loadBroadcastAds();
    expect(getCalls).toBe(1);
  });
});

describe('graphic sounds — the stream whooshes toggle', () => {
  it('is on by default, including for saves written before the setting existed', async () => {
    disk.set(KEY, JSON.stringify({ tickerOn: false, tickerText: 'Old save', tickerPos: 'bottom', ads: [] }));
    const store = await import('../src/store/broadcastAds');
    expect(store.getBroadcastAds().graphicSoundsOn).toBe(true);
    await store.loadBroadcastAds();
    expect(store.getBroadcastAds().graphicSoundsOn).toBe(true);
  });

  it('a saved off is honoured on load', async () => {
    disk.set(
      KEY,
      JSON.stringify({ tickerOn: false, tickerText: 'T', tickerPos: 'bottom', graphicSoundsOn: false, ads: [] }),
    );
    const store = await import('../src/store/broadcastAds');
    await store.loadBroadcastAds();
    expect(store.getBroadcastAds().graphicSoundsOn).toBe(false);
  });

  it('the setter flips the value and persists it', async () => {
    const store = await import('../src/store/broadcastAds');
    await store.loadBroadcastAds();
    store.setGraphicSoundsOn(false);
    expect(store.getBroadcastAds().graphicSoundsOn).toBe(false);
    await Promise.resolve(); // writes are serialised through a chain
    const saved = JSON.parse(disk.get(KEY) ?? '{}') as { graphicSoundsOn?: unknown };
    expect(saved.graphicSoundsOn).toBe(false);
    store.setGraphicSoundsOn(true);
    expect(store.getBroadcastAds().graphicSoundsOn).toBe(true);
  });
});


describe('a setter before the load lands (pass 13D)', () => {
  it('never wipes the saved ads, and the early change wins over the saved value', async () => {
    disk.set(
      KEY,
      JSON.stringify({
        tickerOn: false,
        tickerText: 'Saved ticker',
        tickerPos: 'bottom',
        ads: [{ id: 'a1', name: 'A', kind: 'image', uri: 'file:///a.png' }],
      }),
    );
    const store = await import('../src/store/broadcastAds');
    // A remote cam order's ticker arrives before the load has run.
    store.setTicker({ tickerOn: true, tickerText: 'Remote ticker', tickerPos: 'top', tickerSpot: null });
    await store.loadBroadcastAds();
    await Promise.resolve();
    await Promise.resolve();
    expect(store.getBroadcastAds().ads).toHaveLength(1);
    expect(store.getBroadcastAds().tickerText).toBe('Remote ticker');
    const saved = JSON.parse(disk.get(KEY) ?? '{}') as { ads?: unknown[]; tickerText?: unknown };
    expect(saved.ads).toHaveLength(1);
    expect(saved.tickerText).toBe('Remote ticker');
  });

  it('drops stored ads without a name/kind and non-finite spots', async () => {
    disk.set(
      KEY,
      JSON.stringify({
        tickerOn: true,
        tickerText: 'T',
        tickerPos: 'bottom',
        tickerSpot: { x: null, y: 0.5 },
        ads: [
          { id: 'a1', uri: 'file:///a.png' },
          { id: 'a2', name: 'B', kind: 'video', uri: 'file:///b.mp4' },
        ],
      }),
    );
    const store = await import('../src/store/broadcastAds');
    await store.loadBroadcastAds();
    expect(store.getBroadcastAds().ads.map((a) => a.id)).toEqual(['a2']);
    expect(store.getBroadcastAds().tickerSpot).toBeNull();
  });
});

describe('ads list before the load lands (pass 14D)', () => {
  it('an add after a failed read unions with the saved ads instead of wiping them', async () => {
    disk.set(KEY, JSON.stringify({
      tickerOn: false, tickerText: 'T', tickerPos: 'bottom',
      ads: [{ id: 'a1', name: 'A', kind: 'image', uri: 'file:///doc/broadcast-ads/a1.png' }],
    }));
    failNextGet = true;
    const store = await import('../src/store/broadcastAds');
    await store.addBroadcastAd({ name: 'New sponsor', kind: 'video', uri: 'file:///picked/clip.mp4' });
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    const ids = store.getBroadcastAds().ads.map((a) => a.id);
    expect(ids).toContain('a1');
    expect(ids).toHaveLength(2);
    const saved = JSON.parse(disk.get(KEY) ?? '{}') as { ads?: { id: string }[] };
    expect(saved.ads?.map((a) => a.id)).toContain('a1');
    expect(saved.ads).toHaveLength(2);
  });

  it('a remove before the load does not wipe the saved ads it never saw', async () => {
    disk.set(KEY, JSON.stringify({
      tickerOn: false, tickerText: 'T', tickerPos: 'bottom',
      ads: [{ id: 'a1', name: 'A', kind: 'image', uri: 'file:///doc/broadcast-ads/a1.png' }],
    }));
    const store = await import('../src/store/broadcastAds');
    store.removeBroadcastAd('a1');
    await store.loadBroadcastAds();
    await Promise.resolve();
    await Promise.resolve();
    expect(store.getBroadcastAds().ads.map((a) => a.id)).toEqual(['a1']);
  });

  it('removing an ad never deletes a file outside the ads folder', async () => {
    disk.set(KEY, JSON.stringify({
      tickerOn: false, tickerText: 'T', tickerPos: 'bottom',
      ads: [
        { id: 'evil', name: 'E', kind: 'image', uri: 'file:///doc/broadcast-ads/../secret.png' },
        { id: 'sibling', name: 'S', kind: 'image', uri: 'file:///doc/broadcast-ads2/x.png' },
        { id: 'real', name: 'R', kind: 'image', uri: 'file:///doc/broadcast-ads/real.png' },
      ],
    }));
    const store = await import('../src/store/broadcastAds');
    await store.loadBroadcastAds();
    store.removeBroadcastAd('evil');
    store.removeBroadcastAd('sibling');
    store.removeBroadcastAd('real');
    expect(deletedFiles).toEqual(['file:///doc/broadcast-ads/real.png']);
  });
});

describe('23 — break slate and sponsor ad never resurrect each other', () => {
  const seed = () => disk.set(KEY, JSON.stringify({
    tickerOn: false, tickerText: 'T', tickerPos: 'bottom',
    ads: [
      { id: 'img', name: 'Image', kind: 'image', uri: 'file:///doc/broadcast-ads/img.png' },
      { id: 'vid', name: 'Video', kind: 'video', uri: 'file:///doc/broadcast-ads/vid.mp4' },
    ],
  }));

  it('ending the break does not bring back the image ad that was on before it', async () => {
    seed();
    const store = await import('../src/store/broadcastAds');
    await store.loadBroadcastAds();
    store.setActiveBroadcastAd('img');
    expect(store.getBroadcastAds().activeAdId).toBe('img');
    store.setBreakSlate(true);
    expect(store.getBroadcastAds()).toMatchObject({ breakSlate: true, activeAdId: null });
    store.setBreakSlate(false);
    expect(store.getBroadcastAds()).toMatchObject({ breakSlate: false, activeAdId: null });
  });

  it('showing an ad during the break replaces the slate instead of queueing behind it', async () => {
    seed();
    const store = await import('../src/store/broadcastAds');
    await store.loadBroadcastAds();
    store.setBreakSlate(true);
    store.setActiveBroadcastAd('img');
    expect(store.getBroadcastAds()).toMatchObject({ breakSlate: false, activeAdId: 'img' });
    // Hide rule preserved: the image stays until explicitly hidden.
    store.setActiveBroadcastAd(null);
    expect(store.getBroadcastAds()).toMatchObject({ breakSlate: false, activeAdId: null });
  });

  it('a video ad interrupted by the break does not restart after it', async () => {
    seed();
    const store = await import('../src/store/broadcastAds');
    await store.loadBroadcastAds();
    store.setActiveBroadcastAd('vid');
    store.setBreakSlate(true);
    store.setBreakSlate(false);
    expect(store.getBroadcastAds().activeAdId).toBeNull();
  });

  it('an ad pick held before the load cannot resurrect over a break started after it', async () => {
    seed();
    const store = await import('../src/store/broadcastAds');
    store.setActiveBroadcastAd('img');
    store.setBreakSlate(true);
    await store.loadBroadcastAds();
    expect(store.getBroadcastAds()).toMatchObject({ breakSlate: true, activeAdId: null });
    store.setBreakSlate(false);
    expect(store.getBroadcastAds().activeAdId).toBeNull();
  });
});
