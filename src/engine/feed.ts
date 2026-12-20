import { inningsQuotaOvers, oversText, replay } from './replay';
import type { BallMark, MatchEvent, MatchSetup, MatchState, PlayerId } from './types';

export type Lang = 'ur' | 'en';

export type FeedItem =
  | { kind: 'ball'; id: string; over: string; mark: BallMark; text: string; note: string | null; score: string }
  | { kind: 'over'; id: string; over: number; runs: number; wickets: number; team: string; score: string; crr: string; bowler: string; batters: string }
  | { kind: 'moment'; id: string; tone: 'gold' | 'wicket' | 'info'; title: string; text: string };

const pick = (options: string[], n: number) => options[n % options.length] ?? options[0] ?? '';

const HOW: Record<Lang, Record<string, string>> = {
  ur: { caught: 'catch out', bowled: 'bowled', runout: 'run out', lbw: 'LBW', stumped: 'stumped', hitwicket: 'hit wicket' },
  en: { caught: 'caught', bowled: 'bowled', runout: 'run out', lbw: 'LBW', stumped: 'stumped', hitwicket: 'hit wicket' },
};

/** One delivery in words. Lines rotate by ball number so the same event never reads the same twice running. */
function ballLine(b: BallMark, bat: string, bowl: string, n: number, lang: Lang): string {
  const how = HOW[lang][b.dismissal ?? ''] ?? 'out';
  if (lang === 'en') {
    switch (b.kind) {
      case 'six':
        return pick([`SIX! ${bat} launches ${bowl} over the rope!`, `That's huge — ${bat} clears the boundary.`, `SIX! ${bowl} can only watch it sail away.`], n);
      case 'four':
        return pick([`FOUR! ${bat} finds the gap beautifully.`, `Cracking shot, races away to the fence.`, `FOUR — ${bat} times it to perfection.`], n);
      case 'wicket':
        if (b.dismissal === 'retired') return `${bat} retires and walks off.`;
        return pick([`OUT! ${bat} ${how} — ${bowl} strikes!`, `WICKET! ${bat} has to go, ${how}.`, `${bowl} gets the breakthrough — ${bat} ${how}!`], n);
      case 'extra':
        return b.label.startsWith('Wd') ? `Wide from ${bowl}, down the leg side.` : b.label.startsWith('Nb') ? `No-ball! Free hit coming up.` : `${b.label} — extras added.`;
      case 'dot':
        return pick([`Dot ball. Tight from ${bowl}.`, `Defended solidly by ${bat}.`, `No run — the pressure builds.`], n);
      default:
        return b.runs === 1 ? pick([`${bat} works it away for a single.`, `Quick single taken.`], n) : `${String(b.runs)} runs — good running by ${bat}.`;
    }
  }
  switch (b.kind) {
    case 'six':
      return pick([`CHHAKKA! ${bat} ne ${bowl} ki ball maidan se bahar maar di!`, `SIX! ${bat} ka zabardast shot!`, `Upar se 6! ${bowl} sar pakar ke khare hain.`], n);
    case 'four':
      return pick([`CHAUKA! ${bat} ka khoobsurat shot boundary tak.`, `FOUR! Gap dhoond liya ${bat} ne.`, `4 run — ${bowl} ki ball seedhi rassi par.`], n);
    case 'wicket':
      if (b.dismissal === 'retired') return `${bat} retire ho kar wapas ja rahe hain.`;
      return pick([`OUT! ${bat} ${how} — ${bowl} ko wicket!`, `WICKET! ${bat} wapas pavilion, ${how}.`, `${bowl} ne kaam kar dikhaya — ${bat} ${how}!`], n);
    case 'extra':
      return b.label.startsWith('Wd') ? `Wide! ${bowl} ki ball line se bahar.` : b.label.startsWith('Nb') ? `No-ball! Agli ball free hit.` : `${b.label} — extra run.`;
    case 'dot':
      return pick([`Dot ball. ${bowl} ki tight bowling.`, `Koi run nahi — ${bat} ne rok di.`, `${bowl} ka dabao barh raha hai.`], n);
    default:
      return b.runs === 1 ? pick([`${bat} ne ek run le liya.`, `Aaram se ek run.`], n) : `${String(b.runs)} run — ${bat} ki tez daud.`;
  }
}

/**
 * The full commentary of a match, newest first, as on an international match centre: every ball
 * with its over number and score, an end-of-over summary, and the moments that matter — fifties,
 * hundreds, 50 and 100 partnerships, innings breaks, the result — plus what the chase needs when
 * it gets close. Built by replaying the events, so it always agrees with the scorebook.
 */
export function feed(setup: MatchSetup, events: readonly MatchEvent[], lang: Lang = 'en'): FeedItem[] {
  const out: FeedItem[] = [];
  const names = new Map(setup.teams.flatMap((t) => t.players.map((p) => [p.id, p.name] as const)));
  const nm = (id: PlayerId | undefined | null) => names.get(id ?? '') ?? (lang === 'en' ? 'Batter' : 'Batter');
  const bpo = setup.rules.ballsPerOver;
  const ur = lang === 'ur';

  let prevInnings = 1;
  let prevDeliveries = 0;
  const oversSeen: number[] = [];
  let prevResult = false;
  const runsOf = new Map<string, number>();
  let prevPship = 0;
  let step = 0;

  replay(setup, events, (st: MatchState) => {
    step++;
    const inn = st.current;
    const idx = st.innings.length;

    // The innings the last ball belongs to (a ball that ends the first innings is in innings 1).
    let ballInn = inn;
    let delivered = 0;
    for (const i of st.innings) delivered += i.thisOver.length + i.overs.reduce((a, o) => a + o.length, 0);
    if (delivered > prevDeliveries) {
      for (let i = st.innings.length - 1; i >= 0; i--) {
        const cand = st.innings[i];
        if (cand && (cand.thisOver.length || cand.overs.length)) {
          ballInn = cand;
          break;
        }
      }
      const b = ballInn.thisOver[ballInn.thisOver.length - 1] ?? ballInn.overs[ballInn.overs.length - 1]?.at(-1);
      if (b) {
        const legal = ballInn.legalBalls;
        const overNo = Math.floor(Math.max(0, legal - (b.legal ? 1 : 0)) / bpo);
        const ballNo = b.legal ? ((legal - 1) % bpo) + 1 : (legal % bpo) + 1;
        let note: string | null = null;
        if (st.target !== null && ballInn === inn && !st.result) {
          const need = st.target - inn.runs;
          const left = inningsQuotaOvers(st, inn) * bpo - inn.legalBalls;
          if (need > 0 && (need <= 30 || left <= 18)) note = ur ? `Ab ${String(left)} balls par ${String(need)} chahiye` : `Need ${String(need)} off ${String(left)}`;
        }
        out.push({
          kind: 'ball',
          id: `b-${String(step)}`,
          over: `${String(overNo)}.${String(ballNo)}`,
          mark: b,
          text: ballLine(b, nm(b.batter), nm(b.bowler), step, lang),
          note,
          score: `${String(ballInn.runs)}-${String(ballInn.wickets)}`,
        });

        // Batter milestones
        const card = ballInn.batters.find((c) => c.player === b.batter);
        if (card) {
          const before = runsOf.get(card.player) ?? 0;
          for (const mark of [100, 50]) {
            if (card.runs >= mark && before < mark) {
              out.push({
                kind: 'moment',
                id: `m-${String(step)}-${String(mark)}`,
                tone: 'gold',
                title: mark === 100 ? 'HUNDRED!' : 'FIFTY!',
                text: ur
                  ? `${nm(card.player)} ke ${String(card.runs)} run, ${String(card.balls)} balls par — ${String(card.fours)} chauke, ${String(card.sixes)} chhakke.`
                  : `${nm(card.player)} brings up ${String(mark)} — ${String(card.runs)} off ${String(card.balls)} (${String(card.fours)}x4, ${String(card.sixes)}x6).`,
              });
              break;
            }
          }
          runsOf.set(card.player, card.runs);
        }

        // Partnership milestones
        const lastFow = ballInn.fallOfWickets[ballInn.fallOfWickets.length - 1];
        const pship = b.kind === 'wicket' ? 0 : ballInn.runs - (lastFow?.runs ?? 0);
        for (const mark of [100, 50]) {
          if (pship >= mark && prevPship < mark) {
            out.push({
              kind: 'moment',
              id: `p-${String(step)}-${String(mark)}`,
              tone: 'gold',
              title: ur ? `${String(mark)} KI PARTNERSHIP` : `${String(mark)} PARTNERSHIP`,
              text: ur ? `${nm(ballInn.striker)} aur ${nm(ballInn.nonStriker)} ki shandar saajhedari.` : `${nm(ballInn.striker)} and ${nm(ballInn.nonStriker)} building nicely.`,
            });
            break;
          }
        }
        prevPship = pship;

        // End of over (also the over that ends an innings)
        const at = st.innings.indexOf(ballInn);
        if (ballInn.overs.length > (oversSeen[at] ?? 0)) {
          const done = ballInn.overs[ballInn.overs.length - 1] ?? [];
          const runs = done.reduce((s, x) => s + x.runs + (x.label.startsWith('Wd') ? setup.rules.wideRuns : x.label.startsWith('Nb') ? setup.rules.noBallRuns : 0), 0);
          const wkts = done.filter((x) => x.kind === 'wicket' && x.dismissal !== 'retired').length;
          const lastBowlerId = done[done.length - 1]?.bowler;
          const bw = ballInn.bowlers.find((x) => x.player === lastBowlerId);
          const bats = [ballInn.striker, ballInn.nonStriker]
            .filter((id): id is string => !!id)
            .map((id) => {
              const c = ballInn.batters.find((x) => x.player === id);
              return `${nm(id)} ${String(c?.runs ?? 0)} (${String(c?.balls ?? 0)})`;
            })
            .join(' · ');
          out.push({
            kind: 'over',
            id: `o-${String(step)}`,
            over: ballInn.overs.length,
            runs,
            wickets: wkts,
            team: setup.teams[ballInn.batting].short,
            score: `${String(ballInn.runs)}-${String(ballInn.wickets)}`,
            crr: ((ballInn.runs * bpo) / Math.max(1, ballInn.legalBalls)).toFixed(2),
            bowler: bw ? `${nm(bw.player)} ${oversText(bw.balls, bpo)}-${String(bw.maidens)}-${String(bw.runs)}-${String(bw.wickets)}` : '',
            batters: bats,
          });
        }
        oversSeen[at] = ballInn.overs.length;
      }
      prevDeliveries = delivered;
    }

    // Innings break: the first innings closed when a second one appears.
    if (idx > prevInnings) {
      const first = st.innings[0];
      if (first) {
        const team = setup.teams[first.batting].name;
        out.push({
          kind: 'moment',
          id: `inn-${String(step)}`,
          tone: 'info',
          title: ur ? 'INNINGS KHATAM' : 'INNINGS BREAK',
          text: ur
            ? `${team} ${String(first.runs)}-${String(first.wickets)} (${oversText(first.legalBalls, bpo)}). Jeet ke liye ${String(first.runs + 1)} chahiye.`
            : `${team} ${String(first.runs)}-${String(first.wickets)} (${oversText(first.legalBalls, bpo)}). Target ${String(first.runs + 1)}.`,
        });
      }
      prevInnings = idx;
      prevPship = 0;
    }

    if (st.result && !prevResult) {
      const r = st.result;
      out.push({
        kind: 'moment',
        id: `r-${String(step)}`,
        tone: 'gold',
        title: ur ? 'NATIJA' : 'RESULT',
        text:
          r.kind === 'won'
            ? ur
              ? `${setup.teams[r.winner].name} ${String(r.margin)} ${r.by === 'runs' ? 'run' : 'wicket'} se jeet gaye${r.superOver ? ' (Super Over)' : ''}!`
              : `${setup.teams[r.winner].name} win by ${String(r.margin)} ${r.by === 'runs' ? 'runs' : 'wickets'}${r.superOver ? ' (Super Over)' : ''}!`
            : r.kind === 'tie'
              ? ur
                ? 'Match tie ho gaya!'
                : 'The match is tied!'
              : ur
                ? 'Match ka natija nahi nikla.'
                : 'No result.',
      });
      prevResult = true;
    }
  });

  return out.reverse();
}
