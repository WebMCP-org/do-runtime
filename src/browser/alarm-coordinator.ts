import {
  ALARM_RETRY_MAX_TRIES,
  alarmRetryDelayMs,
  type AlarmSchedulerOptions,
} from "../server/alarm-scheduler";

type LooseRecord = Record<string, unknown>;

export type BrowserAlarmProjection = {
  readonly generation: number;
  readonly when: number | null;
} & LooseRecord;

export type BrowserAlarmDelivery = {
  readonly generation: number;
  readonly retryCount: number;
  readonly wake: number;
} & LooseRecord;

export type BrowserAlarmTransportJournal = {
  readonly delivery: BrowserAlarmDelivery | null;
  readonly projection: BrowserAlarmProjection;
} & LooseRecord;

export interface BrowserAlarmTransportStore {
  load(): Promise<BrowserAlarmTransportJournal | null>;
  save(journal: BrowserAlarmTransportJournal): Promise<void>;
}

export interface BrowserPhysicalAlarm {
  clear(): Promise<void>;
  create(when: number): Promise<void>;
}

export type BrowserAlarmCoordinatorOptions = {
  deliver(scheduledTime: number): Promise<BrowserAlarmProjection>;
  now?: () => number;
  physical: BrowserPhysicalAlarm;
  store: BrowserAlarmTransportStore;
};

/**
 * Projects a logical namespace alarm onto one crash-prone browser alarm.
 *
 * `AlarmScheduler` remains authoritative for actor delivery and retries. This
 * coordinator journals the physical hop so a browser background worker can be
 * stopped between any two awaited operations without losing the next wake.
 */
export class BrowserAlarmCoordinator {
  readonly #activeDeliveries = new Set<number>();
  readonly #now: () => number;
  #tail: Promise<void> = Promise.resolve();

  constructor(private readonly options: BrowserAlarmCoordinatorOptions) {
    this.#now = options.now ?? Date.now;
  }

  project(projection: BrowserAlarmProjection): Promise<void> {
    const parsed = requireProjection(projection);
    return this.#mutate(async () => {
      const current = await this.options.store.load();
      if (current && parsed.generation < current.projection.generation) return;
      if (current?.delivery) {
        // A projection describes logical state, not completion of the transport
        // call carrying this delivery. Keep its recovery wake until fire()
        // receives the scheduler's final acknowledgement.
        if (
          parsed.generation !== current.projection.generation ||
          parsed.when !== current.projection.when
        ) {
          await this.options.store.save({ delivery: current.delivery, projection: parsed });
        }
        return;
      }
      const next = {
        delivery: null,
        projection: parsed,
      } satisfies BrowserAlarmTransportJournal;
      // Journal first: startup reconciliation can finish the physical operation
      // if the background worker is stopped between these two writes.
      await this.options.store.save(next);
      await this.#apply(parsed.when);
    });
  }

  /** Repairs an acknowledged physical operation interrupted by browser suspension. */
  reconcile(): Promise<void> {
    return this.#mutate(async () => {
      const current = await this.options.store.load();
      if (!current) return;
      if (current.delivery) {
        await this.options.physical.create(Math.max(current.delivery.wake, this.#now()));
        return;
      }
      await this.#apply(current.projection.when);
    });
  }

  async fire(scheduledTime: number): Promise<BrowserAlarmProjection | null> {
    const attempt = await this.#mutate(async () => {
      const stored = await this.options.store.load();
      const current =
        stored ??
        ({
          delivery: null,
          projection: { generation: 0, when: scheduledTime },
        } satisfies BrowserAlarmTransportJournal);
      const expectedWake = current.delivery?.wake ?? current.projection.when;
      if (expectedWake === null) return null;
      if (scheduledTime < expectedWake) {
        // A consumed, slightly early watchdog must not erase the journaled wake.
        await this.options.physical.create(expectedWake);
        return null;
      }
      const retryCount =
        current.delivery?.generation === current.projection.generation
          ? current.delivery.retryCount
          : 0;
      const delay = alarmRetryDelayMs(Math.min(retryCount, ALARM_RETRY_MAX_TRIES - 1));
      const delivery = {
        generation: current.projection.generation,
        retryCount: Math.min(retryCount + 1, ALARM_RETRY_MAX_TRIES),
        wake: this.#now() + delay,
      };
      // Arm first so a stop between these operations leaves a wake capable of
      // repairing the stale journal rather than losing a consumed one-shot alarm.
      await this.options.physical.create(delivery.wake);
      await this.options.store.save({ ...current, delivery });
      if (this.#activeDeliveries.has(delivery.generation)) return null;
      this.#activeDeliveries.add(delivery.generation);
      return delivery;
    });
    if (!attempt) return null;

    try {
      const projection = requireProjection(await this.options.deliver(scheduledTime));
      await this.#mutate(async () => {
        const current = await this.options.store.load();
        if (current && projection.generation < current.projection.generation) return;
        await this.options.store.save({ delivery: null, projection });
        await this.#apply(projection.when);
      });
      return projection;
    } finally {
      this.#activeDeliveries.delete(attempt.generation);
    }
  }

  #apply(when: number | null): Promise<void> {
    return when === null ? this.options.physical.clear() : this.options.physical.create(when);
  }

  #mutate<T>(operation: () => T | PromiseLike<T>): Promise<T> {
    const result = this.#tail.then(operation);
    this.#tail = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }
}

/**
 * A Chrome service worker can stop before journaling a projection or after
 * saving it but before replying. Resend once on that transport failure only.
 * Reusing the generation lets the coordinator ignore a superseded projection
 * and preserves any in-flight delivery. Never retry actor delivery here.
 */
export async function projectChromeAlarm<T>(
  projection: BrowserAlarmProjection,
  send: (projection: BrowserAlarmProjection) => Promise<T>,
): Promise<T> {
  try {
    return await send(projection);
  } catch (error) {
    // Chrome exposes these runtime.lastError cases only as strings.
    if (
      !(error instanceof Error) ||
      (error.message !==
        "A listener indicated an asynchronous response by returning true, but the message channel closed before a response was received" &&
        error.message !== "The message port closed before a response was received.")
    ) {
      throw error;
    }
    return send(projection);
  }
}

/**
 * The Worker half of the browser alarm protocol. Pass `projectWake` to the
 * `AlarmScheduler` and return `acknowledge()` from the coordinator's
 * `deliver()`.
 *
 * Projections leave one at a time, in call order; each draws its generation
 * only after the previous one was sent, so generations rise in send order even
 * when `nextGeneration()` is asynchronous. `acknowledge(scheduledTime)` resolves
 * with the latest projection once the coordinator has accepted it, no delivery
 * or cleanup is active, and its wake is absent or later than `scheduledTime`.
 * Only the latest projection counts. If it failed, `acknowledge()` sends it
 * again before waiting, so an idle scheduler does not leave the wake stuck on
 * an old failure; waiters reject only when the latest projection fails.
 */
export function createBrowserAlarmProjector(options: {
  /**
   * Must be durable and strictly increasing across Worker restarts. The
   * coordinator drops every projection older than the generation it journaled,
   * so a counter that restarts lower silently stalls each later wake. Keep it
   * in a host table beside the scheduler: a runtime `_cf_` table would need a
   * storage-version bump and would restart below generations already journaled.
   */
  nextGeneration(): number | Promise<number>;
  /** Carries one projection to `BrowserAlarmCoordinator.project()`. */
  project(projection: BrowserAlarmProjection): Promise<void>;
}): {
  projectWake: NonNullable<AlarmSchedulerOptions["projectWake"]>;
  acknowledge(scheduledTime: number): Promise<BrowserAlarmProjection>;
} {
  type Sent = {
    readonly when: number | null;
    readonly activeDeliveries: number;
    result?: PromiseSettledResult<BrowserAlarmProjection>;
  };
  const waiters = new Set<{
    readonly after: number;
    resolve(projection: BrowserAlarmProjection): void;
    reject(reason: unknown): void;
  }>();
  let latest: Sent | undefined;
  let tail: Promise<unknown> = Promise.resolve();

  const settle = (): void => {
    const result = latest?.result;
    if (result?.status === "rejected") {
      for (const waiter of waiters) waiter.reject(result.reason);
      waiters.clear();
      return;
    }
    if (result === undefined || latest?.activeDeliveries !== 0) return;
    for (const waiter of waiters) {
      if (result.value.when !== null && result.value.when <= waiter.after) continue;
      waiters.delete(waiter);
      waiter.resolve(result.value);
    }
  };

  const projectWake = (when: number | null, activeDeliveries: number): Promise<void> => {
    const sent: Sent = { when, activeDeliveries };
    latest = sent;
    const projected = tail.then(async () => {
      const projection = { generation: await options.nextGeneration(), when };
      await options.project(projection);
      return projection;
    });
    tail = projected.catch(() => {});
    const record = (result: PromiseSettledResult<BrowserAlarmProjection>): void => {
      sent.result = result;
      settle();
    };
    void projected.then(
      (value) => record({ status: "fulfilled", value }),
      (reason: unknown) => record({ status: "rejected", reason }),
    );
    return projected.then(() => {});
  };

  return {
    projectWake,
    acknowledge(scheduledTime) {
      return new Promise((resolve, reject) => {
        waiters.add({ after: scheduledTime, resolve, reject });
        if (latest?.result?.status === "rejected") {
          void projectWake(latest.when, latest.activeDeliveries).catch(() => {});
        } else {
          settle();
        }
      });
    },
  };
}

export function parseBrowserAlarmProjection(value: unknown): BrowserAlarmProjection | null {
  if (!isRecord(value)) return null;
  if (!isNonnegativeInteger(value.generation)) return null;
  if (value.when !== null && !isFiniteNumber(value.when)) return null;
  return { ...value, generation: value.generation, when: value.when };
}

export function parseBrowserAlarmTransportJournal(
  value: unknown,
): BrowserAlarmTransportJournal | null {
  if (!isRecord(value)) return null;
  const delivery = value.delivery === null ? null : parseBrowserAlarmDelivery(value.delivery);
  if (delivery === null && value.delivery !== null) return null;
  const projection = parseBrowserAlarmProjection(value.projection);
  if (projection === null) return null;
  return { ...value, delivery, projection };
}

function requireProjection(value: unknown): BrowserAlarmProjection {
  const parsed = parseBrowserAlarmProjection(value);
  if (parsed === null) throw new TypeError("invalid browser alarm projection");
  return parsed;
}

function parseBrowserAlarmDelivery(value: unknown): BrowserAlarmDelivery | null {
  if (!isRecord(value)) return null;
  if (!isNonnegativeInteger(value.generation)) return null;
  if (!isNonnegativeInteger(value.retryCount)) return null;
  if (!isFiniteNumber(value.wake)) return null;
  return {
    ...value,
    generation: value.generation,
    retryCount: value.retryCount,
    wake: value.wake,
  };
}

function isRecord(value: unknown): value is LooseRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonnegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}
