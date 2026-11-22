import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { createLogger, defaultColors } from "../dist/logger.js";
import { capture } from "./capture.mjs";

const PAYLOAD = "A\nB\x1b[31mC{url}{level}$&$`D\r\u2028\u202e\x9b\x00";
const ESCAPED = "A\\nB\\x1b[31mC{url}{level}$&$`D\\r\\u2028\\u202e\\x9b\\x00";

const NO_COLORS = Object.fromEntries(Object.keys(defaultColors).map((key) => [key, ""]));
const SLOTS = ["level", "method", "url", "status", "duration", "icon", "time"];
const FORMAT = SLOTS.map((slot) => `{${slot}}`).join("|");

const ALIASES = {
    level: ["level"],
    method: ["method", "httpmethod", "http_method", "verb"],
    url: ["url", "path", "endpoint", "route", "uri"],
    status: ["status", "statuscode", "status_code", "code"],
    duration: ["duration", "elapsed", "latency", "responsetime", "response_time", "ms"],
};

/**
 * Makes a logger that prints every slot of the format, with no color at all.
 *
 * @param options - Extra logger options
 * @returns The logger
 */
const plain = (options = {}) =>
    createLogger({
        timeFormat: () => "",
        theme: { format: FORMAT, colors: NO_COLORS },
        ...options,
    });

/**
 * Builds the line that a lone value of one slot must produce.
 *
 * @param slot - The slot that holds the value
 * @param value - The value, already escaped
 * @returns The expected line
 */
const expectedLine = (slot, value) =>
    SLOTS.map((name) =>
        name === slot ? (slot === "level" ? value.toUpperCase() : value) : "",
    ).join("|");

describe("console output keeps values as data", () => {
    for (const [slot, keys] of Object.entries(ALIASES)) {
        for (const key of keys) {
            test(`escapes line breaks, ANSI and placeholders in ${key}`, () => {
                const lines = capture(() => plain().log({ [key]: PAYLOAD }));

                assert.deepEqual(lines, [expectedLine(slot, ESCAPED)]);
            });
        }
    }

    test("escapes the name of a group", () => {
        const logger = plain();
        const lines = capture(() => logger.group(PAYLOAD).log({ url: "/x" }));

        assert.deepEqual(lines, [`[${ESCAPED}] ${expectedLine("url", "/x")}`]);
    });

    test("escapes the group of an entry given to print", () => {
        const logger = plain({ console: false });
        const lines = capture(() => logger.print({ _group: PAYLOAD, url: "/x" }));

        assert.deepEqual(lines, [`[${ESCAPED}] ${expectedLine("url", "/x")}`]);
    });

    test("prints what a time format function returns as it is, and reads it once", () => {
        const styled = "\x1b[2m{url}\x1b[0m";
        const logger = plain({ timeFormat: () => styled });
        const lines = capture(() => logger.log({ timestamp: 1, url: "/x" }));

        assert.deepEqual(lines, [["", "", "/x", "", "", "", styled].join("|")]);
    });

    test("turns what a time format function returns into a string", () => {
        for (const value of [5, undefined, null, Object.create(null)]) {
            const logger = plain({ timeFormat: () => value });

            assert.doesNotThrow(() => capture(() => logger.log({ timestamp: 1, url: "/x" })));
        }
    });

    test("writes only the color codes of the theme in a colored output", () => {
        const logger = createLogger({
            timeFormat: () => "12:00:00",
            theme: { format: FORMAT },
        });
        const entry = {
            timestamp: 1,
            level: PAYLOAD,
            method: PAYLOAD,
            url: PAYLOAD,
            status: PAYLOAD,
            duration: PAYLOAD,
        };
        const [line, ...rest] = capture(() => logger.log(entry));
        const escapes = line.split("\x1b").length - 1;
        const colored = [
            defaultColors.timestamp,
            defaultColors.method,
            defaultColors.url,
            defaultColors.duration,
        ];

        assert.equal(rest.length, 0);
        assert.equal(escapes, colored.length * 2);
        assert.equal(line.includes("\n"), false);
    });

    test("does not read the placeholder of a value, whatever the order", () => {
        const logger = plain({ console: false });

        for (const target of SLOTS) {
            for (const holder of Object.keys(ALIASES)) {
                const entry = { [holder]: `{${target}}`, timestamp: 1 };
                const [line] = capture(() => logger.print(entry));
                const value = holder === "level" ? `{${target}}`.toUpperCase() : `{${target}}`;

                assert.equal(line, expectedLine(holder, value), `${holder} holds {${target}}`);
            }
        }
    });

    test("does not read the replacement patterns of a value", () => {
        const logger = plain();

        for (const value of ["$&", "$1", "$`", "$'", "$$", "$<name>"]) {
            const lines = capture(() => logger.log({ url: value, method: value }));

            assert.deepEqual(lines, [["", value, value, "", "", "", ""].join("|")]);
        }
    });

    test("leaves an unknown placeholder of the format as it is", () => {
        const logger = createLogger({
            timeFormat: () => "",
            theme: { format: "{nope} {url} {url}", colors: NO_COLORS },
        });

        assert.deepEqual(
            capture(() => logger.log({ url: "/x" })),
            ["{nope} /x /x"],
        );
    });

    test("prints a value that cannot be turned into a string", () => {
        const logger = plain({ console: false });
        const lines = capture(() => logger.print({ url: Object.create(null) }));

        assert.deepEqual(lines, [expectedLine("url", "[unprintable]")]);
    });

    test("prints an entry whose timestamp is out of range with the iso format", () => {
        const logger = plain({ timeFormat: "iso" });
        const lines = capture(() => logger.log({ timestamp: 1e20, url: "/x" }));

        assert.deepEqual(lines, [expectedLine("url", "/x")]);
    });

    test("ignores a timestamp that is not a date", () => {
        const logger = plain({ timeFormat: "iso", maxAge: 60 });
        const lines = capture(() => {
            logger.log({ timestamp: Symbol("x"), url: "/a" });
            logger.log({ timestamp: { valueOf: () => 1 }, url: "/b" });
        });

        assert.deepEqual(lines, [expectedLine("url", "/a"), expectedLine("url", "/b")]);
        assert.equal(logger.entries().length, 0);
    });
});
