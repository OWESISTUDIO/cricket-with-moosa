package expo.modules.livestudio

import android.media.MediaCodec
import android.media.MediaFormat
import com.pedro.common.AudioCodec
import com.pedro.common.VideoCodec
import com.pedro.library.base.recording.RecordController
import java.io.FileDescriptor
import java.nio.ByteBuffer

/**
 * The camera's one RecordController slot, deliberately writing ONE local file:
 * the clean camera picture (see CleanRecorder).
 *
 * RootEncoder hands this controller the composited stream picture — scoreboard,
 * graphics, sponsor ads and all. Those video frames are discarded here, never
 * muxed to the phone. The stream itself is untouched: viewers still see the
 * full broadcast picture, and a YouTube stream keeps that graphics version as
 * its VOD. Locally, the graded main-camera picture arrives through the
 * CleanTapFilter into CleanRecorder's encoder; the encoded microphone/file
 * audio handed to this controller is muxed with that clean picture.
 *
 * Status and running state speak for the clean recording, which is now the
 * only recording the camera library is being asked to run.
 */
class CleanOnlyRecordController(private val clean: CleanRecorder) : RecordController {
  override fun startRecord(path: String, listener: RecordController.Listener?, tracks: RecordController.RecordTracks) {
    clean.statusListener = listener
    clean.start(path, tracks)
    if (clean.currentPath() == null) {
      // Only a real start failure throws. A piece that started and then
      // failed and closed inside startRecord (muxer refused its first
      // format) also leaves currentPath null, but with no start failure:
      // pieceClosed/onFailed own its recovery, and throwing a generic
      // "failed to start" here bypassed the view's dead-piece bail and
      // flashed a failure warning over the recovery already under way.
      // Re-checked after taking the failure: a successor that got
      // recording in between has recovered it, so it must not throw either.
      val failure = clean.takeStartFailure()
      if (failure != null && clean.currentPath() == null) {
        throw IllegalStateException(failure)
      }
    } else {
      // A piece is recording (this one, or a recovery successor): any
      // start failure left over from this attempt is already recovered.
      clean.takeStartFailure()
    }
  }

  override fun startRecord(fd: FileDescriptor, listener: RecordController.Listener?, tracks: RecordController.RecordTracks) {
    // The app always records by path; there is no clean-file path to write for an fd.
    throw IllegalStateException("recording by file descriptor is not supported")
  }

  override fun stopRecord() {
    try { clean.stop() } catch (_: Exception) {}
  }

  override fun recordVideo(videoBuffer: ByteBuffer, videoInfo: MediaCodec.BufferInfo) {
    // The composited stream picture: streamed, never recorded locally.
  }

  override fun recordAudio(audioBuffer: ByteBuffer, audioInfo: MediaCodec.BufferInfo) {
    clean.recordAudio(audioBuffer, audioInfo)
  }

  override fun setVideoFormat(videoFormat: MediaFormat) {
    // The composited picture's format. The clean recording's video format
    // arrives from its own encoder, fed by the tap filter.
  }

  override fun setAudioFormat(audioFormat: MediaFormat) {
    clean.setAudioFormat(audioFormat)
  }

  override fun resetFormats() {
    clean.resetFormats()
  }

  override fun isRunning(): Boolean = clean.isRunning()

  override fun isRecording(): Boolean = clean.isRecording()

  override fun setVideoCodec(videoCodec: VideoCodec) {
    clean.setVideoCodec(videoCodec)
  }

  override fun setAudioCodec(audioCodec: AudioCodec) {
    clean.setAudioCodec(audioCodec)
  }

  override fun pauseRecord() {
    clean.pause()
  }

  override fun resumeRecord() {
    clean.resume()
  }

  override fun updateInfo(videoCodec: VideoCodec, audioCodec: AudioCodec) {
    clean.updateInfo(videoCodec, audioCodec)
  }

  override fun getVideoCodec(): VideoCodec = clean.videoCodec()

  override fun getAudioCodec(): AudioCodec = clean.audioCodec()

  override fun setRequestKeyFrame(requestKeyFrame: RecordController.RequestKeyFrame?) {
    // Keyframe requests from the camera concern its composited encoder. The
    // clean muxer asks its own encoder for keyframes directly.
  }

  override fun getStatus(): RecordController.Status = clean.status()
}
