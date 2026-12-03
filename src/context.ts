import type { Logger } from "./types.js";
import type { ServeContext } from "./server.js";

const contexts = new WeakMap<Logger, ServeContext>();

/**
 * Remembers what the server needs to read a logger.
 *
 * @param logger - The logger that was just created
 * @param ctx - The serve context of the logger
 * @returns Nothing
 */
export function setContext(logger: Logger, ctx: ServeContext): void {
    contexts.set(logger, ctx);
}

/**
 * Gets what the server needs to read a logger.
 *
 * @param logger - A logger made by `createLogger`
 * @returns The serve context of the logger
 */
export function getContext(logger: Logger): ServeContext {
    const ctx = contexts.get(logger);

    if (!ctx) {
        throw new TypeError("serve() needs a logger made by createLogger()");
    }

    return ctx;
}
