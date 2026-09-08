// ── Log levels ──

export type LogLevel = "debug" | "info" | "warn" | "error";

export const LOG_LEVELS = ["debug", "info", "warn", "error"] as const;

export const LEVEL_PRIORITY: Record<string, number> = {
    debug: 0,
    info: 1,
    warn: 2,
    error: 3,
};
