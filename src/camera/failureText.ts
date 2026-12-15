/**
 * What the scorer reads when going live fails. The native side hands back the streaming
 * library's own reason (often technical); this turns it into a plain line with something to do,
 * and never shows the raw text.
 */
export function failureText(raw: string): string {
  const r = raw.toLowerCase();
  // Lines the app itself wrote: keep the first part, drop any raw tail.
  if (/^(add a stream key|camera did not open|this phone)/.test(r)) {
    const head = raw.split(':')[0]?.trim() ?? raw;
    return r.startsWith('camera did not open') ? `${head}. Close the app and open it again.` : head;
  }
  // Phone-side failures must not blame the key/internet: the encoder or camera
  // not starting is fixed by reopening the app, not by pasting a new key.
  if (/camera|encoder|preview|lens|this phone/.test(r)) return 'The camera could not start on this phone. Close the app, open it again, then go live.';
  if (/auth|403|401|forbidden|unauthori[sz]ed|key|ghalat/.test(r)) return 'The stream key is wrong or old. Add a new key and try again.';
  if (/timeout|timed out|refused|unreachable|network|host|dns|socket|broken pipe|reset|eof|stalled|reconnect/.test(r)) {
    return 'Could not reach the server. Check your internet, then go live again.';
  }
  if (/endpoint|url|malformed|invalid/.test(r)) return 'The live address is not right. Check the stream key in settings.';
  return 'The live stopped. Check your internet and stream key, then try again.';
}

/**
 * What the scorer reads when a highlights video fails to build. The cutter's own errors name
 * the cause when they can ("recording not found", "no video in recording"); anything else is a
 * plain retry line. It never blames recording: whether the recorder is still running is checked
 * before the cutter is even called (see inOpenPiece in engine/clips), not guessed from a failure.
 */
export function highlightsFailureText(raw: string): string {
  const r = raw.toLowerCase();
  // ENOENT escaping the cutter is its output side (a missing input
  // piece reads as "recording not found" — the cutter filters
  // unreadable pieces before muxing): blaming a deleted recording
  // sent the scorer looking for a file that is right there.
  if (/enoent|no such file or directory/.test(r)) return 'This phone would not let the app save the video. Check free space, then try again.';
  if (/recording not found|no such file|not found/.test(r)) return 'The recording file is not on this phone — it was deleted, or the recording never finished. Highlights can only be made on the camera phone where the match was recorded.';
  // A full disk read as "try again": the scorer retried onto the
  // same full storage and got the same line, with no word that
  // freeing space is the fix.
  if (/no space left|enospc|storage (is )?full|disk full|disk quota exceeded|edquot/.test(r)) return 'There is not enough free space on this phone to make the video. Delete some videos or files, then try again.';
  if (/permission denied|eacces|operation not permitted|eperm|read-only file system|erofs|not a directory|enotdir|file name too long|enametoolong|too many levels of symbolic links|eloop/.test(r)) return 'This phone would not let the app save the video. Check free space, then try again.';
  if (/nothing in those moments/.test(r)) return 'Those moments are not in the recording on this phone, so the video could not be made.';
  if (/no video in recording/.test(r)) return 'The recording has no video in it.';
  return 'Could not make the video. Please try again.';
}

/**
 * What the scorer reads about moments that cannot be cut because they sit only in a recording
 * still being written (no `end`). Which line depends on the match: while it is still going the
 * recorder may genuinely be running, so closing the camera screen finishes the piece; once it
 * is over, a piece with no end never finished — the camera was closed hours ago and closing it
 * again will not bring those moments back, so the video is made from the finished pieces only.
 * `made` is whether a video was built from the finished pieces anyway.
 */
export function openPieceNote(matchEnded: boolean, made: boolean): string {
  if (matchEnded) return made ? 'Some moments could not be included — their recording never finished.' : 'These moments are in a recording that never finished, so the video cannot be made.';
  return made ? 'Some moments are still recording — close the camera screen, then try again for those.' : 'Recording is still on — close the camera screen first, then try again.';
}
