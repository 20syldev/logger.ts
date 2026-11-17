import { mock } from "node:test";

const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, "g");

/**
 * Collects what a function writes to the standard output.
 *
 * @param run - The function to run, synchronously
 * @returns The lines written, without their trailing line break
 */
export function capture(run) {
    const chunks = [];
    const spy = mock.method(process.stdout, "write", (chunk) => {
        chunks.push(String(chunk));
        return true;
    });

    try {
        run();
    } finally {
        spy.mock.restore();
    }

    return chunks.join("").split("\n").slice(0, -1);
}

/**
 * Removes the color codes of a rendered line.
 *
 * @param text - The rendered line
 * @returns The line without any color code
 */
export function strip(text) {
    return text.replace(ANSI, "");
}
