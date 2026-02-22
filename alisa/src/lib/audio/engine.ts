// src/lib/audio/engine.ts
//
// Manages mic capture (16kHz PCM → base64) and audio playback (24kHz PCM).
// Uses AudioWorklet for low-latency mic capture and a queue-based
// playback system that supports flush on interruption.

type AudioChunkHandler = (base64: string) => void;

const MIC_SAMPLE_RATE = 16000;
const PLAYBACK_SAMPLE_RATE = 24000;

export class AudioEngine {
  private audioContext: AudioContext | null = null;
  private micStream: MediaStream | null = null;
  private micNode: AudioWorkletNode | null = null;
  private micSource: MediaStreamAudioSourceNode | null = null;
  private onAudioChunk: AudioChunkHandler | null = null;

  // Playback
  private playbackQueue: AudioBuffer[] = [];
  private isPlaying = false;
  private currentSource: AudioBufferSourceNode | null = null;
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

    // Resume context if suspended (browser autoplay policy)
    if (this.audioContext.state === "suspended") {
      await this.audioContext.resume();
    }

    // Get mic stream
    this.micStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        sampleRate: { ideal: 48000 },
        channelCount: { exact: 1 },
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });

    // Create source → worklet pipeline
    this.micSource = this.audioContext.createMediaStreamSource(this.micStream);
    this.micNode = new AudioWorkletNode(
      this.audioContext,
      "audio-capture-processor"
    );

    // Listen for PCM chunks from the worklet
    this.micNode.port.onmessage = (e) => {
      if (e.data.type === "audio" && this.onAudioChunk) {
        const base64 = this.arrayBufferToBase64(e.data.data);
        this.onAudioChunk(base64);
      }
    };

    this.micSource.connect(this.micNode);
    // Don't connect to destination — we don't want to hear our own mic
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
   * Enqueue raw PCM audio (24kHz, 16-bit, mono) for playback.
   * @param pcmData - ArrayBuffer of raw PCM bytes from Gemini
   */
  playAudio(pcmData: ArrayBuffer) {
    if (!this.audioContext) return;

    const int16 = new Int16Array(pcmData);
    const float32 = new Float32Array(int16.length);
    for (let i = 0; i < int16.length; i++) {
      float32[i] = int16[i] / 32768;
    }

    const audioBuffer = this.audioContext.createBuffer(
      1,
      float32.length,
      PLAYBACK_SAMPLE_RATE
    );
    audioBuffer.getChannelData(0).set(float32);
    this.playbackQueue.push(audioBuffer);

    if (!this.isPlaying) {
      this.playNext();
    }
  }

  /**
   * Flush the playback queue and stop current audio.
   * Called on interruption (user starts speaking while AI is talking).
   */
  flush() {
    this.playbackQueue = [];
    if (this.currentSource) {
      try {
        this.currentSource.stop();
      } catch {
        // already stopped
      }
      this.currentSource = null;
    }
    this.isPlaying = false;
  }

  /**
   * Play the next buffer in the queue.
   */
  private playNext() {
    if (!this.audioContext || this.playbackQueue.length === 0) {
      this.isPlaying = false;
      return;
    }

    this.isPlaying = true;
    const buffer = this.playbackQueue.shift()!;
    const source = this.audioContext.createBufferSource();
    source.buffer = buffer;
    source.connect(this.audioContext.destination);

    this.currentSource = source;

    source.onended = () => {
      this.currentSource = null;
      this.playNext();
    };

    source.start();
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