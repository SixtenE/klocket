/**
 * Extracts a trailing numeric ID from a URL-like string.
 */
export function getTrailingNumberId(value: string): string | null {
    const match = value.match(/\/(\d+)(?:$|[/?#])/);
    return match?.[1] ?? null;
}
