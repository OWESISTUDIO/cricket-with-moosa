/** Resource/shape guards for untrusted public publications; these do not authenticate owners. */

/**
 * Canonical identity (passes 34–35): the same code/id/name typed, pasted or
 * stored another way is the SAME identity, so every boundary heals it to one
 * form before comparing, keying, signing or publishing. That covers
 * fullwidth/compatibility forms, zero-width/BOM/bidi/tag/variation format
 * characters inside it, NBSP and other space lookalikes, NFD-vs-NFC and
 * accent-less spellings, Cyrillic/Greek homoglyph letters, non-Latin digits
 * (Urdu/Arabic-Indic/Devanagari…), emoji letter forms and dash/colon/slash
 * variants. Display text keeps its spelling (accents and script intact);
 * only identity folds. Ids keep their case and dashes; codes keep only
 * A-Z0-9 (separators are noise).
 */
const INVISIBLE = /[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\u3164\ufe00-\ufe0f\ufeff\uffa0\ufff0-\uffff]|\udb40(?:[\udc00-\udcff]|[\udd00-\uddef])|\ud83c[\udffb-\udfff]|\ud83e[\uddb0-\uddb3]/g;
const CONTROL = /[\u0000-\u0008\u000e-\u001f\u007f-\u009f]/g;
const SPACE = /[\s\u0085\u2800]+/g;
const MARKS = /[\u0300-\u036f\u0483-\u0489\u0591-\u05bd\u05bf\u05c1\u05c2\u05c4-\u05c7\u0610-\u061a\u0640\u064b-\u065f\u0670\u06d6-\u06dc\u06df-\u06e4\u06e7\u06e8\u06ea-\u06ed\u0711\u0730-\u074a\u08d3-\u08e1\u08e3-\u08ff\u093c\u0e31\u0e34-\u0e3a\u0e47-\u0e4e\u1ab0-\u1aff\u1dc0-\u1dff\u20d0-\u20ff\u2de0-\u2dff\ua66f-\ua672\ua69e\ua69f\ufe20-\ufe2f]/g;

/** Format characters and lone surrogates (damaged storage) carry no identity. */
const stripFormat = (s: string): string => {
  let out = s.normalize('NFKC').replace(INVISIBLE, '');
  if (/[\ud800-\udfff]/.test(out)) {
    let clean = '';
    for (let i = 0; i < out.length; i++) {
      const c = out.charCodeAt(i);
      if (c >= 0xd800 && c <= 0xdbff) {
        const next = out.charCodeAt(i + 1);
        if (next >= 0xdc00 && next <= 0xdfff) { clean += out[i] + out[i + 1]; i++; }
      } else if (c < 0xdc00 || c > 0xdfff) clean += out[i];
    }
    out = clean;
  }
  return out;
};

/** Lookalike letters/punctuation and special Latin letters → plain ASCII. */
const FOLD: Record<string, string> = {};
for (const [from, to] of [
  // Cyrillic homoglyphs (АВС… typed on a Cyrillic keyboard look identical).
  ['\u0410', 'A'], ['\u0412', 'B'], ['\u0421', 'C'], ['\u0415', 'E'], ['\u041d', 'H'],
  ['\u041a', 'K'], ['\u041c', 'M'], ['\u041e', 'O'], ['\u0420', 'P'], ['\u0422', 'T'],
  ['\u0425', 'X'], ['\u0405', 'S'], ['\u0406', 'I'], ['\u0408', 'J'], ['\u04ba', 'H'],
  ['\u04ae', 'Y'], ['\u04e8', 'O'], ['\u040c', 'K'], ['\u04b2', 'X'], ['\u04a2', 'H'],
  ['\u0430', 'a'], ['\u0441', 'c'], ['\u0435', 'e'], ['\u043e', 'o'], ['\u0440', 'p'],
  ['\u0445', 'x'], ['\u0443', 'y'], ['\u0455', 's'], ['\u0456', 'i'], ['\u0458', 'j'],
  ['\u04bb', 'h'], ['\u04af', 'y'], ['\u04e9', 'o'], ['\u043a', 'k'], ['\u043c', 'm'],
  ['\u043d', 'h'], ['\u0442', 't'], ['\u0432', 'b'], ['\u045c', 'k'], ['\u04b3', 'x'],
  // Greek homoglyphs.
  ['\u0391', 'A'], ['\u0392', 'B'], ['\u0395', 'E'], ['\u0396', 'Z'], ['\u0397', 'H'],
  ['\u0399', 'I'], ['\u039a', 'K'], ['\u039c', 'M'], ['\u039d', 'N'], ['\u039f', 'O'],
  ['\u03a1', 'P'], ['\u03a4', 'T'], ['\u03a7', 'X'], ['\u03a5', 'Y'], ['\u03f9', 'C'],
  ['\u03b1', 'a'], ['\u03b5', 'e'], ['\u03b9', 'i'], ['\u03ba', 'k'], ['\u03bd', 'v'],
  ['\u03bf', 'o'], ['\u03c1', 'p'], ['\u03c4', 't'], ['\u03c5', 'u'], ['\u03c7', 'x'],
  ['\u03c9', 'w'], ['\u03f2', 'c'],
  // Armenian and Coptic homoglyphs.
  ['\u0585', 'o'], ['\u0555', 'O'], ['\u0536', 'Z'], ['\u053d', 'X'],
  ['\u0540', 'H'], ['\u0544', 'M'], ['\u054c', 'R'], ['\u054d', 'U'],
  ['\u054e', 'V'], ['\u0556', 'F'], ['\u0548', 'U'], ['\u057d', 'u'],
  ['\u057e', 'v'], ['\u2c80', 'A'], ['\u2c82', 'B'], ['\u2c88', 'E'],
  ['\u2c8c', 'Z'], ['\u2c8e', 'H'], ['\u2c92', 'I'], ['\u2c94', 'K'],
  ['\u2c98', 'M'], ['\u2c9a', 'N'], ['\u2c9e', 'O'], ['\u2ca2', 'P'],
  ['\u2ca4', 'C'], ['\u2ca6', 'T'], ['\u2ca8', 'Y'], ['\u2cac', 'X'],
  ['\u2cb0', 'W'], ['\u2c81', 'a'], ['\u2c89', 'e'], ['\u2c8d', 'z'],
  ['\u2c8f', 'h'], ['\u2c93', 'i'], ['\u2c95', 'k'], ['\u2c99', 'm'],
  ['\u2c9b', 'n'], ['\u2c9f', 'o'], ['\u2ca3', 'p'], ['\u2ca5', 'c'],
  ['\u2ca7', 't'], ['\u2ca9', 'y'], ['\u2cad', 'x'], ['\u2cb1', 'w'],
  // Azerbaijani/Kazakh/Ukrainian/Serbian Latin-shaped letters.
  ['\u0259', 'e'], ['\u018f', 'E'], ['\u0493', 'g'], ['\u0492', 'G'],
  ['\u049b', 'k'], ['\u049a', 'K'], ['\u04a3', 'n'], ['\u04a2', 'N'],
  ['\u04b1', 'u'], ['\u04b0', 'U'], ['\u04d9', 'a'], ['\u04d8', 'A'],
  ['\u0491', 'g'], ['\u0490', 'G'], ['\u0454', 'e'], ['\u0404', 'E'],
  ['\u0452', 'd'], ['\u0402', 'D'], ['\u045b', 'c'], ['\u040b', 'C'],
  // Arabic-keyboard spellings of Urdu letters are the same name.
  ['\u064a', '\u06cc'], ['\u0643', '\u06a9'], ['\u0647', '\u06c1'],
  ['\u0629', '\u06c1'], ['\u0649', '\u06cc'], ['\u0622', '\u0627'],
  ['\u0623', '\u0627'], ['\u0625', '\u0627'], ['\u0671', '\u0627'],
  // Special Latin letters NFKC leaves alone.
  ['\u00df', 'ss'], ['\u1e9e', 'SS'], ['\u00e6', 'ae'], ['\u00c6', 'AE'],
  ['\u0153', 'oe'], ['\u0152', 'OE'], ['\u00f8', 'o'], ['\u00d8', 'O'],
  ['\u0111', 'd'], ['\u0110', 'D'], ['\u0142', 'l'], ['\u0141', 'L'],
  ['\u0127', 'h'], ['\u0126', 'H'], ['\u0167', 't'], ['\u0166', 'T'],
  ['\u014b', 'ng'], ['\u014a', 'NG'], ['\u0192', 'f'], ['\u00f0', 'd'],
  ['\u00d0', 'D'], ['\u00fe', 'th'], ['\u00de', 'TH'], ['\u0131', 'i'],
  ['\u0133', 'ij'], ['\u0132', 'IJ'],
  // Small-capital and modifier letters (stylized copy-paste names/codes:
  // ᴀʟɪ, ᴬᴮᶜ) and IPA/stroke Latin letters are the same letters.
  ['\u1d00', 'A'], ['\u0299', 'B'], ['\u1d04', 'C'], ['\u1d05', 'D'],
  ['\u1d07', 'E'], ['\ua730', 'F'], ['\u0262', 'G'], ['\u029c', 'H'],
  ['\u026a', 'I'], ['\u1d0a', 'J'], ['\u1d0b', 'K'], ['\u029f', 'L'],
  ['\u1d0d', 'M'], ['\u0274', 'N'], ['\u1d0f', 'O'], ['\u1d18', 'P'],
  ['\u0280', 'R'], ['\ua731', 'S'], ['\u1d1b', 'T'], ['\u1d1c', 'U'],
  ['\u1d20', 'V'], ['\u1d21', 'W'], ['\u028f', 'Y'], ['\u1d22', 'Z'],
  ['\u1d2c', 'A'], ['\u1d2e', 'B'], ['\u1d30', 'D'], ['\u1d31', 'E'],
  ['\u1d33', 'G'], ['\u1d34', 'H'], ['\u1d35', 'I'], ['\u1d36', 'J'],
  ['\u1d37', 'K'], ['\u1d38', 'L'], ['\u1d39', 'M'], ['\u1d3a', 'N'],
  ['\u1d3c', 'O'], ['\u1d3e', 'P'], ['\u1d3f', 'R'], ['\u1d40', 'T'],
  ['\u1d41', 'U'], ['\u2c7d', 'V'], ['\u1d42', 'W'],
  ['\u1d43', 'a'], ['\u1d47', 'b'], ['\u1d9c', 'c'], ['\u1d48', 'd'],
  ['\u1d49', 'e'], ['\u1da0', 'f'], ['\u1d4d', 'g'], ['\u02b0', 'h'],
  ['\u2071', 'i'], ['\u02b2', 'j'], ['\u1d4f', 'k'], ['\u02e1', 'l'],
  ['\u1d50', 'm'], ['\u207f', 'n'], ['\u1d52', 'o'], ['\u1d56', 'p'],
  ['\u02b3', 'r'], ['\u02e2', 's'], ['\u1d57', 't'], ['\u1d58', 'u'],
  ['\u1d5b', 'v'], ['\u02b7', 'w'], ['\u02e3', 'x'], ['\u02b8', 'y'],
  ['\u1dbb', 'z'], ['\u1d9d', 'c'], ['\u1da6', 'i'], ['\u1d9e', 'd'],
  ['\u0251', 'a'], ['\u0250', 'a'], ['\u0252', 'a'], ['\u0254', 'o'],
  ['\u0256', 'd'], ['\u0257', 'd'], ['\u0258', 'e'], ['\u025a', 'e'],
  ['\u025b', 'e'], ['\u025c', 'e'], ['\u025d', 'e'], ['\u025e', 'e'],
  ['\u025f', 'j'], ['\u0260', 'g'], ['\u0261', 'g'], ['\u0263', 'y'],
  ['\u0264', 'y'], ['\u0265', 'h'], ['\u0266', 'h'], ['\u0267', 'h'],
  ['\u0268', 'i'], ['\u0269', 'i'], ['\u026b', 'l'], ['\u026c', 'l'],
  ['\u026d', 'l'], ['\u026e', 'l'], ['\u026f', 'u'], ['\u0270', 'u'],
  ['\u0271', 'm'], ['\u0272', 'n'], ['\u0273', 'n'],
  ['\u0275', 'o'], ['\u0276', 'oe'], ['\u0278', 'f'], ['\u0279', 'r'],
  ['\u027a', 'r'], ['\u027b', 'r'], ['\u027c', 'r'], ['\u027d', 'r'],
  ['\u027e', 'r'], ['\u027f', 'r'], ['\u0282', 's'], ['\u0283', 'sh'],
  ['\u0284', 'j'], ['\u0285', 's'], ['\u0286', 'sh'], ['\u0287', 't'],
  ['\u0288', 't'], ['\u0289', 'u'], ['\u028a', 'u'], ['\u028b', 'v'],
  ['\u028c', 'a'], ['\u028d', 'w'], ['\u028e', 'y'], ['\u0290', 'z'],
  ['\u0291', 'z'], ['\u0292', 'zh'], ['\u0293', 'zh'], ['\u0294', ''],
  ['\u0295', ''], ['\u0296', ''], ['\u0297', 'c'], ['\u0298', 'o'],
  ['\u029a', 'e'], ['\u029b', 'g'], ['\u029d', 'j'], ['\u029e', 'k'],
  ['\u02a3', 'dz'], ['\u02a4', 'j'], ['\u02a5', 'j'], ['\u02a6', 'ts'],
  ['\u02a7', 'ch'], ['\u02a8', 'ch'], ['\u02a9', 'f'], ['\u02aa', 'ls'],
  ['\u02ab', 'lz'], ['\u02ac', 'b'], ['\u02ad', 'd'],
  ['\u0180', 'b'], ['\u0181', 'B'], ['\u0182', 'B'], ['\u0183', 'b'],
  ['\u0184', 'b'], ['\u0185', 'b'], ['\u0186', 'C'], ['\u0187', 'C'],
  ['\u0188', 'c'], ['\u0189', 'D'], ['\u018a', 'D'], ['\u018b', 'D'],
  ['\u018c', 'd'], ['\u018d', 'd'], ['\u018e', 'E'], ['\u018f', 'E'],
  ['\u0190', 'E'], ['\u0191', 'F'], ['\u0193', 'G'],
  ['\u0194', 'Y'], ['\u0195', 'hv'], ['\u0196', 'I'], ['\u0197', 'I'],
  ['\u0198', 'K'], ['\u0199', 'k'], ['\u019a', 'l'], ['\u019b', 'l'],
  ['\u019c', 'M'], ['\u019d', 'N'], ['\u019e', 'n'], ['\u019f', 'O'],
  ['\u01a0', 'O'], ['\u01a1', 'o'], ['\u01a2', 'OI'], ['\u01a3', 'oi'],
  ['\u01a4', 'P'], ['\u01a5', 'p'], ['\u01a6', 'R'], ['\u01a7', 'S'],
  ['\u01a8', 's'], ['\u01a9', 'SH'], ['\u01aa', 's'], ['\u01ab', 't'],
  ['\u01ac', 'T'], ['\u01ad', 't'], ['\u01ae', 'T'], ['\u01af', 'U'],
  ['\u01b0', 'u'], ['\u01b1', 'U'], ['\u01b2', 'V'], ['\u01b3', 'Y'],
  ['\u01b4', 'y'], ['\u01b5', 'Z'], ['\u01b6', 'z'], ['\u01b7', 'ZH'],
  ['\u01b8', 'ZH'], ['\u01b9', 'zh'], ['\u01ba', 'zh'], ['\u01bb', 'z'],
  ['\u01bc', 'T'], ['\u01bd', 't'], ['\u01be', 'ts'], ['\u01bf', 'w'],
  ['\u01c0', ''], ['\u01c1', ''], ['\u01c2', ''], ['\u01c3', ''],
  ['\u01dd', 'e'], ['\u01e2', 'AE'], ['\u01e3', 'ae'], ['\u01e4', 'G'],
  ['\u01e5', 'g'], ['\u01f0', 'j'], ['\u01f6', 'H'], ['\u01f7', 'w'],
  ['\u0220', 'N'], ['\u0221', 'd'], ['\u0237', 'j'], ['\u0238', 'db'],
  ['\u0239', 'qp'], ['\u023a', 'A'], ['\u023b', 'C'], ['\u023c', 'c'],
  ['\u023d', 'L'], ['\u023e', 'T'], ['\u023f', 's'], ['\u0240', 'z'],
  ['\u0241', ''], ['\u0242', ''], ['\u0243', 'B'], ['\u0244', 'U'],
  ['\u0245', 'V'], ['\u0246', 'E'], ['\u0247', 'e'], ['\u0248', 'J'],
  ['\u0249', 'j'], ['\u024a', 'Q'], ['\u024b', 'q'], ['\u024c', 'R'],
  ['\u024d', 'r'], ['\u024e', 'Y'], ['\u024f', 'y'],
  // Greek/Cyrillic letters beyond the first homoglyph set (visual forms).
  ['\u0394', 'A'], ['\u0398', 'O'], ['\u039b', 'A'], ['\u039e', 'E'],
  ['\u03a0', 'n'], ['\u03a3', 'E'], ['\u03a6', 'O'], ['\u03a8', 'Y'],
  ['\u03a9', 'O'], ['\u03b2', 'B'], ['\u03b3', 'y'], ['\u03b4', 'd'],
  ['\u03b8', 'O'], ['\u03bb', 'l'], ['\u03bc', 'u'], ['\u03be', 'x'],
  ['\u03c0', 'n'], ['\u03c3', 'o'], ['\u03c2', 'c'], ['\u03c6', 'f'], ['\u03c8', 'y'],
  ['\u0413', 'r'], ['\u0414', 'A'], ['\u0417', '3'], ['\u041b', 'n'],
  ['\u041f', 'n'], ['\u0423', 'Y'], ['\u0424', 'O'], ['\u0426', 'U'],
  ['\u0427', '4'], ['\u0428', 'W'], ['\u042c', 'b'], ['\u042d', 'E'],
  ['\u042f', 'R'], ['\u0433', 'r'], ['\u0434', 'g'], ['\u0437', '3'],
  ['\u043b', 'n'], ['\u043f', 'n'], ['\u0444', 'o'], ['\u0446', 'u'],
  ['\u0447', '4'], ['\u0448', 'w'], ['\u044c', 'b'], ['\u044d', 'e'],
  ['\u044f', 'r'], ['\u0418', 'N'], ['\u0438', 'n'],
  ['\u212d', 'C'], ['\u210c', 'H'], ['\u2111', 'I'], ['\u211c', 'R'],
  ['\u2128', 'Z'], ['\u2113', 'l'], ['\u212e', 'e'],
  // Lisu (Fraser) letters are Latin capitals by design (ꓮꓐꓚ = ABC), the
  // form fancy-text generators paste; only the unambiguous shapes fold.
  ['\ua4ee', 'A'], ['\ua4d0', 'B'], ['\ua4da', 'C'], ['\ua4d3', 'D'],
  ['\ua4f0', 'E'], ['\ua4e9', 'F'], ['\ua4d6', 'G'], ['\ua4e6', 'H'],
  ['\ua4f2', 'I'], ['\ua4d9', 'J'], ['\ua4d7', 'K'], ['\ua4e1', 'L'],
  ['\ua4df', 'M'], ['\ua4e0', 'N'], ['\ua4f3', 'O'], ['\ua4d1', 'P'],
  ['\ua4e3', 'R'], ['\ua4e2', 'S'], ['\ua4d4', 'T'], ['\ua4f4', 'U'],
  ['\ua4ea', 'W'], ['\ua4e7', 'X'], ['\ua4ec', 'Y'],
  // Arabic-script punctuation/separators are their ASCII twins.
  ['\u060c', ','], ['\u061b', ';'], ['\u061f', '?'], ['\u066a', '%'],
  ['\u066b', '.'], ['\u066c', ''], ['\u06d4', '.'], ['\u3001', ','],
  // Punctuation variants: one dash, one apostrophe, one dot/slash/colon.
  ...['\u2010', '\u2011', '\u2012', '\u2013', '\u2014', '\u2015', '\u2212', '\ufe58', '\ufe63', '\u2043'].map((c) => [c, '-'] as const),
  ...['\u2018', '\u2019', '\u201a', '\u201b', '\u02bb', '\u02b9', '\u02bd', '\u00b4', '\u2032', '\u2035'].map((c) => [c, "'"] as const),
  ...['\u2024', '\u00b7', '\u0387', '\u30fb', '\uff65', '\u2027', '\u3002', '\ufe52'].map((c) => [c, '.'] as const),
  ...['\u2044', '\u2215', '\u29f8', '\u29f5', '\\'].map((c) => [c, '/'] as const),
  ...['\u02f8', '\ua789', '\ufe13'].map((c) => [c, ':'] as const),
  ...['\u2017', '\ufe4d', '\ufe4e', '\ufe4f'].map((c) => [c, '_'] as const),
] as const) FOLD[from] = to;

/** Decimal digit blocks (Urdu ۰۱۲۳, Arabic-Indic, Devanagari…) → 0-9. */
const DIGIT_BLOCKS = [
  0x0660, 0x06f0, 0x07c0, 0x0966, 0x09e6, 0x0a66, 0x0ae6, 0x0b66, 0x0be6,
  0x0c66, 0x0ce6, 0x0d66, 0x0e50, 0x0ed0, 0x0f20, 0x1040, 0x17e0, 0x1810,
  0x1946, 0x19d0, 0x1a80, 0x1a90, 0x1b50, 0x1bb0, 0x1c40, 0x1c50, 0xa620,
  0xa8d0, 0xa900, 0xa9d0, 0xaa50, 0xabf0, 0x104a0, 0x11066, 0x110f0,
  0x11136, 0x111d0, 0x116c0, 0x16a60, 0x16ac0, 0x16b50, 0x1d7ce, 0x1d7d8,
  0x1d7e2, 0x1d7ec, 0x1d7f6, 0x1090, 0x10d30, 0x11450, 0x114d0, 0x11650,
  0x11730, 0x118e0, 0x11950, 0x11c50, 0x11d50, 0x11da0, 0x11f50,
  0x1e140, 0x1e2f0, 0x0de6, 0xa9f0, 0x112f0, 0x1e4f0, 0x1e950,
];

/** Identity fold: accents, homoglyphs, digit scripts and emoji letters heal. */
const foldIdentity = (s: string): string => {
  // Percent- and HTML-entity-encoded copies name the same identity; an
  // identity alphabet never contains a literal % or &#…; of its own.
  let decoded = s;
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
  const bare = stripFormat(decoded).normalize('NFD').replace(MARKS, '');
  let out = '';
  for (const ch of bare) {
    const cp = ch.codePointAt(0) as number;
    if (cp === 0x1f51f) { out += '10'; continue; }
    if (cp >= 0x1f1e6 && cp <= 0x1f1ff) { out += String.fromCharCode(65 + cp - 0x1f1e6); continue; }
    if (cp >= 0x1f170 && cp <= 0x1f189) { out += String.fromCharCode(65 + cp - 0x1f170); continue; }
    // Negative-circled letters (🅐🅑🅒) are the same stylized copy-paste form.
    if (cp >= 0x1f150 && cp <= 0x1f169) { out += String.fromCharCode(65 + cp - 0x1f150); continue; }
    // Dingbat/circled digit forms (➀ ❶ ⓵ ⒈) NFKC leaves alone.
    const dingbat = [[0x2488, 1], [0x24f5, 1], [0x2776, 1], [0x2780, 1], [0x278a, 1]]
      .find(([b]) => cp >= (b as number) && cp <= (b as number) + 8);
    if (dingbat) { out += String(cp - (dingbat[0] as number) + 1); continue; }
    const block = DIGIT_BLOCKS.find((b) => cp >= b && cp <= b + 9);
    if (block !== undefined) { out += String(cp - block); continue; }
    out += FOLD[ch] ?? ch;
  }
  return out.normalize('NFC');
};

export const canonicalText = (s: string | null | undefined): string =>
  typeof s === 'string' ? stripFormat(s).replace(CONTROL, '').replace(SPACE, ' ').trim() : '';
export const canonicalId = (s: string | null | undefined): string => {
  if (typeof s !== 'string') return '';
  const id = foldIdentity(s).replace(CONTROL, '').replace(SPACE, '');
  // A braced copy of an id ("{m1}", as some tools export UUIDs) is that id.
  return id.length > 2 && id.startsWith('{') && id.endsWith('}') ? id.slice(1, -1) : id;
};
export const canonicalUpper = (s: string | null | undefined): string => canonicalId(s).toUpperCase();
export const canonicalCode = (s: string | null | undefined): string => canonicalUpper(s).replace(/[^A-Z0-9]/g, '');
/** Enum identity ignores separators entirely ("run-out" = "runout",
 *  "end innings" = "end-innings"); the hyphenated spellings are restored. */
const ENUM_ALIASES: Record<string, string> = {
  endinnings: 'end-innings', superover: 'super-over', camannounce: 'cam-announce',
  cameracatalog: 'camera-catalog', cameracontrol: 'camera-control',
  fbchat: 'fb-chat', fbchatsend: 'fb-chat-send',
  cricketwithmoosabackup: 'cricket-with-moosa-backup',
  cricketvoiceclips: 'cricket-voice-clips',
};
export const canonicalEnum = (s: string | null | undefined): string => {
  const bare = canonicalId(s).toLowerCase().replace(/[^a-z0-9]+/g, '');
  return ENUM_ALIASES[bare] ?? bare;
};
// Role-marker patterns, compiled once: nameKeyOf runs per stored row
// (a 1000-link player-links load keys every row), and rebuilding these
// large RegExps per call made that load take seconds (pass 49D).
const NAME_ROLE = '(?:academy[-\\s]player|domestic[-\\s]player|international[-\\s]player|franchise[-\\s]player|contracted[-\\s]player|registered[-\\s]player|اکیڈمی\\s+کھلاڑی|بین\\s+الاقوامی\\s+کھلاڑی|squad[-\\s]player|overseas[-\\s]player|local[-\\s]player|emerging[-\\s]player|marquee[-\\s]player|trial[-\\s]player|مقامی\\s+کھلاڑی|غیر\\s+ملکی\\s+کھلاڑی|guest[-\\s]player|loan[-\\s]player|bench[-\\s]player|playing[-\\s]xi|starting[-\\s]xi|guest|مہمان\\s+کھلاڑی|ادھار\\s+کھلاڑی|12th[-\\s]?man|twelfth[-\\s]man|substitute|impact[-\\s]player|super[-\\s]sub|extra[-\\s]player|بارہواں\\s+کھلاڑی|متبادل\\s+کھلاڑی|wicket[-\\s]?keeper[-\\s]?(?:batter|batsman)|wk[-/\\s]?(?:batter|batsman|captain|kaptaan|skipper)|keeper[-/\\s]?(?:batter|batsman|captain|kaptaan|kaptan|skipper)|(?:captain|kaptaan|kaptan|skipper)[-/\\s]?(?:keeper|wk|wicket[-\\s]?keeper)|(?:batter|batsman)[-/\\s]?(?:keeper|wk|wicket[-\\s]?keeper)|v[-\\s]?(?:captain|kaptaan)|v\\.?\\s?capt\\.?|v\\.?c\\.?|v[-\\s]c|نایب\\s?کپتان|نائب\\s?کپتان|وکٹ\\s?کیپر\\s+بلے\\s?باز|بلے\\s?باز\\s+وکٹ\\s?کیپر|(?:vice|acting|interim|stand[-\\s]?in|fill[-\\s]?in|temporary|makeshift|main|regular|first[-\\s]?choice|starting|designated|second|co|deputy|joint|assistant|sub|standby|reserve|backup|emergency|occasional|part[-\\s]?time|naib)[-\\s]?(?:captain|skipper|kaptaan|keeper|wk|wicket[-\\s]?keeper)|madadgar[-\\s]?(?:kaptaan|kaptan|captain)|naib[-\\s]?kaptaan|vice[-\\s]?capt\\.?|v/c|c|vc|wk|w/k|wkt|wkt[-\\s]?kpr|kpr|cap|capt\\.?|skip|captain|kaptaan|kaptan|skipper|keeper|wicket[-\\s]?keeper|وکٹ\\s?کیپر\\s+کپتان|کپتان\\s+وکٹ\\s?کیپر|کیپر\\s+کپتان|کپتان\\s+کیپر|نایب\\s?کیپر|نائب\\s?کیپر|قایم\\s+مقام\\s+کپتان|متبادل\\s+کیپر|اضافی\\s+کیپر|عارضی\\s+(?:کیپر|کپتان)|عبوری\\s+(?:کیپر|کپتان)|اصل\\s+کیپر|پہلا\\s+کیپر|دوسرا\\s+کیپر|کپتان|وکٹ\\s?کیپر|کیپر)';
const NAME_JOINED = `(?:\\s*(?:&|and|aur|/|\\+|,|و|اور)\\s*${NAME_ROLE})*`;
const NAME_PREFIX_RE = new RegExp(`^(?:academy[-\\s]player|domestic[-\\s]player|international[-\\s]player|franchise[-\\s]player|contracted[-\\s]player|registered[-\\s]player|اکیڈمی\\s+کھلاڑی|بین\\s+الاقوامی\\s+کھلاڑی|squad[-\\s]player|overseas[-\\s]player|local[-\\s]player|emerging[-\\s]player|marquee[-\\s]player|trial[-\\s]player|مقامی\\s+کھلاڑی|غیر\\s+ملکی\\s+کھلاڑی|guest[-\\s]player|loan[-\\s]player|bench(?:[-\\s]player)?|playing[-\\s]xi|starting[-\\s]xi|guest|مہمان\\s+کھلاڑی|ادھار\\s+کھلاڑی|12th[-\\s]?man|twelfth[-\\s]man|substitute|impact[-\\s]player|super[-\\s]sub|extra[-\\s]player|بارہواں\\s+کھلاڑی|متبادل\\s+کھلاڑی|wk|w/k|keeper[-\\s]?(?:batter|batsman)|wk[-/\\s]?(?:batter|batsman|captain|kaptaan)|نایب\\s?کپتان|نائب\\s?کپتان|وکٹ\\s?کیپر\\s+بلے\\s?باز|بلے\\s?باز\\s+وکٹ\\s?کیپر|(?:vice|acting|interim|stand[-\\s]?in|fill[-\\s]?in|temporary|makeshift|main|regular|first[-\\s]?choice|starting|designated|second|co|deputy|joint|assistant|sub|standby|reserve|backup|emergency|occasional|part[-\\s]?time|naib)[-\\s]?(?:captain|skipper|kaptaan|keeper|wk|wicket[-\\s]?keeper)|madadgar[-\\s]?(?:kaptaan|kaptan|captain)|naib[-\\s]?kaptaan|captain|kaptaan|kaptan|skipper|keeper|wicket[-\\s]?keeper|وکٹ\\s?کیپر\\s+کپتان|کپتان\\s+وکٹ\\s?کیپر|نایب\\s?کیپر|نائب\\s?کیپر|قایم\\s+مقام\\s+کپتان|متبادل\\s+کیپر|اضافی\\s+کیپر|عارضی\\s+(?:کیپر|کپتان)|عبوری\\s+(?:کیپر|کپتان)|اصل\\s+کیپر|پہلا\\s+کیپر|دوسرا\\s+کیپر|کپتان|وکٹ\\s?کیپر|کیپر)(?:\\s*[:\\-–—]\\s*|\\s+)`, 'i');
const NAME_BRACKET_PREFIX_RE = new RegExp(`^[\\[({]${NAME_ROLE}${NAME_JOINED}[\\])}]\\s*`, 'i');
const NAME_SUFFIX_RE = new RegExp(`(?:\\s*(?:&|and|aur)?\\s*[\\[({]${NAME_ROLE}${NAME_JOINED}[\\])}]|\\s*[-,–—/|:]\\s*${NAME_ROLE}${NAME_JOINED}|\\s*&\\s*${NAME_ROLE}${NAME_JOINED}|\\s+(?:wk|w/k|kaptaan|kaptan|کپتان|وکٹ\\s?کیپر|کیپر))+$`, 'i');
export const nameKeyOf = (s: string | null | undefined): string => {
  // Separator spellings are one name: "Abdul-Rehman" = "Abdul Rehman",
  // "M. Ali" = "M Ali", "M.Ali" = "M Ali", "O'Neil" = "ONeil". Decorated
  // copy-paste names ("\u2605Ali\u2605", "[Ali]", "Ali \u{1f3cf}") are that name too, so
  // punctuation/symbols/emoji carry no identity. Underscores stay: they are
  // part of stored keys like "__proto__", not word separators. A dot between
  // initials ("A.B.") joins them; any other dot separates words. A bracketed
  // role marker ("Ali (c)", "Ali (wk)") is the same player, and a \u2122/\u2120/\u00a9/\u00ae
  // decoration is dropped before NFKC can spell it out as letters. The fold
  // runs BEFORE the role strip (pass 41): a homoglyph/small-cap/emoji-letter
  // role ("Ali (\u0441)", "Ali (\u1d04)", "Ali (\u{1f152})") is that role too, and a
  // trailing emoji after the role ("Ali (c) \u{1f3cf}") does not resurrect it.
  // Roman-Urdu squad-list roles ("kaptaan", "naib kaptaan") and the
  // wk-batter / vice-capt / joint-captain spellings are the same roles;
  // longer forms precede the short ones they contain.
  const folded = foldIdentity(canonicalText((s ?? '')
    .replace(/[\u2122\u2120\u00a9\u00ae\u2105\u2020\u2021]/g, '').replace(/\*+\s*$/, '')))
    // Decoration around the whole entry ("\u{1f3cf} Captain Ali", "Ali (c) \u{1f3cf}")
    // carries no identity; brackets closing a role marker stay for now.
    .replace(/^[^\p{L}\p{N}_([{]+/u, '').replace(/[^\p{L}\p{N}_)\]}]+$/u, '');
  // Role markers in their other squad-list spellings: "{c}", "(w/k)",
  // "(capt.)", "(keeper)", "Ali - captain", "Ali, WK", "(c) Ali",
  // "Ali (C+WK)", "Captain Ali" / "Captain: Ali" / "Kaptaan Ali",
  // "Ali | skipper", Urdu-script roles and interim/co-/deputy captains.
  // A bare initial is a name, not a role: only word roles strip as a prefix.
  // The strip repeats: an emoji between two role brackets
  // ("Ali (C) 🏏 (WK)") must not strand the first role.
  let stripped = folded;
  for (let i = 0; i < 4; i++) {
    const next = stripped
      .replace(NAME_PREFIX_RE, '')
      .replace(NAME_BRACKET_PREFIX_RE, '')
      .replace(NAME_SUFFIX_RE, '')
      .replace(/[^\p{L}\p{N}_)\]}]+$/u, '');
    if (next === stripped) break;
    stripped = next;
  }
  return stripped
    .toLowerCase()
    .replace(/['\u2019]/g, '')
    .replace(/\b([a-z])\.(?=[a-z]\.)/g, '$1')
    .replace(/[^\p{L}\p{N}_\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
};
/** Display-shaped identity text: words and case kept, variant spellings
 *  folded — the seed form for derived codes, so an ordinary name keeps the
 *  code it already had and its accent/homoglyph twin derives the same one. */
export const foldedText = (s: string | null | undefined): string => foldIdentity(canonicalText(s));
/**
 * A planned start time in any spelling a phone/keyboard produces —
 * "7:30", "7.30", "7h30", "0730", "7:30 PM", Urdu digits, "۷:۳۰ شام"
 * (evening), Arabic ص/م — as one 24h "H:MM" identity. '' when it is not
 * a time at all, so callers drop the field instead of showing junk.
 */
export const canonicalTime = (s: string | null | undefined): string => {
  if (typeof s !== 'string') return '';
  let t = foldIdentity(s).trim().toLowerCase().replace(/^[([{]+|[)\]}.!]+$/g, '').trim();
  // A labelled copy ("Time: 7:30 pm", "Match time: half seven", Urdu label)
  // is that time; the label carries no digit of its own, so "7:30" itself
  // can never be read as a label plus "30".
  const labelledTime = /^[^\d:]{2,30}[:=]\s*(.+)$/.exec(t);
  if (labelledTime && canonicalTime(labelledTime[1] as string)) return canonicalTime(labelledTime[1] as string);
  t = t.replace(/^[^\p{L}\p{N}]+/u, '').trim();
  // "at 7:30 pm", "~7:30", "7:30 sharp", "7:30 بجے شام" / "shaam 7:30 baje"
  // (baje = o'clock), a timezone label (bare or parenthesised) and
  // minute/hour units are spelling, not a different wall time.
  // A prayer-anchored copy ("maghrib ke waqt 7:30", "isha ki namaz ke
  // baad 8:30") and a bare Urdu time label ("وقت شام سات بجے") are that time.
  t = t.replace(/\bdopeh[ae]r\b/g, 'dopahar')
    .replace(/(^|\s)(?:subah\s+)?sawere(?=\s|$)/g, '$1subah')
    .replace(/(^|\s)(?:shaam\s+dhalte|dhalte\s+shaam)(?=\s|$)/g, '$1shaam')
    .replace(/(^|\s)chaa?nd\s+raat(?=\s|$)/g, '$1raat')
    .replace(/(^|\s)(?:صبح\s+)?سویرے(?=\s|$)/g, '$1صبح')
    .replace(/(^|\s)(?:شام\s+ڈھلتے|ڈھلتے\s+شام)(?=\s|$)/g, '$1شام')
    .replace(/(^|\s)چاند\s+رات(?=\s|$)/g, '$1رات')
    .replace(/(^|\s)(?:suraj\s+doobne|sooraj\s+doobne)(?:\s+ke\s+(?:baad|foran\s+baad))?(?=\s|$)/g, '$1maghrib')
    .replace(/(^|\s)(?:suraj\s+nikalne|sooraj\s+nikalne)(?:\s+ke\s+(?:baad|foran\s+baad))?(?=\s|$)/g, '$1subah')
    .replace(/(^|\s)chaand\s+nikalne(?:\s+ke\s+baad)?(?=\s|$)/g, '$1raat')
    .replace(/(^|\s)roza\s+kholne(?:\s+ke\s+baad)?(?=\s|$)/g, '$1maghrib')
    .replace(/(^|\s)roza\s+band\s+karne(?:\s+se\s+pehle)?(?=\s|$)/g, '$1fajr')
    .replace(/(^|\s)سورج\s+ڈوبنے(?:\s+کے\s+بعد)?(?=\s|$)/g, '$1مغرب')
    .replace(/(^|\s)سورج\s+نکلنے(?:\s+کے\s+بعد)?(?=\s|$)/g, '$1صبح')
    .replace(/(^|\s)(maghrib|ishaa?|fajr|asar|zuhar|zohar|jumma|juma|eid|مغرب|عشاء|عشا|فجر|عصر|ظہر|جمعہ|عید)\s+(?:hote\s+hi|ہوتے\s+ہی)(?=\s|$)/g, '$1$2')
    .replace(/^(?:وقت|waqt)\s+/, '')
    .replace(/(^|\s)(aadhi\s+raat|آدھی\s+رات)(?=\s|$)/g, '$1midnight')
    .replace(/(^|\s)(maghrib|ishaa?|fajr|asar|zuhar|zohar|sehar|taraweeh|taraveeh|tarawih|iftar|iftari|sehri|jumma|juma|eid|مغرب|عشاء|عشا|فجر|عصر|ظہر|سحر|تراویح|افطار|سحری|جمعہ|عید)(?:\s+wali\s+namaz)?\s+(?:ke|ki|se|کے|کی|سے)\s+(?:waqt|namaz|(?:thoda\s+|foran\s+|kuch\s+)?(?:baad|pehle)|وقت|نماز|(?:فورا\s+)?بعد|پہلے)(?:\s+(?:ke|کے)\s+(?:(?:foran|thoda|kuch)\s+)?(?:baad|بعد)|\s+کے\s+فورا\s+بعد)?(?:\s+wala(?:\s+match)?)?/g, '$1$2')
    .replace(/(^|\s)(subah|dopahar|din|shaam|sham|raat|sehar|taraweeh|صبح|دوپہر|دن|شام|رات|سحر|تراویح)\s+(?:mein|main|میں)(?=\s|$)/g, '$1$2')
    .replace(/(^|\s)(shaam|sham|raat|subah|dopahar|شام|رات|صبح|دوپہر)\s+(?:ke|کے)\s+(?:waqt|وقت)(?=\s|$)/g, '$1$2')
    // A doubled daypart ("shaam maghrib ke baad", "7:30 shaam maghrib")
    // is that prayer time once; the first word is emphasis.
    .replace(/(^|\s)(?:shaam|sham|raat|subah|dopahar|شام|رات|صبح|دوپہر)\s+(?=(?:maghrib|ishaa?|fajr|iftar|iftari|sehri|jumma|juma|taraweeh|taraveeh|tarawih|eid|مغرب|عشاء|عشا|فجر|افطار|سحری|جمعہ|تراویح|عید)(?:\s|$))/g, '$1');
  t = t.replace(/^(?:(?:at|approx\.?|around|about|sharp)\s+|~\s*)/, '').replace(/\s+sharp$/, '')
    .replace(/\s+onwards?$/, '').replace(/-ish\b/g, '').replace(/(\d)ish\b/g, '$1')
    .replace(/\s*o'?\s*clock\b/g, '')
    .replace(/\s+(?:ke|kay)\s+(?:baad|bad)(?=\s|$)/g, ' ').replace(/\s+کے\s+(?:فورا\s+)?بعد(?=\s|$)/g, ' ')
    .replace(/بج\s*کر/g, ' baj kar ').replace(/بجنے\s*میں/g, ' bajne mein ')
    .replace(/\b(?:ko|ke)\b/g, ' ').replace(/\s+کو(?=\s|$)/g, ' ')
    .replace(/بجے|\bbajj?[ae]y?\b/g, ' ').replace(/\s+/g, ' ').trim()
    .replace(/\s*\(?\s*\b(pkt|ist|gmt|utc)([+-]\d{1,2}(:?\d{2})?)?\s*\)?/g, ' ')
    .replace(/\s+/g, ' ').trim().replace(/^[([{]+|[)\]}.!]+$/g, '').trim();
  if (t === 'noon') return '12:00';
  if (t === 'midnight') return '0:00';
  let pm: boolean | null = null;
  let daypartWord = '';
  const daypart = '(tea[-\\s]time|chai\\s+ka\\s+waqt|چایے\\s+کا\\s+وقت|school[-\\s]time|office[-\\s]time|daftar\\s+ka\\s+waqt|mid-?day|brunch|raat\\s+ka\\s+khana|dopahar\\s+ka\\s+khana|طلوع\\s+(?:آفتاب|افتاب)|غروب\\s+(?:آفتاب|افتاب)|رات\\s+کا\\s+کھانا|دوپہر\\s+کا\\s+کھانا|sunrise|sunset|dawn|dusk|breakfast|lunch|dinner|nashta|ناشتہ|asr|dhuhr|zuhr|a\\.?m\\.?|p\\.?m\\.?|morning|afternoon|evening|night|noon|midnight|subah|dopahar|din|shaam|sham|raat|maghrib|ishaa?|fajr|zuhar|zohar|asar|sehar|taraweeh|taraveeh|tarawih|iftar|iftari|sehri|jumma|juma|eid|tahajjud|ishraq|chasht|qailula|تہجد|اشراق|چاشت|قیلولہ|صباح|صبح|شام|رات|دوپہر|مغرب|عشا|فجر|ظہر|عصر|دن|سحر|تراویح|افطار|سحری|جمعہ|عید|عشاء|ص|م|[ap])';
  const isPm = (w: string): boolean => /^(p|tea|chai|چایے|mid-?day|sunset|dusk|lunch|dinner|asr|dhuhr|zuhr|raat\s+ka|dopahar\s+ka|غروب|رات\s+کا|دوپہر\s+کا|afternoon|evening|night|noon|dopahar|din|shaam|sham|raat|maghrib|isha|zuhar|zohar|asar|taraweeh|taraveeh|tarawih|iftar|jumma|juma|qailula|قیلولہ|شام|رات|دوپہر|مغرب|عشا|ظہر|عصر|دن|تراویح|افطار|جمعہ|م)/.test(w);
  const suffix = new RegExp(`\\s*(?:in\\s+(?:the\\s+)?)?${daypart}$`).exec(t);
  if (suffix) {
    daypartWord = suffix[1] as string;
    pm = isPm(daypartWord);
    t = t.slice(0, suffix.index).trim();
  } else {
    const prefix = new RegExp(`^${daypart}\\s+(?:at\\s+)?`).exec(t);
    if (prefix) {
      daypartWord = prefix[1] as string;
      pm = isPm(daypartWord);
      t = t.slice(prefix[0].length).trim();
    }
  }
  const hourWordsAll: Record<string, number> = {
    one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7,
    eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
    ek: 1, do: 2, teen: 3, chaar: 4, paanch: 5, chhe: 6, chhay: 6, saat: 7,
    aath: 8, nau: 9, das: 10, gyarah: 11, gyara: 11, barah: 12, baarah: 12,
    'ایک': 1, 'دو': 2, 'تین': 3, 'چار': 4, 'پانچ': 5, 'چھ': 6, 'سات': 7,
    'اٹھ': 8, 'نو': 9, 'دس': 10, 'گیارہ': 11, 'بارہ': 12,
  };
  if (hourWordsAll[t.trim()] !== undefined) t = String(hourWordsAll[t.trim()]);
  // Spoken times: "half/quarter/twenty past|to seven", "seven thirty",
  // "saat tees", and the Roman-Urdu "saade saat" (7:30), "sawa saat"
  // (7:15), "paune aath" (7:45) are the same wall times.
  const spokenTime = (hour: number, minute: number): string => {
    if (hour < 1 || hour > 12 || minute < 0 || minute > 59) return '';
    let h = hour;
    // "12:30 raat" and "dedh raat" are after midnight, not noon/afternoon.
    // "din ke 11 baje" is late morning; "din ke 2 baje" is afternoon.
    if ((daypartWord === 'din' || daypartWord === 'دن') && h >= 6 && h <= 11) { /* keep */ }
    else if (pm !== null) h = pm && (daypartWord === 'raat' || daypartWord === 'night' || daypartWord === 'midnight' || daypartWord === 'رات' || daypartWord.startsWith('isha') || daypartWord === 'عشا') && (h === 12 || h <= 4) ? (h === 12 ? 0 : h)
      : pm ? (h === 12 ? 12 : h + 12) : (h === 12 ? 0 : h);
    return `${String(h)}:${String(minute).padStart(2, '0')}`;
  };
  const hourWord = '(\\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|ek|do|teen|chaar|paanch|chhe|chhay|saat|aath|nau|das|gyarah|gyara|barah|baarah|ایک|دو|تین|چار|پانچ|چھ|سات|اٹھ|نو|دس|گیارہ|بارہ)';
  const hourOf = (w: string): number => hourWordsAll[w] ?? Number(w);
  const urduSpoken = new RegExp(`^(saade|sade|sadhe|sawa|sava|paune|poune|ساڑھے|سوا|پونے)\\s+${hourWord}$`).exec(t.trim());
  if (urduSpoken) {
    const hour = hourOf(urduSpoken[2] as string);
    return urduSpoken[1] === 'paune' || urduSpoken[1] === 'poune' || urduSpoken[1] === 'پونے'
      ? spokenTime(hour === 1 ? 12 : hour - 1, 45)
      : spokenTime(hour, urduSpoken[1] === 'sawa' || urduSpoken[1] === 'sava' || urduSpoken[1] === 'سوا' ? 15 : 30);
  }
  // "dedh" (1:30) and "dhai" (2:30) are their own Roman-Urdu times, and
  // British "half seven" is 7:30.
  if (t.trim() === 'dedh' || t.trim() === 'derh' || t.trim() === 'ڈیڑھ') return spokenTime(1, 30);
  if (t.trim() === 'dhai' || t.trim() === 'ڈھائی') return spokenTime(2, 30);
  const halfHour = new RegExp(`^half\\s+${hourWord}$`).exec(t.trim());
  if (halfHour) return spokenTime(hourOf(halfHour[1] as string), 30);
  // "saat baj kar tees minute" (7:30) / "saat bajne mein das minute" (6:50).
  const bajKar = new RegExp(`^${hourWord}\\s+(baj\\s+kar|bajne\\s+(?:mein|main))\\s+(\\d{1,2}|paanch|das|pandrah|bees|pachees|tees|paintis|chalees|paintaalees|pachaas|pachpan|پانچ|دس|پندرہ|بیس|پچیس|تیس|پینتیس|چالیس|پینتالیس|پچاس|پچپن)(?:\\s+(?:minutes?|منٹ))?$`).exec(t.trim());
  if (bajKar) {
    const minuteWords: Record<string, number> = {
      paanch: 5, das: 10, pandrah: 15, bees: 20, pachees: 25, tees: 30, paintis: 35,
      chalees: 40, paintaalees: 45, pachaas: 50, pachpan: 55,
      'پانچ': 5, 'دس': 10, 'پندرہ': 15, 'بیس': 20, 'پچیس': 25, 'تیس': 30,
      'پینتیس': 35, 'چالیس': 40, 'پینتالیس': 45, 'پچاس': 50, 'پچپن': 55,
    };
    const minute = minuteWords[bajKar[3] as string] ?? Number(bajKar[3]);
    const hour = hourOf(bajKar[1] as string);
    return (bajKar[2] as string).startsWith('bajne')
      ? spokenTime(hour === 1 ? 12 : hour - 1, 60 - minute)
      : spokenTime(hour, minute);
  }
  const spoken = new RegExp(`^(half|quarter|five|ten|fifteen|twenty|twenty[-\\s]five|5|10|15|20|25)\\s+(past|to)\\s+${hourWord}$`).exec(t.trim());
  if (spoken) {
    const minuteWords: Record<string, number> = {
      half: 30, quarter: 15, five: 5, ten: 10, fifteen: 15, twenty: 20, 'twenty-five': 25, 'twenty five': 25,
    };
    const offset = minuteWords[spoken[1] as string] ?? Number(spoken[1]);
    const hour = hourOf(spoken[3] as string);
    return spoken[2] === 'past'
      ? spokenTime(hour, offset)
      : spokenTime(hour === 1 ? 12 : hour - 1, 60 - offset);
  }
  const hourMinute = new RegExp(`^${hourWord}[\\s-]+(five|ten|fifteen|twenty|twenty[-\\s]five|thirty|thirty[-\\s]five|forty|forty[-\\s]five|fifty|fifty[-\\s]five|paanch|das|pandrah|bees|pachees|tees|paintis|chalees|paintaalees|pachaas|pachpan|پانچ|دس|پندرہ|بیس|پچیس|تیس|پینتیس|چالیس|پینتالیس|پچاس|پچپن)$`).exec(t.trim());
  if (hourMinute) {
    const minuteWords: Record<string, number> = {
      five: 5, ten: 10, fifteen: 15, twenty: 20, 'twenty-five': 25, 'twenty five': 25,
      thirty: 30, 'thirty-five': 35, 'thirty five': 35, forty: 40, 'forty-five': 45, 'forty five': 45,
      fifty: 50, 'fifty-five': 55, 'fifty five': 55,
      paanch: 5, das: 10, pandrah: 15, bees: 20, pachees: 25, tees: 30, paintis: 35,
      chalees: 40, paintaalees: 45, pachaas: 50, pachpan: 55,
      'پانچ': 5, 'دس': 10, 'پندرہ': 15, 'بیس': 20, 'پچیس': 25, 'تیس': 30,
      'پینتیس': 35, 'چالیس': 40, 'پینتالیس': 45, 'پچاس': 50, 'پچپن': 55,
    };
    return spokenTime(hourOf(hourMinute[1] as string), minuteWords[hourMinute[2] as string] as number);
  }
  t = t.replace(/(\d)\s*h\s*(\d)/g, '$1:$2')
    .replace(/\s*(hrs?|hours?|mins?|minutes?|h|m)$/, '').trim();
  const compact = t.replace(/\s+/g, '');
  const m = /^(\d{1,2})(?:[:.;h\-_,](\d{1,2}))?(?::(\d{1,2}))?$/.exec(compact)
    ?? /^(\d{1,2})(\d{2})$/.exec(compact);
  if (!m) return '';
  let h = Number(m[1]);
  const minute = Number(m[2] ?? '0');
  if (minute > 59 || (m[3] !== undefined && Number(m[3]) > 59)) return '';
  if (pm !== null) {
    if (h < 1 || h > 12) return '';
    // "12 raat" / "12:30 night" / "1:30 raat" is after midnight, not noon.
    if ((daypartWord === 'din' || daypartWord === 'دن') && h >= 6 && h <= 11) { /* daytime morning */ }
    else h = pm && (daypartWord === 'raat' || daypartWord === 'night' || daypartWord === 'midnight' || daypartWord === 'رات' || daypartWord.startsWith('isha') || daypartWord === 'عشا') && (h === 12 || h <= 4) ? (h === 12 ? 0 : h)
      : pm ? (h === 12 ? 12 : h + 12) : (h === 12 ? 0 : h);
  } else if (h > 23) return '';
  return `${String(h)}:${String(minute).padStart(2, '0')}`;
};
/** A colour's identity for clash/compare: #111, #111111, rgb(17,17,17),
 *  rgb(17 17 17), hsl(0,0%,7%), hwb(0 0% 0%) and "black" are one colour.
 *  Unknown spellings keep their canonical-id form (stored display spelling
 *  is never rewritten here). */
const NAMED_COLOURS: Record<string, string> = {
  black: '#000000', white: '#FFFFFF', red: '#FF0000', green: '#008000',
  lime: '#00FF00', blue: '#0000FF', yellow: '#FFFF00', orange: '#FFA500',
  purple: '#800080', pink: '#FFC0CB', brown: '#A52A2A', grey: '#808080',
  gray: '#808080', cyan: '#00FFFF', aqua: '#00FFFF', magenta: '#FF00FF',
  fuchsia: '#FF00FF', maroon: '#800000', navy: '#000080', teal: '#008080',
  olive: '#808000', silver: '#C0C0C0', gold: '#FFD700',
  crimson: '#DC143C', coral: '#FF7F50', tomato: '#FF6347', salmon: '#FA8072',
  khaki: '#F0E68C', beige: '#F5F5DC', ivory: '#FFFFF0', lavender: '#E6E6FA',
  violet: '#EE82EE', indigo: '#4B0082', turquoise: '#40E0D0', skyblue: '#87CEEB',
  darkblue: '#00008B', lightblue: '#ADD8E6', royalblue: '#4169E1',
  lightgreen: '#90EE90', darkgreen: '#006400', forestgreen: '#228B22',
  seagreen: '#2E8B57', limegreen: '#32CD32', springgreen: '#00FF7F',
  hotpink: '#FF69B4', deeppink: '#FF1493', lightpink: '#FFB6C1',
  chocolate: '#D2691E', sienna: '#A0522D', peru: '#CD853F', tan: '#D2B48C',
  wheat: '#F5DEB3', snow: '#FFFAFA', azure: '#F0FFFF', plum: '#DDA0DD',
  orchid: '#DA70D6', slateblue: '#6A5ACD', steelblue: '#4682B4',
  dodgerblue: '#1E90FF', deepskyblue: '#00BFFF', cornflowerblue: '#6495ED',
  mediumblue: '#0000CD', midnightblue: '#191970', darkred: '#8B0000',
  firebrick: '#B22222', indianred: '#CD5C5C', lightcoral: '#F08080',
  orangered: '#FF4500', darkorange: '#FF8C00', goldenrod: '#DAA520',
  darkgoldenrod: '#B8860B', palegreen: '#98FB98', yellowgreen: '#9ACD32',
  darkcyan: '#008B8B', lightseagreen: '#20B2AA', mediumturquoise: '#48D1CC',
  darkviolet: '#9400D3', blueviolet: '#8A2BE2', mediumpurple: '#9370DB',
  rebeccapurple: '#663399', darkmagenta: '#8B008B', mediumvioletred: '#C71585',
  palevioletred: '#DB7093', rosybrown: '#BC8F8F', sandybrown: '#F4A460',
  burlywood: '#DEB887', antiquewhite: '#FAEBD7', whitesmoke: '#F5F5F5',
  gainsboro: '#DCDCDC', lightgrey: '#D3D3D3', lightgray: '#D3D3D3',
  darkgrey: '#A9A9A9', darkgray: '#A9A9A9', dimgrey: '#696969', dimgray: '#696969',
  slategrey: '#708090', slategray: '#708090', lightslategrey: '#778899',
  lightslategray: '#778899', darkslategrey: '#2F4F4F', darkslategray: '#2F4F4F',
  aliceblue: '#F0F8FF', aquamarine: '#7FFFD4', bisque: '#FFE4C4',
  blanchedalmond: '#FFEBCD', cadetblue: '#5F9EA0', chartreuse: '#7FFF00',
  darkkhaki: '#BDB76B', darkolivegreen: '#556B2F', darkorchid: '#9932CC',
  darksalmon: '#E9967A', darkseagreen: '#8FBC8F', darkslateblue: '#483D8B',
  darkturquoise: '#00CED1', floralwhite: '#FFFAF0', ghostwhite: '#F8F8FF',
  greenyellow: '#ADFF2F', honeydew: '#F0FFF0', lawngreen: '#7CFC00',
  lemonchiffon: '#FFFACD', lightcyan: '#E0FFFF', lightgoldenrodyellow: '#FAFAD2',
  lightsalmon: '#FFA07A', lightskyblue: '#87CEFA', lightsteelblue: '#B0C4DE',
  lightyellow: '#FFFFE0', linen: '#FAF0E6', mediumaquamarine: '#66CDAA',
  mediumorchid: '#BA55D3', mediumseagreen: '#3CB371', mediumslateblue: '#7B68EE',
  mediumspringgreen: '#00FA9A', mintcream: '#F5FFFA', mistyrose: '#FFE4E1',
  moccasin: '#FFE4B5', navajowhite: '#FFDEAD', oldlace: '#FDF5E6',
  olivedrab: '#6B8E23', palegoldenrod: '#EEE8AA', paleturquoise: '#AFEEEE',
  papayawhip: '#FFEFD5', peachpuff: '#FFDAB9', powderblue: '#B0E0E6',
  saddlebrown: '#8B4513', seashell: '#FFF5EE', thistle: '#D8BFD8',
  navyblue: '#000080', olivegreen: '#808000', snowwhite: '#FFFAFA', jetblack: '#000000',
  // Roman-Urdu and Urdu-script colour names are the same kit colours.
  laal: '#FF0000', lal: '#FF0000', neela: '#0000FF', neeli: '#0000FF',
  hara: '#008000', hari: '#008000', sabz: '#008000', peela: '#FFFF00',
  peeli: '#FFFF00', zard: '#FFFF00', kala: '#000000', kali: '#000000',
  siyah: '#000000', safed: '#FFFFFF', safaid: '#FFFFFF', gulabi: '#FFC0CB',
  narangi: '#FFA500', jamni: '#800080', baingani: '#800080', bhoora: '#A52A2A',
  bhura: '#A52A2A', sunehra: '#FFD700', sunehri: '#FFD700', chaandi: '#C0C0C0',
  chandi: '#C0C0C0', firozi: '#40E0D0', surmai: '#808080', mehroon: '#800000',
  aasmaani: '#87CEEB', asmaani: '#87CEEB', surkh: '#FF0000', 'سرخ': '#FF0000',
  rupahla: '#C0C0C0', rupahli: '#C0C0C0', mehndi: '#556B2F', jamuni: '#800080',
  ferozi: '#40E0D0', aabi: '#ADD8E6', dhani: '#90EE90', kaasni: '#EE82EE',
  anguri: '#93C572', 'سنہری': '#FFD700', 'مہندی': '#556B2F',
  anaabi: '#800000', 'عنابی': '#800000', kafoori: '#F5F5F5',
  gulnaar: '#E0115F', 'گلنار': '#E0115F',
  kesariya: '#FF9933', badami: '#EADDCA', zaitooni: '#808000',
  sharabi: '#722F37', pista: '#93C572', 'زیتونی': '#808000', 'شرابی': '#722F37',
  neelay: '#0000FF', kaalay: '#000000', peelay: '#FFFF00', haray: '#008000',
  neele: '#0000FF', kaale: '#000000', peele: '#FFFF00', hare: '#008000',
  'لال': '#FF0000', 'نیلا': '#0000FF', 'ہرا': '#008000', 'سبز': '#008000',
  'پیلا': '#FFFF00', 'کالا': '#000000', 'سیاہ': '#000000', 'سفید': '#FFFFFF',
  'گلابی': '#FFC0CB', 'نارنجی': '#FFA500', 'جامنی': '#800080', 'بھورا': '#A52A2A',
  'سنہرا': '#FFD700', 'چاندی': '#C0C0C0', 'فیروزی': '#40E0D0', 'سرمئی': '#808080',
  'زرد': '#FFFF00', 'اسمانی': '#87CEEB',
};
export const canonicalColour = (s: string | null | undefined): string => {
  // A colour copied out of CSS ("color: #111111 !important;", quoted or
  // parenthesised) or with a separator in its name ("dark-blue") is that
  // colour; the declaration wrapper carries no identity.
  const unwrapped = typeof s === 'string'
    ? foldIdentity(s).trim().toLowerCase()
      .replace(/^(?:(?:team\s+)?colou?r|rang|رنگ|background(?:-color)?|--[a-z0-9-]+)\s*:\s*/, '')
      .replace(/^(?:gehra|گہرا)\s+(?:laal|lal|لال|سرخ)$/, 'dark red').replace(/^(?:gehra|گہرا)\s+(?:neela|neeli|نیلا)$/, 'dark blue')
      .replace(/^(?:gehra|گہرا)\s+(?:hara|hari|sabz|ہرا|سبز)$/, 'dark green')
      .replace(/^(?:halka|ہلکا)\s+(?:neela|neeli|نیلا)$/, 'light blue').replace(/^(?:halka|ہلکا)\s+(?:hara|hari|sabz|ہرا|سبز)$/, 'light green')
      .replace(/^(?:halka|ہلکا)\s+(?:peela|peeli|پیلا)$/, 'light yellow')
      .replace(/^(?:gehra|گہرا)\s+/, 'dark ').replace(/^(?:halka|ہلکا)\s+/, 'light ')
      .replace(/\s+ہے$/, '').replace(/^(?:rang|رنگ|colou?r)\s+hai\s+/, '').replace(/\s+hai$/, '').replace(/^(?:rang|رنگ|colou?r)\s+/, '').replace(/\s+(?:rang|رنگ)$/, '').replace(/\s+(?:رنگ\s+کی\s+|کی\s+)?(?:کٹ|جرسی|شرٹ|ٹوپی)$/, '')
      .replace(/^(?:wala|wali|walay|والا|والی)\s+/, '').replace(/\s+(?:wala|wali|walay|والا|والی)$/, '')
      .replace(/^(?:kit|jersey|shirt|team|uniform|dress|kapde|kapray|kapdon|pajama|trouser|shorts|cap|topi|jacket|sweater|tracksuit|gloves|helmet|pads|shoes|socks|moze|joote|hoodie|vest|bib|coat|kurta|shalwar|dupatta|chadar|pagri|pagdi|rumaal|rumal|saree|sari|burqa|hijab|waistcoat|shervani|gharara|lehenga|chunri|odhni|blazer|tie|scarf|muffler|dastar|amama|sherwani|angrakha|chunni|lungi|dhoti|pathani)\s+(?:ka\s+rang\s+|ki\s+(?:kit|jersey|shirt|uniform)\s+|ka\s+|ki\s+)?/, '').replace(/^(?:کٹ|جرسی|شرٹ|ٹیم|ٹوپی|دستانے|جوتے|موزے|جیکٹ|کرتا|شلوار|دوپٹہ|چادر|پگڑی|رومال|ساڑی|برقع|حجاب|بلیزر|ٹا(?:ئی|یی)|اسکارف|مفلر|دستار|عمامہ|شیروانی|انگرکھا|چنی|لنگی|دھوتی)\s+(?:کا\s+رنگ\s+|کی\s+)?/, '').replace(/^(?:rang|رنگ)\s+hai\s+/, '').replace(/\s+(?:kit|jersey|shirt|uniform|dress|pajama|trouser|shorts|cap|topi|jacket|sweater|tracksuit|gloves|helmet|pads|shoes|socks|moze|joote|hoodie|vest|bib|coat|kurta|shalwar|dupatta|chadar|pagri|pagdi|rumaal|rumal|saree|sari|burqa|hijab|waistcoat|shervani|gharara|lehenga|chunri|odhni|sherwani|angrakha|chunni|lungi|dhoti|pathani|کٹ|جرسی|شرٹ|ٹوپی|دستانے|جوتے|موزے|جیکٹ|کرتا|شلوار|دوپٹہ|چادر|پگڑی|رومال|ساڑی|برقع|حجاب|بلیزر|ٹا(?:ئی|یی)|اسکارف|مفلر|دستار|عمامہ|شیروانی|انگرکھا|چنی|لنگی|دھوتی)$/, '')
      .replace(/\s+(?:ka|ki|ke)$/, '')
      .replace(/\s+hai$/, '').replace(/^(?:rang|رنگ|colou?r)\s+/, '').replace(/\s+(?:rang|رنگ)$/, '')
      .replace(/\s+(?:wala|wali|walay|والا|والی)$/, '')
      .replace(/\s+(?:rang|رنگ|team|ٹیم)$/, '').replace(/^(?:rang|رنگ|team|ٹیم)\s+/, '')
      .replace(/\s+(?:wala|wali|walay|والا|والی)$/, '').replace(/\s+(?:kit|jersey|shirt|uniform|dress|team|pajama|trouser|shorts|cap|topi|jacket|sweater|tracksuit|gloves|helmet|pads|shoes|socks|moze|joote|hoodie|vest|bib|coat|kurta|shalwar|dupatta|chadar|pagri|pagdi|rumaal|rumal|saree|sari|burqa|hijab|waistcoat|shervani|gharara|lehenga|chunri|odhni|blazer|tie|scarf|muffler|dastar|amama|sherwani|angrakha|chunni|lungi|dhoti|pathani)$/, '').replace(/[\s-]+colou?r$/, '')
      .replace(/^[\u{1f534}\u{1f535}\u{1f7e2}\u{1f7e1}\u{1f7e0}\u{1f7e3}\u{1f7e4}\u26ab\u26aa\u{1fa77}\u{1fa75}\u{1fa76}\u{1f7e5}\u{1f7e6}\u{1f7e7}\u{1f7e8}\u{1f7e9}\u{1f7ea}\u{1f7eb}\u2b1b\u2b1c]\s+/u, '')
      .replace(/\s+[\u{1f534}\u{1f535}\u{1f7e2}\u{1f7e1}\u{1f7e0}\u{1f7e3}\u{1f7e4}\u26ab\u26aa\u{1fa77}\u{1fa75}\u{1fa76}\u{1f7e5}\u{1f7e6}\u{1f7e7}\u{1f7e8}\u{1f7e9}\u{1f7ea}\u{1f7eb}\u2b1b\u2b1c]$/u, '')
      .replace(/\s*!important\s*;?$/, '').replace(/;+$/, '').trim()
      .replace(/^"([^"]*)"$|^'([^']*)'$|^\((.*)\)$|^\[(.*)\]$|^\{(.*)\}$/,
        (_m, a: string, b: string, c: string, d: string, e: string) => (a ?? b ?? c ?? d ?? e ?? '').trim())
    : '';
  const id = canonicalId(unwrapped).replace(/;+$/, '');
  if (id.toLowerCase() === 'transparent') return '#00000000';
  const emojiColour: Record<string, string> = {
    '\u{1f534}': '#FF0000', '\u{1f535}': '#0000FF', '\u{1f7e2}': '#008000',
    '\u{1f7e1}': '#FFFF00', '\u{1f7e0}': '#FFA500', '\u{1f7e3}': '#800080',
    '\u{1f7e4}': '#A52A2A', '\u26ab': '#000000', '\u26aa': '#FFFFFF',
    '\u{1fa77}': '#FFC0CB', '\u{1fa75}': '#ADD8E6', '\u{1fa76}': '#808080',
    // Emoji colour squares are the same kit colours as the circles.
    '\u{1f7e5}': '#FF0000', '\u{1f7e6}': '#0000FF', '\u{1f7e7}': '#FFA500',
    '\u{1f7e8}': '#FFFF00', '\u{1f7e9}': '#008000', '\u{1f7ea}': '#800080',
    '\u{1f7eb}': '#A52A2A', '\u2b1b': '#000000', '\u2b1c': '#FFFFFF',
  };
  if (emojiColour[unwrapped]) return emojiColour[unwrapped] as string;
  const named = NAMED_COLOURS[id.toLowerCase().replace(/[-_]/g, '')];
  if (named) return named;
  const hex = /^(?:#|0x)?([0-9a-f]{3,8})$/i.exec(id);
  if (hex && [3, 4, 6, 8].includes((hex[1] as string).length)) {
    let h = (hex[1] as string).toUpperCase();
    if (h.length <= 4) h = [...h].map((c) => c + c).join('');
    if (h.length === 8 && h.endsWith('00')) return '#00000000';
    if (h.length === 8 && h.endsWith('FF')) h = h.slice(0, 6);
    return `#${h}`;
  }
  // Modern space-separated syntax keeps its boundaries only before
  // canonicalId removes spaces, so parse the folded text directly.
  const raw = unwrapped;
  const toHex = (parts: number[]): string =>
    `#${parts.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`.toUpperCase();
  // Alpha-zero is transparent, not its RGB colour: rgba(255,0,0,0) heals
  // to #00000000. A partial alpha stays ignored for identity (pass 37:
  // rgb(17 17 17 / 50%) is #111111), except a color-mix result, whose
  // blended alpha is the colour it produces.
  const withAlpha = (hex: string, alpha: string | undefined, keepPartial = false): string => {
    if (alpha === undefined) return hex;
    const a = alpha === 'none' ? 0 : alpha.endsWith('%') ? Number(alpha.slice(0, -1)) / 100 : Number(alpha);
    if (!Number.isFinite(a) || a >= 1) return hex;
    if (a <= 0) return '#00000000';
    return keepPartial ? `${hex}${Math.round(a * 255).toString(16).padStart(2, '0')}`.toUpperCase() : hex;
  };
  const rgb = /^rgba?\(\s*(\d+(?:\.\d+)?%?|none)[\s,]+(\d+(?:\.\d+)?%?|none)[\s,]+(\d+(?:\.\d+)?%?|none)(?:\s*[/,]\s*([\d.]+%?|none))?\s*\)$/.exec(raw);
  if (rgb) {
    const part = (v: string) => Math.min(255, v === 'none' ? 0 : v.endsWith('%') ? Math.round(Number(v.slice(0, -1)) * 2.55) : Number(v));
    return withAlpha(toHex([rgb[1], rgb[2], rgb[3]].map((v) => part(v as string))), rgb[4]);
  }
  const hueOf = (v: string, unit: string | undefined): number => {
    const n = Number(v);
    const deg = unit === 'turn' ? n * 360 : unit === 'rad' ? (n * 180) / Math.PI
      : unit === 'grad' ? n * 0.9 : n;
    return (((deg % 360) + 360) % 360) / 360;
  };
  const hslRaw = raw.replace(/\bnone\b/g, '0');
  const hsl = /^hsla?\(\s*([+-]?(?:\d+(?:\.\d+)?|\.\d+))(deg|rad|grad|turn)?[\s,]+(\d+(?:\.\d+)?)%[\s,]+(\d+(?:\.\d+)?)%(?:\s*[/,]\s*([\d.]+%?|none))?\s*\)$/.exec(hslRaw);
  if (hsl) {
    const h = hueOf(hsl[1] as string, hsl[2]);
    const sat = Math.min(100, Number(hsl[3])) / 100;
    const lig = Math.min(100, Number(hsl[4])) / 100;
    const f = (n: number) => {
      const k = (n + h * 12) % 12;
      return lig - sat * Math.min(lig, 1 - lig) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    };
    return withAlpha(toHex([f(0) * 255, f(8) * 255, f(4) * 255]), hsl[5]);
  }
  const hwb = /^hwb\(\s*([+-]?(?:\d+(?:\.\d+)?|\.\d+))(deg|rad|grad|turn)?[\s,]+(\d+(?:\.\d+)?)%[\s,]+(\d+(?:\.\d+)?)%(?:\s*[/,]\s*([\d.]+%?|none))?\s*\)$/.exec(hslRaw);
  if (hwb) {
    const h = hueOf(hwb[1] as string, hwb[2]);
    const white = Math.min(100, Number(hwb[3])) / 100;
    const black = Math.min(100, Number(hwb[4])) / 100;
    if (white + black >= 1) {
      const grey = (white / (white + black)) * 255;
      return withAlpha(toHex([grey, grey, grey]), hwb[5]);
    }
    const f = (n: number) => {
      const k = (n + h * 12) % 12;
      const pure = 0.5 - 0.5 * Math.max(-1, Math.min(k - 3, 9 - k, 1));
      return (pure * (1 - white - black) + white) * 255;
    };
    return withAlpha(toHex([f(0), f(8), f(4)]), hwb[5]);
  }
  const gamma = (v: number): number => {
    const c = Math.max(0, Math.min(1, v <= 0.0031308 ? 12.92 * v : 1.055 * (v ** (1 / 2.4)) - 0.055));
    return c * 255;
  };
  const xyzD65ToHex = (x: number, y: number, z: number): string => toHex([
    gamma(3.2404542 * x - 1.5371385 * y - 0.4985314 * z),
    gamma(-0.9692660 * x + 1.8760108 * y + 0.0415560 * z),
    gamma(0.0556434 * x - 0.2040259 * y + 1.0572252 * z),
  ]);
  const labToHex = (light: number, a: number, b: number): string => {
    const fy = (light + 16) / 116;
    const fx = fy + a / 500;
    const fz = fy - b / 200;
    const inv = (v: number): number => (v ** 3 > 216 / 24389 ? v ** 3 : (116 * v - 16) / (24389 / 27));
    // CIE Lab (D50) -> XYZ D50 -> XYZ D65 -> linear sRGB.
    const x50 = inv(fx) * 0.96422;
    const y50 = inv(fy);
    const z50 = inv(fz) * 0.82521;
    return xyzD65ToHex(
      0.9555766 * x50 - 0.0230393 * y50 + 0.0631636 * z50,
      -0.0282895 * x50 + 1.0099416 * y50 + 0.0210077 * z50,
      0.0122982 * x50 - 0.0204830 * y50 + 1.3299098 * z50,
    );
  };
  const oklabToHex = (light: number, a: number, b: number): string => {
    const l = (light + 0.3963377774 * a + 0.2158037573 * b) ** 3;
    const mm = (light - 0.1055613458 * a - 0.0638541728 * b) ** 3;
    const ss = (light - 0.0894841775 * a - 1.2914855480 * b) ** 3;
    return toHex([
      gamma(4.0767416621 * l - 3.3077115913 * mm + 0.2309699292 * ss),
      gamma(-1.2684380046 * l + 2.6097574011 * mm - 0.3413193965 * ss),
      gamma(-0.0041960863 * l - 0.7034186147 * mm + 1.7076147010 * ss),
    ]);
  };
  const scaledNum = (v: string, scale: number): number =>
    (v === 'none' ? 0 : v.endsWith('%') ? Number(v.slice(0, -1)) / 100 * scale : Number(v));
  const oklab = /^oklab\(\s*([\d.]+%?|none)[\s,]+([+-]?[\d.]+%?|none)[\s,]+([+-]?[\d.]+%?|none)(?:\s*\/\s*([\d.]+%?|none))?\s*\)$/.exec(raw);
  if (oklab) {
    return withAlpha(oklabToHex(scaledNum(oklab[1] as string, 1), scaledNum(oklab[2] as string, 0.4), scaledNum(oklab[3] as string, 0.4)), oklab[4]);
  }
  const oklch = /^oklch\(\s*([\d.]+%?|none)[\s,]+([\d.]+%?|none)[\s,]+([+-]?[\d.]+(?:deg|rad|grad|turn)?|none)(?:\s*\/\s*([\d.]+%?|none))?\s*\)$/.exec(raw);
  if (oklch) {
    const num = (v: string, scale: number): number => (v === 'none' ? 0 : v.endsWith('%') ? Number(v.slice(0, -1)) / 100 * scale : Number(v));
    const light = num(oklch[1] as string, 1);
    const chroma = num(oklch[2] as string, 0.4);
    const hueText = oklch[3] as string;
    const hue = hueText === 'none' ? 0 : hueOf(hueText.replace(/(deg|rad|grad|turn)$/, ''),
      /(deg|rad|grad|turn)$/.exec(hueText)?.[1]) * 2 * Math.PI;
    return withAlpha(oklabToHex(light, chroma * Math.cos(hue), chroma * Math.sin(hue)), oklch[4]);
  }
  const lab = /^lab\(\s*([\d.]+%?|none)[\s,]+([+-]?[\d.]+%?|none)[\s,]+([+-]?[\d.]+%?|none)(?:\s*\/\s*([\d.]+%?|none))?\s*\)$/.exec(raw);
  if (lab) {
    return withAlpha(labToHex(scaledNum(lab[1] as string, 100), scaledNum(lab[2] as string, 125), scaledNum(lab[3] as string, 125)), lab[4]);
  }
  const lch = /^lch\(\s*([\d.]+%?|none)[\s,]+([\d.]+%?|none)[\s,]+([+-]?[\d.]+(?:deg|rad|grad|turn)?|none)(?:\s*\/\s*([\d.]+%?|none))?\s*\)$/.exec(raw);
  if (lch) {
    const chroma = scaledNum(lch[2] as string, 150);
    const hueText = lch[3] as string;
    const hue = hueText === 'none' ? 0 : hueOf(hueText.replace(/(deg|rad|grad|turn)$/, ''),
      /(deg|rad|grad|turn)$/.exec(hueText)?.[1]) * 2 * Math.PI;
    return withAlpha(labToHex(scaledNum(lch[1] as string, 100), chroma * Math.cos(hue), chroma * Math.sin(hue)), lch[4]);
  }
  const colorFn = /^color\(\s*(srgb-linear|xyz-d50|xyz-d65|xyz)\s+([+-]?[\d.]+%?)[\s,]+([+-]?[\d.]+%?)[\s,]+([+-]?[\d.]+%?)(?:\s*\/\s*([\d.]+%?|none))?\s*\)$/.exec(raw);
  if (colorFn) {
    const parts = [colorFn[2], colorFn[3], colorFn[4]].map((v) => scaledNum(v as string, 1));
    if (colorFn[1] === 'srgb-linear') return withAlpha(toHex(parts.map((v) => gamma(v))), colorFn[5]);
    if (colorFn[1] === 'xyz-d50') {
      const [x50, y50, z50] = parts as [number, number, number];
      return withAlpha(xyzD65ToHex(
        0.9555766 * x50 - 0.0230393 * y50 + 0.0631636 * z50,
        -0.0282895 * x50 + 1.0099416 * y50 + 0.0210077 * z50,
        0.0122982 * x50 - 0.0204830 * y50 + 1.3299098 * z50,
      ), colorFn[5]);
    }
    return withAlpha(xyzD65ToHex(parts[0] as number, parts[1] as number, parts[2] as number), colorFn[5]);
  }
  const p3 = /^color\(\s*display-p3\s+([\d.]+%?)[\s,]+([\d.]+%?)[\s,]+([\d.]+%?)(?:\s*\/\s*([\d.]+%?|none))?\s*\)$/.exec(raw);
  if (p3) {
    const lin = (v: string): number => {
      const c = v.endsWith('%') ? Number(v.slice(0, -1)) / 100 : Number(v);
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    const r = lin(p3[1] as string);
    const g = lin(p3[2] as string);
    const b = lin(p3[3] as string);
    const x = 0.4865709486 * r + 0.2656676932 * g + 0.1982172852 * b;
    const y = 0.2289745641 * r + 0.6917385218 * g + 0.0792869141 * b;
    const z = 0.0451133819 * g + 1.0439443689 * b;
    return withAlpha(toHex([
      gamma(3.2404542 * x - 1.5371385 * y - 0.4985314 * z),
      gamma(-0.9692660 * x + 1.8760108 * y + 0.0415560 * z),
      gamma(0.0556434 * x - 0.2040259 * y + 1.0572252 * z),
    ]), p3[4]);
  }
  const srgb = /^color\(\s*srgb\s+([\d.]+%?)[\s,]+([\d.]+%?)[\s,]+([\d.]+%?)(?:\s*\/\s*([\d.]+%?|none))?\s*\)$/.exec(raw);
  if (srgb) {
    const part = (v: string) => (v.endsWith('%') ? Number(v.slice(0, -1)) * 2.55 : Number(v) * 255);
    return withAlpha(toHex([srgb[1], srgb[2], srgb[3]].map((v) => part(v as string))), srgb[4]);
  }
  // The remaining predefined color() spaces (rec2020 / a98-rgb /
  // prophoto-rgb) are the same colours in other primaries.
  const wide = /^color\(\s*(rec2020|a98-rgb|prophoto-rgb)\s+([+-]?[\d.]+%?)[\s,]+([+-]?[\d.]+%?)[\s,]+([+-]?[\d.]+%?)(?:\s*\/\s*([\d.]+%?|none))?\s*\)$/.exec(raw);
  if (wide) {
    const enc = [wide[2], wide[3], wide[4]].map((v) => scaledNum(v as string, 1));
    const lin = enc.map((c) => {
      const sign = c < 0 ? -1 : 1;
      const a = Math.abs(c);
      if (wide[1] === 'rec2020') return sign * (a < 0.081 ? a / 4.5 : ((a + 0.099) / 1.099) ** (1 / 0.45));
      if (wide[1] === 'a98-rgb') return sign * (a ** (563 / 256));
      return sign * (a < 1 / 512 ? a / 16 : a ** 1.8);
    }) as [number, number, number];
    const [r, g, b] = lin;
    if (wide[1] === 'rec2020') {
      return withAlpha(xyzD65ToHex(
        0.6369580483 * r + 0.1446169036 * g + 0.1688809752 * b,
        0.2627002120 * r + 0.6779980715 * g + 0.0593017165 * b,
        0.0280726930 * g + 1.0609850577 * b,
      ), wide[5]);
    }
    if (wide[1] === 'a98-rgb') {
      return withAlpha(xyzD65ToHex(
        0.5766690429 * r + 0.1855582379 * g + 0.1882286462 * b,
        0.2973449753 * r + 0.6273635663 * g + 0.0752914585 * b,
        0.0270313614 * r + 0.0706888525 * g + 0.9913375368 * b,
      ), wide[5]);
    }
    const x50 = 0.7977666449 * r + 0.1351812974 * g + 0.0313477341 * b;
    const y50 = 0.2880748288 * r + 0.7118352342 * g + 0.0000899369 * b;
    const z50 = 0.8251654357 * b;
    return withAlpha(xyzD65ToHex(
      0.9555766 * x50 - 0.0230393 * y50 + 0.0631636 * z50,
      -0.0282895 * x50 + 1.0099416 * y50 + 0.0210077 * z50,
      0.0122982 * x50 - 0.0204830 * y50 + 1.3299098 * z50,
    ), wide[5]);
  }
  // color-mix(in srgb, red 50%, blue) is the blended colour (premultiplied
  // by each side's alpha, percentages normalised like the spec); the other
  // interpolation spaces a copied stylesheet produces (hsl/hwb/lab/lch/
  // oklab/oklch/xyz, with a hue method) blend in that space.
  const mix = /^color-mix\(\s*in\s+(srgb-linear|srgb|hsl|hwb|oklab|oklch|lab|lch|xyz-d50|xyz-d65|xyz)(?:\s+(shorter|longer|increasing|decreasing)\s+hue)?\s*,\s*(.+)\)$/.exec(raw);
  if (mix) {
    const parts: string[] = [];
    let depth = 0;
    let cur = '';
    for (const ch of mix[3] as string) {
      if (ch === '(') depth++;
      if (ch === ')') depth--;
      if (ch === ',' && depth === 0) { parts.push(cur); cur = ''; } else cur += ch;
    }
    parts.push(cur);
    if (parts.length === 2) {
      const side = (text: string): { rgb: [number, number, number]; alpha: number; pct?: number } | null => {
        let t = text.trim();
        let pct: number | undefined;
        const lead = /^([\d.]+)%\s+(.+)$/.exec(t);
        const trail = /^(.+?)\s+([\d.]+)%$/.exec(t);
        if (lead) { pct = Number(lead[1]); t = lead[2] as string; }
        else if (trail) { pct = Number(trail[2]); t = trail[1] as string; }
        const hex = canonicalColour(t);
        const m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(hex);
        if (!m) return null;
        const n = parseInt(m[1] as string, 16);
        return {
          rgb: [(n >> 16) & 255, (n >> 8) & 255, n & 255],
          alpha: m[2] ? parseInt(m[2], 16) / 255 : 1,
          pct,
        };
      };
      const a = side(parts[0] as string);
      const b = side(parts[1] as string);
      if (a && b) {
        let pa = a.pct ?? (b.pct === undefined ? 50 : 100 - b.pct);
        let pb = b.pct ?? 100 - pa;
        const sum = pa + pb;
        if (sum > 0) {
          const alphaScale = sum < 100 ? sum / 100 : 1;
          pa /= sum; pb /= sum;
          const alpha = (pa * a.alpha + pb * b.alpha) * alphaScale;
          if (alpha <= 0) return '#00000000';
          const wa = pa * a.alpha;
          const wb = pb * b.alpha;
          const space = mix[1] as string;
          if (space === 'srgb' || space === 'srgb-linear') {
            const chan = (i: number): number => {
              const ca = (a.rgb[i] as number) / 255;
              const cb = (b.rgb[i] as number) / 255;
              return space === 'srgb-linear'
                ? gamma((wa * (ca <= 0.04045 ? ca / 12.92 : ((ca + 0.055) / 1.055) ** 2.4)
                  + wb * (cb <= 0.04045 ? cb / 12.92 : ((cb + 0.055) / 1.055) ** 2.4)) / (wa + wb))
                : ((wa * ca + wb * cb) / (wa + wb)) * 255;
            };
            return withAlpha(toHex([chan(0), chan(1), chan(2)]), String(alpha), true);
          }
          const lin = (rgb: [number, number, number]): [number, number, number] =>
            rgb.map((v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }) as [number, number, number];
          const xyz65 = (rgb: [number, number, number]): [number, number, number] => {
            const [r, g, bl] = lin(rgb);
            return [0.4123908 * r + 0.35758434 * g + 0.18048079 * bl,
              0.21263901 * r + 0.71516868 * g + 0.07219232 * bl,
              0.01933082 * r + 0.11919478 * g + 0.95053215 * bl];
          };
          const xyz50 = (rgb: [number, number, number]): [number, number, number] => {
            const [x, y, z] = xyz65(rgb);
            return [1.0478112 * x + 0.0228866 * y - 0.050127 * z,
              0.0295424 * x + 0.9904844 * y - 0.0170491 * z,
              -0.0092345 * x + 0.0150436 * y + 0.7521316 * z];
          };
          const labOf = (rgb: [number, number, number]): [number, number, number] => {
            const [x, y, z] = xyz50(rgb);
            const f = (v: number): number => (v > 216 / 24389 ? Math.cbrt(v) : (24389 / 27 * v + 16) / 116);
            const fx = f(x / 0.96422);
            const fy = f(y);
            const fz = f(z / 0.82521);
            return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
          };
          const oklabOf = (rgb: [number, number, number]): [number, number, number] => {
            const [r, g, bl] = lin(rgb);
            const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * bl);
            const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * bl);
            const ss = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * bl);
            return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * ss,
              1.9779984951 * l - 2.428592205 * m + 0.4505937099 * ss,
              0.0259040371 * l + 0.7827717662 * m - 0.808675766 * ss];
          };
          const hslOf = (rgb: [number, number, number]): [number, number, number] => {
            const [r, g, bl] = rgb.map((v) => v / 255) as [number, number, number];
            const max = Math.max(r, g, bl);
            const min = Math.min(r, g, bl);
            const d = max - min;
            let h = 0;
            if (d) h = max === r ? 60 * (((g - bl) / d) % 6) : max === g ? 60 * ((bl - r) / d + 2) : 60 * ((r - g) / d + 4);
            const light = (max + min) / 2;
            return [((h % 360) + 360) % 360, d ? d / (1 - Math.abs(2 * light - 1)) : 0, light];
          };
          const vector = (rgb: [number, number, number]): [number, number, number] => {
            if (space === 'hsl') return hslOf(rgb);
            if (space === 'hwb') {
              const [h] = hslOf(rgb);
              const vals = rgb.map((v) => v / 255);
              return [h, Math.min(...vals), 1 - Math.max(...vals)];
            }
            if (space === 'lab' || space === 'lch') {
              const [light, aa, bb] = labOf(rgb);
              return space === 'lab' ? [light, aa, bb]
                : [light, Math.hypot(aa, bb), ((Math.atan2(bb, aa) * 180) / Math.PI + 360) % 360];
            }
            if (space === 'oklab' || space === 'oklch') {
              const [light, aa, bb] = oklabOf(rgb);
              return space === 'oklab' ? [light, aa, bb]
                : [light, Math.hypot(aa, bb), ((Math.atan2(bb, aa) * 180) / Math.PI + 360) % 360];
            }
            return space === 'xyz-d50' ? xyz50(rgb) : xyz65(rgb);
          };
          const va: number[] = vector(a.rgb);
          const vb: number[] = vector(b.rgb);
          const hueIndex = space === 'hsl' || space === 'hwb' ? 0 : space === 'lch' || space === 'oklch' ? 2 : -1;
          if (hueIndex >= 0) {
            const method = mix[2] ?? 'shorter';
            let diff = (vb[hueIndex] as number) - (va[hueIndex] as number);
            if (method === 'shorter') diff = ((diff + 540) % 360) - 180;
            else if (method === 'longer') diff += diff > 0 && diff < 180 ? -360 : diff < 0 && diff > -180 ? 360 : 0;
            else if (method === 'increasing') diff = ((diff % 360) + 360) % 360;
            else diff = -(((va[hueIndex] as number) - (vb[hueIndex] as number)) % 360 + 360) % 360;
            vb[hueIndex] = (va[hueIndex] as number) + diff;
          }
          const mixed = va.map((v, i) => (wa * v + wb * (vb[i] as number)) / (wa + wb)) as [number, number, number];
          let hex: string;
          if (space === 'hsl') {
            const h = (((mixed[0] % 360) + 360) % 360) / 360;
            const f = (n: number) => {
              const k = (n + h * 12) % 12;
              return (mixed[2] - mixed[1] * Math.min(mixed[2], 1 - mixed[2]) * Math.max(-1, Math.min(k - 3, 9 - k, 1))) * 255;
            };
            hex = toHex([f(0), f(8), f(4)]);
          } else if (space === 'hwb') {
            const h = (((mixed[0] % 360) + 360) % 360) / 360;
            const white = mixed[1];
            const black = mixed[2];
            if (white + black >= 1) {
              const grey = (white / (white + black)) * 255;
              hex = toHex([grey, grey, grey]);
            } else {
              const f = (n: number) => {
                const k = (n + h * 12) % 12;
                const pure = 0.5 - 0.5 * Math.max(-1, Math.min(k - 3, 9 - k, 1));
                return (pure * (1 - white - black) + white) * 255;
              };
              hex = toHex([f(0), f(8), f(4)]);
            }
          } else if (space === 'lab') hex = labToHex(mixed[0], mixed[1], mixed[2]);
          else if (space === 'lch') {
            const rad = (mixed[2] * Math.PI) / 180;
            hex = labToHex(mixed[0], mixed[1] * Math.cos(rad), mixed[1] * Math.sin(rad));
          } else if (space === 'oklab') hex = oklabToHex(mixed[0], mixed[1], mixed[2]);
          else if (space === 'oklch') {
            const rad = (mixed[2] * Math.PI) / 180;
            hex = oklabToHex(mixed[0], mixed[1] * Math.cos(rad), mixed[1] * Math.sin(rad));
          } else if (space === 'xyz-d50') {
            hex = xyzD65ToHex(
              0.9555766 * mixed[0] - 0.0230393 * mixed[1] + 0.0631636 * mixed[2],
              -0.0282895 * mixed[0] + 1.0099416 * mixed[1] + 0.0210077 * mixed[2],
              0.0122982 * mixed[0] - 0.020483 * mixed[1] + 1.3299098 * mixed[2],
            );
          } else hex = xyzD65ToHex(mixed[0], mixed[1], mixed[2]);
          return withAlpha(hex, String(alpha), true);
        }
      }
    }
  }
  // A labelled copy ("Team: blue") is that colour when the value is one.
  const labelledColour = /^[^:]{2,30}:\s*(.+)$/.exec(unwrapped);
  if (labelledColour) {
    const inner = canonicalColour(labelledColour[1] as string);
    if (inner.startsWith('#')) return inner;
  }
  return id;
};
/** A colour as it may be stored/rendered: a recognised spelling ("dark-blue",
 *  "rgb(17,17,17)", "color: #111") heals to its hex, a plain hex keeps its
 *  written case, and an unknown name keeps its canonical-id form. */
export const healColour = (s: string | null | undefined): string => {
  const id = canonicalId(s);
  if (/^#[0-9a-f]{3,8}$/i.test(id)) return id;
  const colour = canonicalColour(s);
  return colour.startsWith('#') ? colour : id;
};
/** A number stored/typed as text — Urdu digits, "1,000", "1 000", "1.5",
 *  "1,5", "+4", "(4)", "4-", "1st", "ten", "½" — is the same number.
 *  NaN when it is not a number at all. */
const NUMBER_WORDS: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7,
  eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13,
  fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18,
  nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60,
  seventy: 70, eighty: 80, ninety: 90,
  pair: 2, couple: 2, trio: 3, quartet: 4, quintet: 5, sextet: 6,
  septet: 7, octet: 8,
  first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6,
  seventh: 7, eighth: 8, ninth: 9, tenth: 10, eleventh: 11, twelfth: 12,
  // Roman-Urdu and Urdu-script number words are the same count.
  ek: 1, do: 2, teen: 3, chaar: 4, char: 4, paanch: 5, panch: 5, chhe: 6,
  chhay: 6, saat: 7, aath: 8, nau: 9, das: 10, dus: 10, gyarah: 11,
  gyara: 11, barah: 12, baarah: 12, terah: 13, tera: 13, chaudah: 14,
  chodah: 14, pandrah: 15, pandra: 15, solah: 16, sola: 16, satrah: 17,
  satra: 17, atharah: 18, athara: 18, unnees: 19, unnis: 19, bees: 20,
  ikkis: 21, bais: 22, teis: 23, chaubees: 24, pachees: 25, chhabbees: 26, chhabis: 26, chhabees: 26,
  sattais: 27, atthais: 28, untees: 29, tees: 30, iktees: 31, battees: 32,
  taintees: 33, chauntees: 34, paintis: 35, chhattees: 36, saintees: 37,
  adtees: 38, untaalees: 39, chalees: 40, iktaalees: 41, bayaalees: 42,
  taintaalees: 43, chavaalees: 44, paintaalees: 45, chhiyaalees: 46,
  saintaalees: 47, adtaalees: 48, unchaas: 49, pachaas: 50, pachas: 50,
  ikyavan: 51, baavan: 52, tirpan: 53, chauvan: 54, pachpan: 55,
  chhappan: 56, sattaavan: 57, atthaavan: 58, unsath: 59, saath: 60,
  iksath: 61, baasath: 62, tirsath: 63, chausath: 64, painsath: 65,
  chhiyaasath: 66, sarsath: 67, adsath: 68, unhattar: 69, sattar: 70,
  ikhattar: 71, bahattar: 72, tihattar: 73, chauhattar: 74, pachhattar: 75,
  chhihattar: 76, sathattar: 77, athhattar: 78, unnaasi: 79, assi: 80,
  ikyaasi: 81, bayaasi: 82, tiraasi: 83, chauraasi: 84, pachaasi: 85,
  chhiyaasi: 86, sataasi: 87, athaasi: 88, nawaasi: 89, nabbe: 90,
  ikyaanve: 91, baanve: 92, tiraanve: 93, chauraanve: 94, pachaanve: 95,
  chhiyaanve: 96, sataanve: 97, athaanve: 98, ninyaanve: 99,
  aadha: 0.5, aadhi: 0.5, dedh: 1.5, derh: 1.5, dhai: 2.5, pauna: 0.75, paune: 0.75, poune: 0.75, ninyanve: 99, ninanve: 99,
  sawa: 1.25,
  'ایک': 1, 'دو': 2, 'تین': 3, 'چار': 4, 'پانچ': 5, 'چھ': 6, 'سات': 7,
  'اٹھ': 8, 'نو': 9, 'دس': 10, 'گیارہ': 11, 'بارہ': 12, 'بیس': 20,
  'تیس': 30, 'چالیس': 40, 'پچاس': 50, 'ساٹھ': 60, 'ستر': 70, 'اسی': 80,
  'نوے': 90, 'سو': 100, 'اکیس': 21, 'بائیس': 22, 'تئیس': 23, 'چوبیس': 24,
  'پچیس': 25, 'چھبیس': 26, 'ستائیس': 27, 'اٹھائیس': 28, 'انتیس': 29,
  'اکتیس': 31, 'بتیس': 32, 'تینتیس': 33, 'چونتیس': 34, 'پینتیس': 35,
  'پینتالیس': 45, 'پچپن': 55, 'آدھا': 0.5, 'ادھا': 0.5, 'ڈیڑھ': 1.5,
  'ڈھائی': 2.5, 'ڈھایی': 2.5, 'پونا': 0.75, 'سوا': 1.25,
};
const wordNumber = (t: string): number => {
  let words = t.toLowerCase().replace(/-/g, ' ').split(/\s+/).filter((w) => w && w !== 'and');
  // "dozen and a half" / "one and a half" carries its half at the end.
  let trailingHalf = 0;
  if (words.length > 1 && words[words.length - 1] === 'half') {
    trailingHalf = 0.5;
    words = words.slice(0, -1);
    if (words[words.length - 1] === 'a') words = words.slice(0, -1);
  }
  if (!words.length || words.length > 5) return NaN;
  if (words.length === 1 && words[0] === 'half') return 0.5;
  if (words.length === 1 && words[0] === 'quarter') return 0.25;
  let total = 0;
  let current = 0;
  let seen = false;
  for (let i = 0; i < words.length; i++) {
    const w = words[i] as string;
    if ((w === 'a' || w === 'an') && ['hundred', 'thousand', 'dozen', 'score', 'gross', 'pair', 'couple', 'trio', 'quartet', 'quintet', 'sextet', 'septet', 'octet'].includes(words[i + 1] ?? '')) continue;
    if ((w === 'half' || w === 'quarter' || w === 'aadha' || w === 'aadhi') && (['dozen', 'darjan', 'درجن', 'score', 'gross', 'hundred', 'sau', 'سو', 'thousand', 'hazaar', 'hazar', 'ہزار'].includes(words[i + 1] ?? '') || (words[i + 1] === 'a' && ['dozen', 'darjan', 'score', 'gross', 'hundred', 'thousand'].includes(words[i + 2] ?? '')))) {
      const scaleWord = words[i + 1] === 'a' ? words[i + 2] : words[i + 1];
      const scale = scaleWord === 'hundred' || scaleWord === 'sau' || scaleWord === 'سو' ? 100
        : scaleWord === 'thousand' || scaleWord === 'hazaar' || scaleWord === 'hazar' || scaleWord === 'ہزار' ? 1000
        : scaleWord === 'gross' ? 144 : scaleWord === 'score' ? 20 : 12;
      current += (w === 'quarter' ? 0.25 : 0.5) * scale;
      seen = true;
      i += words[i + 1] === 'a' ? 2 : 1;
      continue;
    }
    // Roman-Urdu fraction prefixes: "saade teen" 3.5, "sawa do" 2.25,
    // "paune teen" 2.75 (and their Urdu-script spellings).
    if (['saade', 'sade', 'sadhe', 'sawa', 'sava', 'paune', 'poune', 'ساڑھے', 'سوا', 'پونے'].includes(w)
      && ['sau', 'سو', 'hundred', 'hazaar', 'hazar', 'ہزار', 'thousand', 'lakh', 'لاکھ', 'crore', 'karor', 'کروڑ', 'dozen', 'darjan', 'درجن'].includes(words[i + 1] ?? '')) {
      // "sawa sau" / "سوا سو" is 125: the fraction multiplies the scale,
      // it is not added to the scale word's own value (100.25).
      current += w === 'paune' || w === 'poune' || w === 'پونے' ? 0.75
        : w === 'sawa' || w === 'sava' || w === 'سوا' ? 1.25 : 1.5;
      seen = true;
      continue;
    }
    if (['saade', 'sade', 'sadhe', 'sawa', 'sava', 'paune', 'poune', 'ساڑھے', 'سوا', 'پونے'].includes(w)
      && NUMBER_WORDS[words[i + 1] ?? ''] !== undefined) {
      const base = NUMBER_WORDS[words[i + 1] as string] as number;
      current += w === 'paune' || w === 'poune' || w === 'پونے' ? base - 0.25
        : w === 'sawa' || w === 'sava' || w === 'سوا' ? base + 0.25 : base + 0.5;
      seen = true;
      i++;
      continue;
    }
    if (w === 'hundred' || w === 'sau' || w === 'سو') { current = (current || 1) * 100; seen = true; continue; }
    if (w === 'dozen' || w === 'darjan' || w === 'درجن') { current = (current || 1) * 12; seen = true; continue; }
    // A score is twenty ("a score overs"); the label strip above only
    // eats a leading "score" when a count follows it as a label.
    if (w === 'score') { current = (current || 1) * 20; seen = true; continue; }
    // A gross is twelve dozen ("two gross"); a baker's dozen is handled
    // in canonicalNumber, where its apostrophe still stands (pass 51D).
    if (w === 'gross') { current = (current || 1) * 144; seen = true; continue; }
    if (w === 'hazar' || w === 'hazaar' || w === 'ہزار') { total += (current || 1) * 1000; current = 0; seen = true; continue; }
    if (w === 'lakh' || w === 'lac' || w === 'لاکھ') { total += (current || 1) * 100_000; current = 0; seen = true; continue; }
    if (w === 'crore' || w === 'karor' || w === 'کروڑ') { total += (current || 1) * 10_000_000; current = 0; seen = true; continue; }
    if (w === 'thousand') { total += (current || 1) * 1000; current = 0; seen = true; continue; }
    const n = NUMBER_WORDS[w];
    if (n === undefined) return NaN;
    current += n;
    seen = true;
  }
  return seen ? total + current + trailingHalf : NaN;
};
const romanValue = (t: string): number => {
  if (!/^M{0,4}(CM|CD|D?C{0,3})(XC|XL|L?X{0,3})(IX|IV|V?I{0,3})$/.test(t) || !t) return NaN;
  const vals: Record<string, number> = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 };
  let total = 0;
  for (let i = 0; i < t.length; i++) {
    const cur = vals[t[i] as string] as number;
    const next = vals[t[i + 1] as string] ?? 0;
    total += cur < next ? -cur : cur;
  }
  return total;
};
export const canonicalNumber = (v: unknown): number => {
  if (typeof v === 'number') return v;
  if (typeof v !== 'string') return NaN;
  // A mixed vulgar fraction ("1½", "1 1/2") is read before folding, which
  // would spell ½ out as "1/2" and turn "1½" into 11/2.
  const vulgar: Record<string, number> = {
    '½': 0.5, '¼': 0.25, '¾': 0.75, '⅓': 1 / 3, '⅔': 2 / 3,
    '⅛': 0.125, '⅜': 0.375, '⅝': 0.625, '⅞': 0.875,
  };
  const mixedVulgar = /^([+-]?\d+)\s*([½¼¾⅓⅔⅛⅜⅝⅞])$/.exec(v.trim());
  if (mixedVulgar) {
    const whole = Number(mixedVulgar[1]);
    return whole + Math.sign(whole || 1) * (vulgar[mixedVulgar[2] as string] as number);
  }
  let t = foldIdentity(v).trim()
    .replace(/^(?:rs\.?|pkr|rupees?|[$£€])\s*/i, '')
    .replace(/\s*(?:\/-|rupees?)$/i, '').replace(/(\d)\s*(?:rs\.?|pkr)$/i, '$1')
    .replace(/\s+(?:اوور|اوورز|رن|رنز)$/, '')
    .replace(/^(?:overs?|runs?|balls?|wickets?|total|target|players?|teams?)\s*(?:[:=]\s*|\s+)/i, '')
    .replace(/^score\s*(?:[:=]\s*|\s+(?=\d))/i, '')
    .replace(/^match\s+/i, '')
    .replace(/\s+(?:ka|ki)(?:\s+match)?$/i, '')
    .replace(/\s+total$/i, '')
    .replace(/\s+(?:ke|kay)\s+(?:qareeb|kareeb)$/i, '')
    .replace(/^(?:(?:approx\.?|about|around|lagbhag|takreeban|qareeb|kareeb)\s+|~\s*)/i, '')
    .replace(/^[[{"']+|[\]}"'.!,;]+$/g, '').trim()
    .replace(/[\s-]*match$/i, '').trim()
    .replace(/[\s-]*(%|percent|overs?|ov|runs?|balls?|wickets?|km\/h|kmph|kph|kmh)\.?$/i, '').trim();
  const kilo = /^([+-]?[\d.]+)\s*k\+?$/i.exec(t);
  if (kilo) return Number(kilo[1]) * 1000;
  const scaled = /^([+-]?[\d.]+)\s+(hazar|hazaar|lakh|lac|crore|karor|thousand|hundred|sau|dozen|darjan|million)$/i.exec(t);
  if (scaled) {
    const word = (scaled[2] as string).toLowerCase();
    const scale = word === 'crore' || word === 'karor' ? 10_000_000
      : word === 'lakh' || word === 'lac' ? 100_000
        : word === 'million' ? 1_000_000
          : word === 'hundred' || word === 'sau' ? 100 : word === 'dozen' || word === 'darjan' ? 12 : 1000;
    return Number(scaled[1]) * scale;
  }
  if (/^[+-]?[\d.]+\+$/.test(t)) t = t.slice(0, -1);
  const spokenDecimal = /^(.+?)\s+(?:point|اعشاریہ|پوائنٹ|پواینٹ)\s+(.+)$/i.exec(t);
  if (spokenDecimal && !/point|اعشاریہ|پوائنٹ|پواینٹ/i.test(spokenDecimal[1] as string)) {
    const whole = canonicalNumber(spokenDecimal[1] as string);
    const digitWords: Record<string, string> = {
      zero: '0', sifar: '0', ek: '1', do: '2', teen: '3', chaar: '4', paanch: '5',
      chhe: '6', saat: '7', aath: '8', nau: '9', one: '1', two: '2', three: '3',
      four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9',
      'صفر': '0', 'ایک': '1', 'دو': '2', 'تین': '3', 'چار': '4', 'پانچ': '5',
      'چھ': '6', 'سات': '7', 'اٹھ': '8', 'نو': '9',
    };
    const fracWords = (spokenDecimal[2] as string).trim().split(/\s+/);
    const frac = fracWords.map((w) => digitWords[w.toLowerCase()] ?? (/^\d$/.test(w) ? w : '')).join('');
    if (Number.isFinite(whole) && frac.length === fracWords.length && frac) {
      return Number(`${String(whole)}.${frac}`);
    }
    return NaN;
  }
  // "do aur aadha" / "two and a quarter" carries its fraction after
  // aur/and (sawa there is the quarter, not 1.25 on its own).
  const aurFrac = /^(.+?)\s+(?:aur|and|اور)\s+(aadha|aadhi|pauna|paune|sawa|half|a quarter|quarter|three quarters|آدھا|ادھا|پونا|سوا)$/i.exec(t);
  if (aurFrac) {
    const whole = canonicalNumber(aurFrac[1] as string);
    const fracWord = (aurFrac[2] as string).toLowerCase();
    const frac = fracWord === 'three quarters' || fracWord === 'pauna' || fracWord === 'paune' || fracWord === 'پونا' ? 0.75
      : fracWord === 'sawa' || fracWord === 'سوا' || fracWord.endsWith('quarter') ? 0.25 : 0.5;
    if (Number.isFinite(whole)) return whole + frac;
  }
  // A Roman-numeral count ("XX overs") is that number.
  if (/^[IVXLCDM]{2,}$/.test(t)) {
    const roman = romanValue(t);
    if (Number.isFinite(roman)) return roman;
  }
  const collectiveOf = /^(?:a\s+)?(pair|couple|trio|quartet|quintet|sextet)\s+of(?:\s+overs?)?$/i.exec(t);
  if (collectiveOf) return canonicalNumber(collectiveOf[1] as string);
  const bakers = /^(?:(.+?)\s+)?baker'?s\s+dozen(?:\s+overs?)?$/i.exec(t);
  if (bakers) {
    const mult = bakers[1] ? canonicalNumber(bakers[1] as string) : 1;
    if (Number.isFinite(mult)) return mult * 13;
  }
  const word = wordNumber(t);
  if (Number.isFinite(word)) return word;
  t = t.replace(/^([+-]?\d+)\s*(st|nd|rd|th)$/i, '$1');
  const mixed = /^([+-]?\d+)\s+(\d+)\/(\d+)$/.exec(t);
  if (mixed) {
    const den = Number(mixed[3]);
    if (!den) return NaN;
    const whole = Number(mixed[1]);
    return whole + Math.sign(whole || 1) * (Number(mixed[2]) / den);
  }
  const fraction = /^([+-]?\d+)\/(\d+)$/.exec(t);
  if (fraction) {
    const den = Number(fraction[2]);
    return den ? Number(fraction[1]) / den : NaN;
  }
  if (/^\(.+\)$/.test(t)) t = `-${t.slice(1, -1)}`;
  if (/^\d+(\.\d+)?-$/.test(t)) t = `-${t.slice(0, -1)}`;
  // Grouped thousands: "1 000", "1_000", "1'000"; a lone comma before 1-2
  // digits is a decimal comma ("1,5"), before 3 digits a group ("1,500").
  if (/^[+-]?\d{1,3}([ _']\d{3})+([.,]\d+)?$/.test(t)) t = t.replace(/[ _']/g, '');
  if (/^[+-]?\d{1,3}(\.\d{2,3}){2,}$/.test(t)) t = t.replace(/\./g, '');
  if (/^[+-]?\d+,\d{1,2}$/.test(t)) t = t.replace(',', '.');
  else if (/^[+-]?\d{1,3}(\.\d{3})+,\d+$/.test(t)) t = t.replace(/\./g, '').replace(',', '.');
  else t = t.replace(/,/g, '');
  if (/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(t)) return Number(t);
  // A labelled copy ("Target: 180", "Overs: das") is that number.
  const labelled = /^[^\d:=]{2,30}[:=]\s*(.+)$/.exec(t);
  return labelled ? canonicalNumber(labelled[1] as string) : NaN;
};
/** A stored stamp as epoch ms, epoch seconds, numeric text, an ISO
 *  date/datetime ("2026-12-20", "2026-12-20T17:30:00.000Z") or a
 *  day-first/text date ("20/12/2026", "20 Dec 2026") from a hand-edited
 *  backup. NaN when it is none of those. A value in the seconds range for
 *  2000-2100 is seconds: as ms it would be January 1970, never a real
 *  stored stamp; small test/legacy values stay ms. */
export const canonicalStamp = (v: unknown): number => {
  // A compact "20261220" date text is that day, not a 1970 ms count; the
  // compact datetime "20261220T193000" (or "_1930" / "T19:30") is that evening.
  if (typeof v === 'string' && /^(?:19|20)\d{6}(?:[T _-]\d{2}:?\d{2}(?::?\d{2})?)?$/.test(foldIdentity(v).trim())) {
    const t = foldIdentity(v).trim().replace(/:/g, '');
    const hour = t.length > 8 ? Number(t.slice(9, 11)) : 0;
    const minute = t.length > 8 ? Number(t.slice(11, 13)) : 0;
    const second = t.length > 13 ? Number(t.slice(13, 15)) : 0;
    if (hour > 23 || minute > 59 || second > 59) return NaN;
    const date = new Date(Number(t.slice(0, 4)), Number(t.slice(4, 6)) - 1, Number(t.slice(6, 8)), hour, minute, second);
    return date.getFullYear() === Number(t.slice(0, 4)) && date.getMonth() === Number(t.slice(4, 6)) - 1
      && date.getDate() === Number(t.slice(6, 8)) ? date.getTime() : NaN;
  }
  // A dotted dd.mm.yy date is that day, not the thousands-grouped
  // number canonicalNumber reads it as (201226) (pass 50D).
  const n = typeof v === 'string' && /^\d{1,2}\.\d{1,2}\.\d{2}$/.test(v.trim())
    ? NaN : canonicalNumber(v);
  if (Number.isFinite(n)) {
    if (n >= 946_684_800 && n < 4_102_444_800) return n * 1000;
    // A microsecond epoch (some exports) is the same instant in ms.
    if (n >= 946_684_800_000_000 && n < 4_102_444_800_000_000) return Math.floor(n / 1000);
    if (n >= 946_684_800_000_000_000 && n < 4_102_444_800_000_000_000) {
      // A millisecond converted to nanoseconds can round just below the
      // integer boundary in JS. Only snap exact round-trips.
      const ms = Math.round(n / 1_000_000);
      return ms * 1_000_000 === n ? ms : Math.floor(n / 1_000_000);
    }
    return n;
  }
  if (typeof v !== 'string') return NaN;
  // A labelled copy ("Date: 20 Dec 2026", Urdu label) is that day.
  const labelledStamp = /^[^\d:]{2,30}:\s*(.+)$/.exec(foldIdentity(v).trim());
  if (labelledStamp && Number.isFinite(canonicalStamp(labelledStamp[1] as string))) {
    return canonicalStamp(labelledStamp[1] as string);
  }
  // Roman-numeral day/year tokens ("XX Dec MMXXVI") are those numbers;
  // converted first, before the vi-ordinal strip below eats the VI.
  let t = foldIdentity(v).trim().replace(/\b[IVXLCDM]{2,}\b/g, (tok) => {
    const roman = romanValue(tok);
    return Number.isFinite(roman) ? String(roman) : tok;
  })
    // A bare date label ("تاریخ 20 دسمبر 2026"), a Roman-Urdu weekday
    // ("jumma 20 disambar 2026") and the postposition ko ("20 Dec 2026
    // ko") are spelling around that day.
    .replace(/^(?:تاریخ|tareekh|date)\s+/i, '')
    .replace(/^(?:mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)(?:day)?\.?[,\s]+/i, '')
    .replace(/^\(?(?:jumma|juma|peer|mangal|budh|jumerat|hafta|itwaar|itwar)\)?(?:\s+ko)?[,\s]+/i, '')
    .replace(/^\(?(?:mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)(?:day)?\)?[,\s]+/i, '')
    .replace(/^(?:shaam|sham|subah|dopahar|raat|morning|afternoon|evening|night)(?:\s+ko)?[,\s]+/i, '')
    .replace(/^(?:جمعہ|پیر|منگل|بدھ|جمعرات|ہفتہ|اتوار)(?:\s+کو)?[,\s]+/, '')
    .replace(/[,\s]+\((?:mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)(?:day)?\)$/i, '')
    .replace(/\s+(?:mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)(?:day)?$/i, '')
    .replace(/\s+\(?(?:jumma|juma|peer|mangal|budh|jumerat|hafta|itwaar|itwar)\)?(?:\s+ko)?$/i, '')
    .replace(/\s+(?:جمعہ|پیر|منگل|بدھ|جمعرات|ہفتہ|اتوار)(?:\s+کو)?$/, '')
    .replace(/\b(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b[,\s]*/i, ' ')
    .replace(/\s+(?:ko|کو)(?=\s|$)/gi, ' ')
    .replace(/(^|\s)(?:san|سن)(?:\s+|\s*-\s*)(?=\d|do\s+hazaar)/gi, '$1')
    .replace(/\b(\d{1,2})(?:vi|vin|wa|wan)\b/gi, '$1')
    .replace(/\b([a-z]+?)(?:vi|vin)\b/gi, '$1')
    .replace(/(^|\s)(?:tareekh|تاریخ)(?=\s|$)/gi, '$1')
    .replace(/^(?:the\s+)?(\d{1,2})(?:st|nd|rd|th)\s+(?:day\s+)?of\s+/i, '$1 ')
    .replace(/\bthe\s+(\d{1,2})(?:st|nd|rd|th)\b/i, '$1')
    .replace(/\s+(?:AD|CE)\.?$/i, '')
    .replace(/^(\d{1,2})\.(\d{1,2})\.(\d{2})$/, '$1/$2/$3')
    .replace(/\s+'(\d{2})\b/g, ' $1')
    .replace(/\s+/g, ' ').trim();
  // A dotted month-name copy ("20.Dec.2026", "Dec.20.2026",
  // "2026.Dec.20") is that day; the dots are separators, not decimals
  // (pass 51D). Numeric dotted dates keep their own reading above.
  const dottedMonth = /^((?:\d{1,2}|\d{4}|[A-Za-z\u0600-\u06ff]+)\.(?:\d{1,2}|[A-Za-z\u0600-\u06ff]+)\.(?:\d{1,2}|\d{4}))(?:[T ,]+(.+))?$/.exec(t);
  if (dottedMonth && /[A-Za-z\u0600-\u06ff]/.test(dottedMonth[1] as string)) {
    t = (dottedMonth[1] as string).replace(/\./g, ' ')
      + (dottedMonth[2] ? ` ${dottedMonth[2] as string}` : '');
  }
  // A time-first copy ("7:30 pm, 20 Dec 2026") is that day at that time.
  const timeFirst = /^(.+?),\s+(.+)$/.exec(t);
  if (timeFirst && canonicalTime(timeFirst[1] as string)) {
    const day = canonicalStamp(timeFirst[2] as string);
    if (Number.isFinite(day)) {
      const [h, mi] = canonicalTime(timeFirst[1] as string).split(':').map(Number) as [number, number];
      const date = new Date(day);
      date.setHours(h, mi, 0, 0);
      return date.getTime();
    }
  }
  if (/^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/.test(t)) {
    const parsed = Date.parse(t.includes('T') || t.includes(' ') ? t.replace(' ', 'T') : `${t}T00:00:00`);
    return Number.isFinite(parsed) ? parsed : NaN;
  }
  const isoDayTime = /^(\d{4})-(\d{2})-(\d{2})[T ](.+)$/.exec(t);
  const months: Record<string, number> = {
    jan: 0, january: 0, feb: 1, february: 1, mar: 2, march: 2, apr: 3,
    april: 3, may: 4, jun: 5, june: 5, jul: 6, july: 6, aug: 7, august: 7,
    sep: 8, sept: 8, september: 8, oct: 9, october: 9, nov: 10,
    november: 10, dec: 11, december: 11,
    'جنوری': 0, 'فروری': 1, 'مارچ': 2, 'اپریل': 3, 'مئی': 4, 'جون': 5,
    'جولائی': 6, 'اگست': 7, 'ستمبر': 8, 'اکتوبر': 9, 'نومبر': 10, 'دسمبر': 11,
    // Roman-Urdu month spellings from a hand-edited backup.
    janvari: 0, janwari: 0, farvari: 1, farwari: 1, aprail: 3, mai: 4,
    joon: 5, julai: 6, agast: 7, sitambar: 8, aktubar: 9, navambar: 10,
    disambar: 11, decembar: 11,
  };
  const build = (y: number, mo: number, d: number, timeText?: string): number => {
    // A daypart-only qualifier ("20 Dec 2026 shaam ko" / "evening") names
    // that day; the hour is unknown, not a different day.
    const time = timeText
      ? canonicalTime(timeText)
        || (/^(?:subah|dopahar|din|shaam|sham|raat|morning|afternoon|evening|night)(?:\s+ko)?$/i.test(timeText.trim()) ? '0:00' : '')
      : '0:00';
    if (!time) return NaN;
    const [h, mi] = time.split(':').map(Number) as [number, number];
    const date = new Date(y, mo, d, h, mi);
    // Reject rollovers ("31/02/2026") instead of silently moving the day.
    return date.getFullYear() === y && date.getMonth() === mo && date.getDate() === d
      ? date.getTime() : NaN;
  };
  if (isoDayTime) {
    return build(Number(isoDayTime[1]), Number(isoDayTime[2]) - 1, Number(isoDayTime[3]), isoDayTime[4]);
  }
  const numeric = /^(\d{4})[/.](\d{1,2})[/.](\d{1,2})(?:[T ,]+(.+))?$/.exec(t)
    ?? /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})(?:[T ,]+(.+))?$/.exec(t);
  if (numeric) {
    const yearFirst = (numeric[1] as string).length === 4;
    const yearRaw = Number(yearFirst ? numeric[1] : numeric[3]);
    const year = yearRaw < 100 ? 2000 + yearRaw : yearRaw;
    if (yearFirst) return build(year, Number(numeric[2]) - 1, Number(numeric[3]), numeric[4]);
    const first = Number(numeric[1]);
    const second = Number(numeric[2]);
    // Day-first is the house reading; only when the second part cannot be
    // a month ("12/20/2026") is the copy month-first.
    return second > 12 && first <= 12
      ? build(year, first - 1, second, numeric[4])
      : build(year, second - 1, first, numeric[4]);
  }
  const yearOf = (y: string): number => (y.length === 2 ? 2000 + Number(y) : Number(y));
  // A word day ("bees disambar 2026") is that day of that month.
  const wordDay = /^([A-Za-z\u0600-\u06ff]+)[\s/,-]+([A-Za-z\u0600-\u06ff]+)([\s/,-]+.*)$/.exec(t);
  if (wordDay && months[(wordDay[2] as string).toLowerCase()] !== undefined) {
    const day = canonicalNumber(wordDay[1] as string);
    if (Number.isInteger(day) && day >= 1 && day <= 31) {
      t = `${String(day)} ${wordDay[2] as string}${wordDay[3] as string}`;
    }
  }
  const text = /^(\d{1,2})(?:st|nd|rd|th)?[\s/,-]+([A-Za-z\u0600-\u06ff]+)\.?[\s/,-]+(\d{4}|\d{2})(?:[T ,]+(.+))?$/.exec(t)
    ?? /^([A-Za-z\u0600-\u06ff]+)\.?[\s/,-]+(\d{1,2})(?:st|nd|rd|th)?[\s/,-]+(\d{4}|\d{2})(?:[T ,]+(.+))?$/.exec(t)
    ?? /^(\d{4})[\s/,-]+([A-Za-z\u0600-\u06ff]+)\.?[\s/,-]+(\d{1,2})(?:st|nd|rd|th)?(?:[T ,]+(.+))?$/.exec(t);
  if (text) {
    const yearFirst = (text[1] as string).length === 4;
    const dayFirst = !yearFirst && /^\d/.test(text[1] as string);
    const month = months[(yearFirst || dayFirst ? text[2] : text[1])?.toLowerCase() as string];
    if (month === undefined) return NaN;
    return yearFirst
      ? build(Number(text[1]), month, Number(text[3]), text[4])
      : build(yearOf(text[3] as string), month, Number(dayFirst ? text[1] : text[2]), text[4]);
  }
  // A word year ("bees disambar do hazaar chhabbees", after the word-day
  // rewrite above) is that year.
  const wordYear = /^(\d{1,2})[\s/,-]+([A-Za-z\u0600-\u06ff]+)\.?[\s/,-]+(.+)$/.exec(t)
    ?? /^([A-Za-z\u0600-\u06ff]+)\.?[\s/,-]+(\d{1,2})[\s/,-]+(.+)$/.exec(t);
  if (wordYear) {
    const dayFirst = /^\d/.test(wordYear[1] as string);
    const month = months[(dayFirst ? wordYear[2] : wordYear[1])?.toLowerCase() as string];
    const year = canonicalNumber((wordYear[3] as string).replace(/\s+(?:shaam|sham|subah|dopahar|raat|morning|afternoon|evening|night)(?:\s+ko)?$/i, ''));
    if (month !== undefined && Number.isInteger(year) && year >= 1900 && year <= 2100) {
      return build(year, month, Number(dayFirst ? wordYear[1] : wordYear[2]));
    }
  }
  // A numeric day/month with a word year ("20/12/do hazaar chhabis",
  // "bees/12/do hazaar chhabis") and a year-first word date ("do hazaar
  // chhabis disambar bees", "2026 disambar bees") are that day too.
  const stripDaypart = (x: string): string =>
    x.replace(/\s+(?:shaam|sham|subah|dopahar|raat|morning|afternoon|evening|night)(?:\s+ko)?$/i, '');
  const numericParts = t.split(/[/.-]/).map((x) => x.trim()).filter(Boolean);
  if (numericParts.length === 3) {
    const day = canonicalNumber(numericParts[0] as string);
    const monthNum = canonicalNumber(numericParts[1] as string);
    const year = canonicalNumber(stripDaypart(numericParts[2] as string));
    if (Number.isInteger(day) && day >= 1 && day <= 31 && Number.isInteger(monthNum)
      && monthNum >= 1 && monthNum <= 12 && Number.isInteger(year) && year >= 1900 && year <= 2100) {
      return build(year, monthNum - 1, day);
    }
  }
  const words = t.split(/[\s/,-]+/).filter(Boolean);
  const monthAt = words.findIndex((w) => months[w.toLowerCase()] !== undefined);
  if (monthAt > 0 && monthAt < words.length - 1) {
    const year = canonicalNumber(words.slice(0, monthAt).join(' '));
    const day = canonicalNumber(stripDaypart(words.slice(monthAt + 1).join(' ')));
    if (Number.isInteger(year) && year >= 1900 && year <= 2100
      && Number.isInteger(day) && day >= 1 && day <= 31) {
      return build(year, months[(words[monthAt] as string).toLowerCase()] as number, day);
    }
  }
  if (monthAt === 0 && words.length >= 3) {
    const rest = words.slice(1).filter((w, i) => !(i === 0 && /^(?:ki|ke|کی|کے)$/i.test(w)));
    if (rest.length >= 2) {
      const day = canonicalNumber(rest[0] as string);
      const year = canonicalNumber(stripDaypart(rest.slice(1).join(' ')));
      if (Number.isInteger(year) && year >= 1900 && year <= 2100
        && Number.isInteger(day) && day >= 1 && day <= 31) {
        return build(year, months[(words[0] as string).toLowerCase()] as number, day);
      }
    }
  }
  if (monthAt === words.length - 1 && monthAt > 1) {
    const year = canonicalNumber(words.slice(0, monthAt - 1).join(' '));
    const day = canonicalNumber(words[monthAt - 1] as string);
    if (Number.isInteger(year) && year >= 1900 && year <= 2100
      && Number.isInteger(day) && day >= 1 && day <= 31) {
      return build(year, months[(words[monthAt] as string).toLowerCase()] as number, day);
    }
  }
  return NaN;
};
/** A boolean stored/typed as text ("true"/"yes"/"1"/"on"/"enabled"/"✓"/ہاں)
 *  or 1/0. undefined when it is none of those, so callers keep their default. */
export const canonicalBool = (v: unknown): boolean | undefined => {
  if (typeof v === 'boolean') return v;
  if (v === 1) return true;
  if (v === 0) return false;
  if (typeof v !== 'string') return undefined;
  const t = foldIdentity(v).trim().toLowerCase().replace(/,/g, ' ').replace(/\s+/g, ' ')
    .replace(/^[*_~`"'( \[]+|[*_~`"')\].!,;]+$/g, '').trim();
  // An answer emoji around the words ("✅ done", "band ❌") is decoration.
  if (/^(?:✅|👍|🟢)+$/u.test(t)) return true;
  if (/^(?:❌|👎|🔴)+$/u.test(t)) return false;
  const unemojied = t.replace(/^(?:✅|❌|👍|👎|🟢|🔴)+\s+/u, '').replace(/\s+(?:✅|❌|👍|👎|🟢|🔴)+$/u, '');
  if (unemojied !== t && unemojied) return canonicalBool(unemojied);
  // Roman-Urdu affirmation modifiers around a core word ("ji bilkul
  // sahi", "haan sahi hai", "bilkul nahi") carry no extra identity.
  const core = t.split(/\s+/).filter((w) => !['ji', 'jee', 'haan', 'han', 'bilkul', 'hai', 'bhai', 'bhaiyo', 'yaar', 'dost', 'na', 'بھائی', 'بھای', 'بھایی', 'نا'].includes(w));
  // A repeated plain answer ("nahi bilkul nahi hai", "yes yes bhai") is
  // that answer once the modifiers/vocatives above are gone.
  if (core.length > 1 && core.every((w) => ['nahi', 'nahin', 'no', 'false'].includes(w))) return false;
  if (core.length > 1 && core.every((w) => ['yes', 'theek', 'sahi', 'ok', 'okay', 'true'].includes(w))) return true;
  // Modifier-only affirmations ("ji haan bilkul") are a plain yes.
  if (core.length === 0 && /(?:^|\s)(?:ji|jee|haan|han|bilkul)(?:\s|$)/.test(t)) return true;
  if (core.length === 1) {
    if (['theek', 'sahi', 'acha', 'achha', 'ok', 'okay', 'true', 'yes', '👍', 'on', 'confirm', 'manzoor', 'qabool'].includes(core[0] as string)) return true;
    if (['nahi', 'nahin', 'false', 'no', 'galat', 'ghalat', '👎', 'off'].includes(core[0] as string)) return false;
  }
  // The same modifiers around a phrase ("ji, confirm karo").
  const coreText = core.join(' ');
  if (['approved', 'cleared', 'ijazat', 'allowed', 'permitted', 'اجازت', 'اجازت ہے', 'منظور شدہ', 'منظور شدہ ہے', 'set', 'ready', 'complete', 'finished', 'finish ho gaya', 'lag gaya', 'ریڈی', 'ریڈی ہے', 'سیٹ', 'سیٹ ہے', 'taiyaar', 'tayyar', 'mukammal', 'poora ho gaya', 'chal gaya', 'khul gaya', 'تیار', 'تیار ہے', 'مکمل', 'مکمل ہے', 'پورا ہو گیا', 'چل گیا', 'کھل گیا', 'confirm karo', 'enable karo', 'on karo', 'allow karo', 'done', 'confirmed', 'chalu', 'chaloo',
    'chalu kar do', 'on kar do', 'enable kar do', 'confirm kar do', 'allow kar do',
    'shuru karo', 'shuru kar do', 'lagao', 'rakho', 'chalu karo', 'kar do', 'ho gaya',
    'karo', 'lagaa do', 'laga do', 'rakh do', 'chalu ho gaya', 'on ho gaya', 'confirm ho gaya',
    'manzoor kar lo', 'qabool kar lo', 'theek kar do', 'rakh lo', 'lagaa lo', 'laga lo',
    'chalu kar lo', 'on kar lo', 'confirm kar lo', 'hoga', 'chalega', 'chal jayega', 'ho jayega',
    'رکھ لو', 'لگا لو', 'چالو کر لو', 'چلے گا', 'ہوگا', 'ہو جائے گا', 'ہو جایے گا', 'لگا دو', 'رکھ دو', 'ہو سکتا', 'ho sakta',
    'kar dein ge', 'kar dein gay', 'laga dein ge', 'laga dein gay', 'rakh dein ge', 'kar len ge', 'laga len ge', 'kar lenge', 'laga lenge', 'kar denge', 'laga denge', 'ho jaye ga', 'کر دیں گے', 'لگا دیں گے', 'رکھ دیں گے', 'kar dein', 'kar dijiye', 'kar denge', 'laga dein', 'rakh dein', 'chalu kar dein', 'on kar dein', 'enable kar dein', 'confirm kar dein', 'shuru kar dein', 'laga lena', 'rakh lena', 'karna', 'kar dun', 'kar doon', 'laga dun', 'laga doon', 'rakh dun', 'shuru kar dun', 'kar doon ga', 'kar dun ga', 'laga doon ga', 'laga dun ga', 'کر دوں', 'لگا دوں', 'رکھ دوں', 'theek ho jayega', 'sahi ho jayega', 'کر دیں', 'لگا دیں', 'رکھ دیں', 'چالو کر دیں', 'کرنا ہے', 'ٹھیک ہے', 'چالو ہے', 'ہو گیا', 'منظور', 'منظور ہے', 'قبول', 'قبول ہے', 'چالو کرو',
    'کر دو', 'چالو کر دو', 'شروع کرو', 'چالو ہو گیا', 'منظور کر لو', 'ٹھیک کر دو', 'ہاں کرو'].includes(coreText)) return true;
  if (['approved nahi', 'ijazat nahi', 'disapproved', 'not approved', 'fail', 'اجازت نہیں', 'نامنظور شدہ', 'نامنظور شدہ ہے', 'done nahi', 'ready nahi', 'set nahi', 'complete nahi', 'na-manzoor', 'na manzoor', 'radd', 'نامنظور', 'نامنظور ہے', 'رد', 'رد ہے', 'ruk gaya', 'tham gaya', 'adhura', 'adhura hai', 'taiyaar nahi', 'nahi taiyaar', 'رک گیا', 'تھم گیا', 'ادھورا', 'ادھورا ہے', 'تیار نہیں', 'band karo', 'mana karo', 'off karo', 'not done', 'not confirmed', 'band',
    'band kar do', 'off kar do', 'mana kar do', 'hatao', 'mat rakho', 'mat lagao',
    'mat karo', 'nahi karo', 'nahi hua', 'hata do', 'nikal do', 'band ho gaya', 'off ho gaya',
    'sahi nahi', 'theek nahi', 'nahi galat', 'nahi ghalat', 'hata lo', 'nikal lo',
    'band kar lo', 'off kar lo', 'nahi hoga', 'nahi chalega', 'nahi ho sakta', 'rehne do', 'rehne dein', 'ہٹا لو', 'ہٹا دو', 'بند کر لو', 'نہیں ہوگا', 'نہیں چلے گا', 'نہیں ہو سکتا', 'رہنے دو',
    'nahi karen ge', 'nahi karenge', 'band kar dein ge', 'hata dein ge', 'band kar denge', 'hata denge', 'نہیں کریں گے', 'بند کر دیں گے', 'ہٹا دیں گے', 'band kar dein', 'off kar dein', 'hata dein', 'nikal dein', 'mana kar dein', 'band kar lena', 'hata lena', 'nahi karna', 'band kar dun', 'band kar doon', 'hata dun', 'hata doon', 'nahi lagana', 'nahi lagaon ga', 'nahi lagaoon ga', 'مت لگاؤ', 'مت لگاو', 'مت کرو', 'کبھی نہیں', 'بند کر دوں', 'ہٹا دوں', 'بند کر دیں', 'ہٹا دیں', 'رہنے دیں', 'نہیں کرنا', 'بند ہے', 'نہیں ہوا', 'نہیں منظور', 'نہ منظور', 'بند کرو', 'بند کر دو', 'بند ہو گیا',
    'غلط ہے', 'صحیح نہیں ہے', 'صحیح نہیں'].includes(coreText)) return false;
  if (['true', 'yes', 'y', 't', '1', '01', '1.0', '1.00', 'on', 'enabled', 'enable', 'active', 'allow', 'allowed', 'present', '✓', '✔', '☑', '✅', 'haan', 'han', 'ji', 'jee', 'ji haan', 'haan ji', 'yep', 'yeah', 'yup', 'affirmative', 'always', 'checked', 'selected', '👍', 'ok', 'okay', 'sure', 'bilkul', 'zaroor', 'haan bilkul', 'ji bilkul', 'theek hai', 'thik hai', 'sahi hai', 'true hai', 'not false', 'haan ji bilkul', 'bilkul sahi', 'ji theek hai', 'theek hai ji', 'haan theek hai', 'ji sahi hai', 'bilkul theek', 'sahi', 'theek', 'acha', 'achha', 'ok hai', 'ہاں', 'جی', 'جی ہاں',
    'yes please', 'haan zaroor', 'on hai', 'manzoor hai', 'qabool hai', 'ho gaya', 'ho gaya hai', 'chalu hai', 'chaloo hai', 'done', 'confirmed', 'confirm', 'enable karo', 'on karo', 'allow karo', 'confirm karo', 'chalu', 'chaloo', '✅ yes', 'yes ✅', 'theek hai na', 'haan theek', 'ji zaroor', 'ہاں جی', 'ٹھیک ہے', 'صحیح ہے', 'بالکل', 'ضرور', 'چالو ہے', 'ہاں بالکل', '👌', '🆗', '🟢'].includes(t)) return true;
  if (['false', 'no', 'n', 'f', '0', '00', '0.0', '0.00', 'off', 'disabled', 'disable', 'inactive', 'deny', 'denied', 'absent', '✗', '✘', '☐', '☒', '❌', 'na', 'naa', 'nahi', 'nahin', 'nope', 'never', 'not at all', 'negative', 'unchecked', '👎', 'kabhi nahi', 'galat', 'ghalat', 'false hai', 'not true', 'bilkul nahi', 'nahi bilkul', 'nahi bilkul nahi', 'nahi ji', 'نہیں',
    'no thanks', 'nahi nahi', 'off hai', 'na-manzoor', 'na manzoor', 'nahi hua', 'not done', 'not confirmed', 'band hai', 'sahi nahi', 'sahi nahi hai', 'theek nahi', 'theek nahi hai', 'not ok', 'not okay', 'not allowed', 'not enabled', 'not selected', 'not checked', 'disallowed', 'unselected', 'off karo', 'band karo', 'mana karo', 'band', '✖', '✕', '×', 'nahi shukriya', 'mana hai', '❌ no', 'no ❌', 'نہیں جی', 'بند ہے', 'نہیں شکریہ', '❎', '🔴', '⛔', '🚫'].includes(t)) return false;
  // A labelled copy ("Free hit: yes", "Public: band hai") is that answer.
  const labelled = /^[^:\d]{2,30}:\s*(.+)$/.exec(t);
  return labelled ? canonicalBool(labelled[1] as string) : undefined;
};
/** A link's canonical form: fullwidth/invisible variants heal and a
 *  homoglyph scheme/host folds to the real one (youtubе.com is youtube.com),
 *  but the path keeps its spelling and real whitespace inside a link stays
 *  (and is rejected by the host check) — silently deleting a newline would
 *  turn a phishing-shaped link valid. */
export const canonicalTrim = (s: string | null | undefined): string => {
  if (typeof s !== 'string') return '';
  let trimmed = stripFormat(s).replace(/^[\s\u0085\u2800]+|[\s\u0085\u2800]+$/g, '');
  // A multi-KB blob (a voice clip's data URI) is not a labelled link
  // copy: label/markdown unwrapping and the homoglyph-label fold below
  // are per-character over the whole payload and took seconds on a
  // 12 MB clip, stalling the oversize refusal itself (pass 49D).
  if (trimmed.length > 4096) return trimmed;
  // A link copied as markdown ("[Watch](https://…)", "**https://…**"),
  // an autolink ("<https://…>"), quoted/parenthesised/bracketed, or with
  // sentence punctuation stuck to its end ("…watch?v=x.") is that link;
  // the host allowlist still decides whether it may be used.
  const linkLike = (v: string): boolean => /^[a-z][a-z0-9+.-]*:/i.test(v) || v.startsWith('//')
    || /^[^/?#\s]+\.[^/?#\s]+([/?#]|$)/.test(v);
  for (let i = 0; i < 5; i++) {
    if (linkLike(trimmed.replace(/^[*_~`|"'(<[{]+/, ''))) {
      let bare = trimmed.replace(/^(?:\*\*|__|\|\||~~)/, '').replace(/(?:\*\*|__|\|\||~~)$/, '')
        .replace(/\s*\((?:youtube|facebook|watch(?:\s+live)?|live(?:\s+hai)?|dekhen(?:\s+bhai)?|dekh\s+lo(?:\s+bhai)?|jaldi\s+dekhen)\)$/i, '')
        .replace(/\s+-\s*(?:dekhen(?:\s+bhai)?|watch\s+live|live(?:\s+hai)?)$/i, '')
        .replace(/\s+(?:dekhen\s+bhai|live\s+hai|dekh\s+lo(?:\s+bhai)?|live\s+dekh\s+lo|jaldi\s+dekhen|shuru\s+ho\s+gaya(?:\s+hai)?|chal\s+raha\s+hai|chalo\s+dekho|aao\s+dekho|(?:live|match|stream)\s+aa\s+gay[ai](?:\s+hai)?|live\s+ho\s+gaya(?:\s+hai)?|dekhna\s+shuru\s+(?:karo|kar\s+do)|link\s+kholo|yahan\s+dekho|video\s+dekho|sab\s+dekho|live\s+join\s+karo|(?:tap|click)\s+karo|idhar\s+dekho|yahin\s+dekho|play\s+karo|chalao|match\s+kholo|(?:screen|mobile|tv)\s+par\s+dekho|button\s+dabao|dabao\s+aur\s+dekho|yahan\s+click\s+karo|play\s+dabao|video\s+chalao|(?:live\s+)?dekho\s+yahan|tap\s+here|touch\s+karo|link\s+dabao|screen\s+chhoo)$/i, '')
        .replace(/\s+[\u{1f300}-\u{1faff}\u2190-\u2bff]+$/u, '')
        .replace(/[.,!?;:]+$/, '');
      for (const [open, close] of [['(', ')'], ['[', ']'], ['{', '}']] as const) {
        while (bare.endsWith(close)
          && bare.split(close).length > bare.split(open).length) bare = bare.slice(0, -1);
      }
      bare = bare.replace(/[.,!?;:]+$/, '');
      if (bare !== trimmed) { trimmed = bare; continue; }
    }
    // A blockquote/bullet/numbered/emoji/label line ("> https://…",
    // "1. https://…", "▶ Watch on YouTube: https://…" — the share text's
    // own line copied back), an Urdu/emphasis/arrow label ("لنک: …",
    // "*Live:* …", "Link 👉 …") and an HTML anchor carry that link. A
    // homoglyph label ("Lіnk: …") only matches on the folded copy; the
    // host allowlist still decides whether the link may be used.
    const label = '(?:tap\\s+here|touch\\s+karo|link\\s+dabao|screen\\s+chhoo|یہاں\\s+ٹیپ\\s+کرو|لنک\\s+دباؤ|(?:live\\s+)?dekho\\s+yahan|yahan\\s+click\\s+karo|play\\s+dabao|video\\s+chalao|یہاں\\s+کلک\\s+کرو|(?:screen|mobile|tv)\\s+par\\s+dekho|button\\s+dabao|dabao\\s+aur\\s+dekho|اسکرین\\s+پر\\s+دیکھو|موبائل\\s+پر\\s+دیکھو|بٹن\\s+دباؤ|(?:match|stream|live)\\s+kholo|yahin\\s+dekho|idhar\\s+dekho|play\\s+karo|chalao|ادھر\\s+دیکھو|یہیں\\s+دیکھو|چلاؤ|میچ\\s+کھولو|(?:video|sab)\\s+dekho|live\\s+join\\s+karo|(?:tap|click)\\s+karo(?:\\s+dekho)?|یہاں\\s+دیکھو|لنک\\s+کھولو|لائیو\\s+جوائن\\s+کرو|(?:chalo|aao)\\s+dekho|(?:live|match|stream)\\s+aa\\s+gay[ai](?:\\s+hai)?|(?:live|stream|match)\\s+chal\\s+padi(?:\\s+hai)?|(?:match\\s+)?shuru\\s+kar\\s+diya(?:\\s+hai)?|dekhna\\s+shuru\\s+(?:karo|kar\\s+do)|(?:match\\s+)?live\\s+ho\\s+gaya(?:\\s+hai)?|stream\\s+live\\s+ho\\s+gayi(?:\\s+hai)?|چلو\\\s+دیکھو|لائیو\\\s+آ\\\s+گیا(?:\\s+ہے)?|میچ\\\s+شروع\\\s+کر\\\s+دیا(?:\\\s+ہے)?|(?:match|khel)\\s+shuru\\s+ho\\s+gaya(?:\\s+hai)?|shuru\\s+ho\\s+gaya(?:\\s+hai)?|(?:stream|live)\\s+on\\s+hai|(?:match\\s+)?chal\\s+raha\\s+hai(?:\\s+match)?|abhi\\s+live\\s+hai|live\\s+dekh\\s+lo|dekh\\s+lo\\s+live|لائیو\\s+دیکھ\\s+لو|میچ\\s+شروع\\s+ہو\\s+گیا|(?:match|live)\\s+dekhna\\s+hai|dekhna\\s+hai|jaldi\\s+(?:dekhen|dekho)|(?:link|video|youtube|facebook)\\s+(?:kholo|kholen|khol\\s+do)|(?:match|live|stream)\\s+lag\\s+gay[ai](?:\\s+hai)?|(?:fb|facebook|youtube)\\s+(?:par|pe)\\s+live(?:\\s+hai)?|ابھی\\s+دیکھیں|لائیو\\s+چل\\s+رہا\\s+ہے|میچ\\s+دیکھیں\\s+بھائی|match\\s+yahan\\s+dekhen|live\\s+dekhen(?:\\s+bhai)?|video\\s+dekhen|stream\\s+yahan|yahan\\s+live|live\\s+hai(?:\\s+bhai)?|bhai\\s+dekhen|match\\s+shuru\\s+hai|live\\s+shuru|ab\\s+live\\s+hai|(?:youtube|facebook)\\s+(?:par|pe)\\s+dekhen|watch\\s+karo|dekh\\s+lo(?:\\s+bhai)?|live\\s+streaming|streaming\\s+live|یوٹیوب\\s+پر\\s+دیکھیں|فیس\\s*بک\\s+پر\\s+دیکھیں|میچ\\s+لائیو\\s+ہے|(?:dekho|dekhen)\\s+yahan|yahan\\s+se\\s+dekhen|match\\s+live\\s+dekhen|(?:yahan|idhar|abhi|match)\\s+(?:dekhen|dekho)|live\\s+chal\\s+raha\\s+hai|match\\s+live\\s+hai|live\\s+match|video\\s+link|stream\\s+dekhen|click\\s+here|yahan\\s+click\\s+karen|watch(?:\\s+live)?(?:\\s+here)?|link|youtube(?:\\s+link)?|facebook(?:\\s+link)?|fb(?:\\s+link)?|yt(?:\\s+link)?|live(?:\\s+(?:link|score|dekhen|dekho))?|stream(?:\\s+link)?|url|dekhen(?:\\s+bhai)?|dekho(?:\\s+bhai)?|یوٹیوب\\s+لنک|فیس\\s*بک\\s+لنک|لائیو\\s+(?:لنک|دیکھیں|دیکھو)|یہاں\\s+دیکھیں|میچ\\s+دیکھیں|لنک|دیکھیں|دیکھو)';
    const prefixedOf = (v: string): string | undefined =>
      new RegExp(`^(?:>\\s*|[-*•]\\s+|\\d{1,3}[.)]\\s+|\\d\\u20e3\\s*|(?:[\\u{1f300}-\\u{1faff}\\u2190-\\u2bff]\\s*)+|[*_~]{0,2}${label}(?:\\s+on\\s+(?:youtube|facebook))?[*_~]{0,2}\\s*(?:[:\\-=][*_~]{0,2}|(?:\\s*(?:\\u{1f449}|\\u{1f447}|\\u27a1\\ufe0f?|\\u{1f511}|\\u{1f534}))+|\\s+)\\s*)(.+)$`, 'isu').exec(v)?.[1]?.trim();
    const prefixed = prefixedOf(trimmed) ?? prefixedOf(foldIdentity(trimmed));
    if (prefixed && (linkLike(prefixed.replace(/^[*_~`|"'(<[{]+/, '')) || /^\[[^\]]*\]\(/.test(prefixed) || /^<a\s/i.test(prefixed)
      // Stacked prefixes ("▶ Watch on YouTube: https://…") strip one per pass.
      || new RegExp(`^(?:>|[-*•]|\\d{1,3}[.)]|\\d\\u20e3|[\\u{1f300}-\\u{1faff}\\u2190-\\u2bff]|[*_~]{0,2}${label}\\b)`, 'iu').test(prefixed))) { trimmed = prefixed; continue; }
    const inner = /^<a\s[^>]*href\s*=\s*["']([^"'\s]+)["'][^>]*>.*<\/a>$/is.exec(trimmed)?.[1]
      ?? /^<a\s[^>]*href\s*=\s*([^\s>]+)[^>]*>.*<\/a>$/is.exec(trimmed)?.[1]
      ?? /^<([^<>\s|]+)\|[^<>]*>$/.exec(trimmed)?.[1]
      ?? /^\u201c([^\u201c\u201d\s]+)\u201d$/.exec(trimmed)?.[1]
      ?? /^\u2018([^\u2018\u2019\s]+)\u2019$/.exec(trimmed)?.[1]
      ?? /^\[[^\]]*\]\(\s*<([^<>\s]+)>(?:\s+["'][^"']*["'])?\s*\)$/s.exec(trimmed)?.[1]
      ?? /^\[[^\]]*\]\(\s*([^\s)]+)(?:\s+["'][^"']*["'])?\s*\)$/s.exec(trimmed)?.[1]
      ?? /^<([^<>\s]+)>$/.exec(trimmed)?.[1]
      ?? /^"([^"\s]+)"$/.exec(trimmed)?.[1]
      ?? /^'([^'\s]+)'$/.exec(trimmed)?.[1]
      ?? /^`([^`\s]+)`$/.exec(trimmed)?.[1]
      ?? /^\(([^()\s]+)\)$/.exec(trimmed)?.[1]
      ?? /^\[([^\[\]\s]+)\]$/.exec(trimmed)?.[1]
      ?? /^\{([^{}\s]+)\}$/.exec(trimmed)?.[1]
      ?? /^(?:\*\*|__|\|\||~~|\*|_)([^\s]+?)(?:\*\*|__|\|\||~~|\*|_)$/.exec(trimmed)?.[1];
    const candidate = inner?.trim();
    if (!candidate || !linkLike(candidate)) break;
    trimmed = candidate;
  }
  const m = /^([^:/?#\s]+):([\\/\u2044\u2215]{2}([^/?#\\\u2044\u2215]*))?/.exec(trimmed);
  if (!m) return trimmed;
  const scheme = foldIdentity(m[1] as string);
  if (m[3] === undefined) return scheme + trimmed.slice((m[1] as string).length);
  const authority = m[3];
  const at = authority.lastIndexOf('@');
  const hostPort = at >= 0 ? authority.slice(at + 1) : authority;
  const colon = hostPort.startsWith('[') ? hostPort.indexOf(']:') : hostPort.lastIndexOf(':');
  const host = colon >= 0 ? hostPort.slice(0, colon + (hostPort.startsWith('[') ? 1 : 0)) : hostPort;
  const port = colon >= 0 ? hostPort.slice(host.length) : '';
  // A trailing-dot host (youtube.com.) is the same host; slash variants
  // after the scheme (https:\\, https:\u2044\u2044) are the same separator.
  const healedHost = foldIdentity(host).replace(/\.+$/, '');
  const healed = `${scheme}://${at >= 0 ? `${authority.slice(0, at + 1)}` : ''}${healedHost}${port}`;
  const rest = trimmed.slice(m[0].length);
  return healed + (['http', 'https', 'file', 'ws', 'wss'].includes(scheme.toLowerCase())
    ? rest.replace(/[\\\u2044\u2215]/g, '/')
    : rest);
};
const canonicalLink = canonicalTrim;
/** JSON text with copy/storage format characters around it is the same
 *  document; only the outside is trimmed, string values are untouched. */
export const parseJsonText = (text: string): unknown =>
  JSON.parse(text
    .replace(/^[\s\u0085\u2800\ufeff\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\u034f\u061c]+/, '')
    .replace(/[\s\u0085\u2800\ufeff\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\u034f\u061c]+$/, ''));
export const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
export const isText = (v: unknown, max = 200): v is string => typeof v === 'string' && v.length <= max;
export const isCode = (v: unknown): v is string => typeof v === 'string' && /^[A-Z0-9]{6}$/.test(v);
export const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
export const isStamp = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= Date.now() + 120_000;
export const isTextList = (v: unknown, count: number, length = 500): v is string[] =>
  Array.isArray(v) && v.length <= count && v.every((s) => isText(s, length) && canonicalText(s).length > 0);
export const fitsPayload = (payload: string, bytes: number): boolean =>
  payload.length <= bytes && new TextEncoder().encode(payload).byteLength <= bytes;

/** Cap storage, not just the rendered slice. Reject duplicate/older copies from a second broker. */
export function keepNewest<T extends { updatedAt: number }>(items: Map<string, T>, code: string, item: T, limit: number): boolean {
  const old = items.get(code);
  if (old && old.updatedAt >= item.updatedAt) return false;
  if (!old && items.size >= limit) {
    let oldestKey = '';
    let oldestTime = Infinity;
    for (const [key, value] of items) {
      if (value.updatedAt < oldestTime) { oldestKey = key; oldestTime = value.updatedAt; }
    }
    if (item.updatedAt <= oldestTime) return false;
    items.delete(oldestKey);
  }
  items.set(code, item);
  return true;
}

/** The only hosts a watch link may point to, per slot: [YouTube, Facebook]. */
const WATCH_HOSTS: readonly (readonly string[])[] = [
  ['youtube.com', 'youtu.be', 'youtube-nocookie.com'],
  ['facebook.com', 'fb.watch', 'fb.com'],
];
/** A watch link as copied without its scheme ("youtube.com/watch?v=…",
 *  "//youtu.be/…", "https:/youtube.com/…") names the same page; the host
 *  allowlist below still decides, so a bare lookalike stays rejected. */
const healWatchCandidate = (link: string): string => {
  const t = canonicalLink(link);
  if (/^[a-z][a-z0-9+.-]*:/i.test(t)) {
    return t.replace(/^(https?):\/*(?=[^/])/i, '$1://');
  }
  if (t.startsWith('//')) return `https:${t}`;
  if (/^[^/?#\s]+\.[^/?#\s]+([/?#]|$)/.test(t)) return `https://${t}`;
  return t;
};

/**
 * A watch link is either an empty slot (that platform isn't live) or an
 * https URL on that slot's own hosts, including subdomains. The slots are
 * labelled ("Watch on YouTube" / Facebook) everywhere they render, so a
 * Facebook link in the YouTube slot (a swapped pair from a stored/imported
 * record) sent viewers to the wrong platform and killed the YouTube
 * highlights lookup. Anything else — http, javascript:/data:, an
 * off-domain or lookalike host, a userinfo/port trick — is rejected.
 * Fail-closed: an unparsable link is not a watch link.
 */
function isAllowedWatchUrl(link: string, hosts: readonly string[]): boolean {
  if (link === '') return true;
  const healed = healWatchCandidate(link);
  if (link.length > 2048 || /[\s\u0000-\u001f\u007f]/.test(healed)) return false;
  try {
    const url = new URL(healed);
    if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')) return false;
    if (url.hostname.startsWith('.') || url.hostname.includes('..')) return false;
    return hosts.some((base) => url.hostname === base || url.hostname.endsWith(`.${base}`));
  } catch { return false; }
}

/** A watch pair is two links (YouTube, Facebook), each empty or allowed for its slot. */
export function isWatchLinks(watch: unknown): watch is [string, string] {
  return Array.isArray(watch) && watch.length === 2 &&
    watch.every((w, i) => typeof w === 'string' && isAllowedWatchUrl(w, WATCH_HOSTS[i] as readonly string[]));
}

/**
 * A watch pair made safe to publish: each slot kept only when it is an
 * allowed link for that slot, an http link on an allowed host upgraded to
 * https (the Facebook permalink can arrive as http, and one such slot used
 * to make viewers reject the WHOLE snapshot/card), and a link sitting in
 * the other platform's slot moved home when its own slot is empty (a
 * swapped pair heals instead of labelling each platform as the other).
 * Anything else is dropped to the empty slot.
 */
export function cleanWatchLinks(watch: unknown): [string, string] {
  const clean = (w: unknown, hosts: readonly string[]): string => {
    if (typeof w !== 'string' || !canonicalTrim(w)) return '';
    const link = healWatchCandidate(w);
    if (isAllowedWatchUrl(link, hosts)) {
      // Scheme case and the default https port are spelling, not identity
      // (host case is display spelling and stays, pass 33).
      return link.replace(/^https:/i, 'https:')
        .replace(/^(https:\/\/[^/?#:]+):0*443(?=[/?#]|$)/, '$1');
    }
    try {
      const url = new URL(link);
      if (url.protocol === 'http:') {
        url.protocol = 'https:';
        if (isAllowedWatchUrl(url.toString(), hosts)) return url.toString();
      }
    } catch { /* not a link at all */ }
    return '';
  };
  if (!Array.isArray(watch)) return ['', ''];
  const yt = WATCH_HOSTS[0] as readonly string[];
  const fb = WATCH_HOSTS[1] as readonly string[];
  return [
    clean(watch[0], yt) || clean(watch[1], yt),
    clean(watch[1], fb) || clean(watch[0], fb),
  ];
}

/** True when no two entries are the same name ignoring case/repeated spaces. */
export const uniqueNames = (names: readonly string[]): boolean => {
  const seen = new Set<string>();
  for (const n of names) {
    const key = nameKeyOf(n);
    if (!key || seen.has(key)) return false;
    seen.add(key);
  }
  return true;
};
