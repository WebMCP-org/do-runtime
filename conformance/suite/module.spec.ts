/**
 * §1.12 — the `cloudflare:workers` module's own exports.
 *
 * Every other row here reaches the runtime through `host.spawn()`, because every
 * other row is about an actor. This one is about the built-in MODULE, which each
 * lane supplies by the same route it supplies the actor: the oracle lane gets
 * workerd's, and the node and browser lanes alias the specifier to this package's
 * port (see each lane's `vitest.config.ts`). So the import below is the subject.
 */

import { tracing, WorkerEntrypoint } from "cloudflare:workers";
import { expect, it } from "vitest";

/**
 * The port had this as a throwing boundary on the grounds that nothing threads
 * `SpanParent`/`SpanBuilder` — reasoning from the port's insides rather than from
 * workerd. workerd runs the callback and hands over an untraced span, and
 * "untraced" is its ordinary state whenever nothing is collecting.
 *
 * It matters because feature detection is how a consumer is meant to cope with a
 * runtime that predates the export: `tracing ?? noop` keeps a present-but-throwing
 * object, so the throw surfaces at the first span rather than degrading.
 */
it("§1.12 tracing runs the callback with an untraced span", () => {
  const seen = tracing.startActiveSpan("probe", (span) => {
    span.setAttribute("attribute", 1);
    span.end();
    return {
      isTraced: span.isTraced,
      nested: tracing.startActiveSpan("inner", (inner) => inner.isTraced),
    };
  });
  expect(seen).toEqual({ isTraced: false, nested: false });
});

it("§1.12 untraced spans expose chainable attributes and nested active scopes", () => {
  expect(tracing.enterSpan("outer", (outer, value) => {
    expect(outer).toBeInstanceOf(tracing.Span);
    expect(outer.setAttribute("count", 1)).toBe(outer);
    expect(outer.setAttributes({ present: true, absent: undefined })).toBe(outer);
    outer.recordException(new Error("unrecorded"));
    expect(tracing.getActiveSpan()).toBe(outer);
    const manual = tracing.startSpan("inactive");
    expect(manual.isTraced).toBe(false);
    expect(tracing.getActiveSpan()).toBe(outer);
    manual.end();
    tracing.startActiveSpan("inner", (inner) => {
      expect(tracing.getActiveSpan()).toBe(inner);
    });
    expect(tracing.getActiveSpan()).toBe(outer);
    return value + 1;
  }, 41)).toBe(42);
});

it("§1.12 untraced spans support name and status updates, including after end", () => {
  const span = tracing.startSpan("original");
  for (const ended of [false, true]) {
    if (ended) span.end();
    expect(span.updateName("updated")).toBe(span);
    for (const code of ["unset", "ok", "error"] as const) {
      expect(span.setStatus({ code, message: "unrecorded" })).toBe(span);
    }
    let reads = 0;
    expect(span.setStatus({
      get code() {
        reads++;
        return "ok" as const;
      },
    })).toBe(span);
    expect(reads).toBe(1);
    expect(() => Reflect.apply(span.setStatus, span, [{ code: "invalid" }])).toThrow(
      "Span status code must be 'unset', 'ok', or 'error'.",
    );
    expect(span.isTraced).toBe(false);
  }
});

it("§1.12 untraced spans expose a fresh all-zero span context, including after end", () => {
  const invalid = {
    traceId: "0".repeat(32),
    spanId: "0".repeat(16),
    traceFlags: 0,
  };
  tracing.enterSpan("outer", (outer) => {
    const manual = tracing.startSpan("manual");
    for (const span of [outer, manual]) {
      const context = span.spanContext();
      expect(Object.getPrototypeOf(context)).toBe(Object.prototype);
      expect(Object.keys(context)).toEqual(["traceId", "spanId", "traceFlags"]);
      expect(context).toEqual(invalid);
      context.traceId = "mutated";
      expect(span.spanContext()).not.toBe(context);
      expect(span.spanContext()).toEqual(invalid);
    }
    manual.end();
    expect(manual.spanContext()).toEqual(invalid);
  });
});

// ← workerd a14d809f6 and 8555115b0.
it("§1.12 withActiveSpan scopes an existing span without taking ownership", () => {
  tracing.enterSpan("outer", (outer) => {
    const manual = tracing.startSpan("manual");
    for (const ended of [false, true]) {
      if (ended) manual.end();
      expect(tracing.withActiveSpan(manual, (value) => {
        expect(tracing.getActiveSpan()).toBe(manual);
        return value;
      }, 42)).toBe(42);
      expect(tracing.getActiveSpan()).toBe(outer);
      expect(() => tracing.withActiveSpan(manual, () => {
        throw new Error("stop");
      })).toThrow("stop");
      expect(tracing.getActiveSpan()).toBe(outer);
    }
  });
});

it("§1.12 untraced and ended spans ignore links without reading them", () => {
  const span = tracing.startSpan("manual");
  const link = {
    get context(): never {
      throw new Error("unexpected context read");
    },
  };
  for (const ended of [false, true]) {
    if (ended) span.end();
    expect(span.addLink(link)).toBe(span);
    expect(span.addLinks([link])).toBe(span);
  }
});

it("§1.12 span attributes convert in order even without a recorder", () => {
  const span = tracing.startSpan("conversion");
  const order: string[] = [];
  const values = ["first"];
  Object.defineProperty(values, 0, { get() { order.push("array"); return "first"; } });
  Reflect.apply(span.setAttributes, span, [{
    first: { toString() { order.push("scalar"); return "ok"; } },
    values,
    get last() { order.push("last"); return 1; },
  }]);
  expect(order).toEqual(["scalar", "array", "last"]);
  expect(() => Reflect.apply(span.setAttributes, span, [[]])).toThrow(TypeError);
  span.end();
});

// ← workerd 6bc4cfbd9, src/tests/entrypoints/instance.js. WorkerEntrypoint
// accepts any object for ctx, so this needs no service or actor binding.
it("§1.12 entrypoint construction respects inherited ctx and env accessors", () => {
  const ctx = {} as ExecutionContext;
  class Entry extends WorkerEntrypoint {}
  expect(Reflect.ownKeys(new Entry(ctx, {}))).toEqual(["ctx", "env"]);

  let seen: unknown;
  Object.defineProperties(Entry.prototype, {
    ctx: { set(value: unknown) { seen = value; } },
    env: { get() { return "getter"; } },
  });
  const entry = new Entry(ctx, {});
  expect(seen).toBe(ctx);
  expect(Reflect.get(entry, "env")).toBe("getter");
  expect(Reflect.ownKeys(entry)).toEqual([]);

  class Throws extends WorkerEntrypoint {}
  Object.defineProperty(Throws.prototype, "env", {
    set() { throw new Error("from env setter"); },
  });
  expect(() => new Throws(ctx, {})).toThrow("from env setter");
});
