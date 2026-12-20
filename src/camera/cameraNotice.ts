/**
 * Camera-screen notices (FAISAL, 2026-12-20): no big error card over the
 * picture, ever. Whatever happens shows as one small pill at the top
 * that goes away by itself; the full wording is written to the match's
 * error log (src/store/matchErrorLog.ts) where it can be read/shared
 * from camera Settings. This module is pure so the pill wording and
 * timing are pinned by tests.
 */
export type NoticeKind = 'error' | 'info' | 'success';

export interface CameraNotice {
  kind: NoticeKind;
  /** Short pill text — one line, never a paragraph. */
  pill: string;
  /** How long the pill stays before it removes itself. */
  ms: number;
}

const INFO_PREFIX =
  /^(Lens changed|Instant replay off|Ye phone Camera 2|Live is starting|Live band ho raha|Mirror jud raha|Naya source jud raha|Mirror chal raha|Break source|Pehle replay|Ye link pehle|Mirror Camera 1|Camera 2 abhi|Jagah ban gayi|Replay tayyar)/;

/** Known long messages and the short pill that stands in for them. */
const SHORT: [RegExp, string][] = [
  [/^Recording failed/, 'Recording ruk gayi'],
  [/^Recording file missing/, 'Recording file nahi mili'],
  [/^Mirror live ruk gaya/, 'Mirror jud raha hai…'],
  [/^Mirror shuru nahi/, 'Mirror shuru nahi hua'],
  [/^Storage bharne wala/, 'Storage bhar raha hai'],
  [/^YouTube is not receiving/, 'YouTube par video nahi ja raha'],
  [/^YouTube ended/, 'YouTube live band ho gaya'],
  [/^Background live ready nahi/, 'Background live ready nahi'],
  [/^Microphone access is off/, 'Mic band hai'],
  [/^Camera 2 link lost/, 'Camera 2 link gaya'],
  [/^Camera picture/, 'Camera picture theek ho rahi hai'],
  [/^Instant replay off/, 'Instant replay off hai'],
  [/^Live band ho gaya/, 'Live band ho gaya'],
  [/^Live band ho raha/, 'Live band ho raha hai…'],
  [/^Live is starting/, 'Live shuru ho raha hai…'],
  [/^Mirror jud raha/, 'Mirror jud raha hai…'],
  [/^Naya source jud raha/, 'Naya source jud raha hai…'],
  [/^WARNING:/, 'Live mein masla hai'],
  [/live stopped or could not start/, 'Live shuru nahi hua'],
  [/could not be prepared|Could not prepare/, 'Live tayyar nahi hua'],
];

const MAX_PILL = 44;

/** First clause of the message, cut to pill size — never mid-word if avoidable. */
function shorten(message: string): string {
  const clause = message.split(/\s+[—–-]\s+|\.\s/)[0]?.trim() || message.trim();
  if (clause.length <= MAX_PILL) return clause;
  const cut = clause.slice(0, MAX_PILL);
  const space = cut.lastIndexOf(' ');
  return `${(space > 20 ? cut.slice(0, space) : cut).trim()}…`;
}

export function cameraNotice(message: string): CameraNotice {
  const text = message.trim();
  const kind: NoticeKind = text.startsWith('Live band ho gaya')
    ? 'success'
    : INFO_PREFIX.test(text)
      ? 'info'
      : 'error';
  const known = SHORT.find(([re]) => re.test(text));
  return {
    kind,
    pill: known ? known[1] : shorten(text),
    // Errors linger a little longer than guidance, but everything
    // removes itself — nothing waits for a tap on the camera screen.
    ms: kind === 'error' ? 6000 : 4000,
  };
}
