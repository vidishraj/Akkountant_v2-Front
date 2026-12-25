import React from "react";
import {useNavigate} from "react-router-dom";
import {DigestNewsItem} from "../../services/wealthDigestService";
import {SAFE_LINK_REL} from "../SafeMarkdown/safeMarkdownRules";
import {newsLinkView} from "../../utils/newsLink";
import style from "./WealthDigest.module.scss";
import {useMaskedText} from "../../hooks/useMaskedText";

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
                        return (
                            <button
                                key={h}
                                type="button"
                                disabled={!clickable}
                                onClick={clickable ? () => navigate(`/investments/${h}`) : undefined}
                                className={`tag tag-neutral ${style.newsChip} ${clickable ? style.newsChipClickable : ""}`}
                            >
                                {h.toUpperCase()}
                            </button>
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
                        <span className={style.newsTimestamp}>{item.timestamp}</span>
                    )}
                </div>
            )}
        </div>
    );
};

export default NewsCard;
