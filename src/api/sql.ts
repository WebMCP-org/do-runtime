/**
 * ← workerd `src/workerd/api/sql.{h,c++}`
 *
 * `SqlStorage` and its two nested types. ~330 call sites depend on this — it is
 * the real storage layer, not KV.
 *
 * Four things about the translation, in descending order of how much they cost:
 *
 *  1. **The cursor is materialised, not live.** Upstream's `Cursor` owns a
 *     running `SqliteDatabase::Query` and pulls one row at a time; the backend
 *     seam this package chose (`SqlDatabase.exec` → `SqlResult`) has already
 *     collected every row before a cursor exists. Everything downstream of that
 *     follows: there is no statement cache, so `CachedStatement`, the 1 MiB LRU
 *     and `reusedCachedQueryForTest` are absent with it; there is no live
 *     statement to cancel, so `Cursor::canceled` and `selfRef` — both already
 *     dead upstream, written but never assigned — have nothing to guard; and
 *     `endQuery`'s job of returning a statement to the cache is nothing here, so
 *     the counters it saves off are simply the counters. What is kept is every
 *     observable: the position is shared across `next`/`toArray`/`one`/`raw`,
 *     and a drained cursor keeps yielding done.
 *  2. **`Cursor` and `Statement` must be constructible with no arguments**, or
 *     `SqlStorage` cannot satisfy workers-types without a cast: the interface
 *     types them `typeof SqlStorageCursor` / `typeof SqlStorageStatement`, and
 *     both are `abstract` there, so their construct signatures take none.
 *     Upstream's are unconstructible from JS for the same reason they are
 *     `abstract` in the types — JSG nested types have no JS constructor — so the
 *     faithful shape is a constructor that refuses. `sql.Cursor` exists for
 *     `instanceof`, which is all upstream exposes it for.
 *  3. **The regulator is ported whole, and that is not the whole authorizer.**
 *     Four of its five members are here as callbacks, and none needed the
 *     authorizer to compute anything — `isAllowedName` is a prefix test,
 *     `isAllowedTrigger` is `return true`, `allowTransactions` throws,
 *     `shouldAddQueryStats` is a constant. The fifth, `onError`, is not a
 *     callback at all in this port: it is every `throw new Error(message)`
 *     below, which is all its upstream body does with a refusal message.
 *     For those, what the authorizer supplied was the *identifiers*:
 *     with none, the statement text is the only source, so `exec` tokenizes it
 *     and runs `isAllowedName` over every identifier-shaped token. That is
 *     deliberately STRICTER than upstream — see `SQL_RESERVED_PREFIX_MESSAGE`.
 *
 *     But the authorizer also makes decisions no callback ever sees, and those
 *     do NOT arrive with the regulator: `SQLITE_ATTACH` / `SQLITE_DETACH`, the
 *     `SQLITE_CREATE_TEMP_*` family and the `temp` schema, `SQLITE_PRAGMA`, and
 *     the `SQLITE_CREATE_VTABLE` module list. Each is refused from the text in
 *     `refuseUnauthorizedForms` and `requireAllowedPragmas`. `SQLITE_FUNCTION`
 *     is the one still unported — see the README divergence row.
 *  4. **`ingest` stays at upstream's SQLite seam.** `SqliteDatabase.ingest()`
 *     executes every complete statement and returns the partial tail, using the
 *     same compiled boundaries and regulator as `exec`.
 *
 * Spec: §1.4, §2.4 in docs/decisions.md.
 */

import { requireInputLock, tryCurrentIoContext } from "../io/io-context";
import type { IoContext } from "../io/io-context";
import type { SqlIngestResult, SqliteDatabase, SqlValue } from "../util/sqlite";

/**
 * ← `SqlStorage::BindingValue`. JSG converts these public JavaScript values
 * to workerd's `Maybe<OneOf<Array<byte>, String, double>>` before C++ sees them;
 * `toSqlBindingValue()` is that conversion for this no-isolate runtime.
 */
export type BindingValue =
  | ArrayBuffer
  | ArrayBufferView
  | string
  | number
  | boolean
  | null
  | undefined;

/** ← the `SqlStorageValue` `JSG_TS_DEFINE` on `Cursor`. */
export type SqlRow = Record<string, SqlStorageValue>;

/** ← `SqlStorage::IngestResult`. */
export type SqlStorageIngestResult = SqlIngestResult;

/**
 * ← `SqlStorageRegulator::allowTransactions()`, copied verbatim. Users match on
 * it and it is the one regulator callback our substrate can still answer.
 */
export const SQL_TRANSACTION_REFUSED_MESSAGE =
  "To execute a transaction, please use the state.storage.transaction() or " +
  "state.storage.transactionSync() APIs instead of the SQL BEGIN TRANSACTION or SAVEPOINT " +
  "statements. The JavaScript API is safer because it will automatically roll back on " +
  "exceptions, and because it interacts correctly with Durable Objects' automatic atomic " +
  "write coalescing.";

/** See translation 2 in the header: the class is exposed for `instanceof` only. */
export const CURSOR_NOT_CONSTRUCTIBLE_MESSAGE =
  "Illegal invocation: SqlStorage.Cursor cannot be constructed directly. Use sql.exec().";

/** Same, for the prepared-statement compatibility shim. */
const STATEMENT_NOT_CONSTRUCTIBLE_MESSAGE =
  "Illegal invocation: SqlStorage.Statement cannot be constructed directly. Use sql.prepare().";

/**
 * ← SQLite's own denial text, with the reason appended.
 *
 * There is no upstream string to copy here: `SqlStorageRegulator::onError` just
 * rethrows whatever SQLite produced, and SQLite produces `not authorized` for an
 * authorizer denial (`access to X.Y is prohibited` for the column-read case,
 * which needs a resolved identifier we do not have). The prefix is kept so that
 * anything matching upstream still matches; the rest is here because a bare
 * `not authorized` is not debuggable.
 */
export const SQL_RESERVED_PREFIX_MESSAGE =
  "not authorized: a SQL statement may not name the reserved _cf_ prefix, which is where this " +
  "Durable Object keeps its own KV and metadata tables.";

/**
 * ← the five transaction-control forms `sqlite3_stmt_readonly()` reports
 * read-only and the authorizer reports as `SQLITE_TRANSACTION` /
 * `SQLITE_SAVEPOINT`. The same set `util/sqlite.ts` classifies, read here from
 * the leading keyword because the untrusted path has to refuse them before the
 * trusted one applies them.
 *
 * `;` counts as leading trivia here and in every other leading-keyword refusal
 * below. A statement boundary comes from the backend, and `node:sqlite` reports
 * an empty leading statement as part of the span it compiled: the `sourceSQL`
 * for `;ATTACH ...` is the whole string, so an anchor of `^\s*` would read the
 * keyword as `;` and let the compiled ATTACH through. The browser backend cuts
 * the same input at the first `;` and refuses the empty statement instead.
 */
const TRANSACTION_CONTROL = /^[\s;]*(?:BEGIN|COMMIT|END|ROLLBACK|SAVEPOINT|RELEASE)\b/i;

/** Cheap pre-test, so the tokenizer below runs only on a statement that could fail it. */
const RESERVED_PREFIX_HINT = /_cf_/i;

/** A SQL identifier. Double-quoted and bracketed forms are still identifiers, so only the
 * delimiters are stripped and the word inside is scanned like any other. */
const IDENTIFIER = /[A-Za-z_][A-Za-z0-9_$]*/g;

/**
 * Everything in a statement an identifier cannot come from: single-quoted string
 * literals (SQLite escapes an embedded quote by doubling it), `--` line comments,
 * and `/* *\/` block comments. Replaced with a space before tokenizing, so what is
 * left is code.
 *
 * Backtick-quoted names are NOT here: MySQL-compatible quoting produces an
 * identifier, exactly as the double-quoted form does.
 */
const NOT_CODE = /'(?:[^']|'')*'|--[^\n]*|\/\*[\s\S]*?\*\//g;

/**
 * Comments are never code. String literals STAY, for both of this regex's callers: pragma
 * arguments may be quoted, and SQLite's misquoting feature reads a single-quoted string as an
 * identifier — `CREATE TABLE 'temp'.t(x)` really creates a temp-schema table — so the checks
 * that read identifier positions must still see it. `NOT_CODE` blanks literals, which is right
 * for the token scans and would be a bypass for these callers.
 */
const NOT_COMMENT = /--[^\n]*|\/\*[\s\S]*?\*\//g;

/**
 * ← `SqlStorageRegulator` (`sql.h:15-22`, `sql.c++:141-165`), whole.
 *
 * Upstream reaches these through the SQLite authorizer while a statement is
 * being compiled. `exec` calls them from the statement text instead, which is
 * the same translation Section 3 made for the write classifier and for
 * transaction state.
 */
export const SqlStorageRegulator = {
  /**
   * Upstream's body is `return !name.startsWith("_cf_")`, with an autogate that
   * makes the comparison case-insensitive and logs a warning until it lands. The
   * case-insensitive form is taken here: it is the direction upstream is moving,
   * and there is no logger for the warning half.
   */
  isAllowedName(name: string): boolean {
    return name.length < 4 || name.slice(0, 4).toLowerCase() !== "_cf_";
  },

  /** Upstream's body is `return true`. */
  isAllowedTrigger(_name: string): boolean {
    return true;
  },

  /** Upstream's body is a `JSG_FAIL_REQUIRE` with this message. */
  allowTransactions(): never {
    throw new Error(SQL_TRANSACTION_REFUSED_MESSAGE);
  },

  /** "Bill for queries executed from JavaScript." Nothing reads it — `SqliteObserver` has no port. */
  shouldAddQueryStats(): boolean {
    return true;
  },
};

/**
 * The text-level stand-in for the authorizer's `isAllowedName` calls — see
 * `SQL_RESERVED_PREFIX_MESSAGE` and the README row.
 *
 * Upstream refuses a *resolved identifier* that starts with `_cf_`, because it
 * reaches `isAllowedName` through the SQLite authorizer while the statement is
 * being compiled. There is no authorizer here, so this tokenizes the statement
 * text instead, over everything that is not a string literal or a comment —
 * which is the same set of characters an identifier can come from.
 *
 * **The literals were once refused too, and that was wrong.** The first draft
 * scanned the whole statement on the reasoning that no legitimate consumer
 * statement contains the token, so being stricter than upstream was the safe
 * direction. A retained conformance case uses `_cf_keepAliveHeartbeat` as a
 * bound value: real workerd accepts it, so this parser must distinguish data
 * from identifiers. `conformance/suite/sql.spec.ts` pins the rule: refused as a
 * table name and as a quoted identifier, allowed as data.
 *
 * A name that merely CONTAINS the token — `my_cf_thing` — stays allowed, because
 * `isAllowedName` tests a prefix.
 */
function requireAllowedNames(query: string): void {
  if (!RESERVED_PREFIX_HINT.test(query)) return;
  const code = query.replace(NOT_CODE, " ");
  for (const [token] of code.matchAll(IDENTIFIER)) {
    if (!SqlStorageRegulator.isAllowedName(token)) throw new Error(SQL_RESERVED_PREFIX_MESSAGE);
  }
}

/** Refuse transaction control against one SQLite-decided statement boundary. */
function refuseTransactionControl(statement: string): void {
  const code = statement.replace(NOT_CODE, " ");
  if (TRANSACTION_CONTROL.test(code)) SqlStorageRegulator.allowTransactions();
}

/**
 * ← the message a `SQLITE_DENY` from the authorizer surfaces to JavaScript,
 * byte-identical so a caller matching on it ports unchanged.
 */
export const SQL_NOT_AUTHORIZED_MESSAGE = "not authorized: SQLITE_AUTH";

/**
 * The forms neither the regulator nor any callback sees: the authorizer's own
 * action codes, plus `VACUUM`, which SQLite itself refuses by precondition.
 *
 * Porting `SqlStorageRegulator` whole (point 3 in the file header) carried over its members, but
 * not the authorizer's own action codes: `SQLITE_ATTACH`, `SQLITE_DETACH`, `SQLITE_CREATE_TEMP_*`
 * and `SQLITE_CREATE_VTABLE` consult no callback, so nothing here refused them. Every form below
 * was measured on real workerd through the conformance oracle, not inferred.
 *
 * `ATTACH` and `DETACH` are also the isolation boundary rather than a fidelity detail: both
 * backends open a real file, so on `node:sqlite` an `ATTACH` reads another actor's database and
 * a `VACUUM INTO` writes anywhere the process can. The reserved-name scan does not cover it,
 * because that scan tokenizes the SUBMITTED statement — `other._cf_KV` is caught, and every
 * application table in the same attached database is not.
 */
const DATABASE_ATTACHMENT = /^[\s;]*(?:ATTACH|DETACH)\b/i;

/**
 * ← the `SQLITE_CREATE_TEMP_*` denials (`sqlite.c++:1323`) and the `dbName == temp` rule
 * (`sqlite.c++:1073`), which permits a temp-schema database name only `READ` and `UPDATE`.
 * Upstream's own reason to deny them applies here unchanged: a temporary table makes SQLite
 * open a separate temporary file that the storage engine knows nothing about.
 *
 * Two spellings, one refusal each by its own upstream path: `CREATE TEMP TABLE t(x)` is the
 * keyword and hits the action codes; `CREATE TABLE temp.t(x)` is the schema qualifier and hits
 * the `dbName` rule — and the qualifier was the live gap, where the table was created, written
 * and read back here while workerd refused it outright. The qualifier accepts every quoting
 * SQLite does, single quotes included, with or without whitespace after the keyword (measured:
 * workerd refuses `CREATE TABLE 'temp'.t(x)` and `CREATE TABLE"temp".t(x)` the same way), and
 * is matched only in the object-name position, so an application table merely NAMED `tempest`
 * or `temporary_log` is untouched. The keyword spelling needs no qualifier arm of its own here:
 * `TEMP_SCHEMA` already refuses every `CREATE TEMP…` before this pattern is consulted.
 *
 * The rest of the `dbName` rule goes unported on purpose: with no way to create a temp-schema
 * object, `INSERT`/`DELETE`/`DROP` against one die in SQLite as `no such table`, and the one
 * silent form measures identically — workerd allows `DROP TABLE IF EXISTS temp.ghost` too.
 */
const TEMP_SCHEMA = /^[\s;]*CREATE\s+(?:TEMP|TEMPORARY)\b/i;
const TEMP_QUALIFIED =
  /^[\s;]*CREATE\s+(?:UNIQUE\s+|VIRTUAL\s+)?(?:TABLE|VIEW|TRIGGER|INDEX)\s*(?:IF\s+NOT\s+EXISTS\s*)?(?:"temp"|'temp'|`temp`|\[temp\]|temp)\s*\./i;

/**
 * ← `SQLITE_CREATE_VTABLE` (`sqlite.c++:1298-1316`): a virtual table is native-code callbacks, so
 * upstream allows exactly four modules — FTS5 and its `fts5vocab` companion, R*Tree and its
 * `rtree_i32` variant — and denies every other module SQLite was compiled with.
 *
 * `dbstat` is why this is not only fidelity: it reports a row per table with page counts and
 * byte sizes, so `SELECT name FROM d` enumerates `_cf_KV` and the rest of the runtime's own
 * tables without the statement ever naming them — around `requireAllowedNames`, which can only
 * see the text it was given.
 *
 * The table name and the module accept every quoting SQLite does — double quotes, backticks,
 * brackets, and the misquoting feature's single-quoted string, with or without whitespace
 * before them — because the module has to be read from PAST the name, and a guessed name
 * boundary is a bypass in both directions: an unparseable name skipped the check, and
 * `"a USING fts5 b" USING dbstat` read its module out of the quoted name. Measured: workerd
 * refuses both, refuses `CREATE VIRTUAL TABLE"d"USING dbstat`, resolves `USING "dbstat"` to
 * the same denial, and allows `USING 'fts5'`. A `CREATE VIRTUAL TABLE` whose module the
 * pattern cannot read is refused outright — the deliberately stricter direction the
 * unparseable-PRAGMA fallback below already takes.
 */
// The bare arm takes what SQLite's tokenizer does: alphanumerics, `_`, `$`, and any
// character past ASCII — a table named `résumé` is legal and workerd allows it.
const SQL_IDENTIFIER_SOURCE =
  /"(?:[^"]|"")*"|'(?:[^']|'')*'|`(?:[^`]|``)*`|\[[^\]]*\]|[A-Za-z_\u0080-\uffff][A-Za-z0-9_$\u0080-\uffff]*/
    .source;
const VIRTUAL_TABLE = /^[\s;]*CREATE\s+VIRTUAL\s+TABLE\b/i;
const VIRTUAL_TABLE_MODULE = new RegExp(
  String.raw`^[\s;]*CREATE\s+VIRTUAL\s+TABLE\s*(?:IF\s+NOT\s+EXISTS\s*)?(?:${SQL_IDENTIFIER_SOURCE})\s*(?:\.\s*(?:${SQL_IDENTIFIER_SOURCE})\s*)?USING\s*(${SQL_IDENTIFIER_SOURCE})`,
  "i",
);
const ALLOWED_VIRTUAL_TABLE_MODULES = new Set(["fts5", "fts5vocab", "rtree", "rtree_i32"]);

/**
 * `VACUUM` has no action code of its own, so the authorizer never sees it. What refuses it
 * upstream is SQLite's own `cannot VACUUM from within a transaction` precondition, against the
 * transaction a Durable Object always has open — and that message is what the oracle returned,
 * for `VACUUM`, `VACUUM main` and `VACUUM INTO` alike. Byte-identical for the same reason
 * `SQL_NOT_AUTHORIZED_MESSAGE` is: a caller matching on it ports unchanged.
 *
 * Refused here unconditionally rather than by transaction state, which is a divergence only in
 * mechanism: this runtime never runs a statement where upstream would have allowed it.
 */
const VACUUM_STATEMENT = /^[\s;]*VACUUM\b/i;
export const SQL_VACUUM_REFUSED_MESSAGE = "cannot VACUUM from within a transaction: SQLITE_ERROR";

/** Refuse the authorizer-only forms against one SQLite-decided statement boundary. */
function refuseUnauthorizedForms(statement: string): void {
  const code = statement.replace(NOT_COMMENT, " ");
  if (VACUUM_STATEMENT.test(code)) throw new Error(SQL_VACUUM_REFUSED_MESSAGE);
  if (DATABASE_ATTACHMENT.test(code) || TEMP_SCHEMA.test(code) || TEMP_QUALIFIED.test(code)) {
    throw new Error(SQL_NOT_AUTHORIZED_MESSAGE);
  }
  if (VIRTUAL_TABLE.test(code)) {
    const moduleName = VIRTUAL_TABLE_MODULE.exec(code)?.[1];
    if (
      moduleName === undefined ||
      !ALLOWED_VIRTUAL_TABLE_MODULES.has(unquoted(moduleName).toLowerCase())
    ) {
      throw new Error(SQL_NOT_AUTHORIZED_MESSAGE);
    }
  }
}

/** Cheap pre-test; `PRAGMA` and the `pragma_` functions both contain it. */
const PRAGMA_HINT = /pragma/i;

/** `PRAGMA [schema.]name`, then `= value`, `(argument)`, or nothing. */
const PRAGMA_STATEMENT =
  /^[\s;]*PRAGMA\s+(?:[A-Za-z_][A-Za-z0-9_$]*\s*\.\s*)?([A-Za-z_][A-Za-z0-9_$]*)(?:\s*=\s*([\s\S]+?)|\s*\(\s*([\s\S]*?)\s*\))?\s*;?\s*$/i;

/**
 * ← `ALLOWED_PRAGMAS` (`util/sqlite.c++:543-571`) and `PragmaSignature` (`:528-535`),
 * verbatim. `table_list`, `table_info`, and `table_xinfo` are special-cased
 * ahead of the table in the authorizer, exactly as upstream's `SQLITE_PRAGMA`
 * case does (`util/sqlite.c++:1194-1273`).
 */
const ALLOWED_PRAGMAS = new Map<
  string,
  "NO_ARG" | "BOOLEAN" | "OBJECT_NAME" | "OPTIONAL_OBJECT_NAME" | "NULL_OR_NUMBER" | "NULL_NUMBER_OR_OBJECT_NAME"
>([
  ["data_version", "NO_ARG"],
  // Upstream's own comment: "The R*Tree module issues `PRAGMA page_size` (with no argument)
  // internally to read the current page size. `PRAGMA page_size=N`, which would attempt to
  // change the page size, is still rejected." `NO_ARG` is what rejects the assignment.
  ["page_size", "NO_ARG"],
  ["case_sensitive_like", "BOOLEAN"],
  ["foreign_keys", "BOOLEAN"],
  ["defer_foreign_keys", "BOOLEAN"],
  ["ignore_check_constraints", "BOOLEAN"],
  ["legacy_alter_table", "BOOLEAN"],
  ["recursive_triggers", "BOOLEAN"],
  ["reverse_unordered_selects", "BOOLEAN"],
  ["foreign_key_check", "OPTIONAL_OBJECT_NAME"],
  ["foreign_key_list", "OBJECT_NAME"],
  ["index_info", "OBJECT_NAME"],
  ["index_list", "OBJECT_NAME"],
  ["index_xinfo", "OBJECT_NAME"],
  ["quick_check", "NULL_NUMBER_OR_OBJECT_NAME"],
  ["optimize", "NULL_OR_NUMBER"],
]);

/** Upstream compares the eight literal forms as PREFIXES, case-insensitively. */
const BOOLEAN_PRAGMA_VALUE = /^(?:true|false|yes|no|on|off|1|0)/i;

/**
 * The pragmas SQLite ships (https://www.sqlite.org/pragma.html), so a
 * `pragma_X` identifier can be told apart: `X` here means the table-valued
 * pragma function and follows the allowlist; any other `pragma_`-prefixed
 * identifier is an ordinary application name, which upstream's authorizer
 * distinguishes by resolution and the conformance suite pins.
 */
const SQLITE_PRAGMA_NAMES = new Set([
  "analysis_limit", "application_id", "auto_vacuum", "automatic_index",
  "busy_timeout", "cache_size", "cache_spill", "case_sensitive_like",
  "cell_size_check", "checkpoint_fullfsync", "collation_list",
  "compile_options", "data_version", "database_list", "defer_foreign_keys",
  "encoding", "foreign_key_check", "foreign_key_list", "foreign_keys",
  "freelist_count", "full_column_names", "fullfsync", "function_list",
  "hard_heap_limit", "ignore_check_constraints", "incremental_vacuum",
  "index_info", "index_list", "index_xinfo", "integrity_check",
  "journal_mode", "journal_size_limit", "legacy_alter_table",
  "legacy_file_format", "locking_mode", "max_page_count", "mmap_size",
  "module_list", "optimize", "page_count", "page_size", "pragma_list",
  "query_only", "quick_check", "read_uncommitted", "recursive_triggers",
  "reverse_unordered_selects", "schema_version", "secure_delete",
  "short_column_names", "shrink_memory", "soft_heap_limit", "synchronous",
  "table_info", "table_list", "table_xinfo", "temp_store", "threads",
  "trusted_schema", "user_version", "wal_autocheckpoint", "wal_checkpoint",
  "writable_schema",
]);

/** kj's `tryParseAs` is decimal; keep the same acceptance. */
const DECIMAL = /^[+-]?\d+$/;

/**
 * One layer of SQL quoting, any of the four forms — a pragma argument, or the module token
 * `VIRTUAL_TABLE_MODULE` captured. Doubled inner quotes stay doubled, which cannot change a
 * verdict here: no allowlisted comparison target contains a quote character.
 */
function unquoted(argument: string): string {
  const first = argument[0];
  const last = argument[argument.length - 1];
  if (argument.length >= 2) {
    if ((first === "'" || first === '"' || first === "`") && last === first) {
      return argument.slice(1, -1);
    }
    if (first === "[" && last === "]") return argument.slice(1, -1);
  }
  return argument;
}

/** ← the `SQLITE_PRAGMA` authorizer case (`util/sqlite.c++:1194-1273`), whole. */
function isAllowedPragma(name: string, argument: string | undefined): boolean {
  const pragma = name.toLowerCase();
  if (pragma === "table_list") return true;
  if (pragma === "table_info" || pragma === "table_xinfo") {
    // "Allow if the specific named table is not protected."
    if (argument === undefined) return false;
    return SqlStorageRegulator.isAllowedName(unquoted(argument));
  }
  const signature = ALLOWED_PRAGMAS.get(pragma);
  if (signature === undefined) return false;
  switch (signature) {
    case "NO_ARG":
      return argument === undefined;
    case "BOOLEAN":
      // "We allow omitting the argument in order to read back the current value."
      return argument === undefined || BOOLEAN_PRAGMA_VALUE.test(unquoted(argument));
    case "OBJECT_NAME":
      return argument !== undefined && SqlStorageRegulator.isAllowedName(unquoted(argument));
    case "OPTIONAL_OBJECT_NAME":
      return argument === undefined || SqlStorageRegulator.isAllowedName(unquoted(argument));
    case "NULL_OR_NUMBER":
      return argument === undefined || DECIMAL.test(argument);
    case "NULL_NUMBER_OR_OBJECT_NAME":
      return (
        argument === undefined ||
        DECIMAL.test(argument) ||
        SqlStorageRegulator.isAllowedName(unquoted(argument))
      );
  }
}

/**
 * The text-level stand-in for the authorizer's `SQLITE_PRAGMA` case, against
 * one SQLite-decided statement boundary. Load-bearing beyond fidelity:
 * `user_version` is where runtime storage versioning keeps its per-file stamp
 * (`util/sqlite-migrations.ts`), and `writable_schema` would let application
 * SQL rewrite `sqlite_master` out from under the `_cf_` reservation.
 *
 * The `pragma_` table-valued functions reach the same authorizer path
 * upstream, so they follow the same allowlist here — by pragma NAME only. An
 * argument the text cannot see (a string literal or a binding) goes unchecked
 * where upstream's authorizer sees the resolved value; a `_cf_` name smuggled
 * that way reads schema whose shape is public source anyway, while identifier
 * arguments stay covered by `requireAllowedNames`. The README divergence row
 * records this.
 */
function requireAllowedPragmas(statement: string): void {
  if (!PRAGMA_HINT.test(statement)) return;
  const code = statement.replace(NOT_COMMENT, " ");
  const direct = code.match(PRAGMA_STATEMENT);
  if (direct !== null) {
    const [, name = "", assigned, called] = direct;
    const argument = (assigned ?? called)?.trim();
    if (!isAllowedPragma(name, argument === "" ? undefined : argument)) {
      throw new Error(SQL_NOT_AUTHORIZED_MESSAGE);
    }
    return;
  }
  // A statement that leads with PRAGMA but does not parse as one is refused —
  // the deliberately stricter direction the reserved-name check already takes.
  if (/^[\s;]*PRAGMA\b/i.test(code)) throw new Error(SQL_NOT_AUTHORIZED_MESSAGE);
  const literalFree = code.replace(NOT_CODE, " ");
  for (const [token] of literalFree.matchAll(IDENTIFIER)) {
    if (token.length <= 7 || token.slice(0, 7).toLowerCase() !== "pragma_") continue;
    const name = token.slice(7).toLowerCase();
    if (!SQLITE_PRAGMA_NAMES.has(name)) continue;
    if (
      name !== "table_list" &&
      name !== "table_info" &&
      name !== "table_xinfo" &&
      !ALLOWED_PRAGMAS.has(name)
    ) {
      throw new Error(SQL_NOT_AUTHORIZED_MESSAGE);
    }
  }
}

/** Everything the untrusted path refuses at one statement boundary. */
function regulateUntrustedStatement(statement: string): void {
  refuseTransactionControl(statement);
  refuseUnauthorizedForms(statement);
  requireAllowedPragmas(statement);
}

/**
 * ← the `jsg::Ref<DurableObjectStorage>` `SqlStorage` holds, narrowed to the one
 * member it reaches through (`SqlStorage::getDb`). `DurableObjectStorage`
 * satisfies it; narrowing is what keeps this file free of a value-level import
 * cycle, which upstream tolerates because C++ headers do not have one.
 */
export interface SqlStorageOwner {
  /** ← `DurableObjectStorage::getSqliteDb`. Throws if not SQLite-backed. */
  getSqliteDb(): SqliteDatabase;
}

/** The rows a cursor walks, plus the counters that outlive them. */
type CursorState = {
  readonly ctx: IoContext;
  readonly columnNames: string[];
  readonly rawRows: readonly (readonly SqlStorageValue[])[];
  readonly rowsWritten: number;
};

/** ← `JSG_INHERIT_INTRINSIC(v8::kIteratorPrototype)` (`jsg/iterator.h:1044`). */
const IteratorPrototype: object = Object.getPrototypeOf(
  Object.getPrototypeOf([][Symbol.iterator]()),
) as object;

/**
 * ← the `JSG_ITERATOR` types (`jsg/iterator.h:1036-1050`): `next` and
 * self-iterability on `%IteratorPrototype%` — which is what carries the ES
 * iterator helpers; `raw().toArray()` is what Drizzle's durable-sqlite driver
 * calls — and NOTHING else. No `return`, no `throw` (only the async variant
 * registers `return_`, `:1069-1085`), so `IteratorClose` after a `break`, a
 * partial destructuring, or a `take()` is a no-op and a retained iterator
 * resumes. Results are `JSG_STRUCT(done, value)` in that key order
 * (`jsg/iterator.h:706-710`).
 */
class RawIterator<U extends SqlStorageValue[]> implements IterableIterator<U> {
  readonly #pull: () => readonly SqlStorageValue[] | undefined;

  constructor(pull: () => readonly SqlStorageValue[] | undefined) {
    this.#pull = pull;
  }

  next(): { done: false; value: U } | { done: true; value: undefined } {
    const raw = this.#pull();
    if (raw === undefined) return { done: true, value: undefined };
    return { done: false, value: asRawRow<U>([...raw]) };
  }

  [Symbol.iterator](): IterableIterator<U> {
    return this;
  }
}
Object.setPrototypeOf(RawIterator.prototype, IteratorPrototype);
Object.defineProperty(RawIterator.prototype, Symbol.toStringTag, {
  value: "RawIterator",
  configurable: true,
});

/** ← `RowIterator`, shaped exactly as `RawIterator` above. */
class RowIterator<T extends SqlRow> implements IterableIterator<T> {
  readonly #pull: () => T | undefined;

  constructor(pull: () => T | undefined) {
    this.#pull = pull;
  }

  next(): { done: false; value: T } | { done: true; value: undefined } {
    const row = this.#pull();
    if (row === undefined) return { done: true, value: undefined };
    return { done: false, value: row };
  }

  [Symbol.iterator](): IterableIterator<T> {
    return this;
  }
}
Object.setPrototypeOf(RowIterator.prototype, IteratorPrototype);
Object.defineProperty(RowIterator.prototype, Symbol.toStringTag, {
  value: "RowIterator",
  configurable: true,
});

/**
 * ← `SqlStorage::Cursor`.
 *
 * `rowsRead` is the one counter that is not upstream's. Upstream reads
 * `Query::getRowsRead()`, a billing counter sourced from libsql's
 * `STMTSTATUS_ROWS_READ` that counts index rows and that neither backend
 * exposes — the same absence the README already records for `SqlResult`. The
 * interface requires a number, so this returns the rows the cursor has yielded,
 * which is what today's browser host returns and what its tests assert. It
 * undercounts any query that scans more rows than it returns.
 */
export class Cursor<T extends SqlRow = SqlRow> implements SqlStorageCursor<T> {
  readonly #columnNames: string[];
  #state: CursorState | undefined;
  readonly #rowsWritten: number;
  #position = 0;

  constructor(state?: CursorState) {
    if (state === undefined) throw new Error(CURSOR_NOT_CONSTRUCTIBLE_MESSAGE);
    this.#columnNames = state.columnNames;
    this.#state = state.rawRows.length === 0 ? undefined : state;
    this.#rowsWritten = state.rowsWritten;
  }

  /**
   * ← `JSG_READONLY_PROTOTYPE_PROPERTY(columnNames)` (`sql.h:210`): a
   * prototype accessor, not an own field, so a cursor JSON-stringifies to `{}`.
   */
  get columnNames(): string[] {
    return this.#columnNames;
  }

  /** ← `Cursor::next`, whose `RowIterator::Next` is this exact shape. */
  next(): IteratorResult<T, undefined> {
    const row = this.#nextRow();
    if (row === undefined) {
      // ← `JSG_STRUCT(done, value)` serializes an OWN `value: undefined` on
      // the done result, which the published type says since workerd 81ba6e861.
      return { done: true, value: undefined };
    }
    return { done: false, value: row };
  }

  /** ← `Cursor::toArray`, which drains from the current position. */
  toArray(): T[] {
    const rows: T[] = [];
    for (;;) {
      const row = this.#nextRow();
      if (row === undefined) return rows;
      rows.push(row);
    }
  }

  /** ← `Cursor::one`. Both messages are upstream's, verbatim. */
  one(): T {
    const row = this.#nextRow();
    if (row === undefined) {
      throw new Error("Expected exactly one result from SQL query, but got no results.");
    }
    if (this.#state !== undefined) {
      this.#position = this.#state.rawRows.length;
      this.#state = undefined;
      throw new Error("Expected exactly one result from SQL query, but got multiple results.");
    }
    return row;
  }

  /** ← workerd 6bf27f03. Drop unread rows without advancing the counter. */
  close(): void {
    if (this.#state === undefined) return;
    this.#checkOwner(this.#state);
    this.#state = undefined;
  }

  [Symbol.dispose](): void {
    this.close();
  }

  /**
   * ← `Cursor::raw`, which shares this cursor's position rather than
   * restarting. The iterator's shape is `RawIterator`'s whole doc comment.
   */
  raw<U extends SqlStorageValue[]>(): IterableIterator<U> {
    return new RawIterator<U>(() => this.#nextRaw());
  }

  /** ← `JSG_ITERABLE(rows)`, yielding through the same shared position. */
  [Symbol.iterator](): IterableIterator<T> {
    return new RowIterator<T>(() => this.#nextRow());
  }

  get rowsRead(): number {
    return this.#position;
  }

  /** ← `Cursor::getRowsWritten`, which is `SqlResult.rowsWritten` here. */
  get rowsWritten(): number {
    return this.#rowsWritten;
  }

  #checkOwner(state: CursorState): void {
    const current = tryCurrentIoContext();
    if (current !== undefined && current !== state.ctx) {
      throw new Error("Cannot use a SQL cursor from a different Durable Object.");
    }
    requireInputLock(state.ctx, "SQL cursor");
  }

  #nextRaw(): readonly SqlStorageValue[] | undefined {
    const state = this.#state;
    if (state === undefined) return undefined;
    this.#checkOwner(state);
    const raw = state.rawRows[this.#position++];
    if (this.#position === state.rawRows.length) this.#state = undefined;
    return raw;
  }

  /** ← `Cursor::rowIteratorNext`: zip the column names onto the row. */
  #nextRow(): T | undefined {
    const raw = this.#nextRaw();
    if (raw === undefined) return undefined;
    const row: SqlRow = {};
    this.#columnNames.forEach((name, index) => {
      row[name] = raw[index] ?? null;
    });
    return asRow<T>(row);
  }
}
/** ← the jsg resource-type tag every workerd API object carries (`resource.h`). */
Object.defineProperty(Cursor.prototype, Symbol.toStringTag, {
  value: "Cursor",
  configurable: true,
});

/**
 * ← `SqlStorage::Statement`, which upstream describes as "supported only for
 * backwards compatibility ... it is actually just a wrapper around `exec()`".
 * `JSG_CALLABLE(run)` makes the object itself callable, so `prepare()` returns a
 * function wearing this prototype rather than an object with a `run` method.
 */
export class Statement {
  constructor() {
    throw new Error(STATEMENT_NOT_CONSTRUCTIBLE_MESSAGE);
  }
}

/** What `prepare()` hands back: `Statement::run`, reachable by calling it. */
export interface PreparedStatement {
  <T extends SqlRow = SqlRow>(...bindings: BindingValue[]): Cursor<T>;
}

export class SqlStorage implements globalThis.SqlStorage {
  readonly #ctx: IoContext;
  readonly #owner: SqlStorageOwner;
  /** ← `kj::Maybe<uint> pageSize`, memoized for the same reason. */
  #pageSize: number | undefined;

  constructor(ctx: IoContext, owner: SqlStorageOwner) {
    this.#ctx = ctx;
    this.#owner = owner;
  }

  /** ← `JSG_NESTED_TYPE(Cursor)`. Exposed so `instanceof` works, as upstream's is. */
  readonly Cursor = Cursor;
  /** ← `JSG_NESTED_TYPE(Statement)`. */
  readonly Statement = Statement;

  exec<T extends SqlRow = SqlRow>(query: string, ...bindings: BindingValue[]): Cursor<T> {
    requireInputLock(this.#ctx, "sql.exec()");
    const db = this.#owner.getSqliteDb();
    const sqlBindings = bindings.map(toSqlBindingValue);

    // Name checks stay a preflight because the backend cannot return a compiled
    // statement for a missing reserved table. This text-level check is the
    // deliberately stricter authorizer substitute documented above.
    requireAllowedNames(query);

    // The backend supplies the same statement boundary SQLite compiled. That is
    // load-bearing for CREATE TRIGGER, whose body legitimately contains semicolons.
    const result = db.run({ regulate: regulateUntrustedStatement }, query, ...sqlBindings);
    return new Cursor<T>({
      ctx: this.#ctx,
      columnNames: [...result.columnNames],
      rawRows: result.rawRows.map((row) => row.map(toSqlStorageValue)),
      rowsWritten: result.rowsWritten,
    });
  }

  /**
   * ← `SqlStorage::getDatabaseSize`.
   *
   * Upstream's second query is `PRAGMA page_size;`, which `sqlite3_stmt_readonly()`
   * reports read-only. With no such call the text is the only source and §1.7.1's
   * rule is write-unless-provably-a-read, so a bare `PRAGMA` would open a
   * transaction and take an output-gate lock to answer a size question. The
   * `pragma_page_size` table-valued function is the same value read through the
   * `SELECT` upstream already uses for the page count.
   */
  get databaseSize(): number {
    requireInputLock(this.#ctx, "sql.databaseSize");
    const db = this.#owner.getSqliteDb();
    const pages = db.run(
      "select (select * from pragma_page_count) - (select * from pragma_freelist_count);",
    );
    return readNumber(pages, "page count") * this.#getPageSize(db);
  }

  /** ← `SqlStorage::prepare`. Experimental and deprecated upstream; `exec` caches for you. */
  prepare(query: string): PreparedStatement {
    requireInputLock(this.#ctx, "sql.prepare()");
    const run = <T extends SqlRow = SqlRow>(...bindings: BindingValue[]): Cursor<T> =>
      this.exec<T>(query, ...bindings);
    Object.setPrototypeOf(run, Statement.prototype);
    return run;
  }

  /** ← `SqlStorage::ingest`. */
  ingest(query: string): SqlStorageIngestResult {
    requireInputLock(this.#ctx, "sql.ingest()");
    requireAllowedNames(query);
    return this.#owner.getSqliteDb().ingest(query, regulateUntrustedStatement);
  }

  /** ← `SqlStorage::setMaxPageCountForTest`, which is what its name says. */
  setMaxPageCountForTest(count: number): void {
    requireInputLock(this.#ctx, "sql.setMaxPageCountForTest()");
    this.#owner.getSqliteDb().run(`PRAGMA max_page_count = ${count}`);
  }

  /** ← `SqlStorage::getPageSize`. */
  #getPageSize(db: SqliteDatabase): number {
    const cached = this.#pageSize;
    if (cached !== undefined) return cached;
    const size = readNumber(db.run("select * from pragma_page_size;"), "page size");
    this.#pageSize = size;
    return size;
  }
}

function readNumber(result: { readonly rawRows: readonly (readonly unknown[])[] }, what: string): number {
  const value = result.rawRows[0]?.[0];
  if (typeof value === "number") return value;
  if (typeof value === "bigint") return Number(value);
  throw new Error(`Expected a number for the database's ${what}.`);
}

/** ← JSG's conversion from JavaScript arguments to `SqlStorage::BindingValue`. */
function toSqlBindingValue(value: unknown): SqlValue {
  if (value === null || value === undefined) return null;
  if (typeof value === "string" || typeof value === "number") return value;
  if (typeof value === "boolean") return String(value);
  if (typeof value === "bigint") {
    throw new TypeError("Cannot convert a BigInt value to a number");
  }
  if (value instanceof ArrayBuffer) return copyBytes(new Uint8Array(value));
  if (ArrayBuffer.isView(value)) {
    return copyBytes(new Uint8Array(value.buffer, value.byteOffset, value.byteLength));
  }
  throw new TypeError(`Cannot convert ${Object.prototype.toString.call(value)} to a SQL value`);
}

function copyBytes(bytes: Uint8Array): Uint8Array {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy;
}

/**
 * ← `SqlStorage::wrapSqlValue` plus the `Query::getValue` switch above it.
 *
 * Upstream's int64 arm carries its own comment: "int64 will become BigInt, but
 * most applications won't want all their integers to be BigInt. We will coerce
 * to a double here." That coercion is kept rather than refused, because it is
 * the documented behaviour of `sql.exec` and a caller storing an id larger than
 * 2^53 has already lost on workerd.
 */
function toSqlStorageValue(value: unknown): SqlStorageValue {
  if (value === null || value === undefined) return null;
  if (typeof value === "string" || typeof value === "number") return value;
  if (typeof value === "bigint") return Number(value);
  if (typeof value === "boolean") return value ? 1 : 0;
  if (value instanceof Uint8Array) {
    const copy = new ArrayBuffer(value.byteLength);
    new Uint8Array(copy).set(value);
    return copy;
  }
  throw new Error(`SQL returned a ${typeof value}, which is not a SqlStorageValue.`);
}

/**
 * The two narrowings a generic row type needs. `T` is the caller's claim about
 * the shape of a row SQLite produced at runtime, so no check can confirm it and
 * upstream does not try — its `Cursor<T>` is the same claim written in a
 * `JSG_TS_OVERRIDE`. Confined to these two functions so the claim is one place
 * rather than sprinkled through the cursor.
 */
function asRow<T extends SqlRow>(row: SqlRow): T {
  return row as T;
}

function asRawRow<U extends SqlStorageValue[]>(values: SqlStorageValue[]): U {
  return values as U;
}
