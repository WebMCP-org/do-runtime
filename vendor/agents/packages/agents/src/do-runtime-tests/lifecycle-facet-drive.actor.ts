import { DurableObject } from "cloudflare:workers";
import { Lifecycle } from "../lifecycle";
import {
  type LifecycleRouteEnvelope,
  type LifecycleRouteTransport,
  setLifecycleRouteTransport
} from "../lifecycle/durable-object-lifecycle";

export class FacetDriveObject extends DurableObject {
  readonly lifecycle = Lifecycle.install(this);
  readonly handoff = Promise.withResolvers<void>();

  constructor(
    ctx: DurableObjectState,
    env: unknown,
    transport: LifecycleRouteTransport
  ) {
    super(ctx, env as never);
    setLifecycleRouteTransport(this.lifecycle, transport);
  }

  startLifecycle() {
    return this.lifecycle.start();
  }

  route(envelope: LifecycleRouteEnvelope) {
    return this.lifecycle.route(envelope);
  }

  async queueJobs(next: number) {
    await this.lifecycle.jobs.push({ id: "due", fn: "run", time: Date.now() });
    await this.moveWake(next);
  }

  async moveWake(next: number) {
    await this.lifecycle.jobs.push({ id: "future", fn: "run", time: next });
  }

  async onJob() {
    await new Promise((resolve) => setTimeout(resolve, 10));
    this.ctx.storage.kv.put(
      "tracked",
      this.lifecycle.trackAlarmWork(this.handoff.promise)
    );
  }

  report() {
    const kv = this.ctx.storage.kv;
    return {
      tracked: kv.get("tracked"),
      unsettled: kv.get("cf_agents:facet_unsettled:due"),
      jobs: this.lifecycle.jobs.list().map((job) => job.id)
    };
  }

  async rootState() {
    return {
      drives: this.ctx.storage.kv.get("cf_agents:facet_drives:child"),
      alarm: await this.ctx.storage.getAlarm()
    };
  }
}
