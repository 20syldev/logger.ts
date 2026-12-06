import type { LogEntry } from "./types.js";

/**
 * Tells whether a UTF-16 code unit must never reach a terminal or a log reader as is.
 *
 * @param code - The UTF-16 code unit to test
 * @returns `true` for C0 and C1 controls, DEL, line separators, and invisible or bidirectional controls
 */
function isUnsafe(code: number): boolean {
    return (
        code < 0x20 ||
        (code >= 0x7f && code <= 0x9f) ||
        code === 0x2028 ||
        code === 0x2029 ||
        code === 0x061c ||
        code === 0x180e ||
        code === 0x200e ||
        code === 0x200f ||
        (code >= 0x202a && code <= 0x202e) ||
        (code >= 0x2060 && code <= 0x206f) ||
        code === 0xfeff ||
        (code >= 0xfff9 && code <= 0xfffb)
    );
}

// Quick test that mirrors isUnsafe and the tag characters, to skip clean strings
const UNSAFE =
    /[\p{Cc}\u061c\u180e\u200e\u200f\u2028-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb\u{e0000}-\u{e007f}]/u;

// Escape sequences already written, at most one per unsafe code unit
const ESCAPES = new Map<number, string>();

/**
 * Writes an unsafe code unit as a visible escape sequence.
 *
 * @param code - The UTF-16 code unit to write
 * @returns A backslash sequence such as a short escape, a hex escape or a Unicode escape
 */
function escapeUnit(code: number): string {
    const cached = ESCAPES.get(code);
    if (cached !== undefined) return cached;

    let text: string;

    if (code === 0x0a) text = "\\n";
    else if (code === 0x0d) text = "\\r";
    else if (code === 0x09) text = "\\t";
    else {
        const hex = code.toString(16);
        text = code < 0x100 ? `\\x${hex.padStart(2, "0")}` : `\\u${hex.padStart(4, "0")}`;
    }

    ESCAPES.set(code, text);
    return text;
}

/**
 * Escapes the control characters of a string, so that it can only be read as text.
 *
 * Controls, invisible and bidirectional characters come out as visible backslash sequences.
 *
 * @param text - The string to escape
 * @returns The escaped string
 */
export function escapeText(text: string): string {
    if (!UNSAFE.test(text)) return text;

    const chunks: string[] = [];
    let from = 0;

    for (let i = 0; i < text.length; i++) {
        const code = text.charCodeAt(i);
        const low = text.charCodeAt(i + 1);

        if (code === 0xdb40 && low >= 0xdc00 && low <= 0xdc7f) {
            chunks.push(text.slice(from, i), `\\u{${(0xe0000 + low - 0xdc00).toString(16)}}`);
            from = ++i + 1;
            continue;
        }

        if (!isUnsafe(code)) continue;
        if (i > from) chunks.push(text.slice(from, i));
        chunks.push(escapeUnit(code));
        from = i + 1;
    }

    chunks.push(text.slice(from));
    return chunks.join("");
}

/**
 * Converts any value to a string without ever throwing.
 *
 * @param value - The value to convert
 * @returns The string form of the value, or a marker when it cannot be converted
 */
export function toText(value: unknown): string {
    try {
        return String(value);
    } catch {
        return "[unprintable]";
    }
}

const MAX_DEPTH = 128;

/**
 * Copies a value into plain data that holds no control character.
 *
 * Objects are read as `JSON.stringify` reads them, or through a custom `toString` when they have
 * no key, and a loop, an excessive depth or an unreadable value becomes a marker.
 *
 * @param value - The value to copy
 * @param ancestors - The objects being copied, used to spot loops
 * @param depth - The nesting depth of the value
 * @returns The copy, which shares no object with the original
 */
function sanitizeValue(
    value: unknown,
    ancestors: Set<object> = new Set(),
    depth: number = 0,
): unknown {
    if (typeof value === "string") return escapeText(value);
    if (typeof value === "bigint") return value.toString();
    if (typeof value === "function") return "[function]";
    if (typeof value === "symbol") return escapeText(toText(value));
    if (typeof value !== "object" || value === null) return value;

    let added = false;

    try {
        if (value instanceof Date) return new Date(value.getTime());
        if (ancestors.has(value)) return "[circular]";
        if (depth >= MAX_DEPTH) return "[too deep]";

        ancestors.add(value);
        added = true;

        const toJSON = (value as { toJSON?: unknown }).toJSON;

        if (typeof toJSON === "function") {
            const json: unknown = toJSON.call(value);
            if (json !== value) return sanitizeValue(json, ancestors, depth + 1);
        }

        if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) {
            return `[${value.constructor.name} ${value.byteLength} bytes]`;
        }

        if (Array.isArray(value)) {
            return value.map((item) => sanitizeValue(item, ancestors, depth + 1));
        }

        const keys = Object.keys(value);
        const proto = Object.getPrototypeOf(value);

        if (
            keys.length === 0 &&
            proto !== Object.prototype &&
            proto !== null &&
            (value as object).toString !== Object.prototype.toString
        ) {
            return escapeText(toText(value));
        }

        const out: Record<string, unknown> = {};

        for (const key of keys) {
            let item: unknown;

            try {
                item = (value as Record<string, unknown>)[key];
            } catch {
                item = "[unreadable]";
            }

            // Defined rather than assigned, so that a key such as __proto__ stays an ordinary key
            Object.defineProperty(out, escapeText(key), {
                value: sanitizeValue(item, ancestors, depth + 1),
                enumerable: true,
                writable: true,
                configurable: true,
            });
        }

        return out;
    } catch {
        return "[unreadable]";
    } finally {
        if (added) ancestors.delete(value);
    }
}

/**
 * Copies a log entry into plain data that holds no control character.
 *
 * @param entry - The entry to copy
 * @returns A new entry, safe to store and to print
 */
export function sanitizeEntry(entry: LogEntry): LogEntry {
    const copy = sanitizeValue(entry);

    return copy && typeof copy === "object" && !Array.isArray(copy)
        ? (copy as LogEntry)
        : { message: toText(copy) };
}

/**
 * Makes a shallow copy of an entry, without ever throwing on a value that cannot be read.
 *
 * @param entry - The entry to copy
 * @returns A shallow copy, or an entry that tells the original could not be read
 */
export function copyEntry(entry: LogEntry): LogEntry {
    try {
        return { ...entry };
    } catch {
        return { message: "[unreadable entry]" };
    }
}
