import React from "react";
import {useNavigate} from "react-router-dom";
import {DigestNewsItem} from "../../services/wealthDigestService";
import {SAFE_LINK_REL} from "../SafeMarkdown/safeMarkdownRules";
import {newsLinkView} from "../../utils/newsLink";
import style from "./WealthDigest.module.scss";
import {useMaskedText} from "../../hooks/useMaskedText";
import {formatNewsTime} from "../../utils/newsTime";

interface NewsCardProps {
    item: DigestNewsItem;
}

const CATEGORY_ROUTES = new Set(["stocks", "mf", "nps", "epf", "ppf", "gold"]);

/**
 * ak-x1i5: design "Know" card — translucent surface, headline, one-to-two
 * line detail, related-holding tags (asset categories navigate), timestamp
 * on the right when the BE provides one.
 */
const NewsCard: React.FC<NewsCardProps> = ({item}) => {
    const mask = useMaskedText();
    const navigate = useNavigate();
    const holdings = item.related_holdings ?? [];
    // ak-8bt3: publisher, linked to the article when the url is a plain http(s) link.
    const link = newsLinkView(item.source, item.url);

    return (
        <div className={style.newsCard}>
            <span className={style.insightCardTitle}>{mask(item.headline)}</span>
            {item.detail && <p className={style.insightCardDetail}>{mask(item.detail)}</p>}
            {(holdings.length > 0 || item.timestamp || link.label) && (
                <div className={style.newsChipsRow}>
                    {holdings.map((h) => {
                        const clickable = CATEGORY_ROUTES.has(h);
                        // ak-woby (yr1w W3): a compact chip; on touch the button around it
                        // is the 44px hit area. A non-navigating tag is a plain label.
                        const chip = <span className={`tag tag-neutral ${style.newsChip}`}>{h.toUpperCase()}</span>;
                        return clickable ? (
                            <button
                                key={h}
                                type="button"
                                onClick={() => navigate(`/investments/${h}`)}
                                className={`${style.newsChipHit} ${style.newsChipClickable}`}
                            >
                                {chip}
                            </button>
                        ) : (
                            <React.Fragment key={h}>{chip}</React.Fragment>
                        );
                    })}
                    <span className={style.metaSpacer}/>
                    {link.href ? (
                        <a
                            className={style.newsSource}
                            href={link.href}
                            target="_blank"
                            rel={SAFE_LINK_REL}
                            aria-label={`${link.label}, opens the article in a new tab`}
                        >
                            {link.label}
                            <i className="ph ph-arrow-up-right" aria-hidden="true"/>
                        </a>
                    ) : link.label && (
                        <span className={style.newsSource}>{link.label}</span>
                    )}
                    {item.timestamp && (
                        <time className={style.newsTimestamp} dateTime={item.timestamp}>{formatNewsTime(item.timestamp)}</time>
                    )}
                </div>
            )}
        </div>
    );
};

export default NewsCard;
