import { playerStats } from '@/engine/stats';
import { batsmanForm, formLine, teamRecord } from '@/engine/history';
import type { MatchState } from '@/engine/types';
import type { StoredTeam } from '@/team/teams';
import type { Tournament } from '@/engine/tournament';
import { BROKERS } from './brokers';
import { MqttClient } from './mqtt';
import { randomId } from './random';
import { fitsPayload, isCode, isCount, isRecord, isStamp, isText, isTextList, uniqueNames, canonicalText, canonicalId, canonicalCode, canonicalEnum, canonicalNumber, canonicalStamp, healColour, foldedText, nameKeyOf , parseJsonText} from './inputLimits';

/**
 * Published team pages (phase 8) — ONE publication model with the match
 * archive (phase 5): a retained MQTT message on the public brokers. The
 * organizer's app publishes a snapshot of a team's page; any phone that
 * knows the team's code (or its exact name) reads the retained copy. No
 * backend, no account: the page is exactly as fresh as the organizer's
 * last publish, and it lives while the broker keeps the retained message.
 *
 * What a page carries: the team's record (W/L/T/NR), its results and
 * upcoming fixtures (from the organizer's stored matches and tournaments),
 * the squad, and per-player career-on-that-phone numbers — enough for a
 * follower to see his team's story and find his own stats. It does NOT
 * carry ball-by-ball history: the page stays small enough for the public
 * brokers' retained-message limits.
 *
 * Topics: the canonical page lives at `cricketwithmoosa/v1/team/<CODE>`
 * and an alias at `cricketwithmoosa/v1/teambyname/<slug>` so a viewer can
 * also find a team by its exact name. Two different teams with the same
 * name would collide on the alias — the code topic is always the truth.
 */
export interface TeamPagePlayer {
  name: string;
  matches: number;
  runs: number;
  wickets: number;
  /** Boundary counts — carried for the viewer's own stats card (item 91). Absent on pages published by older apps. */
  fours?: number;
  sixes?: number;
  /** "33*" form, or "—" when he has not batted. */
  highest: string;
  /** "3/12" form, or null when he has not taken a wicket. */
  bestBowling: string | null;
  /** Last-5-innings form line ("8*, 16, 4*"), '' when he has not batted. */
  form: string;
}

export interface TeamPage {
  v: 1;
  kind: 'team';
  code: string;
  /** Pre-issue-44 follow code (id+name), so old followers still land here. */
  legacyCode?: string;
  name: string;
  colour: string;
  record: { played: number; won: number; lost: number; tied: number; noResult: number };
  topScorer?: { name: string; runs: number };
  topBowler?: { name: string; wickets: number };
  squad: string[];
  players: TeamPagePlayer[];
  /** Played matches, newest first: "Alpha Aces 126/4 beat Bravo Blasters 120/8". */
  results: string[];
  /** Unplayed fixtures involving the team: "v Bravo Blasters · Ramadan Cup". */
  fixtures: string[];
  /**
   * The team's next SCHEDULED match (item 88), when the organizer has one
   * planned with a day: the opponent line and its "Sat, 20 Dec · 5:30 PM"
   * when-text, both worked out at publish time (tournament fixtures carry
   * no dates, so this comes from the organizer's scheduled matches).
   */
  nextFixture?: { text: string; when?: string };
  updatedAt: number;
}

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

/**
 * A team's stable page code, derived from its stored id (FNV-1a hash into
 * the same unambiguous alphabet as live codes): the same team always gets
 * the same code on the organizer's phone, so the code can be printed,
 * shared on WhatsApp and typed by a follower months later.
 */
export function teamCodeFor(team: Pick<StoredTeam, 'id' | 'name'>): string {
  // Issue 44: the seed is the team's stored id ALONE. The name used to
  // ride in it, so renaming a team silently changed its follow code
  // and every follower's page went dead. The id never changes across
  // a rename, so neither does the code. Followers holding the old
  // (id+name) code are served by legacyTeamCodeFor below: the page is
  // published on that topic too, and carries it as legacyCode.
  return codeFromSeed(`team|${canonicalId(team.id)}`);
}

/** The pre-issue-44 code (id+name seed), for followers who already hold it. */
export function legacyTeamCodeFor(team: Pick<StoredTeam, 'id' | 'name'>): string {
  const id = canonicalId(team.id);
  const name = foldedText(team.name);
  const seed = id.includes('|') || name.includes('|')
    ? JSON.stringify([id, name])
    : `${id}|${name}`;
  return codeFromSeed(seed);
}

function codeFromSeed(seed: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  let out = '';
  let x = h >>> 0;
  for (let i = 0; i < 6; i++) {
    out += CODE_ALPHABET[x % CODE_ALPHABET.length];
    x = Math.floor(x / CODE_ALPHABET.length) + (i + 1) * 7919;
  }
  return out;
}

export const teamTopic = (code: string) => `cricketwithmoosa/v1/team/${canonicalCode(code)}`;
export const nameSlug = (name: string): string => {
  const slug = nameKeyOf(name).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  if (slug) return slug;
  // A name with no Latin letters/digits (Urdu, emoji) slugged to '' and
  // every such team shared the one alias topic — following one by name
  // could land on another. A stable hash of the name keeps them apart.
  let h = 0x811c9dc5;
  const seed = nameKeyOf(name);
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `team-${(h >>> 0).toString(36)}`;
};
export const teamNameTopic = (name: string) => `cricketwithmoosa/v1/teambyname/${nameSlug(name)}`;

const scoreText = (st: MatchState): string =>
  st.innings.map((inn) => `${st.setup.teams[inn.batting]?.short ?? ''} ${String(inn.runs)}/${String(inn.wickets)}`).join(' · ');

/**
 * Builds the page from the organizer's stored data: the same aggregation
 * the team history section uses (teamRecord over the team's finished
 * matches), the squad from My Teams, per-player numbers from playerStats
 * filtered to this team, and fixtures from the tournaments the team plays
 * in. Pure — the publisher and the tests both use it.
 */
export function teamPageData(
  team: StoredTeam,
  states: readonly MatchState[],
  tournaments: readonly Tournament[] = [],
  nextFixture?: { text: string; when?: string },
): TeamPage {
  const normName = (s: string) => nameKeyOf(s);
  const mine = states.filter((st) => st.setup.teams.some((t) => normName(t.name) === normName(team.name)));
  const record = teamRecord(team.name, mine);
  const rows = playerStats(mine).filter((r) => normName(r.team) === normName(team.name));
  const players: TeamPagePlayer[] = rows
    .map((r) => ({
      name: r.name,
      matches: r.matches,
      runs: r.runs,
      wickets: r.wickets,
      fours: r.fours,
      sixes: r.sixes,
      highest: r.innings > 0 ? `${String(r.highest)}${r.highestNotOut ? '*' : ''}` : '—',
      bestBowling: r.bestWickets > 0 ? `${String(r.bestWickets)}/${String(r.bestRuns)}` : null,
      form: formLine(batsmanForm(r.name, team.name, mine)),
    }))
    .sort((a, b) => b.runs - a.runs || b.wickets - a.wickets || a.name.localeCompare(b.name));
  // Results are newest first: the caller hands states newest-first
  // (allMatches order), so keep that order — sorting by title put the
  // alphabetically-last matches on the page and dropped the latest ones
  // past the cap.
  const finished = mine
    .filter((st) => st.result)
    .slice(0, 20)
    .map((st) => {
      const r = st.result;
      const verdict =
        r?.kind === 'won'
          ? `${st.setup.teams[r.winner]?.name ?? 'A team'} won by ${String(r.margin)} ${r.by === 'runs' ? 'runs' : 'wickets'}${r.superOver ? ' (Super Over)' : ''}`
          : r?.kind === 'tie'
            ? 'Match tied'
            : 'No result';
      return `${scoreText(st)} — ${verdict}`;
    });
  const fixtures: string[] = [];
  const stateById = new Map(states.map((st) => [canonicalId(st.setup.id), st]));
  for (const t of tournaments) {
    const mine2 = t.teams.find((x) => nameKeyOf(x.name) === nameKeyOf(team.name));
    if (!mine2) continue;
    for (const f of t.fixtures) {
      // A fixture whose match was created but not played is still an
      // upcoming fixture; only a finished one leaves the list.
      const linked = f.matchId && canonicalId(f.matchId) ? stateById.get(canonicalId(f.matchId)) : undefined;
      if (f.matchId && canonicalId(f.matchId) && (!linked || linked.result)) continue;
      if (canonicalId(f.home) !== canonicalId(mine2.id) && canonicalId(f.away) !== canonicalId(mine2.id)) continue;
      const other = t.teams.find((x) => canonicalId(x.id) === (canonicalId(f.home) === canonicalId(mine2.id) ? canonicalId(f.away) : canonicalId(f.home)));
      const stage = typeof f.stage === 'string' ? canonicalEnum(f.stage) : '';
      if (other) fixtures.push(`v ${canonicalText(other.name)} · ${canonicalText(t.name)}${stage === 'semi' ? ' · Semi-final' : stage === 'final' ? ' · Final' : ''}`);
    }
  }
  return {
    v: 1,
    kind: 'team',
    code: teamCodeFor(team),
    legacyCode: legacyTeamCodeFor(team),
    name: canonicalText(team.name).slice(0, 200).trimEnd() || 'Team',
    colour: canonicalId(team.colour).slice(0, 64) || '#D62828',
    record: { played: record.played, won: record.won, lost: record.lost, tied: record.tied, noResult: record.noResult },
     ...(record.topScorer && canonicalText(record.topScorer.name) ? { topScorer: { ...record.topScorer, name: canonicalText(record.topScorer.name).slice(0, 200).trimEnd() } } : {}),
     ...(record.topBowler && canonicalText(record.topBowler.name) ? { topBowler: { ...record.topBowler, name: canonicalText(record.topBowler.name).slice(0, 200).trimEnd() } } : {}),
    // Capped to isTeamPage's bounds: a 200-player squad / 101st player row
    // published a page every viewer rejected wholesale.
    // Deduped by the same key isTeamPage checks, before the cap: a
    // space-variant duplicate published a page every viewer rejected.
    squad: [...new Map(team.players.filter((p) => normName(p)).map((p) => [normName(p), p] as const)).values()].slice(0, 100).map((p) => canonicalText(p).slice(0, 200).trimEnd()),
    players: [...new Map(players.filter((p) => normName(p.name)).map((p) => [normName(p.name), p] as const)).values()].slice(0, 100).map((p) => ({ ...p, name: canonicalText(p.name).slice(0, 200).trimEnd() })),
    results: finished.map((r) => canonicalText(r)).filter(Boolean).map((r) => r.slice(0, 500)),
    fixtures: fixtures.map((f) => canonicalText(f)).filter(Boolean).slice(0, 20).map((f) => f.slice(0, 500)),
     ...(nextFixture && canonicalText(nextFixture.text) ? { nextFixture: { text: canonicalText(nextFixture.text).slice(0, 160), ...(nextFixture.when && canonicalText(nextFixture.when) ? { when: canonicalText(nextFixture.when).slice(0, 80) } : {}) } } : {}),
    updatedAt: Date.now(),
  };
}

export function isTeamPage(x: unknown): x is TeamPage {
  if (!isRecord(x)) return false;
  const p = x as Partial<TeamPage>;
  return (
    p.v === 1 &&
    typeof p.kind === 'string' && canonicalEnum(p.kind) === 'team' &&
    typeof p.code === 'string' && isCode(canonicalCode(p.code)) &&
    (p.legacyCode === undefined || (typeof p.legacyCode === 'string' && isCode(canonicalCode(p.legacyCode)))) && isText(p.name) && canonicalText(p.name).length > 0 && isText(p.colour, 64) && canonicalId(p.colour).length > 0 &&
    isRecord(p.record) && ['played', 'won', 'lost', 'tied', 'noResult'].every((key) => isCount((p.record as unknown as Record<string, unknown>)[key])) &&
    (p.topScorer === undefined || (isRecord(p.topScorer) && isText(p.topScorer.name) && canonicalText(p.topScorer.name).length > 0 && isCount(p.topScorer.runs))) &&
    (p.topBowler === undefined || (isRecord(p.topBowler) && isText(p.topBowler.name) && canonicalText(p.topBowler.name).length > 0 && isCount(p.topBowler.wickets))) &&
    isTextList(p.squad, 100, 200) && uniqueNames(p.squad) &&
    Array.isArray(p.players) && uniqueNames(p.players.map((pl) => (isRecord(pl) && typeof pl.name === 'string' ? pl.name : ''))) &&
    Array.isArray(p.players) && p.players.length <= 100 && p.players.every((player) =>
      isRecord(player) && isText(player.name) && canonicalText(player.name).length > 0 && isCount(player.matches) && isCount(player.runs) && isCount(player.wickets) &&
      isText(player.highest, 64) && (player.bestBowling === null || isText(player.bestBowling, 64)) && isText(player.form, 500) &&
      (player.fours === undefined || isCount(player.fours)) && (player.sixes === undefined || isCount(player.sixes))) &&
    isTextList(p.results, 200) && isTextList(p.fixtures, 200) &&
    (p.nextFixture === undefined ||
      (!!p.nextFixture &&
        typeof p.nextFixture.text === 'string' && canonicalText(p.nextFixture.text).length > 0 &&
        p.nextFixture.text.length <= 160 &&
        (p.nextFixture.when === undefined || (typeof p.nextFixture.when === 'string' && canonicalText(p.nextFixture.when).length > 0 && p.nextFixture.when.length <= 80)))) &&
    isStamp(p.updatedAt)
  );
}

export function cleanTeamPage(page: TeamPage): TeamPage {
  page.v = 1;
  page.code = canonicalCode(page.code);
  if (page.legacyCode) page.legacyCode = canonicalCode(page.legacyCode);
  page.name = canonicalText(page.name);
  page.colour = healColour(page.colour);
  page.updatedAt = canonicalStamp(page.updatedAt);
  for (const key of ['played', 'won', 'lost', 'tied', 'noResult'] as const) {
    page.record[key] = canonicalNumber(page.record[key]);
  }
  if (page.topScorer) page.topScorer.runs = canonicalNumber(page.topScorer.runs);
  if (page.topBowler) page.topBowler.wickets = canonicalNumber(page.topBowler.wickets);
  page.players = page.players.map((pl) => ({
    ...pl,
    matches: canonicalNumber(pl.matches), runs: canonicalNumber(pl.runs), wickets: canonicalNumber(pl.wickets),
    ...(pl.fours !== undefined ? { fours: canonicalNumber(pl.fours) } : {}),
    ...(pl.sixes !== undefined ? { sixes: canonicalNumber(pl.sixes) } : {}),
  }));
  return page;
}

const MAX_PAGE_BYTES = 60_000;

/** Publishes the page (retained) on both topics, best-effort on both brokers. */
export function publishTeamPage(page: TeamPage): boolean {
  const payload = JSON.stringify(page);
  if (new TextEncoder().encode(payload).length > MAX_PAGE_BYTES) return false;
  const clients = BROKERS.map((url) => new MqttClient({ url, clientId: randomId('cwm-tp') }));
  for (const c of clients) {
    c.publish(teamTopic(page.code), payload);
    // Old followers hold the legacy code (issue 44): same page there.
    if (page.legacyCode && page.legacyCode !== page.code) c.publish(teamTopic(page.legacyCode), payload);
    c.publish(teamNameTopic(page.name), payload);
    c.closeAfterFlush(2500);
  }
  return true;
}

/** Rename (issue 44): only the old NAME alias comes down. The follow
 * code is stable across a rename, so clearing the code topics (the old
 * behaviour) killed every follower for a name change. The retained
 * page shows the old name until the organizer republishes, exactly
 * like any other team edit. */
export function unpublishTeamNameAlias(name: string): void {
  const clients = BROKERS.map((url) => new MqttClient({ url, clientId: randomId('cwm-tp') }));
  for (const c of clients) {
    c.publish(teamNameTopic(name), '');
    c.closeAfterFlush(2500);
  }
}

/** Takes a team's page down (deleted): empty retained publishes clear all topics. */
export function unpublishTeamPage(team: Pick<StoredTeam, 'id' | 'name'>): void {
  const clients = BROKERS.map((url) => new MqttClient({ url, clientId: randomId('cwm-tp') }));
  for (const c of clients) {
    c.publish(teamTopic(teamCodeFor(team)), '');
    c.publish(teamTopic(legacyTeamCodeFor(team)), '');
    c.publish(teamNameTopic(team.name), '');
    c.closeAfterFlush(2500);
  }
}

/** Follows a team page by topic; calls back with each newer page. Returns an unsubscribe. */
export function watchTeamPageTopic(topic: string, onPage: (p: TeamPage) => void, onConnected?: (connected: boolean) => void): () => void {
  topic = canonicalId(topic);
  let newest = 0;
  let active = true;
  const up = new Set<number>();
  const clients = BROKERS.map(
    (url, i) =>
      new MqttClient({
        url,
        clientId: randomId('cwm-tw'),
        onStatus: (connected) => {
          if (!active) return;
          if (connected) up.add(i);
          else up.delete(i);
          onConnected?.(up.size > 0);
        },
        onMessage: (receivedTopic, payload) => {
          if (!active || receivedTopic !== topic || !fitsPayload(payload, MAX_PAGE_BYTES)) return;
          try {
            const parsed: unknown = parseJsonText(payload);
            if (isTeamPage(parsed) && (topic === teamTopic(parsed.code) || (parsed.legacyCode && topic === teamTopic(parsed.legacyCode)) || topic === teamNameTopic(parsed.name)) && parsed.updatedAt > newest) {
              newest = parsed.updatedAt;
              onPage(cleanTeamPage(parsed));
            }
          } catch {
            // A malformed message on a public broker is simply ignored.
          }
        },
      }),
  );
  for (const c of clients) c.subscribe(topic);
  return () => {
    active = false;
    for (const c of clients) c.close();
  };
}

export const watchTeamPage = (code: string, onPage: (p: TeamPage) => void, onConnected?: (c: boolean) => void) =>
  watchTeamPageTopic(teamTopic(code), onPage, onConnected);

export const watchTeamByName = (name: string, onPage: (p: TeamPage) => void, onConnected?: (c: boolean) => void) =>
  watchTeamPageTopic(teamNameTopic(name), onPage, onConnected);
