import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { describe, test } from "node:test";

import { LEVEL_PRIORITY, createLogger, resolveTheme, themes } from "../dist/logger.js";
import { capture } from "./capture.mjs";

const PAYLOAD = "A\nB\x1b[31mC{url}{level}$&$`D\r\u2028\u202e\x9b\x00";
const ESCAPED = "A\\nB\\x1b[31mC{url}{level}$&$`D\\r\\u2028\\u202e\\x9b\\x00";

const FIELDS = [
    "level",
    "method",
    "httpmethod",
    "http_method",
    "verb",
    "url",
    "path",
    "endpoint",
    "route",
    "uri",
    "status",
    "statuscode",
    "status_code",
    "code",
    "duration",
    "elapsed",
    "latency",
    "responsetime",
    "response_time",
    "ms",
    "msg",
    "_group",
    "platform",
];

/**
 * Makes a logger that stores and prints nothing else.
 *
 * @param options - Extra logger options
 * @returns The logger
 */
const make = (options = {}) => createLogger({ console: false, ...options });

describe("stored entries keep values as data", () => {
    for (const field of FIELDS) {
        test(`escapes line breaks, ANSI and placeholders in ${field}`, () => {
            const logger = make();
            const returned = logger.log({ [field]: PAYLOAD });
            const [stored] = logger.entries();

            assert.equal(stored[field], ESCAPED);
            assert.equal(returned[field], ESCAPED);
        });
    }

    test("escapes the name of a group", () => {
        const logger = make();
        logger.group(PAYLOAD).info({ url: "/x" });

        assert.equal(logger.entries()[0]._group, ESCAPED);
    });

    test("escapes the keys", () => {
        const logger = make();
        logger.log({ [PAYLOAD]: 1, nested: { [PAYLOAD]: 2 } });
        const [stored] = logger.entries();

        assert.equal(stored[ESCAPED], 1);
        assert.equal(stored.nested[ESCAPED], 2);
        assert.equal(
            Object.keys(stored).some((key) => key.includes("\n")),
            false,
        );
    });

    test("escapes nested objects and arrays", () => {
        const logger = make();
        logger.log({ headers: { agent: [PAYLOAD, { deep: PAYLOAD }] } });

        assert.deepEqual(logger.entries()[0].headers, { agent: [ESCAPED, { deep: ESCAPED }] });
    });

    test("leaves a clean value as it was, braces and backslashes included", () => {
        const logger = make();
        logger.log({ url: "/a/{id}\\b?x=1&y=%0a", n: 5, ok: true, none: null });
        const [stored] = logger.entries();

        assert.equal(stored.url, "/a/{id}\\b?x=1&y=%0a");
        assert.equal(stored.n, 5);
        assert.equal(stored.ok, true);
        assert.equal(stored.none, null);
    });

    test("stores a __proto__ key as a plain key", () => {
        const logger = make();
        logger.log(
            JSON.parse('{"__proto__": {"polluted": true}, "n": {"__proto__": {"deep": 1}}}'),
        );
        const [stored] = logger.entries();

        assert.equal(Object.getPrototypeOf(stored), Object.prototype);
        assert.equal(stored.polluted, undefined);
        assert.equal(Object.getPrototypeOf(stored.n), Object.prototype);
        assert.equal(Object.hasOwn(stored, "__proto__"), true);
        assert.equal({}.polluted, undefined);
        assert.equal({}.deep, undefined);
    });

    test("copies the entry, so the caller cannot change a stored value", () => {
        const logger = make();
        const entry = { nested: { a: 1 }, list: [1] };
        logger.log(entry);
        entry.nested.a = 2;
        entry.list.push(2);

        assert.deepEqual(logger.entries()[0].nested, { a: 1 });
        assert.deepEqual(logger.entries()[0].list, [1]);
    });

    test("replaces a loop and a deep nesting by a marker", () => {
        const logger = make();
        const loop = { name: "loop" };
        loop.self = loop;
        let deep = { end: true };
        for (let i = 0; i < 200; i++) deep = { deep };
        logger.log({ loop, deep });
        const [stored] = logger.entries();

        assert.equal(stored.loop.self, "[circular]");
        assert.doesNotThrow(() => JSON.stringify(logger.entries()));
        assert.ok(JSON.stringify(stored.deep).includes("[too deep]"));
    });

    test("keeps the same object twice without calling it a loop", () => {
        const logger = make();
        const shared = { a: 1 };
        logger.log({ x: shared, y: shared });

        assert.deepEqual(logger.entries()[0].y, { a: 1 });
    });

    test("stores a bigint as a string so that the logs stay serializable", () => {
        const logger = make();
        logger.log({ size: 10n });

        assert.equal(logger.entries()[0].size, "10");
        assert.doesNotThrow(() => JSON.stringify(logger.entries()));
    });

    test("copies a date and sums up binary data", () => {
        const logger = make();
        const date = new Date(5);
        logger.log({ date, bytes: new Uint8Array([1, 2]), buffer: new ArrayBuffer(8) });
        const [stored] = logger.entries();

        assert.notEqual(stored.date, date);
        assert.equal(stored.date.getTime(), 5);
        assert.equal(stored.bytes, "[Uint8Array 2 bytes]");
        assert.equal(stored.buffer, "[ArrayBuffer 8 bytes]");
    });

    test("stores an object the way JSON.stringify reads it", () => {
        class Id {
            toJSON() {
                return "id-\n1";
            }
        }
        const logger = make();
        logger.log({
            url: new URL("http://a/b"),
            ref: new Id(),
            nested: { list: [new Id()] },
            buffer: Buffer.from("hi"),
        });
        const [stored] = logger.entries();

        assert.equal(stored.url, "http://a/b");
        assert.equal(stored.ref, "id-\\n1");
        assert.deepEqual(stored.nested, { list: ["id-\\n1"] });
        assert.deepEqual(stored.buffer, { type: "Buffer", data: [104, 105] });
    });

    test("stores an object that only has a toString as its string", () => {
        class Plain {
            constructor() {
                this.a = 1;
            }
        }
        class Named {
            toString() {
                return "named\n";
            }
        }
        const logger = make();
        logger.log({
            error: new Error("boom"),
            named: new Named(),
            plain: new Plain(),
            map: new Map(),
        });
        const [stored] = logger.entries();

        assert.equal(stored.error, "Error: boom");
        assert.equal(stored.named, "named\\n");
        assert.deepEqual(stored.plain, { a: 1 });
        assert.deepEqual(stored.map, {});
    });

    test("keeps the output of the console as 1.0.2 printed it", () => {
        const logger = createLogger({ theme: "minimal" });
        const lines = capture(() => logger.log({ url: new URL("http://a/b"), status: 200 }));

        assert.deepEqual(lines, ["200 http://a/b"]);
    });

    test("replaces a function and escapes a symbol, so that the logs stay serializable", () => {
        const logger = make();
        logger.log({
            fn: () => 1,
            sym: Symbol("a\nb"),
            hostile: {
                toJSON() {
                    throw new Error("tj");
                },
            },
            fnJson: { toJSON: () => () => 1 },
        });
        const [stored] = logger.entries();

        assert.equal(stored.fn, "[function]");
        assert.equal(stored.sym, "Symbol(a\\nb)");
        assert.equal(stored.hostile, "[unreadable]");
        assert.equal(stored.fnJson, "[function]");
        assert.doesNotThrow(() => JSON.stringify(logger.entries()));
    });

    test("copies an object whose toJSON returns the object itself", () => {
        const logger = make();
        const self = {
            a: 1,
            toJSON() {
                return this;
            },
        };
        logger.log({ self });

        assert.deepEqual(logger.entries()[0].self, { a: 1, toJSON: "[function]" });
    });

    test("stores a value that cannot be read as a marker", () => {
        const logger = make();
        const proxy = new Proxy(
            {},
            {
                ownKeys() {
                    throw new Error("trap");
                },
            },
        );
        logger.log({ proxy, ok: 1 });
        const [stored] = logger.entries();

        assert.equal(stored.proxy, "[unreadable]");
        assert.equal(stored.ok, 1);
    });

    test("hands the stored entry to the listeners", () => {
        const logger = make();
        const seen = [];
        logger.on("log", (entry) => seen.push(entry));
        logger.log({ url: PAYLOAD });

        assert.equal(seen[0].url, ESCAPED);
    });

    test("ignores an entry that is not an object", () => {
        const logger = make();

        assert.equal(logger.log(null), null);
        assert.equal(logger.log("text"), null);
        assert.equal(logger.entries().length, 0);
    });

    test("prints nothing for a value that is not an object", () => {
        const logger = createLogger({ theme: "plain" });

        assert.doesNotThrow(() => logger.print(null));
        assert.doesNotThrow(() => logger.group("g").print(undefined));
    });
});

describe("level names are data", () => {
    test("does not read a level from the prototype of the table", () => {
        const logger = make({ level: "error" });

        for (const level of ["constructor", "__proto__", "toString", "hasOwnProperty", "valueOf"]) {
            assert.equal(logger.log({ level }), null, level);
        }

        assert.equal(logger.entries().length, 0);
        assert.notEqual(logger.error({ url: "/boom" }), null);
    });

    test("counts an unknown level as info", () => {
        const logger = make({ level: "warn" });

        assert.equal(logger.log({ level: "custom" }), null);
        assert.notEqual(make({ level: "info" }).log({ level: "custom" }), null);
    });

    test("keeps the table of priorities as it was", () => {
        assert.deepEqual({ ...LEVEL_PRIORITY }, { debug: 0, info: 1, warn: 2, error: 3 });
    });

    test("resolves a theme name from the presets only", () => {
        assert.equal(resolveTheme("constructor").format, themes.colored.format);
        assert.equal(resolveTheme("__proto__").format, themes.colored.format);
    });
});

describe("invisible and bidirectional characters", () => {
    const CASES = [
        ["\u061c", "\\u061c"],
        ["\u180e", "\\u180e"],
        ["\u2060", "\\u2060"],
        ["\u2061", "\\u2061"],
        ["\u206a", "\\u206a"],
        ["\u206f", "\\u206f"],
        ["\ufeff", "\\ufeff"],
        ["\ufff9", "\\ufff9"],
        ["\ufffb", "\\ufffb"],
        ["\u{e0041}", "\\u{e0041}"],
        ["\u{e0000}", "\\u{e0000}"],
        ["\u{e007f}", "\\u{e007f}"],
        ["\u202e", "\\u202e"],
        ["\u2066", "\\u2066"],
    ];

    for (const [raw, escaped] of CASES) {
        test(`escapes ${escaped}`, () => {
            const logger = make();
            logger.log({ url: `a${raw}b${raw}` });
            const lines = capture(() =>
                createLogger({ theme: "minimal" }).log({ url: `a${raw}b` }),
            );

            assert.equal(logger.entries()[0].url, `a${escaped}b${escaped}`);
            assert.deepEqual(lines, [`a${escaped}b`]);
        });
    }

    test("keeps the text, the emoji and the joiners that are not controls", () => {
        const text =
            "caf\u00e9 \u65e5\u672c \u{1f468}\u200d\u{1f469}\u200d\u{1f467} \u{1f600} \u200b \u{e0100}";
        const logger = make();
        logger.log({ url: text });

        assert.equal(logger.entries()[0].url, text);
    });

    test("keeps a tag character next to an unpaired surrogate as it is", () => {
        const logger = make();
        logger.log({ url: "\udb40x\u{e0080}" });

        assert.equal(logger.entries()[0].url, "\udb40x\u{e0080}");
    });
});
