// ── Log levels ──

export type LogLevel = "debug" | "info" | "warn" | "error";

export const LOG_LEVELS = ["debug", "info", "warn", "error"] as const;

export const LEVEL_PRIORITY: Record<string, number> = {
    debug: 0,
    info: 1,
    warn: 2,
    error: 3,
};

/**
 * Looks up the priority of a level, ignoring anything inherited from `Object.prototype`.
 *
 * @param level - The level name to look up
 * @returns The priority of a known level, or `undefined` for any other value
 */
export function priorityOf(level: unknown): number | undefined {
    return typeof level === "string" && Object.hasOwn(LEVEL_PRIORITY, level)
        ? LEVEL_PRIORITY[level]
        : undefined;
}
