import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { createLogger } from "../dist/logger.js";
import { escapeText } from "../dist/sanitize.js";

/**
 * Tells whether a code unit is one the escaping must rewrite, written apart from the source.
 *
 * @param code - The UTF-16 code unit to test
 * @returns `true` when the unit is a control, a line separator or an invisible character
 */
const unsafe = (code) =>
    code < 0x20 ||
    (code >= 0x7f && code <= 0x9f) ||
    [0x061c, 0x180e, 0x200e, 0x200f, 0x2028, 0x2029, 0xfeff].includes(code) ||
    (code >= 0x202a && code <= 0x202e) ||
    (code >= 0x2060 && code <= 0x206f) ||
    (code >= 0xfff9 && code <= 0xfffb);

describe("escapeText", () => {
    test("leaves every safe code unit untouched and rewrites every unsafe one", () => {
        for (let code = 0; code <= 0xffff; code++) {
            if (code >= 0xd800 && code <= 0xdfff) continue;
            const text = `a${String.fromCharCode(code)}b`;
            const out = escapeText(text);

            if (unsafe(code)) {
                assert.match(out, /^a\\[xu][0-9a-f]+b$|^a\\[nrt]b$/, `U+${code.toString(16)}`);
            } else {
                assert.equal(out, text, `U+${code.toString(16)}`);
            }
        }
    });

    test("rewrites the tag characters and keeps the other surrogate pairs", () => {
        assert.equal(escapeText("a\u{e0041}b"), "a\\u{e0041}b");
        assert.equal(escapeText("a\u{e007f}b"), "a\\u{e007f}b");
        assert.equal(escapeText("a\u{1f600}b"), "a\u{1f600}b");
        assert.equal(escapeText("a\u{e0080}b"), "a\u{e0080}b");
    });

    test("escapes a long run of controls into a flat string of the right size", () => {
        const out = escapeText("\x85".repeat(15000));

        assert.equal(out.length, 15000 * 4);
        assert.equal(out, "\\x85".repeat(15000));
        assert.equal(escapeText("a\n".repeat(5000)), "a\\n".repeat(5000));
    });

    test("keeps a stored entry equal to its escaped source for a hostile header", () => {
        const logger = createLogger({ console: false });
        const entry = logger.info({ platform: "\x85".repeat(15000) });

        assert.equal(entry.platform, "\\x85".repeat(15000));
        assert.equal(logger.entries()[0].platform, entry.platform);
    });
});
