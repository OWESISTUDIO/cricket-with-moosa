# WebRTC (Camera 2 over the internet): libjingle_peerconnection_so.so
# looks up org.webrtc classes, fields and callback methods by their
# exact JNI names. The webrtc-sdk AAR ships no consumer rules, so R8
# renamed e.g. PeerConnection$IceServer and the native side aborted
# the process on the first PeerConnectionFactory.initialize() — the
# camera-open crash in 1.0.51 (FAISAL, 2026-12-15). Keep every
# org.webrtc name exactly as the native library expects it.
-keep class org.webrtc.** { *; }
-keep interface org.webrtc.** { *; }
