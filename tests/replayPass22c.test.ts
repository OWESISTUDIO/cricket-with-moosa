/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

/**
 * Pass 22C (JS UI): Pass 21 guarded the kit Button and the poster /
 * accounts / voice-record / create / tournament / pro double taps.
 * Sweeping the neighbouring surfaces found the same shape elsewhere:
 * separate Buttons guarding only themselves (edit-ball Save/Delete),
 * void-wrapped handlers defeating the Button guard (match share,
 * super over), plain rows with no guard at all (Settings backup),
 * and state-only `installing` flags whose render had not landed yet.
 */
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

const mocks = vi.hoisted(() => {
  const fakeFile = {
    arrayBuffer: vi.fn(() => Promise.resolve(new ArrayBuffer(0))),
    delete: vi.fn(() => undefined),
  };
  return {
    openURL: vi.fn((_url: string) => Promise.resolve()),
    digest: vi.fn((_a: string, _d: unknown) => Promise.resolve(new ArrayBuffer(32))),
    fakeFile,
    downloadFileAsync: vi.fn((_u: string, _d: unknown, _o: unknown) => Promise.resolve(fakeFile)),
  };
});
vi.mock('expo-constants', () => ({
  default: { expoConfig: { version: '1.0.43', android: { versionCode: 43 } }, nativeBuildVersion: '43', nativeAppVersion: '1.0.43' },
}));
vi.mock('react-native', () => ({ Platform: { OS: 'android' }, Linking: { openURL: mocks.openURL } }));
vi.mock('expo-crypto', () => ({ CryptoDigestAlgorithm: { SHA256: 'SHA-256' }, digest: mocks.digest }));
vi.mock('expo-file-system', () => ({
  File: class {
    static downloadFileAsync = mocks.downloadFileAsync;
  },
  Paths: { cache: '/cache' },
}));

describe('pass 22C JS UI', () => {
  it('two concurrent installUpdate calls share one download and one browser open', async () => {
    const { installUpdate } = await import('../src/update/useUpdate');
    // Digest of 32 zero bytes, as hex.
    const sha256 = '00'.repeat(32);
    const update = { build: 44, version: '1.0.44', url: 'https://example.com/app.apk', sha256 };
    const [a, b] = await Promise.all([installUpdate(update), installUpdate(update)]);
    expect(a).toEqual({ status: 'opened' });
    expect(b).toEqual({ status: 'opened' });
    expect(mocks.downloadFileAsync).toHaveBeenCalledTimes(1);
    expect(mocks.openURL).toHaveBeenCalledTimes(1);
    // The claim is released afterwards: a later tap installs again.
    await installUpdate(update);
    expect(mocks.downloadFileAsync).toHaveBeenCalledTimes(2);
  });

  it('kit Button does not turn a failed handler into an unhandled rejection', () => {
    const kit = read('src/ui/kit.tsx');
    expect(kit).not.toContain('void r.finally(');
    expect(kit).toContain('Promise.resolve(r as Promise<unknown>).then(');
  });

  it('edit-ball Save/Delete/Cancel share one claim; overs save cannot wipe a newer tap', () => {
    const edit = read('src/app/edit/[id].tsx');
    expect(edit).toContain('const savingRef = useRef(false);');
    expect(edit).toContain("onPress={() => run(build())}");
    expect(edit).toContain('onPress={() => run(null)}');
    // 33C: Cancel also stamps the Back claim (fall-through guard).
    expect(edit).toContain('disabled={saving} onPress={() => { markBack(); onClose(); }}');
    // 33C disposition: the saved value is captured in a local `saving`
    // (not read back from state), so a newer tap still survives.
    expect(edit).toContain('if (!why) setOversText((cur) => (cur === saving ? null : cur));');
  });

  it('Settings and Voice backup/restore cannot double-open pickers or import twice', () => {
    for (const p of ['src/app/settings.tsx', 'src/app/voice.tsx']) {
      const src = read(p);
      expect(src).toContain('const backupBusyRef = useRef(false);');
      // 33C disposition: Voice has a third exact guard — its goBack
      // (32C busy-locked Back); Settings' goBack combines two refs.
      expect(src.match(/if \(backupBusyRef\.current\) return;/g)).toHaveLength(p.endsWith('voice.tsx') ? 3 : 2);
      expect(src.match(/backupBusyRef\.current = false;/g)).toHaveLength(2);
    }
  });

  it('role choice is first-tap-wins; players cannot switch team mid-save', () => {
    expect(read('src/app/role.tsx')).toContain('if (pickingRef.current) return;');
    const players = read('src/app/players/[id].tsx');
    expect(players).toContain('const savingRef = useRef(false);');
    expect(players).toContain('if (savingRef.current) return;\n    setTeam(t);');
  });

  it('match share/copy and super over return their promise to the Button guard', () => {
    const match = read('src/app/match/[id].tsx');
    expect(match).toContain('onPress={() => copyObs()}');
    expect(match).toContain('onPress={() => share()}');
    expect(read('src/scoring/ScoringPanel.tsx')).toContain("onPress={() => send({ type: 'super-over' })}");
  });
});
