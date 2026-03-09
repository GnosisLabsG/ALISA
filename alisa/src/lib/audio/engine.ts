// src/lib/audio/engine.ts
//
// Manages mic capture (16kHz PCM → base64) and audio playback (24kHz PCM).
//
// Mobile reliability fixes:
//   - AudioContext created WITHOUT a forced sampleRate so the browser
//     uses the hardware-native rate. The worklet's `sampleRate` global
//     reflects this automatically and downsamples correctly.
//   - iOS AudioContext unlock: we listen for touch/click events to
//     resume a suspended context, since mobile browsers require a user
//     gesture in the direct call stack.
//   - getUserMedia constraints use `ideal` instead of `exact` to avoid
//     OverconstrainedError on devices that don't support mono-only.
//   - Fallback to ScriptProcessorNode if AudioWorklet fails to load
//     (Safari iOS can fail silently with zero console output).

type AudioChunkHandler = (base64: string) => void;

const MIC_SAMPLE_RATE = 16000;
const PLAYBACK_SAMPLE_RATE = 24000;
const FADE_SAMPLES = 12;
const SCHEDULE_AHEAD = 0.02;

// ScriptProcessor fallback config
const SCRIPT_PROCESSOR_BUFFER = 4096;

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

  // Playback state
  private playbackQueue: AudioBuffer[] = [];
  private scheduledSources: AudioBufferSourceNode[] = [];
  private nextPlayTime = 0;
  private isPlaying = false;
  private _isMicActive = false;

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
   * Initialize the audio context.
   * Does NOT force a sampleRate — lets the browser use the hardware-native
   * rate, which avoids mismatch errors on mobile browsers.
   */
  async init() {
    // Don't force sampleRate — mobile devices may use 44100, 48000, etc.
    // The worklet reads `sampleRate` automatically and downsamples correctly.
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    this.audioContext = new Ctx();

    console.log(
      `[AudioEngine] Created context at ${this.audioContext.sampleRate}Hz, state: ${this.audioContext.state}`
    );

    // iOS/Safari: context may start suspended. Install unlock listeners
    // so the next user gesture resumes it.
    this.installUnlockListeners();

    // Try to load the AudioWorklet. If it fails (Safari iOS can fail
    // silently), we fall back to ScriptProcessorNode.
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

  /**
   * Install touch/click listeners that resume a suspended AudioContext.
   * Mobile browsers require resume() to be in the direct call stack
   * of a user gesture — this catches cases where the context was
   * created outside a gesture (e.g. deep in an async chain).
   */
  private installUnlockListeners() {
    if (!this.audioContext) return;

    const ctx = this.audioContext;
    if (ctx.state !== "suspended") return;

    const unlock = () => {
      if (ctx.state === "suspended") {
        ctx.resume().then(() => {
          console.log(`[AudioEngine] Context resumed via user gesture, state: ${ctx.state}`);
          cleanup();
        }).catch(() => {
          // iOS "interrupted" state — try again on next gesture
        });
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

  /**
   * Start capturing mic audio.
   * @param onChunk - called with base64-encoded 16kHz PCM chunks (~100ms)
   */
  async startMic(onChunk: AudioChunkHandler) {
    if (!this.audioContext) throw new Error("AudioEngine not initialized");

    this.onAudioChunk = onChunk;

    // Ensure context is running (may be suspended on mobile)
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

    // Use relaxed constraints — `exact` can fail on mobile devices
    this.micStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: { ideal: 1 },
        echoCancellation: { ideal: true },
        noiseSuppression: { ideal: true },
        autoGainControl: { ideal: true },
      },
    });

    // Log actual mic settings for debugging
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

  /**
   * Primary path: AudioWorklet-based capture.
   */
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
    // Connect to a silent destination to keep the graph alive
    this.micNode.connect(this.audioContext.createGain());
    console.log("[AudioEngine] Worklet capture started");
  }

  /**
   * Fallback path: ScriptProcessorNode-based capture.
   * Used when AudioWorklet fails to load (e.g. Safari iOS).
   * Performs the same downsampling + Int16 conversion inline.
   */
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

      // Downsample to 16kHz
      const downsampled = this.downsample(input, inputRate, MIC_SAMPLE_RATE);
      const pcm = this.floatToInt16(downsampled);

      // Accumulate
      for (let i = 0; i < pcm.length; i++) {
        this._spBuffer.push(pcm[i]);
      }

      // Send chunk
      if (this._spBuffer.length >= this._spChunkSize) {
        const chunk = new Int16Array(
          this._spBuffer.splice(0, this._spChunkSize)
        );
        const base64 = this.arrayBufferToBase64(chunk.buffer);
        this.onAudioChunk(base64);
      }
    };

    this.micSource.connect(sp);
    sp.connect(this.audioContext.destination); // Must connect to keep alive
    this.micNode = sp;
    console.log("[AudioEngine] ScriptProcessor capture started (fallback)");
  }

  /**
   * Stop mic capture.
   */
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

  /**
   * Enqueue raw PCM audio (24kHz, 16-bit, mono) for gapless playback.
   */
  playAudio(pcmData: ArrayBuffer) {
    if (!this.audioContext) return;

    // Ensure context is running for playback too
    if (this.audioContext.state === "suspended") {
      this.audioContext.resume().catch(() => {});
    }

    const int16 = new Int16Array(pcmData);
    let float32 = new Float32Array(int16.length);
    for (let i = 0; i < int16.length; i++) {
      float32[i] = int16[i] / 32768;
    }

    float32 = applyBoundaryFade(float32, FADE_SAMPLES);

    const ctxRate = this.audioContext.sampleRate;
    if (ctxRate !== PLAYBACK_SAMPLE_RATE) {
      float32 = resample(float32, PLAYBACK_SAMPLE_RATE, ctxRate);
    }

    const buf = this.audioContext.createBuffer(1, float32.length, ctxRate);
    buf.getChannelData(0).set(float32);

    this.playbackQueue.push(buf);
    this.scheduleBuffers();
  }

  private scheduleBuffers() {
    if (!this.audioContext || this.playbackQueue.length === 0) return;

    const now = this.audioContext.currentTime;

    if (!this.isPlaying || this.nextPlayTime < now) {
      this.nextPlayTime = now + SCHEDULE_AHEAD;
    }

    this.isPlaying = true;

    while (this.playbackQueue.length > 0) {
      const buf = this.playbackQueue.shift()!;
      const src = this.audioContext.createBufferSource();
      src.buffer = buf;
      src.connect(this.audioContext.destination);
      src.start(this.nextPlayTime);
      this.nextPlayTime += buf.duration;

      this.scheduledSources.push(src);

      src.onended = () => {
        const idx = this.scheduledSources.indexOf(src);
        if (idx !== -1) this.scheduledSources.splice(idx, 1);

        if (
          this.scheduledSources.length === 0 &&
          this.playbackQueue.length === 0
        ) {
          this.isPlaying = false;
        }
      };
    }
  }

  flush() {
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
  }

  get isOutputPlaying() {
    return this.isPlaying;
  }

  destroy() {
    this.stopMic();
    this.flush();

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

  // --- Audio processing helpers ---

  private downsample(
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

// -----------------------------------------------
// Standalone audio utilities
// -----------------------------------------------

/**
 * Resample audio using linear interpolation.
 * Works for both upsampling and downsampling.
 */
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

/**
 * Apply a short cosine fade-in/fade-out ramp to chunk boundaries.
 */
function applyBoundaryFade(
  samples: Float32Array,
  fadeSamples: number
): Float32Array {
  const out = new Float32Array(samples);
  const len = out.length;
  const fade = Math.min(fadeSamples, Math.floor(len / 2));

  for (let i = 0; i < fade; i++) {
    const t = i / fade;
    const gain = 0.5 * (1 - Math.cos(Math.PI * t));
    out[i] *= gain;
    out[len - 1 - i] *= gain;
  }

  return out;
}