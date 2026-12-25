import React, {Component} from "react";
import {handleChunkError, isChunkLoadError, reloadIfReachable} from "../../utils/chunkReload.ts";

/**
 * ak-7am7 review M1: the Header's lazy dialogs (Jobs, Portfolio visitors,
 * Notifications) render outside the app ErrorBoundary, so a stale chunk after
 * a deploy (or any error inside one) used to blank the whole page. This local
 * boundary keeps it to the dialog: a chunk failure reloads once when that is
 * safe (handleChunkError, guarded, as LazyAgentChat); otherwise, while the
 * dialog is open, a small note offers Retry, Reload page (chunk failures) and
 * Close. Closed → nothing. Opening the dialog again clears the error.
 */
export type DialogFallback = "none" | "note";

/** What the boundary shows: the dialog, a note (failed + open), or nothing (failed + closed). */
export function fallbackFor(failed: boolean, open: boolean): DialogFallback | "children" {
    if (!failed) return "children";
    return open ? "note" : "none";
}

/** Reset the error when the dialog is asked to open again. */
export function shouldReset(failed: boolean, wasOpen: boolean, open: boolean): boolean {
    return failed && open && !wasOpen;
}

interface Props {
    children: React.ReactNode;
    open: boolean;
    onClose: () => void;
    /** "Notifications" → "Notifications didn't load." */
    label: string;
}

export default class LazyDialogBoundary extends Component<Props, {error: Error | null}> {
    state: {error: Error | null} = {error: null};

    static getDerivedStateFromError(error: Error): {error: Error} {
        return {error};
    }

    componentDidCatch(error: Error): void {
        console.error(`${this.props.label} dialog failed to load:`, error.message);
        handleChunkError(error);
    }

    componentDidUpdate(prev: Props): void {
        if (shouldReset(!!this.state.error, prev.open, this.props.open)) this.setState({error: null});
    }

    render() {
        const {error} = this.state;
        const view = fallbackFor(!!error, this.props.open);
        if (view === "children") return this.props.children;
        if (view === "none") return null;
        const chunk = isChunkLoadError(error);
        return (
            <div role="status" style={{
                position: "fixed", right: 16, bottom: 16, zIndex: 1400, display: "flex", gap: 8, alignItems: "center",
                padding: "8px 12px", borderRadius: "var(--radius-sm)", background: "var(--color-surface)",
                color: "var(--color-neutral-300)", fontSize: 12.5, boxShadow: "inset 0 0 0 1px var(--color-neutral-800)",
            }}>
                <span>{this.props.label} didn't load.</span>
                <button type="button" className="btn btn-ghost" onClick={() => this.setState({error: null})}>Retry</button>
                {chunk && (
                    <button type="button" className="btn btn-secondary" onClick={() => void reloadIfReachable()}>Reload page</button>
                )}
                <button type="button" className="btn btn-ghost" onClick={this.props.onClose}>Close</button>
            </div>
        );
    }
}
