// Test double for axios used by *.check.ts bundles (esbuild --alias:axios=…).
// Each get() waits for the test to release it, so in-flight sharing is observable.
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
const axiosStub = {
    get(url: string): Promise<Resp> {
        calls.push(url);
        return new Promise((resolve, reject) => pending.push({resolve, reject}));
    },
};
export default axiosStub;
