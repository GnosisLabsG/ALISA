// src/lib/audio/engine.ts
//
// Manages mic capture (16kHz PCM → base64) and audio playback (24kHz PCM).
// Uses AudioWorklet for low-latency mic capture and gapless scheduled
// playback that eliminates crackling/clicks between chunks.

type AudioChunkHandler = (base64: string) => void;

const MIC_SAMPLE_RATE = 16000;
const PLAYBACK_SAMPLE_RATE = 24000;

// Fade ramp length in samples (at playback rate) — ~0.5ms at 24kHz
const FADE_SAMPLES = 12;

// Small buffer ahead of "now" to avoid scheduling in the past (seconds)
const SCHEDULE_AHEAD = 0.02;

export class AudioEngine {
  private audioContext: AudioContext | null = null;
  private micStream: MediaStream | null = null;
  private micNode: AudioWorkletNode | null = null;
  private micSource: MediaStreamAudioSourceNode | null = null;
  private onAudioChunk: AudioChunkHandler | null = null;

  // Playback — gapless scheduling
  private playbackQueue: AudioBuffer[] = [];
  private scheduledSources: AudioBufferSourceNode[] = [];
  private nextPlayTime = 0;
  private isPlaying = false;
  private _isMicActive = false;

  get isMicActive() {
    return this._isMicActive;
  }

  /** Expose for VolumeMonitor connection */
  get context() {
    return this.audioContext;
  }

  /** Expose for VolumeMonitor connection */
  get micSourceNode() {
    return this.micSource;
  }

  /**
   * Initialize the audio context. Must be called from a user gesture.
   */
  async init() {
    this.audioContext = new AudioContext({ sampleRate: 48000 });

    // Load the capture worklet
    await this.audioContext.audioWorklet.addModule(
      "/worklets/audio-capture-processor.js"
    );
  }

  /**
   * Start capturing mic audio.
   * @param onChunk - called with base64-encoded PCM chunks (~100ms each)
   */
  async startMic(onChunk: AudioChunkHandler) {
    if (!this.audioContext) throw new Error("AudioEngine not initialized");

    this.onAudioChunk = onChunk;

    if (this.audioContext.state === "suspended") {
      await this.audioContext.resume();
    }

    this.micStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        sampleRate: { ideal: 48000 },
        channelCount: { exact: 1 },
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });

    this.micSource = this.audioContext.createMediaStreamSource(this.micStream);
    this.micNode = new AudioWorkletNode(
      this.audioContext,
      "audio-capture-processor"
    );

    this.micNode.port.onmessage = (e) => {
      if (e.data.type === "audio" && this.onAudioChunk) {
        const base64 = this.arrayBufferToBase64(e.data.data);
        this.onAudioChunk(base64);
      }
    };

    this.micSource.connect(this.micNode);
    this.micNode.connect(this.audioContext.createGain());
    this._isMicActive = true;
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
  }

  /**
   * Enqueue raw PCM audio (24kHz, 16-bit, mono) for gapless playback.
   * Upsamples to context rate, applies boundary smoothing, and schedules
   * precisely on the audio clock to eliminate gaps/clicks.
   */
  playAudio(pcmData: ArrayBuffer) {
    if (!this.audioContext) return;

    // Step 1: Int16 → Float32
    const int16 = new Int16Array(pcmData);
    let float32 = new Float32Array(int16.length);
    for (let i = 0; i < int16.length; i++) {
      float32[i] = int16[i] / 32768;
    }

    // Step 2: Apply fade-in/fade-out ramp to smooth chunk boundaries
    float32 = applyBoundaryFade(float32, FADE_SAMPLES);

    // Step 3: Upsample from 24kHz to context sample rate (e.g. 48kHz)
    const ctxRate = this.audioContext.sampleRate;
    if (ctxRate !== PLAYBACK_SAMPLE_RATE) {
      float32 = upsample(float32, PLAYBACK_SAMPLE_RATE, ctxRate);
    }

    // Step 4: Create AudioBuffer at the context's native rate
    const buf = this.audioContext.createBuffer(1, float32.length, ctxRate);
    buf.getChannelData(0).set(float32);

    // Step 5: Schedule for gapless playback
    this.playbackQueue.push(buf);
    this.scheduleBuffers();
  }

  /**
   * Schedule queued buffers back-to-back on the audio timeline.
   * Uses precise start times so there are zero gaps between chunks.
   */
  private scheduleBuffers() {
    if (!this.audioContext || this.playbackQueue.length === 0) return;

    const now = this.audioContext.currentTime;

    // If nothing is playing or we've fallen behind, reset timeline
    if (!this.isPlaying || this.nextPlayTime < now) {
      this.nextPlayTime = now + SCHEDULE_AHEAD;
    }

    this.isPlaying = true;

    while (this.playbackQueue.length > 0) {
      const buf = this.playbackQueue.shift()!;
      const src = this.audioContext.createBufferSource();
      src.buffer = buf;
      src.connect(this.audioContext.destination);

      // Schedule at exact time — no gaps
      src.start(this.nextPlayTime);
      this.nextPlayTime += buf.duration;

      // Track source so we can stop it on flush
      this.scheduledSources.push(src);

      // Clean up when done
      src.onended = () => {
        const idx = this.scheduledSources.indexOf(src);
        if (idx !== -1) this.scheduledSources.splice(idx, 1);

        // Mark not playing when all sources have finished
        if (this.scheduledSources.length === 0 && this.playbackQueue.length === 0) {
          this.isPlaying = false;
        }
      };
    }
  }

  /**
   * Flush the playback queue and stop all scheduled audio.
   * Called on interruption (user starts speaking while AI is talking).
   */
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

  /**
   * Check if audio is currently playing (for UI — e.g., orb animation).
   */
  get isOutputPlaying() {
    return this.isPlaying;
  }

  /**
   * Clean up everything.
   */
  destroy() {
    this.stopMic();
    this.flush();
    if (this.audioContext) {
      this.audioContext.close();
      this.audioContext = null;
    }
  }

  // --- Helpers ---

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
// Audio processing utilities
// -----------------------------------------------

/**
 * Upsample audio using linear interpolation.
 * Same technique as the mic capture worklet's downsample, but in reverse.
 */
function upsample(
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
 * Apply a short cosine fade-in and fade-out ramp to chunk boundaries.
 * Eliminates discontinuity clicks between consecutive chunks.
 * ~0.5ms ramp is inaudible but prevents sharp waveform jumps.
 */
function applyBoundaryFade(
  samples: Float32Array,
  fadeSamples: number
): Float32Array {
  // Don't mutate the original — copy first
  const out = new Float32Array(samples);
  const len = out.length;
  const fade = Math.min(fadeSamples, Math.floor(len / 2));

  for (let i = 0; i < fade; i++) {
    // Cosine ramp: 0 → 1 (smoother than linear)
    const t = i / fade;
    const gain = 0.5 * (1 - Math.cos(Math.PI * t));
    out[i] *= gain;           // fade in
    out[len - 1 - i] *= gain; // fade out
  }

  return out;
}