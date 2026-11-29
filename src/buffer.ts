export interface RingBuffer<T> {
    readonly size: number;
    push(item: T): void;
    at(index: number): T;
    shift(): void;
    retain(keep: (item: T) => boolean): void;
    toArray(keep?: (item: T) => boolean): T[];
    clear(): void;
}

/**
 * Reads a capacity option the way 1.0.2 did, so that existing configurations keep their meaning.
 *
 * A number written as a string counts as a number, and `0`, `NaN` and any value that is not a
 * number set no limit. A negative number keeps nothing.
 *
 * @param value - The requested capacity
 * @param fallback - The capacity to use when the value is missing
 * @returns A whole number of 0 or more, or `Infinity` for a buffer without a limit
 */
export function toCapacity(value: unknown, fallback: number): number {
    if (value === undefined || value === null) return fallback;

    let size: number;

    try {
        size = Math.floor(Number(value));
    } catch {
        return Infinity;
    }

    if (Number.isNaN(size) || size === 0) return Infinity;
    return Math.max(0, size);
}

/**
 * Creates a buffer that keeps the last items pushed, in the order they came.
 *
 * Pushing is constant time: once the buffer is full, the oldest item is overwritten in place.
 * The storage grows with the items, so a large capacity costs nothing until it is used.
 *
 * @param capacity - The most items kept, a whole number of 0 or more or `Infinity`
 * @returns A new, empty {@link RingBuffer}
 */
export function createBuffer<T>(capacity: number): RingBuffer<T> {
    let items: (T | undefined)[] = [];
    let head = 0;
    let count = 0;

    function slot(index: number): number {
        return (head + index) % capacity;
    }

    function push(item: T): void {
        if (capacity === 0) return;

        if (count === capacity) {
            items[head] = item;
            head = (head + 1) % capacity;
            return;
        }

        items[slot(count)] = item;
        count++;
    }

    function at(index: number): T {
        return items[slot(index)] as T;
    }

    function shift(): void {
        if (count === 0) return;

        items[head] = undefined;
        head = (head + 1) % capacity;
        count--;

        if (count === 0) {
            items = [];
            head = 0;
        } else if (head >= 1024 && head * 2 >= items.length) {
            items = toArray();
            head = 0;
        }
    }

    function toArray(keep?: (item: T) => boolean): T[] {
        const out: T[] = [];

        for (let i = 0; i < count; i++) {
            const item = at(i);
            if (!keep || keep(item)) out.push(item);
        }

        return out;
    }

    function retain(keep: (item: T) => boolean): void {
        items = toArray(keep);
        head = 0;
        count = items.length;
    }

    function clear(): void {
        items = [];
        head = 0;
        count = 0;
    }

    return {
        get size() {
            return count;
        },
        push,
        at,
        shift,
        retain,
        toArray,
        clear,
    };
}
