import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { createLogger } from "../dist/logger.js";

/**
 * Makes a logger that holds one entry per level, from 1000 ms to 4000 ms.
 *
 * @param options - Extra logger options
 * @returns The logger
 */
const filled = (options = {}) => {
    const logger = createLogger({ console: false, ...options });
    logger.debug({ timestamp: 1000, n: "debug" });
    logger.info({ timestamp: 2000, n: "info" });
    logger.warn({ timestamp: 3000, n: "warn" });
    logger.error({ timestamp: 4000, n: "error" });
    return logger;
};

/**
 * Lists the names of the entries that a read returned.
 *
 * @param entries - The entries
 * @returns The name of each entry, in order
 */
const names = (entries) => entries.map((entry) => entry.n);

describe("entries options", () => {
    test("return everything without options", () => {
        const logger = filled();
        const all = ["debug", "info", "warn", "error"];

        assert.deepEqual(names(logger.entries()), all);
        assert.deepEqual(names(logger.entries({})), all);
        assert.deepEqual(names(logger.entries(undefined)), all);
        assert.deepEqual(names(logger.entries(null)), all);
    });

    test("level is a minimum, not an exact match", () => {
        const logger = filled();

        assert.deepEqual(names(logger.entries({ level: "debug" })), [
            "debug",
            "info",
            "warn",
            "error",
        ]);
        assert.deepEqual(names(logger.entries({ level: "info" })), ["info", "warn", "error"]);
        assert.deepEqual(names(logger.entries({ level: "warn" })), ["warn", "error"]);
        assert.deepEqual(names(logger.entries({ level: "error" })), ["error"]);
    });

    test("level counts an entry without a level, or with an unknown one, as info", () => {
        const logger = createLogger({ console: false });
        logger.log({ timestamp: 1, n: "none" });
        logger.log({ timestamp: 2, n: "custom", level: "custom" });
        logger.log({ timestamp: 3, n: "number", level: 3 });
        logger.log({ timestamp: 4, n: "inherited", level: "constructor" });

        assert.deepEqual(names(logger.entries({ level: "info" })), [
            "none",
            "custom",
            "number",
            "inherited",
        ]);
        assert.deepEqual(names(logger.entries({ level: "warn" })), []);
    });

    test("limit keeps the first entries of the sorted result", () => {
        const asc = filled();
        const desc = filled({ order: "desc" });

        assert.deepEqual(names(asc.entries({ limit: 2 })), ["debug", "info"]);
        assert.deepEqual(names(desc.entries({ limit: 2 })), ["error", "warn"]);
        assert.deepEqual(names(asc.entries({ limit: 10 })).length, 4);
    });

    test("since is inclusive and takes a number or a date", () => {
        const logger = filled();

        assert.deepEqual(names(logger.entries({ since: 3000 })), ["warn", "error"]);
        assert.deepEqual(names(logger.entries({ since: 3001 })), ["error"]);
        assert.deepEqual(names(logger.entries({ since: new Date(2000) })), [
            "info",
            "warn",
            "error",
        ]);
        assert.deepEqual(names(logger.entries({ since: 5000 })), []);
        assert.deepEqual(names(logger.entries({ since: 0 })).length, 4);
    });

    test("since reads the timestamp of an entry, whatever the name and the type", () => {
        const logger = createLogger({ console: false });
        logger.log({ n: "iso", time: "1970-01-01T00:00:05.000Z" });
        logger.log({ n: "created", created_at: 6000 });
        logger.log({ n: "early", date: new Date(1000) });

        assert.deepEqual(names(logger.entries({ since: 5000, level: "info" })).sort(), [
            "created",
            "iso",
        ]);
    });

    test("combine the options", () => {
        const logger = filled();

        assert.deepEqual(names(logger.entries({ level: "info", since: 2500 })), ["warn", "error"]);
        assert.deepEqual(names(logger.entries({ level: "info", since: 2500, limit: 1 })), ["warn"]);
        assert.deepEqual(names(logger.entries({ level: "warn", since: 5000, limit: 1 })), []);
    });

    test("follow the sort and the order of the logger", () => {
        const logger = filled({ order: "desc", sort: "n" });

        assert.deepEqual(names(logger.entries({ level: "warn" })), ["warn", "error"]);
    });

    test("leave the stored entries alone", () => {
        const logger = filled();
        logger.entries({ level: "error", limit: 1 });
        logger.entries({ since: 4000 }).pop();
        logger.entries().reverse();

        assert.equal(logger.size, 4);
        assert.deepEqual(names(logger.entries()), ["debug", "info", "warn", "error"]);
    });

    test("apply the maxAge of the logger", () => {
        let time = 100_000;
        const logger = createLogger({ console: false, maxAge: 10, now: () => time });
        logger.log({ timestamp: 85_000, n: "old" });
        logger.log({ timestamp: 95_000, n: "new" });

        assert.deepEqual(names(logger.entries({ since: 0 })), ["new"]);

        time += 6_000;

        assert.deepEqual(names(logger.entries({ since: 0 })), []);
    });

    test("refuse a level that is not one of the four levels", () => {
        const logger = filled();

        for (const bad of ["nope", "constructor", "__proto__", "WARN", "", 2, null]) {
            assert.throws(() => logger.entries({ level: bad }), RangeError, String(bad));
        }

        assert.throws(() => logger.entries({ level: "nope" }), /level must be one of debug, info/);
    });

    test("refuse a limit that is not a whole number of 1 or more", () => {
        const logger = filled();

        for (const bad of [0, -1, 1.5, NaN, Infinity, "3", null]) {
            assert.throws(() => logger.entries({ limit: bad }), RangeError, String(bad));
        }

        assert.throws(() => logger.entries({ limit: 0 }), /limit must be an integer of 1 or more/);
    });

    test("refuse a since that is not a finite time", () => {
        const logger = filled();

        for (const bad of [NaN, Infinity, -Infinity, "2026-01-01", new Date(NaN), null]) {
            assert.throws(() => logger.entries({ since: bad }), RangeError, String(bad));
        }

        assert.throws(() => logger.entries({ since: NaN }), /since must be a date or a finite/);
    });
});
