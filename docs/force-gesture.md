# Planet force gestures

Create one `createForceGesture({mode, radiusDeg, strength})` per pointer gesture. Send the picked surface coordinates and pointer position to `start`, `move` and `end`. Apply their returned events immediately, once per event. Coordinates use CSS pixels and east-positive longitude and north-positive latitude in degrees. Time uses monotonic milliseconds. Call `cancel` if the pointer is lost or the host switches tools. Cancellation discards pending samples. Effects issued earlier in the gesture remain applied.

| Mode | Result |
| --- | --- |
| Automatic tap | An impact when the pointer stays within 8 CSS pixels of the start |
| Automatic drag | A rift following the stroke on release |
| Automatic swipe | A tsunami from the start when the chord is at least 45 CSS pixels, covers at least 90% of the path length, and averages at least 0.7 CSS pixels per millisecond |
| Automatic stir | One storm near the fitted circle centre once the stroke turns through about half a circle. Clockwise screen rotation yields spin −1 and counterclockwise yields +1 |
| Explicit tool | A full-strength effect on press followed by smaller effects spaced 12 CSS pixels along the drag |

Rift and tsunami bearings use degrees clockwise from north. Surface positions along a drag follow shorter great-circle arcs, including over the antimeridian. The storm centre uses a local fit in unit-sphere Cartesian coordinates to handle longitude wrapping and near-pole positions. It is an interaction estimate and depends on the host's screen-to-surface projection.

A gesture keeps up to 64 evenly spaced samples, including its start. Each drag sample adds 20% of the selected strength. A host can use a fresh instance for the next gesture. For accuracy with curved trajectories, pass the pointer samples supplied by the host so the recognizer can follow bends between frame updates.
