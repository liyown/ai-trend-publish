export const JOB_CANCELLED_MESSAGE = "任务已取消";

interface CancellationState {
  controller: AbortController;
  cancelled: boolean;
}

/**
 * Tracks in-process abort controllers per job. Cancellation is cooperative: the runtime marks the
 * durable job cancelled, aborts its signal, and each application layer records the cancelled state
 * once its current step unwinds.
 */
export class JobCancellationRegistry {
  private readonly states = new Map<string, CancellationState>();

  private state(jobId: string): CancellationState {
    let state = this.states.get(jobId);
    if (!state) {
      state = { controller: new AbortController(), cancelled: false };
      this.states.set(jobId, state);
    }
    return state;
  }

  signal(jobId: string): AbortSignal {
    return this.state(jobId).controller.signal;
  }

  cancel(jobId: string): void {
    const state = this.state(jobId);
    if (state.cancelled) return;
    state.cancelled = true;
    state.controller.abort(new DOMException(JOB_CANCELLED_MESSAGE, "AbortError"));
  }

  isCancelled(jobId: string): boolean {
    return this.states.get(jobId)?.cancelled === true;
  }

  release(jobId: string): void {
    this.states.delete(jobId);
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
