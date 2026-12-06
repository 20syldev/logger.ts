import type http from "node:http";
import type {
    LogEntry,
    EntriesOptions,
    LoggerOptions,
    Logger,
    SubLogger,
    TimeFormat,
    Theme,
} from "./types.js";
import { LOG_LEVELS, priorityOf } from "./levels.js";
import { createBuffer, toCapacity } from "./buffer.js";
import { getTimestampValue, hasTimestamp } from "./timestamp.js";
import { copyEntry, escapeText, sanitizeEntry, toText } from "./sanitize.js";
import { resolveTheme, formatEntry } from "./themes.js";
import { sortLogs } from "./filters.js";
import { createEventBus } from "./events.js";
import { setContext } from "./context.js";
import { createServer } from "./server.js";
import type { ServeContext } from "./server.js";

/**
 * Creates a new logger instance with the given options.
 *
 * @param options - Configuration for max entries, theme, TTL, CORS, etc
 * @returns A fully configured {@link Logger} instance
 */
export function createLogger(options: LoggerOptions = {}): Logger {
    const maxEntries = toCapacity(options.maxEntries, 1000);
    const cors = options.cors ?? "*";
    const defaultOrder = options.order ?? "asc";
    const defaultSort = options.sort ?? "timestamp";
    const consolePrint = options.console ?? true;
    const maxAge = options.maxAge ?? null;
    const minPriority = priorityOf(options.level ?? "debug") ?? 0;
    const theme: Theme | null = resolveTheme(options.theme ?? "colored");
    const timeFormat: TimeFormat = options.timeFormat ?? "time";
    const redact = options.redact;
    const now = options.now ?? (() => Date.now());

    if (redact !== undefined && typeof redact !== "function") {
        throw new TypeError("redact must be a function");
    }

    if (typeof now !== "function") {
        throw new TypeError("now must be a function");
    }

    const buffer = createBuffer<LogEntry>(maxEntries);
    const { on, off, emit } = createEventBus();

    let ordered = true;
    let lastStamp = -Infinity;
    let minStamp = Infinity;

    // ── TTL cleanup ──

    function reset(): void {
        ordered = true;
        lastStamp = -Infinity;
        minStamp = Infinity;
    }

    function track(stamp: number): void {
        if (stamp < lastStamp) ordered = false;
        if (stamp < minStamp) minStamp = stamp;
        lastStamp = stamp;
    }

    function cleanup(time: number = now()): void {
        if (!maxAge || buffer.size === 0) return;

        const cutoff = time - maxAge * 1000;

        if (ordered) {
            while (buffer.size > 0 && getTimestampValue(buffer.at(0)) < cutoff) buffer.shift();
            return;
        }

        if (minStamp >= cutoff) return;

        buffer.retain((entry) => getTimestampValue(entry) >= cutoff);
        reset();

        for (let i = 0; i < buffer.size; i++) track(getTimestampValue(buffer.at(i)));
    }

    // ── Core ──

    function applyRedact(entry: LogEntry): LogEntry | null {
        if (!redact) return entry;

        const result = redact(entry);
        if (result === null) return null;

        if (!result || typeof result !== "object" || Array.isArray(result)) {
            throw new TypeError("redact must return an entry or null");
        }

        return result;
    }

    function write(entry: LogEntry, groupName?: string): void {
        if (theme) {
            process.stdout.write(formatEntry(entry, theme, groupName, timeFormat) + "\n");
        }
    }

    function log(entry: LogEntry, groupName?: string): LogEntry | null {
        if (!entry || typeof entry !== "object") return null;

        const copy = copyEntry(entry);

        const entryLevel = typeof copy.level === "string" ? copy.level : "info";
        if ((priorityOf(entryLevel) ?? 1) < minPriority) return null;

        const base: LogEntry = hasTimestamp(copy) ? copy : { timestamp: now(), ...copy };

        if (groupName) base._group = groupName;

        const redacted = applyRedact(base);
        if (!redacted) return null;

        const clean = sanitizeEntry(redacted);
        const record = hasTimestamp(clean) ? clean : { timestamp: now(), ...clean };

        const time = maxAge ? now() : 0;
        const stamp = getTimestampValue(record);

        cleanup(time);

        if (!maxAge || stamp >= time - maxAge * 1000) {
            if (buffer.size === 0) reset();
            track(stamp);
            buffer.push(record);
        }

        if (consolePrint) {
            write(record, groupName ? toText(record._group ?? groupName) : undefined);
        }

        emit("log", record);
        return record;
    }

    function debug(entry: LogEntry, groupName?: string): LogEntry | null {
        return log({ level: "debug", ...copyEntry(entry) }, groupName);
    }

    function info(entry: LogEntry, groupName?: string): LogEntry | null {
        return log({ level: "info", ...copyEntry(entry) }, groupName);
    }

    function warn(entry: LogEntry, groupName?: string): LogEntry | null {
        return log({ level: "warn", ...copyEntry(entry) }, groupName);
    }

    function error(entry: LogEntry, groupName?: string): LogEntry | null {
        return log({ level: "error", ...copyEntry(entry) }, groupName);
    }

    function request(
        req: http.IncomingMessage,
        res: http.ServerResponse,
        extras: LogEntry = {},
    ): LogEntry | null {
        return log({
            method: req.method,
            url: req.url,
            status: res.statusCode,
            ...extras,
        });
    }

    function print(entry: LogEntry, groupName?: string): void {
        if (!theme || !entry || typeof entry !== "object") return;

        const shown = applyRedact(copyEntry(entry));
        if (!shown) return;

        write(shown, groupName ?? (shown._group as string | undefined));
    }

    function entries(query: EntriesOptions = {}): LogEntry[] {
        const { level, limit, since } = query ?? {};
        const minPriority = level === undefined ? undefined : priorityOf(level);
        const from = since instanceof Date ? since.getTime() : since;

        if (level !== undefined && minPriority === undefined) {
            throw new RangeError(`level must be one of ${LOG_LEVELS.join(", ")}`);
        }

        if (limit !== undefined && (!Number.isInteger(limit) || limit < 1)) {
            throw new RangeError("limit must be an integer of 1 or more");
        }

        if (from !== undefined && !Number.isFinite(from)) {
            throw new RangeError("since must be a date or a finite number of milliseconds");
        }

        cleanup();

        const keep =
            minPriority === undefined && from === undefined
                ? undefined
                : (entry: LogEntry): boolean =>
                      (minPriority === undefined ||
                          (priorityOf(entry.level) ?? 1) >= minPriority) &&
                      (from === undefined || getTimestampValue(entry) >= from);

        const sorted = sortLogs(buffer.toArray(keep), defaultSort, defaultOrder);
        return limit === undefined ? sorted : sorted.slice(0, limit);
    }

    function clear(): void {
        buffer.clear();
        reset();
        emit("clear");
    }

    // ── Groups ──

    function group(name: string): SubLogger {
        const label = escapeText(toText(name));

        return {
            log: (entry: LogEntry) => log(entry, label),
            debug: (entry: LogEntry) => debug(entry, label),
            info: (entry: LogEntry) => info(entry, label),
            warn: (entry: LogEntry) => warn(entry, label),
            error: (entry: LogEntry) => error(entry, label),
            request: (req: http.IncomingMessage, res: http.ServerResponse, extras: LogEntry = {}) =>
                log({ method: req.method, url: req.url, status: res.statusCode, ...extras }, label),
            print: (entry: LogEntry) => print(entry, label),
        };
    }

    // ── HTTP server ──

    const context: ServeContext = {
        getLogs: () => buffer.toArray(),
        cleanup,
        defaultSort,
        defaultOrder,
        cors,
    };

    function serve(port: number = 3000): http.Server {
        return createServer(context, port);
    }

    const logger: Logger = {
        log,
        debug,
        info,
        warn,
        error,
        request,
        print: (entry: LogEntry) => print(entry),
        entries,
        get size() {
            cleanup();
            return buffer.size;
        },
        clear,
        serve,
        group,
        on,
        off,
    };

    setContext(logger, context);
    return logger;
}
