import type { LogEntry, LoggerEvent, EventCallback } from "./types.js";

export interface EventBus {
    on(event: LoggerEvent, callback: EventCallback): void;
    off(event: LoggerEvent, callback: EventCallback): void;
    emit(event: LoggerEvent, data?: LogEntry): void;
}

/**
 * Creates an event bus that keeps its listeners apart from any other bus.
 *
 * @returns A new {@link EventBus} with no listener
 */
export function createEventBus(): EventBus {
    const listeners = new Map<LoggerEvent, EventCallback[]>();

    function on(event: LoggerEvent, callback: EventCallback): void {
        if (!listeners.has(event)) listeners.set(event, []);
        listeners.get(event)!.push(callback);
    }

    function off(event: LoggerEvent, callback: EventCallback): void {
        if (!listeners.has(event)) return;
        const cbs = listeners.get(event)!.filter((cb) => cb !== callback);
        listeners.set(event, cbs);
    }

    function emit(event: LoggerEvent, data?: LogEntry): void {
        if (!listeners.has(event)) return;
        for (const cb of listeners.get(event)!) {
            cb(data);
        }
    }

    return { on, off, emit };
}
