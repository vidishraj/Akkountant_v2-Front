import {useLocation, useNavigate} from "react-router-dom";
import style from "./NotFound.module.scss";

/**
 * ak-063w: catch-all route (there was none — unknown URLs rendered an empty
 * page). Nocturne tokens; links back to Home (PrivateRoute sends a signed-out
 * user to /login from there).
 */
const NotFound = () => {
    const navigate = useNavigate();
    const {pathname} = useLocation();
    return (
        <main className={style.wrap}>
            <section className={style.card} aria-labelledby="nf-title">
                <span className={style.kicker}>404</span>
                <h1 id="nf-title" className={style.title}>Page not found</h1>
                <p className={style.body}>
                    Nothing lives at <code className={style.path}>{pathname}</code>. It may have moved, or the
                    link is mistyped.
                </p>
                <div className={style.actions}>
                    <button type="button" className="btn btn-primary" onClick={() => navigate("/home")}>
                        <i className="ph ph-house" aria-hidden="true"/>Go to Home
                    </button>
                    <button type="button" className="btn btn-secondary" onClick={() => navigate(-1)}>
                        <i className="ph ph-arrow-left" aria-hidden="true"/>Back
                    </button>
                </div>
            </section>
        </main>
    );
};

export default NotFound;
