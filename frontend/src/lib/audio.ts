/**
 * Audio utilities for ALISA.
 * Handles microphone capture (PCM 16-bit 16kHz mono)
 * and audio playback (PCM 16-bit 24kHz mono).
 */

const MIC_SAMPLE_RATE = 16000;
const PLAYBACK_SAMPLE_RATE = 24000;

// ============================================
// PCM AudioWorklet processor (inline)
// ============================================

const PCM_PROCESSOR_CODE = `
class PCMProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.bufferSize = 2048;
    this.buffer = new Float32Array(this.bufferSize);
    this.writeIndex = 0;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || !input[0]) return true;

    const channelData = input[0];

    for (let i = 0; i < channelData.length; i++) {
      this.buffer[this.writeIndex++] = channelData[i];

      if (this.writeIndex >= this.bufferSize) {
        // Convert float32 to int16 PCM
        const pcm = new Int16Array(this.bufferSize);
        for (let j = 0; j < this.bufferSize; j++) {
          const s = Math.max(-1, Math.min(1, this.buffer[j]));
          pcm[j] = s < 0 ? s * 0x8000 : s * 0x7FFF;
        }

        this.port.postMessage(pcm.buffer, [pcm.buffer]);
        this.buffer = new Float32Array(this.bufferSize);
        this.writeIndex = 0;
      }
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

    // Get mic access
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        sampleRate: MIC_SAMPLE_RATE,
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });

    // Create AudioContext at 16kHz
    this.audioContext = new AudioContext({ sampleRate: MIC_SAMPLE_RATE });

    // Register the PCM processor worklet
    const blob = new Blob([PCM_PROCESSOR_CODE], { type: "application/javascript" });
    const url = URL.createObjectURL(blob);
    await this.audioContext.audioWorklet.addModule(url);
    URL.revokeObjectURL(url);

    // Create source and processor nodes
    this.sourceNode = this.audioContext.createMediaStreamSource(this.stream);
    this.workletNode = new AudioWorkletNode(this.audioContext, "pcm-processor");

    // Handle PCM data from worklet
    this.workletNode.port.onmessage = (event: MessageEvent) => {
      if (this.onAudioData) {
        this.onAudioData(event.data);
      }
    };

    // Connect: mic → processor
    this.sourceNode.connect(this.workletNode);
    // Don't connect to destination — we don't want to hear ourselves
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
  private isPlaying: boolean = false;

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
    this.isPlaying = true;

    source.onended = () => {
      if (this.audioContext && this.audioContext.currentTime >= this.nextStartTime) {
        this.isPlaying = false;
      }
    };
  }

  /**
   * Stop all queued audio and reset.
   */
  interrupt(): void {
    if (!this.audioContext) return;

    // Close and recreate context to kill all scheduled audio
    const oldCtx = this.audioContext;
    this.audioContext = new AudioContext({ sampleRate: PLAYBACK_SAMPLE_RATE });
    this.nextStartTime = 0;
    this.isPlaying = false;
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