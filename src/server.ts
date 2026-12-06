import { createRequire } from "node:module";
import type http from "node:http";
import type { LogEntry } from "./types.js";
import { priorityOf } from "./levels.js";
import { sortLogs, filterLogs } from "./filters.js";

// ── HTTP server ──

export interface ServeContext {
    getLogs(): LogEntry[];
    cleanup(): void;
    defaultSort: string;
    defaultOrder: "asc" | "desc";
    cors: string;
}

export type HttpModule = typeof http;

/**
 * Gets the `node:http` module without importing it, so that loading the logger never pulls it.
 *
 * @returns The `node:http` module of the running Node.js
 */
export function loadHttp(): HttpModule {
    // Any absolute path can resolve a built-in, and a CommonJS bundle has no module URL
    return createRequire(process.execPath)("node:http") as HttpModule;
}

/**
 * Builds the request listener that exposes the logs as a JSON API.
 *
 * @param ctx - The serve context providing log access and configuration
 * @returns A listener to give to `http.createServer`
 */
export function createHandler(
    ctx: ServeContext,
): (req: http.IncomingMessage, res: http.ServerResponse) => void {
    const corsHeaders: Record<string, string> = {
        "Access-Control-Allow-Origin": ctx.cors,
        "Access-Control-Allow-Methods": "GET, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type",
    };

    const handle = (req: http.IncomingMessage, res: http.ServerResponse): void => {
        if (req.method === "OPTIONS") {
            res.writeHead(204, corsHeaders);
            res.end();
            return;
        }

        let url: URL;

        try {
            url = new URL(req.url ?? "/", "http://localhost");
        } catch {
            res.writeHead(400, corsHeaders);
            res.end();
            return;
        }

        if (req.method === "GET" && url.pathname === "/") {
            ctx.cleanup();

            const params = Object.fromEntries(url.searchParams);
            const order = (params.order as "asc" | "desc") ?? ctx.defaultOrder;
            const sort = params.sort ?? ctx.defaultSort;
            const raw = params.limit ? parseInt(params.limit, 10) : NaN;
            const limit = Number.isFinite(raw) && raw > 0 ? raw : null;

            const filters: Record<string, string> = {};
            for (const [key, value] of Object.entries(params)) {
                if (!["order", "sort", "limit"].includes(key)) {
                    filters[key] = value;
                }
            }

            let result = ctx.getLogs();

            const minPriority = priorityOf(filters.level);

            if (minPriority !== undefined) {
                result = result.filter((entry) => (priorityOf(entry.level) ?? 1) >= minPriority);
                delete filters.level;
            }

            result = filterLogs(result, filters);
            result = sortLogs(result, sort, order);
            if (limit && limit > 0) result = result.slice(0, limit);

            res.writeHead(200, { ...corsHeaders, "Content-Type": "application/json" });
            res.end(JSON.stringify(result));
            return;
        }

        if (req.method === "GET" && url.pathname === "/health") {
            ctx.cleanup();
            res.writeHead(200, { ...corsHeaders, "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: true, count: ctx.getLogs().length }));
            return;
        }

        res.writeHead(404, corsHeaders);
        res.end();
    };

    return (req, res) => {
        try {
            handle(req, res);
        } catch {
            if (!res.headersSent) res.writeHead(500, corsHeaders);
            res.end();
        }
    };
}

/**
 * Creates and starts an HTTP server that exposes the logs as a JSON API.
 *
 * @param http - The `node:http` module to create the server with
 * @param ctx - The serve context providing log access and configuration
 * @param port - The port to listen on (defaults to `3000`)
 * @returns The running {@link http.Server} instance
 */
export function startServer(http: HttpModule, ctx: ServeContext, port: number = 3000): http.Server {
    const server = http.createServer(createHandler(ctx));

    server.listen(port, () => {
        console.log(`[logger.ts] Serving on http://localhost:${port}`);
    });

    return server;
}

/**
 * Creates and starts an HTTP server that exposes the logs as a JSON API.
 *
 * @param ctx - The serve context providing log access and configuration
 * @param port - The port to listen on (defaults to `3000`)
 * @returns The running {@link http.Server} instance
 */
export function createServer(ctx: ServeContext, port: number = 3000): http.Server {
    return startServer(loadHttp(), ctx, port);
}
