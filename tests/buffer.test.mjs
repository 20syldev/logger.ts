import assert from "node:assert/strict";
import { describe, mock, test } from "node:test";

import { createBuffer, toCapacity } from "../dist/buffer.js";
import { createLogger } from "../dist/logger.js";

/**
 * Makes a pseudo random generator, so that a failing run can be replayed.
 *
 * @param seed - The seed of the sequence
 * @returns A function that returns a number from 0 included to 1 excluded
 */
const random = (seed) => () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
};

/**
 * Makes a clock that only moves when the test says so.
 *
 * @param start - The first time of the clock, in milliseconds
 * @returns The clock, with a `tick` method that moves it forward
 */
const clock = (start = 1_000_000) => {
    let time = start;
    const now = () => time;
    now.tick = (ms) => {
        time += ms;
    };
    return now;
};

describe("ring buffer", () => {
    test("keeps the last items in order, over many laps", () => {
        for (const capacity of [1, 2, 3, 7]) {
            const buffer = createBuffer(capacity);

            for (let i = 0; i < 50; i++) {
                buffer.push(i);
                const expected = [];
                for (let j = Math.max(0, i - capacity + 1); j <= i; j++) expected.push(j);

                assert.deepEqual(buffer.toArray(), expected, `capacity ${capacity}, push ${i}`);
                assert.equal(buffer.size, expected.length);
            }
        }
    });

    test("follows a plain array through random pushes, shifts, retains and clears", () => {
        for (const capacity of [1, 2, 5, 13, Infinity]) {
            const next = random(capacity === Infinity ? 99 : capacity);
            const buffer = createBuffer(capacity);
            let model = [];

            for (let step = 0; step < 4000; step++) {
                const roll = next();

                if (roll < 0.6) {
                    buffer.push(step);
                    model.push(step);
                    if (model.length > capacity) model.shift();
                } else if (roll < 0.9) {
                    buffer.shift();
                    model.shift();
                } else if (roll < 0.98) {
                    const mod = 2 + Math.floor(next() * 3);
                    buffer.retain((item) => item % mod !== 0);
                    model = model.filter((item) => item % mod !== 0);
                } else {
                    buffer.clear();
                    model = [];
                }

                assert.equal(buffer.size, model.length, `capacity ${capacity}, step ${step}`);
                if (model.length > 0) {
                    assert.equal(buffer.at(0), model[0]);
                    assert.equal(buffer.at(model.length - 1), model[model.length - 1]);
                }
            }

            assert.deepEqual(buffer.toArray(), model);
            assert.deepEqual(
                buffer.toArray((item) => item % 2 === 0),
                model.filter((item) => item % 2 === 0),
            );
        }
    });

    test("compacts the storage of a buffer with no limit that keeps shifting", () => {
        const buffer = createBuffer(Infinity);

        for (let i = 0; i < 20_000; i++) {
            buffer.push(i);
            if (i >= 10) buffer.shift();
        }

        assert.equal(buffer.size, 10);
        assert.deepEqual(
            buffer.toArray(),
            Array.from({ length: 10 }, (_, i) => 19_990 + i),
        );
    });

    test("keeps nothing with a capacity of 0", () => {
        const buffer = createBuffer(0);
        buffer.push(1);
        buffer.shift();

        assert.equal(buffer.size, 0);
        assert.deepEqual(buffer.toArray(), []);
    });

    test("reads a capacity as 1.0.2 did", () => {
        assert.equal(toCapacity(5, 1000), 5);
        assert.equal(toCapacity(5.9, 1000), 5);
        assert.equal(toCapacity("5", 1000), 5);
        assert.equal(toCapacity(" 7 ", 1000), 7);
        assert.equal(toCapacity(Infinity, 1000), Infinity);
        assert.equal(toCapacity(undefined, 1000), 1000);
        assert.equal(toCapacity(null, 1000), 1000);
        assert.equal(toCapacity(0, 1000), Infinity);
        assert.equal(toCapacity(0.5, 1000), Infinity);
        assert.equal(toCapacity(NaN, 1000), Infinity);
        assert.equal(toCapacity("x", 1000), Infinity);
        assert.equal(toCapacity({}, 1000), Infinity);
        assert.equal(toCapacity(Symbol("s"), 1000), Infinity);
        assert.equal(toCapacity(-3, 1000), 0);
        assert.equal(toCapacity(-0.5, 1000), 0);
    });
});

describe("maxEntries", () => {
    test("bounds the buffer, and evicts the oldest entry first", () => {
        const logger = createLogger({ maxEntries: 5, console: false });

        for (let i = 0; i < 1000; i++) logger.log({ timestamp: i, i });

        assert.equal(logger.size, 5);
        assert.deepEqual(
            logger.entries().map((entry) => entry.i),
            [995, 996, 997, 998, 999],
        );
    });

    test("inserts in constant time once the buffer is full", () => {
        const logger = createLogger({ maxEntries: 50_000, console: false });
        const entry = { method: "GET", url: "/x", status: 200 };

        for (let i = 0; i < 50_000; i++) logger.log(entry);

        const start = process.hrtime.bigint();
        for (let i = 0; i < 200_000; i++) logger.log(entry);
        const elapsed = Number(process.hrtime.bigint() - start) / 1e6;

        assert.equal(logger.size, 50_000);
        assert.ok(elapsed < 8000, `200000 inserts took ${elapsed}ms`);
    });

    test("keeps nothing with a negative number, and still prints and emits", () => {
        const logger = createLogger({ maxEntries: -1, console: false });
        let emitted = 0;
        logger.on("log", () => emitted++);

        assert.notEqual(logger.log({ url: "/a" }), null);
        assert.equal(logger.size, 0);
        assert.deepEqual(logger.entries(), []);
        assert.equal(emitted, 1);
    });

    test("reads a float, a numeric string, 0 and NaN as 1.0.2 did", () => {
        const float = createLogger({ maxEntries: 2.9, console: false });
        const text = createLogger({ maxEntries: "4", console: false });
        const zero = createLogger({ maxEntries: 0, console: false });
        const nan = createLogger({ maxEntries: NaN, console: false });

        for (let i = 0; i < 2000; i++) {
            float.log({ i });
            text.log({ i });
            zero.log({ i });
            nan.log({ i });
        }

        assert.equal(float.size, 2);
        assert.equal(text.size, 4);
        assert.equal(zero.size, 2000);
        assert.equal(nan.size, 2000);
    });

    test("keeps every entry with Infinity", () => {
        const logger = createLogger({ maxEntries: Infinity, console: false });

        for (let i = 0; i < 3000; i++) logger.log({ i });

        assert.equal(logger.size, 3000);
    });

    test("defaults to 1000", () => {
        const logger = createLogger({ console: false });

        for (let i = 0; i < 1500; i++) logger.log({ i });

        assert.equal(logger.size, 1000);
    });
});

describe("size", () => {
    test("counts the entries without a copy, and follows clear", () => {
        const logger = createLogger({ console: false });
        logger.log({ a: 1 });
        logger.group("g").warn({ a: 2 });

        assert.equal(logger.size, 2);
        assert.equal(logger.size, logger.entries().length);

        logger.clear();

        assert.equal(logger.size, 0);
    });

    test("does not count the entries that the level dropped", () => {
        const logger = createLogger({ level: "warn", console: false });
        logger.info({ a: 1 });
        logger.error({ a: 2 });

        assert.equal(logger.size, 1);
    });

    test("is a number that the caller cannot set", () => {
        const logger = createLogger({ console: false });

        assert.equal(typeof logger.size, "number");
        assert.throws(() => {
            logger.size = 5;
        }, TypeError);
    });
});

describe("clock", () => {
    test("stamps the entries with the given clock", () => {
        const now = clock(5000);
        const logger = createLogger({ console: false, now });
        const first = logger.log({ url: "/a" });
        now.tick(250);
        const second = logger.log({ url: "/b" });
        const given = logger.log({ url: "/c", timestamp: 7 });

        assert.equal(first.timestamp, 5000);
        assert.equal(second.timestamp, 5250);
        assert.equal(given.timestamp, 7);
    });

    test("stamps with the real clock by default", () => {
        const before = Date.now();
        const entry = createLogger({ console: false }).log({ url: "/a" });

        assert.ok(entry.timestamp >= before && entry.timestamp <= Date.now());
    });

    test("stamps again an entry that the redact function left without a timestamp", () => {
        const now = clock(42);
        const logger = createLogger({
            console: false,
            now,
            redact: () => ({ url: "/masked" }),
        });

        assert.equal(logger.log({ url: "/a", timestamp: 1 }).timestamp, 42);
    });

    test("expires the entries with the given clock", () => {
        const now = clock();
        const logger = createLogger({ console: false, now, maxAge: 10 });
        logger.log({ n: 1 });
        now.tick(6000);
        logger.log({ n: 2 });
        now.tick(5000);

        assert.equal(logger.size, 1);
        assert.deepEqual(
            logger.entries().map((entry) => entry.n),
            [2],
        );

        now.tick(10_000);

        assert.equal(logger.size, 0);
        assert.deepEqual(logger.entries(), []);
    });

    test("keeps an entry that is exactly maxAge old", () => {
        const now = clock();
        const logger = createLogger({ console: false, now, maxAge: 10 });
        logger.log({ n: 1 });
        now.tick(10_000);

        assert.equal(logger.size, 1);

        now.tick(1);

        assert.equal(logger.size, 0);
    });

    test("expires an old entry in the middle, whatever the order of the timestamps", () => {
        const now = clock(100_000);
        const logger = createLogger({ console: false, now, maxAge: 10 });
        logger.log({ timestamp: 99_000, n: "recent" });
        logger.log({ timestamp: 1_000, n: "old" });
        logger.log({ timestamp: 98_000, n: "recent too" });

        assert.equal(logger.size, 2);
        assert.deepEqual(
            logger.entries().map((entry) => entry.n),
            ["recent too", "recent"],
        );

        now.tick(9_000);

        assert.equal(logger.size, 1);
    });

    test("agrees with the 1.0.2 rules on random timestamps", () => {
        for (const capacity of [3, 40, Infinity]) {
            const next = random(7 + (capacity === Infinity ? 1 : capacity));
            const now = clock(1_000_000);
            const logger = createLogger({ console: false, now, maxAge: 30, maxEntries: capacity });
            let model = [];

            for (let step = 0; step < 600; step++) {
                now.tick(Math.floor(next() * 4000));
                const timestamp = now() - Math.floor(next() * 40_000);
                logger.log({ timestamp, step });
                model.push({ timestamp, step });
                model = model.filter((entry) => entry.timestamp >= now() - 30_000);
                if (model.length > capacity) model = model.slice(-capacity);

                if (step % 3 === 0) {
                    const alive = model.filter((entry) => entry.timestamp >= now() - 30_000);

                    assert.equal(logger.size, alive.length, `capacity ${capacity}, step ${step}`);
                    assert.deepEqual(
                        logger
                            .entries({ since: 0 })
                            .map((entry) => entry.step)
                            .sort((a, b) => a - b),
                        alive.map((entry) => entry.step).sort((a, b) => a - b),
                    );
                }
            }
        }
    });

    test("does not let an expired entry take the place of a live one", () => {
        const now = clock(100_000);
        const logger = createLogger({ console: false, now, maxAge: 10, maxEntries: 2 });
        logger.log({ id: "live" });
        logger.log({ id: "stale1", timestamp: 40_000 });
        logger.log({ id: "stale2", timestamp: "not a date" });

        assert.deepEqual(
            logger.entries().map((entry) => entry.id),
            ["live"],
        );

        logger.log({ id: "live2" });
        logger.log({ id: "stale3", timestamp: 1 });

        assert.deepEqual(
            logger
                .entries()
                .map((entry) => entry.id)
                .sort(),
            ["live", "live2"],
        );
    });

    test("still returns what it stored and emits an entry that is already expired", () => {
        const now = clock(100_000);
        const logger = createLogger({ console: false, now, maxAge: 10 });
        const seen = [];
        logger.on("log", (entry) => seen.push(entry.id));

        assert.equal(logger.log({ id: "old", timestamp: 1 }).id, "old");
        assert.deepEqual(seen, ["old"]);
        assert.equal(logger.size, 0);
    });

    test("prunes the expired entries on insert, with nothing to read", () => {
        const now = clock();
        const logger = createLogger({ console: false, now, maxAge: 1, maxEntries: Infinity });

        for (let i = 0; i < 5000; i++) {
            now.tick(100);
            logger.log({ i });
        }

        assert.ok(logger.size <= 11, `size ${logger.size}`);
    });

    test("reads the size in constant time with an old live entry out of order", () => {
        const now = clock(10_000_000);
        const logger = createLogger({ console: false, now, maxAge: 3600, maxEntries: 100_000 });

        for (let i = 0; i < 100_000; i++) logger.log({ i });

        logger.log({ timestamp: now() - 5000, i: "old" });

        const start = process.hrtime.bigint();
        for (let i = 0; i < 200; i++) assert.equal(logger.size, 100_000);
        const elapsed = Number(process.hrtime.bigint() - start) / 1e6;

        assert.ok(elapsed < 1500, `200 reads took ${elapsed}ms`);
    });

    test("follows Date.now at the time of each call by default", () => {
        const logger = createLogger({ console: false, maxAge: 10 });
        const spy = mock.method(Date, "now", () => 1_000_000);

        try {
            logger.log({ n: 1 });
            spy.mock.mockImplementation(() => 1_005_000);

            assert.equal(logger.entries()[0].timestamp, 1_000_000);
            assert.equal(logger.size, 1);

            spy.mock.mockImplementation(() => 1_020_000);

            assert.equal(logger.size, 0);
        } finally {
            spy.mock.restore();
        }
    });

    test("refuses a clock that is not a function", () => {
        for (const bad of ["now", 5, {}]) {
            assert.throws(() => createLogger({ now: bad }), /now must be a function/);
        }
    });

    test("never starts a timer", () => {
        const before = process.getActiveResourcesInfo().filter((name) => name === "Timeout");
        const now = clock();
        const logger = createLogger({ console: false, now, maxAge: 1 });
        logger.log({ a: 1 });
        logger.entries();
        void logger.size;
        const after = process.getActiveResourcesInfo().filter((name) => name === "Timeout");

        assert.equal(after.length, before.length);
    });
});
