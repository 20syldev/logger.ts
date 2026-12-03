import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import net from "node:net";
import { after, before, describe, mock, test } from "node:test";

import { createLogger } from "../dist/logger.js";
import { serve } from "../dist/serve.js";

/**
 * Makes a logger that holds a few entries.
 *
 * @returns The logger
 */
const filled = () => {
    const logger = createLogger({ console: false });
    logger.log({ timestamp: 1, method: "GET", url: "/api/users", status: 200, duration: "45ms" });
    logger.log({ timestamp: 2, method: "POST", url: "/api/users", status: 201, duration: "9ms" });
    logger.warn({ timestamp: 3, method: "GET", url: "/api/crash", status: 500, duration: "2ms" });
    logger.group("auth").log({ timestamp: 4, method: "POST", url: "/login", status: 200 });
    return logger;
};

/**
 * Starts a server and waits until it listens.
 *
 * @param start - The function that starts the server
 * @returns The server and its base URL
 */
const listen = async (start) => {
    const server = start();
    await new Promise((resolve) => server.once("listening", resolve));
    return { server, base: `http://127.0.0.1:${server.address().port}` };
};

for (const [name, start] of [
    ["logger.serve", (logger) => logger.serve(0)],
    ["serve", (logger) => serve(logger, 0)],
]) {
    describe(name, () => {
        let server = null;
        let base = "";

        before(async () => {
            mock.method(console, "log", () => {});
            ({ server, base } = await listen(() => start(filled())));
        });

        after(() => {
            server.close();
            mock.restoreAll();
        });

        /**
         * Fetches a path of the running server as JSON.
         *
         * @param path - The path and query string to request
         * @returns The status and the decoded body
         */
        const get = async (path) => {
            const res = await fetch(base + path);
            return { status: res.status, body: await res.json() };
        };

        test("returns every log", async () => {
            const { status, body } = await get("/");

            assert.equal(status, 200);
            assert.equal(body.length, 4);
        });

        test("orders and limits", async () => {
            assert.deepEqual(
                (await get("/?order=desc&limit=2")).body.map((e) => e.timestamp),
                [4, 3],
            );
        });

        test("filters by exact value and by group", async () => {
            assert.equal((await get("/?status=200")).body.length, 2);
            assert.equal((await get("/?method=GET&order=desc")).body.length, 2);
            assert.equal((await get("/?_group=auth")).body.length, 1);
        });

        test("treats level as a minimum", async () => {
            assert.deepEqual(
                (await get("/?level=warn")).body.map((e) => e.status),
                [500],
            );
        });

        test("matches level as a value when it is not a level", async () => {
            assert.deepEqual((await get("/?level=constructor")).body, []);
        });

        test("answers the health check and unknown routes", async () => {
            assert.deepEqual((await get("/health")).body, { ok: true, count: 4 });
            assert.equal((await fetch(base + "/nope")).status, 404);
        });

        test("answers preflight requests", async () => {
            const res = await fetch(base + "/", { method: "OPTIONS" });

            assert.equal(res.status, 204);
            assert.equal(res.headers.get("access-control-allow-origin"), "*");
        });

        test("answers 400 to a request target that is not a URL, and keeps running", async () => {
            const { port } = server.address();

            for (const target of ["//", "http://[", "http://"]) {
                const answer = await new Promise((resolve, reject) => {
                    const socket = net.connect(port, "127.0.0.1", () => {
                        socket.write(
                            `GET ${target} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`,
                        );
                    });
                    let data = "";
                    socket.on("data", (chunk) => (data += chunk));
                    socket.on("end", () => resolve(data));
                    socket.on("error", reject);
                });

                assert.match(answer, /^HTTP\/1\.1 400 /, target);
            }

            assert.equal((await get("/health")).status, 200);
        });
    });
}

describe("server module", () => {
    test("still exports createServer for the deep imports of 1.0.2", async () => {
        mock.method(console, "log", () => {});
        const { createServer } = await import("../dist/server.js");
        const server = createServer(
            {
                getLogs: () => [],
                cleanup() {},
                defaultSort: "timestamp",
                defaultOrder: "asc",
                cors: "*",
            },
            0,
        );
        await new Promise((resolve) => server.once("listening", resolve));

        try {
            const res = await fetch(`http://127.0.0.1:${server.address().port}/`);

            assert.deepEqual(await res.json(), []);
        } finally {
            server.close();
            mock.restoreAll();
        }
    });
});

describe("serve with a logger it does not know", () => {
    test("refuses a value that createLogger did not make", () => {
        for (const bad of [{}, null, undefined, { ...createLogger({ console: false }) }]) {
            assert.throws(() => serve(bad, 0), TypeError);
        }
    });

    test("uses the cors origin of the logger", async () => {
        mock.method(console, "log", () => {});
        const logger = createLogger({ console: false, cors: "https://example.test" });
        const { server, base } = await listen(() => serve(logger, 0));

        try {
            const res = await fetch(base + "/health");

            assert.equal(res.headers.get("access-control-allow-origin"), "https://example.test");
        } finally {
            server.close();
            mock.restoreAll();
        }
    });
});

describe("node:http loading", () => {
    test("needs no import.meta, which a CommonJS bundle leaves undefined", () => {
        const source = readFileSync(new URL("../dist/server.js", import.meta.url), "utf8");

        assert.equal(source.includes("import.meta"), false);
    });
});
