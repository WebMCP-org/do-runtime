import { env } from "cloudflare:test";
import { test } from "vitest";
import { checkBucket } from "../bucket";

declare global {
  namespace Cloudflare {
    interface Env {
      BUCKET?: R2Bucket;
    }
  }
}

test("R2 object storage", () => {
  if (!env.BUCKET) throw new Error("Missing test bucket");
  return checkBucket(env.BUCKET);
});
