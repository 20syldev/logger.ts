import js from "@eslint/js";
import tseslint from "typescript-eslint";
import prettier from "eslint-config-prettier";

export default [
    { ignores: ["dist/"] },
    js.configs.recommended,
    ...tseslint.configs.recommended,
    prettier,
    {
        files: ["src/**/*.ts"],
        rules: {
            "no-restricted-globals": [
                "error",
                { name: "setTimeout", message: "The logger starts no timer." },
                { name: "setInterval", message: "The logger starts no timer." },
                { name: "setImmediate", message: "The logger starts no timer." },
            ],
        },
    },
    {
        files: ["src/**/*.ts"],
        ignores: ["src/serve.ts"],
        rules: {
            "@typescript-eslint/no-restricted-imports": [
                "error",
                {
                    paths: ["node:http", "http"].map((name) => ({
                        name,
                        message:
                            "Only src/serve.ts imports node:http, so the main entry never loads it.",
                        allowTypeImports: true,
                    })),
                },
            ],
        },
    },
    {
        files: ["tests/**/*.mjs"],
        languageOptions: {
            globals: {
                console: "readonly",
                fetch: "readonly",
                process: "readonly",
                URL: "readonly",
            },
        },
    },
];
