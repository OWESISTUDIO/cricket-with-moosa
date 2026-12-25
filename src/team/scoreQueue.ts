import type { MatchEvent } from '@/engine/types';
import type { CommandBody } from './protocol';

/**
 * The joining scorer's send queue: a tap never waits on the owner's
 * ack. Each ball/undo is one small signed command (the delta the
 * helper has always sent — never a snapshot) and the ack is the light
 * {n, ok, mac}; what locked the pad was awaiting that ack before the
 * next tap could go. Now taps queue here and return at once, while
 * the commands themselves still go one at a time, each with the base
 * the owner will hold when it lands: the snapshot count plus every
 * queued tap before it (+1 a ball, -1 an undo). Only the first queued
 * command carries the snapshot's scoreRevision — after it lands the
 * revision is the owner's new one, which this phone learns from the
 * next delta, so the rest rely on the base count alone.
 *
 * If a command is refused or unanswered, the predicted bases behind
 * it are wrong, so the queue drops what is waiting and surfaces the
 * problem instead of stacking balls on a score that is not there.
 * The next snapshot delta re-bases the count.
 */
export interface ScoreQueueDeps {
  /** Sends one signed command; resolves with the owner's ack verdict. */
  send: (body: CommandBody) => Promise<{ ok: boolean; why?: string }>;
  /** The event count + revision of the latest snapshot this phone holds. */
  base: () => { count: number; revision?: string };
  /** A queued tap did not land: the line to show the scorer. */
  onProblem: (why: string) => void;
  /** A command landed (the owner is answering). */
  onLanded?: () => void;
}

const MAX_QUEUED = 12;

export class ScoreSendQueue {
  private chain: Promise<void> = Promise.resolve();
  private queued = 0;
  /** Net event-count change of taps sent/queued but not yet in a snapshot. */
  private predicted = 0;
  /** Snapshot count the prediction is anchored on, until a snapshot catches up. */
  private anchor: number | null = null;
  private anchorRevision: string | undefined;
  private generation = 0;

  constructor(private readonly deps: ScoreQueueDeps) {}

  get pending(): number {
    return this.queued;
  }

  record(ev: MatchEvent): Promise<string | null> {
    return this.enqueue({ op: 'ball', ev }, 1);
  }

  undo(): Promise<string | null> {
    return this.enqueue({ op: 'undo' }, -1);
  }

  /** The join changed/closed: queued taps for the old match never go out. */
  reset(): void {
    this.generation += 1;
    this.queued = 0;
    this.predicted = 0;
    this.anchor = null;
    this.anchorRevision = undefined;
  }

  private enqueue(part: { op: 'ball'; ev: MatchEvent } | { op: 'undo' }, step: 1 | -1): Promise<string | null> {
    if (this.queued >= MAX_QUEUED) {
      return Promise.resolve('The owner’s phone is behind — wait for the score to catch up, then tap again.');
    }
    const gen = this.generation;
    const first = this.queued === 0;
    this.queued += 1;
    // The base is fixed at tap time: by the time this command goes
    // out, a delta may already have moved the snapshot count past the
    // taps before it, and reading it then would double-count them.
    const { count, revision } = this.deps.base();
    const expected = this.anchor === null ? null : this.anchor + this.predicted;
    if (this.anchor === null ||
        (this.queued === 1 && expected !== null &&
          (count > expected || (count === expected && revision !== this.anchorRevision)))) {
      // No prediction running, the snapshot has caught up with it
      // (same count, new revision), or scoring moved past it.
      this.anchor = count;
      this.anchorRevision = revision;
      this.predicted = 0;
    }
    const base = this.anchor + this.predicted;
    this.predicted += step;
    this.chain = this.chain.then(async () => {
      if (gen !== this.generation) return;
      const body: CommandBody = {
        ...part,
        base,
        ...(first && revision ? { revision } : {}),
      } as CommandBody;
      let ack: { ok: boolean; why?: string };
      try {
        ack = await this.deps.send(body);
      } catch {
        ack = { ok: false, why: 'That did not work. Tap again.' };
      }
      if (gen !== this.generation) return;
      this.queued = Math.max(0, this.queued - 1);
      if (ack.ok) {
        this.deps.onLanded?.();
        return;
      }
      // Refused/unanswered: every predicted base behind this tap is
      // wrong. Drop the waiting taps, say why, and let the next
      // snapshot delta re-base the count.
      this.generation += 1;
      this.queued = 0;
      this.predicted = 0;
      this.anchor = null;
      this.anchorRevision = undefined;
      this.deps.onProblem(ack.why ?? 'That did not work. Tap again.');
    });
    // The tap is free at once; the ack lands in the background.
    return Promise.resolve(null);
  }
}
