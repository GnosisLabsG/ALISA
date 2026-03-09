// src/lib/audio/ring-buffer.ts
//
// Fixed-capacity ring buffer backed by a Float32Array.
//
// Designed for the audio playback accumulator where:
//   - push() is called frequently with small chunks (~100-500 samples)
//   - drain() pulls consolidation-sized blocks (~4800 samples at 48kHz)
//   - drainAll() flushes whatever remains on silence timeout
//
// All operations are O(1) amortized — no array copying, no GC pressure.
// When the buffer is full, oldest samples are silently dropped (backpressure).

export class RingBuffer {
  private buf: Float32Array;
  private head = 0; // next write position
  private tail = 0; // next read position
  private count = 0; // current number of samples stored
  private readonly cap: number;

  /**
   * @param capacity Max number of float samples the buffer can hold.
   *                 Should be sized to MAX_ACCUMULATOR_MS × sampleRate / 1000.
   */
  constructor(capacity: number) {
    this.cap = capacity;
    this.buf = new Float32Array(capacity);
  }

  /** Current number of samples in the buffer. */
  get length(): number {
    return this.count;
  }

  /** Total capacity of the buffer. */
  get capacity(): number {
    return this.cap;
  }

  /**
   * Push a block of samples into the buffer.
   * If the buffer would overflow, oldest samples are dropped.
   * Returns the number of samples dropped (0 if none).
   */
  push(samples: Float32Array): number {
    const len = samples.length;

    if (len === 0) return 0;

    // If incoming chunk is larger than capacity, only keep the tail end
    if (len >= this.cap) {
      const offset = len - this.cap;
      this.buf.set(samples.subarray(offset));
      this.head = 0;
      this.tail = 0;
      this.count = this.cap;
      return offset;
    }

    // Check if we need to drop oldest samples to make room
    let dropped = 0;
    const spaceNeeded = len - (this.cap - this.count);
    if (spaceNeeded > 0) {
      // Advance tail to drop oldest samples
      this.tail = (this.tail + spaceNeeded) % this.cap;
      this.count -= spaceNeeded;
      dropped = spaceNeeded;
    }

    // Write samples — may wrap around the end of the buffer
    const firstChunk = Math.min(len, this.cap - this.head);
    this.buf.set(samples.subarray(0, firstChunk), this.head);

    if (firstChunk < len) {
      // Wrap around
      this.buf.set(samples.subarray(firstChunk), 0);
    }

    this.head = (this.head + len) % this.cap;
    this.count += len;

    return dropped;
  }

  /**
   * Drain exactly `n` samples from the buffer into a new Float32Array.
   * Returns null if fewer than `n` samples are available.
   * O(1) — just copies from the backing array, no shifting.
   */
  drain(n: number): Float32Array | null {
    if (n <= 0 || this.count < n) return null;

    const out = new Float32Array(n);

    // Read may wrap around the end of the buffer
    const firstChunk = Math.min(n, this.cap - this.tail);
    out.set(this.buf.subarray(this.tail, this.tail + firstChunk));

    if (firstChunk < n) {
      // Wrap around
      out.set(this.buf.subarray(0, n - firstChunk), firstChunk);
    }

    this.tail = (this.tail + n) % this.cap;
    this.count -= n;

    return out;
  }

  /**
   * Drain all remaining samples from the buffer.
   * Returns an empty Float32Array if the buffer is empty.
   */
  drainAll(): Float32Array {
    if (this.count === 0) return new Float32Array(0);

    const out = new Float32Array(this.count);
    const firstChunk = Math.min(this.count, this.cap - this.tail);
    out.set(this.buf.subarray(this.tail, this.tail + firstChunk));

    if (firstChunk < this.count) {
      out.set(this.buf.subarray(0, this.count - firstChunk), firstChunk);
    }

    this.head = 0;
    this.tail = 0;
    this.count = 0;

    return out;
  }

  /**
   * Discard all samples without reading them.
   */
  clear() {
    this.head = 0;
    this.tail = 0;
    this.count = 0;
  }
}