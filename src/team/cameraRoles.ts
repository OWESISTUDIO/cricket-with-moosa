import type { OwnerRole } from './protocol';
import { canonicalId, canonicalEnum } from '@/live/inputLimits';

/** One camera phone, as the owner knows it. */
export interface CameraPresence {
  id: string;
  role: 'main' | 'second';
  ip: string;
  port: number;
  seenAt: number;
  /** The owner's own phone filming — always Camera 1. */
  local?: boolean;
}

/**
 * Which cameras hold which role after one announces itself. The first camera
 * is Camera 1 (it streams to YouTube/Facebook); the second is Camera 2 (it
 * feeds Camera 1 over the LAN). A third phone gets no role and no order, so
 * it can never stream by accident — that is the `null` return.
 *
 * The owner's own phone filming is always Camera 1: if it opens after a
 * remote Camera 1, the remote one is demoted to Camera 2 and both orders are
 * re-sent. In "Stream + score" (ownerRole 'both') a joined phone is only
 * ever the second angle, never the streamer, no matter who announced first.
 *
 * The demoted former streamer is always the phone kept as Camera 2, even
 * when a second camera already held that slot: it is the one holding the
 * stream addresses, so it must receive the feeder order (no addresses, live
 * false) that stops it streaming. Keeping the old Camera 2 and dropping the
 * demoted phone as a "spare" left it streaming to the owner's accounts, and
 * returning early without saving the demotion (the old code, when the second
 * slot was taken) left it recorded as Camera 1 outright.
 */
export function assignCamera(
  existing: readonly CameraPresence[],
  presence: Omit<CameraPresence, 'role'>,
  ownerRole: OwnerRole | undefined,
  now: number,
): CameraPresence[] | null {
  presence = { ...presence, id: canonicalId(presence.id), ip: canonicalId(presence.ip) };
  ownerRole = typeof ownerRole === 'string' ? (canonicalEnum(ownerRole) as OwnerRole) : ownerRole;
  const healed = existing.map((c) => ({
    ...c,
    id: canonicalId(c.id),
    ip: canonicalId(c.ip),
    role: (typeof c.role === 'string' ? canonicalEnum(c.role) : c.role) as CameraPresence['role'],
  }));
  const self = healed.find((c) => c.id === presence.id);
  let list = healed.filter((c) => c.id !== presence.id);
  if (presence.local) {
    // The owner's phone takes Camera 1; a remote Camera 1 becomes Camera 2.
    // The demoted streamer is the phone kept as Camera 2 (it holds the
    // stream addresses and must get the feeder order that stops it) —
    // slicing [local, ...list] dropped it instead whenever the old
    // Camera 2 happened to sit before it in the list.
    const demoted = list.find((c) => c.role === 'main' && !c.local);
    list = list
      .map((c) => (c.role === 'main' ? { ...c, role: 'second' as const } : c))
      .filter((c) => !demoted || c.role !== 'second' || c.id === demoted.id);
    list.unshift({ ...presence, role: 'main', seenAt: now });
  } else if (ownerRole === 'both') {
    const demoted = list.find((c) => c.role === 'main' && !c.local);
    list = list.map((c) => (c.role === 'main' && !c.local ? { ...c, role: 'second' as const } : c));
    if (self?.role === 'main' && !self.local) {
      // This phone was the streamer: it becomes Camera 2 and any phone that
      // was feeding it is the spare now.
      list = list.filter((c) => c.role !== 'second');
      list.push({ ...presence, role: 'second', seenAt: now });
    } else if (demoted) {
      // Another phone was the streamer: it keeps Camera 2 (see above) and
      // this announcer is the spare — but the demotion itself is saved and
      // published, never discarded.
      list = list.filter((c) => c.role !== 'second' || c.id === demoted.id);
    } else if (list.some((c) => c.role === 'second')) {
      return null; // the angle is taken — this phone is a spare
    } else {
      list.push({ ...presence, role: 'second', seenAt: now });
    }
  } else if (!list.some((c) => c.role === 'main')) {
    list.push({ ...presence, role: 'main', seenAt: now });
  } else if (list.some((c) => c.role === 'second')) {
    // Both roles are taken: this phone is a spare and gets no order.
    return null;
  } else {
    list.push({ ...presence, role: 'second', seenAt: now });
  }
  return list.slice(0, 2);
}
