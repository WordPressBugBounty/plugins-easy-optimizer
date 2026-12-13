(function () {
"use strict";
"use strict";
const React = wp.element;
// (audit 05) Translations: strings go through wp.i18n (script deps include wp-i18n).
const { __, _n, sprintf } = wp.i18n;
const { createElement, useState, useEffect } = wp.element;
const { createRoot } = wp.element;
const CFG = () => window.__EASYOPT_WIZARD__ || {};
const api = {
    post: (path, body) => fetch(CFG().restUrl + path, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-WP-Nonce': CFG().restNonce },
        body: body ? JSON.stringify(body) : '{}'
    }).then(r => r.json()).catch(() => null),
    get: (path) => fetch(CFG().restUrl + path, {
        credentials: 'same-origin',
        headers: { 'X-WP-Nonce': CFG().restNonce }
    }).then(r => r.json()).catch(() => null),
};
const BoltIcon = () => (React.createElement("svg", { viewBox: "0 0 24 24", width: "22", height: "22", fill: "currentColor", "aria-hidden": "true" },
    React.createElement("polygon", { points: "13 2 3 14 12 14 11 22 21 10 12 10 13 2" })));
const CheckIcon = () => (React.createElement("svg", { viewBox: "0 0 24 24", width: "15", height: "15", fill: "none", stroke: "currentColor", strokeWidth: "3", strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true" },
    React.createElement("polyline", { points: "20 6 9 17 4 12" })));
const MinusIcon = () => (React.createElement("svg", { viewBox: "0 0 24 24", width: "15", height: "15", fill: "none", stroke: "currentColor", strokeWidth: "3", strokeLinecap: "round", "aria-hidden": "true" },
    React.createElement("line", { x1: "6", y1: "12", x2: "18", y2: "12" })));
const WarnIcon = () => (React.createElement("svg", { viewBox: "0 0 24 24", width: "15", height: "15", fill: "none", stroke: "currentColor", strokeWidth: "2.4", strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true" },
    React.createElement("path", { d: "M12 3 2 21h20L12 3z" }),
    React.createElement("path", { d: "M12 10v5M12 18h.01" })));
/*
 * Card lines. Each names the settings exactly as the settings pages do, with
 * a short hint under it. `parts` pairs each setting key with its name, so a
 * line can show which of its settings another plugin keeps.
 */
const ITEM = {
    cache: { parts: [['easyopt_cache', __('Page cache', 'easy-optimizer')], ['easyopt_cache_browser_caching', __('Browser caching', 'easy-optimizer')], ['easyopt_cache_gzip', __('Gzip', 'easy-optimizer')]], hint: __('Ready-made pages, smaller files', 'easy-optimizer') },
    preload: { parts: [['easyopt_cache_preload', __('Warm-up', 'easy-optimizer')], ['easyopt_instant_preload', __('Prefetch pages', 'easy-optimizer')]], hint: __('Cache built ahead; next pages start early', 'easy-optimizer') },
    lcp: { parts: [['easyopt_lcp_preload', __('Preload main image (LCP)', 'easy-optimizer')]], hint: __('Main image loads first', 'easy-optimizer') },
    lazy: { parts: [['easyopt_lazy_images', __('Lazy load images', 'easy-optimizer')], ['easyopt_lazy_iframes', __('Iframes', 'easy-optimizer')], ['easyopt_lazy_videos', __('Videos', 'easy-optimizer')]], hint: __('Load as visitors scroll', 'easy-optimizer') },
    fonts: { parts: [['easyopt_font_display_swap', __('Keep text visible while fonts load', 'easy-optimizer')]], hint: __('Text shows straight away', 'easy-optimizer') },
    ucss: { parts: [['easyopt_unused_css', __('Reduce unused CSS', 'easy-optimizer')]], hint: __('Each page gets only the CSS it needs', 'easy-optimizer') },
    djs: { parts: [['easyopt_delay_js', __('Delay JavaScript', 'easy-optimizer')]], hint: __('Scripts wait for a tap or scroll', 'easy-optimizer') },
    dims: { parts: [['easyopt_add_missing_dims', __('Add missing image dimensions', 'easy-optimizer')]], hint: __("Saves space so images don't push text down", 'easy-optimizer') },
    emoji: { parts: [['easyopt_bloat_emojis', __('Disable emojis', 'easy-optimizer')]], hint: __('One script less; emojis still show', 'easy-optimizer') },
    yt: { parts: [['easyopt_lazy_youtube', __('Replace YouTube videos with a preview image', 'easy-optimizer')]], hint: '' },
};
// Must match EasyOpt_Presets::map(). Each card lists only what its tier adds.
const PRESETS = [
    {
        key: 'safe', name: __('Safe', 'easy-optimizer'), tag: __('Lowest risk', 'easy-optimizer'), risk: 1,
        desc: __("Doesn't change how CSS or JavaScript load.", 'easy-optimizer'),
        plus: '',
        items: [ITEM.cache, ITEM.preload, ITEM.lcp, ITEM.lazy, ITEM.fonts],
    },
    {
        key: 'balanced', name: __('Balanced', 'easy-optimizer'), tag: __('Best for most sites', 'easy-optimizer'), risk: 2, recommended: true,
        desc: __('The bigger speed gains, from CSS and JavaScript.', 'easy-optimizer'),
        plus: __('Safe', 'easy-optimizer'),
        items: [ITEM.ucss, ITEM.djs, ITEM.dims],
    },
    {
        key: 'maximum', name: __('Maximum', 'easy-optimizer'), tag: __('Best score', 'easy-optimizer'), risk: 3,
        desc: __('Highest score. Check menus, sliders and forms after.', 'easy-optimizer'),
        plus: __('Balanced', 'easy-optimizer'),
        items: [
            { ...ITEM.ucss, hint: __('Full CSS files wait for a tap or scroll', 'easy-optimizer') },
            { ...ITEM.djs, hint: __('Also delays jQuery: check menus and forms', 'easy-optimizer') },
            ITEM.emoji,
            ITEM.yt,
        ],
    },
];
// Every setting a card names. The site check only talks about these.
const CARD_KEYS = {};
Object.keys(ITEM).forEach(k => ITEM[k].parts.forEach(p => { CARD_KEYS[p[0]] = true; }));
// How the site check names a job in a sentence.
const JOB = {
    easyopt_cache: __('page caching', 'easy-optimizer'), easyopt_cache_browser_caching: __('page caching', 'easy-optimizer'),
    easyopt_cache_gzip: __('page caching', 'easy-optimizer'), easyopt_cache_preload: __('page caching', 'easy-optimizer'),
    easyopt_instant_preload: __('page prefetching', 'easy-optimizer'), easyopt_lcp_preload: __('image preloading', 'easy-optimizer'),
    easyopt_lazy_images: __('lazy loading', 'easy-optimizer'), easyopt_lazy_iframes: __('lazy loading', 'easy-optimizer'),
    easyopt_lazy_videos: __('lazy loading', 'easy-optimizer'), easyopt_lazy_youtube: __('lazy loading', 'easy-optimizer'),
    easyopt_font_display_swap: __('font loading', 'easy-optimizer'), easyopt_unused_css: __('unused CSS', 'easy-optimizer'),
    easyopt_delay_js: __('delayed JavaScript', 'easy-optimizer'), easyopt_add_missing_dims: __('image dimensions', 'easy-optimizer'),
    easyopt_bloat_emojis: __('emoji removal', 'easy-optimizer'),
};
/* translators: %1$s: a comma-separated list, %2$s: the last item. */
const andList = (a) => a.length < 2 ? (a[0] || '') : sprintf(__('%1$s and %2$s', 'easy-optimizer'), a.slice(0, -1).join(', '), a[a.length - 1]);
// Sentences with a bold plugin name: the translator moves <name/> and <jobs/>.
const ie = (s, map) => wp.element.createInterpolateElement(s, map);
const sameName = (a, b) => {
    const x = String(a || '').toLowerCase(), y = String(b || '').toLowerCase();
    return x !== '' && y !== '' && (x.indexOf(y) !== -1 || y.indexOf(x) !== -1);
};
const addOnce = (list, v) => { if (v && list.indexOf(v) === -1)
    list.push(v); };
/*
 * One card line → one or two rows. Settings another plugin keeps are shown
 * greyed with "<plugin> handles this"; the rest stay ticked. A page cache
 * Easy Optimizer takes over says so.
 */
function itemRows(it, scan) {
    const ex = (scan && scan.exclude) || {};
    const takes = (scan && scan.takes_over) || {};
    const owned = it.parts.filter((p) => ex[p[0]]);
    const free = it.parts.filter((p) => !ex[p[0]]);
    const rows = [];
    if (owned.length) {
        const first = ex[owned[0][0]];
        rows.push({
            own: true,
            name: owned.map((p) => p[1]).join(', '),
            chip: first.by ? sprintf(/* translators: %s: plugin name */ __('%s handles this', 'easy-optimizer'), first.by) : __('Off on this site', 'easy-optimizer'),
            title: first.reason || '',
            hint: free.length ? '' : it.hint,
        });
    }
    if (free.length) {
        let tk = '';
        free.forEach((p) => { if (!tk && takes[p[0]])
            tk = takes[p[0]]; });
        rows.push({ own: false, name: free.map((p) => p[1]).join(', '), chip: tk ? sprintf(/* translators: %s: plugin name */ __('takes over from %s', 'easy-optimizer'), tk) : '', hint: it.hint });
    }
    return rows;
}
function RiskDots({ n }) {
    return (React.createElement("span", { className: 'eop-wiz-risk is-r' + n, "aria-hidden": "true" },
        React.createElement("i", null),
        React.createElement("i", null),
        React.createElement("i", null)));
}
function PresetCard({ p, selected, onSelect, scan }) {
    const onKey = (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onSelect(p.key);
        }
    };
    const rows = [];
    p.items.forEach((it) => itemRows(it, scan).forEach((r) => rows.push(r)));
    return (React.createElement("div", { role: "radio", "aria-checked": selected, tabIndex: 0, className: 'eop-wiz-card' + (selected ? ' is-selected' : ''), onClick: () => onSelect(p.key), onKeyDown: onKey },
        p.recommended && React.createElement("span", { className: "eop-wiz-badge" }, __('Recommended', 'easy-optimizer')),
        React.createElement("span", { className: "eop-wiz-card__radio", "aria-hidden": "true" }, selected && React.createElement(CheckIcon, null)),
        React.createElement("div", { className: "eop-wiz-card__meta" },
            React.createElement("span", { className: "eop-wiz-card__name" }, p.name),
            React.createElement("span", { className: "eop-wiz-card__tag" },
                p.tag,
                React.createElement(RiskDots, { n: p.risk })),
            React.createElement("span", { className: "eop-wiz-card__desc" }, p.desc)),
        React.createElement("div", { className: "eop-wiz-card__items" },
            p.plus && React.createElement("span", { className: "eop-wiz-card__plus" }, sprintf(/* translators: %s: another part of this message */ __('Everything in %s, plus:', 'easy-optimizer'), p.plus)),
            React.createElement("ul", { className: "eop-wiz-card__list" }, rows.map((r, i) => (React.createElement("li", { key: i, className: r.own ? 'is-own' : '' },
                React.createElement("span", { className: "eop-wiz-tick" }, r.own ? React.createElement(MinusIcon, null) : React.createElement(CheckIcon, null)),
                React.createElement("span", null,
                    React.createElement("span", { className: "eop-wiz-card__nm" }, r.name),
                    r.chip && React.createElement("span", { className: 'eop-wiz-chip' + (r.own ? '' : ' is-take'), title: r.title || undefined }, r.chip),
                    r.hint && React.createElement("span", { className: "eop-wiz-card__hint" }, r.hint)))))))));
}
/*
 * The site check above the cards. Groups what the scan found by plugin:
 *  - a speed plugin Easy Optimizer can switch off gets an amber box with its
 *    own Deactivate button;
 *  - anything else gets a calm line saying who keeps which job;
 *  - nothing found says so, so the check is visible either way.
 * Fails open: no scan (error, old server) renders nothing.
 */
function SiteCheck({ scan, onDeactivate, deactivating }) {
    if (!scan)
        return null;
    const ex = scan.exclude || {};
    const takes = scan.takes_over || {};
    const plugins = scan.plugins || [];
    const owners = [];
    const leaves = {};
    const took = {};
    const plain = [];
    const lazyOnly = {};
    Object.keys(ex).forEach(key => {
        if (!CARD_KEYS[key])
            return;
        const by = ex[key].by || '';
        if (!by) {
            addOnce(plain, ex[key].reason || '');
            return;
        }
        addOnce(owners, by);
        leaves[by] = leaves[by] || [];
        addOnce(leaves[by], JOB[key] || '');
        if (lazyOnly[by] === undefined)
            lazyOnly[by] = true;
        if (JOB[key] !== 'lazy loading')
            lazyOnly[by] = false;
    });
    Object.keys(takes).forEach(key => {
        const by = takes[key];
        if (!by)
            return;
        addOnce(owners, by);
        took[by] = took[by] || [];
        addOnce(took[by], JOB[key] || '');
    });
    const warn = [];
    const info = [];
    const shown = {};
    owners.forEach(name => {
        const row = plugins.find(p => sameName(p.name, name));
        const L = leaves[name] || [], T = took[name] || [];
        const parts = [];
        if (T.length)
            parts.push(sprintf(/* translators: %s: list of jobs */ __('takes over %s', 'easy-optimizer'), andList(T)));
        if (L.length)
            parts.push(sprintf(/* translators: %s: list of jobs */ __('leaves %s to it', 'easy-optimizer'), andList(L)));
        if (row) {
            shown[row.file] = true;
            warn.push({ name: row.name, file: row.file, text: ie(/* translators: <name/>: a plugin's name, <jobs/>: what Easy Optimizer takes over or leaves to it. */ __('<name/> is active. Easy Optimizer <jobs/>.', 'easy-optimizer'), { name: React.createElement("b", null, row.name), jobs: React.createElement(React.Fragment, null, andList(parts)) }) });
        }
        else if (T.length && L.length) {
            info.push(ie(__('<name/> is active. Easy Optimizer <jobs/>.', 'easy-optimizer'), { name: React.createElement("b", null, name), jobs: React.createElement(React.Fragment, null, andList(parts)) }));
        }
        else if (T.length) {
            info.push(ie(/* translators: <jobs/>: a list of jobs, <name/>: a plugin's name. */ __('Easy Optimizer takes over <jobs/> from <name/>.', 'easy-optimizer'), { jobs: React.createElement(React.Fragment, null, andList(T)), name: React.createElement("b", null, name) }));
        }
        else if (lazyOnly[name]) {
            info.push(ie(/* translators: <name/> and <plugin/>: the same plugin's name, in bold and plain. */ __('<name/> already lazy-loads images, iframes and videos, so Easy Optimizer leaves that to <plugin/>.', 'easy-optimizer'), { name: React.createElement("b", null, name), plugin: React.createElement(React.Fragment, null, name) }));
        }
        else {
            info.push(ie(/* translators: <name/> and <plugin/>: the same plugin's name, in bold and plain; <jobs/>: a list of jobs. */ _n('<name/> already handles <jobs/>, so Easy Optimizer leaves that to <plugin/>.', '<name/> already handles <jobs/>, so Easy Optimizer leaves them to <plugin/>.', L.length, 'easy-optimizer'), { name: React.createElement("b", null, name), jobs: React.createElement(React.Fragment, null, andList(L)), plugin: React.createElement(React.Fragment, null, name) }));
        }
    });
    // Plugins from the overlap scan with no job named above.
    plugins.forEach(p => {
        if (shown[p.file] || owners.some(n => sameName(p.name, n)))
            return;
        warn.push({ name: p.name, file: p.file, text: ie(/* translators: <name/>: a plugin's name. */ __('<name/> is active and does some of the same jobs.', 'easy-optimizer'), { name: React.createElement("b", null, p.name) }) });
    });
    plain.forEach(t => info.push(React.createElement(React.Fragment, null, t)));
    (scan.notes || []).forEach((t) => info.push(React.createElement(React.Fragment, null, t)));
    (scan.warnings || []).forEach((t) => info.push(React.createElement(React.Fragment, null, t)));
    if (!warn.length && !info.length) {
        return (React.createElement("div", { className: "eop-wiz__check is-ok" },
            React.createElement("p", { className: "eop-wiz__check-line" },
                React.createElement(CheckIcon, null),
                React.createElement("span", null, __('We checked your site: no other plugin is doing these jobs.', 'easy-optimizer')))));
    }
    const deactBtn = (w) => (React.createElement("button", { type: "button", className: "eop-wiz__btn-sec", disabled: !!deactivating, onClick: () => onDeactivate && onDeactivate(w.file) }, deactivating === w.file ? __('Deactivating…', 'easy-optimizer') : sprintf(/* translators: %s: plugin name */ __('Deactivate %s', 'easy-optimizer'), w.name)));
    const note = (React.createElement("p", { className: "eop-wiz__check-note" }, warn.length > 1 ? __('Several speed plugins make problems hard to trace, so we suggest keeping one.', 'easy-optimizer') : __('Two speed plugins make problems hard to trace, so we suggest keeping one.', 'easy-optimizer')));
    return (React.createElement(React.Fragment, null,
        warn.length === 1 && (React.createElement("div", { className: "eop-wiz__check is-warn is-split" },
            React.createElement("div", { className: "eop-wiz__check-main" },
                React.createElement("p", { className: "eop-wiz__check-line" },
                    React.createElement(WarnIcon, null),
                    React.createElement("span", null, warn[0].text)),
                note),
            deactBtn(warn[0]))),
        warn.length > 1 && (React.createElement("div", { className: "eop-wiz__check is-warn" },
            warn.map((w) => (React.createElement("div", { key: w.file, className: "eop-wiz__check-row" },
                React.createElement("p", { className: "eop-wiz__check-line" },
                    React.createElement(WarnIcon, null),
                    React.createElement("span", null, w.text)),
                deactBtn(w)))),
            note)),
        info.length > 0 && (React.createElement("div", { className: "eop-wiz__check" }, info.map((t, i) => (React.createElement("p", { key: i, className: "eop-wiz__check-line" },
            React.createElement(CheckIcon, null),
            React.createElement("span", null, t))))))));
}
function Wizard() {
    const [preset, setPreset] = useState('balanced');
    // Ticked by default (owner's choice, 2026-12-12, overriding audit TR-10). Skip still sends nothing.
    const [tracking, setTracking] = useState(true);
    const [showInfo, setShowInfo] = useState(false);
    const [busy, setBusy] = useState(''); // '' | 'apply' | 'skip'
    const [scan, setScan] = useState(null);
    const [deactivating, setDeactivating] = useState('');
    // Deactivate ONE conflicting plugin, then reload so the pre-flight re-runs
    // with it gone. After the reload there is no conflict for that plugin, so
    // finishing setup applies the full preset with nothing excluded on its
    // behalf — exactly "take over these jobs". Real deactivation server-side, not
    // a cosmetic toggle.
    const deactivate = (file) => {
        if (deactivating || !file)
            return;
        setDeactivating(file);
        api.post('/wizard/deactivate', { file }).then((r) => {
            if (r && r.ok) {
                window.location.reload();
                return;
            }
            setDeactivating('');
        }).catch(() => setDeactivating(''));
    };
    // Pre-flight is advisory and must never gate setup: if the request fails,
    // times out, or the endpoint is missing, the wizard renders its three cards
    // with nothing marked.
    useEffect(() => {
        let alive = true;
        api.get('/wizard/preflight').then((r) => {
            if (alive && r && r.ok)
                setScan(r);
        }).catch(() => { });
        return () => { alive = false; };
    }, []);
    const finish = () => {
        if (busy)
            return;
        setBusy('apply');
        api.post('/wizard/apply', { preset, tracking }).then((r) => {
            if (r && r.redirect) {
                window.location.href = r.redirect;
                return;
            }
            window.location.href = CFG().dashboardUrl || '';
        }).catch(() => { setBusy(''); });
    };
    // (2.9.0) Skip sends nothing about usage sharing. The box starts ticked,
    // and skipping used to send it, which opted in everyone who skipped.
    const skip = () => {
        if (busy)
            return;
        setBusy('skip');
        api.post('/wizard/skip', {}).then((r) => {
            window.location.href = (r && r.redirect) ? r.redirect : (CFG().dashboardUrl || '');
        }).catch(() => { window.location.href = CFG().dashboardUrl || ''; });
    };
    const chosen = PRESETS.find(p => p.key === preset);
    return (React.createElement("div", { className: "eop-wiz" },
        React.createElement("div", { className: "eop-wiz__shell" },
            React.createElement("div", { className: "eop-wiz__head" },
                React.createElement("div", { className: "eop-wiz__mark" },
                    React.createElement(BoltIcon, null)),
                React.createElement("h1", { className: "eop-wiz__title" }, __('Welcome to Easy Optimizer', 'easy-optimizer')),
                React.createElement("p", { className: "eop-wiz__sub" }, __('Choose a speed setup. Nothing changes on your site until you press Apply. You can change any setting later.', 'easy-optimizer'))),
            React.createElement(SiteCheck, { scan: scan, onDeactivate: deactivate, deactivating: deactivating }),
            React.createElement("div", { className: "eop-wiz__cards", role: "radiogroup", "aria-label": __('Speed setup', 'easy-optimizer') }, PRESETS.map((p) => (React.createElement(PresetCard, { key: p.key, p: p, selected: preset === p.key, onSelect: setPreset, scan: scan })))),
            React.createElement("div", { className: "eop-wiz__foot" },
                React.createElement("div", { className: "eop-wiz__optin" },
                    React.createElement("label", null,
                        React.createElement("input", { type: "checkbox", checked: tracking, onChange: () => setTracking(!tracking) }),
                        __('Help improve Easy Optimizer', 'easy-optimizer')),
                    React.createElement("button", { type: "button", className: "eop-wiz__link", "aria-expanded": showInfo, onClick: () => setShowInfo(!showInfo) }, __('What\'s sent?', 'easy-optimizer'))),
                React.createElement("button", { type: "button", className: "eop-wiz__skip", onClick: skip, disabled: !!busy }, __('Skip, I\'ll set it up myself', 'easy-optimizer')),
                React.createElement("button", { type: "button", className: "eop-wiz__cta", onClick: finish, disabled: !!busy }, busy === 'apply' ? __('Applying…', 'easy-optimizer') : sprintf(/* translators: %s: another part of this message */ __('Apply %s', 'easy-optimizer'), (chosen ? chosen.name : '')))),
            showInfo && (React.createElement("div", { className: "eop-wiz__info" },
                React.createElement("p", null, ie(__('<b>Sent:</b> your site address, WordPress, PHP and Easy Optimizer versions, server software and host, whether WooCommerce is active, and which Easy Optimizer features are on.', 'easy-optimizer'), { b: React.createElement("strong", null) })),
                React.createElement("p", null, ie(__('<b>Never sent:</b> your content, your visitors\' data or your email address. Change it anytime in Settings.', 'easy-optimizer'), { b: React.createElement("strong", null) })))))));
}
const container = document.getElementById('easyopt-wizard-app');
if (container) {
    if (createRoot) {
        createRoot(container).render(React.createElement(Wizard, null));
    }
    else {
        wp.element.render(React.createElement(Wizard, null), container);
    }
}

})();
