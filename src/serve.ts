import http from "node:http";
import type { Logger } from "./types.js";
import { getContext } from "./context.js";
import { startServer } from "./server.js";

export type { ServeContext } from "./server.js";

/**
 * Starts an HTTP server that exposes the logs of a logger as a JSON API.
 *
 * @param logger - A logger made by `createLogger`
 * @param port - The port to listen on (defaults to `3000`)
 * @returns The running {@link http.Server} instance
 */
export function serve(logger: Logger, port: number = 3000): http.Server {
    return startServer(http, getContext(logger), port);
}
