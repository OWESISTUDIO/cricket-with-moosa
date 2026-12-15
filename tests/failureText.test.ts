import { describe, expect, it } from 'vitest';
import { failureText, highlightsFailureText, openPieceNote } from '../src/camera/failureText';

describe('go-live failure text', () => {
  it('never shows the raw reason, and says what to do', () => {
    expect(failureText('Camera did not open: java.lang.RuntimeException: Fail to connect to camera service')).toBe('Camera did not open. Close the app and open it again.');
    expect(failureText('Add a stream key for YouTube or Facebook in Settings first')).toBe('Add a stream key for YouTube or Facebook in Settings first');
    expect(failureText('Connection refused')).toMatch(/^Could not reach the server/);
    expect(failureText('java.net.SocketTimeoutException: timeout')).toMatch(/Check your internet/);
    expect(failureText('Endpoint malformed, should be: rtmp://ip:port/appname/streamname')).toMatch(/address/);
    expect(failureText('Camera preparation failed: encoder busy')).toMatch(/camera could not start/i);
    expect(failureText('Stream key ghalat hai ya live band ho chuki hai')).toMatch(/stream key is wrong/);
    expect(failureText('Connection stalled — reconnecting failed')).toMatch(/Check your internet/);
    expect(failureText('Something odd 0x2f')).toBe('The live stopped. Check your internet and stream key, then try again.');
    for (const raw of ['Connection refused', 'Endpoint malformed', 'weird']) expect(failureText(raw)).not.toContain(raw);
  });
});

describe('highlights failure text', () => {
  it('names the cause when the cutter knows it, and never blames recording', () => {
    expect(highlightsFailureText('recording not found')).toMatch(/not on this phone/);
    expect(highlightsFailureText('recording not found')).toMatch(/camera phone/);
    expect(highlightsFailureText('no video in recording')).toBe('The recording has no video in it.');
    expect(highlightsFailureText('Something odd 0x2f')).toBe('Could not make the video. Please try again.');
    for (const raw of ['recording not found', 'no video in recording', 'Something odd 0x2f']) {
      expect(highlightsFailureText(raw)).not.toContain('Stop recording');
      expect(highlightsFailureText(raw)).not.toContain(raw);
    }
  });
});

describe('open-piece note', () => {
  it('tells the scorer to close the camera while the match is going, and the truth once it is over', () => {
    expect(openPieceNote(false, false)).toBe('Recording is still on — close the camera screen first, then try again.');
    expect(openPieceNote(false, true)).toBe('Some moments are still recording — close the camera screen, then try again for those.');
    expect(openPieceNote(true, false)).toBe('These moments are in a recording that never finished, so the video cannot be made.');
    expect(openPieceNote(true, true)).toBe('Some moments could not be included — their recording never finished.');
  });
});
