import type { Asset, Upload } from "../../../artifact/src/contract";
import { assetType } from "../asset-path";

const paths = "asset:";
const receipts = "upload:";
const removed = "removed:";

// A cached older Studio runs CREATE TABLE IF NOT EXISTS before sweeping OPFS.
// Reserve that name with an incompatible, read-only view. Its legacy SELECT
// must fail instead of reporting an empty project and deleting the real files.
function migrateUploads(storage: DurableObjectStorage) {
  const { sql, kv } = storage;
  const [existing] = sql
    .exec<{ type: string }>("SELECT type FROM sqlite_master WHERE name='uploads'")
    .toArray();
  if (existing?.type === "view") return;
  storage.transactionSync(() => {
    if (existing) {
      const rows = sql.exec<Asset & { active: number }>(
        "SELECT path, size, type, operation, base, revision, active FROM uploads ORDER BY path, revision",
      );
      for (const { active, ...asset } of rows) {
        kv.put(receipts + asset.operation, asset);
        if (active) kv.put(paths + asset.path, asset);
        else kv.put(removed + asset.path, asset.revision);
      }
      sql.exec("DROP TABLE uploads");
    }
    sql.exec("CREATE VIEW uploads AS SELECT 1 AS migrated_to_kv");
  });
}

// Workspace-local metadata only. Each active path points to one immutable file.
export function assetIndex(storage: DurableObjectStorage) {
  migrateUploads(storage);
  const { kv } = storage;
  const current = (path: string) => kv.get<Asset>(paths + path);
  const receipt = (operation: string) => kv.get<Asset>(receipts + operation);
  return {
    current,
    receipt,
    list: () => Array.from(kv.list<Asset>({ prefix: paths }), ([, asset]) => asset),
    commit({ path, size, revision: base, operation }: Upload) {
      const type = assetType(path);
      return storage.transactionSync(() => {
        const old = current(path);
        if ((old?.revision ?? 0) !== base || receipt(operation)) return null;
        // Recreating a removed path expects base 0 but never reuses an old revision.
        const revision = (old?.revision ?? kv.get<number>(removed + path) ?? 0) + 1;
        const asset: Asset = { path, type, size, base, operation, revision };
        kv.put(paths + path, asset);
        kv.put(receipts + operation, asset);
        return asset;
      });
    },
    remove(operation: string) {
      return storage.transactionSync(() => {
        const old = receipt(operation);
        if (!old || current(old.path)?.operation !== operation) return false;
        kv.put(removed + old.path, old.revision);
        return kv.delete(paths + old.path);
      });
    },
  };
}
