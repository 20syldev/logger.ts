import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { builtinModules } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, test } from "node:test";

const root = fileURLToPath(new URL("../", import.meta.url));
const pkg = JSON.parse(readFileSync(resolve(root, "package.json"), "utf-8"));

/**
 * Lists the module specifiers that a built file imports or re-exports.
 *
 * @param file - The path of the built file
 * @returns The specifiers, in the order of the file
 */
const specifiersOf = (file) =>
    [
        ...readFileSync(file, "utf-8").matchAll(
            /^(?:import|export)\b[^'"\n]*from\s+["']([^"']+)["']/gm,
        ),
    ]
        .map((match) => match[1])
        .concat(
            [...readFileSync(file, "utf-8").matchAll(/^import\s+["']([^"']+)["']/gm)].map(
                (match) => match[1],
            ),
        );

/**
 * Collects every built file that an entry file reaches, and every specifier on the way.
 *
 * @param entry - The path of the entry file
 * @returns The files reached and the specifiers that are not relative paths
 */
const graphOf = (entry) => {
    const files = new Set();
    const external = new Set();
    const queue = [entry];

    while (queue.length > 0) {
        const file = queue.pop();
        if (files.has(file)) continue;
        files.add(file);

        for (const specifier of specifiersOf(file)) {
            if (specifier.startsWith(".")) queue.push(resolve(dirname(file), specifier));
            else external.add(specifier);
        }
    }

    return { files: [...files], external: [...external] };
};

/**
 * Runs a module script in a fresh Node.js process.
 *
 * @param code - The source of the script
 * @returns What the script wrote to the standard output
 */
const run = (code) =>
    execFileSync(process.execPath, ["--input-type=module", "-e", code], {
        cwd: root,
        encoding: "utf-8",
    });

describe("package", () => {
    test("marks the package free of side effects", () => {
        assert.equal(pkg.sideEffects, false);
    });

    test("exports the main entry, serve, package.json and the built files", () => {
        assert.deepEqual(Object.keys(pkg.exports), [
            ".",
            "./serve",
            "./dist/*.js",
            "./dist/*.ts",
            "./dist/*",
            "./package.json",
        ]);
        assert.equal(pkg.exports["."].default, "./dist/logger.js");
        assert.equal(pkg.exports["./serve"].default, "./dist/serve.js");
        assert.equal(pkg.main, "dist/logger.js");
        assert.equal(pkg.types, "dist/logger.d.ts");
    });

    test("resolves each export to a built file and to its types", () => {
        for (const [name, target] of [
            ["", "dist/logger.js"],
            ["/serve", "dist/serve.js"],
            ["/dist/core.js", "dist/core.js"],
            ["/dist/core", "dist/core.js"],
            ["/package.json", "package.json"],
        ]) {
            const url = import.meta.resolve(`@20syldev/logger.ts${name}`);

            assert.equal(fileURLToPath(url), resolve(root, target), name);
        }

        for (const type of ["dist/logger.d.ts", "dist/serve.d.ts"]) {
            assert.doesNotThrow(() => readFileSync(resolve(root, type)), type);
        }
    });

    test("does not export the sources or the unlisted paths", () => {
        for (const name of ["/src/core.ts", "/tests/capture.mjs", "/serve.js", "/dist"]) {
            assert.throws(
                () => import.meta.resolve(`@20syldev/logger.ts${name}`),
                { code: "ERR_PACKAGE_PATH_NOT_EXPORTED" },
                name,
            );
        }
    });

    test("loads the same module through the export and through the path", async () => {
        const viaExport = await import("@20syldev/logger.ts");
        const viaPath = await import("../dist/logger.js");
        const serveViaExport = await import("@20syldev/logger.ts/serve");
        const serveViaPath = await import("../dist/serve.js");

        assert.equal(viaExport.createLogger, viaPath.createLogger);
        assert.equal(serveViaExport.serve, serveViaPath.serve);
    });
});

describe("main entry", () => {
    const main = graphOf(resolve(root, "dist/logger.js"));
    const serve = graphOf(resolve(root, "dist/serve.js"));
    const builtins = new Set([...builtinModules, ...builtinModules.map((name) => `node:${name}`)]);

    test("imports no Node.js module but node:module, so it never loads node:http", () => {
        assert.deepEqual(
            main.external.filter((name) => builtins.has(name)),
            ["node:module"],
        );
        assert.deepEqual(main.external, ["node:module"]);
    });

    test("leaves node:http to the serve entry", () => {
        assert.deepEqual(serve.external.sort(), ["node:http", "node:module"]);
        assert.equal(main.files.includes(resolve(root, "dist/serve.js")), false);
    });

    test("starts no timer", () => {
        for (const file of serve.files) {
            assert.doesNotMatch(
                readFileSync(file, "utf-8"),
                /\b(setTimeout|setInterval|setImmediate)\b/,
                file,
            );
        }
    });

    test("loads without a side effect", () => {
        const output = run(`
            const wrote = [];
            const write = process.stdout.write;
            process.stdout.write = (chunk) => { wrote.push(String(chunk)); return true; };
            const globals = Object.getOwnPropertyNames(globalThis).sort().join();
            const proto = Object.getOwnPropertyNames(Object.prototype).sort().join();
            const handles = process.getActiveResourcesInfo().join();
            await import("@20syldev/logger.ts");
            const out = {
                globals: globals === Object.getOwnPropertyNames(globalThis).sort().join(),
                proto: proto === Object.getOwnPropertyNames(Object.prototype).sort().join(),
                handles: handles === process.getActiveResourcesInfo().join(),
                http: process.moduleLoadList.includes("NativeModule http"),
                wrote: wrote.length,
            };
            process.stdout.write = write;
            console.log(JSON.stringify(out));
        `);

        assert.deepEqual(JSON.parse(output), {
            globals: true,
            proto: true,
            handles: true,
            http: false,
            wrote: 0,
        });
    });

    test("does not load node:http to create a logger or to log", () => {
        const output = run(`
            const { createLogger } = await import("@20syldev/logger.ts");
            const logger = createLogger({ console: false, maxAge: 5 });
            logger.info({ url: "/a" });
            logger.entries({ level: "info" });
            void logger.size;
            console.log(process.moduleLoadList.includes("NativeModule http"));
        `);

        assert.equal(output.trim(), "false");
    });

    test("loads node:http only when serve is called", () => {
        const output = run(`
            const { createLogger } = await import("@20syldev/logger.ts");
            const logger = createLogger({ console: false });
            const before = process.moduleLoadList.includes("NativeModule http");
            const server = logger.serve(0);
            await new Promise((resolve) => server.once("listening", resolve));
            const after = process.moduleLoadList.includes("NativeModule http");
            server.close();
            console.log(JSON.stringify({ before, after }));
        `);

        assert.deepEqual(JSON.parse(output.trim().split("\n").pop()), {
            before: false,
            after: true,
        });
    });
});
