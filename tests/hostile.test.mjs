import assert from "node:assert/strict";
import { after, before, describe, mock, test } from "node:test";

import { createLogger } from "../dist/logger.js";
import { serve } from "../dist/serve.js";
import { createHandler } from "../dist/server.js";
import { capture } from "./capture.mjs";

/**
 * Makes an object whose properties cannot be read.
 *
 * @returns An object with a throwing getter, and a proxy that throws on every trap
 */
const unreadable = () => ({
    getter: {
        get url() {
            throw new Error("getter");
        },
    },
    proxy: new Proxy(
        {},
        {
            ownKeys() {
                throw new Error("ownKeys");
            },
            getPrototypeOf() {
                throw new Error("getPrototypeOf");
            },
        },
    ),
});

describe("entries that cannot be read", () => {
    test("log, print and the groups never throw", () => {
        const logger = createLogger({ console: false, theme: "plain" });

        for (const entry of Object.values(unreadable())) {
            assert.doesNotThrow(() => logger.info(entry));
            assert.doesNotThrow(() => logger.group("g").warn(entry));
            assert.doesNotThrow(() => logger.print(entry));
            assert.doesNotThrow(() => logger.group("g").print(entry));
        }

        assert.equal(logger.size, 4);
        assert.deepEqual(
            logger.entries().map((entry) => entry.message),
            Array(4).fill("[unreadable entry]"),
        );
        assert.doesNotThrow(() => JSON.stringify(logger.entries()));
    });

    test("a redact function that returns one cannot make log throw", () => {
        const { proxy } = unreadable();
        const logger = createLogger({ console: false, redact: () => proxy });

        assert.doesNotThrow(() => logger.log({ url: "/a" }));
        assert.equal(logger.entries()[0].message, "[unreadable]");
    });

    test("a group name is turned into an escaped string", () => {
        const logger = createLogger({ console: false });
        const hostile = {
            toString() {
                throw new Error("toString");
            },
        };
        logger.group(hostile).info({ url: "/a" });
        logger.group(Symbol("s\n")).info({ url: "/b" });
        logger.group(null).info({ url: "/c" });
        logger.group({ toString: () => "a\nb" }).info({ url: "/d" });

        assert.deepEqual(
            logger.entries().map((entry) => entry._group),
            ["[unprintable]", "Symbol(s\\n)", "null", "a\\nb"],
        );
    });
});

describe("stored values that look like objects", () => {
    test("a toString key cannot make entries() or a sort throw", () => {
        const logger = createLogger({ console: false });
        const bad = JSON.parse('{"toString": 1, "valueOf": 2}');
        logger.log({ timestamp: bad, body: bad, n: 1 });
        logger.log({ timestamp: bad, body: bad, n: 2 });

        assert.equal(logger.entries({ limit: 1 }).length, 1);
        assert.equal(createLogger({ console: false, sort: "body" }).entries().length, 0);
    });
});

describe("serve with a stored value that looks like an object", () => {
    let server = null;
    let base = "";

    before(async () => {
        mock.method(console, "log", () => {});
        const logger = createLogger({ console: false });
        const bad = JSON.parse('{"toString": 1}');
        logger.log({ url: "/a", body: bad });
        logger.log({ url: "/b", body: bad });
        server = serve(logger, 0);
        await new Promise((resolve) => server.once("listening", resolve));
        base = `http://127.0.0.1:${server.address().port}`;
    });

    after(() => {
        server.close();
        mock.restoreAll();
    });

    test("keeps answering a filter and a sort on that value", async () => {
        for (const query of ["/?body=x", "/?sort=body", "/?sort=body&order=desc", "/health"]) {
            assert.equal((await fetch(base + query)).status, 200, query);
        }
    });
});

describe("request handler", () => {
    /**
     * Makes a response that records what the handler does.
     *
     * @returns The response
     */
    const response = () => ({
        headersSent: false,
        status: null,
        ended: false,
        writeHead(status) {
            this.status = status;
            this.headersSent = true;
        },
        end() {
            this.ended = true;
        },
    });

    test("answers 500 instead of throwing when the logs cannot be read", () => {
        const handler = createHandler({
            getLogs() {
                throw new Error("boom");
            },
            cleanup() {},
            defaultSort: "timestamp",
            defaultOrder: "asc",
            cors: "*",
        });
        const res = response();

        assert.doesNotThrow(() => handler({ method: "GET", url: "/" }, res));
        assert.equal(res.status, 500);
        assert.equal(res.ended, true);
    });
});

describe("health check", () => {
    test("does not count the entries that expired", async () => {
        mock.method(console, "log", () => {});
        let time = 100_000;
        const logger = createLogger({ console: false, maxAge: 10, now: () => time });
        logger.log({ url: "/a" });
        const server = serve(logger, 0);
        await new Promise((resolve) => server.once("listening", resolve));
        const base = `http://127.0.0.1:${server.address().port}`;

        try {
            assert.deepEqual(await (await fetch(base + "/health")).json(), { ok: true, count: 1 });

            time += 11_000;

            assert.deepEqual(await (await fetch(base + "/health")).json(), { ok: true, count: 0 });
        } finally {
            server.close();
            mock.restoreAll();
        }
    });
});

describe("console", () => {
    test("keeps printing after an entry that cannot be read", () => {
        const logger = createLogger({ theme: "minimal" });
        const lines = capture(() => {
            logger.log(unreadable().proxy);
            logger.log({ url: "/ok", status: 200 });
        });

        assert.equal(lines.length, 2);
        assert.equal(lines[1], "200 /ok");
    });
});
