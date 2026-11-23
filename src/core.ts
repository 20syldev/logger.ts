import http from "node:http";
import type { LogEntry, LoggerOptions, Logger, SubLogger, TimeFormat, Theme } from "./types.js";
import { priorityOf } from "./levels.js";
import { hasTimestamp } from "./timestamp.js";
import { sanitizeEntry, toText } from "./sanitize.js";
import { resolveTheme, formatEntry } from "./themes.js";
import { cleanByAge, sortLogs } from "./filters.js";
import { createEventBus } from "./events.js";
import { createServer } from "./server.js";

// ── Main export ──

/**
 * Creates a new logger instance with the given options.
 *
 * @param options - Configuration for max entries, theme, TTL, CORS, etc
 * @returns A fully configured {@link Logger} instance
 */
export function createLogger(options: LoggerOptions = {}): Logger {
    const maxEntries = options.maxEntries ?? 1000;
    const cors = options.cors ?? "*";
    const defaultOrder = options.order ?? "asc";
    const defaultSort = options.sort ?? "timestamp";
    const consolePrint = options.console ?? true;
    const maxAge = options.maxAge ?? null;
    const minPriority = priorityOf(options.level ?? "debug") ?? 0;
    const theme: Theme | null = resolveTheme(options.theme ?? "colored");
    const timeFormat: TimeFormat = options.timeFormat ?? "time";
    const redact = options.redact;

    if (redact !== undefined && typeof redact !== "function") {
        throw new TypeError("redact must be a function");
    }

    let logs: LogEntry[] = [];
    const { on, off, emit } = createEventBus();

    // ── TTL cleanup ──

    function cleanup(): void {
        if (maxAge) {
            logs = cleanByAge(logs, maxAge);
        }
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

        const entryLevel = typeof entry.level === "string" ? entry.level : "info";
        if ((priorityOf(entryLevel) ?? 1) < minPriority) return null;

        const base: LogEntry = hasTimestamp(entry)
            ? { ...entry }
            : { timestamp: Date.now(), ...entry };

        if (groupName) base._group = groupName;

        const redacted = applyRedact(base);
        if (!redacted) return null;

        const clean = sanitizeEntry(redacted);
        const record = hasTimestamp(clean) ? clean : { timestamp: Date.now(), ...clean };

        logs.push(record);
        cleanup();

        if (logs.length > maxEntries) {
            logs = logs.slice(-maxEntries);
        }

        if (consolePrint) {
            write(record, groupName ? toText(record._group ?? groupName) : undefined);
        }

        emit("log", record);
        return record;
    }

    function debug(entry: LogEntry, groupName?: string): LogEntry | null {
        return log({ level: "debug", ...entry }, groupName);
    }

    function info(entry: LogEntry, groupName?: string): LogEntry | null {
        return log({ level: "info", ...entry }, groupName);
    }

    function warn(entry: LogEntry, groupName?: string): LogEntry | null {
        return log({ level: "warn", ...entry }, groupName);
    }

    function error(entry: LogEntry, groupName?: string): LogEntry | null {
        return log({ level: "error", ...entry }, groupName);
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

        const shown = applyRedact({ ...entry });
        if (!shown) return;

        write(shown, groupName ?? (shown._group as string | undefined));
    }

    function entries(): LogEntry[] {
        cleanup();
        return sortLogs([...logs], defaultSort, defaultOrder);
    }

    function clear(): void {
        logs = [];
        emit("clear");
    }

    // ── Groups ──

    function group(name: string): SubLogger {
        return {
            log: (entry: LogEntry) => log(entry, name),
            debug: (entry: LogEntry) => debug(entry, name),
            info: (entry: LogEntry) => info(entry, name),
            warn: (entry: LogEntry) => warn(entry, name),
            error: (entry: LogEntry) => error(entry, name),
            request: (req: http.IncomingMessage, res: http.ServerResponse, extras: LogEntry = {}) =>
                log({ method: req.method, url: req.url, status: res.statusCode, ...extras }, name),
            print: (entry: LogEntry) => print(entry, name),
        };
    }

    // ── HTTP server ──

    function serve(port: number = 3000): http.Server {
        return createServer(
            {
                getLogs: () => [...logs],
                cleanup,
                defaultSort,
                defaultOrder,
                cors,
            },
            port,
        );
    }

    return {
        log,
        debug,
        info,
        warn,
        error,
        request,
        print: (entry: LogEntry) => print(entry),
        entries,
        clear,
        serve,
        group,
        on,
        off,
    };
}
