package expo.modules.livestudio
fun main() {
  val feed = FileAudioFeed()
  val mic = byteArrayOf(99,99,99,99)
  fun output(vararg expected: Byte) = check(feed.effect.process(mic).contentEquals(expected))
  output(99,99,99,99)
  feed.mirrorOnly = true
  output(0,0,0,0)
  val first = feed.startExternal()
  feed.pushExternal(first, byteArrayOf(1,2))
  output(1,2,0,0)
  feed.stopExternal(first)
  output(0,0,0,0)
  val second = feed.startExternal()
  feed.pushExternal(first, byteArrayOf(10,11))
  feed.pushExternal(second, byteArrayOf(3,4,5,6,7,8))
  feed.stopExternal(first)
  output(3,4,5,6)
  feed.clearExternal(second)
  output(0,0,0,0)
  feed.stopExternal(second)
  feed.mirrorOnly = false
  output(99,99,99,99)
  println("PASS: mic, gap, source, reconnect, stale token, flush, Hide")
}
