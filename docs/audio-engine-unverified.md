# Audio engine + breath swell — device checks

**Disclaimer:** Wellness and guided breathing only. Not a medical device. Not for diagnosis or treatment.

Milestone B adds `agent/lib/audio-engine.js`: a master bus, swell / voice / music gains, a generated ocean swell (not a sample), and a lookahead scheduler on the breath timeline. Voice cues, the music catalog, and eyes-closed controls are later milestones.

The Studio Simulator is **not** proof of audio sync. [AIUI issue #156](https://github.com/yodaos-project/AIUI/issues/156) reports that Simulator / `aix preview` fail to load `ink_audio_worklet_processor_bg.wasm` (404), while the same reporter says Web Audio works on real glasses. This cloud agent cannot reach the loaner glasses.

## What the code does without a device

- Feature-detects `AudioContext`, `decodeAudioData`, and `AudioBufferSourceNode.start`.
- If Web Audio cannot run, the session stays on visuals and the temple-swipe dev overlay shows a `WARN` line.
- When a context is `running`, `createBreathClock()` reads `AudioContext.currentTime`. Otherwise it uses `performance.now()`.
- Swell gain and low-pass cutoff ramps are planned from `BreathTimeline` segment start/end times and placed on the audio clock about 1.5 s ahead.
- Inhale rises to the peak. The post-inhale hold drops to a lower level and stays there. Exhale falls. The post-exhale hold keeps a low whoosh, slightly quieter than the inhale hold.
- The generated swell noise loop is crossfaded at the seam so the 2 s buffer does not click when it repeats.
- The noise buffer is filled once and looped. Swell ramps stay on the audio clock. The scheduler no longer cancels the running gain ramp just because the next phase entered the lookahead window.

## UNVERIFIED on device

These must be checked on the glasses. Do not treat Simulator playback, Node fakes, or a successful `npm test` as that check.

| Item | Why it is open |
| --- | --- |
| `AudioContext` construct + `resume()` | Simulator wasm 404; glasses firmware path not run here |
| `decodeAudioData` | Detected in software only. Swell does not decode a sample; later cue/music work needs this |
| `AudioBufferSourceNode.start(when)` **accuracy** | Presence of `start` is feature-detected. Whether `when` lands on the audio clock within tens of ms is unmeasured |
| Visual clock vs swell | Session maps `currentTime` onto the breath clock while audio is running. Skew vs the Flower of Life is unmeasured |
| `performance.now()` fallback | Used when audio is missing or not `running` |
| Ocean swell timbre / level on glasses speakers | Generated pink noise + low-pass; not listened to on hardware |
| Autoplay / user-gesture resume | Engine `resume()`s on session start and on tap/key/skip. Glasses policy **UNVERIFIED** |

## Suggested glasses check (Nate)

1. Package this branch, open a demo-signal session, swipe the temple for DBG.
2. Confirm `audio: running` and that `AC` / `decode` / `start(when)` read `yes`. If any read `NO` or a `WARN` appears, note the line.
3. During PACED, confirm a soft swell rises on INHALE, drops to a lower level on the hold after inhale, falls on EXHALE, and keeps a quieter whoosh on the hold after exhale, in time with the ring. Confirm the swell loop does not click every two seconds.
4. Confirm tap skip/stop and voice skip/stop/slower/faster still work.
5. Record whether Simulator shows the wasm 404 / visuals-only warning (expected if issue #156 still applies).
