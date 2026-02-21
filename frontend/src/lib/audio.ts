/**
 * Audio utilities for ALISA.
 * Handles microphone capture (PCM 16-bit 16kHz mono)
 * and audio playback (PCM 16-bit 24kHz mono).
 */

const TARGET_SAMPLE_RATE = 16000;
const PLAYBACK_SAMPLE_RATE = 24000;

// ============================================
// PCM AudioWorklet processor (inline)
// Captures at native rate, downsamples to 16kHz
// ============================================

const PCM_PROCESSOR_CODE = `
class PCMProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.targetRate = options.processorOptions?.targetRate || 16000;
    this.nativeRate = sampleRate; // AudioWorklet global
    this.ratio = this.nativeRate / this.targetRate;
    this.buffer = [];
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || !input[0]) return true;

    const channelData = input[0];

    // Accumulate samples
    for (let i = 0; i < channelData.length; i++) {
      this.buffer.push(channelData[i]);
    }

    // When we have enough for a chunk, downsample and send
    const chunkSize = Math.floor(2048 * this.ratio);
    while (this.buffer.length >= chunkSize) {
      const chunk = this.buffer.splice(0, chunkSize);
      
      // Downsample by picking samples at intervals
      const outputLen = Math.floor(chunk.length / this.ratio);
      const pcm = new Int16Array(outputLen);
      
      for (let j = 0; j < outputLen; j++) {
        const srcIdx = Math.floor(j * this.ratio);
        const s = Math.max(-1, Math.min(1, chunk[srcIdx]));
        pcm[j] = s < 0 ? s * 0x8000 : s * 0x7FFF;
      }

      this.port.postMessage(pcm.buffer, [pcm.buffer]);
    }

    return true;
  }
}

registerProcessor('pcm-processor', PCMProcessor);
`;

// ============================================
// Microphone capture
// ============================================

export class MicrophoneCapture {
  private audioContext: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private onAudioData: ((data: ArrayBuffer) => void) | null = null;

  /**
   * Start capturing microphone audio.
   * @param onAudioData - Callback with PCM 16-bit 16kHz mono ArrayBuffer chunks
   */
  async start(onAudioData: (data: ArrayBuffer) => void): Promise<void> {
    this.onAudioData = onAudioData;

    // Get mic access — let the browser choose its native sample rate
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });

    // Create AudioContext at the browser's native sample rate
    this.audioContext = new AudioContext();

    console.log(`[Audio] Native sample rate: ${this.audioContext.sampleRate}Hz, target: ${TARGET_SAMPLE_RATE}Hz`);

    // Register the PCM processor worklet
    const blob = new Blob([PCM_PROCESSOR_CODE], { type: "application/javascript" });
    const url = URL.createObjectURL(blob);
    await this.audioContext.audioWorklet.addModule(url);
    URL.revokeObjectURL(url);

    // Create source from mic stream (at native rate)
    this.sourceNode = this.audioContext.createMediaStreamSource(this.stream);

    // Create processor with target rate info
    this.workletNode = new AudioWorkletNode(this.audioContext, "pcm-processor", {
      processorOptions: { targetRate: TARGET_SAMPLE_RATE },
    });

    // Handle PCM data from worklet
    this.workletNode.port.onmessage = (event: MessageEvent) => {
      if (this.onAudioData) {
        this.onAudioData(event.data);
      }
    };

    // Connect: mic → processor (don't connect to destination)
    this.sourceNode.connect(this.workletNode);
  }

  /**
   * Stop capturing and release resources.
   */
  stop(): void {
    if (this.workletNode) {
      this.workletNode.disconnect();
      this.workletNode = null;
    }
    if (this.sourceNode) {
      this.sourceNode.disconnect();
      this.sourceNode = null;
    }
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    if (this.audioContext) {
      this.audioContext.close();
      this.audioContext = null;
    }
    this.onAudioData = null;
  }
}

// ============================================
// Audio playback (plays PCM from Gemini)
// ============================================

export class AudioPlayer {
  private audioContext: AudioContext | null = null;
  private nextStartTime: number = 0;

  constructor() {
    this.audioContext = new AudioContext({ sampleRate: PLAYBACK_SAMPLE_RATE });
  }

  /**
   * Queue PCM audio data for playback.
   * @param pcmData - Raw PCM 16-bit mono bytes from Gemini (24kHz)
   */
  play(pcmData: ArrayBuffer): void {
    if (!this.audioContext) return;

    // Resume context if suspended (browser autoplay policy)
    if (this.audioContext.state === "suspended") {
      this.audioContext.resume();
    }

    // Convert Int16 PCM to Float32 for Web Audio API
    const int16 = new Int16Array(pcmData);
    const float32 = new Float32Array(int16.length);
    for (let i = 0; i < int16.length; i++) {
      float32[i] = int16[i] / 32768;
    }

    // Create audio buffer
    const buffer = this.audioContext.createBuffer(1, float32.length, PLAYBACK_SAMPLE_RATE);
    buffer.copyToChannel(float32, 0);

    // Schedule playback
    const source = this.audioContext.createBufferSource();
    source.buffer = buffer;
    source.connect(this.audioContext.destination);

    const now = this.audioContext.currentTime;
    const startTime = Math.max(now, this.nextStartTime);
    source.start(startTime);

    this.nextStartTime = startTime + buffer.duration;
  }

  /**
   * Stop all queued audio and reset.
   */
  interrupt(): void {
    if (!this.audioContext) return;

    const oldCtx = this.audioContext;
    this.audioContext = new AudioContext({ sampleRate: PLAYBACK_SAMPLE_RATE });
    this.nextStartTime = 0;
    oldCtx.close();
  }

  /**
   * Clean up resources.
   */
  destroy(): void {
    if (this.audioContext) {
      this.audioContext.close();
      this.audioContext = null;
    }
  }
}