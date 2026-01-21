/**
 * Creates a standardized HTTP error for failed responses.
 */
export function createHttpError(status: number, statusText: string): Error {
    return new Error(`Request failed: ${status} ${statusText}`);
}
