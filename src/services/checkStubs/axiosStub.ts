// Test double for axios used by *.check.ts bundles.
// ak-4u7n: install `stubAdapter` as the real axios's adapter (before importing
// the code under test) instead of relying on an esbuild --alias flag: a plain
// `esbuild --bundle` run used the real network, so the check failed and
// fetched live rates. Each request waits for the test to release or fail it,
// so in-flight sharing is observable; nothing ever leaves the machine.
import type {AxiosAdapter, AxiosResponse, InternalAxiosRequestConfig} from "axios";

type Resp = {data: unknown};
export const calls: string[] = [];
let pending: {resolve: (r: Resp) => void; reject: (e: unknown) => void}[] = [];
export function release(data: unknown): void {
    const p = pending;
    pending = [];
    p.forEach((x) => x.resolve({data}));
}
export function fail(): void {
    const p = pending;
    pending = [];
    p.forEach((x) => x.reject(new Error("network")));
}
export const pendingCount = (): number => pending.length;

/** axios adapter: records the URL, then waits for release() / fail(). */
export const stubAdapter: AxiosAdapter = (config: InternalAxiosRequestConfig) => {
    calls.push(String(config.url));
    return new Promise<Resp>((resolve, reject) => pending.push({resolve, reject})).then(
        ({data}): AxiosResponse => ({data, status: 200, statusText: "OK", headers: {}, config}),
    );
};
