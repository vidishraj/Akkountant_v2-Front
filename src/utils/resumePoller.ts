/**
 * ak-n18d: after the app opens a Kite / Google sign-in window, watch for the
 * connection to land. The server finishes the sign-in (its own callback), so
 * the app only has to notice: poll every few seconds, skip while the app is
 * hidden (the sign-in sheet is on top), and check at once when it comes back
 * (nudge). Each return extends the window, because a sign-in with 2FA can
 * take minutes. Stops on success or when the window runs out.
 */

export interface ResumePollerOptions {
    /** Resolves true once connected. A rejection counts as "not yet". */
    check: () => Promise<boolean>;
    onDone: (connected: boolean) => void;
    intervalMs?: number;
    windowMs?: number;
    now?: () => number;
    isHidden?: () => boolean;
    setTimer?: (fn: () => void, ms: number) => unknown;
    clearTimer?: (id: unknown) => void;
}

export interface ResumePoller {
    start(): void;
    /** The app is visible / focused again: check now and extend the window. */
    nudge(): void;
    stop(): void;
    readonly running: boolean;
}

export const RESUME_POLL_INTERVAL_MS = 3000;
export const RESUME_POLL_WINDOW_MS = 2 * 60 * 1000;

export function createResumePoller(o: ResumePollerOptions): ResumePoller {
    const intervalMs = o.intervalMs ?? RESUME_POLL_INTERVAL_MS;
    const windowMs = o.windowMs ?? RESUME_POLL_WINDOW_MS;
    const now = o.now ?? (() => Date.now());
    const isHidden = o.isHidden ?? (() => false);
    const setTimer = o.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    const clearTimer = o.clearTimer ?? ((id) => clearTimeout(id as ReturnType<typeof setTimeout>));

    let running = false;
    let deadline = 0;
    let timer: unknown = null;
    let inFlight = false;

    const cancelTimer = () => {
        if (timer !== null) clearTimer(timer);
        timer = null;
    };
    const finish = (connected: boolean) => {
        if (!running) return;
        running = false;
        cancelTimer();
        o.onDone(connected);
    };
    const schedule = () => {
        cancelTimer();
        if (running) timer = setTimer(tick, intervalMs);
    };
    function tick() {
        timer = null;
        if (!running) return;
        if (now() > deadline) {
            finish(false);
            return;
        }
        if (isHidden() || inFlight) {
            schedule();
            return;
        }
        inFlight = true;
        let result: Promise<boolean>;
        try {
            result = o.check();
        } catch {
            result = Promise.resolve(false);
        }
        result.then(
            (ok) => {
                inFlight = false;
                if (!running) return;
                if (ok) finish(true);
                else schedule();
            },
            () => {
                inFlight = false;
                schedule();
            },
        );
    }

    return {
        start() {
            if (running) return;
            running = true;
            deadline = now() + windowMs;
            schedule();
        },
        nudge() {
            if (!running) return;
            deadline = Math.max(deadline, now() + windowMs);
            cancelTimer();
            tick();
        },
        stop() {
            running = false;
            cancelTimer();
        },
        get running() {
            return running;
        },
    };
}
