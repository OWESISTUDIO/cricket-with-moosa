package expo.modules.livestudio

/** Piece times and the camera-local event stamp are wall-clock milliseconds. */
internal object ReplayTiming {
  // Allow the last few frames still in the hardware encoder at a live tap.
  const val TAIL_MS = 500L

  fun holder(history: List<Triple<String, Long, Long>>, target: Long): Triple<String, Long, Long>? =
    history.lastOrNull { target in it.second..it.third }
      ?: history.lastOrNull { target > it.third && target - it.third <= TAIL_MS }

  fun end(holder: Triple<String, Long, Long>, target: Long): Long =
    minOf(holder.third, target + 750L)
}
