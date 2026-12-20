/**
 * Long ticker text pages instead of truncating (issue 21: "ticker lamba
 * text kaat deta scroll nahi; tournament scores aadha gayab").
 *
 * The patti is one line in a captured still, so a true marquee would need
 * a fresh snapshot many times a second. Paging rides the loop that
 * already exists: the capture re-renders on its 1.2 s tick, each page
 * holds for two ticks, and no extra captures are scheduled — a page
 * change is the only new frame, exactly like a phase change before.
 * Short text is a single page and keeps the old slide-in/hold/slide-out
 * loop untouched.
 */

/**
 * How many characters of the 16 px patti text fit across `availableWidth`
 * frame units. The frame padding (18 + 18), the patti's own padding and
 * the LIVE chip take ~128 units before the text starts; 10.5 units per
 * character is deliberately wider than the condensed bold face measures
 * (and covers the serif/mono design families), so a full page still
 * fits instead of ellipsising its last words.
 */
export function tickerCapacity(availableWidth: number): number {
  return Math.max(12, Math.floor((availableWidth - 128) / 10.5));
}

/**
 * Split the ticker into pages of at most `capacity` characters, losing
 * nothing: whole "•" segments (tournament scores) stay together when
 * they fit, a segment longer than a page breaks at word boundaries, and
 * a single word longer than a page is hard-split. Pages keep the
 * original order and separators, so cycling them shows every character.
 */
export function paginateTicker(text: string, capacity: number): string[] {
  const cap = Math.max(1, Math.floor(capacity));
  const clean = text.trim();
  if (!clean) return [];
  if (clean.length <= cap) return [clean];

  // Units to pack: segments first, then words, then hard chunks — each
  // unit carries the separator that precedes it so pages read naturally.
  const units: { text: string; sep: string }[] = [];
  for (const segment of clean.split(/\s*•\s*/).filter(Boolean)) {
    if (segment.length <= cap) {
      units.push({ text: segment, sep: '  •  ' });
      continue;
    }
    let first = true;
    for (const word of segment.split(/\s+/).filter(Boolean)) {
      if (word.length <= cap) {
        units.push({ text: word, sep: first ? '  •  ' : ' ' });
      } else {
        for (let i = 0; i < word.length; i += cap) {
          units.push({ text: word.slice(i, i + cap), sep: i === 0 && first ? '  •  ' : '' });
        }
      }
      first = false;
    }
  }

  const pages: string[] = [];
  let page = '';
  for (const unit of units) {
    if (!page) {
      page = unit.text;
    } else if (page.length + unit.sep.length + unit.text.length <= cap) {
      page += unit.sep + unit.text;
    } else {
      pages.push(page);
      page = unit.text;
    }
  }
  if (page) pages.push(page);
  return pages.length ? pages : [clean];
}
