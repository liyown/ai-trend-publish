export const JOB_CANCELLED_MESSAGE = "任务已取消";
const JOB_FINISHED_MESSAGE = "任务已结束";

interface CancellationState {
  controller: AbortController;
  cancelled: boolean;
  ended: boolean;
}

const MAX_FINISHED_TOMBSTONES = 1_000;

/**
 * Tracks in-process abort controllers per job. Cancellation is cooperative: the runtime marks the
 * durable job cancelled, aborts its signal, and each application layer records the cancelled state
 * once its current step unwinds.
 *
 * Finished/cancelled job IDs keep an aborted tombstone for a bounded window so late sibling tasks
 * cannot request a fresh live signal after the job already settled.
 */
export class JobCancellationRegistry {
  private readonly states = new Map<string, CancellationState>();

  /** Clears a finished tombstone when a previously failed job is legitimately resumed. */
  begin(jobId: string): void {
    const state = this.states.get(jobId);
    if (state && !state.cancelled) this.states.delete(jobId);
  }

  private state(jobId: string): CancellationState {
    let state = this.states.get(jobId);
    if (!state) {
      state = { controller: new AbortController(), cancelled: false, ended: false };
      this.states.set(jobId, state);
    }
    return state;
  }

  signal(jobId: string): AbortSignal {
    const state = this.state(jobId);
    if (state.ended && !state.controller.signal.aborted) {
      state.controller.abort(new DOMException(JOB_FINISHED_MESSAGE, "AbortError"));
    }
    return state.controller.signal;
  }

  cancel(jobId: string): void {
    const state = this.state(jobId);
    if (state.cancelled) return;
    state.cancelled = true;
    state.ended = true;
    state.controller.abort(new DOMException(JOB_CANCELLED_MESSAGE, "AbortError"));
  }

  isCancelled(jobId: string): boolean {
    return this.states.get(jobId)?.cancelled === true;
  }

  release(jobId: string): void {
    const state = this.state(jobId);
    if (!state.ended) {
      state.ended = true;
      if (!state.controller.signal.aborted) {
        state.controller.abort(new DOMException(JOB_FINISHED_MESSAGE, "AbortError"));
      }
    }
    let finished = 0;
    for (const [key, value] of this.states) {
      if (value.ended) finished += 1;
    }
    if (finished <= MAX_FINISHED_TOMBSTONES) return;
    for (const [key, value] of this.states) {
      if (finished <= MAX_FINISHED_TOMBSTONES) break;
      if (!value.ended) continue;
      this.states.delete(key);
      finished -= 1;
    }
  }
}

/** True when the task aborted because its job was cancelled (not a per-request timeout). */
export function isCancellationAbort(signal: AbortSignal, error?: unknown): boolean {
  if (!signal.aborted) return false;
  const reason = signal.reason;
  if (
    (reason instanceof DOMException || reason instanceof Error) &&
    reason.name === "TimeoutError"
  ) {
    return false;
  }
  if (reason instanceof DOMException && reason.name === "AbortError") return true;
  return Boolean(
    error &&
    ((error instanceof DOMException && error.name === "AbortError") ||
      (error instanceof Error && error.name === "AbortError")),
  );
}
