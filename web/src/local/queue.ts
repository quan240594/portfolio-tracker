import type { JobHandler, JobMessage, JobName, JobPayloads, JobQueue, JobRegistry } from '@portfolio/platform';

const MAX_ATTEMPTS = 3;
const RETRY_DELAY_MS = 2_000;
/** Longest single wait: a timer is re-armed from the clock, so a laptop that slept does not keep a job waiting. */
const MAX_WAIT_MS = 1_000;
/** Provider keys travel in query strings; an error text must never carry one into the screen. */
const SECRET_PARAM = /\b(api_?key|api_?token|token|apikey|x_cg_demo_api_key)=[^&\s"']+/gi;
export const redactSecrets = (text: string): string => text.replace(SECRET_PARAM, '$1=***');

interface Task {
  message: JobMessage;
  cursor?: string;
  attempt: number;
  runAt: number;
}

export interface QueueStatus {
  /** Messages waiting or between two steps. */
  pending: number;
  /** The job being run right now. */
  running?: JobName;
  /** The last job that gave up after its retries. */
  lastFailure?: { job: JobName; message: string; at: string };
}

export interface BrowserJobQueueOptions {
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  onStatus?: (status: QueueStatus) => void;
  onDone?: (job: JobName, result: unknown) => void;
}

/**
 * JobQueue of the browser: jobs run one at a time in this tab, a step that returns `{ done: false, next, delayMs }` is
 * resumed after the delay (the price service paces Twelve Data this way), a failing step is retried and then dropped.
 * Nothing survives a reload: the next visit's refresh starts the work again, and every step is idempotent.
 */
export class BrowserJobQueue implements JobQueue {
  private readonly tasks: Task[] = [];
  private loop: Promise<void> | undefined;
  private running: JobName | undefined;
  private lastFailure: QueueStatus['lastFailure'];
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(
    private readonly registry: () => JobRegistry,
    private readonly options: BrowserJobQueueOptions = {},
  ) {
    this.now = options.now ?? Date.now;
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  enqueue<N extends JobName>(message: JobMessage<N>): Promise<void> {
    this.tasks.push({ message, attempt: 1, runAt: this.now() + (message.delayMs ?? 0) });
    this.publish();
    this.loop ??= this.run();
    return Promise.resolve();
  }

  status(): QueueStatus {
    return { pending: this.tasks.length + (this.running ? 1 : 0), ...(this.running ? { running: this.running } : {}), ...(this.lastFailure ? { lastFailure: this.lastFailure } : {}) };
  }

  /** Whether a message of the job is waiting or running. */
  has(job: JobName): boolean {
    return this.running === job || this.tasks.some((task) => task.message.job === job);
  }

  /** Resolves when nothing is left to run (including delayed continuations). */
  idle(): Promise<void> {
    return this.loop ?? Promise.resolve();
  }

  private publish(): void {
    this.options.onStatus?.(this.status());
  }

  private next(): Task | undefined {
    let best: Task | undefined;
    for (const task of this.tasks) if (best === undefined || task.runAt < best.runAt) best = task;
    return best;
  }

  private async run(): Promise<void> {
    await Promise.resolve();
    try {
      for (let task = this.next(); task; task = this.next()) {
        const wait = task.runAt - this.now();
        if (wait > 0) {
          await this.sleep(Math.min(wait, MAX_WAIT_MS));
          continue;
        }
        this.tasks.splice(this.tasks.indexOf(task), 1);
        await this.deliver(task);
      }
    } finally {
      this.loop = undefined;
      this.running = undefined;
      this.publish();
    }
  }

  private async deliver(task: Task): Promise<void> {
    const { message, cursor, attempt } = task;
    this.running = message.job;
    this.publish();
    const handler = this.registry()[message.job] as JobHandler<JobPayloads[JobName]> | undefined;
    try {
      if (!handler) throw new Error(`No handler for job "${message.job}"`);
      const step = await handler({ payload: message.payload, cursor });
      if (step.done) this.options.onDone?.(message.job, step.result);
      else this.tasks.push({ message, cursor: step.next, attempt: 1, runAt: this.now() + (step.delayMs ?? 0) });
    } catch (error) {
      if (attempt < MAX_ATTEMPTS) this.tasks.push({ message, cursor, attempt: attempt + 1, runAt: this.now() + RETRY_DELAY_MS });
      else this.lastFailure = { job: message.job, message: redactSecrets(error instanceof Error ? error.message : String(error)), at: new Date(this.now()).toISOString() };
    } finally {
      this.running = undefined;
      this.publish();
    }
  }
}
