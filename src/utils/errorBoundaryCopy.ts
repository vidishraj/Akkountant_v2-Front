// fkqi slice 2, F48: what the app ErrorBoundary says under "Something went wrong."
import {isChunkLoadError} from "./chunkReload.ts";

export const ERROR_BOUNDARY_DETAIL = "This page hit an unexpected error. Try again, or reload the page.";
export const ERROR_BOUNDARY_STALE_DETAIL = "A newer version of the app is available. Reload the page to continue.";

/** Never the raw error message (it can carry URLs, ids or data). */
export function errorBoundaryDetail(error: unknown): string {
    return isChunkLoadError(error) ? ERROR_BOUNDARY_STALE_DETAIL : ERROR_BOUNDARY_DETAIL;
}
