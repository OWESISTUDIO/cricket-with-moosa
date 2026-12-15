import { parseJoinCode } from './protocol';
import { canonicalCode } from '../live/inputLimits';

/**
 * "…/remote/K7M3PX-ABCDEFGHJK" or a bare full code → the scoring join, nothing else.
 *
 * The join code is ONLY for scoring (FAISAL's ruling): watching a match needs no
 * code at all — every live match is in the public Live list. A 6-letter watch code
 * or a /live/ link is therefore not a join code and resolves to null here. The live
 * page and its route are untouched plumbing; only this user-facing code step went.
 */
export function joinTarget(text: string): string | null {
  // "/remote/CODE-SECRET", "/join/CODE-SECRET" and the two-segment
  // "/remote/CODE/SECRET" are the same join link.
  const link = /\/(?:remote|join)\/([^/?#\s]+)(?:\/([^/?#\s]+))?/i.exec(text);
  let decoded = link ? (link[2] ? `${link[1]}-${link[2]}` : link[1] as string) : text;
  // A code copied out of a web page can arrive double percent-encoded or
  // HTML-entity encoded; both name the same code (its alphabet has no %
  // or &, so decoding can never invent a different one).
  for (let i = 0; i < 3; i++) {
    const next = decoded.replace(/&#(x[0-9a-f]+|\d+);/gi, (_m, body: string) => {
      const cp = body[0]?.toLowerCase() === 'x' ? parseInt(body.slice(1), 16) : parseInt(body, 10);
      return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
    });
    let unescaped = next;
    try { unescaped = decodeURIComponent(next); } catch { /* keep raw */ }
    if (unescaped === decoded) break;
    decoded = unescaped;
  }
  // A six-letter label/common word plus the secret alone ("Secret
  // ABCDEFGHJK", "thanks ABCDEFGHJK") is not a join whose live code is
  // that word; the embedded scan below still finds a real full code
  // after such a word.
  // Common message words that happen to fit the code alphabet ("stream",
  // "dekhen", "keeper"…) are not a live code paired with a lone secret.
  const common = 'secret|please|thanks|kindly|helper|camera|remote|scorer|joined|password|passcode|pin|key|match|code|join|live|stream|dekhen|keeper|batter|bowler|scored|season|target|stumps|defend|attack|chaser|bazaar|sheher|sunset|street|market|garden|masala|defeat|beaten|hammer|master|expert|legend|seamer|needed|record|screen|samjho|khelen|jeeten|haaren|maaren|bhejen|rakhen|mehman|salaam|jeetna|khelna|dekhna|haarna|maarna|bhejna|rakhna|chalna|sachha|cheers|jeetay|haaray|maaray|bhejay|rakhay|quetta|sukkur|gujrat|chhupaya|chhupa|chupaa|gupt|khufia|khufiya|upar|uper|ooper|neeche|neechay|pehla|pehle|doosra|doosre|dusra|dusre|chhota|chota|chhote|bara|bada|bade|lamba|wala|wali|asli|awal|doem|hissa|khula|band|dikhne|chhupne|joining|scoring|family|summer|player|crease|appeal|purple|yellow|orange|silver|golden|monday|friday|sunday|tukda|tukra|akhir|aage|peeche|samne|second|first|shuru|left|right|bayein|baayein|bayen|dayein|daayein|dayen|public|hidden|private|open|zahir|poshida|front|back|outer|inner|bahar|andar|visible|top|bottom|upper|lower|main|secondary|oopar|talay';
  const labelOnly = new RegExp(`^[\\s\\[({*_~\`]*(?:${common})\\b`, 'i').test(decoded.trim())
    // …and a label after the secret alone ("ABCDEFGHJK secret") is not a
    // join whose live code is the secret's first six letters.
    || new RegExp(`\\b(?:${common})[)\\]}.!]*$`, 'i').test(decoded.trim());
  const join = labelOnly ? null : parseJoinCode(decoded);
  if (join) return `/remote/${join.liveCode}-${join.secret}`;
  // The two parts forwarded with their labels ("Live code: ABC234,
  // Secret: ABCDEFGHJK", either order) are that join code; a labelled
  // watch code alone still never joins.
  const labelledJoin = (live: string, secret: string) =>
    canonicalCode(live).length === 6 && canonicalCode(secret).length === 10
      ? parseJoinCode(`${live}-${secret}`) : null;
  const sep = '[*_~`]*\\s*(?:(?:ye\\s+)?hai\\s*)?(?:[:=|\\-]|👉|🔑|➡\\ufe0f?)?\\s*[*_~`]*\\s*';
  const value = '([^\\s,;*_~`|&()\\[\\]{}<>"\'?=]+)'; // a code value never carries ?/= query glue
  const codeLabel = `(?:(?:top|upper|main|oopar)(?:\\s+wala)?(?:\\s+code)?|(?:front|outer|bahar|visible)(?:\\s+wala)?(?:\\s+code)?|(?:zahir|public|open)(?:\\s+wala)?(?:\\s+code)?|(?:left|bayein|baayein|bayen)(?:\\s+wala)?(?:\\s+code)?|(?:pehla|pehle)\\s+tukda|hissa\\s+ek\\b|part\\s*(?:one|1)|first\\s+part|first|code\\s+ek\\b|ek\\s+number\\s+code|shuru\\s+wala(?:\\s+code)?|(?:aage|samne)\\s+wala(?:\\s+code)?|(?:live|match|join|joining|helper|scorer|scoring|camera|remote|host)[-\\s]+code|(?:live|match|join|scoring|helper)\\s+wala\\s+(?:code|hissa)|(?:pehla|pehle|chhota|chota|chhote|upar|uper|ooper|awal|khula|dikhne)(?:\\s+wala)?(?:\\s+code|\\s+hissa)?|asli(?:\\s+wala)?(?:\\s+code)?|scoring\\s+wala(?:\\s+code)?|code\\s+(?:pehla|pehle)|live\\s+wala|pehla|livecode|matchcode|joincode|scoringcode|scoring(?:\\s+ke\\s+liye)?|join|code|live|match\\s*[:=|]|کوڈ)${sep}${value}`;
  const secretLabel = `(?:(?:bottom|lower|secondary|talay)(?:\\s+wala)?(?:\\s+code)?|(?:back|inner|andar)(?:\\s+wala)?(?:\\s+code)?|(?:poshida|private|hidden)(?:\\s+wala)?(?:\\s+code)?|(?:right|dayein|daayein|dayen)(?:\\s+wala)?(?:\\s+code)?|(?:doosra|doosre|dusra|dusre)\\s+tukda|hissa\\s+do\\b|part\\s*(?:two|2)|second\\s+part|second|code\\s+do\\b|do\\s+number\\s+code|akhir\\s+wala(?:\\s+code)?|peeche\\s+wala(?:\\s+code)?|secret\\s+wala(?:\\s+code|\\s+hissa)?|secret(?:[-\\s]*(?:code|key))?|secretcode|secretkey|khufia\\s+ke\\s+liye|code\\s+(?:doosra|doosre|dusre)|(?:khufia|khufiya|chhupaya|chhupa|chupaa|gupt)(?:\\s+wala)?(?:\\s+code)?|(?:doosra|doosre|dusra|dusre|bara|bada|bade|neeche|neechay|lamba|doem|band|chhupne)(?:\\s+wala)?(?:\\s+code|\\s+hissa)?|doosra|dusra|dusre|doem|password|passcode|pin|key|سیکرٹ|خفیہ)${sep}${value}`;
  const codeFirst = new RegExp(`${codeLabel}[\\s\\S]*?${secretLabel}`, 'i').exec(decoded);
  const secretFirst = codeFirst ? null
    : new RegExp(`${secretLabel}[\\s\\S]*?${codeLabel}`, 'i').exec(decoded);
  const labelled = codeFirst
    ? labelledJoin(codeFirst[1] as string, codeFirst[2] as string)
    : secretFirst ? labelledJoin(secretFirst[2] as string, secretFirst[1] as string) : null;
  if (labelled) return `/remote/${labelled.liveCode}-${labelled.secret}`;
  // The same two parts value-first ("ABC234 (live code), ABCDEFGHJK
  // (secret)", either order) are that join code too.
  const codeValue = `[\\(\\[]?\\s*[*_~\`]*${value}[*_~\`]*\\s*[\\)\\]]?(?:\\s*[\\(\\[]\\s*(?:(?:live|match|join|joining|helper|scorer|scoring|camera|remote|host)\\s+code|(?:pehla|pehle|chhota|chota|chhote|upar|uper|ooper|awal|khula|live|asli|scoring)\\s+wala(?:\\s+code)?|(?:pehla|pehle|chhota|chota|chhote|awal|khula)\\s+(?:code|hissa)|(?:pehla|live\\s+wala)\\s+hissa|code|live|join)\\s*[\\)\\]]|\\s*(?:👉|🔑|➡\\ufe0f?)\\s*(?:(?:live|match|join|joining|helper|scorer|scoring|camera|remote|host)\\s+code|code|live)\\b|\\s+(?:(?:live|match|join|joining|helper|scorer|scoring|camera|remote|host)\\s+code|(?:pehla|pehle|chhota|chota|chhote|upar|uper|ooper|awal|khula|live|asli|scoring)\\s+wala(?:\\s+code)?|(?:pehla|pehle|chhota|chota|chhote|awal|khula)\\s+(?:code|hissa)|(?:pehla|live\\s+wala)\\s+hissa|code|live|join)\\s+hai\\b|\\s+hai\\s+(?:(?:live|match|join|joining|scoring)\\s+)?code\\b|\\s+(?:(?:pehla|pehle)\\s+tukda|hissa\\s+ek\\b|first\\s+part|shuru\\s+wala|(?:aage|samne)\\s+wala)\\s+hai\\b|\\s*[\\(\\[]\\s*(?:(?:pehla|pehle)\\s+tukda|hissa\\s+ek\\b|first\\s+part|shuru\\s+wala|(?:aage|samne)\\s+wala)\\s*[\\)\\]]|\\s+(?:(?:left|bayein|baayein|bayen)(?:\\s+wala)?(?:\\s+code)?)\\s+hai\\b|\\s*[\\(\\[]\\s*(?:left|bayein|baayein|bayen)(?:\\s+wala)?(?:\\s+code)?\\s*[\\)\\]]|\\s+(?:(?:zahir|public|open)(?:\\s+wala)?(?:\\s+code)?)\\s+hai\\b|\\s*[\\(\\[]\\s*(?:zahir|public|open)(?:\\s+wala)?(?:\\s+code)?\\s*[\\)\\]]|\\s+(?:(?:front|outer|bahar|visible)(?:\\s+wala)?(?:\\s+code)?)\\s+hai\\b|\\s*[\\(\\[]\\s*(?:front|outer|bahar|visible)(?:\\s+wala)?(?:\\s+code)?\\s*[\\)\\]]|\\s+(?:(?:top|upper|main|oopar)(?:\\s+wala)?(?:\\s+code)?)\\s+hai\\b|\\s*[\\(\\[]\\s*(?:top|upper|main|oopar)(?:\\s+wala)?(?:\\s+code)?\\s*[\\)\\]]|\\s+(?:code|live|join)(?=[,;]|$))`;
  const secretValue = `[\\(\\[]?\\s*[*_~\`]*${value}[*_~\`]*\\s*[\\)\\]]?(?:\\s*[\\(\\[]\\s*(?:secret(?:\\s*(?:code|key))?|khufia|khufiya|chhupaya|chhupa|chupaa|gupt|password|passcode|pin|key)(?:\\s+wala)?(?:\\s+code)?\\s*[\\)\\]]|\\s*[\\(\\[]\\s*(?:(?:doosra|doosre|dusra|dusre|bara|bada|bade|neeche|neechay|lamba|doem|band)(?:\\s+wala)?(?:\\s+code|\\s+hissa)?|secret\\s+wala(?:\\s+code|\\s+hissa)?)\\s*[\\)\\]]|\\s*(?:👉|🔑|➡\\ufe0f?)\\s*(?:secret(?:\\s*(?:code|key))?|khufia|khufiya|chhupa|chupaa|gupt|password|passcode|pin|key)\\b|\\s+(?:secret(?:\\s*(?:code|key))?(?:\\s+wala)?|khufia|khufiya|chhupaya|chhupa|chupaa|gupt|password|passcode|pin|key|(?:doosra|doosre|dusra|dusre|bara|bada|bade|neeche|neechay|lamba|doem|band)(?:\\s+wala)?(?:\\s+code|\\s+hissa)?|(?:doosra|secret\\s+wala)\\s+hissa)\\s+hai\\b|\\s+hai\\s+(?:secret|khufia|khufiya|chhupa|chupaa|gupt)\\b|\\s+(?:(?:doosra|doosre|dusra|dusre)\\s+tukda|hissa\\s+do\\b|second\\s+part|akhir\\s+wala|peeche\\s+wala)\\s+hai\\b|\\s*[\\(\\[]\\s*(?:(?:doosra|doosre|dusra|dusre)\\s+tukda|hissa\\s+do\\b|second\\s+part|akhir\\s+wala|peeche\\s+wala)\\s*[\\)\\]]|\\s+(?:(?:right|dayein|daayein|dayen)(?:\\s+wala)?(?:\\s+code)?)\\s+hai\\b|\\s*[\\(\\[]\\s*(?:right|dayein|daayein|dayen)(?:\\s+wala)?(?:\\s+code)?\\s*[\\)\\]]|\\s+(?:(?:poshida|private|hidden)(?:\\s+wala)?(?:\\s+code)?)\\s+hai\\b|\\s*[\\(\\[]\\s*(?:poshida|private|hidden)(?:\\s+wala)?(?:\\s+code)?\\s*[\\)\\]]|\\s+(?:(?:back|inner|andar)(?:\\s+wala)?(?:\\s+code)?)\\s+hai\\b|\\s*[\\(\\[]\\s*(?:back|inner|andar)(?:\\s+wala)?(?:\\s+code)?\\s*[\\)\\]]|\\s+(?:(?:bottom|lower|secondary|talay)(?:\\s+wala)?(?:\\s+code)?)\\s+hai\\b|\\s*[\\(\\[]\\s*(?:bottom|lower|secondary|talay)(?:\\s+wala)?(?:\\s+code)?\\s*[\\)\\]]|\\s+(?:secret|khufia|khufiya|chhupa|chupaa|gupt)(?=[,;]|$))`;
  const codeValueFirst = new RegExp(`${codeValue}[\\s\\S]*?${secretValue}`, 'i').exec(decoded);
  const secretValueFirst = codeValueFirst ? null
    : new RegExp(`${secretValue}[\\s\\S]*?${codeValue}`, 'i').exec(decoded);
  const valueLabelled = codeValueFirst
    ? labelledJoin(codeValueFirst[1] as string, codeValueFirst[2] as string)
    : secretValueFirst ? labelledJoin(secretValueFirst[2] as string, secretValueFirst[1] as string) : null;
  if (valueLabelled) return `/remote/${valueLabelled.liveCode}-${valueLabelled.secret}`;
  // A code forwarded inside a message ("Join code: ABC234-… please",
  // "?code=ABC234-…") is still that code; the candidate must parse as a
  // whole join code in the unambiguous alphabet, nothing looser.
  const tokens = decoded.match(/[A-Za-z0-9]+/g) ?? [];
  const candidates = [
    ...(decoded.match(/[A-Za-z0-9]+(?:[-_./: ][A-Za-z0-9]+)+/g) ?? []),
    ...decoded.split(/[\s,;()\[\]{}<>"'&?=]+/),
    // Adjacent tokens are the two parts even when a label or sentence
    // punctuation sits before them ("Match join: ABC234 - ABCDEFGHJK",
    // "ABC234, ABCDEFGHJK").
    ...tokens.slice(0, -1).map((token, i) => `${token}-${tokens[i + 1] as string}`),
  ];
  for (const candidate of candidates) {
    // A label/common word is not part of a code: "Secret ABCDEFGHJK" alone
    // must not invent a join whose live code is "SECRET".
    if (new RegExp(`^(?:${common})[\\s:\\-]`, 'i').test(candidate)) continue;
    // A label AFTER the secret ("ABCDEFGHJK secret") is not part of a
    // code either: joining them invented a live code out of the secret's
    // first six letters and a secret out of the rest plus the label.
    if (new RegExp(`[\\s:\\-](?:${common})[)\\]}.!]*$`, 'i').test(candidate)) continue;
    const embedded = parseJoinCode(candidate);
    if (embedded) return `/remote/${embedded.liveCode}-${embedded.secret}`;
  }
  if (link?.[2]) {
    const firstOnly = parseJoinCode(link[1] as string);
    if (firstOnly) return `/remote/${firstOnly.liveCode}-${firstOnly.secret}`;
  }
  return null;
}
