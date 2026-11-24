import style from "./AppLoading.module.scss";

/**
 * ak-063w: app-level loading state while Firebase auth resolves (and during
 * the Kite callback). Replaces a bare "Loading....." text node that sat
 * inside <Routes>, where React Router ignores non-element children, so the
 * page was actually blank.
 */
const AppLoading = ({label = "Loading Akkountant…"}: {label?: string}) => (
    <div className={style.wrap} role="status" aria-live="polite" aria-busy="true">
        <span className={style.mark} aria-hidden="true">Ak</span>
        <span className={style.row}>
            <i className={`ph ph-circle-notch ${style.spin}`} aria-hidden="true"/>
            {label}
        </span>
    </div>
);

export default AppLoading;
