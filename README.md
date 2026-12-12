# @20syldev/logger.ts

A minimalist **Node.js** module to generate, format, and serve structured logs as JSON.

## Installation

```console
npm install @20syldev/logger.ts
```

## Usage

### Import

```js
import { createLogger } from "@20syldev/logger.ts";
```

### Create a logger

```js
const logger = createLogger({
    maxEntries: 500,
    order: "desc",
    theme: "detailed",
});
```

### Log entries

```js
logger.log({
    method: "GET",
    url: "/api/users",
    status: 200,
    duration: "45ms",
});
```

### Log levels

Each entry carries a level: `debug`, `info`, `warn` or `error`. Use the dedicated
methods, or set `level` on the entry yourself.

```js
logger.debug({ method: "GET", url: "/debug/query", status: 200 });
logger.info({ method: "GET", url: "/api/users", status: 200 });
logger.warn({ method: "POST", url: "/api/upload", status: 413 });
logger.error({ method: "DELETE", url: "/api/data", status: 500 });
```

Set a minimum level to drop anything less severe. Entries logged through `.log()`
without an explicit `level` count as `info`.

```js
const logger = createLogger({ level: "warn" });

logger.info({ url: "/noisy" }); // → null, not stored
logger.error({ url: "/boom" }); // → stored
```

The `detailed` theme prints the level; any custom theme can use the `{level}`
placeholder, coloured through `levelDebug`, `levelInfo`, `levelWarn` and `levelError`.

### Read the entries

```js
logger.entries(); // Every entry, sorted and without the expired ones
logger.entries({ level: "warn" }); // `warn` and `error`
logger.entries({ since: Date.now() - 60_000 }); // The last minute
logger.entries({ level: "info", since: new Date("2026-01-01"), limit: 20 });

logger.size; // How many entries are stored, without copying them
```

- `level` is a minimum, as for the `level` option of the logger
- `since` is a time in milliseconds or a `Date`, and keeps the entries stamped at that time or later
- `limit` keeps the first entries of the sorted result, so use `order: "desc"` to get the latest ones
- A value that makes no sense throws a `RangeError`

`size` follows the same rules as `entries()`: an entry that expired is not counted.

### Values are data

An entry comes from the outside, a URL or a header for instance, so the logger never lets a
value act on its own. Whatever the value holds, it can neither add a line, nor paint the
terminal, nor reach into the theme.

- Control characters are escaped: a line break becomes `\n`, and an ANSI escape sequence becomes
  `\x1b[31m`, in the console and in the stored entries, for the values and for the keys
- The `{placeholder}` of a theme are filled in a single pass, and a value is never read again: a
  `url` that holds `{level}` prints `{level}`
- The stored entries are plain data, copied from the entry the way `JSON.stringify` reads it: an
  object with a `toJSON` (a `URL`, a `Buffer`) is stored as what it returns, an object with only a
  `toString` (an `Error`) as its string, a function as `"[function]"`, a `bigint` as a string, and
  typed arrays as a size such as `"[Uint8Array 2 bytes]"`
- A loop becomes `"[circular]"`, a nesting past 128 levels becomes `"[too deep]"`, and a value that
  cannot be read, a throwing getter for instance, becomes `"[unreadable]"`: logging never throws
- A level is only looked up in the four levels, so a `level` such as `"constructor"` counts as `info`

The tag characters, the invisible formatting characters and the bidirectional controls are
escaped too, while text, emoji and joiners are left alone.

Backslashes are left as they are, and so are braces: only the characters that a terminal or a
log reader would act on are changed. The stored entries are the ones that `log()` returns, that
`entries()` returns and that the `log` event gives, so leave their `timestamp` alone.

### Redact an entry

`redact` is called with each entry, before it is stored, printed and emitted. Return the entry
to keep, or `null` to drop it.

```js
const logger = createLogger({
    redact: (entry) => ({ ...entry, url: redactQuery(String(entry.url)) }),
});
```

- It is also applied to what `print()` shows
- It does not run for an entry that the minimum level drops
- Whatever it returns is escaped afterwards, so it can decode a value without risk
- It sees the `timestamp` and the `_group`, and it may change the entry it was given
- Mutate the top level only, and return a new object for a nested value, which the caller still owns
- A result that is neither an entry nor `null` throws a `TypeError`, and so does an error of the
  function: the entry is then neither stored nor printed

### Clock

```js
let time = 0;
const logger = createLogger({ maxAge: 10, now: () => time });
```

`now` gives the time in milliseconds, for the timestamp of the entries and for `maxAge`, and it
defaults to `Date.now` read at each call. The logger starts no timer: the expired entries leave
before each insert and when you read, with `entries()`, `size` or the server, and an entry that is
already expired when you log it is printed and emitted but not stored.

### Log from Node.js request/response

```js
import http from "node:http";

const logger = createLogger();

http.createServer((req, res) => {
    const start = Date.now();
    res.end("OK");
    logger.request(req, res, { duration: `${Date.now() - start}ms` });
}).listen(8080);
```

### Serve logs as JSON API

```js
import { createLogger } from "@20syldev/logger.ts";
import { serve } from "@20syldev/logger.ts/serve";

const logger = createLogger();

serve(logger, 3000);
// → http://127.0.0.1:3000 returns JSON array of logs
```

The server lives in its own entry, so that `@20syldev/logger.ts` never loads `node:http`.
`logger.serve(3000)` still works and does the same: it gets `node:http` only when it is called.

A request target that is not a URL gets a `400`.

Query parameters for ordering and filtering:

```
GET /?order=desc&sort=timestamp
GET /?limit=50&status=200&method=GET
GET /?_group=auth
GET /?level=warn
```

`level` is a minimum, not an exact match: `?level=warn` returns `warn` and `error`
entries.

### Health check

```
GET /health → { "ok": true, "count": 42 }
```

### Groups

```js
const auth = logger.group("auth");
auth.log({ method: "POST", url: "/login", status: 200 });
// Console: [auth] 12:34:56 ✓ POST /login → 200
// Entry includes _group: "auth"
```

### Events

```js
logger.on("log", (entry) => {
    if (entry.status >= 500) sendAlert(entry);
});

logger.on("clear", () => console.log("Logs cleared"));
```

### Console themes

Built-in themes: `minimal`, `colored` (default), `detailed`, `plain`.

```js
// Use a preset
const logger = createLogger({ theme: "detailed" });

// Custom theme
const logger = createLogger({
    theme: {
        format: "{time} {icon} {method} {url} → {status} ({duration})",
        colors: {
            timestamp: "\x1b[90m",
            method: "\x1b[36m",
            status2xx: "\x1b[32m",
            status5xx: "\x1b[31m",
        },
        icons: {
            success: "✓",
            serverError: "✗",
        },
    },
});

// Disable console output
const logger = createLogger({ console: false });

// Manual print
logger.print(entry);
```

## Details

### `createLogger(options)`

Creates a logger instance with the following options:

| Option       | Default       | Description                                                                                                   |
| ------------ | ------------- | ------------------------------------------------------------------------------------------------------------- |
| `maxEntries` | `1000`        | Maximum logs in memory (FIFO eviction, a number of `0` or `NaN` sets no limit as in 1.0.2)                    |
| `cors`       | `"*"`         | CORS origin header for `serve()`                                                                              |
| `order`      | `"asc"`       | Default sort order (`"asc"` or `"desc"`)                                                                      |
| `sort`       | `"timestamp"` | Default sort field                                                                                            |
| `console`    | `true`        | Auto-print to console on each `.log()`                                                                        |
| `theme`      | `"colored"`   | Theme preset name, custom theme object, or `false` to disable                                                 |
| `maxAge`     | `null`        | TTL in seconds (auto-removes old entries)                                                                     |
| `level`      | `"debug"`     | Minimum level to store (`"debug"`, `"info"`, `"warn"`, `"error"`)                                             |
| `timeFormat` | `"time"`      | Timestamp format: `"time"`, `"iso"`, `"locale"`, `"date"`, `"datetime"`, `"utc"`, or `(date: Date) => string` |
| `redact`     | none          | `(entry) => entry \| null`, applied before storing and printing, `null` drops the entry                       |
| `now`        | `Date.now`    | `() => number`, the clock for timestamps and `maxAge`                                                         |

### Methods

| Method                                                              | Description                                                                             |
| ------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `.log(entry)`                                                       | Adds a structured entry. Auto-adds `timestamp` if missing. Returns the entry or `null`. |
| `.debug(entry)` / `.info(entry)` / `.warn(entry)` / `.error(entry)` | Same as `.log()`, tagged with the matching level.                                       |
| `.request(req, res, extras)`                                        | Logs from Node.js HTTP objects. Returns the entry or `null`.                            |
| `.print(entry)`                                                     | Manually prints an entry to console.                                                    |
| `.entries(options)`                                                 | Returns stored logs (sorted, TTL-filtered), filtered by `level`, `since` and `limit`.   |
| `.size`                                                             | Number of stored logs, without a copy.                                                  |
| `.clear()`                                                          | Removes all stored logs.                                                                |
| `.serve(port)`                                                      | Starts an HTTP server serving logs as JSON (same as `serve(logger, port)`).             |
| `.group(name)`                                                      | Creates a sub-logger with a namespace.                                                  |
| `.on(event, cb)`                                                    | Listens to events (`"log"`, `"clear"`).                                                 |
| `.off(event, cb)`                                                   | Removes an event listener.                                                              |

### Public exports

Beyond `createLogger`, the module exposes utilities and types for advanced usage:

```js
import {
    createLogger,
    // Theme utilities
    themes, // Record of built-in theme presets
    resolveTheme, // Resolve a theme name or config into a Theme object
    defaultColors, // Default ANSI color palette
    defaultIcons, // Default status icons
    getLevelColor, // Resolve the ANSI color for a log level
    // Levels
    LOG_LEVELS, // Tuple of level names, least to most severe
    LEVEL_PRIORITY, // Record mapping each level to its numeric priority
    // Event bus
    createEventBus, // Standalone event emitter (used internally)
} from "@20syldev/logger.ts";

// HTTP server, in its own entry
import { serve } from "@20syldev/logger.ts/serve";
```

The `serve` entry needs `moduleResolution` set to `node16`, `nodenext` or `bundler` in TypeScript.

**TypeScript types:**

```ts
import type {
    LogEntry,
    LogLevel,
    Logger,
    SubLogger,
    LoggerOptions,
    EntriesOptions,
    Theme,
    CustomTheme,
    ThemeColors,
    ThemeIcons,
    TimeFormat,
    LoggerEvent,
    EventCallback,
    EventBus,
    ServeContext,
} from "@20syldev/logger.ts";
```

## Scripts

```console
npm run check   # Types, lint and format
npm test        # Build, then run the tests with node --test
```

The tests run on the built files, and the clock is given by the test, so they do not depend on
the time.
