/**
 * One Back claim for the whole app, shared by every screen.
 *
 * A per-screen claim is not enough: a fast double tap on Back pops the
 * top screen, and the second tap then lands on the Back button of the
 * screen underneath (same corner, already mounted) and pops that too.
 * The plain screens (dashboard, design, directory, future, privacy,
 * remote, stats, teams, tournaments, …) had no claim at all, and the
 * busy-locked screens only locked while their async ran — idle, they
 * double-popped the same way. The stack header had its own 1 s ref in
 * the layout, but it did not cover a custom in-screen Back followed by
 * the header (or the reverse) on the screen underneath.
 *
 * So the timestamp lives at module level: any Back — custom row, stack
 * header, camera tool, wizard step-back, scan-view close — claims it,
 * and any other Back within 1 s is ignored, whichever screen it is on.
 * The wizards' Next/Create/Save share it too: a double tap on the last
 * Next fell through to Create Match / Create Team in the same footer
 * spot, and a step-back double tap skipped a step or popped the wizard.
 * Busy locks still run first, so a tap refused by a lock does not
 * consume the claim and Back works the moment the lock clears.
 *
 * Programmatic pops (save finished, authorize return, delete finished)
 * use markBack(): they always happen, but they stamp the claim so the
 * tap that was already on its way cannot pop the screen underneath.
 *
 * Android hardware back claims the same timestamp: CameraStudio's
 * focused handler (47C) and the root layout's plain-screen handler
 * (48C) both claimBack() before popping, so a fast second hardware
 * press is eaten exactly like a fast second Back tap.
 *
 * 49C: the root handler cannot see a plain screen's busy lock or its
 * non-modal layers (wizard step, scan view, preview, selection), so
 * hardware back popped straight past both while the in-screen Back
 * refused / peeled. The focused screen registers a back layer (see
 * useBackLayer) and the root asks it before popping: a busy lock eats
 * the press without consuming the claim (the lock rule above), a
 * layer peels with the same claim/mark its in-screen close uses.
 */
let lastBackAt = 0;

/** True (and claims) when no Back has happened in the last second. */
export function claimBack(now: number = Date.now()): boolean {
  if (now - lastBackAt < 1000) return false;
  lastBackAt = now;
  return true;
}

/** Stamp the claim without checking: for pops the app itself makes. */
export function markBack(now: number = Date.now()): void {
  lastBackAt = now;
}

/**
 * A focused screen's hardware-back layer: return true when the press
 * is consumed here (busy lock eating it, or a non-modal layer
 * peeling), false to let the root handler pop as usual.
 */
export type BackLayer = () => boolean;

const backLayers: BackLayer[] = [];

/** Register a layer; returns its unregister. Newest layer asks first,
 *  so a sub-layer (the move panel inside the team wizard) peels
 *  before the screen's own step-back. */
export function pushBackLayer(layer: BackLayer): () => void {
  backLayers.push(layer);
  return () => {
    const i = backLayers.indexOf(layer);
    if (i >= 0) backLayers.splice(i, 1);
  };
}

/** True when some registered layer consumed the hardware press. */
export function runBackLayer(): boolean {
  for (let i = backLayers.length - 1; i >= 0; i -= 1) {
    if (backLayers[i]?.()) return true;
  }
  return false;
}

/**
 * 50C: a focused CameraStudio owns hardware back wherever it is
 * mounted. The owner route (/camera/[id]) was exempted by pathname
 * in the root handler, but a joining phone mounts the same studio
 * inline on /remote/[code] — there the root handler re-registered a
 * tick after returning from a screen pushed over the camera (Pro /
 * Edit / Videos) landed ON TOP of the studio's focused handler and
 * popped the whole remote route, bypassing the preparing lock and
 * the Adjust/scoring peel. The studio now notes its ownership for
 * exactly its focused-handler lifetime and the root returns false
 * (falls through to the studio's handler) on any route, the same
 * untouched precedence /camera/ always had. Blurred under a pushed
 * screen the note is gone, so that screen's back is the root's.
 */
const cameraBackOwners = new Set<object>();

/** Note camera ownership of hardware back; returns its release. */
export function pushCameraBackOwner(): () => void {
  const token = {};
  cameraBackOwners.add(token);
  return () => {
    cameraBackOwners.delete(token);
  };
}

/** True while a focused CameraStudio owns hardware back. */
export function cameraBackOwned(): boolean {
  return cameraBackOwners.size > 0;
}
