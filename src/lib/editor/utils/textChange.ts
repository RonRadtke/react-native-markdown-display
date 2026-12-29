/** How many of `limit` characters two texts share from one side on. Compares whole pieces, halving them where they differ: a loop over the characters takes milliseconds in a long text. */
const countSame = (limit: number, isSame: (from: number, to: number) => boolean): number => {
    let low = 0;
    let high = limit;

    while (low < high) {
        const middle = Math.ceil((low + high) / 2);

        if (isSame(low, middle)) {
            low = middle;
        } else {
            high = middle - 1;
        }
    }

    return low;
};

/** What a change replaced: `removed` characters of the previous text at `start` became `inserted` (the common start and end are cut off). */
export const textChange = (previous: string, next: string): {inserted: string; removed: number; start: number} => {
    const start = countSame(Math.min(previous.length, next.length), (from, to) => previous.slice(from, to) === next.slice(from, to));
    const end = countSame(Math.min(previous.length, next.length) - start, (from, to) => previous.slice(previous.length - to, previous.length - from) === next.slice(next.length - to, next.length - from));

    return {inserted: next.slice(start, next.length - end), removed: previous.length - start - end, start};
};
