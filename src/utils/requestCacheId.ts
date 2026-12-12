// ak-4wg4: axios-cache-interceptor ids for investmentService.
//
// The cache id must NOT include the `clearCacheEntry` flag. The request
// interceptor (services/AxiosConfig) removes `config.id` from storage when
// the flag is set; an id built WITH the flag named the refresh request's own
// (never-populated) entry, so the normal entry survived and kept serving
// stale totals after a refresh / delete / upload.

export function requestCacheId(endpoint: string, params?: Record<string, unknown> | null): string {
    const rest: Record<string, unknown> = {...(params || {})};
    delete rest.clearCacheEntry;
    return `${endpoint}-${JSON.stringify(rest)}`;
}
