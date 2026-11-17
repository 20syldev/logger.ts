import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
    LEVEL_PRIORITY,
    LOG_LEVELS,
    createEventBus,
    createLogger,
    defaultColors,
    defaultIcons,
    resolveTheme,
    themes,
} from "../dist/logger.js";
import { capture, strip } from "./capture.mjs";

const FIXED = { timeFormat: () => "12:00:00" };

describe("console themes", () => {
    test("colored theme paints every field", () => {
        const logger = createLogger({ ...FIXED, theme: "colored" });
        const [line] = capture(() =>
            logger.log({ method: "GET", url: "/api/users", status: 200, duration: "45ms" }),
        );

        assert.equal(
            line,
            "\x1b[90m12:00:00\x1b[0m \x1b[36mGET\x1b[0m \x1b[37m/api/users\x1b[0m " +
                "\x1b[32m200\x1b[0m \x1b[90m45ms\x1b[0m",
        );
    });

    test("colored theme colors the status by class", () => {
        const logger = createLogger({ ...FIXED, theme: "colored" });
        const lines = capture(() => {
            logger.log({ method: "POST", url: "/a", status: 301 });
            logger.log({ method: "POST", url: "/a", status: 404 });
            logger.log({ method: "POST", url: "/a", status: 500 });
        });

        assert.ok(lines[0].includes("\x1b[34m301\x1b[0m"));
        assert.ok(lines[1].includes("\x1b[33m404\x1b[0m"));
        assert.ok(lines[2].includes("\x1b[31m500\x1b[0m"));
    });

    test("detailed theme prints the icon and the level when the entry has one", () => {
        const logger = createLogger({ ...FIXED, theme: "detailed" });
        const lines = capture(() => {
            logger.log({ method: "GET", url: "/health", status: 200, duration: "1ms" });
            logger.log({ method: "PUT", url: "/api/config", status: 500, duration: "340ms" });
        });

        assert.deepEqual(lines.map(strip), [
            "12:00:00 \u2713 GET /health \u2192 200 1ms",
            "12:00:00 \u2717 PUT /api/config \u2192 500 340ms",
        ]);
    });

    test("minimal and plain themes print without any color", () => {
        const minimal = createLogger({ ...FIXED, theme: "minimal" });
        const plain = createLogger({ ...FIXED, theme: "plain" });

        assert.deepEqual(
            capture(() => minimal.log({ method: "GET", url: "/", status: 200 })),
            ["200 GET /"],
        );
        assert.deepEqual(
            capture(() =>
                plain.log({ method: "PATCH", url: "/api/item/3", status: 200, duration: "88ms" }),
            ),
            ["12:00:00 PATCH /api/item/3 200 88ms"],
        );
    });

    test("custom theme overrides the format and the icons", () => {
        const logger = createLogger({
            ...FIXED,
            theme: {
                format: "{icon} [{method}] {url} -> {status}",
                icons: { success: "OK", clientError: "WARN", serverError: "ERR" },
            },
        });
        const lines = capture(() => {
            logger.log({ method: "GET", url: "/custom", status: 200 });
            logger.log({ method: "GET", url: "/fail", status: 500 });
        });

        assert.deepEqual(lines.map(strip), ["OK [GET] /custom -> 200", "ERR [GET] /fail -> 500"]);
    });

    test("console false stays silent but still stores", () => {
        const logger = createLogger({ console: false });
        const lines = capture(() => logger.log({ method: "GET", url: "/silent", status: 200 }));

        assert.deepEqual(lines, []);
        assert.equal(logger.entries().length, 1);
    });

    test("theme false stays silent", () => {
        const logger = createLogger({ theme: false });

        assert.deepEqual(
            capture(() => logger.log({ url: "/" })),
            [],
        );
    });

    test("print writes an entry on demand", () => {
        const logger = createLogger({ ...FIXED, console: false, theme: "detailed" });
        const entry = logger.log({ method: "GET", url: "/manual", status: 301, duration: "5ms" });
        const lines = capture(() => logger.print(entry));

        assert.deepEqual(lines.map(strip), ["12:00:00 \u21bb GET /manual \u2192 301 5ms"]);
    });
});

describe("time formats", () => {
    const stamp = Date.UTC(2026, 0, 2, 3, 4, 5);

    /**
     * Renders one entry stamped at a known instant.
     *
     * @param timeFormat - The time format under test
     * @returns The rendered line without its colors
     */
    const render = (timeFormat) => {
        const logger = createLogger({ timeFormat, theme: "plain" });
        const [line] = capture(() => logger.log({ timestamp: stamp, url: "/t" }));
        return strip(line);
    };

    test("iso", () => assert.equal(render("iso"), "2026-01-02T03:04:05.000Z /t"));
    test("utc", () => assert.equal(render("utc"), "Fri, 02 Jan 2026 03:04:05 GMT /t"));
    test("function", () =>
        assert.equal(
            render((d) => `y${d.getUTCFullYear()}`),
            "y2026 /t",
        ));

    test("time, date and datetime use the local clock", () => {
        const d = new Date(stamp);
        const pad = (n) => String(n).padStart(2, "0");
        const date = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
        const time = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;

        assert.equal(render("date"), `${date} /t`);
        assert.equal(render("time"), `${time} /t`);
        assert.equal(render("datetime"), `${date} ${time} /t`);
        assert.equal(render("locale"), `${d.toLocaleString()} /t`);
    });
});

describe("entries", () => {
    test("sorts by timestamp in the requested order", () => {
        const asc = createLogger({ console: false });
        const desc = createLogger({ order: "desc", console: false });

        for (const logger of [asc, desc]) {
            logger.log({ timestamp: 1000, msg: "first" });
            logger.log({ timestamp: 3000, msg: "third" });
            logger.log({ timestamp: 2000, msg: "second" });
        }

        assert.deepEqual(
            asc.entries().map((e) => e.msg),
            ["first", "second", "third"],
        );
        assert.deepEqual(
            desc.entries().map((e) => e.msg),
            ["third", "second", "first"],
        );
    });

    test("adds a timestamp only when the entry has none", () => {
        const logger = createLogger({ console: false });
        const stamped = logger.log({ msg: "auto" });
        const given = logger.log({ time: 5, msg: "given" });

        assert.equal(typeof stamped.timestamp, "number");
        assert.equal(given.timestamp, undefined);
    });

    test("a returned copy does not alias the buffer order", () => {
        const logger = createLogger({ console: false });
        logger.log({ timestamp: 1, msg: "a" });
        logger.log({ timestamp: 2, msg: "b" });
        logger.entries().reverse();

        assert.deepEqual(
            logger.entries().map((e) => e.msg),
            ["a", "b"],
        );
    });

    test("evicts the oldest entries first past maxEntries", () => {
        const logger = createLogger({ maxEntries: 3, console: false });

        for (let i = 0; i < 10; i++) logger.log({ timestamp: i, i });

        assert.deepEqual(
            logger.entries().map((e) => e.i),
            [7, 8, 9],
        );
    });

    test("drops entries older than maxAge", () => {
        const logger = createLogger({ maxAge: 1, console: false });
        logger.log({ timestamp: Date.now() - 2000, msg: "old" });
        logger.log({ timestamp: Date.now(), msg: "fresh" });

        assert.deepEqual(
            logger.entries().map((e) => e.msg),
            ["fresh"],
        );
    });

    test("clear empties the buffer and emits clear", () => {
        const logger = createLogger({ console: false });
        let cleared = 0;
        logger.on("clear", () => cleared++);
        logger.log({ a: 1 });
        logger.clear();

        assert.equal(logger.entries().length, 0);
        assert.equal(cleared, 1);
    });
});

describe("groups", () => {
    test("tag entries with their group and print it", () => {
        const logger = createLogger({ ...FIXED, theme: "detailed" });
        const auth = logger.group("auth");
        const db = logger.group("db");
        const lines = capture(() => {
            auth.log({ method: "POST", url: "/login", status: 200, duration: "50ms" });
            db.log({ method: "GET", url: "/query", status: 200, duration: "3ms" });
        });

        assert.deepEqual(
            logger.entries().map((e) => e._group),
            ["auth", "db"],
        );
        assert.equal(strip(lines[0]), "[auth] 12:00:00 \u2713 POST /login \u2192 200 50ms");
        assert.equal(strip(lines[1]), "[db] 12:00:00 \u2713 GET /query \u2192 200 3ms");
    });
});

describe("events", () => {
    test("emit log with the stored entry", () => {
        const logger = createLogger({ console: false });
        const seen = [];
        logger.on("log", (entry) => seen.push(entry));
        const stored = logger.log({ test: true });

        assert.deepEqual(seen, [stored]);
    });

    test("off removes a listener", () => {
        const logger = createLogger({ console: false });
        let calls = 0;
        const callback = () => calls++;
        logger.on("log", callback);
        logger.log({ a: 1 });
        logger.off("log", callback);
        logger.log({ a: 2 });

        assert.equal(calls, 1);
    });

    test("standalone bus delivers data and honors off", () => {
        const bus = createEventBus();
        let data = null;
        const callback = (value) => (data = value);
        bus.on("log", callback);
        bus.emit("log", { msg: "from bus" });
        bus.off("log", callback);
        bus.emit("log", { msg: "ignored" });

        assert.deepEqual(data, { msg: "from bus" });
    });
});

describe("themes", () => {
    test("expose the presets and their defaults", () => {
        assert.deepEqual(Object.keys(themes), ["minimal", "colored", "detailed", "plain"]);
        assert.equal(themes.colored.format, "{time} {method} {url} {status} {duration}");
        assert.ok(defaultColors.timestamp);
        assert.ok(defaultIcons.success);
    });

    test("resolveTheme resolves a preset, a custom config and false", () => {
        assert.equal(resolveTheme("detailed").format, themes.detailed.format);
        assert.equal(resolveTheme("unknown").format, themes.colored.format);
        assert.equal(resolveTheme(false), null);
        assert.equal(resolveTheme(undefined), null);

        const custom = resolveTheme({ format: "{method} {url}", colors: { method: "\x1b[35m" } });

        assert.equal(custom.format, "{method} {url}");
        assert.equal(custom.colors.method, "\x1b[35m");
        assert.equal(custom.colors.url, defaultColors.url);
    });
});

describe("log levels", () => {
    test("expose the levels in priority order", () => {
        assert.deepEqual([...LOG_LEVELS], ["debug", "info", "warn", "error"]);
        assert.ok(LEVEL_PRIORITY.debug < LEVEL_PRIORITY.error);
    });

    test("level methods tag the entry", () => {
        const logger = createLogger({ console: false });
        logger.debug({ a: 1 });
        logger.info({ a: 2 });
        logger.warn({ a: 3 });
        logger.error({ a: 4 });

        assert.deepEqual(
            logger.entries().map((e) => e.level),
            ["debug", "info", "warn", "error"],
        );
    });

    test("the minimum level drops what is less severe", () => {
        const logger = createLogger({ level: "warn", console: false });

        assert.equal(logger.debug({ url: "/debug" }), null);
        assert.equal(logger.info({ url: "/info" }), null);
        assert.notEqual(logger.warn({ url: "/warn" }), null);
        assert.notEqual(logger.error({ url: "/error" }), null);
        assert.equal(logger.entries().length, 2);
    });

    test("an entry without a level counts as info", () => {
        const info = createLogger({ level: "info", console: false });
        const warn = createLogger({ level: "warn", console: false });

        assert.notEqual(info.log({ url: "/old-style" }), null);
        assert.equal(warn.log({ msg: "x" }), null);
    });

    test("groups honor the minimum level", () => {
        const logger = createLogger({ level: "info", console: false });
        const auth = logger.group("auth");
        const db = logger.group("db");
        auth.debug({ message: "Token parsed" });
        auth.info({ url: "/login" });
        auth.error({ url: "/login" });
        db.warn({ url: "/query" });

        assert.equal(logger.entries().length, 3);
    });
});

describe("request", () => {
    test("logs the method, url and status of Node objects", () => {
        const logger = createLogger({ console: false });
        const entry = logger.request(
            { method: "GET", url: "/x?y=1" },
            { statusCode: 201 },
            { duration: "2ms" },
        );

        assert.equal(entry.method, "GET");
        assert.equal(entry.url, "/x?y=1");
        assert.equal(entry.status, 201);
        assert.equal(entry.duration, "2ms");
    });
});
