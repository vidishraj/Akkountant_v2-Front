/* ak-w1o4 (push S-E): Akkountant's ONE service worker, scope "/".
 *
 * Push: push, notificationclick and pushsubscriptionchange (ak-nzm7 / ak-cgxj).
 *
 * ak-kw2c (cgxj b3 P2-4, option A): offline cold launch. The build replaces
 * PRECACHE with the app shell (index.html, JS/CSS chunks, woff2, manifest +
 * icons; src/utils/precache.ts), so an installed app launched offline opens
 * its own shell and the app shows its offline state. App CODE only: /api,
 * other origins and everything not in the list go straight to the network
 * and are never stored, so no financial data is ever cached here.
 * - Navigations: network first; the cached shell only when the network
 *   fails or answers 5xx, or after NAV_TIMEOUT_MS when the device reports
 *   offline (a slow online launch waits for the server: never an old shell).
 * - Shell files: from the cache (their names are content-hashed). An HTML
 *   answer for a JS/CSS/font file (SPA fallback) is never stored, and
 *   index.html is stored only after every file it boots is cached.
 * - A new worker installs in the background and WAITS: the app's
 *   "Update ready · Reload" sends akk-skip-waiting (no reload of its own),
 *   otherwise it takes over on the next cold launch.
 * Any later caching goes into THIS file too, never a second worker.
 *
 * Privacy: the server sends {title, body, url, tag, category}. Title and
 * body come from a fixed server table (names allowed, never amounts) and are
 * shown exactly as received. The worker adds no app data to them and logs
 * nothing.
 */

var FALLBACK_TITLE = "Akkountant";
var ICON = "/Logo.png";
// Deep links the server may send (contract); anything else opens /home.
var ALLOWED_PATHS = ["/home", "/wealth-digest", "/investments", "/freelance", "/transactions", "/backups"];

/** A same-origin in-app path from the payload, else "/home". */
function safePath(url) {
    if (typeof url !== "string" || url.charAt(0) !== "/" || url.charAt(1) === "/" || url.charAt(1) === "\\") return "/home";
    var u;
    try {
        u = new URL(url, self.location.origin);
    } catch (e) {
        return "/home";
    }
    if (u.origin !== self.location.origin) return "/home";
    for (var i = 0; i < ALLOWED_PATHS.length; i++) {
        var p = ALLOWED_PATHS[i];
        if (u.pathname === p || u.pathname.indexOf(p + "/") === 0) return u.pathname + u.search;
    }
    return "/home";
}

/** The notification to show for a push. Text is taken as received. */
function notificationFor(data) {
    var d = data && typeof data === "object" ? data : {};
    var title = typeof d.title === "string" && d.title.trim() ? d.title : FALLBACK_TITLE;
    var options = {
        body: typeof d.body === "string" ? d.body : "",
        icon: ICON,
        data: {url: safePath(d.url)},
    };
    if (typeof d.tag === "string" && d.tag) options.tag = d.tag;
    return {title: title, options: options};
}

// ── ak-kw2c: app-shell precache ─────────────────────────────────────────
// Replaced at build time (vite.config.ts → src/utils/precache.ts). The dev
// server serves this default: nothing precached, the fetch handler idles.
var PRECACHE = /*__AKK_PRECACHE__*/{"version": "dev", "entries": []};
var CACHE_PREFIX = "akk-shell-";
var CACHE_NAME = CACHE_PREFIX + PRECACHE.version;
var SHELL_URL = "/index.html";
var NAV_TIMEOUT_MS = 3000;
var PRECACHED = {};
for (var pi = 0; pi < PRECACHE.entries.length; pi++) PRECACHED[PRECACHE.entries[pi].url] = PRECACHE.entries[pi];

// Never answered by the worker: the API, and the server-side OAuth callbacks
// (ak-n18d) in case they arrive same-origin without /api; a shell there
// would swallow the sign-in.
var NETWORK_PATHS = ["/api", "/kite/callback", "/google/callback"];
function isNetworkPath(p) {
    for (var i = 0; i < NETWORK_PATHS.length; i++) {
        if (p === NETWORK_PATHS[i] || p.indexOf(NETWORK_PATHS[i] + "/") === 0) return true;
    }
    return false;
}

/** "navigate" | "precache" | "network" (= not handled: the browser fetches as without a worker). */
function routeFor(method, href, mode, origin) {
    if (method !== "GET" || PRECACHE.entries.length === 0) return "network";
    var u;
    try {
        u = new URL(href);
    } catch (e) {
        return "network";
    }
    if (u.origin !== origin) return "network";
    if (isNetworkPath(u.pathname)) return "network";
    if (mode === "navigate") return "navigate";
    // The app's own index.html fetch (the new-build check) must reach the server.
    if (u.pathname !== SHELL_URL && !u.search && PRECACHED[u.pathname]) return "precache";
    return "network";
}

/**
 * Same-origin files index.html loads at boot (module scripts, modulepreload
 * and stylesheet links), or null when one isn't in this precache (a
 * mid-deploy mix) or there are none. Other origins (the Google Fonts CSS) are
 * not ours to require.
 */
function shellFiles(html) {
    var re = /<(?:script\b[^>]*\bsrc|link\b[^>]*\bhref)\s*=\s*["']([^"']+\.(?:js|css))["']/gi;
    var m, out = [];
    while ((m = re.exec(html))) {
        var u;
        try {
            u = new URL(m[1], self.location.origin);
        } catch (e) {
            return null;
        }
        if (u.origin !== self.location.origin) continue;
        if (!PRECACHED[u.pathname]) return null;
        out.push(u.pathname);
    }
    return out.some(function (p) { return /\.js$/.test(p); }) ? out : null;
}

/** An HTML body for a non-HTML file is a server/SPA fallback page, never the file. */
function isHtml(res) {
    return /text\/html/i.test(res.headers.get("Content-Type") || "");
}

/** A storable copy: a redirected response can't answer a navigation. */
function storable(res) {
    if (!res.redirected) return Promise.resolve(res);
    return res.blob().then(function (body) {
        return new Response(body, {status: res.status, statusText: res.statusText, headers: res.headers});
    });
}

function precacheEntry(cache, entry) {
    return cache.match(entry.url, {ignoreVary: true}).then(function (have) {
        if (have) return null;
        // Hashed files never change: reuse the copy an older shell cache holds.
        var reuse = entry.revision === null ? caches.match(entry.url, {ignoreVary: true}) : Promise.resolve(null);
        return reuse.then(function (old) {
            if (old) return cache.put(entry.url, old);
            return fetch(new Request(entry.url, {cache: "reload", credentials: "same-origin"})).then(function (res) {
                if (!res.ok) return null;
                if (entry.url !== SHELL_URL) {
                    if (isHtml(res)) return null; // SPA fallback for a missing file: don't poison the cache
                    return storable(res).then(function (r) { return cache.put(entry.url, r); });
                }
                return res.text().then(function (html) {
                    var need = shellFiles(html);
                    if (!need) return null;
                    // Only a shell whose boot files are ALL cached can open offline.
                    return Promise.all(need.map(function (p) {
                        return cache.match(p, {ignoreVary: true});
                    })).then(function (hits) {
                        if (hits.some(function (h) { return !h; })) return null;
                        return cache.put(entry.url, new Response(html, {headers: {"Content-Type": "text/html; charset=utf-8"}}));
                    });
                });
            });
        });
    }).catch(function () {
        return null; // best effort: a missing file just isn't available offline
    });
}

self.addEventListener("install", function (event) {
    // Never fails the install (push must keep working); waits for the app's
    // Update-ready prompt or the next cold launch before taking over.
    if (PRECACHE.entries.length === 0) return;
    // index.html last: it is stored only once the files it boots are cached.
    event.waitUntil(caches.open(CACHE_NAME).then(function (cache) {
        var files = PRECACHE.entries.filter(function (e) { return e.url !== SHELL_URL; });
        return Promise.all(files.map(function (e) { return precacheEntry(cache, e); })).then(function () {
            return PRECACHED[SHELL_URL] ? precacheEntry(cache, PRECACHED[SHELL_URL]) : null;
        });
    }).catch(function () {
        return null;
    }));
});

self.addEventListener("activate", function (event) {
    event.waitUntil(caches.keys().then(function (keys) {
        return Promise.all(keys.filter(function (k) {
            return k.indexOf(CACHE_PREFIX) === 0 && k !== CACHE_NAME;
        }).map(function (k) {
            return caches.delete(k);
        }));
    }).catch(function () {
        return null;
    }).then(function () {
        return self.clients.claim();
    }));
});

self.addEventListener("message", function (event) {
    var d = event.data;
    if (d && typeof d === "object" && d.type === "akk-skip-waiting") self.skipWaiting();
});

function cachedShell() {
    return caches.open(CACHE_NAME).then(function (cache) {
        return cache.match(SHELL_URL, {ignoreVary: true});
    }).catch(function () {
        return undefined;
    });
}

function isOffline() {
    return typeof self.navigator !== "undefined" && self.navigator !== null && self.navigator.onLine === false;
}

function navigate(request) {
    var net = fetch(request);
    var settled = net.then(function (res) {
        return {res: res};
    }, function () {
        return {res: null};
    });
    var timer = new Promise(function (resolve) {
        setTimeout(function () {
            resolve({timeout: true});
        }, NAV_TIMEOUT_MS);
    });
    var answer = function (o) {
        if (o.res && o.res.status < 500) return o.res;
        // Unreachable or server down: the cached shell (the app shows its offline state).
        return cachedShell().then(function (hit) {
            if (hit) return hit;
            // No shell yet: behave as without a worker (server error / browser error).
            return o.res || net;
        });
    };
    return Promise.race([settled, timer]).then(function (o) {
        if (!o.timeout) return answer(o);
        // Slow but online: keep waiting for the server, so a slow launch
        // never opens an older shell. Only a device that says it is offline
        // gets the cached shell early.
        if (!isOffline()) return settled.then(answer);
        return cachedShell().then(function (hit) {
            return hit || settled.then(answer);
        });
    });
}

function fromPrecache(request) {
    return caches.open(CACHE_NAME).then(function (cache) {
        return cache.match(request, {ignoreVary: true});
    }).catch(function () {
        return undefined;
    }).then(function (hit) {
        return hit || fetch(request);
    });
}

self.addEventListener("fetch", function (event) {
    var req = event.request;
    var route = routeFor(req.method, req.url, req.mode, self.location.origin);
    if (route === "navigate") event.respondWith(navigate(req));
    else if (route === "precache") event.respondWith(fromPrecache(req));
});

self.addEventListener("push", function (event) {
    var data = null;
    try {
        data = event.data ? event.data.json() : null;
    } catch (e) {
        data = null;
    }
    var n = notificationFor(data);
    // Always show one: iOS/Chrome revoke push for silent pushes.
    event.waitUntil(self.registration.showNotification(n.title, n.options));
});

self.addEventListener("notificationclick", function (event) {
    event.notification.close();
    var path = safePath(event.notification.data && event.notification.data.url);
    event.waitUntil(
        self.clients.matchAll({type: "window", includeUncontrolled: true}).then(function (list) {
            for (var i = 0; i < list.length; i++) {
                var c = list[i];
                if (new URL(c.url).origin === self.location.origin) {
                    // The open app routes in place (PushBridge), keeping its state.
                    c.postMessage({type: "akk-navigate", url: path});
                    return c.focus ? c.focus() : undefined;
                }
            }
            return self.clients.openWindow(path);
        })
    );
});

self.addEventListener("pushsubscriptionchange", function (event) {
    // The worker has no sign-in, so it can't call the API itself: it
    // re-subscribes with the same key and asks any open app to re-register.
    // With no window open, the app re-registers on its next launch.
    var old = event.oldSubscription;
    var key = old && old.options ? old.options.applicationServerKey : null;
    event.waitUntil(
        Promise.resolve(event.newSubscription || (key
            ? self.registration.pushManager.subscribe({userVisibleOnly: true, applicationServerKey: key})
            : null))
            .catch(function () {
                return null;
            })
            .then(function () {
                return self.clients.matchAll({type: "window", includeUncontrolled: true});
            })
            .then(function (list) {
                for (var i = 0; i < list.length; i++) list[i].postMessage({type: "akk-push-resync"});
            })
    );
});
