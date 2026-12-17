import { createNodeSqlProvider } from "../../../../../../backends/node-sqlite";
import type { Timer } from "../../../../../../src/io/io-context";
import {
  createActorContainer,
  noFacets,
  type ActorContainerOptions
} from "../../../../../../src/server/actor-container";

const timer: Timer = {
  now: () => Date.now(),
  afterDelay: (ms, signal) =>
    new Promise<void>((resolve) => {
      const handle = setTimeout(resolve, ms);
      signal?.addEventListener("abort", () => clearTimeout(handle));
    })
};

export function lifecycleContainer(
  uniqueKey: string,
  facet?: ActorContainerOptions["facet"]
) {
  return createActorContainer({
    id: crypto.randomUUID(),
    uniqueKey,
    exports: {},
    env: {},
    facet,
    ports: {
      sql: createNodeSqlProvider(),
      alarms: { scheduleRun: () => Promise.resolve() },
      facets: noFacets,
      timer
    }
  });
}
