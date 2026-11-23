import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { createLogger } from "../dist/logger.js";
import { capture, strip } from "./capture.mjs";

/**
 * Strips query string values from a URL, keeping the parameter names.
 *
 * @param url - The URL to mask
 * @returns The URL without its query string values
 */
const redactQuery = (url) => {
    const [path, query] = url.split("?");
    if (!query) return path;
    return `${path}?${query
        .split("&")
        .map((pair) => pair.split("=")[0])
        .join("&")}`;
};

/**
 * Masks the url of an entry, as an API would.
 *
 * @param entry - The entry to mask
 * @returns A copy of the entry with a masked url
 */
const maskUrl = (entry) => ({ ...entry, url: redactQuery(String(entry.url)) });

const FIXED = { timeFormat: () => "12:00:00", theme: "plain" };

describe("redact", () => {
    test("masks the entry before it is stored, printed and emitted", () => {
        const logger = createLogger({ ...FIXED, redact: maskUrl });
        const seen = [];
        logger.on("log", (entry) => seen.push(entry));
        const lines = capture(() => {
            logger.info({ method: "GET", url: "/encode?text=secret&card=4242", status: 200 });
        });
        const returned = logger.entries()[0];

        assert.deepEqual(lines, ["12:00:00 GET /encode?text&card 200"]);
        assert.equal(returned.url, "/encode?text&card");
        assert.equal(seen[0].url, "/encode?text&card");
        assert.equal(JSON.stringify(logger.entries()).includes("secret"), false);
    });

    test("masks the entry that log returns", () => {
        const logger = createLogger({ console: false, redact: maskUrl });

        assert.equal(logger.log({ url: "/a?b=c" }).url, "/a?b");
    });

    test("masks the entries of a group and of a request", () => {
        const logger = createLogger({ console: false, redact: maskUrl });
        logger.group("auth").warn({ url: "/login?pw=1" });
        logger.request({ method: "GET", url: "/r?token=2" }, { statusCode: 200 });

        assert.deepEqual(
            logger.entries().map((entry) => entry.url),
            ["/login?pw", "/r?token"],
        );
    });

    test("masks an entry given to print, for the logger and for a group", () => {
        const logger = createLogger({ ...FIXED, redact: maskUrl });
        const lines = capture(() => {
            logger.print({ timestamp: 1, url: "/a?secret=1" });
            logger.group("g").print({ timestamp: 1, url: "/b?secret=2" });
        });

        assert.deepEqual(lines, ["12:00:00 /a?secret", "[g] 12:00:00 /b?secret"]);
    });

    test("does not run for an entry the level drops", () => {
        let calls = 0;
        const logger = createLogger({
            console: false,
            level: "warn",
            redact: (entry) => {
                calls++;
                return entry;
            },
        });
        logger.debug({ url: "/a" });
        logger.info({ url: "/b" });
        logger.error({ url: "/c" });

        assert.equal(calls, 1);
    });

    test("sees the level, the timestamp and the group", () => {
        let seen = null;
        const logger = createLogger({
            console: false,
            redact: (entry) => {
                seen = { ...entry };
                return entry;
            },
        });
        logger.group("auth").error({ url: "/x" });

        assert.equal(seen.level, "error");
        assert.equal(seen._group, "auth");
        assert.equal(typeof seen.timestamp, "number");
    });

    test("can change the entry it was given without touching the caller's object", () => {
        const logger = createLogger({
            console: false,
            redact: (entry) => {
                entry.url = "[masked]";
                delete entry.token;
                return entry;
            },
        });
        const input = { url: "/a", token: "t" };
        logger.log(input);

        assert.deepEqual(input, { url: "/a", token: "t" });
        assert.equal(logger.entries()[0].url, "[masked]");
        assert.equal("token" in logger.entries()[0], false);
    });

    test("drops the entry when it returns null", () => {
        const logger = createLogger({
            ...FIXED,
            redact: (entry) => (entry.url === "/health" ? null : entry),
        });
        let emitted = 0;
        logger.on("log", () => emitted++);
        const lines = capture(() => {
            assert.equal(logger.log({ url: "/health" }), null);
            assert.notEqual(logger.log({ url: "/api" }), null);
        });

        assert.equal(logger.entries().length, 1);
        assert.equal(emitted, 1);
        assert.deepEqual(lines, ["12:00:00 /api"]);
    });

    test("does not print an entry given to print when it returns null", () => {
        const logger = createLogger({ ...FIXED, redact: () => null });

        assert.deepEqual(
            capture(() => logger.print({ url: "/a" })),
            [],
        );
    });

    test("refuses a result that is not an entry, and keeps the entry out", () => {
        for (const bad of [undefined, 5, "text", true, [1]]) {
            const logger = createLogger({ ...FIXED, redact: () => bad });
            let emitted = 0;
            logger.on("log", () => emitted++);
            const lines = capture(() => {
                assert.throws(() => logger.log({ url: "/a" }), TypeError, String(bad));
            });

            assert.equal(logger.entries().length, 0);
            assert.equal(emitted, 0);
            assert.deepEqual(lines, []);
        }
    });

    test("lets an error of the function through, and keeps the entry out", () => {
        const logger = createLogger({
            ...FIXED,
            redact: () => {
                throw new Error("boom");
            },
        });
        const lines = capture(() => {
            assert.throws(() => logger.log({ url: "/a" }), /boom/);
        });

        assert.equal(logger.entries().length, 0);
        assert.deepEqual(lines, []);
    });

    test("refuses an option that is not a function", () => {
        for (const bad of ["x", 5, {}, null]) {
            assert.throws(() => createLogger({ redact: bad }), /redact must be a function/);
        }
    });

    test("escapes what the function returns", () => {
        const logger = createLogger({
            ...FIXED,
            redact: (entry) => ({ ...entry, url: decodeURIComponent(entry.url) }),
        });
        const lines = capture(() => logger.log({ url: "/a%0A%1B%5B31m%7Burl%7D" }));

        assert.deepEqual(lines, ["12:00:00 /a\\n\\x1b[31m{url}"]);
        assert.equal(logger.entries()[0].url, "/a\\n\\x1b[31m{url}");
    });

    test("escapes a key that the function adds", () => {
        const logger = createLogger({
            console: false,
            redact: (entry) => ({ ...entry, ["k\n"]: "v\n" }),
        });
        logger.log({ url: "/a" });

        assert.equal(logger.entries()[0]["k\\n"], "v\\n");
    });

    test("stamps an entry whose timestamp the function removed", () => {
        const logger = createLogger({
            console: false,
            maxAge: 60,
            redact: (entry) => {
                const rest = { ...entry };
                delete rest.timestamp;
                return rest;
            },
        });
        logger.log({ url: "/a" });

        assert.equal(logger.entries().length, 1);
        assert.equal(typeof logger.entries()[0].timestamp, "number");
    });

    test("does not change how entries are stored without it", () => {
        const logger = createLogger({ ...FIXED });
        const lines = capture(() => logger.log({ url: "/a?b=c" }));

        assert.deepEqual(lines.map(strip), ["12:00:00 /a?b=c"]);
    });
});

describe("redact on a group", () => {
    test("keeps the group prefix when the returned entry drops it", () => {
        const logger = createLogger({ ...FIXED, redact: (entry) => ({ url: entry.url }) });
        const lines = capture(() => logger.group("auth").log({ url: "/a" }));

        assert.equal(strip(lines[0]).startsWith("[auth]"), true);
    });
});
