import {lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState} from "react";
import {createPortal} from "react-dom";
import {fetchPersonalName} from "../../services/transactionService";
import {Link, useLocation, useNavigate} from "react-router-dom";
import {getAuth} from "firebase/auth";
import {useAuth} from "../../contexts/AuthContext";
import {useMessage} from "../../contexts/MessageContext";
import {useWealthDigest} from "../../contexts/WealthDigestContext";
import {useKite} from "../../contexts/KiteContext";
import AgentHeaderInput from "./AgentHeaderInput";
import {AgentType} from "../../services/agentService";
import ChangepasswordDialog from "../ChangePasswordDialog/ChangepasswordDialog";
import {readOpenParam} from "../../utils/openParam.ts";
import FileTimestampsDialog from "../FileTimestampsDialog/FileTimestampsDialog";
import SignOutDialog from "../AccountDialog/SignOutDialog";
import KiteConnectDialog from "./KiteConnectDialog";
import {forgetPushHere} from "../../services/pushService";
import {useAgentChatBridge} from "../../contexts/AgentChatBridgeContext";
import {useAttentionItems} from "../../hooks/useAttentionItems";
import {HOME_ATTENTION_ID, onPageInboxText} from "../../utils/attentionItems.ts";
import styles from "./Header.module.scss";
import {useEverOpened} from "../../hooks/useEverOpened";
import LazyDialogBoundary from "../LazyDialogBoundary/LazyDialogBoundary.tsx";

// ak-7am7: rarely opened dialogs load on first open (not in the entry chunk).
const JobsDialog = lazy(() => import("../JobsDialogComponent/JobsDialogComponent"));
const PortfolioVisitorsModal = lazy(() => import("../PortfolioVisitorsModal/PortfolioVisitorsModal"));
const NotificationsDialog = lazy(() => import("../Push/NotificationsDialog"));
import {useAmountsHidden} from "../../contexts/PrivacyContext";
import useMenuKeyboard from "../../hooks/useMenuKeyboard";
import useMediaQuery from "../../hooks/useMediaQuery";
import {useBackToClose} from "../../hooks/useBackToClose";
import {markExplicitSignOut} from "../../services/authHold";
import {fetchUserSettings, notifyUserSettingsChanged, saveUserSettings} from "../../services/userSettingsService";

/**
 * FE-1 (ak-1myo) Global shell header. Ports the design's Home.dc.html
 * header (lines 19-61) to React + Nocturne tokens. The same instance
 * mounts on every authenticated page via main.tsx's layout.
 *
 * Structure matches the design verbatim:
 *   [Ak chip + Akkountant wordmark] [primary nav … | · | secondary nav]
 *   <flex spacer> [Ask input (Investments only)] [<Area> assistant pill]
 *   [bell + count] [avatar]
 *
 * ak-rns8 (2026-11-24 design): nav order Home, Wealth Digest(•),
 * Investments, Transactions | Freelance, Files; a per-page assistant pill
 * that opens that page's AgentChat via the bridge (open_drawer); the inbox
 * lists real attention items (utils/attentionItems, shared with Home's
 * alerts strip) with a count badge; AccountMenu header copy.
 *
 * Mobile collapse: below 720px the primary nav collapses into a ph-list
 * button that opens a dropdown of every link.
 *
 * ak-2n09 settings restore: the pre-FE-1 Settings drawer surfaced three
 * admin affordances (Jobs / File timestamps / Portfolio visitors) that
 * FE-1 dropped. The Overseer confirmed these are still-used — this
 * commit re-wires them into the avatar menu as an admin cluster sitting
 * above the Change-password + Sign-out rows. The two pre-existing
 * dialogs (JobsDialog, PortfolioVisitorsModal) remain MUI-rendered for
 * now; a Nocturne rewrite of those large (~1,320 LOC combined) surfaces
 * is flagged for follow-up beads. The new FileTimestampsDialog is
 * Nocturne-native from day 1 (no pre-existing wrapper to inherit).
 */

interface NavItem {
    label: string;
    href: string;
    group: "primary" | "secondary";
    unread?: boolean;
}

// ak-rns8: order + grouping per the 2026-11-24 design (all headers):
// primary Home, Wealth Digest (unread dot), Investments, Transactions;
// divider; secondary (smaller) Freelance, Files.
const NAV_ITEMS: NavItem[] = [
    {label: "Home", href: "/home", group: "primary"},
    {label: "Wealth Digest", href: "/wealth-digest", group: "primary"},
    {label: "Investments", href: "/investments", group: "primary"},
    {label: "Transactions", href: "/transactions", group: "primary"},
    {label: "Freelance", href: "/freelance", group: "secondary"},
    {label: "Files", href: "/files", group: "secondary"},
];

// ak-rns8: per-page assistant pill label (design: "Transactions assistant",
// "Freelance assistant"; Investments says "Assistant" next to its Ask input).
// ak-8yzz: "Assistant" now names the app-wide main Assistant (its own
// button on every page), so the Investments page pill says what it is.
const ASSISTANT_LABEL: Record<AgentType, string> = {
    transaction: "Transactions assistant",
    investment: "Investments assistant",
    freelance: "Freelance assistant",
    main: "Assistant",
};

// Between the phone layout and the nav collapse (601-1240px) both pills are
// icon-only, so the page one keeps a short page name to tell them apart.
const ASSISTANT_SHORT: Record<AgentType, string> = {
    transaction: "Transactions",
    investment: "Investments",
    freelance: "Freelance",
    main: "Assistant",
};

// ak-wxzw (F11): once the pills go icon-only (≤1240px, and wider bands where
// the row is tight) the page and main assistants showed two identical
// sparkles. The page pill swaps to its area's icon there (next to the short
// name at 601-1240px, and in the phone Menu entry); the main Assistant keeps
// the sparkle.
const PAGE_ASSISTANT_ICON: Record<Exclude<AgentType, "main">, string> = {
    transaction: "ph-receipt",
    investment: "ph-chart-line-up",
    freelance: "ph-briefcase",
};

// ak-dsva (mobile S-B): at phone widths the header keeps the Ak chip, an
// icon Menu, the main Assistant, the Kite chip, the inbox and the avatar.
// The page assistant moves into the Menu dropdown and Hide amounts into the
// avatar menu, so nothing is clipped at 360-414px. Matches the SCSS 600px rule.
const PHONE_QUERY = "(max-width: 600px)";

const Header = () => {
    const navigate = useNavigate();
    const location = useLocation();
    const {currentUser, loading} = useAuth();
    const {setPayload} = useMessage();
    const {hasUnread: hasUnreadDigest} = useWealthDigest();
    const {state: kiteState, beginReconnect, prefetchLoginUrl} = useKite();
    const {setCommand} = useAgentChatBridge();

    const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
    const [inboxOpen, setInboxOpen] = useState(false);
    const [avatarOpen, setAvatarOpen] = useState(false);
    // ak-glom a11y: keyboard for the account menu (focus in, arrows, Esc back to the avatar).
    const avatarTriggerRef = useRef<HTMLButtonElement | null>(null);
    const avatarPanelRef = useRef<HTMLDivElement | null>(null);
    const closeAvatarMenu = useCallback(() => setAvatarOpen(false), []);
    useMenuKeyboard(avatarOpen, avatarPanelRef, avatarTriggerRef, closeAvatarMenu);
    // ak-n18d: the phone back button closes the open header menu.
    const closeMobileMenu = useCallback(() => setMobileMenuOpen(false), []);
    useBackToClose(mobileMenuOpen, closeMobileMenu);
    useBackToClose(avatarOpen, closeAvatarMenu);
    // ak-3w6f: 'Change password' dialog folded into the avatar menu so the
    // in-app password-change capability preserved from the retired Settings
    // drawer. The dialog manages its own MUI backdrop + submit flow; this
    // state only gates its mount/visibility.
    const [changePasswordOpen, setChangePasswordOpen] = useState(false);
    // ak-2n09: three admin surfaces re-wired into the avatar menu.
    // Each state gates the mount/visibility of its own dialog component.
    const [jobsOpen, setJobsOpen] = useState(false);
    const [timestampsOpen, setTimestampsOpen] = useState(false);
    const [visitorsOpen, setVisitorsOpen] = useState(false);
    // ak-c2f9: "Connect to Zerodha Kite" confirm (design dlg "kite").
    const [kiteDialogOpen, setKiteDialogOpen] = useState(false);
    // ak-w1o4: Settings › Notifications (push).
    const [notificationsOpen, setNotificationsOpen] = useState(false);
    const jobsMounted = useEverOpened(jobsOpen);
    const visitorsMounted = useEverOpened(visitorsOpen);
    const notificationsMounted = useEverOpened(notificationsOpen);
    const headerRef = useRef<HTMLElement | null>(null);
    const compact = useMediaQuery(PHONE_QUERY);

    // Per-page agent input — same gating as before: null on Home (omni lives
    // in-page), rendered inline on content pages that have a scoped agent.
    const activeAgentType: Exclude<AgentType, "main"> | null = useMemo(() => {
        const p = location.pathname;
        if (p.startsWith("/transactions")) return "transaction";
        if (p.startsWith("/investments")) return "investment";
        if (p.startsWith("/freelance")) return "freelance";
        return null;
    }, [location.pathname]);

    // ak-nzm7 P2-2: ?open=jobs (job_stopped notification) opens the Jobs
    // dialog once signed in, then the param is consumed. Also fires when a
    // tapped notification navigates in place (PushBridge).
    useEffect(() => {
        if (loading || !currentUser) return;
        const {open, rest} = readOpenParam(location.search);
        if (open !== "jobs") return;
        setJobsOpen(true);
        navigate({pathname: location.pathname, search: rest, hash: location.hash}, {replace: true});
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [location.search, loading, currentUser]);

    // Close popovers on route change (user navigated into the thing).
    useEffect(() => {
        setMobileMenuOpen(false);
        setInboxOpen(false);
        setAvatarOpen(false);
    }, [location.pathname]);

    // Click-outside + Esc close every popover (ak-b0lt, prod FAIL A10).
    // Capture phase + pointerdown: page content that stops mousedown
    // propagation (drawers, editors) can no longer swallow the close, and
    // touch/pen count too.
    useEffect(() => {
        if (!mobileMenuOpen && !inboxOpen && !avatarOpen) return;
        const closeAll = () => {
            setMobileMenuOpen(false);
            setInboxOpen(false);
            setAvatarOpen(false);
        };
        const onPointer = (e: Event) => {
            if (headerRef.current && !headerRef.current.contains(e.target as Node)) closeAll();
        };
        const onKey = (e: KeyboardEvent) => {
            if (e.key === "Escape") closeAll();
        };
        document.addEventListener("pointerdown", onPointer, true);
        document.addEventListener("keydown", onKey);
        return () => {
            document.removeEventListener("pointerdown", onPointer, true);
            document.removeEventListener("keydown", onKey);
        };
    }, [mobileMenuOpen, inboxOpen, avatarOpen]);

    // Only exactly one popover open at a time — opening one closes the others.
    const openInbox = () => {
        if (!inboxOpen) refreshInbox();
        setInboxOpen((v) => !v);
        setAvatarOpen(false);
        setMobileMenuOpen(false);
    };
    // yr1w H7: Home already lists every inbox item in its alerts strip, so
    // the popover there points at the strip instead of repeating the cards.
    const inboxOnPage = location.pathname === "/home";
    const showInboxOnPage = () => {
        setInboxOpen(false);
        const strip = document.getElementById(HOME_ATTENTION_ID);
        if (!strip) return;
        const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
        strip.scrollIntoView({behavior: reduce ? "auto" : "smooth", block: "start"});
        strip.focus({preventScroll: true});
    };
    const openAvatar = () => {
        setAvatarOpen((v) => !v);
        setInboxOpen(false);
        setMobileMenuOpen(false);
    };
    const openMenu = () => {
        setMobileMenuOpen((v) => !v);
        setInboxOpen(false);
        setAvatarOpen(false);
    };

    const isActive = (href: string) => {
        if (href === "/home") return location.pathname === "/home";
        return location.pathname.startsWith(href);
    };
    const currentPage = NAV_ITEMS.find((n) => isActive(n.href));

    // ak-9i7a: the account name comes from the stored personal info
    // (first / last name) — Firebase displayName is empty for this account,
    // which made the menu read "Account" and the initials "VI" (email letters).
    const [personalName, setPersonalName] = useState<string | null>(null);
    useEffect(() => {
        if (!currentUser) {
            setPersonalName(null);
            return;
        }
        let live = true;
        fetchPersonalName()
            .then((n) => {
                if (live) setPersonalName(n ? `${n.first} ${n.last}`.trim() : null);
            })
            .catch(() => undefined);
        return () => {
            live = false;
        };
    }, [currentUser]);
    const accountName = personalName || currentUser?.displayName?.trim() || null;

    // Initials: stored name → displayName → email → "U" ("VR", per design).
    const initials = useMemo(() => {
        const name = accountName;
        if (name) {
            const parts = name.split(/\s+/).filter(Boolean);
            if (parts.length >= 2) return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
            if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
        }
        const email = currentUser?.email;
        if (email) return email.slice(0, 2).toUpperCase();
        return "U";
    }, [accountName, currentUser]);

    // ak-recs: Sign out now confirms first (AccountMenu.dc.html dSignout);
    // the confirmed action is the same Firebase signOut → "/" as before.
    const [signOutOpen, setSignOutOpen] = useState(false);
    const signOut = async () => {
        // ak-w1o4 review m1: this device stops getting pushes (names can show
        // on the lock screen) — removed server-side while still signed in.
        await forgetPushHere().catch(() => undefined);
        // ak-ev73: deliberate sign-out commits at once (no grace hold).
        markExplicitSignOut();
        getAuth()
            .signOut()
            .then(() => {
                setSignOutOpen(false);
                navigate("/");
            })
            .catch(() =>
                setPayload({type: "error", message: "Error logging out."}),
            );
    };

    // ak-rns8: real inbox (same builder as Home's alerts strip).
    const {amountsHidden, toggleAmountsHidden} = useAmountsHidden();
    const {items: inboxItems, refresh: refreshInbox} = useAttentionItems(!loading && currentUser != null);
    const unreadInboxCount = inboxItems.filter((i) => !i.sample).length;
    // Active nav link style — rendered via module class toggle so :focus-visible,
    // hover, etc. all come from the stylesheet rather than inline styles.
    const linkClass = (href: string, group: NavItem["group"]) =>
        [
            group === "primary" ? styles.navLink : styles.navLinkSecondary,
            isActive(href) ? styles.navLinkActive : "",
        ]
            .filter(Boolean)
            .join(" ");

    // While auth resolves we still render the header chrome (logo + divider)
    // so there's no pop-in, but hide the nav + user-affordances.
    const authReady = !loading && currentUser != null;

    // ak-0ziu (BE ak-bfc3): "Subtract loans and card dues from net worth",
    // held on the server (default off). Saved on click; reverted with a toast
    // if the save fails; disabled (shown off) when it couldn't be loaded.
    const [includeLiabilities, setIncludeLiabilities] = useState<{value: boolean; status: "loading" | "ready" | "error" | "saving"}>(
        {value: false, status: "loading"});
    const loadSettings = useCallback(() => {
        setIncludeLiabilities({value: false, status: "loading"});
        fetchUserSettings()
            .then((s) => setIncludeLiabilities({value: s.include_liabilities, status: "ready"}))
            .catch(() => setIncludeLiabilities({value: false, status: "error"}));
    }, []);
    useEffect(() => {
        if (authReady) loadSettings();
    }, [authReady, loadSettings]);
    // Retry a failed load when the menu is opened again.
    useEffect(() => {
        if (avatarOpen && includeLiabilities.status === "error") loadSettings();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [avatarOpen]);
    const toggleIncludeLiabilities = async () => {
        if (includeLiabilities.status !== "ready") return;
        const prev = includeLiabilities.value;
        setIncludeLiabilities({value: !prev, status: "saving"});
        const res = await saveUserSettings({include_liabilities: !prev});
        if (res.ok) {
            setIncludeLiabilities({value: res.settings.include_liabilities, status: "ready"});
            notifyUserSettingsChanged(res.settings);
        } else {
            setIncludeLiabilities({value: prev, status: "ready"});
            setPayload({type: "error", message: res.message});
        }
    };

    return (
        <header className={styles.header} ref={headerRef}>
            <Link to="/" className={`${styles.brand} ${authReady ? "" : styles.brandSignedOut}`}>
                <span className={styles.brandChip} aria-hidden="true">Ak</span>
                <span className={styles.brandWord}>Akkountant</span>
            </Link>

            {authReady && (
                <>
                    {/* Full-width primary nav — hidden under 720px via SCSS. */}
                    <nav className={styles.navFull} aria-label="Primary">
                        {NAV_ITEMS.filter((n) => n.group === "primary").map((n) => (
                            <Link
                                key={n.href}
                                to={n.href}
                                className={linkClass(n.href, "primary")}
                            >
                                {n.label}
                                {n.href === "/wealth-digest" && hasUnreadDigest && (
                                    <span className={styles.navDot} aria-label="unread"/>
                                )}
                            </Link>
                        ))}
                        <span className={styles.navDivider} aria-hidden="true"/>
                        {NAV_ITEMS.filter((n) => n.group === "secondary").map((n) => (
                            <Link
                                key={n.href}
                                to={n.href}
                                className={linkClass(n.href, "secondary")}
                            >
                                {n.label}
                            </Link>
                        ))}
                    </nav>

                    {/* Compact menu button — shown under 720px via SCSS. */}
                    <button
                        type="button"
                        onClick={openMenu}
                        className={`btn btn-secondary ${styles.menuBtn}`}
                        aria-label="Open navigation"
                        aria-expanded={mobileMenuOpen}
                    >
                        <i className="ph ph-list" aria-hidden="true"/>
                        {/* Design (11-24): the menu button names the current page. */}
                        <span className={styles.menuLabel}>{currentPage?.label ?? "Menu"}</span>
                    </button>
                </>
            )}

            <span className={styles.spacer}/>

            {/* Per-page agent Ask input — the design keeps it on Investments
                only; Transactions has its in-page omni bar instead. */}
            {authReady && activeAgentType === "investment" && (
                <div className={styles.agentInputHost}>
                    <AgentHeaderInput agentType={activeAgentType}/>
                </div>
            )}
            {/* ak-rns8: per-page assistant pill (design). Opens the page's
                own AgentChat drawer via the bridge, without sending. */}
            {authReady && activeAgentType && !compact && (
                <button
                    type="button"
                    className={`btn btn-secondary ${styles.assistantPill}`}
                    onClick={() => setCommand({type: "open_drawer", payload: "", timestamp: Date.now(), target: activeAgentType})}
                    // ak-b0lt (A5): the text collapses to icon-only ≤1240px,
                    // so the button carries its own accessible name + tooltip.
                    aria-label={ASSISTANT_LABEL[activeAgentType]}
                    title={ASSISTANT_LABEL[activeAgentType]}
                >
                    <i className={`ph ph-sparkle ${styles.pillIconWide}`} aria-hidden/>
                    <i className={`ph ${PAGE_ASSISTANT_ICON[activeAgentType]} ${styles.pillIconNarrow}`} aria-hidden/>
                    <span>{ASSISTANT_LABEL[activeAgentType]}</span>
                    {/* <small>, not <span>: the collapse rules hide spans. */}
                    <small className={styles.pillShort} aria-hidden>{ASSISTANT_SHORT[activeAgentType]}</small>
                </button>
            )}
            {/* ak-8yzz (Overseer 12-23): the main Assistant on every page —
                opens the same app-wide drawer as the Home omni bar. */}
            {authReady && (
                <button
                    type="button"
                    className={`btn btn-secondary ${styles.assistantPill}`}
                    onClick={() => setCommand({type: "open_drawer", payload: "", timestamp: Date.now(), target: "main"})}
                    aria-label={ASSISTANT_LABEL.main}
                    title={ASSISTANT_LABEL.main}
                >
                    <i className="ph ph-sparkle" aria-hidden/>
                    <span>{ASSISTANT_LABEL.main}</span>
                </button>
            )}

            {authReady && (
                <>
                    {/* ak-u60: daily Kite reconnect affordance. Pill is
                        normal state (not an error banner), muted ink, and
                        only visible when the BE explicitly reports
                        reconnect_required. Click opens the Zerodha OAuth
                        URL via KiteContext.beginReconnect(); on return
                        App.tsx's existing OAuth-callback handler runs
                        generateKiteSession (no auto-sync, ak-52lq), and the pill
                        auto-clears via CLEAR_RECONNECT inside the
                        context. */}
                    {/* ak-c2f9 (A8 / X1): design Kite chip. Shown once
                        /kite/status has answered (no cold-load flash) and the
                        session needs a reconnect or isn't connected. Opens the
                        "Connect to Zerodha Kite" confirm instead of jumping
                        straight to Zerodha. */}
                    {kiteState.reconnect.checked
                        && (kiteState.reconnect.reconnectRequired || !kiteState.isAuthenticated) && (
                        <button
                            type="button"
                            onClick={() => setKiteDialogOpen(true)}
                            disabled={kiteState.loading.auth}
                            className={styles.kiteReconnectPill}
                            title="Kite tokens expire daily"
                            aria-label={kiteState.reconnect.reconnectRequired
                                ? "Kite session expired — reconnect"
                                : "Kite not connected — connect"}
                        >
                            {/* <i>, not <span>: the narrow-width rule hides spans. */}
                            <i className={styles.kiteDot} aria-hidden/>
                            <span className={styles.kiteLabel}>Kite</span>
                            <span>{kiteState.reconnect.reconnectRequired ? "session expired" : "not connected"}</span>
                            <span className={styles.kiteAction}>Reconnect</span>
                        </button>
                    )}
                    {/* ak-glom: the ONE app-wide, persistent "Hide amounts" switch.
                        ak-dsva: on phones it lives in the avatar menu instead. */}
                    {!compact && (
                        <button
                            type="button"
                            onClick={toggleAmountsHidden}
                            className={`btn btn-icon ${styles.iconBtn} ${amountsHidden ? styles.iconBtnOn : ""}`}
                            title={amountsHidden ? "Amounts hidden · show amounts" : "Hides rupee amounts on every page and is remembered. Percentages and charts stay visible; exports and PDFs are not masked."}
                            aria-label="Hide amounts"
                            aria-pressed={amountsHidden}
                        >
                            <i className={`ph ${amountsHidden ? "ph-eye-slash" : "ph-eye"}`} aria-hidden="true"/>
                        </button>
                    )}
                    <button
                        type="button"
                        onClick={openInbox}
                        className={`btn btn-icon ${styles.iconBtn}`}
                        title="Things Akkountant wants to tell you"
                        aria-label="Inbox"
                        aria-expanded={inboxOpen}
                    >
                        <i className="ph ph-bell"/>
                        {unreadInboxCount > 0 && (
                            <span className={styles.badge}>{unreadInboxCount}</span>
                        )}
                    </button>
                    <button
                        ref={avatarTriggerRef}
                        type="button"
                        onClick={openAvatar}
                        className={styles.avatar}
                        title="Signed in"
                        aria-label="Account"
                        aria-haspopup="menu"
                        aria-expanded={avatarOpen}
                    >
                        {initials}
                    </button>
                </>
            )}

            {/* Not on /login itself: the form's own Login button is right there. */}
            {!authReady && !loading && location.pathname !== "/login" && (
                <button
                    type="button"
                    onClick={() => navigate("/login")}
                    className={`btn btn-primary ${styles.loginBtn}`}
                >
                    Sign in
                </button>
            )}

            {/* Mobile-collapsed menu */}
            {mobileMenuOpen && authReady && (
                <div
                    className={styles.popoverMenu}
                    role="menu"
                    aria-label="Navigation"
                >
                    {NAV_ITEMS.map((n) => (
                        <Link
                            key={n.href}
                            to={n.href}
                            className={`${styles.popoverLink} ${isActive(n.href) ? styles.popoverLinkActive : ""}`}
                            role="menuitem"
                        tabIndex={-1}
                        >
                            {n.label}
                            {n.href === "/wealth-digest" && hasUnreadDigest && (
                                <span className={styles.navDot} aria-label="unread"/>
                            )}
                        </Link>
                    ))}
                    {/* ak-dsva: the page assistant's phone entry (its header pill is hidden). */}
                    {compact && activeAgentType && (
                        <button
                            type="button"
                            className={`${styles.popoverLink} ${styles.popoverAction}`}
                            role="menuitem"
                            tabIndex={-1}
                            onClick={() => {
                                setMobileMenuOpen(false);
                                setCommand({type: "open_drawer", payload: "", timestamp: Date.now(), target: activeAgentType});
                            }}
                        >
                            {/* ak-wxzw n1: the area icon, as on the icon-only pill; the header's main Assistant keeps the sparkle. */}
                            <i className={`ph ${PAGE_ASSISTANT_ICON[activeAgentType]}`} aria-hidden="true"/>
                            {ASSISTANT_LABEL[activeAgentType]}
                        </button>
                    )}
                </div>
            )}

            {/* Inbox popover */}
            {inboxOpen && authReady && (
                <div className={styles.popoverInbox} role="dialog" aria-label="Inbox">
                    <span className={styles.popoverKicker}>Needs attention</span>
                    {inboxItems.length === 0 ? (
                        <span className={styles.popoverEmpty}>You're caught up.</span>
                    ) : inboxOnPage ? (
                        <>
                            <span className={styles.popoverEmpty}>{onPageInboxText(inboxItems.length)}</span>
                            <button type="button" className={styles.popoverInboxItem} onClick={showInboxOnPage}>
                                <i className="ph ph-arrow-down"/>
                                <span className={styles.popoverInboxBody}>
                                    <span className={styles.popoverInboxTitle}>Show on this page</span>
                                </span>
                            </button>
                        </>
                    ) : (
                        inboxItems.map((item) => (
                            <Link
                                key={item.key}
                                to={item.href}
                                className={styles.popoverInboxItem}
                            >
                                <i className={`ph ${item.icon}`} style={{color: item.color}}/>
                                <span className={styles.popoverInboxBody}>
                                    <span className={styles.popoverInboxTitle}>{item.title}</span>
                                    <span className={styles.popoverInboxSub}>{item.sub}</span>
                                </span>
                            </Link>
                        ))
                    )}
                </div>
            )}

            {/* Avatar popover */}
            {avatarOpen && authReady && (
                <div className={styles.popoverAvatar} role="menu" aria-label="Account" ref={avatarPanelRef}>
                    <div className={styles.popoverAvatarIdentity}>
                        {/* ak-rns8: AccountMenu.dc.html header — name, then "Signed in". */}
                        <span className={styles.popoverAvatarName}>
                            {accountName || "Account"}
                        </span>
                        <span className={styles.popoverAvatarMeta}>
                            Signed in
                        </span>
                    </div>
                    {/* ak-2n09: admin cluster (Jobs / File timestamps /
                        Portfolio visitors). Re-wires the three surfaces
                        that FE-1 dropped. Close-popover-then-open-dialog
                        matches the Change-password pattern below. */}
                    <button
                        type="button"
                        onClick={() => {
                            setAvatarOpen(false);
                            setJobsOpen(true);
                        }}
                        className={styles.popoverAvatarSignOut}
                        role="menuitem"
                        tabIndex={-1}
                    >
                        <i className="ph ph-briefcase"/>
                        <span>Jobs</span>
                    </button>
                    <button
                        type="button"
                        onClick={() => {
                            setAvatarOpen(false);
                            setTimestampsOpen(true);
                        }}
                        className={styles.popoverAvatarSignOut}
                        role="menuitem"
                        tabIndex={-1}
                    >
                        <i className="ph ph-clock"/>
                        <span>Data file timestamps</span>
                    </button>
                    <button
                        type="button"
                        onClick={() => {
                            setAvatarOpen(false);
                            setVisitorsOpen(true);
                        }}
                        className={styles.popoverAvatarSignOut}
                        role="menuitem"
                        tabIndex={-1}
                    >
                        <i className="ph ph-globe-hemisphere-west"/>
                        <span>Portfolio visitors</span>
                    </button>
                    {/* ak-dsva: Hide amounts on phones (its header icon is hidden); stays open. */}
                    {compact && (
                        <button
                            type="button"
                            onClick={toggleAmountsHidden}
                            className={styles.popoverAvatarSignOut}
                            role="menuitemcheckbox"
                            aria-checked={amountsHidden}
                            tabIndex={-1}
                        >
                            <i className={`ph ${amountsHidden ? "ph-eye-slash" : "ph-eye"}`} aria-hidden="true"/>
                            <span>Hide amounts</span>
                        </button>
                    )}
                    {/* ak-0ziu: net-worth setting; stays open so the change is visible. */}
                    <button
                        type="button"
                        onClick={() => void toggleIncludeLiabilities()}
                        className={styles.popoverAvatarSignOut}
                        role="menuitemcheckbox"
                        aria-checked={includeLiabilities.value}
                        aria-busy={includeLiabilities.status === "saving" || includeLiabilities.status === "loading" || undefined}
                        disabled={includeLiabilities.status !== "ready"}
                        title={includeLiabilities.status === "error"
                            ? "Couldn't load this setting. Reopen the menu to retry."
                            : "Net worth on Home: when on, loans and card dues are subtracted. Saved to your account."}
                        tabIndex={-1}
                    >
                        <i className={`ph ${includeLiabilities.value ? "ph-check-square" : "ph-square"}`} aria-hidden="true"/>
                        <span>Subtract loans and card dues from net worth</span>
                    </button>
                    {/* ak-w1o4: push notification settings for this account + device. */}
                    <button
                        type="button"
                        onClick={() => {
                            setAvatarOpen(false);
                            setNotificationsOpen(true);
                        }}
                        className={styles.popoverAvatarSignOut}
                        role="menuitem"
                        tabIndex={-1}
                    >
                        <i className="ph ph-bell-ringing"/>
                        <span>Notifications</span>
                    </button>
                    {/* ak-n18d: the installed app has no browser reload button.
                        A full reload refetches every context and page; it is
                        safe because index.html is no-cache and assets are
                        content-hashed (chunkReload handles a stale chunk). */}
                    <button
                        type="button"
                        onClick={() => {
                            setAvatarOpen(false);
                            window.location.reload();
                        }}
                        className={styles.popoverAvatarSignOut}
                        role="menuitem"
                        tabIndex={-1}
                    >
                        <i className="ph ph-arrow-clockwise" aria-hidden="true"/>
                        <span>Refresh</span>
                    </button>
                    {/* ak-3w6f: 'Change password' preserved from the retired
                        Settings drawer so the auth-rule capability survives.
                        Close-popover-then-open-dialog matches the sign-out
                        pattern. Shares the sign-out button's styling block
                        so font/padding/radius stay identical. */}
                    <button
                        type="button"
                        onClick={() => {
                            setAvatarOpen(false);
                            setChangePasswordOpen(true);
                        }}
                        className={styles.popoverAvatarSignOut}
                        role="menuitem"
                        tabIndex={-1}
                    >
                        <i className="ph ph-key"/>
                        <span>Change password</span>
                    </button>
                    <button
                        type="button"
                        onClick={() => {
                            setAvatarOpen(false);
                            setSignOutOpen(true);
                        }}
                        className={styles.popoverAvatarSignOut}
                        role="menuitem"
                        tabIndex={-1}
                    >
                        <i className="ph ph-sign-out"/>
                        <span>Sign out</span>
                    </button>
                </div>
            )}

            {/* ak-9d0l (mobile S-A): the header dialogs render in a portal on
                document.body. Inside <header> (position:relative; z-index:20) they
                were capped at layer 20, so page elements above it (Digest kebab,
                symbol search) drew over them. */}
            {createPortal(<>
            {/* ak-recs: Nocturne password dialog (was MUI), mounted at the end of
                the header tree so its backdrop lives outside headerRef.
                Click-outside listener for the avatar popover won't fire while
                the dialog is open because avatarOpen was already flipped false
                when the menu item was clicked (so the listener detaches). */}
            <ChangepasswordDialog
                open={changePasswordOpen}
                onClose={() => setChangePasswordOpen(false)}
            />

            {/* ak-2n09: the three re-wired admin dialogs. JobsDialog and
                PortfolioVisitorsModal are the pre-existing MUI surfaces
                mounted byte-for-byte as they were on SideBar.tsx
                (pre-FE-1); Nocturne rewrites of those two are flagged
                for follow-up beads. FileTimestampsDialog is new and
                Nocturne-native. All three mount outside headerRef so
                their portals don't interact with the avatar-popover
                click-outside listener. */}
            {jobsMounted && (
                <LazyDialogBoundary label="Jobs" open={jobsOpen} onClose={() => setJobsOpen(false)}>
                    <Suspense fallback={null}>
                        <JobsDialog
                            open={jobsOpen}
                            onClose={() => setJobsOpen(false)}
                        />
                    </Suspense>
                </LazyDialogBoundary>
            )}
            <FileTimestampsDialog
                open={timestampsOpen}
                onClose={() => setTimestampsOpen(false)}
            />
            {visitorsMounted && (
                <LazyDialogBoundary label="Portfolio visitors" open={visitorsOpen} onClose={() => setVisitorsOpen(false)}>
                    <Suspense fallback={null}>
                        <PortfolioVisitorsModal
                            open={visitorsOpen}
                            onClose={() => setVisitorsOpen(false)}
                        />
                    </Suspense>
                </LazyDialogBoundary>
            )}
            <KiteConnectDialog
                open={kiteDialogOpen}
                onClose={() => setKiteDialogOpen(false)}
                onConnect={beginReconnect}
                onOpen={prefetchLoginUrl}
            />
            {notificationsMounted && (
                <LazyDialogBoundary label="Notifications" open={notificationsOpen} onClose={() => setNotificationsOpen(false)}>
                    <Suspense fallback={null}>
                        <NotificationsDialog
                            open={notificationsOpen}
                            onClose={() => setNotificationsOpen(false)}
                        />
                    </Suspense>
                </LazyDialogBoundary>
            )}
            <SignOutDialog
                open={signOutOpen}
                onClose={() => setSignOutOpen(false)}
                onConfirm={signOut}
            />
            </>, document.body)}
        </header>
    );
};

export default Header;
