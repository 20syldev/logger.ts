import assert from "node:assert/strict";
import { after, before, describe, mock, test } from "node:test";

import { createLogger } from "../dist/logger.js";

describe("serve", () => {
    let server = null;
    let base = "";

    before(async () => {
        mock.method(console, "log", () => {});

        const logger = createLogger({ console: false });
        logger.log({
            timestamp: 1,
            method: "GET",
            url: "/api/users",
            status: 200,
            duration: "45ms",
        });
        logger.log({
            timestamp: 2,
            method: "POST",
            url: "/api/users",
            status: 201,
            duration: "9ms",
        });
        logger.warn({
            timestamp: 3,
            method: "GET",
            url: "/api/crash",
            status: 500,
            duration: "2ms",
        });
        logger.group("auth").log({ timestamp: 4, method: "POST", url: "/login", status: 200 });

        server = logger.serve(0);
        await new Promise((resolve) => server.once("listening", resolve));
        base = `http://127.0.0.1:${server.address().port}`;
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

    test("answers the health check and unknown routes", async () => {
        assert.deepEqual((await get("/health")).body, { ok: true, count: 4 });
        assert.equal((await fetch(base + "/nope")).status, 404);
    });

    test("answers preflight requests", async () => {
        const res = await fetch(base + "/", { method: "OPTIONS" });

        assert.equal(res.status, 204);
        assert.equal(res.headers.get("access-control-allow-origin"), "*");
    });
});
