// Checks for the setupAxiosInterceptors install-once guard (ak-ds0q). No test runner.
// AxiosConfig pulls in Firebase, which reads import.meta.env at import time, so
// the check bundle supplies DUMMY placeholder values (no real config/secrets):
//   npx esbuild src/services/axiosInterceptors.check.ts --bundle --platform=node --format=esm \
//     --packages=external \
//     --define:import.meta.env='{"VITE_APP_FIREBASE_APIKEY":"check-dummy","VITE_APP_FIREBASE_AUTHDOMAIN":"check.invalid","VITE_APP_FIREBASE_PROJECTID":"check-dummy","MODE":"test","DEV":false,"PROD":false}' \
//     --outfile=node_modules/.cache/axiosInterceptors.check.mjs && node node_modules/.cache/axiosInterceptors.check.mjs
import axios, {axiosInterceptorsInstalled, setupAxiosInterceptors} from "./AxiosConfig.tsx";

let failures = 0;
const check = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        console.log(`ok   ${label}`);
        return;
    }
    failures += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
};

type WithHandlers = {handlers?: unknown[]};
const count = (m: unknown) => ((m as WithHandlers).handlers ?? []).filter(Boolean).length;
const req0 = count(axios.interceptors.request);
const res0 = count(axios.interceptors.response);

check("not installed before the first call", axiosInterceptorsInstalled(), false);
setupAxiosInterceptors();
const req1 = count(axios.interceptors.request);
const res1 = count(axios.interceptors.response);
check("first call installs at least one request + response interceptor", [req1 > req0, res1 > res0], [true, true]);
// App re-renders many times per session; each render calls setup again.
for (let i = 0; i < 25; i++) setupAxiosInterceptors();
check("25 more calls add nothing (request)", count(axios.interceptors.request), req1);
check("25 more calls add nothing (response)", count(axios.interceptors.response), res1);
check("installed flag set", axiosInterceptorsInstalled(), true);

if (failures > 0) {
    console.log(`\n${failures} axiosInterceptors check(s) FAILED`);
    process.exit(1);
}
console.log("\nAll axiosInterceptors checks passed");
