# Browser canvas WebM capture

The production capture module records an HTML canvas scene through
CanvasCaptureMediaStreamTrack and MediaRecorder. The caller owns composition,
playback, URL lifetime, and saving. The recorder uses browser APIs alone and
does not capture a display, microphone, or system audio.

```ts
import {createCanvasWebMRecorder} from '@dajiaohuang/orbcraft/production/capture'

const recording = createCanvasWebMRecorder({
  frame: compositeScene,
  onRecording: clip => showVideoPreview(clip.blob),
  onError: reason => updateRecordingStatus(reason),
})

recording.start({fps: 30, seconds: 45})
// The host may call await recording.stop() to finish sooner.
```

The frame callback may return a fresh canvas or reuse one. It must provide
a readable, nonzero-sized canvas. The recorder copies pixels synchronously
into one staging canvas and releases its reference to each source frame.
Source aspect changes are letterboxed into the original capture dimensions.
The canvas defaults to a maximum of 1920 x 1080, and callers can request a
different resolution up to 3840 x 2160. Frames are limited to the requested
1-60 fps and the active document's animation scheduling. Background tabs or
an overloaded renderer can deliver fewer frames.

The default time limit is 120 seconds, adjustable down to one second. The
encoder prefers VP8 WebM, with VP9 or the browser's WebM default as fallbacks.
Encoded bytes are limited to 64 MiB, and the caller can request a lower cap.
An over-limit recording is discarded and reported with the size error code.
The recorder uses no audio track. An unsupported or origin-tainted source
is reported to the host without prompting for device permissions.

The clip carries the Blob, elapsed seconds, output dimensions and requested
fps. A manually stopped recording resolves the same clip from stop().
Concurrent calls to stop() during finalization share its pending result.
The onRecording callback receives clips after manual and automatic stops.
Callbacks run in the browser context. Calling dispose() discards an active
recording and stops the media tracks and scheduled work.

addWebMDuration() writes duration into an unindexed streaming WebM header
when its Info element can be completely read within 64 KiB. It retains the
encoded frame payload and respects the declared timecode scale. Indexed
segments, finite-size segments, and already-timed or malformed headers are
returned as supplied. Hosting a generated clip in a video element requires
allowing the blob media scheme under the application's Content Security
Policy. Native file dialogs and filesystem permissions remain with the host.
