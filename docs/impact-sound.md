# Impact sound

`@dajiaohuang/orbcraft/simulation/impact-sound` (`src/simulation/impactSound.ts`) synthesizes the sound of two or three bodies colliding with the Web Audio API. It loads no samples, touches no DOM and imports only `core/random`. The same code runs on a realtime `AudioContext` and on an `OfflineAudioContext`.

The sound is synthesized. It is an illustrative sound for a game or sandbox, not a recording or a physical model of any real impact.

## API

```ts
import {createImpactSound, planImpact, impactSoundSupported, renderImpactSound, measureImpactSignal} from '@dajiaohuang/orbcraft/simulation/impact-sound'

const engine = createImpactSound(audioContext, {destination: effectsGain})
engine.impact({strength: 0.9, pan: -0.3, kind: 'shatter', obliqueness: 0.2,
  materialA: 'rock', materialB: 'ice', seed: 42})
engine.setMuted(true)   // fades in ~25 ms, stops voices, refuses new impacts
engine.dispose()        // stops and disconnects everything
```

| Input | Range | Effect |
| --- | --- | --- |
| `strength` | 0..1 | loudness, pitch and depth of the thump, length of the rumble. 0 is faint, not silent |
| `pan` | -1..1 | stereo position |
| `kind` | `bounce`, `merge`, `shatter` | `bounce` is sharp with a ring and a short tail. `merge` has a soft onset, a downward sag and a long dark tail. `shatter` adds debris over about a second and the longest tail |
| `obliqueness` | 0..1 | 0 head-on: fracture bands open left and right of `pan`, full thump and sub. 1 grazing: fracture and a scrape travel across the stereo field (direction from the seed), the thump and sub are about 40 % as strong |
| `materialA`, `materialB` | `ocean`, `rock`, `gas`, `ice`, `lava`, `star` (other strings count as `rock`) | each material owns one fracture band: ice bright and ringing, rock mid, lava mid with weight, ocean and gas dark and soft, star broad and heavy |
| `seed` | any number | grain pattern, pitch jitter, sweep direction. Equal inputs give the same plan |
| `distance` (optional) | 0 near .. 1 far | quieter, darker, rumble starts up to 0.3 s later |

`engine.impact(input, when?)` schedules at `when` (context seconds, default now), never throws and returns `{played, reason?, tier?, layers, duration}`. `impact(input, {when, maxLate})` starts exactly at `when` and reports `at` and `late`; `impactAt(input, {contact, frameTime, frameAt, rate})` aligns a simulation contact with the display through `impactAudioTime` and `audioClockStamp`. Kinds `tear` and `fall` add a tidal-disruption tearing and a debris thud ([0.29 simulation](sim-0290.md#6-impact-sounds-on-the-simulation-clock)). `setVolume`, `setMuted`, `silence` (about 25 ms fade) and `stats()` (`voices`, `load`, `played`, `dropped`) complete the engine.

`planImpact(input, {load, voices, maxVoices})` returns the layers as plain data (`click`, `thump`, `sub`, `crack`, `grain`, `ping`, `scrape`, `sag`, `tail`) without creating any audio object. It is deterministic and does not mutate its input. `impactSoundSupported(context)` says whether a context has the nodes the engine needs; minimal fakes lack some. `renderImpactSound(events, {sampleRate, duration})` renders timed events with an `OfflineAudioContext`, and `measureImpactSignal(channels, sampleRate)` returns peak, RMS, DC, clipped samples, largest step, a 50 ms envelope and the time to fall 20, 40 and 60 dB.

## Layers of one hit

1. A 4 to 16 ms highpassed noise click, sharper for hard materials.
2. A band-swept fracture per material, sweeping down about 3.5 octaves. Head-on hits pan the two bands apart. Grazing hits sweep each band across the field.
3. Grains of band-passed noise for debris, up to about 20 for a shatter, some of them scattered later than 0.2 s.
4. A sine thump gliding down to 30 % of its start (about 90 to 160 Hz) and a sub drop near 50 Hz.
5. Resonant partials for hard materials, a scrape for glancing hits, a downward sag for merges.
6. A brown-noise rumble through a falling lowpass (about 600 Hz down to 70 Hz) that starts 0.09 to 0.3 s after the hit, plus up to 0.3 s when far, and lasts 1 to 4 s.

## Overlap and density

The output chain is voices, a gate, a compressor, a tanh soft ceiling (`ceiling`, default 0.89, 2x oversampled), the volume, then the destination. Nothing the engine sums can reach the ceiling, and the ceiling is measured below.

Each new hit scales its layers by `1 / (1 + 0.35 * load)` and ducks the low bus of earlier hits for 0.12 s so the transient stays clear and the rumbles do not pile up. `load` is the decayed weight of recent hits (time constant 0.7 s). Density tiers remove layers in this order before voices run out:

| Tier | When | Plays |
| --- | --- | --- |
| 0 | load below 2 and under 60 % of the voice budget | everything |
| 1 | load 2 or voices 60 % | 40 % of the grains, no sag, scrape only if very glancing |
| 2 | load 3.2 or voices 80 % | click, thump, sub, one fracture band and a half-length rumble |
| 3 | load 5 or voices 92 % | click and thump |

`maxVoices` (default 128) is a hard cap on live sources. When no voice is free `impact` returns `{played: false, reason: 'budget'}`. Every source, filter, gain and panner is disconnected when its source ends, on `setMuted(true)` and on `dispose()`. Noise buffers are built once per context (2 s white, 4 s brown with a cross-faded loop seam).

Two or three full hits within half a second stay at tier 0.

## Measured

`tests/unit/impact-sound-offline.spec.ts` renders the module in headless Chromium's `OfflineAudioContext` (44.1 kHz, stereo). Chromium's float math differs by a few 1e-6 between renders, so identical inputs are equal within 1e-4, not bitwise.

| Case | Peak | RMS | -20, -40, -60 dB after the peak | Clipped |
| --- | --- | --- | --- | --- |
| strength 0.05 / 0.3 / 0.6 / 1, shatter, rock, head-on | 0.07 / 0.24 / 0.48 / 0.67 | 0.002 / 0.014 / 0.031 / 0.059 | strength 1: 1.45 s, 2.4 s, 3.4 s | 0 |
| bounce / merge / shatter at strength 1 | 0.56 / 0.60 / 0.67 | 0.036 / 0.057 / 0.059 | 40 dB at 1.5 / 2.05 / 2.4 s | 0 |
| far (distance 1) | 0.46 | 0.034 | 40 dB at 2.65 s | 0 |
| three shatters at 0, 0.12, 0.31 s | 0.76 | 0.084 | 40 dB at 2.6 s | 0 |
| 200 hits in one second, 8 s render | 0.80 | 0.081 | 40 dB at 2.5 s | 0 |

The ceiling is 0.89. DC offset stays below 0.001, the last sample of every render is below 1e-3, and muting mid-hit leaves silence after 0.1 s without a pop. Spectral centroid of the first 46 ms for strength 1 is about 1530 Hz for ice, 760 Hz for rock, 570 Hz for ocean and 350 Hz for gas, and a head-on hit has twice the sub-150 Hz energy of a grazing one. Run the numbers again with `rtk bun .local/impact-sound/measure.ts`. `.local/impact-sound/wav.ts` writes WAV files for listening.

These numbers describe this synthesis in Chromium on one machine. They are not a loudness standard and say nothing about speakers.

## Limits

- No Doppler, occlusion, reverb or spatial audio beyond stereo pan; `distance` is a filter and a delay.
- Realtime scheduling cost was not measured on a device. Voice counts are the budget, not a CPU claim.
- Firefox and Safari were not run. Nodes used are `OscillatorNode`, `AudioBufferSourceNode`, `BiquadFilterNode`, `GainNode`, `StereoPannerNode` (optional), `DynamicsCompressorNode` and `WaveShaperNode`.
- The package table entry and the tsconfig path belong to the repository owner. The module is not yet re-exported from `./simulation`.
