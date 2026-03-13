// src/lib/camera/engine.ts
//
// Captures video frames from the user's camera at a fixed interval,
// downscales and converts to JPEG base64, and passes each frame
// to a callback for streaming to Gemini Live API.
//
// Design decisions:
//   - 1 FPS capture rate: Gemini processes video at 1 FPS — sending
//     more wastes tokens and bandwidth with no benefit.
//   - Offscreen canvas: frames are drawn to a hidden canvas element
//     (never added to DOM) for efficient pixel access.
//   - Downscale to 640px wide: keeps JPEG payload ~30-50KB per frame.
//     Full HD frames would be 200KB+ and burn through context fast.
//   - Visibility-aware: pauses frame capture when the tab is hidden
//     to save battery (unlike mic, which stays active so the user
//     can keep talking). The camera stream itself stays alive so
//     there's no re-permission prompt when tab returns.
//   - The <video> element and MediaStream are exposed as public
//     getters so the UI can render a live preview pip.

import {
  CAMERA_FPS,
  CAMERA_FRAME_WIDTH,
  CAMERA_JPEG_QUALITY,
  CAMERA_FACING_MODE,
} from "@/lib/constants";

type FrameHandler = (base64Jpeg: string) => void;

export class CameraEngine {
  private stream: MediaStream | null = null;
  private videoEl: HTMLVideoElement | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private intervalId: ReturnType<typeof setInterval> | null = null;
  private onFrame: FrameHandler | null = null;
  private _active = false;
  private _paused = false;

  // Visibility handler ref for cleanup
  private visibilityHandler: (() => void) | null = null;

  // --- Public getters ---

  /** Whether the camera is currently capturing frames. */
  get active(): boolean {
    return this._active;
  }

  /** Whether capture is temporarily paused (tab hidden). */
  get paused(): boolean {
    return this._paused;
  }

  /** The raw MediaStream — use this to feed a <video> preview element. */
  get mediaStream(): MediaStream | null {
    return this.stream;
  }

  // --- Lifecycle ---

  /**
   * Open the camera and start capturing frames.
   *
   * @param onFrame - Called with base64-encoded JPEG string for each frame.
   * @param facingMode - "environment" (back) or "user" (front). Defaults to constant.
   * @returns The MediaStream (useful for binding to a <video> preview).
   */
  async start(
    onFrame: FrameHandler,
    facingMode?: "environment" | "user"
  ): Promise<MediaStream> {
    if (this._active) {
      throw new Error("CameraEngine is already active. Call stop() first.");
    }

    this.onFrame = onFrame;

    // Request camera access
    this.stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: facingMode || CAMERA_FACING_MODE },
        width: { ideal: 1280 },
        height: { ideal: 720 },
      },
      audio: false, // mic is handled separately by AudioEngine
    });

    // Log camera track info
    const track = this.stream.getVideoTracks()[0];
    if (track) {
      const settings = track.getSettings();
      console.log(
        `[CameraEngine] Opened: ${settings.width}x${settings.height}, ` +
          `facing: ${settings.facingMode || "unknown"}, ` +
          `device: ${settings.deviceId?.slice(0, 8) || "?"}`
      );
    }

    // Create a hidden <video> element to feed the canvas
    this.videoEl = document.createElement("video");
    this.videoEl.srcObject = this.stream;
    this.videoEl.setAttribute("playsinline", "true"); // iOS requirement
    this.videoEl.muted = true;

    // Wait for video to be ready
    await new Promise<void>((resolve) => {
      this.videoEl!.onloadedmetadata = () => {
        this.videoEl!.play().then(resolve).catch(resolve);
      };
    });

    // Create offscreen canvas sized to target width
    this.canvas = document.createElement("canvas");
    this.ctx = this.canvas.getContext("2d")!;
    this.updateCanvasSize();

    // Start capture interval
    this.startCapture();

    // Install visibility handler
    this.installVisibilityHandler();

    this._active = true;
    console.log(
      `[CameraEngine] Started — ${CAMERA_FPS} FPS, ` +
        `${this.canvas.width}x${this.canvas.height} output`
    );

    return this.stream;
  }

  /**
   * Stop capturing and release the camera.
   */
  stop() {
    this._active = false;
    this._paused = false;

    this.stopCapture();
    this.removeVisibilityHandler();

    // Stop all tracks → releases the camera indicator
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }

    // Clean up video element
    if (this.videoEl) {
      this.videoEl.pause();
      this.videoEl.srcObject = null;
      this.videoEl = null;
    }

    this.canvas = null;
    this.ctx = null;
    this.onFrame = null;

    console.log("[CameraEngine] Stopped");
  }

  /**
   * Temporarily pause frame capture without releasing the camera.
   * Used during reconnection or when tab is hidden.
   */
  pause() {
    if (!this._active || this._paused) return;
    this._paused = true;
    this.stopCapture();
    console.log("[CameraEngine] Paused");
  }

  /**
   * Resume frame capture after a pause.
   */
  resume() {
    if (!this._active || !this._paused) return;
    this._paused = false;
    this.startCapture();
    console.log("[CameraEngine] Resumed");
  }

  // --- Frame capture ---

  private startCapture() {
    this.stopCapture(); // clear any existing interval

    // Capture immediately, then at the configured FPS
    this.captureFrame();
    this.intervalId = setInterval(
      () => this.captureFrame(),
      1000 / CAMERA_FPS
    );
  }

  private stopCapture() {
    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }
  }

  private captureFrame() {
    if (!this.videoEl || !this.canvas || !this.ctx || !this.onFrame) return;

    // Ensure video is actually playing and has dimensions
    if (this.videoEl.readyState < 2) return; // HAVE_CURRENT_DATA

    // Update canvas size if video dimensions changed (e.g. orientation change)
    this.updateCanvasSize();

    // Draw current video frame to canvas
    this.ctx.drawImage(
      this.videoEl,
      0,
      0,
      this.canvas.width,
      this.canvas.height
    );

    // Convert to JPEG base64
    const dataUrl = this.canvas.toDataURL("image/jpeg", CAMERA_JPEG_QUALITY);

    // Strip the data:image/jpeg;base64, prefix — Gemini expects raw base64
    const base64 = dataUrl.split(",")[1];
    if (base64) {
      this.onFrame(base64);
    }
  }

  /**
   * Resize the offscreen canvas to match the video aspect ratio
   * at the target width. Called on start and when video dimensions change.
   */
  private updateCanvasSize() {
    if (!this.videoEl || !this.canvas) return;

    const vw = this.videoEl.videoWidth;
    const vh = this.videoEl.videoHeight;
    if (vw === 0 || vh === 0) return;

    const targetWidth = Math.min(CAMERA_FRAME_WIDTH, vw);
    const scale = targetWidth / vw;
    const targetHeight = Math.round(vh * scale);

    if (this.canvas.width !== targetWidth || this.canvas.height !== targetHeight) {
      this.canvas.width = targetWidth;
      this.canvas.height = targetHeight;
    }
  }

  // --- Visibility handling ---

  private installVisibilityHandler() {
    if (typeof document === "undefined") return;

    this.visibilityHandler = () => {
      if (document.visibilityState === "hidden") {
        // Pause frame capture to save battery — stream stays alive
        if (this._active && !this._paused) {
          this._paused = true;
          this.stopCapture();
          console.log("[CameraEngine] Tab hidden — pausing capture");
        }
      } else {
        // Resume on tab visible
        if (this._active && this._paused) {
          this._paused = false;
          this.startCapture();
          console.log("[CameraEngine] Tab visible — resuming capture");
        }
      }
    };

    document.addEventListener("visibilitychange", this.visibilityHandler);
  }

  private removeVisibilityHandler() {
    if (this.visibilityHandler) {
      document.removeEventListener("visibilitychange", this.visibilityHandler);
      this.visibilityHandler = null;
    }
  }
}