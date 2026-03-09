// src/lib/audio/engine.ts
//
// Manages mic capture (16kHz PCM → base64) and audio playback (24kHz PCM).
//
// Playback pipeline (v2.1 — smooth + reliable):
//   1. Incoming PCM chunks decoded + resampled
//   2. Jitter buffer accumulates before first playback
//   3. Consolidation into ~100ms AudioBuffers
//   4. Smart fading at speech boundaries only
//   5. Soft gap recovery for small gaps
//   6. Accumulator cap prevents unbounded memory growth
//
// Reliability:
//   - latencyHint: "playback" for consistent scheduling on mobile
//   - Page Visibility API: mic paused when tab hidden, resumed on return
//   - iOS AudioContext unlock via user gesture listeners
//   - ScriptProcessorNode fallback if AudioWorklet fails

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

type AudioChunkHandler = (base64: string) => void;

const SCRIPT_PROCESSOR_BUFFER = 4096;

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

export class AudioEngine {
  private audioContext: AudioContext | null = null;
  private micStream: MediaStream | null = null;
  private micNode: AudioWorkletNode | ScriptProcessorNode | null = null;
  private micSource: MediaStreamAudioSourceNode | null = null;
  private onAudioChunk: AudioChunkHandler | null = null;
  private _useWorklet = true;

  // ScriptProcessor fallback
  private _spBuffer: number[] = [];
  private _spChunkSize = 1600;

  // --- Playback state ---
  private playbackQueue: AudioBuffer[] = [];
  private scheduledSources: AudioBufferSourceNode[] = [];
  private nextPlayTime = 0;
  private isPlaying = false;
  private _isMicActive = false;

  // --- Jitter buffer ---
  private pcmAccumulator: number[] = [];
  private jitterReady = false;
  private needsFadeIn = true;
  private silenceTimer: ReturnType<typeof setTimeout> | null = null;
  private maxAccumulatorSamples = 0; // computed after init from context rate

  // --- Playback-complete callback ---
  private _onPlaybackIdle: (() => void) | null = null;
  private _playbackIdleFired = true;

  // --- Stats ---
  private _chunksReceived = 0;
  private _buffersScheduled = 0;

  // --- Visibility handling ---
  private _visibilityHandler: (() => void) | null = null;
  private _micWasActiveBeforeHide = false;
  private _savedOnAudioChunk: AudioChunkHandler | null = null;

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

  set onPlaybackIdle(cb: (() => void) | null) {
    this._onPlaybackIdle = cb;
  }

  get hasPendingAudio(): boolean {
    return (
      this.pcmAccumulator.length > 0 ||
      this.playbackQueue.length > 0 ||
      this.scheduledSources.length > 0
    );
  }

  private checkPlaybackIdle() {
    if (!this.hasPendingAudio && !this._playbackIdleFired) {
      this._playbackIdleFired = true;
      audioLog(
        `Playback idle — ${this._chunksReceived} chunks received, ` +
        `${this._buffersScheduled} buffers scheduled this burst`
      );
      this._chunksReceived = 0;
      this._buffersScheduled = 0;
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

    // Use "playback" latencyHint for consistent scheduling.
    // This gives the browser larger internal buffers, reducing
    // glitches on mobile at the cost of ~150ms extra latency —
    // imperceptible for AI voice output.
    this.audioContext = new Ctx({ latencyHint: "playback" });

    // Compute accumulator cap based on actual context sample rate
    this.maxAccumulatorSamples = Math.floor(
      this.audioContext.sampleRate * MAX_ACCUMULATOR_MS / 1000
    );

    console.log(
      `[AudioEngine] Created context at ${this.audioContext.sampleRate}Hz, ` +
      `state: ${this.audioContext.state}, ` +
      `baseLatency: ${this.audioContext.baseLatency?.toFixed(3) ?? "N/A"}s, ` +
      `accumulatorCap: ${this.maxAccumulatorSamples} samples`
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
  // Page Visibility Handling
  //
  // On mobile, switching tabs or locking the screen can suspend the
  // AudioContext and cause mic audio to be garbage or silent.
  // We proactively mute mic tracks when hidden and resume on return.
  // =================================================================

  private installVisibilityHandler() {
    if (typeof document === "undefined") return;

    this._visibilityHandler = () => {
      if (document.visibilityState === "hidden") {
        this.onPageHidden();
      } else {
        this.onPageVisible();
      }
    };

    document.addEventListener("visibilitychange", this._visibilityHandler);
  }

  private onPageHidden() {
    audioLog("Page hidden — muting mic tracks");

    // Mute mic tracks instead of fully stopping (keeps stream alive)
    this._micWasActiveBeforeHide = this._isMicActive;
    if (this.micStream) {
      this.micStream.getAudioTracks().forEach((t) => {
        t.enabled = false;
      });
    }
  }

  private onPageVisible() {
    audioLog("Page visible — resuming");

    // Resume AudioContext (may have been suspended by OS)
    if (this.audioContext?.state === "suspended") {
      this.audioContext.resume().then(() => {
        audioLog(`Context resumed on visibility, state: ${this.audioContext?.state}`);
      }).catch(() => {});
    }

    // Unmute mic tracks
    if (this._micWasActiveBeforeHide && this.micStream) {
      this.micStream.getAudioTracks().forEach((t) => {
        t.enabled = true;
      });
      audioLog("Mic tracks re-enabled");
    }
  }

  /**
   * Whether the page is currently visible.
   * Useful for the session hook to decide if reconnection UI should show.
   */
  get isPageVisible(): boolean {
    return typeof document !== "undefined"
      ? document.visibilityState === "visible"
      : true;
  }

  // =================================================================
  // Mic Capture
  // =================================================================

  async startMic(onChunk: AudioChunkHandler) {
    if (!this.audioContext) throw new Error("AudioEngine not initialized");

    this.onAudioChunk = onChunk;
    this._savedOnAudioChunk = onChunk;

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

    // If page is already hidden when mic starts (edge case during reconnect),
    // mute immediately
    if (typeof document !== "undefined" && document.visibilityState === "hidden") {
      this.micStream.getAudioTracks().forEach((t) => {
        t.enabled = false;
      });
      this._micWasActiveBeforeHide = true;
    }
  }

  private startWorkletCapture() {
    if (!this.audioContext || !this.micSource) return;

    this.micNode = new AudioWorkletNode(
      this.audioContext,
      "audio-capture-processor"
    );

    (this.micNode as AudioWorkletNode).port.onmessage = (e) => {
      if (e.data.type === "audio" && this.onAudioChunk) {
        const base64 = this.arrayBufferToBase64(e.data.data);
        this.onAudioChunk(base64);
      }
    };

    this.micSource.connect(this.micNode);
    this.micNode.connect(this.audioContext.createGain());
    console.log("[AudioEngine] Worklet capture started");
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
        const base64 = this.arrayBufferToBase64(chunk.buffer);
        this.onAudioChunk(base64);
      }
    };

    this.micSource.connect(sp);
    sp.connect(this.audioContext.destination);
    this.micNode = sp;
    console.log("[AudioEngine] ScriptProcessor capture started (fallback)");
  }

  stopMic() {
    this.micNode?.disconnect();
    this.micSource?.disconnect();
    this.micStream?.getTracks().forEach((t) => t.stop());
    this.micNode = null;
    this.micSource = null;
    this.micStream = null;
    this.onAudioChunk = null;
    this._savedOnAudioChunk = null;
    this._isMicActive = false;
    this._micWasActiveBeforeHide = false;
    this._spBuffer = [];
  }

  // =================================================================
  // Playback Pipeline
  // =================================================================

  playAudio(pcmData: ArrayBuffer) {
    if (!this.audioContext) return;

    if (this.audioContext.state === "suspended") {
      this.audioContext.resume().catch(() => {});
    }

    this._chunksReceived++;
    this.resetSilenceTimer();
    this._playbackIdleFired = false;

    // Int16 → Float32
    const int16 = new Int16Array(pcmData);
    let float32 = new Float32Array(int16.length);
    for (let i = 0; i < int16.length; i++) {
      float32[i] = int16[i] / 32768;
    }

    // Resample to context rate
    const ctxRate = this.audioContext.sampleRate;
    if (ctxRate !== PLAYBACK_SAMPLE_RATE) {
      float32 = resample(float32, PLAYBACK_SAMPLE_RATE, ctxRate);
    }

    // Push to accumulator
    for (let i = 0; i < float32.length; i++) {
      this.pcmAccumulator.push(float32[i]);
    }

    // --- Accumulator backpressure ---
    // If Gemini sends faster than we can play, cap the accumulator
    // by dropping oldest samples. This prevents unbounded memory growth.
    if (this.maxAccumulatorSamples > 0 && this.pcmAccumulator.length > this.maxAccumulatorSamples) {
      const excess = this.pcmAccumulator.length - this.maxAccumulatorSamples;
      this.pcmAccumulator.splice(0, excess);
      audioLog(`Accumulator capped — dropped ${excess} oldest samples`);
    }

    audioLog(
      `Chunk #${this._chunksReceived}: +${float32.length} samples, ` +
      `accumulator: ${this.pcmAccumulator.length}, jitterReady: ${this.jitterReady}`
    );

    // Jitter buffer threshold
    if (!this.jitterReady) {
      const samplesNeeded = Math.floor(ctxRate * JITTER_BUFFER_MS / 1000);
      if (this.pcmAccumulator.length >= samplesNeeded) {
        this.jitterReady = true;
        audioLog(
          `Jitter buffer ready (${this.pcmAccumulator.length}/${samplesNeeded} samples)`
        );
      } else {
        return;
      }
    }

    this.drainAccumulator();
  }

  private drainAccumulator() {
    if (!this.audioContext || this.pcmAccumulator.length === 0) return;

    const ctxRate = this.audioContext.sampleRate;
    const consolidationSamples = Math.floor(ctxRate * CONSOLIDATION_MS / 1000);

    while (this.pcmAccumulator.length >= consolidationSamples) {
      const raw = new Float32Array(
        this.pcmAccumulator.splice(0, consolidationSamples)
      );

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

  private flushAccumulator() {
    if (!this.audioContext || this.pcmAccumulator.length === 0) {
      this.checkPlaybackIdle();
      return;
    }

    const ctxRate = this.audioContext.sampleRate;
    let chunk = new Float32Array(this.pcmAccumulator.splice(0));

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
      this.flushAccumulator();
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

    this.pcmAccumulator = [];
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

    // Remove visibility handler
    if (this._visibilityHandler) {
      document.removeEventListener("visibilitychange", this._visibilityHandler);
      this._visibilityHandler = null;
    }

    // Remove unlock listeners
    if (this._unlockBound) {
      const events = ["touchstart", "touchend", "mousedown", "click", "keydown"];
      events.forEach((e) =>
        document.body.removeEventListener(e, this._unlockBound!, false)
      );
      this._unlockBound = null;
    }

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