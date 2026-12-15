import { BROKERS } from './brokers';
import { MqttClient } from './mqtt';
import { randomId } from './random';
import { cleanTeamPage, isTeamPage, type TeamPage } from './teamPage';
import { fitsPayload, isCode, keepNewest, canonicalCode, nameKeyOf , parseJsonText} from './inputLimits';

/**
 * Team search by NAME (item 87) — the viewer types part of a name and gets
 * every published team that fits, instead of needing the team's code.
 *
 * There is no registry and no server: the search reads the same retained
 * publications the follow-by-code route reads, all of them at once
 * (`cricketwithmoosa/v1/team/+`), and matches on this phone. Two honest
 * consequences: only teams an organizer has actually published can ever
 * appear, and the list is only as fresh as the brokers' retained copies.
 * The code route stays as the fallback — it is exact where a name can be
 * shared by two teams.
 */
const TEAMS_ALL = 'cricketwithmoosa/v1/team/+';
/** A busy broker must not grow the list without bound (the tournament directory's cap, doubled for smaller pages). */
const MAX_TEAMS = 120;

const norm = (s: string): string => nameKeyOf(s);

/**
 * How well a team name fits a typed query: 0 = the whole name, 1 = the name
 * starts with it, 2 = it appears inside the name, -1 = no fit. Matching is
 * case- and spacing-insensitive; a multi-word query also fits when every
 * word appears somewhere in the name (score 2).
 */
export function teamNameScore(name: string, query: string): number {
  const n = norm(name);
  const q = norm(query);
  if (!q) return -1;
  if (n === q) return 0;
  if (n.startsWith(q)) return 1;
  if (n.includes(q)) return 2;
  const words = q.split(' ').filter(Boolean);
  if (words.length > 1 && words.every((w) => n.includes(w))) return 2;
  return -1;
}

/** The published teams that fit a typed name, best fit first, then A–Z. */
export function matchTeams(pages: readonly TeamPage[], query: string, limit = 20): TeamPage[] {
  if (!norm(query)) return [];
  return pages
    .map((page) => ({ page, score: teamNameScore(page.name, query) }))
    .filter((x) => x.score >= 0)
    .sort((a, b) => a.score - b.score || a.page.name.localeCompare(b.page.name))
    .slice(0, limit)
    .map((x) => x.page);
}

/**
 * Every published team page, freshest copy per code, newest first — the
 * tournament directory's watcher with the team family of topics. An empty
 * retained payload (a page taken down) removes the team.
 */
export function watchTeamDirectory(onPages: (pages: TeamPage[]) => void, onConnected?: (connected: boolean) => void): () => void {
  const pages = new Map<string, TeamPage>();
  let active = true;
  const up = new Set<number>();
  const emit = () => onPages([...pages.values()].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, MAX_TEAMS));
  const clients = BROKERS.map(
    (url, i) =>
      new MqttClient({
        url,
        clientId: randomId('cwm-ts'),
        onStatus: (connected) => {
          if (!active) return;
          if (connected) up.add(i);
          else up.delete(i);
          onConnected?.(up.size > 0);
        },
        onMessage: (topic, payload) => {
          if (!active) return;
          const code = topic.split('/').pop() ?? '';
          if (!isCode(code) || topic !== `cricketwithmoosa/v1/team/${code}` || !fitsPayload(payload, 60_000)) return;
          if (!payload) {
            if (pages.delete(code)) emit();
            return;
          }
          try {
            const parsed: unknown = parseJsonText(payload);
            if (!isTeamPage(parsed) || canonicalCode(parsed.code) !== code) return;
            cleanTeamPage(parsed);
            parsed.code = code;
            if (keepNewest(pages, code, parsed, MAX_TEAMS)) emit();
          } catch {
            // Anything malformed on a public broker is ignored.
          }
        },
      }),
  );
  for (const c of clients) c.subscribe(TEAMS_ALL);
  return () => {
    active = false;
    for (const c of clients) c.close();
  };
}
