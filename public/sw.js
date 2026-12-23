/* ak-w1o4 (push S-E): Akkountant's ONE service worker, scope "/".
 *
 * Phase 1 is push only (agreed on ak-nzm7 / ak-cgxj): push,
 * notificationclick and pushsubscriptionchange. There is deliberately NO
 * fetch handler, so the network and caching behave exactly as without a
 * service worker. Any later offline caching goes into THIS file (via
 * vite-plugin-pwa injectManifest), never a second worker.
 *
 * Privacy: the server sends {title, body, url, tag, category}. Title and
 * body come from a fixed server table (names allowed, never amounts) and are
 * shown exactly as received. The worker adds no app data to them and logs
 * nothing.
 */

var FALLBACK_TITLE = "Akkountant";
var ICON = "/Logo.png";
// Deep links the server may send (contract); anything else opens /home.
var ALLOWED_PATHS = ["/home", "/wealth-digest", "/investments", "/freelance", "/transactions"];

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

self.addEventListener("install", function () {
    self.skipWaiting();
});

self.addEventListener("activate", function (event) {
    event.waitUntil(self.clients.claim());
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
