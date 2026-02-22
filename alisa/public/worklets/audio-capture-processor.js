// public/worklets/audio-capture-processor.js
//
// AudioWorklet processor that captures mic input, downsamples to 16kHz,
// and sends PCM chunks to the main thread.
// Runs in a separate audio thread for low-latency capture.

class AudioCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._buffer = [];
    // Send chunks every ~100ms (1600 samples at 16kHz)
    this._chunkSize = 1600;
  }

  /**
   * Downsample from the AudioContext sample rate (usually 48kHz) to 16kHz.
   * Simple linear interpolation — good enough for voice.
   */
  downsample(input, inputRate, outputRate) {
    if (inputRate === outputRate) return input;
    const ratio = inputRate / outputRate;
    const length = Math.floor(input.length / ratio);
    const output = new Float32Array(length);
    for (let i = 0; i < length; i++) {
      const idx = i * ratio;
      const low = Math.floor(idx);
      const high = Math.min(low + 1, input.length - 1);
      const frac = idx - low;
      output[i] = input[low] * (1 - frac) + input[high] * frac;
    }
    return output;
  }

  /**
   * Convert Float32 [-1, 1] to Int16 PCM.
   */
  floatToInt16(float32Array) {
    const int16 = new Int16Array(float32Array.length);
    for (let i = 0; i < float32Array.length; i++) {
      const s = Math.max(-1, Math.min(1, float32Array[i]));
      int16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return int16;
  }

  process(inputs) {
    const input = inputs[0]?.[0];
    if (!input) return true;

    // Downsample to 16kHz
    const downsampled = this.downsample(input, sampleRate, 16000);
    const pcm = this.floatToInt16(downsampled);

    // Accumulate into buffer
    for (let i = 0; i < pcm.length; i++) {
      this._buffer.push(pcm[i]);
    }

    // Send chunk when we have enough samples
    if (this._buffer.length >= this._chunkSize) {
      const chunk = new Int16Array(this._buffer.splice(0, this._chunkSize));
      this.port.postMessage({
        type: "audio",
        data: chunk.buffer,
      }, [chunk.buffer]);
    }

    return true;
  }
}

registerProcessor("audio-capture-processor", AudioCaptureProcessor);