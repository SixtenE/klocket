/**
 * Returns the first item matching the predicate, if any.
 */
export function findFirst<T>(
    items: T[],
    predicate: (item: T) => boolean
): T | undefined {
    return items.find(predicate);
}
