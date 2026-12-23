import {useNavigate} from "react-router-dom";
import {useEffect} from "react";
import {useAuth} from "../../contexts/AuthContext";
import styles from "./Hero.module.scss";

/**
 * ak-wwo0: public landing per "Sign In.dc.html" › Landing (2026-11-24).
 * Replaces the MUI page (illustrated /hero.jpg background, raw-blue
 * gradient buttons, centred copy) with the design: accent kicker, large
 * left-aligned headline, subtitle, Get Started Now (primary) + Learn More
 * (ghost), and three feature cards on a radial-accent ground. The brand +
 * "Sign in" header and the footer come from the app shell.
 *
 * Logic unchanged: an authenticated visitor is sent to /home unless this is
 * a Kite callback (App.tsx handles those).
 */

const FEATURES: {icon: string; title: string; body: string}[] = [
    {
        icon: "ph-wallet",
        title: "Investment Tracking",
        body: "Automatically track your NPS, PPF, EPF, stocks and mutual funds through web parsing and free APIs.",
    },
    {
        icon: "ph-envelope-simple",
        title: "Smart Transaction Tracking",
        body: "Bank emails and statements are parsed into one ledger, so you see spending patterns without typing anything in.",
    },
    {
        icon: "ph-briefcase",
        title: "Job Application Manager",
        body: "Applications are tracked from your inbox automatically, keeping the search organised with minimal effort.",
    },
];

const LEARN_MORE_URL = "https://docs.vidish.space/search/?q=akkountant";

const Hero = () => {
    const navigate = useNavigate();
    const {currentUser, loading} = useAuth();

    useEffect(() => {
        // Check for Kite callback parameters first
        const urlParams = new URLSearchParams(window.location.search);
        const requestToken = urlParams.get("request_token");
        const status = urlParams.get("status");

        // If this is a Kite callback, don't redirect - let App.tsx handle it
        const isKiteCallback = requestToken && (status === "success" || status === "error");

        // If user is already authenticated and this is NOT a Kite callback, redirect to home
        if (!loading && currentUser && !isKiteCallback) {
            // ak-5tbv: replace, so Back from Home doesn't bounce via the landing.
            navigate("/home", {replace: true});
        }
    }, [currentUser, loading, navigate]);

    // Show loading while checking authentication
    if (loading) {
        return (
            <div className={styles.page}>
                <span className={styles.loading} role="status">Loading…</span>
            </div>
        );
    }

    return (
        <div className={styles.page}>
            <main className={styles.main} data-screen-label="Landing">
                <section className={styles.intro}>
                    <span className={styles.kicker}>Personal finance, read for you</span>
                    <h1 className={styles.title}>Your Personal Finance Guardian</h1>
                    <p className={styles.lede}>
                        Track investments, monitor transactions, and manage job applications — all in one
                        powerful, intelligent platform.
                    </p>
                    <div className={styles.ctas}>
                        <button
                            type="button"
                            className={`btn btn-primary ${styles.ctaPrimary}`}
                            onClick={() => navigate("/login")}
                        >
                            Get Started Now<i className="ph ph-arrow-right" aria-hidden="true"/>
                        </button>
                        <a className={`btn btn-ghost ${styles.ctaGhost}`} href={LEARN_MORE_URL}>
                            Learn More
                        </a>
                    </div>
                </section>

                <section className={styles.features} aria-label="Features">
                    {FEATURES.map((f) => (
                        <div key={f.title} className={styles.card}>
                            <span className={styles.cardIcon} aria-hidden="true">
                                <i className={`ph ${f.icon}`}/>
                            </span>
                            <span className={styles.cardTitle}>{f.title}</span>
                            <span className={styles.cardBody}>{f.body}</span>
                        </div>
                    ))}
                </section>
            </main>
        </div>
    );
};

export default Hero;
