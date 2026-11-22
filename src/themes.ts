import type { LogEntry, ThemeColors, ThemeIcons, Theme, CustomTheme, TimeFormat } from "./types.js";
import { reset, ansi } from "./ansi.js";
import { escapeText, toText } from "./sanitize.js";
import { getTimestampValue } from "./timestamp.js";

// ── Theme presets ──

export const defaultIcons: ThemeIcons = {
    success: "\u2713",
    redirect: "\u21bb",
    clientError: "\u2717",
    serverError: "\u2717",
    default: "\u25cf",
};

export const defaultColors: ThemeColors = {
    timestamp: ansi.gray,
    method: ansi.cyan,
    url: ansi.white,
    status2xx: ansi.green,
    status3xx: ansi.blue,
    status4xx: ansi.yellow,
    status5xx: ansi.red,
    duration: ansi.gray,
    group: ansi.magenta,
    key: ansi.gray,
    value: ansi.white,
    levelDebug: ansi.gray,
    levelInfo: ansi.cyan,
    levelWarn: ansi.yellow,
    levelError: ansi.red,
};

export const themes: Record<string, Theme> = {
    minimal: {
        format: "{status} {method} {url}",
        colors: null,
        icons: null,
    },
    colored: {
        format: "{time} {method} {url} {status} {duration}",
        colors: defaultColors,
        icons: null,
    },
    detailed: {
        format: "{time} {level} {icon} {method} {url} \u2192 {status} {duration}",
        colors: defaultColors,
        icons: defaultIcons,
    },
    plain: {
        format: "{time} {method} {url} {status} {duration}",
        colors: null,
        icons: null,
    },
};

/**
 * Resolves a theme identifier or custom config into a full Theme object.
 *
 * @param theme - A preset name, a custom theme config, or `false` to disable
 * @returns The resolved theme, or `null` if theming is disabled
 */
export function resolveTheme(theme: string | CustomTheme | false | undefined): Theme | null {
    if (theme === undefined || theme === false || theme === "") return null;
    if (typeof theme === "string")
        return Object.hasOwn(themes, theme) ? themes[theme] : themes.colored;
    return {
        format: theme.format ?? themes.colored.format,
        colors: theme.colors ? { ...defaultColors, ...theme.colors } : defaultColors,
        icons: theme.icons ? { ...defaultIcons, ...theme.icons } : null,
    };
}

/**
 * Returns the ANSI color code for a given HTTP status code.
 *
 * @param status - The HTTP status code as a string
 * @param colors - The theme color palette, or `null` if colors are disabled
 * @returns The matching ANSI escape sequence, or an empty string
 */
export function getStatusColor(status: string, colors: ThemeColors | null): string {
    if (!colors) return "";
    const code = parseInt(status, 10);
    if (code >= 500) return colors.status5xx ?? "";
    if (code >= 400) return colors.status4xx ?? "";
    if (code >= 300) return colors.status3xx ?? "";
    if (code >= 200) return colors.status2xx ?? "";
    return "";
}

/**
 * Returns the ANSI color code for a given log level.
 *
 * @param level - The log level string
 * @param colors - The theme color palette, or `null` if colors are disabled
 * @returns The matching ANSI escape sequence, or an empty string
 */
export function getLevelColor(level: string, colors: ThemeColors | null): string {
    if (!colors) return "";
    switch (level) {
        case "debug":
            return colors.levelDebug ?? "";
        case "info":
            return colors.levelInfo ?? "";
        case "warn":
            return colors.levelWarn ?? "";
        case "error":
            return colors.levelError ?? "";
        default:
            return "";
    }
}

/**
 * Returns the icon character for a given HTTP status code.
 *
 * @param status - The HTTP status code as a string
 * @param icons - The theme icon set, or `null` if icons are disabled
 * @returns The matching icon, or an empty string
 */
export function getStatusIcon(status: string, icons: ThemeIcons | null): string {
    if (!icons) return "";
    const code = parseInt(status, 10);
    if (code >= 500) return icons.serverError ?? icons.default ?? "";
    if (code >= 400) return icons.clientError ?? icons.default ?? "";
    if (code >= 300) return icons.redirect ?? icons.default ?? "";
    if (code >= 200) return icons.success ?? icons.default ?? "";
    return icons.default ?? "";
}

/**
 * Formats the timestamp of a log entry according to the given time format.
 *
 * @param entry - The log entry containing a timestamp field
 * @param timeFormat - The desired output format (defaults to `"time"`)
 * @returns The formatted time string, or an empty string if no timestamp is found
 */
export function formatTime(entry: LogEntry, timeFormat: TimeFormat = "time"): string {
    const ts = getTimestampValue(entry);
    if (!ts) return "";
    const d = new Date(ts);
    if (Number.isNaN(d.getTime())) return "";

    if (typeof timeFormat === "function") return timeFormat(d);

    switch (timeFormat) {
        case "iso":
            return d.toISOString();
        case "locale":
            return d.toLocaleString();
        case "date": {
            const yyyy = d.getFullYear();
            const mo = String(d.getMonth() + 1).padStart(2, "0");
            const dd = String(d.getDate()).padStart(2, "0");
            return `${yyyy}-${mo}-${dd}`;
        }
        case "datetime": {
            const yyyy = d.getFullYear();
            const mo = String(d.getMonth() + 1).padStart(2, "0");
            const dd = String(d.getDate()).padStart(2, "0");
            const hh = String(d.getHours()).padStart(2, "0");
            const mm = String(d.getMinutes()).padStart(2, "0");
            const ss = String(d.getSeconds()).padStart(2, "0");
            return `${yyyy}-${mo}-${dd} ${hh}:${mm}:${ss}`;
        }
        case "utc":
            return d.toUTCString();
        case "time":
        default: {
            const hh = String(d.getHours()).padStart(2, "0");
            const mm = String(d.getMinutes()).padStart(2, "0");
            const ss = String(d.getSeconds()).padStart(2, "0");
            return `${hh}:${mm}:${ss}`;
        }
    }
}

/**
 * Looks up the first matching field from a list of candidate key names (case-insensitive).
 *
 * @param entry - The log entry to search
 * @param names - Lowercase candidate key names to match against
 * @returns The stringified field value, or an empty string if no match is found
 */
export function findField(entry: LogEntry, names: string[]): string {
    for (const name of names) {
        for (const key of Object.keys(entry)) {
            if (key.toLowerCase() === name) return toText(entry[key]);
        }
    }
    return "";
}

/**
 * Formats a log entry into a styled terminal string using the given theme.
 *
 * Values are escaped and substituted in a single pass, so none can add a line, a color or a
 * placeholder, while the output of a time format function is printed as it is.
 *
 * @param entry - The log entry to format
 * @param theme - The theme defining format, colors, and icons
 * @param groupName - Optional group label to prepend
 * @param timeFormat - Optional time format override
 * @returns The formatted, colorized output line
 */
export function formatEntry(
    entry: LogEntry,
    theme: Theme,
    groupName?: string,
    timeFormat?: TimeFormat,
): string {
    const { format, colors, icons } = theme;
    const c = (color: string | undefined, text: string): string =>
        colors && color && text ? `${color}${text}${reset}` : text;
    const field = (names: string[]): string => escapeText(findField(entry, names));

    const time = toText(formatTime(entry, timeFormat));
    const level = field(["level"]);
    const method = field(["method", "httpmethod", "http_method", "verb"]);
    const url = field(["url", "path", "endpoint", "route", "uri"]);
    const status = field(["status", "statuscode", "status_code", "code"]);
    const duration = field([
        "duration",
        "elapsed",
        "latency",
        "responsetime",
        "response_time",
        "ms",
    ]);
    const icon = getStatusIcon(status, icons);

    const values = new Map<string, string>([
        ["time", c(colors?.timestamp, time)],
        ["level", c(getLevelColor(level, colors), level ? level.toUpperCase() : "")],
        ["method", c(colors?.method, method)],
        ["url", c(colors?.url, url)],
        ["status", c(getStatusColor(status, colors), status)],
        ["duration", c(colors?.duration, duration)],
        ["icon", c(getStatusColor(status, colors), icon)],
    ]);

    let line = format.replace(/\{(\w+)\}/g, (match, name: string) => values.get(name) ?? match);

    if (groupName) {
        line = `${c(colors?.group, `[${escapeText(toText(groupName))}]`)} ${line}`;
    }

    return line.replace(/ {2,}/g, " ").trim();
}
