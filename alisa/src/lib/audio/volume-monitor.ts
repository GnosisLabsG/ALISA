// src/lib/audio/volume-monitor.ts
//
// Persistent audio level monitor for smooth orb animations.
// Attaches an AnalyserNode to the mic source and provides
// a normalized volume level (0-1) on each animation frame.

type VolumeCallback = (level: number) => void;

export class VolumeMonitor {
  private analyser: AnalyserNode | null = null;
  private dataArray: Uint8Array | null = null;
  private rafId: number | null = null;
  private callback: VolumeCallback | null = null;
  private smoothedLevel = 0;

  // Smoothing factor: 0 = no smoothing, 1 = frozen
  private smoothing = 0.6;

  /**
   * Start monitoring volume from an audio source node.
   */
  start(
    audioContext: AudioContext,
    sourceNode: AudioNode,
    callback: VolumeCallback
  ) {
    this.stop();

    this.callback = callback;
    this.analyser = audioContext.createAnalyser();
    this.analyser.fftSize = 256;
    this.analyser.smoothingTimeConstant = 0.3;
    this.dataArray = new Uint8Array(this.analyser.frequencyBinCount);

    sourceNode.connect(this.analyser);
    this.tick();
  }

  /**
   * Stop monitoring and disconnect.
   */
  stop() {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.analyser) {
      this.analyser.disconnect();
      this.analyser = null;
    }
    this.dataArray = null;
    this.callback = null;
    this.smoothedLevel = 0;
  }

  private tick = () => {
    if (!this.analyser || !this.dataArray || !this.callback) return;

    this.analyser.getByteFrequencyData(this.dataArray);

    // Calculate RMS level
    let sum = 0;
    for (let i = 0; i < this.dataArray.length; i++) {
      const normalized = this.dataArray[i] / 255;
      sum += normalized * normalized;
    }
    const rms = Math.sqrt(sum / this.dataArray.length);

    // Apply smoothing
    this.smoothedLevel =
      this.smoothing * this.smoothedLevel + (1 - this.smoothing) * rms;

    this.callback(this.smoothedLevel);
    this.rafId = requestAnimationFrame(this.tick);
  };
}