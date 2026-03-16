// src/lib/audio/engine.ts
//
// Manages mic capture (16kHz PCM → base64) and audio playback (24kHz PCM).
//
// Playback pipeline (v2.2 — ring buffer + optimized hot path):
//   1. Incoming PCM chunks decoded (fast multiply) + resampled
//   2. Pushed into a fixed-capacity RingBuffer (O(1), no GC pressure)
//   3. Jitter buffer waits for ~150ms before first playback
//   4. Consolidation drains ~100ms blocks from the ring buffer
//   5. Smart fading at speech boundaries only
//   6. Soft gap recovery for small scheduling gaps
//   7. Ring buffer auto-drops oldest samples on overflow (backpressure)
//
// Reliability:
//   - latencyHint: "interactive" for low-latency bidirectional audio
//   - iOS AudioContext unlock via user gesture listeners
//   - ScriptProcessorNode fallback if AudioWorklet fails
//   - Worklet health check: auto-fallback to ScriptProcessor if worklet
//     doesn't produce data within WORKLET_HEALTH_TIMEOUT_MS
//
// Echo suppression (v2.4):
//   - When AI is speaking, mic frames are checked for RMS energy
//   - Frames below the threshold (echo/noise) are silently dropped
//   - Frames above the threshold (real human speech) are forwarded
//   - This prevents Gemini's server-side VAD from triggering false
//     interruptions due to speaker echo, while preserving the user's
//     ability to intentionally interrupt by speaking at normal volume
//
// Background tab behavior (v2.5 — FIXED):
//   - AudioContext keepalive: a periodic interval (every 3s) checks if
//     AudioContext was suspended by the browser and immediately resumes it.
//     Chrome/Safari can suspend AudioContext in background tabs to save
//     battery, which silently kills all audio processing.
//   - Mic track monitoring: the keepalive interval also checks if the
//     mic MediaStreamTrack is still alive (readyState !== "ended").
//   - On page visible: defensive AudioContext.resume() + mic health check.
//   - On page hidden: immediate AudioContext.resume() to catch early
//     suspension, then the keepalive interval handles ongoing checks.
//   - WebSocket keepalive (from client.ts) keeps the tab exempted from
//     aggressive timer throttling, and the AudioWorklet runs on the audio
//     render thread which is not subject to main-thread throttling.
//
// Cross-browser fixes:
//   - AudioWorkletNode output connected to destination via silent GainNode
//     (Chrome/Safari optimize away disconnected nodes, killing process())
//   - Defensive AudioContext.resume() with retry for Safari
//   - webkitAudioContext fallback for older Safari

import {
  MIC_SAMPLE_RATE,
  PLAYBACK_SAMPLE_RATE,
  SCHEDULE_AHEAD_S,
  FADE_SAMPLES,
  JITTER_BUFFER_MS,
  CONSOLIDATION_MS,
  SILENCE_TIMEOUT_MS,
  LARGE_GAP_THRESHOLD_S,
  SMALL_GAP_LEAD_S,
  PLAYBACK_IDLE_TIMEOUT_MS,
  MAX_ACCUMULATOR_MS,
  AUDIO_DEBUG,
} from "@/lib/constants";
import { RingBuffer } from "./ring-buffer";

type AudioChunkHandler = (base64: string) => void;

const SCRIPT_PROCESSOR_BUFFER = 4096;

// Time to wait for the worklet to produce its first message.
// If no message arrives, fall back to ScriptProcessor.
const WORKLET_HEALTH_TIMEOUT_MS = 3000;

// How often to check AudioContext state + mic health in background.
// 3s is fast enough to catch suspensions before the user notices.
const BG_KEEPALIVE_INTERVAL_MS = 3000;

// -----------------------------------------------
// Debug logger
// -----------------------------------------------

function audioLog(...args: unknown[]) {
  const runtimeFlag =
    typeof window !== "undefined" &&
    (window as Record<string, unknown>).__ALISA_AUDIO_DEBUG;
  if (AUDIO_DEBUG || runtimeFlag) {
    console.log("[AudioEngine]", ...args);
  }
}

// -----------------------------------------------
// Frame energy computation
// -----------------------------------------------

/**
 * Compute RMS energy of a 16-bit PCM frame.
 * Returns a value between 0 and 1.
 * Real speech into a mic is typically 0.1–0.5+.
 * Speaker echo bouncing back is typically 0.02–0.06.
 */
function computeFrameEnergy(buffer: ArrayBuffer): number {
  const int16 = new Int16Array(buffer);
  const len = int16.length;
  if (len === 0) return 0;

  let sum = 0;
  // Sample every 4th value for speed — good enough for energy estimation
  const step = 4;
  let count = 0;
  for (let i = 0; i < len; i += step) {
    const normalized = int16[i] / 32768;
    sum += normalized * normalized;
    count++;
  }

  return Math.sqrt(sum / count);
}

export class AudioEngine {
  private audioContext: AudioContext | null = null;
  private micStream: MediaStream | null = null;
  private micNode: AudioWorkletNode | ScriptProcessorNode | null = null;
  private micSource: MediaStreamAudioSourceNode | null = null;
  private onAudioChunk: AudioChunkHandler | null = null;
  private _useWorklet = true;

  // Silent gain node — routes worklet output to destination at zero volume.
  // Required for Chrome/Safari which optimize away disconnected nodes.
  private silentGainNode: GainNode | null = null;

  // ScriptProcessor fallback
  private _spBuffer: number[] = [];
  private _spChunkSize = 1600;

  // --- Playback state ---
  private playbackQueue: AudioBuffer[] = [];
  private scheduledSources: AudioBufferSourceNode[] = [];
  private nextPlayTime = 0;
  private isPlaying = false;
  private _isMicActive = false;

  // --- Ring buffer accumulator ---
  private ringBuffer: RingBuffer | null = null;
  private jitterReady = false;
  private needsFadeIn = true;
  private silenceTimer: ReturnType<typeof setTimeout> | null = null;

  // --- Playback-complete callback ---
  private _onPlaybackIdle: (() => void) | null = null;
  private _playbackIdleFired = true;

  // --- Capture gating (kept for tool-call audio gating in GeminiLiveClient) ---
  private _captureGated = false;
  private _gatedFrameCount = 0;

  // --- Echo suppression ---
  private _echoSuppressionActive = false;
  private _echoSuppressionThreshold = 0;
  private _suppressedFrameCount = 0;
  private _passedFrameCount = 0;

  // --- Worklet health check ---
  private _workletHealthTimer: ReturnType<typeof setTimeout> | null = null;
  private _workletReceivedData = false;

  // --- Background AudioContext keepalive ---
  // Periodically checks if AudioContext got suspended in background and resumes it.
  // Also monitors mic track health. This is the primary fix for "mic not working
  // when tab is in background" — without it, Chrome/Safari can silently suspend
  // the AudioContext, killing all audio processing.
  private _bgKeepaliveInterval: ReturnType<typeof setInterval> | null = null;

  // --- Stats ---
  private _chunksReceived = 0;
  private _buffersScheduled = 0;
  private _samplesDropped = 0;

  // --- Visibility handling ---
  private _visibilityHandler: (() => void) | null = null;

  // iOS unlock
  private _unlockBound: (() => void) | null = null;

  get isMicActive() {
    return this._isMicActive;
  }

  get context() {
    return this.audioContext;
  }

  get micSourceNode() {
    return this.micSource;
  }

  get captureGated() {
    return this._captureGated;
  }

  /**
   * Enable/disable capture gating.
   * When gated, mic audio frames are silently dropped — the mic stream
   * stays alive so VolumeMonitor and the audio pipeline remain intact.
   */
  setCaptureGated(gated: boolean) {
    if (this._captureGated === gated) return;
    this._captureGated = gated;

    if (gated) {
      this._gatedFrameCount = 0;
      audioLog("Capture gated — mic frames will be dropped");
    } else {
      audioLog(`Capture ungated — dropped ${this._gatedFrameCount} frames while gated`);
      this._gatedFrameCount = 0;
    }
  }

  /**
   * Enable/disable echo suppression.
   */
  setEchoSuppression(active: boolean, threshold = 0) {
    if (this._echoSuppressionActive === active) return;
    this._echoSuppressionActive = active;
    this._echoSuppressionThreshold = threshold;

    if (active) {
      this._suppressedFrameCount = 0;
      this._passedFrameCount = 0;
      audioLog(`Echo suppression ON — threshold: ${threshold}`);
    } else {
      audioLog(
        `Echo suppression OFF — suppressed: ${this._suppressedFrameCount}, passed: ${this._passedFrameCount}`
      );
      this._suppressedFrameCount = 0;
      this._passedFrameCount = 0;
    }
  }

  set onPlaybackIdle(cb: (() => void) | null) {
    this._onPlaybackIdle = cb;
  }

  get hasPendingAudio(): boolean {
    return (
      (this.ringBuffer?.length ?? 0) > 0 ||
      this.playbackQueue.length > 0 ||
      this.scheduledSources.length > 0
    );
  }

  private checkPlaybackIdle() {
    if (!this.hasPendingAudio && !this._playbackIdleFired) {
      this._playbackIdleFired = true;
      audioLog(
        `Playback idle — ${this._chunksReceived} chunks, ` +
        `${this._buffersScheduled} buffers, ` +
        `${this._samplesDropped} samples dropped`
      );
      this._chunksReceived = 0;
      this._buffersScheduled = 0;
      this._samplesDropped = 0;
      this._onPlaybackIdle?.();
    }
  }

  waitForIdle(timeoutMs = PLAYBACK_IDLE_TIMEOUT_MS): Promise<void> {
    if (!this.hasPendingAudio) return Promise.resolve();

    return new Promise((resolve) => {
      const prevCb = this._onPlaybackIdle;
      let timer: ReturnType<typeof setTimeout>;

      const cleanup = () => {
        clearTimeout(timer);
        this._onPlaybackIdle = prevCb;
      };

      this._onPlaybackIdle = () => {
        cleanup();
        prevCb?.();
        resolve();
      };

      timer = setTimeout(() => {
        audioLog("waitForIdle timed out after", timeoutMs, "ms");
        cleanup();
        resolve();
      }, timeoutMs);
    });
  }

  // =================================================================
  // Initialization
  // =================================================================

  async init() {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;

    // "interactive" hint = low-latency bidirectional audio (better for mic capture)
    this.audioContext = new Ctx({ latencyHint: "interactive" });

    // Create ring buffer sized to MAX_ACCUMULATOR_MS at context sample rate
    const ringCapacity = Math.floor(
      this.audioContext.sampleRate * MAX_ACCUMULATOR_MS / 1000
    );
    this.ringBuffer = new RingBuffer(ringCapacity);

    console.log(
      `[AudioEngine] Created context at ${this.audioContext.sampleRate}Hz, ` +
      `state: ${this.audioContext.state}, ` +
      `baseLatency: ${this.audioContext.baseLatency?.toFixed(3) ?? "N/A"}s, ` +
      `ringBuffer: ${ringCapacity} samples (${MAX_ACCUMULATOR_MS}ms)`
    );

    this.installUnlockListeners();
    this.installVisibilityHandler();

    try {
      await this.audioContext.audioWorklet.addModule(
        "/worklets/audio-capture-processor.js"
      );
      this._useWorklet = true;
      console.log("[AudioEngine] AudioWorklet loaded successfully");
    } catch (err) {
      console.warn(
        "[AudioEngine] AudioWorklet failed to load, falling back to ScriptProcessor:",
        err
      );
      this._useWorklet = false;
    }
  }

  private installUnlockListeners() {
    if (!this.audioContext) return;

    const ctx = this.audioContext;
    if (ctx.state !== "suspended") return;

    const unlock = () => {
      if (ctx.state === "suspended") {
        ctx.resume().then(() => {
          console.log(`[AudioEngine] Context resumed via user gesture, state: ${ctx.state}`);
          cleanup();
        }).catch(() => {});
      } else {
        cleanup();
      }
    };

    const cleanup = () => {
      const events = ["touchstart", "touchend", "mousedown", "click", "keydown"];
      events.forEach((e) => document.body.removeEventListener(e, unlock, false));
      this._unlockBound = null;
    };

    this._unlockBound = unlock;
    const events = ["touchstart", "touchend", "mousedown", "click", "keydown"];
    events.forEach((e) =>
      document.body.addEventListener(e, unlock, { capture: false, passive: true })
    );
  }

  // =================================================================
  // Page Visibility Handling (v2.5)
  //
  // On hidden: immediately try to resume AudioContext (catch early
  // suspension) — the background keepalive interval handles ongoing checks.
  //
  // On visible: defensive AudioContext.resume() + mic track health check.
  //
  // Mic tracks are NEVER disabled — audio continues streaming so the user
  // can keep talking while in another tab.
  // =================================================================

  private installVisibilityHandler() {
    if (typeof document === "undefined") return;

    this._visibilityHandler = () => {
      if (document.visibilityState === "visible") {
        this.onPageVisible();
      } else {
        this.onPageHidden();
      }
    };

    document.addEventListener("visibilitychange", this._visibilityHandler);
  }

  private onPageHidden() {
    audioLog("Page hidden — ensuring AudioContext stays running");

    // Immediately try to resume if already suspended.
    // Some browsers suspend AudioContext the moment the tab goes hidden.
    if (this.audioContext?.state === "suspended") {
      this.audioContext.resume().then(() => {
        audioLog(`Context resumed on hide, state: ${this.audioContext?.state}`);
      }).catch(() => {});
    }

    // The background keepalive interval (started in startMic) will
    // continue checking every 3s and resuming if needed.
  }

  private onPageVisible() {
    audioLog("Page visible — checking AudioContext and mic health");

    // Resume AudioContext if it got suspended while in background
    if (this.audioContext?.state === "suspended") {
      this.audioContext.resume().then(() => {
        audioLog(`Context resumed on visibility, state: ${this.audioContext?.state}`);
      }).catch(() => {});
    }

    // Verify mic stream is still healthy (tracks can end unexpectedly)
    if (this._isMicActive && this.micStream) {
      const track = this.micStream.getAudioTracks()[0];
      if (track) {
        if (track.readyState === "ended") {
          console.warn("[AudioEngine] Mic track ended while in background — stream may need restart");
        } else if (!track.enabled) {
          // Re-enable if something disabled it
          console.warn("[AudioEngine] Mic track was disabled — re-enabling");
          track.enabled = true;
        }
      }
    }
  }

  get isPageVisible(): boolean {
    return typeof document !== "undefined"
      ? document.visibilityState === "visible"
      : true;
  }

  // =================================================================
  // Background AudioContext Keepalive (v2.5 — NEW)
  //
  // Chrome and Safari can suspend the AudioContext when a tab goes to
  // background to save battery. When this happens, the AudioWorklet
  // stops calling process() and no mic data flows.
  //
  // This interval runs every 3s and:
  //   1. Checks if AudioContext is suspended → resumes it
  //   2. Checks if mic track is still alive → warns if ended
  //   3. Ensures mic track is still enabled → re-enables if needed
  //
  // Started when mic capture begins, stopped when mic stops.
  // =================================================================

  private startBackgroundKeepalive() {
    this.stopBackgroundKeepalive();

    this._bgKeepaliveInterval = setInterval(() => {
      if (!this.audioContext || !this._isMicActive) return;

      // Check 1: Resume AudioContext if suspended
      if (this.audioContext.state === "suspended") {
        console.log("[AudioEngine] Background keepalive: AudioContext suspended — resuming");
        this.audioContext.resume().catch((err) => {
          console.warn("[AudioEngine] Background keepalive: resume failed:", err);
        });
      }

      // Check 2: Verify mic track is still alive and enabled
      if (this.micStream) {
        const track = this.micStream.getAudioTracks()[0];
        if (track) {
          if (track.readyState === "ended") {
            console.warn("[AudioEngine] Background keepalive: mic track ended");
            // Don't auto-restart — let useLiveSession handle reconnection
          } else if (!track.enabled) {
            console.warn("[AudioEngine] Background keepalive: mic track disabled — re-enabling");
            track.enabled = true;
          }
        }
      }
    }, BG_KEEPALIVE_INTERVAL_MS);

    audioLog("Background keepalive started");
  }

  private stopBackgroundKeepalive() {
    if (this._bgKeepaliveInterval) {
      clearInterval(this._bgKeepaliveInterval);
      this._bgKeepaliveInterval = null;
      audioLog("Background keepalive stopped");
    }
  }

  // =================================================================
  // Defensive AudioContext resume
  // =================================================================

  /**
   * Ensure the AudioContext is in "running" state.
   * Safari is especially strict about requiring user gestures and
   * may not resume on the first attempt.
   */
  private async ensureContextRunning(): Promise<void> {
    if (!this.audioContext) return;

    if (this.audioContext.state === "suspended") {
      try {
        await this.audioContext.resume();
        console.log(
          `[AudioEngine] Context resumed, state: ${this.audioContext.state}`
        );
      } catch (err) {
        console.warn("[AudioEngine] Failed to resume context:", err);
      }
    }

    // Safari sometimes needs a tick before it actually transitions
    if (this.audioContext.state !== "running") {
      await new Promise((r) => setTimeout(r, 100));
      try {
        await this.audioContext.resume();
        console.log(
          `[AudioEngine] Context resumed (retry), state: ${this.audioContext.state}`
        );
      } catch {
        // Best effort — continue anyway
      }
    }
  }

  // =================================================================
  // Mic Capture
  // =================================================================

  async startMic(onChunk: AudioChunkHandler) {
    if (!this.audioContext) throw new Error("AudioEngine not initialized");

    this.onAudioChunk = onChunk;

    await this.ensureContextRunning();

    this.micStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: { ideal: 1 },
        echoCancellation: { ideal: true },
        noiseSuppression: { ideal: true },
        autoGainControl: { ideal: true },
      },
    });

    const track = this.micStream.getAudioTracks()[0];
    if (track) {
      const settings = track.getSettings();
      console.log(
        `[AudioEngine] Mic opened: ${settings.sampleRate || "unknown"}Hz, ` +
          `${settings.channelCount || "?"}ch, device: ${settings.deviceId?.slice(0, 8)}`
      );
    }

    this.micSource = this.audioContext.createMediaStreamSource(this.micStream);

    if (this._useWorklet) {
      this.startWorkletCapture();
    } else {
      this.startScriptProcessorCapture();
    }

    this._isMicActive = true;

    // Start the background keepalive that prevents AudioContext suspension
    // when the tab goes to background. This is critical for mic to work
    // across tab switches.
    this.startBackgroundKeepalive();
  }

  /**
   * Shared mic frame handler — called by both worklet and ScriptProcessor paths.
   * Applies capture gating and echo suppression before forwarding to the callback.
   */
  private handleMicFrame(pcmBuffer: ArrayBuffer) {
    if (!this.onAudioChunk) return;

    // Hard gate: drop everything (e.g. during tool calls)
    if (this._captureGated) {
      this._gatedFrameCount++;
      return;
    }

    // Echo suppression: check frame energy during AI speech.
    if (this._echoSuppressionActive) {
      const energy = computeFrameEnergy(pcmBuffer);
      if (energy < this._echoSuppressionThreshold) {
        this._suppressedFrameCount++;
        return;
      }
      this._passedFrameCount++;
    }

    const base64 = this.arrayBufferToBase64(pcmBuffer);
    this.onAudioChunk(base64);
  }

  private startWorkletCapture() {
    if (!this.audioContext || !this.micSource) return;

    this._workletReceivedData = false;

    this.micNode = new AudioWorkletNode(
      this.audioContext,
      "audio-capture-processor"
    );

    (this.micNode as AudioWorkletNode).port.onmessage = (e) => {
      if (e.data.type === "audio") {
        // Mark that the worklet is alive and producing data
        if (!this._workletReceivedData) {
          this._workletReceivedData = true;
          this.clearWorkletHealthTimer();
          console.log("[AudioEngine] Worklet health check passed — receiving audio data");
        }

        // Route through shared handler for gating + echo suppression
        this.handleMicFrame(e.data.data);
      }
    };

    this.micSource.connect(this.micNode);

    // FIX: Connect worklet output to destination via a silent GainNode.
    // Chrome and Safari optimize away nodes whose output doesn't reach
    // the destination — they stop calling process() entirely.
    this.silentGainNode = this.audioContext.createGain();
    this.silentGainNode.gain.value = 0;
    this.micNode.connect(this.silentGainNode);
    this.silentGainNode.connect(this.audioContext.destination);

    console.log("[AudioEngine] Worklet capture started (output → silent gain → destination)");

    // Start health check timer
    this.startWorkletHealthCheck();
  }

  /**
   * Start a timer that monitors whether the worklet is producing data.
   */
  private startWorkletHealthCheck() {
    this.clearWorkletHealthTimer();

    this._workletHealthTimer = setTimeout(() => {
      if (!this._workletReceivedData && this._isMicActive) {
        console.warn(
          `[AudioEngine] Worklet produced no data in ${WORKLET_HEALTH_TIMEOUT_MS}ms — falling back to ScriptProcessor`
        );
        this.teardownWorkletCapture();
        this.startScriptProcessorCapture();
      }
    }, WORKLET_HEALTH_TIMEOUT_MS);
  }

  private clearWorkletHealthTimer() {
    if (this._workletHealthTimer) {
      clearTimeout(this._workletHealthTimer);
      this._workletHealthTimer = null;
    }
  }

  /**
   * Tear down the worklet capture path without stopping the mic stream.
   */
  private teardownWorkletCapture() {
    if (this.micNode) {
      this.micNode.disconnect();
      this.micNode = null;
    }
    if (this.silentGainNode) {
      this.silentGainNode.disconnect();
      this.silentGainNode = null;
    }
  }

  private startScriptProcessorCapture() {
    if (!this.audioContext || !this.micSource) return;

    const sp = this.audioContext.createScriptProcessor(
      SCRIPT_PROCESSOR_BUFFER,
      1,
      1
    );

    const inputRate = this.audioContext.sampleRate;
    this._spBuffer = [];

    sp.onaudioprocess = (e) => {
      const input = e.inputBuffer.getChannelData(0);
      if (!this.onAudioChunk) return;

      const downsampled = this.downsampleMic(input, inputRate, MIC_SAMPLE_RATE);
      const pcm = this.floatToInt16(downsampled);

      for (let i = 0; i < pcm.length; i++) {
        this._spBuffer.push(pcm[i]);
      }

      if (this._spBuffer.length >= this._spChunkSize) {
        const chunk = new Int16Array(
          this._spBuffer.splice(0, this._spChunkSize)
        );
        // Route through shared handler for gating + echo suppression
        this.handleMicFrame(chunk.buffer);
      }
    };

    this.micSource.connect(sp);
    sp.connect(this.audioContext.destination);
    this.micNode = sp;
    console.log("[AudioEngine] ScriptProcessor capture started (fallback)");
  }

  stopMic() {
    this.clearWorkletHealthTimer();
    this.stopBackgroundKeepalive();
    this.micNode?.disconnect();
    this.micSource?.disconnect();
    this.micStream?.getTracks().forEach((t) => t.stop());
    if (this.silentGainNode) {
      this.silentGainNode.disconnect();
      this.silentGainNode = null;
    }
    this.micNode = null;
    this.micSource = null;
    this.micStream = null;
    this.onAudioChunk = null;
    this._isMicActive = false;
    this._captureGated = false;
    this._gatedFrameCount = 0;
    this._echoSuppressionActive = false;
    this._suppressedFrameCount = 0;
    this._passedFrameCount = 0;
    this._spBuffer = [];
    this._workletReceivedData = false;
  }

  // =================================================================
  // Playback Pipeline
  // =================================================================

  playAudio(pcmData: ArrayBuffer) {
    if (!this.audioContext || !this.ringBuffer) return;

    if (this.audioContext.state === "suspended") {
      this.audioContext.resume().catch(() => {});
    }

    this._chunksReceived++;
    this.resetSilenceTimer();
    this._playbackIdleFired = false;

    // Int16 → Float32 using fast multiply instead of division
    const rawFloat32 = convertPcmToFloat32(pcmData);

    // Resample to context rate
    const ctxRate = this.audioContext.sampleRate;
    const float32 = ctxRate !== PLAYBACK_SAMPLE_RATE
      ? resample(rawFloat32, PLAYBACK_SAMPLE_RATE, ctxRate)
      : rawFloat32;

    // Push to ring buffer — overflow auto-drops oldest samples
    const dropped = this.ringBuffer.push(float32);
    if (dropped > 0) {
      this._samplesDropped += dropped;
      audioLog(`Ring buffer overflow — dropped ${dropped} oldest samples`);
    }

    audioLog(
      `Chunk #${this._chunksReceived}: +${float32.length} samples, ` +
      `ring: ${this.ringBuffer.length}/${this.ringBuffer.capacity}, ` +
      `jitterReady: ${this.jitterReady}`
    );

    // Jitter buffer threshold
    if (!this.jitterReady) {
      const samplesNeeded = Math.floor(ctxRate * JITTER_BUFFER_MS / 1000);
      if (this.ringBuffer.length >= samplesNeeded) {
        this.jitterReady = true;
        audioLog(
          `Jitter buffer ready (${this.ringBuffer.length}/${samplesNeeded} samples)`
        );
      } else {
        return;
      }
    }

    this.drainRingBuffer();
  }

  private drainRingBuffer() {
    if (!this.audioContext || !this.ringBuffer) return;

    const ctxRate = this.audioContext.sampleRate;
    const consolidationSamples = Math.floor(ctxRate * CONSOLIDATION_MS / 1000);

    while (this.ringBuffer.length >= consolidationSamples) {
      const raw = this.ringBuffer.drain(consolidationSamples);
      if (!raw) break;

      let processed = raw;
      if (this.needsFadeIn) {
        processed = applyFadeIn(raw, FADE_SAMPLES);
        this.needsFadeIn = false;
        audioLog("Applied fade-in");
      }

      const buf = this.audioContext.createBuffer(1, processed.length, ctxRate);
      buf.getChannelData(0).set(processed);
      this.playbackQueue.push(buf);
    }

    this.scheduleBuffers();
  }

  private flushRingBuffer() {
    if (!this.audioContext || !this.ringBuffer || this.ringBuffer.length === 0) {
      this.checkPlaybackIdle();
      return;
    }

    const ctxRate = this.audioContext.sampleRate;
    let chunk = this.ringBuffer.drainAll();

    if (chunk.length === 0) {
      this.checkPlaybackIdle();
      return;
    }

    if (this.needsFadeIn) {
      chunk = applyFadeIn(chunk, FADE_SAMPLES);
      this.needsFadeIn = false;
    }

    chunk = applyFadeOut(chunk, FADE_SAMPLES);
    audioLog(`Silence flush: ${chunk.length} samples with fade-out`);

    const buf = this.audioContext.createBuffer(1, chunk.length, ctxRate);
    buf.getChannelData(0).set(chunk);
    this.playbackQueue.push(buf);
    this.scheduleBuffers();

    this.needsFadeIn = true;
  }

  private resetSilenceTimer() {
    if (this.silenceTimer) clearTimeout(this.silenceTimer);
    this.silenceTimer = setTimeout(() => {
      this.flushRingBuffer();
    }, SILENCE_TIMEOUT_MS);
  }

  private scheduleBuffers() {
    if (!this.audioContext || this.playbackQueue.length === 0) return;

    const now = this.audioContext.currentTime;

    if (!this.isPlaying || this.nextPlayTime < now) {
      const gap = now - this.nextPlayTime;

      if (gap > LARGE_GAP_THRESHOLD_S || !this.isPlaying) {
        this.nextPlayTime = now + SCHEDULE_AHEAD_S;
        audioLog(`Timeline reset (gap: ${(gap * 1000).toFixed(0)}ms) → lead: ${SCHEDULE_AHEAD_S * 1000}ms`);
      } else {
        this.nextPlayTime = now + SMALL_GAP_LEAD_S;
        audioLog(`Small gap bridge (${(gap * 1000).toFixed(0)}ms) → lead: ${SMALL_GAP_LEAD_S * 1000}ms`);
      }
    }

    this.isPlaying = true;

    while (this.playbackQueue.length > 0) {
      const buf = this.playbackQueue.shift()!;
      const src = this.audioContext.createBufferSource();
      src.buffer = buf;
      src.connect(this.audioContext.destination);
      src.start(this.nextPlayTime);
      this.nextPlayTime += buf.duration;
      this._buffersScheduled++;

      this.scheduledSources.push(src);

      src.onended = () => {
        const idx = this.scheduledSources.indexOf(src);
        if (idx !== -1) this.scheduledSources.splice(idx, 1);

        if (
          this.scheduledSources.length === 0 &&
          this.playbackQueue.length === 0
        ) {
          this.isPlaying = false;
          this.checkPlaybackIdle();
        }
      };
    }
  }

  flush() {
    audioLog("flush() — clearing entire pipeline");

    this.ringBuffer?.clear();
    this.jitterReady = false;
    this.needsFadeIn = true;

    if (this.silenceTimer) {
      clearTimeout(this.silenceTimer);
      this.silenceTimer = null;
    }

    this.playbackQueue = [];

    for (const src of this.scheduledSources) {
      try {
        src.stop();
      } catch {
        // already stopped
      }
    }
    this.scheduledSources = [];

    this.isPlaying = false;
    this.nextPlayTime = 0;
    this._chunksReceived = 0;
    this._buffersScheduled = 0;
    this._samplesDropped = 0;
  }

  get isOutputPlaying() {
    return this.isPlaying;
  }

  // =================================================================
  // Teardown
  // =================================================================

  destroy() {
    this.stopMic();
    this.flush();

    if (this._visibilityHandler) {
      document.removeEventListener("visibilitychange", this._visibilityHandler);
      this._visibilityHandler = null;
    }

    if (this._unlockBound) {
      const events = ["touchstart", "touchend", "mousedown", "click", "keydown"];
      events.forEach((e) =>
        document.body.removeEventListener(e, this._unlockBound!, false)
      );
      this._unlockBound = null;
    }

    this.ringBuffer = null;

    if (this.audioContext) {
      this.audioContext.close();
      this.audioContext = null;
    }
  }

  // =================================================================
  // Mic audio helpers
  // =================================================================

  private downsampleMic(
    input: Float32Array,
    inputRate: number,
    outputRate: number
  ): Float32Array {
    if (inputRate === outputRate) return input;
    const ratio = inputRate / outputRate;
    const length = Math.floor(input.length / ratio);
    const output = new Float32Array(length);
    for (let i = 0; i < length; i++) {
      const idx = i * ratio;
      const lo = Math.floor(idx);
      const hi = Math.min(lo + 1, input.length - 1);
      const frac = idx - lo;
      output[i] = input[lo] * (1 - frac) + input[hi] * frac;
    }
    return output;
  }

  private floatToInt16(float32Array: Float32Array): Int16Array {
    const int16 = new Int16Array(float32Array.length);
    for (let i = 0; i < float32Array.length; i++) {
      const s = Math.max(-1, Math.min(1, float32Array[i]));
      int16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return int16;
  }

  private arrayBufferToBase64(buffer: ArrayBuffer): string {
    const bytes = new Uint8Array(buffer);
    let binary = "";
    for (let i = 0; i < bytes.byteLength; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary);
  }
}

// =================================================================
// Standalone audio utilities
// =================================================================

function resample(
  input: Float32Array,
  inputRate: number,
  outputRate: number
): Float32Array {
  if (inputRate === outputRate) return input;

  const ratio = inputRate / outputRate;
  const length = Math.floor(input.length / ratio);
  const output = new Float32Array(length);

  for (let i = 0; i < length; i++) {
    const idx = i * ratio;
    const lo = Math.floor(idx);
    const hi = Math.min(lo + 1, input.length - 1);
    const frac = idx - lo;
    output[i] = input[lo] * (1 - frac) + input[hi] * frac;
  }

  return output;
}

function applyFadeIn(samples: Float32Array, fadeSamples: number): Float32Array {
  const out = new Float32Array(samples);
  const fade = Math.min(fadeSamples, Math.floor(out.length / 2));
  for (let i = 0; i < fade; i++) {
    out[i] *= 0.5 * (1 - Math.cos(Math.PI * (i / fade)));
  }
  return out;
}

function applyFadeOut(samples: Float32Array, fadeSamples: number): Float32Array {
  const out = new Float32Array(samples);
  const fade = Math.min(fadeSamples, Math.floor(out.length / 2));
  const len = out.length;
  for (let i = 0; i < fade; i++) {
    out[len - 1 - i] *= 0.5 * (1 - Math.cos(Math.PI * (i / fade)));
  }
  return out;
}

/**
 * Convert raw PCM ArrayBuffer (16-bit signed LE) to Float32Array.
 */
function convertPcmToFloat32(pcmData: ArrayBuffer): Float32Array {
  const int16 = new Int16Array(pcmData);
  const len = int16.length;
  const out = new Float32Array(len);
  const scale = 1 / 32768;
  for (let i = 0; i < len; i++) {
    out[i] = int16[i] * scale;
  }
  return out;
}