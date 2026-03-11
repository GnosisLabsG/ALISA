// src/lib/session/logger.ts
//
// Centralized structured event logger for live sessions.
//
// Captures timestamped events from GeminiLiveClient, useLiveSession,
// and AudioEngine into an in-memory array. Events use relative
// timestamps (ms since session start) for easy timeline reading.
//
// Usage:
//   const logger = new SessionLogger(sessionId);
//   logger.log("ws:connected", { resumption: false });
//   logger.log("tool:call", { name: "search_knowledge_base", query: "..." });
//   ...
//   const events = logger.getEvents(); // full timeline
//   logger.flush();                    // clear

export interface SessionEvent {
  /** Milliseconds since session start */
  t: number;
  /** Event category:type — e.g. "ws:connected", "tool:call", "ai:state" */
  type: string;
  /** Arbitrary structured detail */
  detail?: Record<string, unknown>;
}

type LoggerSubscriber = (event: SessionEvent) => void;

const MAX_EVENTS = 2000;

export class SessionLogger {
  readonly sessionId: string;
  private startedAt: number;
  private events: SessionEvent[] = [];
  private subscribers = new Set<LoggerSubscriber>();

  constructor(sessionId: string) {
    this.sessionId = sessionId;
    this.startedAt = Date.now();
  }

  /** Relative time in ms since session start. */
  private now(): number {
    return Date.now() - this.startedAt;
  }

  /** Log a structured event. */
  log(type: string, detail?: Record<string, unknown>) {
    const event: SessionEvent = { t: this.now(), type, detail };

    // Ring-buffer behavior: drop oldest if we hit the cap
    if (this.events.length >= MAX_EVENTS) {
      this.events.shift();
    }

    this.events.push(event);

    // Console output for dev tools — single compact line
    const ms = String(event.t).padStart(7);
    const detailStr = detail ? ` ${JSON.stringify(detail)}` : "";
    console.log(`%c[${ms}ms] ${type}${detailStr}`, "color:#8b5cf6");

    // Notify live subscribers (debug panel)
    for (const sub of this.subscribers) {
      try {
        sub(event);
      } catch {
        // subscriber errors shouldn't break logging
      }
    }
  }

  /** Subscribe to new events in real-time. Returns unsubscribe fn. */
  subscribe(fn: LoggerSubscriber): () => void {
    this.subscribers.add(fn);
    return () => this.subscribers.delete(fn);
  }

  /** Get all recorded events. */
  getEvents(): SessionEvent[] {
    return [...this.events];
  }

  /** Get events filtered by type prefix, e.g. "ws:" or "tool:". */
  getByPrefix(prefix: string): SessionEvent[] {
    return this.events.filter((e) => e.type.startsWith(prefix));
  }

  /** Total event count. */
  get size(): number {
    return this.events.length;
  }

  /** Session duration so far in ms. */
  get elapsed(): number {
    return this.now();
  }

  /** Clear all events. */
  flush() {
    this.events = [];
  }

  /**
   * Export the full log as a JSON-serializable object.
   * Useful for sending to server or downloading.
   */
  export(): {
    sessionId: string;
    startedAt: number;
    durationMs: number;
    eventCount: number;
    events: SessionEvent[];
  } {
    return {
      sessionId: this.sessionId,
      startedAt: this.startedAt,
      durationMs: this.now(),
      eventCount: this.events.length,
      events: [...this.events],
    };
  }
}