# Audio engine + breath swell + voice cues — device checks

**Disclaimer:** Wellness and guided breathing only. Not a medical device. Not for diagnosis or treatment.

Milestone B adds `agent/lib/audio-engine.js`: a master bus, swell / voice / music gains, a generated ocean swell (not a sample), and a lookahead scheduler on the breath timeline. Milestone C adds `agent/lib/cue-bank.js` (pre-rendered cadence cues, thinning, fallbacks) and music-bus ducking. Milestone D adds `agent/lib/music-catalog.js` (Ocean Drift, Rain Canopy, Night Piano, None). Milestone E adds session controls (voice on/off, music off, eyes-closed), local preference storage, a confirm tick, and a temple-swipe sync readout.

The Studio Simulator is **not** proof of audio sync. [AIUI issue #156](https://github.com/yodaos-project/AIUI/issues/156) reports that Simulator / `aix preview` fail to load `ink_audio_worklet_processor_bg.wasm` (404), while the same reporter says Web Audio works on real glasses. This cloud agent cannot reach the loaner glasses.

## What the code does without a device

- Feature-detects `AudioContext`, `decodeAudioData`, and `AudioBufferSourceNode.start`.
- If Web Audio cannot run, the session stays on visuals and the temple-swipe dev overlay shows a `WARN` line.
- When a context is `running`, `createBreathClock()` reads `AudioContext.currentTime`. Otherwise it uses `performance.now()`.
- Swell gain and low-pass cutoff ramps are planned from `BreathTimeline` segment start/end times and placed on the audio clock about 1.5 s ahead.
- Inhale rises to the peak. The post-inhale hold drops to a lower level and stays there. Exhale falls. The post-exhale hold keeps a low whoosh, slightly quieter than the inhale hold.
- The generated swell noise loop is crossfaded at the seam so the 2 s buffer does not click when it repeats.
- The noise buffer is filled once and looped. Swell ramps stay on the audio clock. The scheduler no longer cancels the running gain ramp just because the next phase entered the lookahead window.
- Cadence cues never call live `speak()`. Summary lines still use `tts-adapter.js` / `speak()`.
- Cue playback fallback: `synthesize` + `decodeAudioData` + `start(when)` → timed `SpeechAudioPlayer.play()` → no voice (swell and visuals still run).
- Cue lead time is a **PLACEHOLDER** (`PLACEHOLDER_CUE_LEAD_MS` = 200), not a glasses measurement. Call `setMeasuredCueLeadMs()` after a device reading.
- Music-bus duck ramps (~10.5 dB) are scheduled even when no music track is loaded.
- Catalog choice is stored locally. Music buttons appear only on the music screen after rounds. That screen lists ocean, rain, piano, and none as selectable buttons. Temple swipe moves focus and wraps at both ends; voice `ocean` / `rain` / `piano` / `none` selects that option and starts the session. Prefixed phrases (`music ocean`, `music rain`, `music piano`, `music off`) still work on protocol and rounds.
- Ocean Drift is generated from detuned sine partials, a high-pass, and a low-pass whose sweep continues from the live cutoff. Rain Canopy and Night Piano decode packaged loops onto the music bus. Fade-in runs during baseline; fade-out runs over cooldown. Ducking still lands on `musicDuck`.
- Session voice: `voice off`, `voice on`, `music off`, `eyes closed`. Each is confirmed with a soft Web Audio tick, not speech. Tap chips keep the same actions. Forward temple swipe cycles focus across voice, swell, music, eyes, graphs, and focus; Enter activates the focused chip. Back temple swipe still opens the debug overlay. The graphs chip hides and shows the session BPM / HRV plots. The swell chip mutes and restores the breath swell. The focus chip hides the session HUD and centers an exaggerated Flower of Life.
- Eyes-closed HUD is one small phase glyph at about 40% opacity. The breath timeline is unchanged. A single temple tap while that view is active restores the regular session HUD. Voice `stop` still ends the session.
- Voice on/off, music choice, and bus volumes persist in local storage (`breath-coach.voiceOn`, `breath-coach.musicChoice`, `breath-coach.volumes`).
- Temple-swipe DBG overlay lists scheduled cue boundary vs observed audio start, plus rolling mean and max start skew. Observation is software-only (analyser onset, audio-clock `when`, or SpeechAudioPlayer `play()`). Under 50 ms is a **device goal**, not a result from this agent.
- `app.json` still declares only `RECORD_AUDIO`, because session ASR uses the microphone. Web Audio playback, the confirm tick, local storage, and the eyes-closed HUD do not use a declared permission.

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
| `speechSynthesis.synthesize()` | Feature-detected only. Whether glasses return a task, chunks, and `finished` is unmeasured |
| Cue cache (OPFS or Storage) | Write/read path is implemented with OPFS → Storage → memory fallback. Persistence across glasses sessions is unmeasured |
| Measured cue lead time | Scheduling uses a 200 ms **PLACEHOLDER**. Stressed-syllable offset on `English_expressive_narrator` is unmeasured. `setMeasuredCueLeadMs()` is the setter |
| `start(when)` cue accuracy | Preferred path. Whether `when` lands within tens of ms is unmeasured |
| `SpeechAudioPlayer.play()` start latency | Fallback uses a 80 ms **PLACEHOLDER** latency. `play()` has no `when` in the published API. Unmeasured |
| Cue vs swell vs visual skew | Not measured on glasses |
| Duck depth / timing on glasses speakers | Gain ramps exist in software. Perceived dip is unmeasured |
| Music playback on glasses | Ocean oscillators and rain/piano `decodeAudioData` + looping `start(when)` are implemented. Not heard on hardware |
| Ocean Drift crackle | Software now uses sine partials, a 90 Hz high-pass, lower summed gain, a short fade-in, and a filter sweep that does not cancel-and-jump. Glasses speakers still have to confirm the crackle is gone |
| Swell hold levels | Inhale-hold drop and exhale-hold whoosh are scheduled in software. Perceived levels on glasses speakers are unmeasured |
| Music fade in / fade out | Baseline fade-in and cooldown fade-out are scheduled gain ramps. Timing and level on glasses speakers are unmeasured |
| Music voice selection | Phrases are matched in software. Glasses ASR for `music ocean` / `rain` / `piano` / `off`, and music-screen `ocean` / `rain` / `piano` / `none`, is unmeasured |
| Music screen swipe focus | Focus index moves in software. Temple swipe on glasses is unmeasured |
| Music screen voice select and advance | Bare words select and navigate in page logic. Glasses ASR and the advance to session are unmeasured |
| Rain / piano loop seam | Offline crossfade only. Loop click on glasses speakers is unmeasured |
| Session ASR: `voice off` / `voice on` / `music off` / `eyes closed` | Phrases match in software. Glasses recognition is unmeasured |
| Confirm tick timbre / level | Generated sine burst on the master bus. Not heard on hardware |
| Voice mute vs swell | Voice bus goes to 0; swell should continue. Unheard on glasses |
| Eyes-closed glyph at ~40% opacity | HUD path implemented. Readability with eyes closed / glance is unmeasured |
| Preference persistence on glasses | `localStorage` then `wx` storage then memory. Cross-session survival is unmeasured |
| Sync overlay skew | Overlay can show software observations. Visual vs audio skew, the 50 ms goal, and 10-minute drift are **unmeasured**. Do not treat Node or Simulator numbers as that check |
| Cue lead time | Still a 200 ms **PLACEHOLDER**. Not measured on this milestone |

## Suggested glasses check (Nate)

1. Package this branch, open a demo-signal session, swipe the temple for DBG.
2. Confirm `audio: running` and that `AC` / `decode` / `start(when)` read `yes`. If any read `NO` or a `WARN` appears, note the line.
3. During PACED, confirm a soft swell rises on INHALE, drops to a lower level on the hold after inhale, falls on EXHALE, and keeps a quieter whoosh on the hold after exhale, in time with the ring. Confirm the swell loop does not click every two seconds.
4. Confirm tap skip/stop and voice skip/stop/slower/faster still work.
5. Record whether Simulator shows the wasm 404 / visuals-only warning (expected if issue #156 still applies).
6. During the first three cycles, confirm “Breathe in” / “Hold” (box) / “Breathe out” land on the labels. Note DBG `cues:` path and the PLACEHOLDER lead line.
7. Confirm later cycles thin, then only change lines (“Slower now”, “Last round”, “Let your breath settle”).
8. Measure cue lead (play start vs boundary) and `SpeechAudioPlayer` start latency; record the numbers. Do not treat 200 ms / 80 ms as those measurements.
9. Confirm summary speech still plays after the session (`speak()` path).
10. On Connect, go through protocol and rounds, then the music screen. Confirm protocol and rounds no longer show the music chip row. Swipe to move focus among ocean, rain, piano, and none. From none, swipe forward and confirm focus wraps to ocean; from ocean, swipe back and confirm focus wraps to none. After moving focus away, confirm the previous item does not keep a border. Say `ocean`, `rain`, `piano`, and `none` and confirm each starts the session with that bed. Prefixed `music ocean` / `music rain` / `music piano` / `music off` should still work on protocol and rounds. Confirm the last choice is remembered.
11. Start a session. Confirm the bed fades in during baseline, sits under the swell, dips under each cue, and fades out over cooldown. With Ocean Drift selected, confirm the bed does not crackle and does not mask the breath swell. Mark any miss. Playback, fades, and voice selection stay **UNVERIFIED** until this glasses pass.
12. During the session, tap Voice / Swell / Music / Eyes / Graphs / focus and say `voice off`, `voice on`, `swell off`, `swell on`, `music off`, and `eyes closed`. Confirm a soft tick, not a spoken reply. Confirm Graphs hides and shows the session plots. Confirm focus hides the session HUD and centers the Flower of Life, expanding to the smaller of screen width and height and contracting to a single pixel. A temple tap should leave focus mode. Forward temple swipe should cycle through those six chips, then back to none so temple Enter can stop. Confirm skip/stop/slower/faster still work.
13. In eyes-closed mode, confirm the HUD is one small phase glyph at about 40% opacity and that the swell still follows the same breath. A single temple tap should restore the regular session HUD. Voice `stop` should still end the session.
14. Swipe the temple. Read scheduled boundary vs observed start, rolling mean, and max skew. Record numbers from the glasses. Under 50 ms and no 10-minute drift are device goals; this agent did not measure them.
15. Leave and reopen a session. Confirm voice on/off, music choice, and volumes were remembered.
