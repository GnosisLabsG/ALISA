// src/lib/audio/engine.ts
//
// Manages mic capture (16kHz PCM → base64) and audio playback (24kHz PCM).
//
// Playback pipeline (v2 — smooth audio):
//   1. Incoming PCM chunks are decoded (Int16→Float32) and resampled
//   2. Samples accumulate in a jitter buffer
//   3. Once the buffer has enough data, playback begins
//   4. Accumulated samples are consolidated into ~100ms AudioBuffers
//   5. Fade-in applied only on first chunk after silence
//   6. Fade-out applied only when silence gap detected
//   7. Small scheduling gaps bridged smoothly; only large gaps hard-reset
//
// Mobile reliability:
//   - AudioContext without forced sampleRate
//   - iOS unlock via touch/click listeners
//   - getUserMedia with `ideal` constraints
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
  AUDIO_DEBUG,
} from "@/lib/constants";

type AudioChunkHandler = (base64: string) => void;

// ScriptProcessor fallback config
const SCRIPT_PROCESSOR_BUFFER = 4096;

// -----------------------------------------------
// Debug logger — can be toggled at runtime via
// (window as any).__ALISA_AUDIO_DEBUG = true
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

  // ScriptProcessor fallback state
  private _spBuffer: number[] = [];
  private _spChunkSize = 1600; // ~100ms at 16kHz

  // --- Playback state ---
  private playbackQueue: AudioBuffer[] = [];
  private scheduledSources: AudioBufferSourceNode[] = [];
  private nextPlayTime = 0;
  private isPlaying = false;
  private _isMicActive = false;

  // --- Jitter buffer state ---
  private pcmAccumulator: number[] = [];
  private jitterReady = false;
  private needsFadeIn = true;
  private silenceTimer: ReturnType<typeof setTimeout> | null = null;

  // --- Playback-complete callback ---
  private _onPlaybackIdle: (() => void) | null = null;
  private _playbackIdleFired = true;

  // --- Stats (exposed for debug) ---
  private _chunksReceived = 0;
  private _buffersScheduled = 0;

  // iOS unlock listeners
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

  /**
   * Register a callback that fires when all audio has finished playing.
   * Accumulator empty + queue empty + all scheduled sources ended.
   */
  set onPlaybackIdle(cb: (() => void) | null) {
    this._onPlaybackIdle = cb;
  }

  /**
   * Whether the engine has pending audio in any stage of the pipeline.
   */
  get hasPendingAudio(): boolean {
    return (
      this.pcmAccumulator.length > 0 ||
      this.playbackQueue.length > 0 ||
      this.scheduledSources.length > 0
    );
  }

  /**
   * Check if playback just became idle and fire the callback.
   */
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

  /**
   * Returns a promise that resolves when the playback pipeline is idle.
   * Resolves immediately if already idle. Safety timeout prevents hanging.
   */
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
    this.audioContext = new Ctx();

    console.log(
      `[AudioEngine] Created context at ${this.audioContext.sampleRate}Hz, state: ${this.audioContext.state}`
    );

    this.installUnlockListeners();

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
  // Mic Capture
  // =================================================================

  async startMic(onChunk: AudioChunkHandler) {
    if (!this.audioContext) throw new Error("AudioEngine not initialized");

    this.onAudioChunk = onChunk;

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
    this._isMicActive = false;
    this._spBuffer = [];
  }

  // =================================================================
  // Playback Pipeline
  // =================================================================

  /**
   * Enqueue raw PCM audio (24kHz, 16-bit, mono) for smooth playback.
   */
  playAudio(pcmData: ArrayBuffer) {
    if (!this.audioContext) return;

    if (this.audioContext.state === "suspended") {
      this.audioContext.resume().catch(() => {});
    }

    this._chunksReceived++;

    // Reset silence timer — we're still receiving audio
    this.resetSilenceTimer();

    // Mark that we have pending audio
    this._playbackIdleFired = false;

    // Step 1: Int16 → Float32
    const int16 = new Int16Array(pcmData);
    let float32 = new Float32Array(int16.length);
    for (let i = 0; i < int16.length; i++) {
      float32[i] = int16[i] / 32768;
    }

    // Step 2: Resample to AudioContext rate
    const ctxRate = this.audioContext.sampleRate;
    if (ctxRate !== PLAYBACK_SAMPLE_RATE) {
      float32 = resample(float32, PLAYBACK_SAMPLE_RATE, ctxRate);
    }

    // Step 3: Push to accumulator
    for (let i = 0; i < float32.length; i++) {
      this.pcmAccumulator.push(float32[i]);
    }

    audioLog(
      `Chunk #${this._chunksReceived}: +${float32.length} samples, ` +
      `accumulator: ${this.pcmAccumulator.length}, jitterReady: ${this.jitterReady}`
    );

    // Step 4: Check jitter buffer threshold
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

    // Step 5: Drain into scheduled buffers
    this.drainAccumulator();
  }

  /**
   * Drain the accumulator into consolidated AudioBuffers and schedule them.
   */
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

  /**
   * Flush remaining accumulated samples with a fade-out.
   * Called when no new audio arrives for SILENCE_TIMEOUT_MS.
   */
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

  /**
   * Schedule all queued AudioBuffers for gapless playback.
   */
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

  /**
   * Immediately stop all playback and reset the pipeline.
   */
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
  // Mic audio processing helpers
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