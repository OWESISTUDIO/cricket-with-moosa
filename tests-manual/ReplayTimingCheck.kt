package expo.modules.livestudio

// JVM-only check. Compile with ReplayTiming.kt, then run ReplayTimingCheckKt.
fun main() {
  val wicket = Triple("wicket.mp4", 1000L, 16000L)
  val next = Triple("next.mp4", 18000L, 35000L)
  val history = listOf(wicket, next)
  check(ReplayTiming.holder(emptyList(), 14000) == null)
  check(ReplayTiming.holder(history, 999) == null)
  repeat(20) {
    check(ReplayTiming.holder(history, 14000) == wicket)
    check(ReplayTiming.end(wicket, 14000) == 14750L)
  }
  check(ReplayTiming.holder(history, 16075) == wicket)
  check(ReplayTiming.end(wicket, 16075) == 16000L)
  check(ReplayTiming.holder(history, 17000) == null)
  check(ReplayTiming.holder(history, 18000) == next)
  check(ReplayTiming.holder(history, 36000) == null)
  check(ReplayTiming.holder(history + Triple("replacement", 34000L, 36000L), 34500)?.first == "replacement")
  println("ReplayTiming checks passed")
}
