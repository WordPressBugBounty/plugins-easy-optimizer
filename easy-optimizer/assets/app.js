(function () {
"use strict";
/**
 * Decides whether to show the WordPress.org review ask.
 *
 * Pure: no DOM, no clock, no storage. `now` is passed in so the 90-day
 * re-ask window is deterministic and testable.
 *
 * WordPress.org forbids incentivised reviews — nothing may be offered in
 * exchange for a rating. This gate only decides WHEN it is honest to ask.
 *
 *   results  { mobile: {before,after}, desktop: {before,after} }   (data.results)
 *   state    { reviewed, jobRunning, dismissedAt, now }
 *   returns  { fire, reason, facts? }
 */
var REVIEW_GATE = { MIN_DELTA: 10, MIN_MOBILE: 70, MIN_DESKTOP: 80, REASK_DAYS: 90 };

function reviewGate(results, state) {
    state = state || {};

    // Decisive and cheap: nothing below can change these answers.
    if (state.reviewed) { return { fire: false, reason: 'already_reviewed' }; }
    if (state.jobRunning) { return { fire: false, reason: 'scan_running' }; }

    var m = (results && results.mobile) || {};
    var d = (results && results.desktop) || {};

    // A score is usable only when the scan actually produced a number.
    // Both devices are checked, not just the one the panel is showing.
    var usable = function (r) { return !!r && typeof r.score === 'number' && r.failed !== true; };
    if (!usable(m.before) || !usable(m.after) || !usable(d.before) || !usable(d.after)) {
        return { fire: false, reason: 'incomplete' };
    }

    var facts = {
        mobileBefore: m.before.score,
        mobileAfter: m.after.score,
        mobileDelta: m.after.score - m.before.score,
        desktopBefore: d.before.score,
        desktopAfter: d.after.score,
        desktopDelta: d.after.score - d.before.score,
    };
    var no = function (reason) { return { fire: false, reason: reason, facts: facts }; };

    // Mobile carries the delta: desktop usually starts high, so mobile is
    // where an optimizer's work actually shows. The desktop floor below is
    // what stops us celebrating on a site that is still bad on desktop.
    if (facts.mobileDelta < REVIEW_GATE.MIN_DELTA) { return no('delta_too_small'); }
    if (!(facts.mobileAfter > REVIEW_GATE.MIN_MOBILE)) { return no('mobile_floor'); }
    if (!(facts.desktopAfter > REVIEW_GATE.MIN_DESKTOP)) { return no('desktop_floor'); }

    // Checked last, so `reason` on a snoozed install still tells you it
    // would otherwise have fired.
    if (state.dismissedAt) {
        if (((state.now || 0) - state.dismissedAt) < REVIEW_GATE.REASK_DAYS * 86400) {
            return no('snoozed');
        }
    }

    return { fire: true, reason: 'ok', facts: facts };
}

if (typeof module !== 'undefined' && module.exports) { module.exports = { reviewGate, REVIEW_GATE }; }
"use strict";
const React = wp.element;
// (audit 05) Translations: strings go through wp.i18n (script deps include wp-i18n).
const { __, _n, _x, sprintf } = wp.i18n;
const { createElement, Fragment, useState, useEffect, useCallback, useMemo, useRef } = wp.element;
const { createRoot } = wp.element;
// Cross-mount cache for dashboard stats (survives tab switches / remounts).
let __eopStatsCache = null;
// ── Config ──
const CFG = () => window.__EASYOPT__ || {};
// Free-tier size fallback. The live numbers come from the server (the /analyze
// response and the /cloud/usage payload); this is only used before either has
// arrived. Change the server config and every "Up to N" line follows.
// Trial sizing. The service is authoritative and sends these on /connect and
// /cloud/usage; this is only the pre-arrival fallback, so a slow first render
// never shows a blank or a wrong number.
const TRIAL_FALLBACK = { days: 14, gb: 10 };
// Deliberately leads with the time limit, not the allowance. A trial's shape
// is "14 days, then it stops" — burying that under a GB figure would make the
// end of the trial feel like a bait-and-switch.
const trialLine = (days, gb) => sprintf(/* translators: %1$s: number of trial days, %2$s: trial bandwidth in GB */ __('%1$s days of the full CDN, up to %2$s GB. No card, and your site keeps working when it ends.', 'easy-optimizer'), (days || TRIAL_FALLBACK.days), (gb || TRIAL_FALLBACK.gb));
// ── REST API ──
const api = {
    // On plain permalinks restUrl already has its "?" (index.php?rest_route=...).
    get: (path) => fetch(CFG().restUrl + (CFG().restUrl.includes('?') ? path.replace('?', '&') : path), {
        credentials: 'same-origin',
        headers: { 'X-WP-Nonce': CFG().restNonce }
    }).then(r => r.json()).catch(() => null),
    post: (path, body) => fetch(CFG().restUrl + path, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-WP-Nonce': CFG().restNonce },
        body: body ? JSON.stringify(body) : '{}'
    }).then(r => r.json()).catch(() => null),
};
// ── Cloud licence helpers (2.7.4) ──
// The same shape rule the plugin (EasyOpt_REST_Cloud::key_shape_ok) and the
// service apply: a license key is "sk_" + 29 printable characters, 32 in all.
// Checking it here answers a mis-paste instantly instead of after a slow round
// trip. (2.8.2) The fpfree_ key of the retired email signup is refused.
const keyShapeOk = (k) => /^sk_[\x21-\x7e]{29}$/.test(k);
const KEY_SHAPE_MSG = __("That doesn't look like a license key. License keys are 32 characters long and start with sk_ — copy the whole key from your trial or purchase email.", 'easy-optimizer');
const NO_SERVER_MSG = __("Couldn't reach the server. Please try again.", 'easy-optimizer');
// Message colours: errors red, success green, progress/neutral grey.
const noteColor = (kind) => kind === 'error' ? 'var(--eop-danger)' : (kind === 'ok' ? 'var(--eop-success)' : 'var(--eop-text-muted, #50575e)');
// On a trial? Either an account from the retired email signup (plan trial)
// or a Freemius trial licence (paid mechanics; the service reports the trial
// end it reads off the licence as usage.trial_ends_at).
const onCloudTrial = (d) => !!d && (d.plan === 'trial'
    || Number((d.usage && d.usage.trial_ends_at) || 0) > 0);
// Upgrade from either kind of trial. Freemius checkout is hosted, so the plan
// only changes when its webhook reaches the service; this opens checkout, then
// polls /cloud/refresh (bounded, ~2 minutes) until the account is paid and no
// trial is left running, and reloads. say(text, kind) reports progress.
function startCloudUpgrade(plan, say) {
    say(__('Opening checkout…', 'easy-optimizer'), 'info');
    return api.post('/cloud/upgrade', { plan: plan || 'single' }).then((r) => {
        if (!r || !r.success || !r.checkout_url) {
            say((r && r.message) || __('Could not open checkout. Please try again in a moment.', 'easy-optimizer'), 'error');
            return false;
        }
        window.open(r.checkout_url, '_blank', 'noopener');
        say(__('Complete your purchase in the new tab, then come back — this page picks it up automatically.', 'easy-optimizer'), 'info');
        let tries = 0;
        const t = setInterval(() => {
            tries++;
            api.post('/cloud/refresh', {}).then((u) => {
                if (u && u.plan && u.plan !== 'trial' && !onCloudTrial(u)) {
                    clearInterval(t);
                    say(__('Upgraded. Reloading…', 'easy-optimizer'), 'ok');
                    window.location.reload();
                }
            }).catch(() => { });
            if (tries > 24) {
                clearInterval(t);
                say(__('Still waiting on your purchase. Reload this page once it completes.', 'easy-optimizer'), 'info');
            }
        }, 5000);
        return true;
    });
}
// ── Helpers ──
const Icon = ({ id, cls }) => (React.createElement("svg", { className: cls || 'eop-icon' }, React.createElement("use", { href: '#eop-i-' + id })));
const nf = (n) => n != null && n.toLocaleString ? n.toLocaleString() : (n ?? '—');
// ── Credentials (2.8.0) ──
// Stored credentials never reach the browser. The server sends a map of which
// are set, with a masked hint (window.__EASYOPT__.secrets, and `secrets` on
// every settings response); the fields are write-only. Module-level so every
// panel reads the latest map on its next render.
let SECRET_HINTS = CFG().secrets || {};
const secretHint = (k) => SECRET_HINTS[k] || '';
const adoptSecrets = (r) => { if (r && r.secrets && typeof r.secrets === 'object' && !Array.isArray(r.secrets))
    SECRET_HINTS = r.secrets; };
// A write-only credential input. Typing a value makes it dirty and the normal
// Save bar stores it; "Remove" clears the stored value right away (an empty
// field is never a change, so the Save bar cannot express "delete").
function SecretInput({ name, settings, onChange, type, placeholder, style }) {
    const [, bump] = useState(0);
    const hint = secretHint(name);
    const value = settings[name] || '';
    const remove = () => {
        if (!confirm(__('Remove the saved value?', 'easy-optimizer')))
            return;
        api.post('/settings', { changes: { [name]: '' } }).then((r) => {
            adoptSecrets(r);
            onChange(name, '');
            bump((n) => n + 1);
        });
    };
    return React.createElement(Fragment, null, React.createElement("input", { type: type || "password", id: name, name: name, value: value, autoComplete: "new-password",
        placeholder: hint ? sprintf(/* translators: %s: end of the saved value */ __('Saved (%s) — type a new value to replace it', 'easy-optimizer'), hint) : (placeholder || ''),
        onChange: (e) => onChange(name, e.target.value), style: style }), hint && !value && React.createElement("button", { type: "button", className: "button-link", style: { marginLeft: '10px', color: 'var(--eop-danger)' }, onClick: remove }, __("Remove", 'easy-optimizer')));
}
// ── NAV CONFIG (2.8.0) ──
//
// A short sidebar, one item per section, with each section's pages as tabs
// across the top of the content area. The tab bar does the job the collapsed
// Advanced group used to do: the riskier pages sit one step further away, and
// nothing is hidden from someone looking for it.
//
// Old and stored tab names are translated by resolveRoute(). The Backend
// section's key is `server` because `backend` was the Backend Analyzer's, and
// an upgrading site can still have that stored.
const NAV = [
    { group: '', items: [
            { key: 'dashboard', label: __('Dashboard', 'easy-optimizer'), icon: 'gauge' },
            // (2.9.0) Scores over time and real-visitor speed (EasyOpt_Speed_Report).
            { key: 'speed', label: __('Speed Insights', 'easy-optimizer'), icon: 'trend' },
        ] },
    { group: __('Speed', 'easy-optimizer'), items: [
            { key: 'cache', label: __('Cache', 'easy-optimizer'), icon: 'layers' },
            { key: 'cssjs', label: __('Optimization', 'easy-optimizer'), icon: 'bolt' },
            { key: 'media', label: __('Media', 'easy-optimizer'), icon: 'image' },
            { key: 'cdn', label: __('Cloudflare & CDN', 'easy-optimizer'), icon: 'cloud' },
        ] },
    { group: __('Server', 'easy-optimizer'), items: [
            { key: 'server', label: __('Backend', 'easy-optimizer'), icon: 'db' },
        ] },
    { group: __('Tools', 'easy-optimizer'), items: [
            { key: 'lighthouse', label: __('Lighthouse Fixes', 'easy-optimizer'), icon: 'eye' },
            { key: 'diagnostics', label: __('Diagnostics', 'easy-optimizer'), icon: 'pulse' },
        ] },
    { group: '', items: [
            { key: 'flux', label: __('Easy Optimizer Pro', 'easy-optimizer'), icon: 'cloud' },
            { key: 'settings', label: __('Settings', 'easy-optimizer'), icon: 'gear' },
        ] },
];
// Dashboard and Cloud Optimization are not here: they draw their own header.
const SECTIONS = {
    speed: { title: __('Speed Insights', 'easy-optimizer'), desc: __('Your PageSpeed scores over time, and how fast your site is for real visitors.', 'easy-optimizer'), tabs: [
            { key: 'scores', label: __('Scores', 'easy-optimizer'), icon: 'gauge' },
            { key: 'visitors', label: __('Real visitors', 'easy-optimizer'), icon: 'users' },
        ] },
    cache: { title: __('Cache', 'easy-optimizer'), desc: __('Show visitors a saved copy instead of building each page again.', 'easy-optimizer'), tabs: [
            { key: 'page-cache', label: __('Page cache', 'easy-optimizer'), icon: 'layers', desc: __('Saves a ready-made copy of each page and shows it to later visitors, so WordPress doesn\'t rebuild it every time.', 'easy-optimizer') },
            { key: 'warmup', label: __('Warm-up', 'easy-optimizer'), icon: 'refresh', desc: __('Builds the cache in the background, so visitors almost never wait for a page to be built.', 'easy-optimizer') },
            { key: 'rules', label: __('Rules', 'easy-optimizer'), icon: 'filter', desc: __('Which pages, visitors and URL tags (like ?utm_source=) the cache treats differently.', 'easy-optimizer') },
        ] },
    cssjs: { title: __('Optimization', 'easy-optimizer'), desc: __("Send less code, hold back what isn't needed, and start loading the next page early.", 'easy-optimizer'), tabs: [
            { key: 'js', label: __('JavaScript', 'easy-optimizer'), icon: 'code', desc: __('Hold scripts back so the page shows up first. Defer and Delay can run together.', 'easy-optimizer') },
            { key: 'css', label: __('CSS', 'easy-optimizer'), icon: 'brush', desc: __('Send each page only the CSS it uses.', 'easy-optimizer') },
            { key: 'prefetch', label: __('Prefetch pages', 'easy-optimizer'), icon: 'refresh', desc: __('Start loading the next page while the visitor is still deciding, so the click feels instant.', 'easy-optimizer') },
        ] },
    media: { title: __('Media', 'easy-optimizer'), desc: __("Smaller images, loaded only when needed, and fonts that never hide your text.", 'easy-optimizer'), tabs: [
            { key: 'images', label: __('Images', 'easy-optimizer'), icon: 'image' },
            { key: 'lazy', label: __('Lazy load', 'easy-optimizer'), icon: 'eye', desc: __('Loads images and videos only when visitors scroll near them, so the visible part appears first and LCP improves.', 'easy-optimizer') },
            { key: 'priority', label: __('Main image (LCP)', 'easy-optimizer'), icon: 'zap', desc: __('Load each page\'s main image first, so the biggest thing on screen shows up sooner.', 'easy-optimizer') },
            { key: 'fonts', label: __('Fonts', 'easy-optimizer'), icon: 'font', desc: __('Keep text visible while fonts load, and load only the fonts a page needs.', 'easy-optimizer') },
        ] },
    cdn: { title: __('Cloudflare & CDN', 'easy-optimizer'), desc: __('Clear Cloudflare and server caches along with yours, and serve files from a CDN.', 'easy-optimizer') },
    server: { title: __('Backend', 'easy-optimizer'), desc: __('Keep WordPress light behind the scenes.', 'easy-optimizer'), tabs: [
            { key: 'database', label: __('Database cleanup', 'easy-optimizer'), icon: 'trash', desc: __('Shrink your database: delete revisions, trash, spam and expired transients.', 'easy-optimizer') },
            { key: 'autoload', label: __('Autoload Health', 'easy-optimizer'), icon: 'db', desc: __('WordPress loads autoloaded options (saved settings) on every page. If they grow too big, every page slows down.', 'easy-optimizer') },
            { key: 'objectcache', label: __('Object cache', 'easy-optimizer'), icon: 'chip', desc: __('Redis object cache: keeps frequent database lookups in memory, speeding up WooCommerce and logged-in pages. Your host must provide Redis.', 'easy-optimizer') },
            { key: 'heartbeat', label: __('Heartbeat & Cron', 'easy-optimizer'), icon: 'heart', desc: __('Limit Heartbeat server load and control WP-Cron scheduled tasks.', 'easy-optimizer') },
            { key: 'cleanup', label: __('WordPress cleanup', 'easy-optimizer'), icon: 'broom', desc: __('Turn off built-in WordPress features most sites don\'t use. Each switch works on its own.', 'easy-optimizer') },
        ] },
    diagnostics: { title: __('Diagnostics', 'easy-optimizer'), desc: __("See what Easy Optimizer does to a page and find what's slowing it down.", 'easy-optimizer'), tabs: [
            { key: 'inspector', label: __('URL Inspector', 'easy-optimizer'), icon: 'info' },
            { key: 'analyzer', label: __('Backend Analyzer', 'easy-optimizer'), icon: 'pulse' },
        ] },
    lighthouse: { title: __('Lighthouse Fixes', 'easy-optimizer'), desc: __('Fix common Lighthouse audits without touching your theme.', 'easy-optimizer') },
    settings: { title: __('Settings', 'easy-optimizer'), desc: __('Everything about the plugin itself.', 'easy-optimizer') },
};
const OLD_ROUTES = {
    imgopt: ['media', 'images'], fonts: ['media', 'fonts'],
    objectcache: ['server', 'objectcache'], database: ['server', 'database'],
    heartbeat: ['server', 'heartbeat'], bloat: ['server', 'cleanup'],
    cloudflare: ['cdn'], accessibility: ['lighthouse'],
    backend: ['diagnostics', 'analyzer'], inspector: ['diagnostics', 'inspector'],
    navigation: ['cssjs', 'prefetch'],
};
const OLD_OPT_ROUTES = {
    js: ['cssjs', 'js'], css: ['cssjs', 'css'], lazy: ['media', 'lazy'],
    lcp: ['media', 'priority'], prefetch: ['cssjs', 'prefetch'],
};
function resolveRoute(t, sub) {
    let route = OLD_ROUTES[t] || [t, sub];
    if (t === 'cache' && sub === 'purge-cdn') {
        route = ['cdn'];
    }
    if (t === 'optimization') {
        route = OLD_OPT_ROUTES[sub || localStorage.getItem('easyopt_opt_sub')] || OLD_OPT_ROUTES.js;
    }
    return (route[0] === 'dashboard' || route[0] === 'flux' || SECTIONS[route[0]]) ? route : ['dashboard'];
}
// ── Collapsible help ──
function Collapsible({ title, children, defaultOpen, badge }) {
    const [open, setOpen] = useState(!!defaultOpen);
    return (React.createElement("div", { className: `eop-collapsible ${open ? 'eop-collapsible--open' : ''}` }, React.createElement("button", { type: "button", className: "eop-collapsible__toggle", onClick: () => setOpen(!open) }, React.createElement(Icon, { id: open ? 'chev-down' : 'chev-right', cls: "eop-icon eop-icon--xs" }), React.createElement("span", null, title), badge), open && React.createElement("div", { className: "eop-collapsible__body" }, children)));
}
// ── Sub-tab navigation ──
function SubTabNav({ tabs, active, onChange, page }) {
    const box = useRef(null);
    // The page tabs scroll sideways on a phone: keep the open one in view.
    useEffect(() => {
        const on = box.current && box.current.querySelector('.eop-subtab--active');
        if (on && box.current.scrollWidth > box.current.clientWidth) {
            box.current.scrollLeft += on.getBoundingClientRect().left - box.current.getBoundingClientRect().left;
        }
    }, [active]);
    return (React.createElement("div", { ref: box, className: "eop-subtabs" + (page ? " eop-subtabs--page" : "") }, tabs.map((t) => (React.createElement("button", { key: t.key, type: "button", className: `eop-subtab ${active === t.key ? 'eop-subtab--active' : ''}`, onClick: () => onChange(t.key) }, t.icon && React.createElement(Icon, { id: t.icon, cls: "eop-icon eop-icon--sm" }), React.createElement("span", null, t.label))))));
}
// ── Popup Modal ──
function ConfirmModal({ open, title, message, confirmLabel, onConfirm, onCancel, danger }) {
    if (!open)
        return null;
    return (React.createElement("div", { className: "easyopt-popup-overlay open", onClick: (e) => {
            if (e.target === e.currentTarget)
                onCancel();
        } }, React.createElement("div", { className: "easyopt-popup", role: "dialog", "aria-modal": "true", style: { maxWidth: '440px' } }, React.createElement("div", { className: "easyopt-popup-header" }, React.createElement("h2", { className: "easyopt-popup-title" }, title), React.createElement("button", { type: "button", className: "easyopt-popup-close", onClick: onCancel }, "\u00D7")), React.createElement("div", { className: "easyopt-popup-body" }, React.createElement("p", { style: { margin: 0, fontSize: '13px', lineHeight: '1.6' } }, message)), React.createElement("div", { className: "easyopt-popup-footer" }, React.createElement("button", { type: "button", className: "button button-secondary easyopt-popup-cancel", onClick: onCancel }, __("Cancel", 'easy-optimizer')), React.createElement("button", { type: "button", className: danger ? 'button eop-snap-delete' : 'button button-primary', onClick: onConfirm }, confirmLabel || __('Confirm', 'easy-optimizer'))))));
}
// (2.9.1) Disconnect, with an optional reason. The reason goes to FluxPress
// with the site's address, so a disconnect is never a mystery. Every button is
// type="button" and Enter is stopped in the note: the admin app sits inside one
// outer form, and Enter there presses Safe Mode.
// [value sent to FluxPress in English, label shown in the site's language]
const DISCONNECT_REASONS = [
    ["Just testing, or temporary", __("Just testing, or temporary", 'easy-optimizer')],
    ["Too expensive", __("Too expensive", 'easy-optimizer')],
    ["It didn't make my site faster", __("It didn't make my site faster", 'easy-optimizer')],
    ["Something on my site broke", __("Something on my site broke", 'easy-optimizer')],
    ["Moving to another site or host", __("Moving to another site or host", 'easy-optimizer')],
    ["Other", _x("Other", 'disconnect reason', 'easy-optimizer')],
];
function DisconnectModal({ open, title, message, onConfirm, onCancel }) {
    const [why, setWhy] = useState('');
    const [note, setNote] = useState('');
    useEffect(() => {
        if (open) {
            setWhy('');
            setNote('');
        }
    }, [open]);
    if (!open)
        return null;
    const reason = () => {
        const n = note.trim();
        return (why && n ? why + ' \u2014 ' + n : (why || n)).slice(0, 255);
    };
    // A portal: both buttons sit inside a <p>, which may not hold the dialog.
    return wp.element.createPortal(React.createElement("div", { className: "easyopt-popup-overlay open", onClick: (e) => {
            if (e.target === e.currentTarget)
                onCancel();
        } }, React.createElement("div", { className: "easyopt-popup", role: "dialog", "aria-modal": "true", "aria-labelledby": "eop-disc-title", style: { maxWidth: '460px' } }, React.createElement("div", { className: "easyopt-popup-header" }, React.createElement("h2", { className: "easyopt-popup-title", id: "eop-disc-title" }, title), React.createElement("button", { type: "button", className: "easyopt-popup-close", "aria-label": __("Close", 'easy-optimizer'), onClick: onCancel }, "\u00D7")), React.createElement("div", { className: "easyopt-popup-body" }, React.createElement("p", { style: { margin: '0 0 12px', fontSize: '13px', lineHeight: '1.6' } }, message), React.createElement("fieldset", { style: { margin: 0, padding: 0, border: 0 } }, React.createElement("legend", { style: { fontSize: '13px', fontWeight: 600, marginBottom: '6px' } }, __("Why are you disconnecting? (optional)", 'easy-optimizer')), DISCONNECT_REASONS.map(([r, shown]) => React.createElement("label", { key: r, style: { display: 'block', fontSize: '13px', margin: '0 0 6px', cursor: 'pointer' } }, React.createElement("input", { type: "radio", name: "eop-disc-why", value: r, checked: why === r, onChange: () => setWhy(r), style: { marginRight: '6px' } }), shown))), React.createElement("input", { type: "text", value: note, maxLength: 200, placeholder: __("Anything else? (optional)", 'easy-optimizer'), "aria-label": __("Anything else? (optional)", 'easy-optimizer'), style: { width: '100%', marginTop: '6px' },
        onChange: (e) => setNote(e.target.value),
        onKeyDown: (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
            }
        } })), React.createElement("div", { className: "easyopt-popup-footer" }, React.createElement("button", { type: "button", className: "button button-secondary easyopt-popup-cancel", onClick: onCancel }, __("Cancel", 'easy-optimizer')), React.createElement("button", { type: "button", className: "button eop-snap-delete", onClick: () => onConfirm(reason()) }, __("Disconnect", 'easy-optimizer'))))), document.body);
}
// ── Save Bar ──
function SaveBar({ dirty, onSave, onDiscard, saving }) {
    const n = Object.keys(dirty).length;
    useEffect(() => {
        const h = (e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === 's') {
                e.preventDefault();
                if (n > 0)
                    onSave();
            }
        };
        document.addEventListener('keydown', h);
        return () => document.removeEventListener('keydown', h);
    }, [n, onSave]);
    useEffect(() => {
        const h = (e) => {
            if (n > 0) {
                e.preventDefault();
                e.returnValue = '';
            }
        };
        window.addEventListener('beforeunload', h);
        return () => window.removeEventListener('beforeunload', h);
    }, [n]);
    return (React.createElement("div", { className: `eop-savebar ${n > 0 ? 'eop-savebar--visible' : ''}`, role: "region", "aria-live": "polite", "aria-hidden": n === 0 ? 'true' : 'false' }, React.createElement("span", { className: "eop-savebar__dot", "aria-hidden": "true" }), React.createElement("span", { className: "eop-savebar__label" }, __("You have ", 'easy-optimizer'), React.createElement("strong", { className: "eop-savebar__count" }, n, " unsaved ", n === 1 ? 'change' : 'changes'), "."), React.createElement("button", { type: "button", className: "eop-savebar__discard", onClick: onDiscard }, __("Discard", 'easy-optimizer')), React.createElement("button", { type: "button", className: `eop-savebar__save ${saving ? 'eop-savebar__save--busy' : ''}`, disabled: saving, onClick: onSave }, __("Save changes", 'easy-optimizer'))));
}
// ── Toast ──
function Toast({ text, kind }) {
    if (!text)
        return null;
    return React.createElement("div", { className: `eop-toast eop-toast--visible ${kind ? 'eop-toast--' + kind : ''}`, role: "status", "aria-live": "polite" }, text);
}
// ── Field helpers ──
function Check({ name, label, desc, caution, badge, settings, onChange, bold, cls, disabled, on }) {
    const checked = on !== undefined ? on : Number(settings[name]) === 1;
    const rowCls = "easyopt-field-row" + (disabled ? " easyopt-field-row--disabled" : "");
    return (React.createElement("div", { className: rowCls }, React.createElement("label", { className: cls }, React.createElement("input", { type: "checkbox", name: name, className: cls, value: "1", checked: checked, disabled: !!disabled, onChange: () => { if (disabled) {
            return;
        } onChange(name, checked ? '0' : '1'); } }), bold ? React.createElement("strong", null, label, badge) : label), desc && React.createElement("p", { className: "description" }, desc), caution && React.createElement("p", { className: "eop-caution" }, React.createElement(Icon, { id: "warn", cls: "eop-icon eop-icon--xs" }), React.createElement("span", null, caution))));
}
function SelectField({ name, label, settings, onChange, options }) {
    return (React.createElement("div", { className: "easyopt-row" }, React.createElement("label", { htmlFor: name }, label), React.createElement("select", { id: name, name: name, value: settings[name] || '', onChange: (e) => onChange(name, e.target.value) }, options.map((o) => React.createElement("option", { key: o.value, value: o.value, disabled: o.disabled }, o.label)))));
}
// ── Dependency warning ──
function DepWarning({ message, linkLabel, onLink }) {
    return (React.createElement("div", { className: "eop-dep-warning" }, React.createElement(Icon, { id: "warn", cls: "eop-icon eop-icon--sm" }), React.createElement("span", null, message), linkLabel && React.createElement("button", { type: "button", className: "eop-dep-warning__link", onClick: onLink }, linkLabel)));
}
// ── Settings cards (2.8.0) ──
// One card per job on the settings pages. A master card's toggle sits beside
// its title and its rows only show while it is on. They hold the same fields
// as before (Check, SelectField, ChipList), so saving is unchanged.
function CardPage({ id, children }) {
    return React.createElement("div", { style: { display: "block" }, className: "eop-panel eop-panel--cards", id: "eop-panel-" + id }, children);
}
function CardBadge({ text, tone }) {
    return React.createElement("span", { className: "eop-badge eop-badge-" + (tone || 'info') }, text);
}
function Card({ title, badge, desc, action, children }) {
    return React.createElement("section", { className: "eop-set" }, React.createElement("div", { className: "eop-set__top" }, React.createElement("h2", { className: "eop-set__title" }, title, badge), action), desc && React.createElement("p", { className: "eop-set__desc" }, desc), React.createElement("div", { className: "eop-set__rows" }, children));
}
function MasterCard({ name, title, badge, desc, settings, onChange, on, onToggle, disabled, always, children }) {
    const checked = on !== undefined ? on : Number(settings[name]) === 1;
    const rows = checked ? React.Children.toArray(children) : [];
    return React.createElement("section", { className: "eop-set" }, React.createElement("div", { className: "eop-set__master" }, React.createElement("input", { type: "checkbox", id: name, name: name, value: "1", checked: checked, disabled: !!disabled, onChange: onToggle || (() => onChange(name, checked ? '0' : '1')) }), React.createElement("div", { className: "eop-set__head" }, React.createElement("h2", { className: "eop-set__title" }, React.createElement("label", { htmlFor: name }, title), badge), desc && React.createElement("p", { className: "eop-set__desc" }, desc))), (rows.length > 0 || always) && React.createElement("div", { className: "eop-set__rows eop-set__rows--under" }, rows, always));
}
function CardActions({ children }) {
    return React.createElement("div", { className: "eop-set__actions" }, children);
}
// ═══════════════════════════════════════════════════
//  DASHBOARD PANEL
// ═══════════════════════════════════════════════════
// ═══════════════════════════════════════════════════
//  PSI BENCHMARK — Before vs After rings (2.4.0)
// ═══════════════════════════════════════════════════
function ScoreRing({ score, faded, label, badge }) {
    // (2.9.0) badge: null hides the Before/After tag (the Pro tab's pitch).
    const tag = badge !== undefined ? badge : (faded ? __('Before', 'easy-optimizer') : __('After', 'easy-optimizer'));
    const R = 52, C = 2 * Math.PI * R;
    const has = typeof score === 'number';
    const col = !has ? 'var(--eop-border, #d6d9de)' : faded ? '#9aa1ad' : score >= 90 ? '#0c9d57' : score >= 50 ? '#f0a429' : '#e5484d';
    return (React.createElement("div", { style: { flex: 1, border: '1px solid var(--eop-border, #e3e5e8)', borderRadius: '14px', padding: '18px 10px 14px', display: 'flex', flexDirection: 'column', alignItems: 'center', position: 'relative', background: faded ? 'var(--eop-bg-alt, #fafafb)' : 'rgba(226,245,236,.35)' } }, tag ? React.createElement("span", { style: { position: 'absolute', top: '-11px', padding: '3px 12px', borderRadius: '20px', fontSize: '12px', fontWeight: 700, border: '1px solid var(--eop-border, #e3e5e8)', background: '#fff', color: faded ? '#9aa1ad' : '#0c9d57' } }, tag) : null, React.createElement("div", { style: { position: 'relative', width: '116px', height: '116px' } }, React.createElement("svg", { width: "116", height: "116", viewBox: "0 0 116 116", style: { transform: 'rotate(-90deg)', display: 'block' } }, React.createElement("circle", { cx: "58", cy: "58", r: R, fill: "none", stroke: "#eceef2", strokeWidth: "10" }), React.createElement("circle", { cx: "58", cy: "58", r: R, fill: "none", stroke: col, strokeWidth: "10", strokeLinecap: "round", strokeDasharray: C, strokeDashoffset: has ? C * (1 - score / 100) : C, style: { transition: 'stroke-dashoffset 1s cubic-bezier(.4,0,.2,1)' } })), React.createElement("div", { style: { position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '36px', fontWeight: 800, color: col } }, has ? score : '—')), React.createElement("div", { style: { fontWeight: 700, fontSize: '13px', marginTop: '10px', color: faded ? 'var(--eop-text-soft, #6b7280)' : 'inherit' } }, label)));
}
function HostingCTA() {
    return React.createElement("div", { className: "eop-host-row" }, React.createElement("span", { className: "eop-host-row__text" }, React.createElement("strong", null, __("On slow hosting?", 'easy-optimizer')), __(" WordPress on high-performance cloud servers — often the single biggest speed win.", 'easy-optimizer')), React.createElement("a", { href: "https://unified.cloudways.com/signup?id=662383", target: "_blank", rel: "sponsored nofollow noopener", className: "eop-host-cta" }, React.createElement("span", { className: "eop-host-cta__shine", "aria-hidden": "true" }), __("\u26A1 Upgrade hosting", 'easy-optimizer')));
}
// ═══════════════════════════════════════════════════
//  REVIEW ASK (2.6.3)
// ═══════════════════════════════════════════════════
// The decision lives in reviewGate() — react-src/review-gate.js, concatenated
// into this bundle by build.sh and covered by tests/review-gate.test.js.
// This component only renders what the gate already decided, which is why the
// gate could be tested before the card existed.
//
// WordPress.org forbids incentivised reviews: nothing is offered in exchange.
//
// reviewGate is a bundle-level global, like `wp` above: build.sh concatenates
// review-gate.js into the same IIFE. Deliberately not `declare`d, so this file
// stays parseable as plain JS and can be syntax-checked without tsc.
function ReviewAsk({ data, settings }) {
    const [step, setStep] = useState(null);
    const s = settings || {};
    const verdict = reviewGate((data && data.results) || {}, {
        reviewed: !!Number(s['easyopt_review_done']),
        jobRunning: !!(data && data.job && data.job.status === 'running'),
        dismissedAt: Number(s['easyopt_review_dismissed_at']) || null,
        now: Math.floor(Date.now() / 1000),
    });
    if (!verdict.fire && !step) {
        return null;
    }
    const remember = (changes) => { api.post('/settings', { changes: changes }); };
    // Snooze for the gate's 90-day window (REASK_DAYS).
    const dismiss = () => remember({ easyopt_review_dismissed_at: Math.floor(Date.now() / 1000) });
    const snooze = () => { dismiss(); setStep('gone'); };
    const done = () => { remember({ easyopt_review_done: 1 }); setStep('gone'); };
    if (step === 'gone') {
        return null;
    }
    if (step === 'help') {
        return React.createElement("div", { style: { marginTop: '14px', padding: '12px 14px', border: '1px solid var(--eop-border, #e6e8ee)', borderRadius: 'var(--eop-r-sm, 8px)' } }, React.createElement("div", { style: { fontWeight: 700, marginBottom: '4px' } }, __("Sorry — what went wrong?", 'easy-optimizer')), React.createElement("p", { style: { margin: '0 0 10px', fontSize: '13px', color: 'var(--eop-sub, #475569)' } }, __("Tell us on the support forum and we'll take a look. Most issues turn out to be a plugin conflict we can pin down quickly.", 'easy-optimizer')), React.createElement("a", { className: "button button-primary", href: "https://wordpress.org/support/plugin/easy-optimizer/#new-topic-0", target: "_blank", rel: "noopener", onClick: () => setStep('gone') }, __("Open a support thread", 'easy-optimizer')));
    }
    const f = verdict.facts;
    return React.createElement("div", { style: { marginTop: '14px', display: 'flex', alignItems: 'center', gap: '14px', flexWrap: 'wrap', padding: '12px 14px', background: 'var(--eop-ok-soft, #d1fae5)', border: '1px solid var(--eop-ok, #10b981)', borderRadius: 'var(--eop-r-sm, 8px)' } }, React.createElement("div", { style: { fontSize: '22px', fontWeight: 800, color: 'var(--eop-ok-fg, #047857)', lineHeight: 1 } }, "+" + f.mobileDelta), React.createElement("div", { style: { flex: '1 1 260px', fontSize: '13px', color: 'var(--eop-ok-fg, #047857)' } }, React.createElement("strong", null, sprintf(/* translators: %1$s: mobile score before, %2$s: mobile score after */ __('Mobile PageSpeed went %1$s → %2$s.', 'easy-optimizer'), f.mobileBefore, f.mobileAfter)), sprintf(/* translators: %s: desktop score */ __(' Desktop is at %s. If Easy Optimizer earned it, a review helps other people find it.', 'easy-optimizer'), f.desktopAfter)), React.createElement("div", { style: { display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' } }, React.createElement("a", { className: "button button-primary button-small", href: "https://wordpress.org/support/plugin/easy-optimizer/reviews/#new-post", target: "_blank", rel: "noopener", onClick: done }, __("★ Leave a review", 'easy-optimizer')), React.createElement("button", { type: "button", className: "button button-small", onClick: snooze }, __("Not now", 'easy-optimizer')), React.createElement("button", { type: "button", onClick: () => { dismiss(); setStep('help'); }, style: { background: 'none', border: 0, padding: 0, cursor: 'pointer', fontSize: '12px', color: 'var(--eop-sub, #475569)', textDecoration: 'underline' } }, __("Something's wrong", 'easy-optimizer'))));
}
// (2.9.0) THE PRO ASK UNDER THE SPEED TEST. One ask per result, in the same
// slot as the review ask:
//   - the review ask wins whenever its gate fires (it renders, this doesn't);
//   - a site that never connected, mobile under 90 → the Pro ask;
//   - a Pro site under 90 → the guarantee help line, never a sales ask;
//   - 90+, a running test, or "Not now" in the last 30 days → nothing.
const PRO_ASK_SNOOZE_DAYS = 30;
function ProAsk({ data, settings, cloud }) {
    const [gone, setGone] = useState(false);
    const s = settings || {};
    if (gone || !data || !cloud) {
        return null;
    }
    if (data.job && data.job.status === 'running') {
        return null;
    }
    const review = reviewGate(data.results || {}, {
        reviewed: !!Number(s['easyopt_review_done']),
        jobRunning: false,
        dismissedAt: Number(s['easyopt_review_dismissed_at']) || null,
        now: Math.floor(Date.now() / 1000),
    });
    if (review.fire) {
        return null;
    }
    const m = (data.results && data.results.mobile) || {};
    const after = m.after && typeof m.after.score === 'number' ? m.after.score : null;
    const before = m.before && typeof m.before.score === 'number' ? m.before.score : null;
    if (after === null || after >= 90) {
        return null;
    }
    if (cloud.connected) {
        return React.createElement("div", { className: "eop-proask eop-proask--svc" }, React.createElement(Icon, { id: "check", cls: "eop-icon" }), React.createElement("div", { className: "eop-proask__txt" }, React.createElement("strong", null, sprintf(/* translators: %s: mobile score now */ __('Mobile is at %s. Your Pro guarantee covers getting it to 90+.', 'easy-optimizer'), after)), __(" Some themes need hand tuning; we'll do it with you.", 'easy-optimizer')), React.createElement("a", { className: "eop-btn eop-btn--ghost eop-btn--sm", href: "https://fluxpress.io/contact/?utm_source=plugin&utm_medium=pro_guarantee", target: "_blank", rel: "noopener" }, __("Get help reaching 90", 'easy-optimizer')));
    }
    if (cloud.trial_pending) {
        return null;
    }
    const snoozedAt = Number(s['easyopt_pro_ask_dismissed_at']) || 0;
    if (snoozedAt && (Math.floor(Date.now() / 1000) - snoozedAt) < PRO_ASK_SNOOZE_DAYS * 86400) {
        return null;
    }
    const notNow = () => { api.post('/settings', { changes: { easyopt_pro_ask_dismissed_at: Math.floor(Date.now() / 1000) } }); setGone(true); };
    const won = before !== null && after - before >= 10;
    return React.createElement("div", { className: "eop-proask" }, React.createElement("span", { className: "eop-proask__badge" }, React.createElement(Icon, { id: "zap", cls: "eop-icon" })), React.createElement("div", { className: "eop-proask__txt" }, won
        ? React.createElement(React.Fragment, null, React.createElement("strong", null, sprintf(/* translators: %1$s: mobile score before, %2$s: mobile score now */ __('Free took mobile from %1$s to %2$s.', 'easy-optimizer'), before, after)), __(" Easy Optimizer Pro takes it the rest of the way to 90+, or you don't pay.", 'easy-optimizer'))
        : React.createElement(React.Fragment, null, React.createElement("strong", null, sprintf(/* translators: %s: mobile score now */ __('Mobile is at %s.', 'easy-optimizer'), after)), __(" Easy Optimizer Pro gets it to 90+, or you don't pay.", 'easy-optimizer')), React.createElement("span", { className: "eop-proask__fine" }, __("14 days free \u00b7 No card \u00b7 Everything goes back if you stop \u00b7 ", 'easy-optimizer'), React.createElement("a", { href: PRO_GUARANTEE_URL, target: "_blank", rel: "noopener" }, __("How the guarantee works", 'easy-optimizer')))), React.createElement("div", { className: "eop-proask__acts" }, React.createElement("button", { type: "button", className: "eop-btn eop-btn--solid eop-btn--sm", onClick: () => openPro('psi') }, __("Try Pro free", 'easy-optimizer')), React.createElement("button", { type: "button", className: "button button-small", onClick: notNow }, __("Not now", 'easy-optimizer'))));
}
function PsiBenchmark({ showToast: toast, data, refresh, onCloudways, dev, setDev, settings, cloud, switchTab }) {
    // (2.6.0) `dev` is owned by DashboardPanel now: the "What to fix next"
    // card below shows findings for the SAME device, and two independent
    // toggles showing mobile scores next to desktop recommendations would be
    // quietly wrong. Still mobile-first, still mobile on the left.
    const [starting, setStarting] = useState(false);
    const results = (data && data.results) || {};
    const d = results[dev] || {};
    const before = d.before, after = d.after;
    const delta = before && after ? after.score - before.score : null;
    const job = data && data.job;
    const running = job && job.status === 'running';
    const doneSteps = running ? Object.keys(job.steps).filter((k) => job.steps[k] !== 'pending').length : 0;
    const totalSteps = running ? Object.keys(job.steps).length : 0;
    const start = () => {
        setStarting(true);
        api.post('/psi/benchmark', {}).then((r) => {
            setStarting(false);
            if (!r || r.code) {
                toast((r && r.message) || __('Could not start the speed test.', 'easy-optimizer'), 'error');
                return;
            }
            refresh(); // shared store begins polling
        });
    };
    const setAuto = (on) => {
        api.post('/psi/auto', { on: on ? 1 : 0 }).then(() => refresh());
    };
    // (2.9.0) `alt`: the key an older result kept the value under.
    const vital = (name, key, alt) => (React.createElement("div", { style: { display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '9px' } }, React.createElement("span", { style: { fontWeight: 700, fontSize: '13px' } }, name), React.createElement("span", { style: { fontSize: '13px', color: '#9aa1ad', textDecoration: 'line-through' } }, (before && (before[key] || (alt && before[alt]))) || '—'), React.createElement("span", { style: { color: '#9aa1ad' } }, "\u203A"), React.createElement("span", { style: { fontSize: '14px', color: '#0c9d57', fontWeight: 800 } }, (after && (after[key] || (alt && after[alt]))) || '—')));
    const lastTs = after && after.tested_at ? new Date(after.tested_at * 1000).toLocaleString() : null;
    const shownScore = after ? after.score : (before ? before.score : null);
    // Host recommendation CTA is disabled. Flip ENABLE_HOST_CTA to true to
    // bring it back later. Hosting detection / Varnish purge are unaffected.
    const ENABLE_HOST_CTA = false;
    const showCTA = ENABLE_HOST_CTA && !onCloudways && typeof shownScore === 'number' && shownScore < 85;
    // (2.9.0) Out of free tests on a site without Pro: the Pro ask takes the
    // Run button's place (clicking it only gave an error). Soft, not solid:
    // ProAsk above may already show the card's solid Pro button.
    const outOfTests = !!data && !data.own_key && Number(data.manual_left) <= 0
        && !!cloud && !cloud.connected && !cloud.trial_pending;
    // (2.9.0) A Pro site runs the Pro test here, counted in the same daily
    // tests as Speed Insights' Run test now.
    const pro = !!(data && Number(data.pro));
    const proOut = pro && Number(data.manual_left) <= 0;
    return (React.createElement("div", { style: { border: '1px solid var(--eop-border, #e3e5e8)', borderRadius: '14px', padding: '20px', marginBottom: '22px' } }, React.createElement("div", { style: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: '20px' } }, React.createElement("div", null, React.createElement("div", { style: { fontSize: '11px', fontWeight: 800, letterSpacing: '.07em', color: '#9aa1ad' } }, __("GOOGLE PAGESPEED", 'easy-optimizer')), React.createElement("div", { style: { fontSize: '18px', fontWeight: 800, marginTop: '4px' } }, __("Your speed, before and after", 'easy-optimizer'))), React.createElement("div", { style: { display: 'inline-flex', gap: '4px', background: '#eef0f4', padding: '4px', borderRadius: '10px' } }, ['mobile', 'desktop'].map(s => React.createElement("button", { key: s, type: "button", onClick: () => setDev(s), style: { border: 'none', cursor: 'pointer', padding: '6px 14px', borderRadius: '7px', fontSize: '12px', fontWeight: 700, background: dev === s ? '#fff' : 'transparent', color: dev === s ? 'var(--eop-accent, #5b4ee8)' : '#6b7280', boxShadow: dev === s ? '0 1px 3px rgba(20,18,40,.12)' : 'none' } }, s === 'mobile' ? __('Mobile', 'easy-optimizer') : __('Desktop', 'easy-optimizer'))))), React.createElement("div", { className: "eop-psi-rings" }, React.createElement(ScoreRing, { score: before ? before.score : null, faded: true, label: __("Without Easy Optimizer", 'easy-optimizer') }), React.createElement("div", { style: { display: 'flex', flexDirection: 'column', alignItems: 'center', padding: '0 4px' } }, React.createElement("div", { style: { fontSize: '30px', fontWeight: 800, color: delta !== null && delta >= 0 ? '#0c9d57' : '#e5484d', lineHeight: 1 } }, delta !== null ? (delta >= 0 ? '+' : '') + delta : '—'), React.createElement("div", { style: { color: '#9aa1ad', fontSize: '11px', fontWeight: 700, marginTop: '6px', letterSpacing: '.04em' } }, __("POINTS", 'easy-optimizer'))), React.createElement(ScoreRing, { score: after ? after.score : null, faded: false, label: __("With Easy Optimizer", 'easy-optimizer') })), React.createElement("div", { className: "eop-psi-vitals" }, vital(__('LCP', 'easy-optimizer'), 'lcp'), vital(__('CLS', 'easy-optimizer'), 'cls'), vital(__('TBT', 'easy-optimizer'), 'tbt', 'inp')), showCTA && React.createElement(HostingCTA, null), React.createElement(ReviewAsk, { data: data, settings: settings }), React.createElement(ProAsk, { data: data, settings: settings, cloud: cloud }), job && job.died && React.createElement("p", { className: "eop-caution", style: { margin: '14px 0 0' } }, React.createElement(Icon, { id: "warn", cls: "eop-icon eop-icon--xs" }), React.createElement("span", null, job.message)), React.createElement("div", { style: { display: 'flex', alignItems: 'center', gap: '12px', justifyContent: 'flex-end', marginTop: '14px', flexWrap: 'wrap' } }, running
        ? React.createElement("span", { style: { display: 'inline-flex', alignItems: 'center', gap: '8px', color: 'var(--eop-accent, #5b4ee8)', fontSize: '13px', fontWeight: 600 } }, React.createElement("span", { className: "eop-spinner", "aria-hidden": "true" }), (job && job.pro
            ? __("Testing your home page on phone and desktop\u2026 (1\u20132 min \u2014 you can leave this page)", 'easy-optimizer')
            : job && job.status === 'running' && !job.cron_seen && (Math.floor(Date.now() / 1000) - (Number(job.started) || 0)) > 15
                ? sprintf(/* translators: %1$s: tests done, %2$s: tests in total */ __('Testing your site… %1$s/%2$s done — running via your browser (wp-cron looks blocked by a firewall); keep this page open', 'easy-optimizer'), doneSteps, totalSteps)
                : sprintf(/* translators: %1$s: tests done, %2$s: tests in total */ __('Testing your site… %1$s/%2$s done (1–2 min — you can leave this page)', 'easy-optimizer'), doneSteps, totalSteps)))
        : React.createElement(React.Fragment, null, data && data.own_key_valid && !pro && React.createElement("label", { style: { display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12px', color: 'var(--eop-text-soft, #6b7280)', fontWeight: 600 } }, React.createElement("input", { type: "checkbox", checked: Number(data.auto) === 1, onChange: (e) => setAuto(e.target.checked), style: { margin: 0 } }), __("Re-test automatically every day", 'easy-optimizer')), React.createElement("span", { style: { color: '#9aa1ad', fontSize: '12px', fontWeight: 600 } }, lastTs ? sprintf(/* translators: %s: date and time */ __('Last tested %s', 'easy-optimizer'), lastTs) : (data ? __('Not tested yet', 'easy-optimizer') : __('Loading…', 'easy-optimizer')), pro
            ? sprintf(/* translators: %1$s: tests left today, %2$s: tests allowed a day */ _n(' · %1$s of %2$s test left today', ' · %1$s of %2$s tests left today', Number(data.manual_limit), 'easy-optimizer'), data.manual_left, data.manual_limit)
            : data && !data.own_key && !outOfTests && sprintf(/* translators: %1$s: tests left today, %2$s: tests allowed a day */ _n(' · %1$s of %2$s free test left today', ' · %1$s of %2$s free tests left today', Number(data.manual_limit), 'easy-optimizer'), data.manual_left, data.manual_limit)), switchTab && cloud && !cloud.connected && React.createElement("button", { type: "button", className: "button button-small", onClick: () => switchTab('speed') }, __("Open Speed Insights", 'easy-optimizer')), proOut
            ? React.createElement("span", { style: { fontSize: '12px', fontWeight: 600 } }, sprintf(/* translators: %s: tests allowed a day */ _n('No tests left today. %s more tomorrow.', 'No tests left today. %s more tomorrow.', Number(data.manual_limit), 'easy-optimizer'), data.manual_limit))
            : outOfTests
                ? React.createElement("span", { className: "eop-outtests" }, React.createElement("span", null, React.createElement("strong", null, __("No free tests left today.", 'easy-optimizer')), __(" Pro gives you 10 a day plus weekly checks", 'easy-optimizer'), switchTab ? React.createElement(React.Fragment, null, __(", or ", 'easy-optimizer'), React.createElement("a", { href: "#", onClick: (e) => { e.preventDefault(); switchTab('settings'); } }, __("use your own Google key", 'easy-optimizer'))) : null, "."), React.createElement("button", { type: "button", className: "eop-btn eop-btn--soft eop-btn--sm", onClick: () => openPro('speed') }, __("Try Pro free", 'easy-optimizer')))
                : React.createElement("button", { type: "button", className: "button button-small button-primary", disabled: starting || !data, onClick: start }, starting ? __('Starting…', 'easy-optimizer') : before ? __('Run speed test', 'easy-optimizer') : __('Run first speed test', 'easy-optimizer')))), switchTab && cloud && cloud.connected && React.createElement(SpeedStrip, { switchTab: switchTab, cloud: cloud })));
}
// (2.9.0) One line at the foot of the PageSpeed card: the latest Speed Report
// result (or a drop), drawn by assets/speed-report.js from /speed/summary,
// which answers from the last sync without calling out. Pro and trial sites
// only: a free site gets the Open Speed Insights button instead.
function SpeedStrip({ switchTab, cloud }) {
    const box = useRef(null);
    const on = cloud ? String(!!cloud.connected) : '';
    useEffect(() => {
        const SR = window.EasyOptSpeed;
        if (!box.current || !SR || !cloud) {
            return;
        }
        box.current.innerHTML = '';
        SR.dashStrip(box.current, { restUrl: CFG().restUrl, nonce: CFG().restNonce, onNav: (t, s) => switchTab(t, s), onPro: (ctx) => openPro(ctx) });
    }, [on]);
    return React.createElement("div", { ref: box, className: "eop-speed-strip" });
}
// (2.9.0) SPEED REPORT page. Drawn by assets/speed-report.js (plain JS, no
// build step; the same file draws the posts list's Speed column). React only
// gives it a box, the sub-tab and the app's toast, Pro popup and navigation.
function SpeedReportPanel({ sub, switchTab, showToast, settings, applyServerSettings }) {
    const box = useRef(null);
    const inst = useRef(null);
    const settingsRef = useRef(settings);
    settingsRef.current = settings;
    useEffect(() => {
        const SR = window.EasyOptSpeed;
        if (!box.current || !SR) {
            return;
        }
        inst.current = SR.mount(box.current, {
            restUrl: CFG().restUrl, nonce: CFG().restNonce, sub: sub,
            toast: (m, k) => showToast(m, k), onPro: (ctx) => openPro(ctx),
            onNav: (t, s) => switchTab(t, s), onSub: (s) => switchTab('speed', s),
            getSettings: () => settingsRef.current,
            // (audit 06) Try it and learned exclusions change settings on the server.
            applyServer: (changes) => applyServerSettings && applyServerSettings(changes),
        });
        return () => { if (inst.current) {
            inst.current.destroy();
            inst.current = null;
        } };
    }, []);
    useEffect(() => { if (inst.current) {
        inst.current.setSub(sub);
    } }, [sub]);
    return React.createElement("div", { ref: box });
}
// ═══════════════════════════════════════════════════
//  WHAT TO FIX NEXT (2.6.0)
// ═══════════════════════════════════════════════════
// Replaces the old "Key Features / Feature status" card, which was six
// read-only toggles duplicating the sidebar — it told the user nothing they
// could act on. This card is driven by real PageSpeed findings, each tied to
// one Easy Optimizer setting, ranked by estimated saving.
//
// The audit → setting mapping, the already-on handling and the ranking all
// live server-side in EasyOpt\Psi\Client (see action_map() /
// recommendations_from()), because those decisions need to know which
// settings are on and which audit IDs this build understands. React only
// renders what it is given.
//
// Set to true to bring the old feature-status list back to the dashboard;
// get_module_statuses() and its REST field are untouched either way, and the
// list itself is unchanged, so this is a one-flag revert.
const SHOW_FEATURE_STATUS_CARD = false;
// Chips name the Core Web Vital each finding moves. Distinct hues so the eye
// can group by metric down the list; LCP and CLS come straight from the token
// set, INP uses a sky pair from the same Tailwind family the palette is built
// on (there is no existing token in that hue).
const EOP_METRIC_CHIP = {
    LCP: { bg: 'var(--eop-brand-soft, #eeebff)', fg: 'var(--eop-brand, #5b4ed9)' },
    CLS: { bg: 'var(--eop-warn-soft, #fef3c7)', fg: 'var(--eop-warn-fg, #92400e)' },
    INP: { bg: '#e0f2fe', fg: '#0369a1' },
};
function eopSaving(ms) {
    const n = Number(ms) || 0;
    if (n <= 0) {
        return '';
    }
    return n >= 1000
        ? sprintf(/* translators: %s: another part of this message */ __('est. saving %s s', 'easy-optimizer'), (n / 1000).toFixed(1))
        : sprintf(/* translators: %s: time saved, in milliseconds */ __('est. saving %s ms', 'easy-optimizer'), Math.round(n));
}
// How much this feature is typically worth. Red / orange / grey reads as a
// priority ladder at a glance, which is the whole job of the badge.
const EOP_IMPACT_CHIP = {
    high: { bg: 'var(--eop-bad-soft, #fee2e2)', fg: '#b91c1c', label: __('HIGH', 'easy-optimizer') },
    med: { bg: 'var(--eop-warn-soft, #fef3c7)', fg: 'var(--eop-warn-fg, #92400e)', label: __('MED', 'easy-optimizer') },
    low: { bg: 'var(--eop-line-soft, #f0f2f6)', fg: 'var(--eop-text-muted, #475569)', label: __('LOW', 'easy-optimizer') },
};
function Chip({ bg, fg, children }) {
    return createElement('span', {
        style: {
            display: 'inline-block', padding: '2px 7px', borderRadius: '5px',
            background: bg, color: fg, fontSize: '10.5px', fontWeight: 800,
            letterSpacing: '.04em', lineHeight: 1.5
        }
    }, children);
}
function MetricChip({ name }) {
    const c = EOP_METRIC_CHIP[name] || { bg: 'var(--eop-line-soft, #f0f2f6)', fg: 'var(--eop-text-muted, #475569)' };
    return createElement(Chip, { bg: c.bg, fg: c.fg }, name);
}
function ImpactChip({ level }) {
    const c = EOP_IMPACT_CHIP[level] || EOP_IMPACT_CHIP.med;
    return createElement(Chip, { bg: c.bg, fg: c.fg }, c.label);
}
// ── Compatibility card (2.6.5) ──
//
// One surface answering one question: what on this site is Easy Optimizer NOT
// doing, and why? It holds four things that were previously scattered or
// invisible:
//   • features the setup left off because something else owns the job — this
//     used to be a dismissible admin notice whose own docblock said "this is
//     reference information, not an alert", and once dismissed the answer to
//     "why is Remove Unused CSS off?" was gone;
//   • a foreign object-cache drop-in — pre-flight has detected this since
//     2.6.0 and nothing ever displayed it, so installing Redis Object Cache
//     after setup was silent;
//   • the SiteGround "keep this plugin" correction;
//   • soft-tier overlaps — plugins that do overlapping work but whose
//     settings we cannot read. These deliberately never become an admin
//     notice: an interruption should cost a claim we can defend.
//
// Fetched over REST rather than embedded in the page's initial data, matching
// the existing rule in class-easyopt-settings.php that dashboard stats are
// never computed inline (it caused 502s on large sites). Renders nothing when
// there is nothing to say.
function CompatibilityCard({ saveMany, showToast }) {
    const [data, setData] = useState(null);
    const [busy, setBusy] = useState(false);
    const load = (refresh) => {
        setBusy(true);
        api.get('/compat' + (refresh ? '?refresh=1' : ''))
            .then((r) => { if (r && r.ok) {
            setData(r);
        } })
            .finally(() => setBusy(false));
    };
    useEffect(() => { load(false); }, []);
    // (2.9.0) A 'stale' row lists features setup left off for a job nothing
    // on the site does any more; this turns exactly those back on.
    const turnOn = (keys) => {
        if (!saveMany || !keys || !keys.length)
            return;
        setBusy(true);
        const changes = {};
        keys.forEach((k) => { changes[k] = '1'; });
        saveMany(changes)
            .then((r) => { if (showToast)
            showToast(r && r.settings ? __('Turned back on.', 'easy-optimizer') : __('Could not save. Try again.', 'easy-optimizer'), r && r.settings ? 'ok' : 'error'); })
            .catch(() => { if (showToast)
            showToast(__('Could not save. Try again.', 'easy-optimizer'), 'error'); })
            .finally(() => load(false));
    };
    if (!data || !data.count) {
        return null;
    }
    const KIND = {
        excluded: { dot: 'var(--eop-text-muted, #888)', label: __('Off on purpose', 'easy-optimizer') },
        stale: { dot: 'var(--eop-brand, #5b4ed9)', label: __('Can turn back on', 'easy-optimizer') },
        info: { dot: 'var(--eop-success, #22c55e)', label: __('Working together', 'easy-optimizer') },
        check: { dot: 'var(--eop-warn, #f59e0b)', label: __('Worth checking', 'easy-optimizer') },
    };
    return (React.createElement("div", { className: "eop-card", style: { marginTop: '16px' } }, React.createElement("div", { className: "eop-card__header" }, React.createElement("div", null, React.createElement("div", { className: "eop-card__kicker" }, __("Compatibility", 'easy-optimizer')), React.createElement("div", { className: "eop-card__title" }, __("What Easy Optimizer is leaving alone", 'easy-optimizer'))), React.createElement("button", { type: "button", className: "eop-btn eop-btn--soft eop-btn--sm", onClick: () => load(true), disabled: busy }, busy ? __('Checking…', 'easy-optimizer') : __('Re-check', 'easy-optimizer'))), React.createElement("p", { className: "description", style: { margin: '0 0 12px' } }, __("Other plugins on this site already handle some of these jobs. Nothing here is broken — it is what Easy Optimizer has stepped back from, and why.", 'easy-optimizer')), React.createElement("ul", { style: { listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: '10px' } }, data.items.map((it, i) => {
        const k = KIND[it.kind] || KIND.info;
        return (React.createElement("li", { key: i, style: { display: 'flex', gap: '10px', alignItems: 'flex-start' } }, React.createElement("span", { style: { width: 7, height: 7, borderRadius: '50%', background: k.dot, flexShrink: 0, marginTop: '6px' }, title: k.label }), React.createElement("div", null, React.createElement("strong", null, it.title), " — ", React.createElement("span", { style: { color: 'var(--eop-text-muted, #666)' } }, it.detail), it.url ? React.createElement("a", { href: it.url, style: { marginLeft: '6px', whiteSpace: 'nowrap' } }, __("Open its settings", 'easy-optimizer')) : null, it.kind === 'stale' && it.keys && it.keys.length && saveMany
            ? React.createElement("div", { style: { marginTop: '6px' } }, React.createElement("button", { type: "button", className: "eop-btn eop-btn--soft eop-btn--sm", onClick: () => turnOn(it.keys), disabled: busy }, it.keys.length > 1 ? __('Turn them back on', 'easy-optimizer') : __('Turn it back on', 'easy-optimizer')))
            : null)));
    }))));
}
// ── Sidebar group ──
function NavGroup({ g, tab, switchTab, cloudOn }) {
    return (React.createElement("div", { className: "eop-nav__group" }, g.group && React.createElement("div", { className: "eop-nav__group-label" }, g.group), g.items.map((item) => (React.createElement("a", { href: "#", key: item.key, className: `eop-tab eop-nav__item ${tab === item.key ? 'active' : ''}`, "data-tab": item.key, onClick: (e) => { e.preventDefault(); switchTab(item.key); } }, React.createElement(Icon, { id: item.icon }), React.createElement("span", null, item.label), item.key === 'flux' && cloudOn !== null && React.createElement("span", { className: 'eop-navchip' + (cloudOn === 'try' ? ' eop-navchip--try' : cloudOn ? ' eop-navchip--on' : '') }, cloudOn === 'try' ? __('Try', 'easy-optimizer') : cloudOn ? __('On', 'easy-optimizer') : __('Off', 'easy-optimizer')))))));
}
function FixNextCard({ psiData, dev, switchTab, settings }) {
    const [showAll, setShowAll] = useState(false);
    const job = psiData && psiData.job;
    const running = !!(job && job.status === 'running');
    const measured = !!(psiData && psiData.audits_available && psiData.audits_available[dev]);
    const recs = (psiData && psiData.recommendations && psiData.recommendations[dev]) || [];
    const suggested = (psiData && psiData.suggested) || [];
    const after = (psiData && psiData.results && psiData.results[dev] && psiData.results[dev].after) || null;
    const tested = after && after.tested_at ? new Date(after.tested_at * 1000).toLocaleDateString() : '';
    // Measured findings win; the settings-derived list is the fallback and is
    // labelled as such — presenting a static checklist as a measurement is
    // exactly the dishonesty this card exists to avoid.
    const source = measured ? recs : suggested;
    // (2.6.0) Reconcile against LIVE settings on every render.
    //
    // `recommendations` and `suggested` are computed server-side and only
    // change when /psi/data is refetched, so after the user turned a feature on
    // in its settings tab and came back, the card still listed it — it looked
    // like the dashboard had not noticed. React already holds the authoritative
    // current settings, so an "enable this" row is dropped the instant its
    // setting reads 1. No refetch, no reload, no extra request.
    //
    // Only 'enable' rows are filtered. A 'tune' row means the feature is
    // already on and PSI still flagged it — that one stays until a fresh test
    // says otherwise, which is the whole point of it.
    const items = source.filter((r) => 'enable' !== r.state
        || !r.opt
        || Number(settings && settings[r.opt]) !== 1);
    const shown = showAll ? items : items.slice(0, 3);
    // (2.6.0) The button navigates; it does not flip the setting. Turning an
    // optimization on can change how every page renders, so it belongs on the
    // screen that also shows the exclusions and the accompanying options —
    // not behind a one-word button on the dashboard.
    const goto = (r) => switchTab(r.tab, r.sub || undefined);
    const header = createElement('div', { className: 'eop-card__header' }, createElement('div', null, createElement('div', { className: 'eop-card__kicker' }, __('What to fix next', 'easy-optimizer')), createElement('div', { className: 'eop-card__title' }, measured
        ? (tested ? sprintf(/* translators: %1$s: device, phone or desktop, %2$s: date of the test */ __('From your %1$s test · %2$s', 'easy-optimizer'), dev, tested) : sprintf(/* translators: %s: device, phone or desktop */ __('From your last %s test', 'easy-optimizer'), dev))
        : __('Recommended next steps', 'easy-optimizer'))));
    let body;
    if (!psiData) {
        body = createElement('p', { className: 'description' }, __('Loading\u2026', 'easy-optimizer'));
    }
    else if (running && !items.length) {
        body = createElement('div', { className: 'eop-empty-state' }, createElement('div', { className: 'eop-empty-state__icon' }, createElement('span', { className: 'eop-spinner', 'aria-hidden': 'true' })), createElement('div', { className: 'eop-empty-state__text' }, __('Testing your site — findings appear here when it finishes.', 'easy-optimizer')));
    }
    else if (!items.length) {
        // Two very different "nothing here" cases, and conflating them would
        // either take credit we have not earned or hide a real all-clear.
        body = createElement('div', { className: 'eop-empty-state' }, createElement('div', { className: 'eop-empty-state__icon' }, createElement(Icon, { id: measured ? 'check' : 'info' })), createElement('div', { className: 'eop-empty-state__text' }, measured
            ? __('Nothing left that Easy Optimizer can fix on this page. What remains is your theme, your plugins or your host.', 'easy-optimizer')
            : __('Every Easy Optimizer feature is already on. Run a speed test to see what is still slowing the page down.', 'easy-optimizer')));
    }
    else {
        body = createElement('div', null, shown.map((r) => createElement('div', {
            key: r.id,
            style: {
                display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between',
                gap: '12px', padding: '11px 0',
                borderTop: '1px solid var(--eop-line-soft, #f0f2f6)'
            }
        }, createElement('div', { style: { minWidth: 0, flex: 1 } }, createElement('div', {
            style: { fontSize: '13.5px', fontWeight: 700, lineHeight: 1.35 }
        }, r.title), createElement('div', {
            style: { display: 'flex', alignItems: 'center', gap: '6px', marginTop: '6px', flexWrap: 'wrap' }
        }, 
        // "Impact" labels the row so the chips are self-explanatory: which
        // Core Web Vital this moves, and how much it is typically worth.
        createElement('span', {
            style: { fontSize: '10.5px', fontWeight: 700, letterSpacing: '.04em', color: 'var(--eop-mute, #94a3b8)', textTransform: 'uppercase' }
        }, __('Impact', 'easy-optimizer')), (r.metrics || []).map((m) => createElement(MetricChip, { key: m, name: m })), createElement(ImpactChip, { level: r.impact }), (r.display || eopSaving(r.savings_ms)) && createElement('span', {
            style: { fontSize: '11.5px', color: 'var(--eop-text-muted, #475569)', fontWeight: 600 }
        }, r.display || eopSaving(r.savings_ms))), 
        // Only shown when the feature is ALREADY on and the audit still
        // fails. That is the genuinely useful case — a bare "Review
        // settings" button with no reason would just puzzle the user.
        // (2.9.0) Video-player rows explain themselves in both states: the
        // title says "unused JavaScript", the fix is Lazy Load for iframes.
        (r.state === 'tune' || r.video) && r.note && createElement('div', {
            style: { fontSize: '11.5px', color: 'var(--eop-text-muted, #475569)', marginTop: '6px', lineHeight: 1.45 }
        }, r.note)), createElement('button', {
            type: 'button',
            className: 'eop-btn eop-btn--sm ' + (r.state === 'enable' ? 'eop-btn--soft' : 'eop-btn--ghost'),
            style: { flexShrink: 0, whiteSpace: 'nowrap' },
            onClick: () => goto(r)
        }, r.label))), items.length > 3 && createElement('button', {
            type: 'button', className: 'eop-btn eop-btn--ghost eop-btn--sm',
            style: { marginTop: '12px' }, onClick: () => setShowAll(!showAll)
        }, showAll ? __('Show less', 'easy-optimizer') : sprintf(/* translators: %s: number of items */ __('Show all %s', 'easy-optimizer'), items.length)), !measured && createElement('p', {
            className: 'description', style: { margin: '12px 0 0', fontSize: '11.5px', lineHeight: 1.5 }
        }, __('Based on your settings — not measured on your site. Run a speed test for findings from your actual pages.', 'easy-optimizer')));
    }
    return createElement('div', { className: 'eop-card' }, header, body);
}
function DashboardPanel({ settings, stats, modules, switchTab, latestStats, showToast, psiData, refreshPsi, cloud, saveMany }) {
    const [psiDev, setPsiDev] = useState('mobile'); // (2.6.0) shared by the score panel and the fix-next card
    const baselineKicked = useRef(false);
    useEffect(() => {
        if (!psiData || baselineKicked.current)
            return;
        const r = psiData.results || {};
        const hasAny = ['mobile', 'desktop'].some((s) => r[s] && (r[s].before || r[s].after));
        const jobRunning = psiData.job && psiData.job.status === 'running';
        const canRun = psiData.own_key ? psiData.own_key_valid : true;
        // A run that died would die again and spin for 10 minutes on every visit.
        const jobDied = psiData.job && psiData.job.died;
        if (!hasAny && !jobRunning && !jobDied && canRun) {
            baselineKicked.current = true;
            api.post('/psi/benchmark', {}).then(() => refreshPsi());
        }
    }, [psiData]);
    const onCloudways = !!(CFG().onCloudways);
    const cacheOn = Number(settings.easyopt_cache) === 1;
    const preloadOn = Number(settings.easyopt_cache_preload) === 1;
    const [actionMsg, setActionMsg] = useState({ text: '', ok: null });
    const [busy, setBusy] = useState('');
    // Cross-mount cache so switching tabs shows the last value immediately
    // instead of resetting to 0 until the next fetch lands.
    const [liveStats, setLiveStats] = useState(__eopStatsCache || latestStats || stats);
    const pollRef = useRef(null);
    const inFlight = useRef(false);
    const refresh = useCallback(() => {
        // In-flight guard: never stack a new request on top of a pending one.
        // On cheap shared hosting each /dashboard-stats holds a PHP worker, so
        // overlapping polls pile up and starve every other request.
        if (inFlight.current)
            return;
        // Don't poll a hidden tab.
        if (typeof document !== 'undefined' && document.hidden)
            return;
        inFlight.current = true;
        api.get('/dashboard-stats').then((r) => {
            if (r) {
                __eopStatsCache = r;
                setLiveStats(r);
            }
        }).catch(() => { }).finally(() => { inFlight.current = false; });
    }, []);
    useEffect(() => {
        const ps = liveStats?.preload_status;
        if (ps && (ps.status === 'running' || ps.status === 'paused')) {
            if (!pollRef.current)
                pollRef.current = setInterval(refresh, 20000);
        }
        else {
            if (pollRef.current) {
                clearInterval(pollRef.current);
                pollRef.current = null;
            }
        }
        return () => {
            if (pollRef.current) {
                clearInterval(pollRef.current);
                pollRef.current = null;
            }
        };
    }, [liveStats?.preload_status?.status]);
    useEffect(() => {
        refresh();
        const onVis = () => {
            if (!document.hidden)
                refresh();
        };
        document.addEventListener('visibilitychange', onVis);
        return () => document.removeEventListener('visibilitychange', onVis);
    }, []);
    const msg = (t, ok) => {
        setActionMsg({ text: t, ok });
        if (ok !== null)
            setTimeout(() => setActionMsg({ text: '', ok: null }), 4000);
    };
    const cfConnected = !!(settings.easyopt_cf_enabled && (settings.easyopt_cf_api_token || secretHint('easyopt_cf_api_token')) && settings.easyopt_cf_zone_id);
    const clearCfCache = () => { setBusy('cf'); msg(__('Purging Cloudflare cache…', 'easy-optimizer'), null); api.post('/cloudflare/purge').then((r) => { msg(r?.success ? __('Cloudflare cache purged.', 'easy-optimizer') : (r?.message || __("Couldn't clear Cloudflare. Check the API token, then try again.", 'easy-optimizer')), !!r?.success); }).finally(() => setBusy('')); };
    const clearCache = () => {
        setBusy('clear');
        msg(__('Clearing cache…', 'easy-optimizer'), null);
        api.post('/cache/clear').then((r) => {
            msg(r?.success ? __('Cache cleared.', 'easy-optimizer') : (r?.message || __("Couldn't clear the cache. Try again.", 'easy-optimizer')), !!r?.success);
            if (r?.stats)
                setLiveStats(r.stats);
            setTimeout(refresh, 5000);
            setTimeout(refresh, 12000);
            setTimeout(refresh, 25000);
            setTimeout(refresh, 40000);
        }).finally(() => setBusy(''));
    };
    const startPreload = () => { setBusy('preload'); msg(__('Starting warm-up…', 'easy-optimizer'), null); api.post('/cache/preload-start').then((r) => { msg(r?.success ? __('Warm-up started.', 'easy-optimizer') : (r?.message || __("Couldn't start the warm-up. Try again.", 'easy-optimizer')), !!r?.success); refresh(); }).finally(() => setBusy('')); };
    const clearAndPreload = () => {
        setBusy('both');
        msg(__('Clearing, then warming up…', 'easy-optimizer'), null);
        api.post('/cache/clear').then((r) => {
            if (r?.stats)
                setLiveStats(r.stats);
            return api.post('/cache/preload-start');
        }).then((r) => { msg(__('Cache cleared, warm-up started.', 'easy-optimizer'), true); refresh(); }).catch(() => msg(__("Couldn't clear and warm up. Try again.", 'easy-optimizer'), false)).finally(() => setBusy(''));
    };
    const mode = settings.easyopt_cache_mode;
    const fallback = Number(settings.easyopt_htaccess_fallback_to_php || 0);
    let kpiMode = __('Off', 'easy-optimizer'), kpiClass = 'is-warn';
    if (cacheOn && mode === 'htaccess' && !fallback) {
        kpiMode = __('Apache (Fastest)', 'easy-optimizer');
        kpiClass = 'is-ok';
    }
    else if (cacheOn) {
        kpiMode = __('PHP', 'easy-optimizer');
        kpiClass = 'is-brand';
    }
    const ps = liveStats?.preload_status || {};
    return (React.createElement("div", { style: { display: "block" }, className: "eop-panel", id: "eop-panel-dashboard" }, React.createElement("header", { className: "eop-page-header" }, React.createElement("h1", { className: "eop-page-title" }, __("Performance overview", 'easy-optimizer')), React.createElement("p", { className: "eop-page-desc" }, __("Your cache, what's switched on, and quick actions.", 'easy-optimizer'))), React.createElement(PsiBenchmark, { showToast: showToast, data: psiData, refresh: refreshPsi, onCloudways: onCloudways, dev: psiDev, setDev: setPsiDev, settings: settings, cloud: cloud, switchTab: switchTab }), React.createElement("div", { className: "eop-kpi-strip" }, React.createElement("div", { className: "eop-metric" }, React.createElement("div", { className: "eop-metric__label" }, __("Pages cached", 'easy-optimizer')), React.createElement("div", { className: `eop-metric__value ${cacheOn ? 'is-brand' : ''}`, id: "eop-pages-cached" }, (liveStats?.pages_label != null && liveStats.pages_label !== "") ? liveStats.pages_label : nf(liveStats?.pages)), 
    // (2.6.0) With separate mobile cache on, one URL has several
    // variant files on disk but counts once — which is what the
    // number means and what get_stats() computes.
    React.createElement("div", { className: "eop-metric__sub" }, cacheOn
        ? (Number(liveStats?.separate_mobile) === 1
            ? __('Unique URLs', 'easy-optimizer')
            : __('Static HTML on disk', 'easy-optimizer'))
        : __('Enable caching to start', 'easy-optimizer'))), React.createElement("div", { className: "eop-metric" }, React.createElement("div", { className: "eop-metric__label" }, __("Pages waiting to warm up", 'easy-optimizer')), React.createElement("div", { className: "eop-metric__value", id: "eop-urls-waiting" }, nf(liveStats?.waiting)), React.createElement("div", { className: "eop-metric__sub" }, preloadOn ? __('Pages queued for preloading', 'easy-optimizer') : __('No preload running', 'easy-optimizer'))), React.createElement("div", { className: "eop-metric" }, React.createElement("div", { className: "eop-metric__label" }, __("Serving mode", 'easy-optimizer')), React.createElement("div", { className: `eop-metric__value ${kpiClass}`, style: { fontSize: '18px' } }, kpiMode), React.createElement("div", { className: "eop-metric__sub" }, __("Cache ", 'easy-optimizer'), cacheOn ? 'active' : 'disabled'))), React.createElement("div", { className: "eop-grid-2" }, 
    // (2.6.0) "Feature status" was six read-only toggles duplicating
    // the sidebar. Flip SHOW_FEATURE_STATUS_CARD to restore it — the
    // markup below is byte-identical to what shipped in 2.5.x, and
    // get_module_statuses() still feeds `modules` either way.
    SHOW_FEATURE_STATUS_CARD
        ? React.createElement("div", { className: "eop-card" }, React.createElement("div", { className: "eop-card__header" }, React.createElement("div", null, React.createElement("div", { className: "eop-card__kicker" }, __("Features", 'easy-optimizer')), React.createElement("div", { className: "eop-card__title" }, __("Feature status", 'easy-optimizer')))), React.createElement("div", { className: "eop-module-list" }, (modules || []).map((m) => (React.createElement("div", { className: "eop-module", key: m.opt, style: { cursor: 'pointer' }, onClick: () => switchTab(m.tab, m.sub || undefined) }, React.createElement("div", { className: "eop-module__left" }, React.createElement("span", { className: "eop-switch eop-switch--readonly", "aria-hidden": "true" }, React.createElement("input", { type: "checkbox", disabled: true, checked: m.enabled }), React.createElement("span", null)), React.createElement("div", null, React.createElement("div", { className: "eop-module__title" }, m.title))), React.createElement("span", { className: "eop-module__link" }, React.createElement(Icon, { id: "chev-right", cls: "eop-icon eop-icon--sm" })))))))
        : React.createElement(FixNextCard, { psiData: psiData, dev: psiDev, switchTab: switchTab, settings: settings }), React.createElement("div", { className: "eop-card" }, React.createElement("div", { className: "eop-card__header" }, React.createElement("div", null, React.createElement("div", { className: "eop-card__kicker" }, __("Operations", 'easy-optimizer')), React.createElement("div", { className: "eop-card__title" }, __("Quick actions", 'easy-optimizer')))), cacheOn && preloadOn && React.createElement(React.Fragment, null, React.createElement("button", { type: "button", className: "eop-btn eop-btn--primary eop-btn--full", disabled: !!busy, "aria-busy": busy === 'preload', onClick: startPreload }, React.createElement("span", { className: "eop-btn-icon" }, React.createElement(Icon, { id: "refresh" })), React.createElement("span", { className: "eop-btn-label" }, __("Warm up cache", 'easy-optimizer')), React.createElement("span", { className: "eop-btn-spinner" })), React.createElement("button", { type: "button", className: "eop-btn eop-btn--ghost eop-btn--full", disabled: !!busy, "aria-busy": busy === 'both', onClick: clearAndPreload }, React.createElement("span", { className: "eop-btn-icon" }, React.createElement(Icon, { id: "trash" })), React.createElement("span", { className: "eop-btn-label" }, __("Clear and warm up", 'easy-optimizer')), React.createElement("span", { className: "eop-btn-spinner" })), cfConnected && React.createElement("button", { type: "button", className: "eop-btn eop-btn--ghost eop-btn--full", disabled: !!busy, "aria-busy": busy === 'cf', onClick: clearCfCache }, React.createElement("span", { className: "eop-btn-icon" }, React.createElement(Icon, { id: "cloud" })), React.createElement("span", { className: "eop-btn-label" }, __("Clear Cloudflare cache", 'easy-optimizer')), React.createElement("span", { className: "eop-btn-spinner" })), ps.status === 'paused' && React.createElement("div", { className: "eop-action-status", style: { color: '#d97706' } }, ps.paused_reason ? sprintf(/* translators: %s: why it paused */ __('Paused: %s', 'easy-optimizer'), ps.paused_reason) : __("Paused: your server is busy. Resumes automatically.", 'easy-optimizer'))), cacheOn && !preloadOn && React.createElement(React.Fragment, null, React.createElement("button", { type: "button", className: "eop-btn eop-btn--primary eop-btn--full", disabled: !!busy, onClick: clearCache }, React.createElement("span", { className: "eop-btn-icon" }, React.createElement(Icon, { id: "trash" })), React.createElement("span", { className: "eop-btn-label" }, __("Clear Cache", 'easy-optimizer')), React.createElement("span", { className: "eop-btn-spinner" })), cfConnected && React.createElement("button", { type: "button", className: "eop-btn eop-btn--ghost eop-btn--full", disabled: !!busy, "aria-busy": busy === 'cf', onClick: clearCfCache }, React.createElement("span", { className: "eop-btn-icon" }, React.createElement(Icon, { id: "cloud" })), React.createElement("span", { className: "eop-btn-label" }, __("Clear Cloudflare cache", 'easy-optimizer')), React.createElement("span", { className: "eop-btn-spinner" }))), !cacheOn && React.createElement("div", { className: "eop-empty-state" }, React.createElement("div", { className: "eop-empty-state__icon" }, React.createElement(Icon, { id: "info" })), React.createElement("div", { className: "eop-empty-state__text" }, __("Turn on Page cache to use quick actions.", 'easy-optimizer')), React.createElement("a", { href: "#", className: "eop-tab eop-btn eop-btn--soft eop-btn--sm", onClick: (e) => { e.preventDefault(); switchTab('cache', 'page-cache'); } }, __("Go to Cache", 'easy-optimizer'))), React.createElement("div", { id: "eop-action-msg", className: "eop-action-msg", style: { color: actionMsg.ok === false ? 'var(--eop-danger)' : actionMsg.ok === true ? 'var(--eop-success)' : 'var(--eop-text-muted)' } }, actionMsg.text))), (() => {
        const sc = liveStats?.server_cache;
        const layers = sc?.layers || [];
        if (!layers.length)
            return null;
        return (React.createElement("div", { className: "eop-card", style: { marginTop: '16px' } }, React.createElement("div", { className: "eop-card__header" }, React.createElement("div", null, React.createElement("div", { className: "eop-card__kicker" }, __("Server", 'easy-optimizer')), React.createElement("div", { className: "eop-card__title" }, __("Detected server caches (", 'easy-optimizer'), layers.length, ")"))), React.createElement("p", { className: "description", style: { margin: '0 0 12px' } }, __("These server-side caches are automatically purged when you clear all cache. Per-URL purges (on post save) only target the changed URL.", 'easy-optimizer')), React.createElement("div", { style: { display: 'flex', flexWrap: 'wrap', gap: '8px' } }, layers.map((l) => (React.createElement("span", { key: l.key, style: { display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '5px 12px', borderRadius: '6px', background: 'var(--eop-bg-subtle, #f0f0f0)', fontSize: '13px', fontWeight: 500, color: 'var(--eop-text, #333)' } }, React.createElement("span", { style: { width: 7, height: 7, borderRadius: '50%', background: 'var(--eop-success, #22c55e)', flexShrink: 0 } }), l.label))))));
    })(), React.createElement(CompatibilityCard, { saveMany: saveMany, showToast: showToast })));
}
// ═══════════════════════════════════════════════════
//  CACHE PANEL — 3-col excludes + collapsible help
// ═══════════════════════════════════════════════════
function CachePanel({ settings, onChange }) {
    const on = Number(settings.easyopt_cache) === 1;
    const loggedIn = Number(settings.easyopt_cache_logged_in) === 1;
    const perUser = Number(settings.easyopt_cache_logged_in_per_user) === 1;
    return (React.createElement(CardPage, { id: "cache" }, React.createElement(MasterCard, { name: "easyopt_cache", title: __("Page cache", 'easy-optimizer'), settings: settings, onChange: onChange, always: React.createElement(Collapsible, { title: __("How does page caching work?", 'easy-optimizer') }, React.createElement("p", null, __("Without caching, WordPress builds every page from scratch on each visit, even when nothing changed. With caching on, the first visit saves a ready-made copy and every later visitor gets it instantly. Pages can go from 500 ms+ to under 10 ms. Cart, checkout and My Account are never cached.", 'easy-optimizer')), React.createElement("p", null, React.createElement("strong", null, __("Apache (.htaccess) mode", 'easy-optimizer')), __(" serves cached pages before WordPress loads — fastest, Apache servers only. ", 'easy-optimizer'), React.createElement("strong", null, __("PHP mode", 'easy-optimizer')), __(" works on every server, with a tiny PHP step first. Both give visitors the same page.", 'easy-optimizer'))) }, 
    // (2.9.0) WordPress.com caches pages itself; ours would never be served there.
    CFG().hostServesPages && React.createElement(InfoNote, null, __("Your site is on WordPress.com, which caches pages itself. Easy Optimizer still optimizes every page, and WordPress.com caches the optimized copy, so this plugin's own cache files are not used here.", 'easy-optimizer')), 
    // (2.9.0) The blank-page safety switch is on: say so, not only in the log.
    Number(CFG().livePausedUntil) > 0 && React.createElement(InfoNote, null, __("On-visit optimization is paused until ", 'easy-optimizer'), new Date(Number(CFG().livePausedUntil) * 1000).toLocaleString(), __(". Warm-up got blank pages back from your site several times, so pages are optimized during warm-up instead. It turns back on by itself when a warm-up check passes.", 'easy-optimizer')), React.createElement(SelectField, { name: "easyopt_cache_mode", label: __("Serving Mode", 'easy-optimizer'), settings: settings, onChange: onChange, options: [
            { value: 'php', label: __('PHP (works everywhere)', 'easy-optimizer') },
            { value: 'htaccess', label: __('.htaccess (Apache servers, fastest)', 'easy-optimizer'), disabled: !CFG().isApache },
        ] }), React.createElement(SelectField, { name: "easyopt_cache_ttl", label: __("Cache Lifetime", 'easy-optimizer'), settings: settings, onChange: onChange, options: [
            { value: '0', label: __('Until cleared (recommended)', 'easy-optimizer') },
            { value: '3600', label: __('1 Hour', 'easy-optimizer') }, { value: '43200', label: __('12 Hours', 'easy-optimizer') },
            { value: '86400', label: __('1 Day', 'easy-optimizer') }, { value: '604800', label: __('1 Week', 'easy-optimizer') },
        ] }), React.createElement(Check, { name: "easyopt_cache_visitor_nonces", label: __("Longer-lasting visitor nonces", 'easy-optimizer'), bold: true, settings: settings, onChange: onChange, desc: __("Keeps nonce buttons working on older cached pages. Only affects logged-out visitors.", 'easy-optimizer') }), React.createElement(Check, { name: "easyopt_cache_separate_mobile", label: __("Separate Mobile Cache", 'easy-optimizer'), bold: true, settings: settings, onChange: onChange, desc: __("Only needed if your theme shows phones a different page.", 'easy-optimizer') }), React.createElement(Check, { name: "easyopt_cache_logged_in", label: __("Cache for logged-in users", 'easy-optimizer'), bold: true, settings: settings, onChange: onChange, desc: perUser ? __("Logged-in visitors get cached pages too.", 'easy-optimizer') : __("Not for sites that show personal info.", 'easy-optimizer'), caution: loggedIn && !perUser ? __("Logged-in users with the same role (e.g. all Customers) share one cached copy. Carts, account pages or “Hello, Sam” could show one user's details to another, so only turn this on if logged-in pages are the same for everyone.", 'easy-optimizer') : null }), loggedIn && React.createElement(Check, { name: "easyopt_cache_logged_in_per_user", label: __("Separate cache per user", 'easy-optimizer'), bold: true, settings: settings, onChange: onChange, desc: __("Each logged-in user gets their own cached copy, so no one sees another user's details. Uses more disk space.", 'easy-optimizer') })), on && React.createElement(Card, { title: __("Browser delivery", 'easy-optimizer') }, React.createElement(Check, { name: "easyopt_cache_browser_caching", label: __("Browser caching", 'easy-optimizer'), bold: true, settings: settings, onChange: onChange, desc: __("Lets browsers keep your images, CSS, JS and fonts for faster repeat visits.", 'easy-optimizer') }), React.createElement(Check, { name: "easyopt_cache_gzip", label: __("Gzip / Brotli compression", 'easy-optimizer'), bold: true, settings: settings, onChange: onChange, desc: __("Shrinks pages, CSS, JS and fonts before sending them, so they download faster.", 'easy-optimizer') })), 
    // Preconnect works with Page cache off too, so it is not inside the cards that need it.
    React.createElement(MasterCard, { name: "easyopt_preconnect", title: __("Preconnect", 'easy-optimizer'), desc: __("Connects early to outside services like Google Fonts and CDNs, so their files load sooner.", 'easy-optimizer'), settings: settings, onChange: onChange }), (on && !CFG().isApache && CFG().nginxSnippet && String(settings.easyopt_cache_mode || 'php') === 'php') ? React.createElement("section", { className: "eop-set" }, React.createElement(Collapsible, { title: __("Advanced: optional Nginx server rules", 'easy-optimizer'), defaultOpen: false }, React.createElement("p", { className: "description" }, __("Your cache is already working — nothing here is required. These optional rules let Nginx serve cached pages without starting PHP, which helps on busy sites. Many managed hosts don't allow server changes; if yours doesn't, just ignore this.", 'easy-optimizer')), React.createElement("textarea", { readOnly: true, value: CFG().nginxSnippet, onFocus: (e) => e.target.select(), spellCheck: false, style: { width: '100%', minHeight: '200px', fontFamily: 'monospace', fontSize: '12px', marginTop: '8px' } }), React.createElement("p", { className: "description", style: { marginTop: '6px' } }, __("Not sure? Send this to your host — it's a standard server-block change.", 'easy-optimizer')))) : null));
}
function WarmupPanel({ settings, onChange, switchTab }) {
    const cacheOn = Number(settings.easyopt_cache) === 1;
    const on = Number(settings.easyopt_cache_preload) === 1;
    const [stats, setStats] = useState(__eopStatsCache || CFG().stats || null);
    const [busy, setBusy] = useState('');
    const [msg, setMsg] = useState(null);
    const refresh = useCallback(() => api.get('/dashboard-stats').then((r) => {
        if (r) {
            __eopStatsCache = r;
            setStats(r);
        }
    }), []);
    useEffect(() => { refresh(); }, []);
    const ps = (stats && stats.preload_status) || {};
    const active = ps.status === 'running' || ps.status === 'paused';
    useEffect(() => {
        if (!active)
            return undefined;
        const poll = setInterval(refresh, 20000);
        return () => clearInterval(poll);
    }, [active]);
    const startPreload = () => {
        setBusy('preload');
        setMsg(null);
        api.post('/cache/preload-start').then((r) => {
            setMsg({ text: r?.success ? __('Preload started.', 'easy-optimizer') : (r?.message || __('Preload failed. Try again.', 'easy-optimizer')), ok: !!r?.success });
            refresh();
        }).finally(() => setBusy(''));
    };
    const clearAndPreload = () => {
        setBusy('both');
        setMsg(null);
        api.post('/cache/clear').then(() => api.post('/cache/preload-start')).then(() => {
            setMsg({ text: __('Cache cleared, preload started.', 'easy-optimizer'), ok: true });
            refresh();
        }).catch(() => setMsg({ text: __('Preload failed. Try again.', 'easy-optimizer'), ok: false })).finally(() => setBusy(''));
    };
    const total = Number(ps.total) || 0;
    const done = Number(ps.done) || 0;
    // (2.8.0) Status first, then numbers. A preload started by a visitor (one
    // page's other device) runs with no total, and showed "No preload is
    // running"; a finished run showed its old meter as if still going.
    const waiting = Number(stats && stats.waiting) || 0;
    const pagesCached = sprintf(/* translators: %s: number of pages */ _n('%s page cached', '%s pages cached', Number(stats && stats.pages), 'easy-optimizer'), nf(stats && stats.pages));
    const statusLine = active
        ? sprintf(/* translators: %1$s: number of pages, %2$s: pages cached, e.g. "12 pages cached" */ _n('Preloading. %1$s page waiting, %2$s.', 'Preloading. %1$s pages waiting, %2$s.', waiting, 'easy-optimizer'), nf(waiting), pagesCached)
        : (ps.status === 'done' ? sprintf(/* translators: %s: pages cached, e.g. "12 pages cached" */ __('Preload finished. %s.', 'easy-optimizer'), pagesCached) : sprintf(/* translators: %s: pages cached, e.g. "12 pages cached" */ __('%s. No preload is running.', 'easy-optimizer'), pagesCached));
    return (React.createElement(CardPage, { id: "warmup" }, !cacheOn && React.createElement(DepWarning, { message: __("Warm-up builds the page cache, so it needs Page cache to be on.", 'easy-optimizer'), linkLabel: __("Go to Page cache →", 'easy-optimizer'), onLink: () => switchTab('cache', 'page-cache') }), React.createElement(MasterCard, { name: "easyopt_cache_preload", title: __("Warm-up", 'easy-optimizer'), desc: __("Builds the cache in the background from your home page, menus, pages and posts.", 'easy-optimizer'), settings: settings, onChange: onChange }, React.createElement(SelectField, { name: "easyopt_cache_preload_speed", label: __("Warm-up speed", 'easy-optimizer'), settings: settings, onChange: onChange, options: [
            { value: 'gentle', label: __('Gentle — one page at a time (best for shared hosting)', 'easy-optimizer') },
            { value: 'balanced', label: __('Balanced — up to 3 pages at a time (recommended)', 'easy-optimizer') },
            { value: 'turbo', label: __('Turbo — up to 5 pages at a time (VPS / managed)', 'easy-optimizer') },
        ] })), on && cacheOn && React.createElement(Card, { title: __("Status", 'easy-optimizer') }, active && total > 0
        ? React.createElement(Fragment, null, React.createElement("div", { className: "eop-set__meter" }, React.createElement("span", { style: { width: Math.min(100, Math.round(done / total * 100)) + '%' } })), React.createElement("p", { className: "description" }, sprintf(/* translators: %1$s: pages cached, %2$s: pages in total */ _n('%1$s of %2$s page cached', '%1$s of %2$s pages cached', Number(total), 'easy-optimizer'), nf(done), nf(total))))
        : React.createElement("p", { className: "description" }, statusLine), ps.status === 'paused' && React.createElement("p", { className: "eop-caution" }, React.createElement(Icon, { id: "warn", cls: "eop-icon eop-icon--xs" }), React.createElement("span", null, ps.paused_reason ? sprintf(/* translators: %s: why it paused */ __('Paused: %s', 'easy-optimizer'), ps.paused_reason) : __("Paused: your server is busy. Resumes automatically.", 'easy-optimizer'))), React.createElement(CardActions, null, React.createElement("button", { type: "button", className: "button button-primary", disabled: !!busy, onClick: startPreload }, busy === 'preload' ? __('Starting…', 'easy-optimizer') : __('Warm up cache', 'easy-optimizer')), React.createElement("button", { type: "button", className: "button button-secondary", disabled: !!busy, onClick: clearAndPreload }, busy === 'both' ? __('Clearing…', 'easy-optimizer') : __('Clear and warm up', 'easy-optimizer')), msg && React.createElement("span", { style: { fontSize: '13px', color: msg.ok ? 'var(--eop-success)' : 'var(--eop-danger)' } }, msg.text)))));
}
function CacheRulesPanel({ settings, onChange, switchTab }) {
    const cacheOn = Number(settings.easyopt_cache) === 1;
    return (React.createElement(CardPage, { id: "rules" }, !cacheOn && React.createElement(DepWarning, { message: __("These rules apply once Page cache is on.", 'easy-optimizer'), linkLabel: __("Go to Page cache →", 'easy-optimizer'), onLink: () => switchTab('cache', 'page-cache') }), React.createElement(Card, { title: __("Never cache", 'easy-optimizer') }, React.createElement("div", { className: "eop-chipgrid eop-chipgrid--2" }, React.createElement(ChipList, { name: "easyopt_cache_exclude_urls", title: __("Excluded URLs", 'easy-optimizer'), example: "/members/", help: __("A page address, or part of one. * matches anything. Cart and checkout are already excluded.", 'easy-optimizer'), settings: settings, onChange: onChange }), React.createElement(ChipList, { name: "easyopt_cache_exclude_cookies", title: __("Excluded Cookies", 'easy-optimizer'), example: "my_custom_session", help: __("Visitors with these cookies always get a fresh page.", 'easy-optimizer'), settings: settings, onChange: onChange }))), React.createElement(Card, { title: __("Query strings", 'easy-optimizer'), desc: __("About 90 tracking parameters (utm_*, gclid, fbclid…) are ignored by default, and your analytics still sees them.", 'easy-optimizer') }, React.createElement("div", { className: "eop-chipgrid eop-chipgrid--2" }, React.createElement(ChipList, { name: "easyopt_cache_strip_query_params", title: __("Ignored Query Parameters", 'easy-optimizer'), example: "my_tracking_param", help: __("IGNORED — all values share one cached copy. /page/?utm_source=google and /page/?utm_source=facebook both get the cached /page/, so campaign links stay fast instead of splitting a page into thousands of copies. Add your own here. If a parameter changes what the page shows, use Cache Query String instead.", 'easy-optimizer'), settings: settings, onChange: onChange }), React.createElement(ChipList, { name: "easyopt_cache_query_strings", title: __("Cache Query String", 'easy-optimizer'), example: "utm_source", help: __("CACHED SEPARATELY — each value gets its own cached copy. Use it when the page itself changes with the parameter, e.g. a form that fills in UTM values, or content that changes per ?ref=. Adding a parameter here also stops it being ignored, which overrides a default. List every parameter the page uses: utm_source alone still shows the first visitor's utm_campaign. Per-click IDs (gclid, fbclid, msclkid, _ga…) can't be added: each visitor has a unique one, which would make a copy per visit and fill your disk.", 'easy-optimizer'), settings: settings, onChange: onChange })))));
}
// ═══════════════════════════════════════════════════
//  CSS & JAVASCRIPT — JAVASCRIPT tab
// ═══════════════════════════════════════════════════
// (2.8.0) One-click Delay exclusions. Nothing is ticked for anyone; plugin
// and theme rows only appear when that plugin or theme is active. Ticked ids
// that are no longer offered (plugin deactivated) are kept as they are.
// (2.9.0) Presets only, closed until asked. Your own file names live under
// "More exclusions and advanced"; External scripts only is a choice above.
const ONECLICK_GROUPS = [
    { key: 'themes', label: __('Theme', 'easy-optimizer') },
    { key: 'plugins', label: __('Plugins', 'easy-optimizer') },
    { key: 'analytics', label: __('Analytics and ads', 'easy-optimizer') },
];
function DelayOneclick({ settings, onChange }) {
    const items = CFG().delayOneclick || [];
    const picked = String(settings.easyopt_delay_js_oneclick || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    // (2.9.0) Exclude jQuery from Delay lives here; Defer has its own.
    const jq = Number(settings.easyopt_delay_js_exclude_jquery) === 1;
    const [open, setOpen] = useState(false);
    const toggle = (id) => {
        const next = picked.includes(id) ? picked.filter(p => p !== id) : picked.concat(id);
        onChange('easyopt_delay_js_oneclick', next.join('\n'));
    };
    const count = items.filter(it => picked.includes(it.id)).length + (jq ? 1 : 0);
    const grid = (rows) => React.createElement("div", { className: "eop-oneclick__grid" }, rows.map(it => (React.createElement("label", { key: it.id }, React.createElement("input", { type: "checkbox", checked: picked.includes(it.id), onChange: () => toggle(it.id) }), React.createElement("span", null, it.label)))));
    return (React.createElement("div", { className: "eop-oneclick" }, React.createElement("button", { type: "button", className: "eop-oneclick__head", "aria-expanded": open ? 'true' : 'false', onClick: () => setOpen(!open) }, React.createElement("strong", null, __("One-click exclusions", 'easy-optimizer')), React.createElement(CardBadge, { tone: count ? 'info' : 'muted', text: count ? sprintf(/* translators: %s: number selected */ __('%s selected', 'easy-optimizer'), count) : __('None selected', 'easy-optimizer') }), React.createElement(Icon, { id: open ? 'chev-down' : 'chev-right', cls: "eop-icon eop-icon--xs" })), open && React.createElement(Fragment, null, React.createElement("p", { className: "eop-help" }, __("Turn one on to keep it working before the first tap. The scripts it needs are kept out too.", 'easy-optimizer')), React.createElement("div", { className: "eop-oneclick__group" }, React.createElement("div", { className: "eop-oneclick__label" }, __("WordPress", 'easy-optimizer')), React.createElement("div", { className: "eop-oneclick__grid" }, React.createElement("label", null, React.createElement("input", { type: "checkbox", checked: jq, onChange: () => onChange('easyopt_delay_js_exclude_jquery', jq ? '0' : '1') }), React.createElement("span", null, __("jQuery and WordPress core scripts", 'easy-optimizer'))))), ONECLICK_GROUPS.map(g => {
        const rows = items.filter(it => it.group === g.key);
        if (!rows.length)
            return null;
        return (React.createElement("div", { key: g.key, className: "eop-oneclick__group" }, React.createElement("div", { className: "eop-oneclick__label" }, g.label), grid(rows)));
    }))));
}
// (2.9.0) Radio cards: one short line each, a Free / Pro / advice badge.
// A locked card (Pro without a licence) opens the Pro pop-up instead.
function OptionCards({ value, options, onPick }) {
    return React.createElement("div", { className: "eop-opts" + (options.length === 2 ? " eop-opts--2" : ""), role: "radiogroup" }, options.map((o) => React.createElement("button", { key: o.value, type: "button", role: "radio", "aria-checked": value === o.value ? 'true' : 'false',
        className: "eop-opt" + (value === o.value ? ' is-on' : '') + (o.locked ? ' is-locked' : ''), onClick: () => onPick(o.value) }, React.createElement("span", { className: "eop-opt__hd" }, React.createElement("span", { className: "eop-opt__radio" }), React.createElement("b", null, o.label), o.tag && React.createElement("span", { className: "eop-badge eop-badge-" + (o.tone || 'muted') }, o.locked && React.createElement(Icon, { id: "lock", cls: "eop-icon eop-icon--xs" }), o.tag)), React.createElement("span", { className: "eop-opt__line" }, o.line))));
}
function InfoNote({ children }) {
    return React.createElement("p", { className: "eop-note" }, React.createElement(Icon, { id: "info", cls: "eop-icon eop-icon--xs" }), React.createElement("span", null, children));
}
// How many entries a set of one-per-line lists holds, for a folded section's badge.
const listCount = (settings, names) => names.reduce((n, k) => n + String(settings[k] || '').split(/\r?\n/).filter((v) => v.trim()).length, 0);
// What the two toggles add up to. Defer marks every script it doesn't exclude;
// Delay then holds back the ones it doesn't exclude, keeping Defer's order.
// (2.9.0) Labels only; what each one means is in its tooltip.
function ScriptsFlow({ delay, defer, external }) {
    const delayed = { tag: __('Delayed', 'easy-optimizer'), tone: 'delayed', what: __('Waits for the first tap, scroll or key.', 'easy-optimizer') };
    const deferred = { tag: __('Deferred', 'easy-optimizer'), tone: 'deferred', what: __('Downloads with the page, runs once it is read.', 'easy-optimizer') };
    const normal = { tag: __('Normal', 'easy-optimizer'), tone: 'normal', what: __('Loads and runs where it sits.', 'easy-optimizer') };
    const steps = delay && external ? (defer ? [[__('External scripts', 'easy-optimizer'), delayed], [__("Your site's scripts", 'easy-optimizer'), deferred], [__('Kept out of Defer', 'easy-optimizer'), normal]] : [[__('External scripts', 'easy-optimizer'), delayed], [__("Your site's scripts", 'easy-optimizer'), normal]])
        : delay && defer ? [[__('Most scripts', 'easy-optimizer'), delayed], [__('Kept out of Delay', 'easy-optimizer'), deferred], [__('Kept out of both', 'easy-optimizer'), normal]]
            : delay ? [[__('Most scripts', 'easy-optimizer'), delayed], [__('Kept out of Delay', 'easy-optimizer'), normal]]
                : defer ? [[__('Most scripts', 'easy-optimizer'), deferred], [__('Kept out of Defer', 'easy-optimizer'), normal]]
                    : [[__('All scripts', 'easy-optimizer'), { ...normal, what: __('Nothing is held back. Turn on Delay or Defer below.', 'easy-optimizer') }]];
    return React.createElement("div", { className: "eop-flow" }, steps.map(([who, s]) => (React.createElement("div", { key: who, className: "eop-flow__step" }, React.createElement("div", { className: "eop-flow__who" }, who), React.createElement("span", { className: "eop-flow__tag eop-flow__tag--" + s.tone, title: s.what }, s.tag)))));
}
function JsSubPanel({ settings, onChange, switchTab }) {
    // (2.8.0) Delay and Defer are two engines with their own toggles and
    // exclusion lists, and can run together: Defer runs first and defers
    // every script it doesn't exclude, then Delay holds back its share and
    // keeps their defer order. The old Method dropdown is gone; a site that used
    // "Defer" is migrated to the Defer toggle with the same exclusions.
    // (2.9.0) Order Minify → Delay → Defer. Each engine has its own Exclude
    // jQuery and Exclude URLs (Delay's jQuery is a one-click exclusion).
    // Delay starts with which scripts wait: External scripts only or All.
    const dj = Number(settings.easyopt_delay_js) === 1;
    const df = Number(settings.easyopt_defer_js) === 1;
    const ext = Number(settings.easyopt_delay_js_external_only) === 1;
    const delayLists = ['easyopt_delay_js_exclude', 'easyopt_delay_js_include_inline', 'easyopt_delay_js_exclude_urls'];
    const delayCount = listCount(settings, delayLists);
    return (React.createElement(CardPage, { id: "js" }, React.createElement(Card, { title: __("What happens to your scripts", 'easy-optimizer'), action: React.createElement("button", { type: "button", className: "eop-btn eop-btn--ghost eop-btn--sm", title: __("Test a page at desktop and phone width and see any JavaScript errors.", 'easy-optimizer'), onClick: () => switchTab('diagnostics', 'inspector') }, React.createElement(Icon, { id: "info", cls: "eop-icon eop-icon--sm" }), __("URL Inspector", 'easy-optimizer')) }, React.createElement(ScriptsFlow, { delay: dj, defer: df, external: ext }), React.createElement(Collapsible, { title: __("Delay or Defer?", 'easy-optimizer') }, React.createElement("p", null, React.createElement("strong", null, __("Delay:", 'easy-optimizer')), __(" scripts wait for the first tap, scroll or key. Best scores, most likely to break something.", 'easy-optimizer')), React.createElement("p", null, React.createElement("strong", null, __("Defer:", 'easy-optimizer')), __(" scripts download with the page and run once it is read. Smaller gain, rarely breaks anything.", 'easy-optimizer')), React.createElement("p", null, React.createElement("strong", null, __("Both:", 'easy-optimizer')), __(" scripts you keep out of Delay are still deferred.", 'easy-optimizer')))), React.createElement(MasterCard, { name: "easyopt_minify_js", title: __("Minify JavaScript", 'easy-optimizer'), desc: __("Removes spaces and comments from JS files.", 'easy-optimizer'), settings: settings, onChange: onChange }), React.createElement(MasterCard, { name: "easyopt_delay_js", title: __("Delay JavaScript", 'easy-optimizer'), badge: React.createElement(CardBadge, { text: __("Best scores", 'easy-optimizer') }), desc: __("Scripts wait for the visitor’s first tap, scroll or key. Test sliders, pop-ups and checkout after turning it on.", 'easy-optimizer'), settings: settings, onChange: onChange }, React.createElement("div", { className: "eop-field-label" }, __("Which scripts wait?", 'easy-optimizer')), React.createElement(OptionCards, { value: ext ? 'external' : 'all', onPick: (v) => onChange('easyopt_delay_js_external_only', v === 'external' ? '1' : '0'), options: [
            { value: 'external', label: __('External scripts only', 'easy-optimizer'), line: __('Analytics, ads and chat wait. Your theme and plugins run as normal.', 'easy-optimizer'), tag: __('Safest', 'easy-optimizer'), tone: 'success' },
            { value: 'all', label: __('All scripts', 'easy-optimizer'), line: __('Everything waits, except what you keep out below.', 'easy-optimizer'), tag: __('Best scores', 'easy-optimizer'), tone: 'info' },
        ] }), ext && React.createElement(InfoNote, null, __("Your theme and plugins already run as normal. Use exclusions only for parts loaded from other sites, like a cookie banner.", 'easy-optimizer')), React.createElement(DelayOneclick, { settings: settings, onChange: onChange }), React.createElement(Collapsible, { title: __("More exclusions and advanced", 'easy-optimizer'), badge: delayCount ? React.createElement(CardBadge, { tone: "muted", text: sprintf(/* translators: %s: number of settings */ __('%s set', 'easy-optimizer'), delayCount) }) : null }, React.createElement("div", { className: "eop-chipgrid" }, React.createElement(ChipList, { name: "easyopt_delay_js_exclude", title: __("Keep out of Delay", 'easy-optimizer'), example: "my-slider.js", help: __("A file name, URL or piece of code. * matches anything.", 'easy-optimizer'), settings: settings, onChange: onChange }), React.createElement(ChipList, { name: "easyopt_delay_js_include_inline", title: __("Move inline scripts to a file", 'easy-optimizer'), example: "gtag", help: __("Code written in the page that matches is saved as a small file the browser can cache. It is still delayed.", 'easy-optimizer'), settings: settings, onChange: onChange }), React.createElement(ChipList, { name: "easyopt_delay_js_exclude_urls", title: __("Skip these pages", 'easy-optimizer'), example: "/checkout/", help: __("A URL or part of one. Delay does not run there.", 'easy-optimizer'), settings: settings, onChange: onChange }))), React.createElement(InfoNote, null, __("Cart, checkout and account pages always skip Delay.", 'easy-optimizer'))), React.createElement(MasterCard, { name: "easyopt_defer_js", title: __("Defer JavaScript", 'easy-optimizer'), badge: React.createElement(CardBadge, { tone: "success", text: __("Try first", 'easy-optimizer') }), desc: __("Scripts download with the page and run once it is read. Try this first.", 'easy-optimizer'), settings: settings, onChange: onChange }, React.createElement(Check, { name: "easyopt_defer_js_exclude_jquery", label: __("Don't defer jQuery", 'easy-optimizer'), badge: React.createElement(CardBadge, { tone: "success", text: __("Recommended", 'easy-optimizer') }), bold: true, on: Number(settings.easyopt_defer_js_exclude_jquery ?? 1) === 1, settings: settings, onChange: onChange, desc: __("Most themes need jQuery and WordPress core scripts right away.", 'easy-optimizer') }), React.createElement("div", { className: "eop-field-label" }, __("Exclusions", 'easy-optimizer')), React.createElement("div", { className: "eop-chipgrid eop-chipgrid--2" }, React.createElement(ChipList, { name: "easyopt_defer_js_exclude", title: __("Keep out of Defer", 'easy-optimizer'), example: "maps.googleapis.com", help: __("File name or URL. * matches anything.", 'easy-optimizer'), settings: settings, onChange: onChange }), React.createElement(ChipList, { name: "easyopt_defer_js_exclude_urls", title: __("Skip these pages", 'easy-optimizer'), example: "/checkout/", help: __("A URL or part of one.", 'easy-optimizer'), settings: settings, onChange: onChange })), React.createElement(InfoNote, null, __("Cart, checkout, account and other uncached pages always skip Defer.", 'easy-optimizer')))));
}
// ═══════════════════════════════════════════════════
//  CSS & JAVASCRIPT — CSS tab
// ═══════════════════════════════════════════════════
// (2.9.0) What "Re-render" does. (2.9.3) Render counts are no longer shown.
function rerenderCost() {
    return __('Each page is rendered again in a real browser on its next visit, and uses Delay until its render is back.', 'easy-optimizer');
}
// (2.9.1) Why the last Smart CSS render failed, for the chip's tooltip.
function smartCssFailReason(code) {
    const why = code === 'empty' ? __('The last render came back with no CSS.', 'easy-optimizer')
        : code === 'unreachable' ? __("Easy Optimizer's servers didn't answer.", 'easy-optimizer')
            : code === 'bad_request' ? __('The page address was refused.', 'easy-optimizer')
                : __('The last render failed.', 'easy-optimizer');
    return sprintf(/* translators: %s: the reason, a full sentence */ __('%s These pages use Delay for a day, then try again.', 'easy-optimizer'), why);
}
function CssSubPanel({ settings, onChange }) {
    const [cssMsg, setCssMsg] = useState('');
    const clearCSS = () => { setCssMsg(__('Clearing…', 'easy-optimizer')); api.post('/css/clear').then((r) => { setCssMsg(r?.message || __('Used CSS cleared.', 'easy-optimizer')); setTimeout(() => setCssMsg(''), 4000); }); };
    // (2.9.0) Clear rebuilds from the stored renders (free). Re-render also
    // drops them, so each page is rendered again: for a new header, menu or
    // plugin that changed every page. It costs renders, so it asks first.
    const [askRerender, setAskRerender] = useState(false);
    const rerenderCSS = () => { setAskRerender(false); setCssMsg(__('Clearing…', 'easy-optimizer')); api.post('/css/clear', { rerender: 1 }).then((r) => { setCssMsg(r?.message || __('Used CSS cleared. Smart CSS will render the pages again.', 'easy-optimizer')); setTimeout(() => setCssMsg(''), 6000); }); };
    // (2.9.0) Remove and Critical CSS need a real browser render, which only
    // Cloud has; without Cloud the original stylesheets are always delayed.
    const cc = CFG().cloudCss || {};
    const cloudOn = !!cc.entitled && Number(settings.easyopt_cloud_unused_css) === 1;
    const mode = settings.easyopt_cloud_css_mode === 'critical' ? 'critical' : 'remove';
    const postTypesOn = Number(settings.easyopt_unused_css_post_types_only ?? 1) === 1;
    // (2.9.0) One picker for how the rest of the CSS loads:
    // Delay and Async run on this server (free), Remove and Critical CSS
    // need the Cloud render (Pro; without it the Pro popup opens).
    const choice = cloudOn ? mode : (settings.easyopt_unused_css_behavior === 'async' ? 'async' : 'delayed');
    const pickCss = (v) => {
        if (v === 'remove' || v === 'critical') {
            if (!cc.entitled) {
                openPro('css');
                return;
            }
            onChange('easyopt_cloud_unused_css', '1');
            onChange('easyopt_cloud_css_mode', v);
            return;
        }
        onChange('easyopt_cloud_unused_css', '0');
        onChange('easyopt_unused_css_behavior', v);
    };
    const locked = !cc.entitled;
    const cssModes = [
        { value: 'delayed', label: __('Delay', 'easy-optimizer'), line: __('Your full CSS files load on the first tap or scroll.', 'easy-optimizer'), tag: __('Free', 'easy-optimizer') },
        { value: 'async', label: __('Async', 'easy-optimizer'), line: __('Your full CSS files load right after the page shows.', 'easy-optimizer'), tag: __('Free', 'easy-optimizer') },
        { value: 'remove', label: __('Remove', 'easy-optimizer'), line: __('Only the CSS each page uses. Your full files are dropped.', 'easy-optimizer'), tag: __('Pro', 'easy-optimizer'), tone: 'info', locked },
        { value: 'critical', label: __('Critical CSS', 'easy-optimizer'), line: __('CSS for the first screen loads first, your full files right after.', 'easy-optimizer'), tag: __('Pro', 'easy-optimizer'), tone: 'info', locked },
    ];
    const n = (v) => Number(v || 0).toLocaleString();
    const cloudChip = cloudOn && React.createElement("div", { className: "eop-cloudchip" }, React.createElement("span", { className: "eop-cloudchip__dot" + (cc.spent ? ' is-spent' : '') }), React.createElement("b", null, __("Easy Optimizer Pro", 'easy-optimizer')), 
    // (2.9.3) Render counts are no longer shown; the tip still says
    // when new pages use Delay.
    cc.rendering > 0 && React.createElement("span", { className: "eop-cloudchip__part eop-cloudchip__live" }, sprintf(/* translators: %s: number of pages */ __('%s rendering', 'easy-optimizer'), n(cc.rendering))), 
    // (2.9.1) Renders that failed were never shown: those pages quietly used Delay.
    cc.failed > 0 && React.createElement("span", { className: "eop-cloudchip__part", title: smartCssFailReason(cc.lastError) }, sprintf(/* translators: %s: number of pages */ __('%s couldn\'t render', 'easy-optimizer'), n(cc.failed))), React.createElement("span", { className: "eop-tip", tabIndex: 0, "data-tip": cc.spent ? __("New pages use Delay until next month.", 'easy-optimizer') : __("A new page uses Delay for a minute or two, until its render is back.", 'easy-optimizer'), "aria-label": cc.spent ? __("New pages use Delay until next month.", 'easy-optimizer') : __("A new page uses Delay for a minute or two, until its render is back.", 'easy-optimizer') }, React.createElement(Icon, { id: "info", cls: "eop-icon eop-icon--xs" })));
    const advLists = ['easyopt_unused_css_exclude_selectors', 'easyopt_unused_css_exclude_stylesheets', 'easyopt_unused_css_exclude_urls', 'easyopt_unused_css_passthrough_stylesheets', 'easyopt_unused_css_include_inline'];
    const advCount = listCount(settings, advLists);
    const method = settings.easyopt_unused_css_method === 'file' ? 'file' : 'inline';
    return (React.createElement(CardPage, { id: "css" }, React.createElement(MasterCard, { name: "easyopt_unused_css", title: __("Reduce unused CSS", 'easy-optimizer'), desc: __("Each page gets only the CSS it needs, right in the page, so it shows sooner. Logged-in users get your normal CSS.", 'easy-optimizer'), settings: settings, onChange: onChange, always: React.createElement(Collapsible, { title: __("How it works", 'easy-optimizer') }, React.createElement("p", null, __("Themes and plugins load CSS for everything they can do. A page often uses a tenth of it.", 'easy-optimizer')), React.createElement("p", null, __("Easy Optimizer finds the CSS each page uses and puts it in the page, so the page shows without waiting for CSS files.", 'easy-optimizer')), React.createElement("p", null, React.createElement("strong", null, __("Delay", 'easy-optimizer')), " and ", React.createElement("strong", null, __("Async", 'easy-optimizer')), __(" find the used CSS on your server by reading the page’s HTML. Your full CSS files still load afterwards, for styles that scripts add later.", 'easy-optimizer')), React.createElement("p", null, React.createElement("strong", null, __("Remove", 'easy-optimizer')), __(" opens each page in a real browser with Easy Optimizer Pro, scrolls it and clicks menus, sliders and pop-ups. The CSS the page used is kept and the unused CSS is removed, together with your full CSS files.", 'easy-optimizer')), React.createElement("p", null, React.createElement("strong", null, __("Critical CSS", 'easy-optimizer')), __(" uses the same real-browser check, but keeps only the CSS for the first screen in the page. Your full CSS files load right after.", 'easy-optimizer')))
    }, React.createElement("div", { className: "eop-field-label" }, __("How should the rest of your CSS load?", 'easy-optimizer')), React.createElement(OptionCards, { value: choice, options: cssModes, onPick: pickCss }), cloudOn && cloudChip, !cc.entitled && React.createElement("button", { type: "button", className: "eop-prohint", onClick: () => openPro('css') }, React.createElement(Icon, { id: "lock", cls: "eop-icon eop-icon--xs" }), React.createElement("span", null, React.createElement("strong", null, __("Remove", 'easy-optimizer')), " and ", React.createElement("strong", null, __("Critical CSS", 'easy-optimizer')), __(" use Smart CSS: every page is tested in a real browser, for maximum accuracy.", 'easy-optimizer')), React.createElement("span", { className: "eop-prohint__more" }, __("See Pro ", 'easy-optimizer'), React.createElement(Icon, { id: "chev-right", cls: "eop-icon eop-icon--xs" }))), choice === 'remove' && !postTypesOn && React.createElement(InfoNote, null, __("Categories, tags and other archives use Delay, and so do posts on sites with more than 500 of them.", 'easy-optimizer')), 
    // (2.9.0) Critical CSS is always in the page: no delivery choice there.
    choice !== 'critical' && React.createElement(Fragment, null, React.createElement("div", { className: "eop-field-label" }, __("Put the used CSS", 'easy-optimizer')), React.createElement("div", { className: "eop-seg", role: "radiogroup" }, React.createElement("button", { type: "button", role: "radio", "aria-checked": method === 'inline' ? 'true' : 'false', className: "eop-seg__btn" + (method === 'inline' ? ' is-on' : ''), onClick: () => onChange('easyopt_unused_css_method', 'inline') }, __("In the page", 'easy-optimizer'), React.createElement("span", { className: "eop-seg__tag" }, __("Fastest", 'easy-optimizer'))), React.createElement("button", { type: "button", role: "radio", "aria-checked": method === 'file' ? 'true' : 'false', className: "eop-seg__btn" + (method === 'file' ? ' is-on' : ''), onClick: () => onChange('easyopt_unused_css_method', 'file') }, __("In a .css file", 'easy-optimizer'))), React.createElement("p", { className: "eop-help" }, __("Use a file only if your used CSS is very large (over 500 KB).", 'easy-optimizer'))), 
    // (2.9.0) Critical CSS always shares (a plain line). (2.9.1) Remove
    // shares too when this is on: one render per type, plus a few.
    !cloudOn && React.createElement(Check, { name: "easyopt_unused_css_post_types_only", label: __("One CSS per post type", 'easy-optimizer'), bold: true, on: postTypesOn, settings: settings, onChange: onChange, desc: __("Pages each get their own. All posts share one, all products another, all categories another. Good for sites with many posts.", 'easy-optimizer') }), choice === 'remove' && React.createElement(Check, { name: "easyopt_unused_css_post_types_only", label: __("One render per post type", 'easy-optimizer'), bold: true, on: postTypesOn, settings: settings, onChange: onChange, desc: __("Pages each get their own render. All posts share one, all products another, all categories another, with a few more renders when a page shows something new. Uses far fewer of your monthly pages. Off: every post and product is rendered on its own.", 'easy-optimizer') }), choice === 'critical' && React.createElement(InfoNote, null, __("Pages each get their own. Posts, products and categories share one per type.", 'easy-optimizer')), React.createElement(Collapsible, { title: __("Exclusions and advanced", 'easy-optimizer'), badge: advCount ? React.createElement(CardBadge, { tone: "muted", text: sprintf(/* translators: %s: number of settings */ __('%s set', 'easy-optimizer'), advCount) }) : null }, React.createElement("div", { className: "eop-chipgrid eop-chipgrid--2" }, React.createElement(ChipList, { name: "easyopt_unused_css_exclude_selectors", title: __("Always keep these selectors", 'easy-optimizer'), example: ".my-class", help: __(".card keeps every rule that uses it, like .card:hover or .menu .card. For .card-title, add it too. Upper and lower case must match.", 'easy-optimizer'), settings: settings, onChange: onChange }), React.createElement(ChipList, { name: "easyopt_unused_css_exclude_stylesheets", title: __("Skip these stylesheets", 'easy-optimizer'), example: "dashicons.min.css", help: __("File name or handle. Minify CSS skips them too.", 'easy-optimizer'), settings: settings, onChange: onChange }), React.createElement(ChipList, { name: "easyopt_unused_css_exclude_urls", title: __("Skip these pages", 'easy-optimizer'), example: "/checkout/", help: __("A URL or part of one.", 'easy-optimizer'), settings: settings, onChange: onChange }), React.createElement(ChipList, { name: "easyopt_unused_css_passthrough_stylesheets", title: __("Load these stylesheets whole", 'easy-optimizer'), example: "/uploads/elementor/css/post-", help: __("Builder CSS already made per page. Divi’s /et-cache/ is always included.", 'easy-optimizer'), settings: settings, onChange: onChange }), React.createElement(ChipList, { name: "easyopt_unused_css_include_inline", title: __("Include these inline styles", 'easy-optimizer'), example: "wp-custom-css", help: __("<style> blocks in the page to trim like a CSS file.", 'easy-optimizer'), settings: settings, onChange: onChange }))), React.createElement(CardActions, null, React.createElement("button", { type: "button", className: "button button-secondary", onClick: clearCSS }, choice === 'critical' ? __("Clear Critical CSS", 'easy-optimizer') : __("Clear Used CSS", 'easy-optimizer')), cloudOn && React.createElement("button", { type: "button", className: "button button-secondary", onClick: () => setAskRerender(true) }, choice === 'critical' ? __("Re-render Critical CSS", 'easy-optimizer') : __("Re-render Used CSS", 'easy-optimizer')), React.createElement("span", { className: "eop-help eop-help--inline" }, __("Clears cached pages too.", 'easy-optimizer')), cssMsg && React.createElement("span", { style: { color: 'var(--eop-success)', fontSize: '13px' } }, cssMsg)), React.createElement(ConfirmModal, { open: askRerender, title: __("Render every page again?", 'easy-optimizer'), message: rerenderCost(), confirmLabel: __("Re-render", 'easy-optimizer'), onConfirm: rerenderCSS, onCancel: () => setAskRerender(false) })), React.createElement(MasterCard, { name: "easyopt_minify_css", title: __("Minify CSS", 'easy-optimizer'), desc: __("Removes spaces and comments from CSS files.", 'easy-optimizer'), settings: settings, onChange: onChange })));
}
// (2.9.0) A list edited in place: type and press Enter (or a comma) to add,
// × or Backspace to remove. Stored one per line, like the pop-up lists.
function ChipList({ name, title, help, example, settings, onChange }) {
    const [draft, setDraft] = useState('');
    const items = String(settings[name] || '').split(/\r?\n/).map((v) => v.trim()).filter(Boolean);
    const save = (list) => onChange(name, list.join('\n'));
    // (2.9.3) A pasted list adds one entry per line.
    const addText = (text) => {
        const more = String(text).split(/[\r\n,]+/).map((v) => v.trim()).filter((v, i, a) => v && !items.includes(v) && a.indexOf(v) === i);
        if (more.length) {
            save(items.concat(more));
        }
        setDraft('');
    };
    const add = () => addText(draft);
    const inputRef = React.useRef(null);
    return React.createElement("div", { className: "eop-chipfield" }, React.createElement("div", { className: "eop-chipfield__hd" }, React.createElement("label", { htmlFor: name + '-chip' }, title), items.length > 0 && React.createElement("span", { className: "eop-chipfield__n" }, items.length)), React.createElement("div", { className: "eop-chips", onClick: () => inputRef.current && inputRef.current.focus() }, items.map((v, i) => React.createElement("span", { key: v + i, className: "eop-chip" }, React.createElement("span", null, v), React.createElement("button", { type: "button", "aria-label": sprintf(/* translators: %s: the entry to remove */ __('Remove %s', 'easy-optimizer'), v), onClick: (e) => { e.stopPropagation(); save(items.filter((x, j) => j !== i)); } }, React.createElement(Icon, { id: "x", cls: "eop-icon eop-icon--xs" })))), React.createElement("input", { ref: inputRef, id: name + '-chip', type: "text", value: draft, placeholder: sprintf(/* translators: %s: an example entry */ __('Type and press Enter, e.g. %s', 'easy-optimizer'), example),
        onChange: (e) => setDraft(e.target.value),
        onPaste: (e) => {
            const t = e.clipboardData ? e.clipboardData.getData('text') : '';
            if (/[\r\n]/.test(t)) {
                e.preventDefault();
                addText(draft + t);
            }
        },
        onBlur: add,
        // preventDefault: this sits inside the settings <form>, so Enter would submit it.
        onKeyDown: (e) => {
            if ((e.key === 'Enter' || e.key === ',') && draft.trim()) {
                e.preventDefault();
                add();
            }
            else if (e.key === 'Enter') {
                e.preventDefault();
            }
            else if (e.key === 'Backspace' && !draft && items.length) {
                save(items.slice(0, -1));
            }
        } })), help && React.createElement("p", { className: "eop-chipfield__help" }, help));
}
function NumberStepper({ name, title, help, settings, onChange, fallback }) {
    const val = Math.max(0, parseInt(settings[name] ?? fallback, 10) || 0);
    return React.createElement("div", { className: "eop-chipfield" }, React.createElement("div", { className: "eop-chipfield__hd" }, React.createElement("label", { htmlFor: name }, title)), React.createElement("div", { className: "eop-stepper" }, React.createElement("button", { type: "button", "aria-label": __("Fewer", 'easy-optimizer'), onClick: () => onChange(name, String(Math.max(0, val - 1))) }, React.createElement(Icon, { id: "minus", cls: "eop-icon eop-icon--xs" })), React.createElement("input", { type: "number", id: name, name: name, min: "0", step: "1", value: settings[name] ?? fallback, onChange: (e) => onChange(name, e.target.value) }), React.createElement("button", { type: "button", "aria-label": __("More", 'easy-optimizer'), onClick: () => onChange(name, String(val + 1)) }, React.createElement(Icon, { id: "plus", cls: "eop-icon eop-icon--xs" }))), help && React.createElement("p", { className: "eop-chipfield__help" }, help));
}
// ═══════════════════════════════════════════════════
//  MEDIA — LAZY LOAD tab
// ═══════════════════════════════════════════════════
// (2.9.0) Each card holds its own exclusions: images (with backgrounds) in
// Images, one list for iframes and videos in theirs.
function LazySubPanel({ settings, onChange }) {
    const li = Number(settings.easyopt_lazy_images) === 1;
    const lf = Number(settings.easyopt_lazy_iframes) === 1;
    const lv = Number(settings.easyopt_lazy_videos) === 1;
    const lb = Number(settings.easyopt_lazy_css_bg) === 1;
    const ln = Number(settings.easyopt_lazy_native ?? 1) === 1;
    return (React.createElement(CardPage, { id: "lazy" }, React.createElement(Card, { title: __("Images", 'easy-optimizer') }, React.createElement(Check, { name: "easyopt_lazy_images", label: __("Lazy load images", 'easy-optimizer'), bold: true, settings: settings, onChange: onChange, desc: __("Loads images and backgrounds when visitors scroll near them.", 'easy-optimizer') }), li && React.createElement("div", { className: "eop-set__child" }, React.createElement(Check, { name: "easyopt_lazy_native", label: __("Browser-native lazy load", 'easy-optimizer'), badge: React.createElement(CardBadge, { tone: "success", text: __("Recommended", 'easy-optimizer') }), bold: true, on: ln, settings: settings, onChange: onChange, desc: __("Uses the browser's built-in lazy loading — faster, with no extra JavaScript.", 'easy-optimizer') })), React.createElement(Check, { name: "easyopt_lazy_css_bg", label: __("Lazy load CSS background images", 'easy-optimizer'), bold: true, settings: settings, onChange: onChange, desc: __("Also lazy loads background images set in CSS, including inlined used CSS. A background at the top of the page (like a banner) may appear a moment later — add it to Exclude images.", 'easy-optimizer') }), (li || lb) && React.createElement(Fragment, null, React.createElement("div", { className: "eop-sec" }, __("Exclusions", 'easy-optimizer')), React.createElement("div", { className: "eop-chipgrid" + (li ? " eop-chipgrid--num" : "") }, li && React.createElement(NumberStepper, { name: "easyopt_lazyload_exclude_first", title: __("Keep the first images loading normally", 'easy-optimizer'), help: __("Your logo and the top banner should not wait.", 'easy-optimizer'), fallback: 1, settings: settings, onChange: onChange }), React.createElement(ChipList, { name: "easyopt_lazyload_exclude", title: __("Exclude images", 'easy-optimizer'), example: __("hero, #logo, banner.jpg", 'easy-optimizer'), help: __("Class names (hero or .hero), ids (#logo) or parts of the image address. Works for <img> and background images. * matches anything.", 'easy-optimizer'), settings: settings, onChange: onChange }))), React.createElement(Collapsible, { title: __("How does lazy loading improve performance?", 'easy-optimizer') }, React.createElement("p", null, __("Without lazy loading, browsers download every image, iframe and video as the page opens — even ones far down that visitors may never see. Lazy loading waits until each one is about to scroll into view. Pages open faster and use less data, which helps Core Web Vitals like LCP.", 'easy-optimizer')), React.createElement("p", null, __("Set “Keep the first images loading normally” to 1–3: images visitors see right away (your logo, top banner) should not be lazy loaded, so they show without delay.", 'easy-optimizer')))), React.createElement(Card, { title: __("Iframes and videos", 'easy-optimizer') }, React.createElement(Check, { name: "easyopt_lazy_iframes", label: __("Lazy load iframes", 'easy-optimizer'), bold: true, settings: settings, onChange: onChange, desc: __("Lazy loads YouTube, maps and other iframes.", 'easy-optimizer') }), lf && React.createElement("div", { className: "eop-set__child" }, React.createElement(Check, { name: "easyopt_lazy_youtube", label: __("Replace YouTube videos with a preview image", 'easy-optimizer'), bold: true, settings: settings, onChange: onChange, desc: __("Shows the video's thumbnail and loads the player only when a visitor clicks play. Videos controlled by a script, playlists and autoplaying videos are left as they are.", 'easy-optimizer') })), React.createElement(Check, { name: "easyopt_lazy_videos", label: __("Lazy load videos", 'easy-optimizer'), bold: true, settings: settings, onChange: onChange }), (lf || lv) && React.createElement(Fragment, null, React.createElement("div", { className: "eop-sec" }, __("Exclusions", 'easy-optimizer')), React.createElement(ChipList, { name: "easyopt_lazyload_exclude_frames", title: __("Exclude iframes and videos", 'easy-optimizer'), example: "youtube.com", help: __("Class names, ids or parts of the address (youtube.com, maps.google). * matches anything.", 'easy-optimizer'), settings: settings, onChange: onChange }))), React.createElement(MasterCard, { name: "easyopt_add_missing_dims", title: __("Add missing image dimensions", 'easy-optimizer'), desc: __("Adds missing width and height to images, so the page doesn't jump while loading (fixes CLS).", 'easy-optimizer'), settings: settings, onChange: onChange }, React.createElement(ChipList, { name: "easyopt_dims_exclude", title: __("Exclude from missing dimensions", 'easy-optimizer'), example: "svg-icon", help: __("Class names (hero or .hero), ids (#logo) or parts of the image address to skip. * matches anything.", 'easy-optimizer'), settings: settings, onChange: onChange }))));
}
// ═══════════════════════════════════════════════════
//  Small REST-backed "clear data" button (transient feedback)
// ═══════════════════════════════════════════════════
function EopClearButton({ label, path, busyLabel, doneLabel, confirm }) {
    const [st, setSt] = useState('idle'); // idle | busy | done | error
    const [msg, setMsg] = useState('');
    const onClick = () => {
        if (st === 'busy')
            return;
        if (confirm && !window.confirm(confirm))
            return;
        setSt('busy');
        setMsg('');
        api.post(path).then((res) => {
            const ok = !!(res && res.success);
            setSt(ok ? 'done' : 'error');
            setMsg((res && res.message) ? res.message : (ok ? '' : __('Request failed.', 'easy-optimizer')));
            setTimeout(() => { setSt('idle'); setMsg(''); }, ok ? 3000 : 4500);
        }).catch(() => {
            setSt('error');
            setMsg(__('Request failed.', 'easy-optimizer'));
            setTimeout(() => { setSt('idle'); setMsg(''); }, 4500);
        });
    };
    const txt = st === 'busy' ? (busyLabel || __('Clearing…', 'easy-optimizer'))
        : st === 'done' ? (doneLabel || __('Cleared \u2713', 'easy-optimizer'))
            : st === 'error' ? __('Failed — retry', 'easy-optimizer')
                : label;
    return (React.createElement("div", { style: { marginTop: '12px', display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' } }, React.createElement("button", {
        type: "button",
        className: "button button-secondary",
        onClick: onClick,
        disabled: st === 'busy',
    }, txt), msg && React.createElement("span", {
        className: "description",
        style: { margin: 0, color: st === 'error' ? 'var(--eop-danger)' : 'var(--eop-success)' }
    }, msg)));
}
// ═══════════════════════════════════════════════════
//  MEDIA — PRIORITY tab
// ═══════════════════════════════════════════════════
function LcpSubPanel({ settings, onChange }) {
    return (React.createElement(CardPage, { id: "priority" }, React.createElement(MasterCard, { name: "easyopt_lcp_preload", title: __("Preload main image (LCP)", 'easy-optimizer'), desc: __("Finds the biggest image visitors see first on each page and loads it at high priority.", 'easy-optimizer'), settings: settings, onChange: onChange, always: React.createElement(Fragment, null, React.createElement(EopClearButton, {
            label: __("Clear all LCP data", 'easy-optimizer'),
            path: "/lcp/clear",
            busyLabel: __("Clearing…", 'easy-optimizer'),
            doneLabel: __("LCP data cleared ✓", 'easy-optimizer'),
            confirm: __("Clear all detected LCP images for every page type? They will be re-detected on the next visits.", 'easy-optimizer')
        }), React.createElement(Collapsible, { title: __("How does LCP detection work?", 'easy-optimizer') }, React.createElement("p", null, __("Largest Contentful Paint (LCP) is the biggest image or text block visitors see when a page opens — one of Google's three Core Web Vitals. A small script spots which image that is on each page type.", 'easy-optimizer')), React.createElement("p", null, React.createElement("strong", null, __("First visit:", 'easy-optimizer')), __(" The script watches the page and reports the LCP image back to your site. Nothing is optimized on this first visit.", 'easy-optimizer')), React.createElement("p", null, React.createElement("strong", null, __("Subsequent visits:", 'easy-optimizer')), __(" A ", 'easy-optimizer'), React.createElement("code", null, "<link rel=\"preload\">"), __(" tag with ", 'easy-optimizer'), React.createElement("code", null, "fetchpriority=\"high\""), __(" is injected into <head> for the detected LCP image, and the matching <img> tag gets ", 'easy-optimizer'), React.createElement("code", null, "loading=\"eager\""), __(". Results are saved per page type, separately for mobile and desktop, and refreshed every 30 days.", 'easy-optimizer')))) }, React.createElement("div", { className: "eop-chipgrid" }, React.createElement(ChipList, { name: "easyopt_lcp_exclude_urls", title: __("Exclude URLs", 'easy-optimizer'), example: "/checkout/", help: __("URLs (or parts) where LCP detection doesn't run.", 'easy-optimizer'), settings: settings, onChange: onChange })))));
}
// ═══════════════════════════════════════════════════
//  NAVIGATION — PREFETCH PAGES
// ═══════════════════════════════════════════════════
function PrefetchSubPanel({ settings, onChange }) {
    return (React.createElement(CardPage, { id: "navigation" }, React.createElement(MasterCard, { name: "easyopt_instant_preload", title: __("Prefetch pages", 'easy-optimizer'), settings: settings, onChange: onChange, always: React.createElement(Collapsible, { title: __("How does page prefetching work?", 'easy-optimizer') }, React.createElement("p", null, __("Easy Optimizer writes a small set of ", 'easy-optimizer'), React.createElement("strong", null, __("speculation rules", 'easy-optimizer')), __(" into the top of every page. The browser reads them as the page loads, then decides when to start loading a link the visitor might click — and how many pages this device and connection can handle.", 'easy-optimizer')), React.createElement("p", null, __("Easy Optimizer also makes its own predictions. Once the page is idle, it starts loading the page you link to most (in your header, main button and footer). It also reacts to a “Next page” link, an opened dropdown or mobile menu, the pointer resting near a link, and, on phones, scrolling stopping with a link mid-screen. Predictions are capped at four pages per visit, so it never bulk-downloads.", 'easy-optimizer')), React.createElement("p", null, __("Predictions are capped at four pages, so a page with 30 links costs the same as one with 10.", 'easy-optimizer')), React.createElement("p", null, React.createElement("strong", null, __("Prerender", 'easy-optimizer')), __(" goes further: the browser builds the whole next page in the background, so the click is instant. It's much heavier — a full page load with scripts and images — so it's off by default. Turn it on only if testing shows it helps.", 'easy-optimizer')), React.createElement("p", null, React.createElement("strong", null, __("Eagerness", 'easy-optimizer')), __(" decides how early the light prefetch starts:", 'easy-optimizer')), React.createElement("ul", { style: { margin: '6px 0', paddingLeft: '20px', fontSize: '13px' } }, React.createElement("li", null, React.createElement("strong", null, __("Conservative", 'easy-optimizer')), __(" — only when a link is pressed, just before the click. Predictions are off.", 'easy-optimizer')), React.createElement("li", null, React.createElement("strong", null, __("Moderate", 'easy-optimizer')), __(" — after a short hover or on keyboard focus, plus predictions (recommended)", 'easy-optimizer')), React.createElement("li", null, React.createElement("strong", null, __("Eager", 'easy-optimizer')), __(" — as soon as the browser finds the link (uses more data)", 'easy-optimizer'))), React.createElement("p", null, __("Footer links only load when pressed, whatever you pick. Cart, checkout, account, feed, admin, download and query-string links are never prefetched, and neither are links you exclude below.", 'easy-optimizer')), React.createElement("p", null, __("While this is on, Easy Optimizer replaces WordPress's built-in speculative loading, so the two never clash. Turn it off and WordPress handles it again.", 'easy-optimizer')))
    }, React.createElement(SelectField, { name: "easyopt_instant_eagerness", label: __("Eagerness", 'easy-optimizer'), settings: settings, onChange: onChange, options: [
            { value: 'conservative', label: __('Conservative — on press only, no predictions', 'easy-optimizer') },
            { value: 'moderate', label: __('Moderate — short hover, focus and predictions (recommended)', 'easy-optimizer') },
            { value: 'eager', label: __('Eager — as soon as a link is found (more data)', 'easy-optimizer') },
        ] }), React.createElement(Check, { name: "easyopt_instant_prerender", label: __("Prerender (build the full page in advance)", 'easy-optimizer'), bold: true, settings: settings, onChange: onChange, desc: __("Off by default — builds the whole page in the background, using more memory and CPU. Chrome and Edge only; Safari and Firefox keep normal prefetch.", 'easy-optimizer') }), React.createElement("div", { className: "eop-chipgrid eop-chipgrid--2" }, React.createElement(ChipList, { name: "easyopt_instant_preload_exclude_urls", title: __("Exclude URLs", 'easy-optimizer'), example: "/cart", help: __("URLs never to prefetch. Each one matches anywhere in the URL; * matches any text.", 'easy-optimizer'), settings: settings, onChange: onChange }), React.createElement(ChipList, { name: "easyopt_instant_preload_exclude_selectors", title: __("Exclude CSS Selectors", 'easy-optimizer'), example: "a.no-prefetch", help: __("CSS selectors for links to skip.", 'easy-optimizer'), settings: settings, onChange: onChange })))));
}
// ═══════════════════════════════════════════════════
//  MEDIA — FONTS tab, with dependency check
// ═══════════════════════════════════════════════════
function FontsPanel({ settings, onChange, switchTab }) {
    const lf = Number(settings.easyopt_lazyload_fonts) === 1;
    const unusedCssOn = Number(settings.easyopt_unused_css) === 1;
    return (React.createElement(CardPage, { id: "fonts" }, React.createElement(MasterCard, { name: "easyopt_font_display_swap", title: __("Keep text visible while fonts load (font-display: swap)", 'easy-optimizer'), desc: __("Shows text right away in a backup font while your web fonts load (adds font-display: swap).", 'easy-optimizer'), settings: settings, onChange: onChange, always: React.createElement(Collapsible, { title: __("What is font-display: swap?", 'easy-optimizer') }, React.createElement("p", null, __("While a web font is loading, browsers either hide the text or show a backup system font. The ", 'easy-optimizer'), React.createElement("code", null, "font-display: swap"), __(" rule tells the browser to show text right away in a backup font, then switch to your font when it's ready. Google PageSpeed recommends it.", 'easy-optimizer')))
    }), React.createElement(Card, { title: __("Smart fonts", 'easy-optimizer') }, React.createElement(Check, { name: "easyopt_preload_fonts", label: __("Smart preload fonts", 'easy-optimizer'), bold: true, settings: settings, onChange: onChange, disabled: !unusedCssOn, desc: __("Finds the fonts used at the top of each page and loads them first (learned from one visit).", 'easy-optimizer') }), React.createElement(Check, { name: "easyopt_lazyload_fonts", label: __("Smart lazy load fonts", 'easy-optimizer'), bold: true, settings: settings, onChange: onChange, disabled: !unusedCssOn, desc: __("Loads fonts lower on the page later; only top-of-page fonts stay in used CSS.", 'easy-optimizer') }), !unusedCssOn && (React.createElement(DepWarning, { message: __("Smart preload fonts and Smart lazy load fonts work through Reduce unused CSS, so turn that on first to use them.", 'easy-optimizer'), linkLabel: __("Go to CSS settings →", 'easy-optimizer'), onLink: () => switchTab('cssjs', 'css') })), unusedCssOn && (React.createElement("p", { className: "description", style: { marginTop: '6px' } }, React.createElement("strong", null, __("Note:", 'easy-optimizer')), __(" these two work through Reduce unused CSS. On pages it skips (excluded URLs, post types it doesn't cover) or hasn't processed yet, fonts load as normal.", 'easy-optimizer'))), lf && unusedCssOn && React.createElement("div", { className: "eop-chipgrid eop-chipgrid--2" }, React.createElement(ChipList, { name: "easyopt_fonts_exclude", title: __("Exclude Fonts", 'easy-optimizer'), example: "font-awesome", help: __("Font names or URLs to always keep in used CSS.", 'easy-optimizer'), settings: settings, onChange: onChange }), React.createElement(ChipList, { name: "easyopt_fonts_exclude_urls", title: __("Exclude URLs", 'easy-optimizer'), example: "/landing/", help: __("URLs (or parts) where font optimization doesn't run.", 'easy-optimizer'), settings: settings, onChange: onChange })), React.createElement(EopClearButton, {
        label: __("Clear fonts data", 'easy-optimizer'),
        path: "/fonts/clear",
        busyLabel: __("Clearing…", 'easy-optimizer'),
        doneLabel: __("Fonts data cleared ✓", 'easy-optimizer'),
        confirm: __("Clear the collected above-the-fold fonts for every page type? They will be re-collected on the next visits.", 'easy-optimizer')
    }))));
}
// ═══════════════════════════════════════════════════
//  IMAGE CDN PANEL
// ═══════════════════════════════════════════════════
// ═══════════════════════════════════════════════════
//  ADAPTIVE IMAGES PANEL (FluxPress v3 — shared endpoint)
// ═══════════════════════════════════════════════════
//  Renders the analyze → connect → live funnel. (2.8.2) The v2.5 per-zone
//  ImageCdnPanel it used to fall back to is gone with that service.
function fmtBytes(b) {
    b = Number(b) || 0;
    if (b >= 1e9)
        return sprintf(/* translators: %s: another part of this message */ __('%s GB', 'easy-optimizer'), (b / 1e9).toFixed(2));
    if (b >= 1e6)
        return sprintf(/* translators: %s: another part of this message */ __('%s MB', 'easy-optimizer'), (b / 1e6).toFixed(1));
    return sprintf(/* translators: %s: another part of this message */ __('%s KB', 'easy-optimizer'), Math.max(0, Math.round(b / 1e3)));
}
// (Phase 1) LOCAL IMAGE OPTIMIZATION
// Runs entirely on this server: no account, no bandwidth, no limits. Sits
// above the cloud panel because it works for everyone, including people who
// will never connect FluxPress.
//
// The capability line is deliberately blunt. A host without libavif cannot
// produce AVIF no matter what the user ticks, and saying so plainly is both
// honest and the most persuasive upgrade argument we have.
// (2.7.0) SMART IMAGES — variant B, the engine picker.
//
// One job — optimize this site's images — with a choice of WHERE it runs:
// on this server for free, or on FluxPress for per-device sizes and edge
// delivery. The segmented control is the whole idea; everything below it
// reconfigures to the chosen engine.
function SmartImagesPanel({ settings, onChange, applyServerSettings }) {
    // The picker defaults to whichever engine is actually in use: if the
    // account is delivering, Cloud; otherwise This server. A stored choice
    // wins so a deliberate switch survives a reload.
    const cloudLive = (typeof CFG === 'function') && CFG().cloudDelivering;
    const [engine, setEngine] = React.useState(() => {
        try {
            return localStorage.getItem('eopImgEngine') || (cloudLive ? 'cloud' : 'server');
        }
        catch (e) {
            return cloudLive ? 'cloud' : 'server';
        }
    });
    const pick = (e) => {
        setEngine(e);
        try {
            localStorage.setItem('eopImgEngine', e);
        }
        catch (err) { /* private mode */ }
    };
    return React.createElement("div", { style: { display: "block" }, className: "eop-panel", id: "eop-panel-imgopt" }, React.createElement("h2", null, __("Image Optimization", 'easy-optimizer')), React.createElement("p", { className: "description", style: { marginTop: 0 } }, __("Optimize every image on your site. Choose where it happens: on this server, or with Smart Images.", 'easy-optimizer')), React.createElement("div", { className: "eop-seg", role: "tablist", style: { margin: '16px 0 22px' } }, React.createElement("button", { type: "button", role: "tab", className: "eop-seg__btn " + (engine === 'server' ? 'is-on' : ''),
        "aria-selected": engine === 'server' ? 'true' : 'false', onClick: () => pick('server') }, React.createElement(Icon, { id: 'gauge', cls: "eop-icon eop-icon--xs" }), React.createElement("span", null, __("This server", 'easy-optimizer')), React.createElement("span", { className: "eop-seg__tag" }, __("Free", 'easy-optimizer'))), React.createElement("button", { type: "button", role: "tab", className: "eop-seg__btn " + (engine === 'cloud' ? 'is-on' : ''),
        "aria-selected": engine === 'cloud' ? 'true' : 'false', onClick: () => pick('cloud') }, React.createElement(Icon, { id: 'cloud', cls: "eop-icon eop-icon--xs" }), React.createElement("span", null, __("Smart Images", 'easy-optimizer')), React.createElement("span", { className: "eop-seg__tag" }, __("Pro", 'easy-optimizer')))), engine === 'server'
        ? React.createElement(LocalImageEngine, { settings: settings, onChange: onChange })
        : React.createElement(AdaptiveImagesPanel, { settings: settings, onChange: onChange, applyServerSettings: applyServerSettings, embedded: true }));
}
// LOCAL ENGINE — the "This server" side of the picker. Real-time: while a
// bulk run is in flight it polls /images/stats so the count and the bar move
// on their own, the way every other optimizer people have used does. The
// poll is the difference between "I clicked a button and nothing happened"
// and "I can watch it work".
function LocalImageEngine({ settings, onChange }) {
    const [stats, setStats] = React.useState(null);
    const [busy, setBusy] = React.useState('');
    const timer = React.useRef(null);
    const on = Number(settings.easyopt_images) === 1;
    const load = React.useCallback(() => {
        return api.get('/images/stats').then((r) => { if (r && r.success) {
            setStats(r);
        } return r; });
    }, []);
    // Poll only while there is live work. Each tick reschedules itself, and
    // it stops the moment the queue drains — no fixed interval left running
    // on an idle panel, no request storm.
    const poll = React.useCallback(() => {
        load().then((r) => {
            if (r && r.running) {
                timer.current = window.setTimeout(poll, 2000);
            }
            else {
                timer.current = null;
            }
        });
    }, [load]);
    React.useEffect(() => {
        load().then((r) => { if (r && r.running) {
            poll();
        } });
        return () => { if (timer.current) {
            window.clearTimeout(timer.current);
        } };
    }, [load, poll]);
    const canAvif = !!stats && (stats.formats || []).indexOf('avif') !== -1;
    const canWebp = !!stats && (stats.formats || []).indexOf('webp') !== -1;
    const noFormats = !!stats && (stats.formats || []).length === 0;
    const act = (path, label) => {
        setBusy(label);
        api.post(path, {}).then(() => { setBusy(''); load().then((r) => { if (r && r.running) {
            poll();
        } }); })
            .catch(() => setBusy(''));
    };
    // (2.9.1) The library is queued a page (200 images) per request.
    const optimizeAll = () => {
        setBusy('optimize');
        const step = (page) => api.post('/images/optimize', { page: page }).then((r) => {
            if (r && r.more && r.page) {
                return step(r.page);
            }
            setBusy('');
            load().then((x) => { if (x && x.running) {
                poll();
            } });
        });
        step(1).catch(() => setBusy(''));
    };
    const qualityOpts = (lo, hi) => {
        const out = [];
        for (let v = hi; v >= lo; v -= 5) {
            out.push({ value: String(v), label: v === hi ? (sprintf(/* translators: %s: quality number */ __('%s — best quality', 'easy-optimizer'), v)) : (v === lo ? (sprintf(/* translators: %s: quality number */ __('%s — smallest files', 'easy-optimizer'), v)) : String(v)) });
        }
        return out;
    };
    const total = stats ? Number(stats.total) : 0;
    const done = stats ? Number(stats.optimized) : 0;
    // Live, and on the same clock as `pending`, so processed + pending = total
    // on every poll (skipped and failed images count as processed).
    const processed = stats ? Number(stats.processed || 0) : 0;
    const pending = stats ? Number(stats.pending || 0) : 0;
    const restoring = stats ? Number(stats.restoring || 0) : 0;
    const failed = stats ? Number(stats.failed || 0) : 0;
    const skipped = stats ? Number(stats.skipped || 0) : 0;
    const excluded = stats ? Number(stats.excluded || 0) : 0;
    const running = !!(stats && stats.running);
    const restoringOnly = running && pending === 0 && restoring > 0;
    // floor, not round: 201 of 202 must not read 100%.
    const pct = total > 0 ? Math.floor(processed / total * 100) : 0;
    return React.createElement("div", null, stats && React.createElement("div", { className: "eop-callout", style: noFormats ? { borderLeft: '3px solid var(--eop-warn, #dba617)', marginBottom: '16px' } : { marginBottom: '16px' } }, React.createElement("p", { style: { margin: 0, fontSize: '13px' } }, React.createElement("strong", null, noFormats ? __('Limited on this server: ', 'easy-optimizer') : __('This server supports: ', 'easy-optimizer')), stats.capability)), React.createElement(Check, { name: "easyopt_images", label: __("Optimize images on this server", 'easy-optimizer'), bold: true, settings: settings, onChange: onChange, disabled: noFormats,
        desc: noFormats ? __("This server can't create WebP or AVIF yet. Ask your host to enable it.", 'easy-optimizer') : __("Copies are made next to your originals; only “Also shrink” below changes them.", 'easy-optimizer') }), on && stats && React.createElement("div", { className: "eop-imgstat", style: { marginTop: '18px' } }, 
    // Live headline. During a run it reads "Optimizing N of M"; at
    // rest it reads how many are done and what was saved.
    React.createElement("div", { className: "eop-imgstat__head" }, React.createElement("div", null, restoringOnly
        ? React.createElement("span", null, React.createElement("span", { className: "eop-imgstat__spin" }), __(" Restoring originals \u2014 ", 'easy-optimizer'), React.createElement("strong", null, nf(restoring)), __(" to go", 'easy-optimizer'))
        : running
            ? React.createElement("span", null, React.createElement("span", { className: "eop-imgstat__spin" }), __(" Optimizing \u2014 ", 'easy-optimizer'), React.createElement("strong", null, sprintf(/* translators: %1$s: number done, %2$s: images in total */ __('%1$s of %2$s', 'easy-optimizer'), nf(processed), nf(total))), __(" done, ", 'easy-optimizer'), nf(pending), __(" to go", 'easy-optimizer'))
            : React.createElement("span", null, React.createElement("strong", null, sprintf(/* translators: %1$s: images optimized, %2$s: images in total */ _n('%1$s of %2$s image', '%1$s of %2$s images', Number(total), 'easy-optimizer'), nf(done), nf(total))), __(" optimized", 'easy-optimizer'), stats.saved > 0 ? React.createElement("span", null, " \u00b7 ", React.createElement("strong", null, stats.saved_human), " saved") : null)), React.createElement("div", { className: "eop-imgstat__pct" }, pct + "%")), React.createElement("div", { className: "eop-imgstat__bar" }, React.createElement("div", { className: "eop-imgstat__fill" + (running ? " is-running" : ""), style: { width: pct + '%' } })), (skipped + failed) > 0 && React.createElement("p", { className: "description", style: { margin: '8px 0 0', color: 'var(--eop-warn-fg, #92400e)' } }, sprintf(/* translators: %s: number of images */ __('%s couldn\'t be optimized (unsupported, animated, too large, or already small) and were skipped.', 'easy-optimizer'), nf(skipped + failed))), excluded > 0 && React.createElement("p", { className: "description", style: { margin: '8px 0 0' } }, sprintf(/* translators: %s: number of images */ _n('%s restored to the original in the Media Library. Bulk runs leave it alone.', '%s restored to the original in the Media Library. Bulk runs leave them alone.', excluded, 'easy-optimizer'), nf(excluded))), React.createElement("p", { style: { margin: '14px 0 0' } }, React.createElement("button", { type: "button", className: "button button-primary", disabled: !!busy || running || stats.remaining === 0, onClick: optimizeAll }, running ? (restoringOnly ? __('Restoring\u2026', 'easy-optimizer') : __('Optimizing\u2026', 'easy-optimizer')) : (stats.remaining > 0 ? sprintf(/* translators: %s: number of images */ __('Optimize %s remaining', 'easy-optimizer'), nf(stats.remaining)) : __('All images optimized', 'easy-optimizer'))), 
    // Drops the queue; the image being encoded finishes, finished
    // images stay optimized, and "Optimize N remaining" resumes.
    running && React.createElement("button", { type: "button", className: "button", style: { marginLeft: '8px' }, disabled: !!busy, onClick: () => act('/images/stop', 'stop') }, busy === 'stop' ? __('Stopping\u2026', 'easy-optimizer') : __('Stop', 'easy-optimizer')), React.createElement("button", { type: "button", className: "button", style: { marginLeft: '8px' }, disabled: !!busy || running || done === 0,
        onClick: () => { if (window.confirm(__('Delete every optimized copy and restore your originals? Shrunk originals come back from their backup, so nothing is lost.', 'easy-optimizer'))) {
            act('/images/restore', 'restore');
        } } }, busy === 'restore' ? __('Queueing\u2026', 'easy-optimizer') : __('Restore all', 'easy-optimizer')), !running && React.createElement("button", { type: "button", className: "button", style: { marginLeft: '8px' }, onClick: () => load() }, __("Refresh", 'easy-optimizer'))), React.createElement("p", { className: "description", style: { margin: '8px 0 0' } }, running ? __("Live \u2014 this updates on its own. You can leave the page; it keeps going.", 'easy-optimizer') : __("Runs in the background. You can leave this page.", 'easy-optimizer'))), on && React.createElement("div", { style: { marginTop: '20px' } }, React.createElement(Check, { name: "easyopt_images_auto", label: __("Optimize new uploads automatically", 'easy-optimizer'), settings: settings, onChange: onChange, desc: __("Optimizes each image when you upload it.", 'easy-optimizer') }), React.createElement(Check, { name: "easyopt_images_avif", label: __("Generate AVIF", 'easy-optimizer'), settings: settings, onChange: onChange, disabled: !canAvif, desc: canAvif ? __("Smallest files. Supported by every current browser.", 'easy-optimizer') : __("Unavailable — this server's image software can't create AVIF.", 'easy-optimizer') }), React.createElement(Check, { name: "easyopt_images_webp", label: __("Generate WebP", 'easy-optimizer'), settings: settings, onChange: onChange, disabled: !canWebp, desc: canWebp ? __("Broader support on older browsers.", 'easy-optimizer') : __("Unavailable on this server.", 'easy-optimizer') }), React.createElement(Check, { name: "easyopt_images_picture", label: __("Serve optimized images", 'easy-optimizer'), settings: settings, onChange: onChange, desc: __("Shows visitors the AVIF or WebP copy their browser supports. When off, copies are still made but not shown.", 'easy-optimizer') }), React.createElement("div", { style: { marginTop: '18px' } }, canAvif && React.createElement(SelectField, { name: "easyopt_images_quality_avif", label: __("AVIF quality", 'easy-optimizer'), settings: settings, onChange: onChange, options: qualityOpts(40, 75) }), canWebp && React.createElement(SelectField, { name: "easyopt_images_quality_webp", label: __("WebP quality", 'easy-optimizer'), settings: settings, onChange: onChange, options: qualityOpts(60, 90) })), React.createElement(Collapsible, { title: __("Advanced", 'easy-optimizer') }, React.createElement(SelectField, { name: "easyopt_images_max_dimension", label: __("Maximum image dimension", 'easy-optimizer'), settings: settings, onChange: onChange, options: [
            { value: '0', label: __("Don't resize (recommended)", 'easy-optimizer') },
            { value: '2560', label: __('2560px — full-width banner images', 'easy-optimizer') },
            { value: '1920', label: __('1920px \u2014 standard desktop width', 'easy-optimizer') },
            { value: '1280', label: __('1280px \u2014 smaller sites', 'easy-optimizer') },
        ] }), React.createElement(Check, { name: "easyopt_images_resize_originals", label: __("Also shrink existing oversized originals", 'easy-optimizer'), settings: settings, onChange: onChange, desc: __("\u26a0 The only setting that modifies your uploaded files. A backup is saved first; Restore all puts every original back.", 'easy-optimizer') }), React.createElement(SelectField, { name: "easyopt_images_core_format", label: __("Ask WordPress to save uploads as", 'easy-optimizer'), settings: settings, onChange: onChange, options: [
            { value: '', label: __('Leave WordPress alone (recommended)', 'easy-optimizer') },
            { value: 'webp', label: __('WebP', 'easy-optimizer') },
        ] }), React.createElement("p", { className: "description" }, __("WordPress 7.1+ can convert new uploads in the browser before they're sent. This picks the format. Only new uploads are affected.", 'easy-optimizer')))));
}
// (2.7.0) FLUXPRESS SERVICE BAR
// Variant J: cloud is not a place you visit, it is an account state that is
// true everywhere. The bar renders on every screen so the trial countdown is
// visible from whichever tab the user happens to be on — a trial nobody can
// see the end of converts nobody, and finding out by noticing images got
// slower is the worst possible way to learn it lapsed.
//
// Reads the cached /cloud/usage payload rather than fetching: the panel that
// owns that request refreshes it, and a bar on every screen must not add a
// request to every screen. Renders NOTHING when disconnected — an empty
// upsell strip on all thirteen tabs is the exact nagging J exists to avoid.
// (2.7.1) CLOUD BAR — slim, on every screen.
//
// Not a usage meter (Freemius owns the trial and its limits now, not us) and
// not the heavy dark strip it was. A slim accent band that states the promise
// and, until connected, offers the trial. When connected it steps back to a
// quiet "active" line so it stops selling something you already bought.
// Open the Freemius Checkout overlay to start the 14-day no-card trial.
// No PHP SDK: checkout.min.js is enqueued on the settings page and exposes
// the global FS. The overlay NEVER returns the licence key to the browser
// (only ids + the buyer's email), so activation still runs through our own
// /cloud/connect with the key Freemius emails the buyer. onComplete fires
// when the trial/purchase completes; if Checkout.js is blocked we fall back
// to the hosted trial page rather than dead-ending.
// (2.9.0) After the Freemius overlay finishes a trial: tell the server who
// bought it, and the service connects this site with that licence, so the
// customer never copies the key out of an email. The service can be a few
// seconds behind Freemius, so a slow answer is asked again a few times;
// anything else leaves the paste box, which still works. onPending gets each
// answer that did not connect.
function claimTrial(r, onPending) {
    const lic = (r && ((r.purchase && r.purchase.license_id) || (r.trial && r.trial.license_id) || (r.license && r.license.id))) || '';
    const body = {
        email: (r && r.user && r.user.email) || '',
        user_id: (r && r.user && r.user.id) || '',
        license_id: lic,
    };
    let tries = 0;
    const handle = (res) => {
        if (res && res.connected) {
            window.location.reload();
            return;
        }
        // (2.9.0) The key is in; one speed test of the site as it is runs
        // first, so the trial can show a real before and after. Whatever it
        // answers (or if the host cuts the request), connect next.
        if (res && res.baseline) {
            if (onPending) {
                onPending(Object.assign({}, res, { measuring: true }));
            }
            const next = () => { api.post('/cloud/claim', {}).then(handle); };
            api.post('/cloud/baseline', {}).then(next, next);
            return;
        }
        // (2.9.1) The key is in; connecting is its own request ("Connecting
        // this site…" stays on screen meanwhile).
        if (res && res.claim) {
            api.post('/cloud/claim', {}).then(handle, () => { if (onPending) {
                onPending(null);
            } });
            return;
        }
        if (res && res.retry && tries < 4) {
            tries++;
            setTimeout(() => { api.post('/cloud/claim', {}).then(handle); }, 5000);
        }
        if (onPending) {
            onPending(res || null);
        }
    };
    api.post('/cloud/trial-started', body).then(handle);
}
function openFreemiusCheckout(opts) {
    opts = opts || {};
    // (2.9.0) The trial button used to send nothing, so the funnel report
    // could not tell "never clicked" from "clicked and left".
    api.post('/cloud/event', { event: 'trial_clicked' });
    const cfg = (CFG() && CFG().checkout) || {};
    const FS = window.FS;
    // Two Checkout.js builds exist and expose FS.Checkout differently: the
    // classic buy-button script makes it an OBJECT with a static .configure(),
    // the newer build makes it a CONSTRUCTOR. Calling `new` on the classic one
    // throws "FS.Checkout is not a constructor" (the 2.7 bug). Detect which we
    // got. plugin_id/product_id both sent so either naming convention binds.
    const params = { product_id: cfg.productId, plugin_id: cfg.productId, plan_id: cfg.planId, public_key: cfg.publicKey };
    let handler = null;
    if (FS && FS.Checkout && typeof FS.Checkout.configure === 'function') {
        handler = FS.Checkout.configure(params);
    }
    else if (FS && typeof FS.Checkout === 'function') {
        handler = new FS.Checkout(params);
    }
    if (!handler || !cfg.productId) {
        // Script blocked, offline, or an unexpected global — fall back to the
        // hosted trial page rather than dead-ending.
        window.open((CFG() && CFG().trialUrl) || 'https://fluxpress.io/easy-optimizer-pro/', '_blank', 'noopener');
        return;
    }
    handler.open({
        name: 'Easy Optimizer Pro',
        trial: 'free',
        user_email: (opts.email || '').trim(),
        purchaseCompleted: (r) => { if (opts.onComplete) {
            opts.onComplete(r);
        } },
    });
}
function ServiceBar({ switchTab, d }) {
    if (!d) {
        return null;
    }
    // (2.9.0) One bar that follows the account state. Sites that never
    // connected get no bar: the Pro tab and the ask under the speed test are
    // the only places Pro is offered.
    const go = () => switchTab('flux');
    const btn = (label, solid = false) => React.createElement("button", { type: "button", className: "eop-cloudbar__btn " + (solid ? "eop-cloudbar__btn--solid" : "eop-cloudbar__btn--ghost"), onClick: go }, label);
    const bar = (tone, note, action) => React.createElement("div", { className: "eop-cloudbar eop-probar" + (tone ? " eop-probar--" + tone : "") }, React.createElement("span", { className: "eop-cloudbar__dot" }), React.createElement("span", { className: "eop-cloudbar__title" }, __("Easy Optimizer Pro", 'easy-optimizer')), React.createElement("span", { className: "eop-cloudbar__note" }, note), React.createElement("span", { style: { flex: 1 } }), action);
    if (d.connected) {
        const u = d.usage || {};
        const sc = d.scores || {};
        const mB = sc.before && sc.before.mobile != null ? sc.before.mobile : null;
        const mA = sc.after && sc.after.mobile != null ? sc.after.mobile : null;
        const dA = sc.after && sc.after.desktop != null ? sc.after.desktop : null;
        if (Number(u.active || 0) === 0) {
            if (u.reason === 'trial_expired') {
                return bar('off', __("Trial ended \u00b7 your site runs on your own server again", 'easy-optimizer'), btn(__("Switch Pro back on", 'easy-optimizer'), true));
            }
            if (u.reason === 'quota') {
                return bar('warn', __("This month's allowance is used \u00b7 your own server takes over until it resets", 'easy-optimizer'), btn(__("Details", 'easy-optimizer')));
            }
            return bar('off', __("Paused \u00b7 running on your own server", 'easy-optimizer'), btn(__("Manage", 'easy-optimizer')));
        }
        if (onCloudTrial(d)) {
            const days = Number(u.trial_days_left || 0);
            if (days > 0 && days <= 3) {
                return bar('warn', sprintf(/* translators: %s: another part of this message */ __('%s · images, CSS, JS & fonts go back to your server', 'easy-optimizer'), (days === 1 ? __("Trial ends tomorrow", 'easy-optimizer') : sprintf(/* translators: %s: number of days */ _n('Trial ends in %s day', 'Trial ends in %s days', days, 'easy-optimizer'), days))), btn(__("Keep Pro", 'easy-optimizer'), true));
            }
            return bar('', sprintf(/* translators: %1$s: another part of this message, %2$s: another part of this message */ __('Trial%1$s%2$s', 'easy-optimizer'), (days > 0 ? sprintf(/* translators: %s: number of days */ _n(' · %s day left', ' · %s days left', days, 'easy-optimizer'), days) : ""), (mB !== null && mA !== null ? sprintf(/* translators: %1$s: mobile score before, %2$s: mobile score now */ __(' · mobile %1$s → %2$s so far', 'easy-optimizer'), mB, mA) : "")), btn(__("View results", 'easy-optimizer')));
        }
        return bar('', sprintf(/* translators: %s: another part of this message */ __('Pro is on%s', 'easy-optimizer'), (mA !== null ? sprintf(/* translators: %1$s: mobile score now, %2$s: another part of this message */ __(' · mobile %1$s%2$s', 'easy-optimizer'), mA, (dA !== null ? sprintf(/* translators: %s: desktop score now */ __(' · desktop %s', 'easy-optimizer'), dA) : "")) : __(" \u00b7 files load from CDN locations near your visitors", 'easy-optimizer'))), btn(__("View results", 'easy-optimizer')));
    }
    // (2.7.6) Trial started from the panel, key not pasted yet.
    if (d.trial_pending) {
        return bar('warn', __("Trial ready: paste the license key from your email to switch it on", 'easy-optimizer'), btn(__("Paste key", 'easy-optimizer'), true));
    }
    return null;
}
// (2.9.0) PRO POPUP. Every promo button opens this instead of sending the
// user to the Cloud page. One popup for the whole app: the section the user
// came from picks the title and goes first in the list. A site that already
// has an account (trial over, paused, key not pasted) is sent to the Cloud
// page instead, where that is handled.
let __eopProOpen = null;
function openPro(ctx) { if (__eopProOpen) {
    __eopProOpen(ctx || 'bar');
} }
// (2.9.3) One rule for every Pro ask: the home page's last mobile test.
// 'none' (no test, or one older than 30 days) promises 90+; 'under' puts the
// score in the headline; 'over' sells keeping it, as the 90+ guarantee
// covers the home page and that page already passes.
function proBand(psiData) {
    const m = (psiData && psiData.results && psiData.results.mobile) || {};
    const r = m.after && typeof m.after.score === 'number' ? m.after
        : (m.before && typeof m.before.score === 'number' ? m.before : null);
    if (!r || (Number(r.tested_at) > 0 && Number(r.tested_at) < Date.now() / 1000 - 30 * 86400)) {
        return { band: 'none', score: null };
    }
    return { band: r.score >= 90 ? 'over' : 'under', score: r.score };
}
const PRO_PRICE = '$4.90/month';
// (audit 06 E4) The yearly price leads; monthly second.
const PRO_YEAR = '$49/year';
// (audit 06) "Trial already used" is a next step, not an error.
const TRIAL_USED_MSG = __("You've already had a free trial with this email. Pick a plan to switch Pro on, or paste your license key below.", 'easy-optimizer');
const PRO_PLANS_URL = 'https://fluxpress.io/easy-optimizer-pro/?utm_source=plugin&utm_medium=trial_used#pricing';
const trialUsedNote = () => React.createElement(React.Fragment, null, TRIAL_USED_MSG, " ", React.createElement("a", { href: PRO_PLANS_URL, target: "_blank", rel: "noopener" }, __("See plans", 'easy-optimizer')));
// (audit 05) The guarantee's terms, linked wherever the plugin promises 90+.
const PRO_GUARANTEE_URL = 'https://fluxpress.io/easy-optimizer-pro/?utm_source=plugin&utm_medium=guarantee#guarantee';
// (2.9.3) Three rows, what the site has free next to what Pro adds.
const PRO_ROWS = [
    ['css', __('Smart CSS', 'easy-optimizer'), 'brush', __("Unused CSS is reduced by reading the page's HTML.", 'easy-optimizer'), __('Each page opens in a real browser. Only the rules it uses stay, menus and sliders included.', 'easy-optimizer')],
    ['img', __('Images and CDN', 'easy-optimizer'), 'image', __('AVIF and WebP at fixed sizes, from your own server.', 'easy-optimizer'), __('AVIF or WebP sized for each screen, 79% smaller on average, from a CDN near each visitor.', 'easy-optimizer')],
    ['speed', __('Speed Insights', 'easy-optimizer'), 'trend', __('A speed test when you run one.', 'easy-optimizer'), __('Daily or weekly Google scores for 5 pages, and an email the day one drops.', 'easy-optimizer')],
];
function ProPopup({ cloud, switchTab, psiData }) {
    const [ctx, setCtx] = useState(null);
    const [msg, setMsg] = useState('');
    const seen = React.useRef(false);
    useEffect(() => {
        __eopProOpen = (c) => {
            if (cloud && (cloud.connected || cloud.trial_pending)) {
                switchTab('flux');
                return;
            }
            setMsg('');
            setCtx(c);
            if (!seen.current) {
                seen.current = true;
                api.post('/cloud/event', { event: 'cloud_viewed' });
            }
        };
        return () => { __eopProOpen = null; };
    }, [cloud, switchTab]);
    useEffect(() => {
        if (!ctx) {
            return;
        }
        const onKey = (e) => { if (e.key === 'Escape') {
            setCtx(null);
        } };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [ctx]);
    if (!ctx) {
        return null;
    }
    // (2.9.3) The row the pop-up was opened from goes first; at 90+ Speed
    // Insights leads, as one test only covers the home page.
    const pb = proBand(psiData);
    const want = ctx === 'cdn' ? 'img' : (ctx === 'css' || ctx === 'speed') ? ctx : (pb.band === 'over' ? 'speed' : '');
    const rows = PRO_ROWS.filter((r) => r[0] === want).concat(PRO_ROWS.filter((r) => r[0] !== want));
    const title = pb.band === 'under' ? sprintf(/* translators: %s: mobile PageSpeed score */ __('Your phone score is %s. Pro gets it to 90+.', 'easy-optimizer'), pb.score)
        : pb.band === 'over' ? sprintf(/* translators: %s: mobile PageSpeed score */ __('%s on mobile. Keep it there, on every page.', 'easy-optimizer'), pb.score)
            : __('Get your site to 90+ on mobile.', 'easy-optimizer');
    const sub = pb.band === 'over'
        ? __('One test checks one page, once. Pro tests 5 pages daily or weekly and emails you the day a score drops.', 'easy-optimizer')
        : React.createElement(React.Fragment, null, __("14 days free. If we can't get you to 90+ on mobile, you don't pay. ", 'easy-optimizer'), React.createElement("a", { href: PRO_GUARANTEE_URL, target: "_blank", rel: "noopener" }, __("How the guarantee works", 'easy-optimizer')));
    const scoreBox = (v, l, cls) => React.createElement("div", { className: "eop-promodal__sc " + cls }, React.createElement("b", null, v), React.createElement("span", null, l));
    const badge = pb.band === 'none' ? null : React.createElement("div", { className: "eop-promodal__score", role: "img",
        "aria-label": pb.band === 'under'
            ? sprintf(/* translators: %s: mobile PageSpeed score */ __('Phone score %s now, 90 or more with Pro', 'easy-optimizer'), pb.score)
            : sprintf(/* translators: %s: mobile PageSpeed score */ __('Home page phone score %s', 'easy-optimizer'), pb.score) }, pb.band === 'under' ? scoreBox(pb.score, __('Now', 'easy-optimizer'), 'is-now') : scoreBox(pb.score, __('Home page', 'easy-optimizer'), 'is-good'), pb.band === 'under' ? React.createElement("span", { className: "eop-promodal__arr", "aria-hidden": "true" }, "→") : null, pb.band === 'under' ? scoreBox('90+', __('With Pro', 'easy-optimizer'), 'is-good') : null);
    // Same path as the Cloud page's trial button: the service connects the
    // site itself; when it can't, the Cloud page asks for the key.
    const trialStarted = (r) => {
        setMsg(__('Trial started. Connecting this site…', 'easy-optimizer'));
        claimTrial(r, (res) => {
            if (res && res.measuring) {
                setMsg(__('Trial started. Measuring your current speed before Pro switches on (about a minute)…', 'easy-optimizer'));
                return;
            }
            if (res && res.retry) {
                return;
            }
            window.dispatchEvent(new Event('easyopt-cloud-changed'));
            setCtx(null);
            switchTab('flux');
        });
    };
    // (2.9.0) A key bought on the website does not connect itself: this
    // takes the user to the key box on the Pro tab.
    const toKey = (e) => {
        e.preventDefault();
        setCtx(null);
        switchTab('flux');
        // The Pro tab loads its account state first, so wait for the box.
        let tries = 0;
        const find = () => {
            const el = document.getElementById('eop-pro-key');
            if (el) {
                el.scrollIntoView({ block: 'center' });
                el.focus();
                return;
            }
            if (++tries < 40) {
                setTimeout(find, 100);
            }
        };
        setTimeout(find, 100);
    };
    // (2.9.3) Option A: the site's own score, three rows of free next to
    // Pro, one proof line. Only the rows scroll on a small screen.
    return React.createElement("div", { className: "eop-promodal", role: "dialog", "aria-modal": "true", "aria-labelledby": "eop-promodal-title",
        onClick: (e) => { if (e.target === e.currentTarget) {
            setCtx(null);
        } } }, React.createElement("div", { className: "eop-promodal__box" }, React.createElement("button", { type: "button", className: "eop-promodal__x", "aria-label": __("Close", 'easy-optimizer'), onClick: () => setCtx(null) }, React.createElement(Icon, { id: "x", cls: "eop-icon eop-icon--sm" })), React.createElement("div", { className: "eop-promodal__top" }, React.createElement("div", { className: "eop-promodal__head" }, React.createElement("span", { className: "eop-promodal__tag" }, __("⚡ Easy Optimizer Pro", 'easy-optimizer')), React.createElement("h2", { id: "eop-promodal-title" }, title), React.createElement("p", null, sub)), badge), React.createElement("div", { className: "eop-promodal__rows" }, React.createElement("div", { className: "eop-promodal__row is-head" }, React.createElement("span", null, __("What changes", 'easy-optimizer')), React.createElement("span", null, __("Now, free", 'easy-optimizer')), React.createElement("span", { className: "is-pro" }, __("With Pro", 'easy-optimizer'))), rows.map(([k, t, i, free, pro]) => React.createElement("div", { key: k, className: "eop-promodal__row" }, React.createElement("div", { className: "eop-promodal__name" }, React.createElement("span", { className: "eop-promodal__ic" }, React.createElement(Icon, { id: i, cls: "eop-icon" })), React.createElement("b", null, t)), React.createElement("span", { className: "eop-promodal__free", "data-l": __("Now, free", 'easy-optimizer') }, free), React.createElement("span", { className: "eop-promodal__pro", "data-l": __("With Pro", 'easy-optimizer') }, pro))), React.createElement("div", { className: "eop-promodal__proof" }, React.createElement("b", null, __("A real Pro site, mobile PageSpeed:", 'easy-optimizer')), React.createElement("span", null, React.createElement("b", { className: "is-bad" }, "34"), " → ", React.createElement("b", { className: "is-good" }, "96")), React.createElement("span", null, __("LCP 24.9 s → 2.4 s", 'easy-optimizer')), React.createElement("span", null, __("Stop anytime: your site goes back to free and nothing breaks.", 'easy-optimizer')))), React.createElement("div", { className: "eop-promodal__foot" }, React.createElement("button", { type: "button", className: "eop-btn eop-btn--solid eop-btn--lg eop-promodal__trial", autoFocus: true, disabled: !!msg,
        onClick: () => openFreemiusCheckout({ onComplete: trialStarted }) }, __("Start 14-day free trial", 'easy-optimizer')), React.createElement("div", { className: "eop-promodal__trust" }, msg || React.createElement(React.Fragment, null, React.createElement("b", { className: "eop-promodal__price" }, sprintf(/* translators: %1$s: yearly price, e.g. $49/year, %2$s: monthly price, e.g. $4.90/month */ __('Then %1$s, or %2$s', 'easy-optimizer'), PRO_YEAR, PRO_PRICE)), __("No card · Connects itself · Cancel anytime", 'easy-optimizer'))), React.createElement("div", { className: "eop-promodal__links" }, React.createElement("span", null, __("Already have a key? ", 'easy-optimizer'), React.createElement("a", { href: "#", onClick: toKey }, __("Connect", 'easy-optimizer'))), React.createElement("a", { href: "https://fluxpress.io/easy-optimizer-pro/?utm_source=plugin&utm_medium=pro_popup", target: "_blank", rel: "noopener" }, __("Plans and pricing →", 'easy-optimizer'))))));
}
// (2.7.1) CLOUD OPTIMIZATION — the account screen (variant J).
//
// The whole feature map is shown whether or not an account is connected, so a
// visitor can see exactly what the cloud covers before committing. Until
// connected every toggle is frozen and the trial is started through FREEMIUS,
// not through us — we no longer run our own signup. Connecting a licence key
// (the thing a Freemius trial hands back) is what unfreezes the switches.
function FluxPressPanel({ settings, onChange, switchTab, showToast, psiData }) {
    const [d, setD] = React.useState(null);
    const [busy, setBusy] = React.useState(false);
    const [keyVal, setKeyVal] = React.useState('');
    // (2.7.4) { text, kind } — kind colours it: error red, ok green, info grey.
    // Everything here used to render in the same grey description style.
    const [note, setNote] = React.useState({ text: '', kind: 'info' });
    const say = (text, kind) => setNote({ text: text, kind: kind || 'info' });
    const load = React.useCallback(() => { api.get('/cloud/usage').then((r) => setD(r || {})); }, []);
    // (2.9.0) The bottom trial bar shows only once the pitch has scrolled away,
    // so the same ask is never on screen twice.
    const heroRef = React.useRef(null);
    const [heroSeen, setHeroSeen] = React.useState(true);
    const [askDisc, setAskDisc] = React.useState(false);
    React.useEffect(() => {
        const el = heroRef.current;
        if (!el || typeof IntersectionObserver === 'undefined') {
            setHeroSeen(true);
            return;
        }
        const io = new IntersectionObserver((es) => es.forEach((en) => setHeroSeen(en.isIntersecting)), { rootMargin: '-40px 0px 0px 0px' });
        io.observe(el);
        return () => io.disconnect();
    }, [d]);
    React.useEffect(() => { load(); }, [load]);
    // (2.9.0) First step of the trial funnel: the pitch was seen.
    const viewed = React.useRef(false);
    React.useEffect(() => {
        if (d && !d.connected && !viewed.current) {
            viewed.current = true;
            api.post('/cloud/event', { event: 'cloud_viewed' });
        }
    }, [d]);
    if (!d) {
        return React.createElement("div", { style: { display: "block" }, className: "eop-panel", id: "eop-panel-flux" }, React.createElement("h2", null, __("Easy Optimizer Pro", 'easy-optimizer')), React.createElement("p", { className: "description" }, __("Checking your account\u2026", 'easy-optimizer')));
    }
    const connected = !!d.connected;
    const u = d.usage || {};
    const inactive = connected && Number(u.active || 0) === 0;
    const live = connected && !inactive;
    const trial = connected && onCloudTrial(d);
    const trialOver = u.reason === 'trial_expired';
    const daysLeft = Number(u.trial_days_left || 0);
    // (2.7.6) A trial started here whose key has not been pasted yet.
    const pending = !connected && d.trial_pending ? d.trial_pending : null;
    // (2.7.6) Remember the trial on the server so the ask for the key survives
    // a reload or a closed tab, then switch to it. The address comes from the
    // checkout response; the overlay never returns the key itself.
    // (2.9.0) The server then connects the trial itself (claimTrial); the
    // key ask only shows when that did not work.
    const trialStarted = (r) => {
        say(__('Trial started. Connecting this site…', 'easy-optimizer'), 'ok');
        claimTrial(r, (res) => {
            if (res && res.measuring) {
                say(__('Trial started. Measuring your current speed before Pro switches on (about a minute)…', 'easy-optimizer'), 'ok');
                return;
            }
            if (res && res.success) {
                setD((prev) => Object.assign({}, prev, { trial_pending: res.trial_pending }));
                window.dispatchEvent(new Event('easyopt-cloud-changed'));
                if (res.retry) {
                    return;
                }
                if (res.code === 'trial_used') {
                    say(trialUsedNote(), 'info');
                    return;
                }
                say(res.message || __('Check your email for your license key, then paste it below.', 'easy-optimizer'), 'info');
                return;
            }
            say(__('Trial started. Check your email for your license key, then paste it below.', 'easy-optimizer'), 'ok');
        });
    };
    const doConnect = () => {
        const k = (keyVal || '').trim();
        if (!k) {
            say(__('Paste your license key first.', 'easy-optimizer'), 'error');
            return;
        }
        if (!keyShapeOk(k)) {
            say(KEY_SHAPE_MSG, 'error');
            return;
        }
        setBusy(true);
        say(__('Connecting\u2026', 'easy-optimizer'), 'info');
        api.post('/cloud/connect', { license_key: k }).then((r) => {
            if (r && r.success) {
                say(__('Connected \u2014 loading Easy Optimizer Pro\u2026', 'easy-optimizer'), 'ok');
                // (2.7.4) No fixed one-second wait before the reload.
                window.location.reload();
                return;
            }
            setBusy(false);
            say((r && r.message) || NO_SERVER_MSG, 'error');
        });
    };
    const disconnect = (reason) => {
        setAskDisc(false);
        setBusy(true);
        say(__('Disconnecting\u2026', 'easy-optimizer'), 'info');
        api.post('/cloud/disconnect', { reason: reason || '' }).then((r) => {
            if (r && r.success) {
                window.location.reload();
                return;
            }
            setBusy(false);
            say((r && r.message) || NO_SERVER_MSG, 'error');
        });
    };
    const upgrade = () => {
        setBusy(true);
        startCloudUpgrade('single', say).then(() => setBusy(false));
    };
    const noteEl = note.text
        ? React.createElement("p", { className: "eop-cloudnote", role: note.kind === 'error' ? 'alert' : 'status', style: { margin: '8px 0 0', fontSize: '13px', color: noteColor(note.kind), fontWeight: note.kind === 'info' ? 400 : 600 } }, note.text)
        : null;
    const keyRow = (focus) => React.createElement("div", { className: "eop-keybox__row" }, React.createElement("input", { type: "text", id: "eop-pro-key", value: keyVal, placeholder: __("Paste your license key (starts with sk_)", 'easy-optimizer'), disabled: busy, autoFocus: !!focus,
        onChange: (e) => setKeyVal(e.target.value),
        // (2.7.4) preventDefault: this box sits inside the settings <form>, so
        // Enter also submitted it and reloaded the page, wiping the message.
        onKeyDown: (e) => { if (e.key === 'Enter') {
            e.preventDefault();
            doConnect();
        } },
        className: "eop-keybox__input" }), React.createElement("button", { type: "button", className: "eop-btn eop-btn--solid", disabled: busy, onClick: doConnect }, busy ? __("Connecting…", 'easy-optimizer') : __("Connect", 'easy-optimizer')));
    // (2.9.0) EASY OPTIMIZER PRO — design E. A top area that changes with the
    // account state (pitch, trial, active, ended), the account row, what Pro
    // did, then every feature as Free / With Pro. Numbers shown are only ones
    // already measured: Cloud metering (images, bytes), the Cloud CSS answer
    // files (pages) and the PageSpeed scores before and after connecting.
    const sc = connected && d.scores ? d.scores : null;
    const scB = sc && sc.before ? sc.before : null;
    const scA = sc && sc.after ? sc.after : null;
    const num = (v) => (v === null || v === undefined || v === '' ? null : Number(v));
    const mB = num(scB && scB.mobile), mA = num(scA && scA.mobile);
    const dB = num(scB && scB.desktop), dA = num(scA && scA.desktop);
    // (2.9.3) The pitch follows the home page's last mobile test (proBand).
    const pb = proBand(psiData);
    const over = pb.band === 'over';
    const paidLive = live && !trial;
    const trialTotal = Number(TRIAL_FALLBACK.days) || 14;
    const ending = trial && live && daysLeft > 0 && daysLeft <= 3;
    const imagesUsed = Number(u.images_used) || 0;
    const usedBytes = Number(u.used_bytes) || 0;
    const quotaBytes = Number(u.quota_bytes) || 0;
    const cssPages = Number(d.css_pages) || 0;
    // (audit 06 E3) Connect no longer switches free settings on, so
    // the gain is Pro's own. A site connected earlier, whose free settings
    // were switched on with Pro and are still on, keeps "since Pro".
    const FREE_FORCED = ['easyopt_delay_js', 'easyopt_delay_js_exclude_jquery', 'easyopt_delay_js_external_only', 'easyopt_lcp_preload'];
    const gainHasFree = Array.isArray(d.forced) && d.forced.some((k) => FREE_FORCED.indexOf(k) !== -1);
    const startTrial = () => openFreemiusCheckout({ onComplete: trialStarted });
    const focusKey = (e) => { e.preventDefault(); const el = document.getElementById('eop-pro-key'); if (el) {
        el.scrollIntoView({ block: 'center' });
        el.focus();
    } };
    // (2.9.0) `tag` is the feature's name in the Pro popup, under the row.
    const rows = [
        { k: 'img', name: __('Images sized for every device', 'easy-optimizer'), tag: __('Smart Images', 'easy-optimizer'), kind: 'cloud', toggle: 'easyopt_img_opt',
            local: __('AVIF & WebP at fixed sizes', 'easy-optimizer'), cloud: __('Right size for each screen, 79% smaller on average, served near your visitors', 'easy-optimizer'),
            stat: imagesUsed > 0 ? sprintf(/* translators: %s: number of images */ _n('%s image served', '%s images served', imagesUsed, 'easy-optimizer'), imagesUsed.toLocaleString()) : '' },
        { k: 'css', name: __('Only the CSS each page uses', 'easy-optimizer'), tag: __('Smart CSS', 'easy-optimizer'), kind: 'local',
            on: Number(settings.easyopt_unused_css) === 1,
            set: (v) => { if (v) {
                onChange('easyopt_unused_css', '1');
                onChange('easyopt_unused_css_behavior', 'delayed');
                onChange('easyopt_cloud_unused_css', '1');
            }
            else {
                onChange('easyopt_unused_css', '0');
                onChange('easyopt_cloud_unused_css', '0');
            } },
            local: __('Worked out from the HTML', 'easy-optimizer'), cloud: __('Tested in a real browser, so menus and sliders keep their style', 'easy-optimizer'),
            stat: cssPages > 0 ? sprintf(/* translators: %s: number of pages */ _n('Built for %s page', 'Built for %s pages', cssPages, 'easy-optimizer'), cssPages.toLocaleString()) : '' },
        { k: 'cdn', name: __('CSS, JavaScript & fonts worldwide', 'easy-optimizer'), tag: __('Easy Optimizer CDN', 'easy-optimizer'), kind: 'cloud', toggle: 'easyopt_cloud_assets',
            local: __('Served from your own server', 'easy-optimizer'), cloud: __('Served from CDN locations near every visitor', 'easy-optimizer'), stat: '' },
        { k: 'js', name: __('JavaScript on interaction', 'easy-optimizer'), kind: 'local',
            on: Number(settings.easyopt_delay_js) === 1,
            set: (v) => { if (v) {
                onChange('easyopt_delay_js', '1');
                onChange('easyopt_delay_js_exclude_jquery', '0');
            }
            else {
                onChange('easyopt_delay_js', '0');
            } },
            local: __('Delay & defer', 'easy-optimizer'), cloud: __('Delay & defer, scripts from the global network', 'easy-optimizer'), stat: '' },
        { k: 'font', name: __('Fonts', 'easy-optimizer'), kind: 'local',
            on: Number(settings.easyopt_lazyload_fonts) === 1,
            set: (v) => onChange('easyopt_lazyload_fonts', v ? '1' : '0'),
            local: __('Preload + swap', 'easy-optimizer'), cloud: __('Preload + swap, fonts from the global network', 'easy-optimizer'), stat: '' },
        // (2.9.0) Nothing to switch: with Pro the row opens Speed Insights.
        { k: 'speed', name: __('Speed checks', 'easy-optimizer'), tag: __('Speed Insights', 'easy-optimizer'), isNew: true, kind: 'link',
            local: __('3 tests a day, by hand', 'easy-optimizer'), cloud: __('Daily or weekly tests of 5 pages, 12 months of history, drop alerts, real-visitor speed', 'easy-optimizer'), stat: '' },
    ];
    // (2.9.3) The pitch shows 4 rows: Delay JavaScript and fonts only repeated
    // the CDN row. At 90+ speed checks lead.
    const PITCH_ROWS = over ? ['speed', 'img', 'css', 'cdn'] : ['img', 'css', 'cdn', 'speed'];
    const shownRows = !connected && !pending ? PITCH_ROWS.map((k) => rows.find((r) => r.k === k)) : rows;
    const rowOn = (r) => r.kind === 'cloud' ? (live && Number(settings[r.toggle]) === 1) : r.kind === 'link' ? live : (live && r.on);
    // ── Top area ──
    let top = null;
    if (pending) {
        // (2.7.6) The key is the only step left, so it leads the tab.
        top = React.createElement("div", { className: "eop-pro-status is-ending" }, React.createElement("div", { className: "eop-pro-status__main" }, React.createElement("div", { className: "eop-pro-status__title" }, React.createElement("span", { className: "eop-pro-dot" }), React.createElement("h3", null, __("Your trial is ready: one step left", 'easy-optimizer'))), React.createElement("p", { className: "eop-pro-status__text" }, __("We emailed your license key to ", 'easy-optimizer'), pending.email ? React.createElement("strong", null, pending.email) : __("the address you used at checkout", 'easy-optimizer'), __(". It comes from Freemius, so check spam if it isn't there. Paste it below and Pro switches on in under a minute.", 'easy-optimizer')), keyRow(true), noteEl, React.createElement("p", { className: "eop-pro-status__text", style: { marginTop: '10px' } }, __("Can't find the email? ", 'easy-optimizer'), React.createElement("a", { href: (CFG() && CFG().recoverUrl) || 'https://customers.freemius.com/store/14517/password/recover', target: "_blank", rel: "noopener" }, __("Get your key from your account", 'easy-optimizer')), ".")));
    }
    else if (!connected) {
        // (2.9.3) Headline, ring and lead follow the score: no test yet,
        // under 90, or 90+ (where the guarantee is already met).
        const ringLabel = pb.band === 'none'
            ? React.createElement(React.Fragment, null, __("Not tested yet", 'easy-optimizer'), React.createElement("button", { type: "button", className: "eop-pro-hero__test", onClick: () => switchTab('dashboard') }, __("Run a speed test", 'easy-optimizer')))
            : over
                ? React.createElement(React.Fragment, null, __("Home page, mobile", 'easy-optimizer'), React.createElement("span", { className: "eop-pro-hero__more" }, __("4 more pages not tested", 'easy-optimizer')))
                : __("Mobile today", 'easy-optimizer');
        top = React.createElement("div", { className: "eop-pro-hero", ref: heroRef }, React.createElement("div", { className: "eop-pro-hero__score" }, React.createElement(ScoreRing, { score: pb.score, faded: false, label: ringLabel, badge: null })), React.createElement("div", { className: "eop-pro-hero__body" }, React.createElement("span", { className: "eop-pro-tag" }, __("Easy Optimizer Pro", 'easy-optimizer')), React.createElement("h3", { className: "eop-pro-hero__hd" }, pb.band === 'under'
            ? sprintf(/* translators: %s: mobile PageSpeed score */ __("From %s to 90+ on mobile, or you don't pay.", 'easy-optimizer'), pb.score)
            : over ? sprintf(/* translators: %s: mobile PageSpeed score */ __('%s on mobile. Keep it there, on every page.', 'easy-optimizer'), pb.score)
                : __("Get 90+ on mobile, or you don't pay.", 'easy-optimizer')), React.createElement("p", { className: "eop-pro-hero__lead" }, pb.band === 'under'
            ? __("Pro serves your files from near each visitor and cuts images and CSS to what each page needs.", 'easy-optimizer')
            : over ? __("One test checks one page, once. Pro tests 5 pages daily or weekly, shows real-visitor speed, and emails you the day a score drops.", 'easy-optimizer')
                : __("Pro measures your site before it switches on, so you see the real difference. Then it serves your files from near each visitor and cuts images and CSS to what each page needs.", 'easy-optimizer')), React.createElement("div", { className: "eop-pro-hero__cta" }, React.createElement("button", { type: "button", className: "eop-btn eop-btn--solid eop-btn--lg", disabled: busy, onClick: startTrial }, __("Start 14-day free trial", 'easy-optimizer')), React.createElement("div", { className: "eop-pro-price" }, __("Then ", 'easy-optimizer'), React.createElement("b", null, PRO_YEAR), sprintf(/* translators: %s: monthly price, e.g. $4.90/month */ __(', or %s', 'easy-optimizer'), PRO_PRICE), " · ", React.createElement("a", { href: "https://fluxpress.io/easy-optimizer-pro/?utm_source=plugin&utm_medium=pro_tab", target: "_blank", rel: "noopener" }, __("See plans", 'easy-optimizer')))), React.createElement("div", { className: "eop-pro-trust" }, React.createElement("span", null, __("✓ No card", 'easy-optimizer')), React.createElement("span", null, __("✓ Your site connects itself", 'easy-optimizer')), React.createElement("span", null, __("✓ Nothing breaks if it ends", 'easy-optimizer'))), noteEl));
    }
    else {
        let cls = 'eop-pro-status', title, text, btn = null, small = null, extra = null;
        if (live && trial) {
            if (ending) {
                cls += ' is-ending';
            }
            title = daysLeft > 1 ? sprintf(/* translators: %s: number of days */ _n('Your Pro trial ends in %s day', 'Your Pro trial ends in %s days', daysLeft, 'easy-optimizer'), daysLeft) : daysLeft === 1 ? __("Your Pro trial ends tomorrow", 'easy-optimizer') : __("Your Pro trial is on", 'easy-optimizer');
            extra = daysLeft > 0 ? React.createElement("div", { className: "eop-pro-prog" + (ending ? '' : ' is-calm') }, React.createElement("i", { style: { width: Math.min(100, Math.max(4, (trialTotal - daysLeft) / trialTotal * 100)) + '%' } })) : null;
            text = sprintf(/* translators: %s: another part of this message */ __('After that, images, CSS, JavaScript and fonts go back to your own server%s. Nothing breaks.', 'easy-optimizer'), (mB !== null && dB !== null ? sprintf(/* translators: %1$s: mobile score before, %2$s: desktop score before */ __(' and your scores return to about mobile %1$s · desktop %2$s', 'easy-optimizer'), mB, dB) : ""));
            btn = React.createElement("button", { type: "button", className: "eop-btn eop-btn--solid eop-btn--lg", disabled: busy, onClick: upgrade }, __("Keep Pro", 'easy-optimizer'));
            small = __("Cancel anytime", 'easy-optimizer');
        }
        else if (paidLive) {
            title = __("Easy Optimizer Pro is active", 'easy-optimizer');
            text = __("Images, CSS, JavaScript and fonts load from CDN locations near your visitors.", 'easy-optimizer');
            extra = quotaBytes > 0 ? React.createElement("div", { className: "eop-pro-meter" }, React.createElement("div", { className: "eop-pro-meter__lbl" }, React.createElement("span", null, __("This month", 'easy-optimizer')), React.createElement("span", null, React.createElement("strong", null, fmtBytes(usedBytes)), sprintf(/* translators: %s: monthly bandwidth limit */ __(' of %s', 'easy-optimizer'), fmtBytes(quotaBytes)))), React.createElement("div", { className: "eop-pro-meter__bar" }, React.createElement("i", { style: { width: Math.min(100, usedBytes / quotaBytes * 100) + '%' } }))) : null;
        }
        else {
            cls += ' is-off';
            if (trialOver) {
                title = __("Your Pro trial has ended", 'easy-optimizer');
                text = sprintf(/* translators: %s: another part of this message */ __('Your site is running on your own server again, and everything still works.%s', 'easy-optimizer'), (mB !== null && mA !== null ? (mA > mB && !gainHasFree
                    ? sprintf(/* translators: %1$s: points gained, %2$s: mobile score before, %3$s: mobile score with Pro */ _n(' During the trial Pro added %1$s point on mobile (%2$s → %3$s).', ' During the trial Pro added %1$s points on mobile (%2$s → %3$s).', mA - mB, 'easy-optimizer'), mA - mB, mB, mA)
                    : sprintf(/* translators: %1$s: mobile score before, %2$s: mobile score now */ __(' During the trial Pro took mobile from %1$s to %2$s.', 'easy-optimizer'), mB, mA)) : ""));
                btn = React.createElement("button", { type: "button", className: "eop-btn eop-btn--solid eop-btn--lg", disabled: busy, onClick: upgrade }, __("Continue with Pro", 'easy-optimizer'));
                small = __("Your settings are kept", 'easy-optimizer');
            }
            else if (u.reason === 'quota') {
                title = __("This month's allowance is used", 'easy-optimizer');
                text = __("Pro delivery resumes when the month resets. Your site works normally meanwhile, from your own server.", 'easy-optimizer');
            }
            else {
                title = __("Easy Optimizer Pro is paused", 'easy-optimizer');
                text = __("Your plan is not active. Everything is running on your own server, free.", 'easy-optimizer');
                btn = React.createElement("button", { type: "button", className: "eop-btn eop-btn--solid eop-btn--lg", disabled: busy, onClick: upgrade }, __("Switch Pro back on", 'easy-optimizer'));
            }
        }
        top = React.createElement("div", { className: cls }, React.createElement("div", { className: "eop-pro-status__main" }, React.createElement("div", { className: "eop-pro-status__title" }, React.createElement("span", { className: "eop-pro-dot" }), React.createElement("h3", null, title)), extra, React.createElement("p", { className: "eop-pro-status__text" }, text), noteEl), btn ? React.createElement("div", { className: "eop-pro-status__acts" }, btn, small ? React.createElement("span", null, small) : null) : null);
    }
    // ── Account & license (connected only), above the results ──
    // (2.8.2) Settings connect switched on that are still on. Disconnect puts
    // them back; a trial that ends keeps them, so the row says which.
    const FORCED_LABELS = {
        easyopt_img_opt: __('Pro images', 'easy-optimizer'),
        easyopt_cloud_assets: __('CSS, JS & fonts from the global network', 'easy-optimizer'),
        easyopt_delay_js: __('Delay JavaScript', 'easy-optimizer'),
        easyopt_delay_js_exclude_jquery: __('jQuery delayed too', 'easy-optimizer'),
        easyopt_delay_js_external_only: __('your own scripts delayed too', 'easy-optimizer'),
        easyopt_unused_css: __('Reduce unused CSS', 'easy-optimizer'),
        easyopt_unused_css_behavior: __('stylesheets delayed', 'easy-optimizer'),
        // (2.9.0) No longer switched on by connect; kept for sites connected before.
        easyopt_lazyload_fonts: __('Smart Lazyload Fonts', 'easy-optimizer'),
        easyopt_lcp_preload: __('LCP preload', 'easy-optimizer'),
        // (2.9.0) Switching Smart CSS on and its mode to Remove read as one.
        easyopt_cloud_unused_css: __('Smart CSS (Remove)', 'easy-optimizer'),
        easyopt_cloud_css_mode: __('Smart CSS (Remove)', 'easy-optimizer'),
    };
    const forcedNames = connected
        ? (Array.isArray(d.forced) ? d.forced : []).map((k) => FORCED_LABELS[k]).filter((n, i, all) => n && all.indexOf(n) === i)
        : [];
    const planText = live
        ? (trial ? (daysLeft > 1 ? sprintf(/* translators: %s: number of days */ _n('Trial · %s day left', 'Trial · %s days left', daysLeft, 'easy-optimizer'), daysLeft) : daysLeft === 1 ? __("Trial · ends tomorrow", 'easy-optimizer') : __("Trial", 'easy-optimizer')) : __("Pro", 'easy-optimizer'))
        : (trialOver ? __("Trial ended", 'easy-optimizer') : u.reason === 'quota' ? __("Pro · allowance used", 'easy-optimizer') : __("Not active", 'easy-optimizer'));
    const acct = connected ? React.createElement("details", { className: "eop-pro-acct" }, React.createElement("summary", null, __("Account & license", 'easy-optimizer')), React.createElement("div", { className: "eop-pro-acct__grid" }, React.createElement("span", null, __("Account", 'easy-optimizer')), React.createElement("span", null, React.createElement("code", null, d.account)), React.createElement("span", null, __("Plan", 'easy-optimizer')), React.createElement("span", null, planText), forcedNames.length ? React.createElement("span", null, __("Turned on by Pro", 'easy-optimizer')) : null, forcedNames.length ? React.createElement("span", null, sprintf(/* translators: %1$s: another part of this message, %2$s: another part of this message */ __('%1$s. %2$sDisconnecting puts each one back the way it was.', 'easy-optimizer'), forcedNames.join(', '), (inactive ? __("They stay on while Pro is off. ", 'easy-optimizer') : ""))) : null, React.createElement("span", null), React.createElement("span", null, React.createElement("button", { type: "button", className: "eop-pro-quiet", disabled: busy, onClick: () => setAskDisc(true) }, __("Disconnect this site", 'easy-optimizer')), React.createElement(DisconnectModal, { open: askDisc, title: __("Disconnect Easy Optimizer Pro?", 'easy-optimizer'), message: __("Everything goes back to running on your own server. Nothing breaks.", 'easy-optimizer'), onConfirm: disconnect, onCancel: () => setAskDisc(false) })))) : null;
    // ── What Pro did (live only) ──
    const kpi = (k, before, after) => React.createElement("div", { className: "eop-pro-kpi", key: k }, React.createElement("div", { className: "eop-pro-kpi__k" }, k), React.createElement("div", { className: "eop-pro-kpi__v" }, React.createElement("s", null, before), React.createElement("span", { className: "eop-pro-kpi__arr" }, "→"), after), React.createElement("div", { className: "eop-pro-kpi__d" + (after - before >= 3 ? '' : ' is-flat') }, sprintf(/* translators: %s: score change, e.g. +13 */ gainHasFree ? __('%s since Pro', 'easy-optimizer') : __('%s from Pro', 'easy-optimizer'), ((after - before >= 0 ? '+' : '') + (after - before)))));
    const kpis = [];
    if (live) {
        if (mB !== null && mA !== null) {
            kpis.push(kpi(__('Mobile score', 'easy-optimizer'), mB, mA));
        }
        if (dB !== null && dA !== null) {
            kpis.push(kpi(__('Desktop score', 'easy-optimizer'), dB, dA));
        }
        if (mA === null && sc && sc.pending) {
            kpis.push(React.createElement("div", { className: "eop-pro-kpi", key: "pending" }, React.createElement("div", { className: "eop-pro-kpi__k" }, __("Speed test with Pro", 'easy-optimizer')), React.createElement("div", { className: "eop-pro-kpi__v", style: { fontSize: '16px' } }, __("In a few minutes", 'easy-optimizer')), React.createElement("div", { className: "eop-pro-kpi__d is-flat" }, __("after connecting", 'easy-optimizer'))));
        }
        if (usedBytes > 0) {
            kpis.push(React.createElement("div", { className: "eop-pro-kpi", key: "bytes" }, React.createElement("div", { className: "eop-pro-kpi__k" }, __("Served by Pro", 'easy-optimizer')), React.createElement("div", { className: "eop-pro-kpi__v" }, fmtBytes(usedBytes)), React.createElement("div", { className: "eop-pro-kpi__d is-flat" }, __("this month, not from your host", 'easy-optimizer'))));
        }
        if (imagesUsed > 0) {
            kpis.push(React.createElement("div", { className: "eop-pro-kpi", key: "img" }, React.createElement("div", { className: "eop-pro-kpi__k" }, __("Images optimized", 'easy-optimizer')), React.createElement("div", { className: "eop-pro-kpi__v" }, imagesUsed.toLocaleString()), React.createElement("div", { className: "eop-pro-kpi__d is-flat" }, __("sized for each device", 'easy-optimizer'))));
        }
    }
    const results = kpis.length ? React.createElement(React.Fragment, null, React.createElement("div", { className: "eop-pro-sec" }, React.createElement("h3", null, __("What Pro did for your site", 'easy-optimizer')), React.createElement("span", null, trial ? __("Since you started the trial", 'easy-optimizer') : __("Since you connected", 'easy-optimizer'))), React.createElement("div", { className: "eop-pro-kpis" }, kpis)) : null;
    // (audit 06 §5) Smart CSS shows its work: pages built, renders
    // used this month, and the home page's CSS before and after.
    const cr = live && d.css_render ? d.css_render : null;
    const cmp = cr && cr.compare && Number(cr.compare.before) > Number(cr.compare.after) ? cr.compare : null;
    const cssProof = cr && (cssPages > 0 || cmp) ? React.createElement("div", { className: "eop-pro-proof" }, React.createElement("div", { className: "eop-pro-kpi" }, React.createElement("div", { className: "eop-pro-kpi__k" }, __("Pages with Smart CSS", 'easy-optimizer')), React.createElement("div", { className: "eop-pro-kpi__v" }, cssPages.toLocaleString()), 
    // (2.9.3) The renders-used count is no longer shown.
    React.createElement("p", { className: "eop-pro-proof__p" }, __("Each page is opened in a real browser and keeps only the CSS it uses. New pages are added as visitors reach them.", 'easy-optimizer'))), cmp ? React.createElement("div", { className: "eop-pro-kpi" }, React.createElement("div", { className: "eop-pro-kpi__k" }, __("Home page CSS, before and after", 'easy-optimizer')), React.createElement("div", { className: "eop-pro-proof__cmp" }, React.createElement("div", null, React.createElement("span", null, __("Without Smart CSS", 'easy-optimizer')), React.createElement("b", null, fmtBytes(Number(cmp.before))), React.createElement("small", null, sprintf(/* translators: %s: number of stylesheets */ _n('%s stylesheet', '%s stylesheets', Number(cmp.sheets), 'easy-optimizer'), Number(cmp.sheets).toLocaleString()))), React.createElement("div", { className: "is-pro" }, React.createElement("span", null, __("With Smart CSS", 'easy-optimizer')), React.createElement("b", null, fmtBytes(Number(cmp.after))), React.createElement("small", null, __("only the rules the page uses", 'easy-optimizer'))))) : null) : null;
    // (audit 06 E1) Connecting no longer switches Delay JavaScript
    // on. When it is off, one line suggests it; the Save bar applies it.
    const delayOff = live && Number(settings.easyopt_delay_js) !== 1;
    const delaySuggest = delayOff ? React.createElement("div", { className: "eop-pro-suggest" }, React.createElement("p", null, React.createElement("strong", null, __("Delay JavaScript is off on this site.", 'easy-optimizer')), " ", __("It's free and can lift your mobile score. Pro doesn't switch it on for you, so your scripts only change when you choose.", 'easy-optimizer')), React.createElement("button", { type: "button", className: "eop-btn eop-btn--ghost eop-btn--sm", onClick: () => onChange('easyopt_delay_js', '1') }, __("Turn on Delay JavaScript", 'easy-optimizer'))) : null;
    // (audit 06 §5 day 15) What the end of the trial switched off,
    // next to what keeps running free.
    const endItem = (b, t) => React.createElement("li", null, React.createElement("b", null, b), " ", t);
    const ended = connected && trialOver ? React.createElement("div", { className: "eop-pro-ended" }, React.createElement("div", null, React.createElement("h4", null, __("Switched off today", 'easy-optimizer')), React.createElement("ul", null, endItem(__("Easy Optimizer CDN.", 'easy-optimizer'), __("CSS, JavaScript and fonts load from your own server again.", 'easy-optimizer')), endItem(__("Smart Images.", 'easy-optimizer'), __("Images load at their original size, not the size each screen needs.", 'easy-optimizer')), endItem(cssPages > 0 ? sprintf(/* translators: %s: number of pages */ _n('Smart CSS on %s page.', 'Smart CSS on %s pages.', cssPages, 'easy-optimizer'), cssPages.toLocaleString()) : __("Smart CSS.", 'easy-optimizer'), __("Your own Reduce unused CSS setting applies again.", 'easy-optimizer')), endItem(__("Speed Insights Pro.", 'easy-optimizer'), __("Weekly tests of 5 pages, drop alerts, real-visitor speed, Try it and learned exclusions stop.", 'easy-optimizer')))), React.createElement("div", null, React.createElement("h4", null, __("Still running, free", 'easy-optimizer')), React.createElement("ul", { className: "is-free" }, React.createElement("li", null, __("Page cache and warm-up", 'easy-optimizer')), React.createElement("li", null, __("Reduce unused CSS and Delay JavaScript, as you set them", 'easy-optimizer')), React.createElement("li", null, __("WebP and AVIF on your server, lazy load, fonts", 'easy-optimizer')), React.createElement("li", null, __("3 speed tests a day in Speed Insights", 'easy-optimizer'))))) : null;
    // ── Feature table ──
    const table = React.createElement("table", { className: "eop-pro-tbl" }, React.createElement("tbody", null, React.createElement("tr", { className: "eop-pro-tbl__head" }, React.createElement("th", null, __("Feature", 'easy-optimizer')), React.createElement("th", null, __("Free", 'easy-optimizer')), React.createElement("th", { className: "is-pro" }, __("With Pro", 'easy-optimizer')), 
    // (2.9.3) The lock pill on every row only repeated "With Pro".
    live ? React.createElement("th", { style: { textAlign: 'right' } }, __("Pro", 'easy-optimizer')) : null), shownRows.map((r) => React.createElement("tr", { key: r.k }, React.createElement("td", { className: "eop-pro-tbl__feat" }, React.createElement("strong", null, r.name, r.isNew ? React.createElement("span", { className: "eop-pro-new" }, __("New", 'easy-optimizer')) : null), r.tag ? React.createElement("small", null, r.tag) : null), React.createElement("td", { className: "eop-pro-tbl__free", "data-l": __("Free", 'easy-optimizer') }, r.local), React.createElement("td", { className: "eop-pro-tbl__pro", "data-l": __("With Pro", 'easy-optimizer') }, React.createElement("span", { className: "eop-pro-tbl__prov" }, React.createElement("span", { className: "eop-pro-chk" }, "✓"), r.cloud), rowOn(r) && r.stat ? React.createElement("span", { className: "eop-pro-tbl__live" }, r.stat) : null), live ? React.createElement("td", { className: "eop-pro-tbl__r" }, r.kind === 'link'
        ? React.createElement("button", { type: "button", className: "eop-pro-quiet", onClick: () => switchTab('speed') }, __("Open", 'easy-optimizer'))
        : React.createElement("label", { className: "eop-flux-sw" }, React.createElement("input", { type: "checkbox", checked: rowOn(r), "aria-label": r.name,
            onChange: () => { if (r.kind === 'cloud') {
                onChange(r.toggle, Number(settings[r.toggle]) === 1 ? '0' : '1');
            }
            else {
                r.set(!r.on);
            } } }), React.createElement("span", { className: "eop-flux-sw__track" }, React.createElement("span", { className: "eop-flux-sw__knob" })))) : null))));
    const guarantee = live && mA !== null && mA < 90 ? React.createElement("div", { className: "eop-pro-guar" }, React.createElement(Icon, { id: "check", cls: "eop-icon" }), React.createElement("div", null, React.createElement("strong", null, sprintf(/* translators: %s: mobile score now */ __('Mobile is at %s. ', 'easy-optimizer'), mA)), __("Your 90+ guarantee covers this: we'll tune your site until it gets there, or you don't pay.", 'easy-optimizer')), React.createElement("a", { className: "eop-btn eop-btn--ghost eop-btn--sm", href: "https://fluxpress.io/contact/?utm_source=plugin&utm_medium=pro_guarantee", target: "_blank", rel: "noopener" }, __("Get help reaching 90", 'easy-optimizer'))) : null;
    // (2.9.0) The pitch only (never connected, no key waiting): how the trial
    // runs, the guarantee's terms and the questions people ask before trying.
    const pitch = !connected && !pending;
    const steps = pitch ? React.createElement(React.Fragment, null, React.createElement("div", { className: "eop-pro-sec" }, React.createElement("h3", null, __("How the trial works", 'easy-optimizer'))), React.createElement("ol", { className: "eop-pro-steps" }, [[__('Enter your email', 'easy-optimizer'), __('Your 14-day trial starts at once. No card, nothing to install.', 'easy-optimizer')],
        [__('Your site connects itself', 'easy-optimizer'), __('About a minute. Your speed before Pro is saved, so you see the real difference.', 'easy-optimizer')],
        over
            ? [__('Watch every page', 'easy-optimizer'), __('Speed Insights tests 5 pages and emails you the day one drops.', 'easy-optimizer')]
            : [__('Watch your score climb', 'easy-optimizer'), __('Speed Insights shows before and after, and emails you if it ever drops.', 'easy-optimizer')]]
        .map(([t, p], i) => React.createElement("li", { key: i }, React.createElement("span", { className: "eop-pro-steps__n" }, i + 1), React.createElement("b", null, t), React.createElement("p", null, p))))) : null;
    // (2.9.3) At 90+ the guarantee is already met, so the box says so.
    const promise = pitch && over ? React.createElement("div", { className: "eop-pro-promise is-met" }, React.createElement("span", { className: "eop-pro-promise__ic" }, React.createElement(Icon, { id: "check", cls: "eop-icon" })), React.createElement("div", null, React.createElement("h3", null, __("Your home page already passes", 'easy-optimizer')), React.createElement("p", null, sprintf(/* translators: %s: mobile PageSpeed score */ __('The 90+ guarantee covers your home page, which already scores %s. Judge Pro on the trial instead: 14 days, no card, and nothing breaks if it ends.', 'easy-optimizer'), pb.score))))
        : pitch ? React.createElement("div", { className: "eop-pro-promise" }, React.createElement("span", { className: "eop-pro-promise__ic" }, React.createElement(Icon, { id: "shield", cls: "eop-icon" })), React.createElement("div", null, React.createElement("h3", null, __("The 90+ guarantee", 'easy-optimizer')), React.createElement("p", null, __("If your home page doesn't reach 90+ on mobile in Google PageSpeed within 14 days, we tune it with you. If we still can't get it there, you get a full refund.", 'easy-optimizer')), React.createElement("a", { href: PRO_GUARANTEE_URL, target: "_blank", rel: "noopener" }, __("How the guarantee works", 'easy-optimizer')))) : null;
    // (2.9.3) One real result under the pitch.
    const proofLine = pitch ? React.createElement("div", { className: "eop-pro-proofline" }, React.createElement("b", null, __("A real Pro site, mobile PageSpeed:", 'easy-optimizer')), React.createElement("span", null, React.createElement("b", { className: "is-bad" }, "34"), " → ", React.createElement("b", { className: "is-good" }, "96")), React.createElement("span", null, __("Largest paint 24.9 s → 2.4 s", 'easy-optimizer')), React.createElement("span", null, __("Blocking time 1,450 ms → 0 ms", 'easy-optimizer'))) : null;
    const faq = pitch ? React.createElement(React.Fragment, null, React.createElement("div", { className: "eop-pro-sec" }, React.createElement("h3", null, __("Questions", 'easy-optimizer'))), React.createElement("div", { className: "eop-pro-faq" }, [[__('Do I need a card for the trial?', 'easy-optimizer'), __('No. Just your email. You only pay if you pick a plan.', 'easy-optimizer')],
        [__('What happens when the trial ends?', 'easy-optimizer'), __('Pro switches off and your site goes back to the free plugin. Nothing breaks and nothing is deleted.', 'easy-optimizer')],
        [__('Do I have to copy a license key?', 'easy-optimizer'), __('No. Start the trial here and your site connects itself. If you bought on our website, paste the key from your email in the box below.', 'easy-optimizer')],
        [__('Does it work with Cloudflare and my host?', 'easy-optimizer'), __('Yes. No DNS change and no CDN account. It works next to Cloudflare and with your current host.', 'easy-optimizer')],
        [__('Can I use Pro on more than one site?', 'easy-optimizer'), __('Yes. Plans cover 1 site, 3 sites or unlimited sites. Paste the same key on each site.', 'easy-optimizer')]]
        .map(([q, a], i) => React.createElement("details", { key: i, open: i === 0 }, React.createElement("summary", null, q), React.createElement("p", null, a))))) : null;
    return React.createElement("div", { style: { display: "block" }, className: "eop-panel eop-pro", id: "eop-panel-flux" }, React.createElement("h2", null, __("Easy Optimizer Pro", 'easy-optimizer')), top, proofLine, delaySuggest, ended, steps, acct, results, cssProof, React.createElement("div", { className: "eop-pro-sec eop-pro-sec--table" }, React.createElement("div", null, React.createElement("h3", null, __("What Pro adds to each feature", 'easy-optimizer')), React.createElement("p", null, __("Anything you switch off keeps running on your own server, free.", 'easy-optimizer'))), !connected && !pending ? React.createElement("span", null, __("Already have a key? ", 'easy-optimizer'), React.createElement("a", { href: "#", onClick: focusKey }, __("Connect", 'easy-optimizer'))) : null), table, guarantee, promise, faq, !connected && !pending ? React.createElement("div", { className: "eop-keybox" }, React.createElement("div", { className: "eop-keybox__label" }, __("Already started a trial or bought a plan?", 'easy-optimizer')), keyRow(false), noteEl) : null, !connected && !pending ? React.createElement("div", { className: "eop-pro-sticky" + (heroSeen ? ' is-hidden' : ''), "aria-hidden": heroSeen ? 'true' : 'false' }, React.createElement("div", null, 
    // (2.9.3) Says it a new way: the hero and guarantee box already promise 90+.
    React.createElement("strong", null, pb.band === 'under'
        ? sprintf(/* translators: %s: mobile PageSpeed score */ __('From %s to 90+ in 14 days', 'easy-optimizer'), pb.score)
        : over ? sprintf(/* translators: %s: mobile PageSpeed score */ __('Keep %s on every page', 'easy-optimizer'), pb.score)
            : __('Get 90+ on mobile in 14 days', 'easy-optimizer')), React.createElement("span", null, sprintf(/* translators: %1$s: yearly price, e.g. $49/year, %2$s: monthly price, e.g. $4.90/month */ __('14 days free · No card · Then %1$s, or %2$s', 'easy-optimizer'), PRO_YEAR, PRO_PRICE))), React.createElement("button", { type: "button", className: "eop-btn eop-btn--solid", tabIndex: heroSeen ? -1 : 0, disabled: busy, onClick: startTrial }, __("Start free trial", 'easy-optimizer'))) : null);
}
function AdaptiveImagesPanel({ settings, onChange, applyServerSettings }) {
    const [state, setState] = useState('loading');
    const [cloud, setCloud] = useState(null);
    const [analysis, setAnalysis] = useState(null);
    const [email, setEmail] = useState('');
    const [msg, setMsg] = useState('');
    const [msgColor, setMsgColor] = useState('');
    const [busy, setBusy] = useState(false);
    const [showKey, setShowKey] = useState(false);
    const [keyInput, setKeyInput] = useState('');
    const [fallback, setFallback] = useState('');
    const [upgradeUrl, setUpgradeUrl] = useState('');
    const [askDisc, setAskDisc] = useState(false);
    const refresh = useCallback(() => {
        api.get('/cloud/usage').then((r) => {
            setCloud(r || null);
            if (r && r.analysis)
                setAnalysis(r.analysis);
            setState(r && r.connected ? 'connected' : (r && r.analysis ? 'analyzed' : 'idle'));
        }).catch(() => setState('idle'));
    }, []);
    useEffect(() => { refresh(); }, [refresh]);
    const doAnalyze = () => {
        // Remember where we came from. A connected customer re-checking their
        // images must land back on their account panel, not in the signup
        // flow they completed weeks ago.
        const wasConnected = state === 'connected';
        setBusy(true);
        setMsg('');
        setState('analyzing');
        api.post('/cloud/analyze', {}).then((r) => {
            setBusy(false);
            if (r && r.success) {
                setAnalysis(r);
                if (!wasConnected) {
                    setEmail(r.email || '');
                }
                setState(wasConnected ? 'connected' : 'analyzed');
                if (wasConnected) {
                    setMsg(sprintf(/* translators: %1$s: percentage, %2$s: another part of this message */ __('Re-checked: %1$s%% smaller across %2$s images.', 'easy-optimizer'), r.pct, ((r.rows || []).length)));
                    setMsgColor('var(--eop-success)');
                }
            }
            else {
                // (2.6.1) Drop the previous result. Leaving it on screen put
                // "96% smaller across 4 images" directly above "we could not
                // find any images to measure" — two contradictory statements
                // about the same click, the stale one looking authoritative.
                setAnalysis(null);
                setState(wasConnected ? 'connected' : 'idle');
                setMsg((r && r.message) || __('The analysis could not be completed.', 'easy-optimizer'));
                setMsgColor('var(--eop-danger)');
            }
        }).catch(() => {
            setBusy(false);
            setAnalysis(null);
            setState(wasConnected ? 'connected' : 'idle');
            setMsg(__('Could not reach the service. Please try again.', 'easy-optimizer'));
            setMsgColor('var(--eop-danger)');
        });
    };
    // Start the 14-day no-card trial through the Freemius Checkout overlay.
    // No PHP SDK: checkout.min.js is enqueued on this page and exposes the
    // global FS. The overlay NEVER returns the licence key to the browser —
    // only ids and the buyer's email — so we cannot connect from here.
    // Freemius emails the key on trial start; the trialstarted screen shows
    // the paste box for it, which runs through the existing /cloud/connect.
    const doTrial = () => {
        openFreemiusCheckout({
            email: email,
            onComplete: (r) => {
                setShowKey(true);
                setMsg('');
                setState('trialstarted');
                // (2.9.0) Connect without the paste when the service can.
                claimTrial(r, (res) => {
                    if (res && res.measuring) {
                        setMsg(__('Measuring your current speed before Pro switches on (about a minute)…', 'easy-optimizer'));
                        setMsgColor(noteColor('info'));
                        return;
                    }
                    if (res && res.code === 'trial_used') {
                        setMsg(trialUsedNote());
                        setMsgColor(noteColor('info'));
                        return;
                    }
                    if (res && res.message && !res.retry) {
                        setMsg(res.message);
                        setMsgColor(noteColor('info'));
                    }
                });
            },
        });
    };
    const doConnect = () => {
        const k = (keyInput || '').trim();
        if (!k) {
            setMsg(__('Paste your license key first.', 'easy-optimizer'));
            setMsgColor(noteColor('error'));
            return;
        }
        // (2.7.4) Answer a mis-paste here, instantly, not after a slow round trip.
        if (!keyShapeOk(k)) {
            setMsg(KEY_SHAPE_MSG);
            setMsgColor(noteColor('error'));
            return;
        }
        setBusy(true);
        setMsg(__('Connecting…', 'easy-optimizer'));
        setMsgColor(noteColor('info'));
        api.post('/cloud/connect', { license_key: k }).then((r) => {
            if (r && r.success) {
                setMsg(__('Connected — loading your Cloud settings…', 'easy-optimizer'));
                setMsgColor(noteColor('ok'));
                applyServerSettings({ easyopt_img_opt: '1' });
                // (2.7.4) No fixed 1.2-second wait before the reload.
                window.location.reload();
                return;
            }
            setBusy(false);
            setMsg((r && r.message) || NO_SERVER_MSG);
            setMsgColor(noteColor('error'));
        });
    };
    // Lost keys are now recovered through the Freemius customer portal
    // (keyBox links to it), so the old /cloud/resend flow is gone.
    const doDisconnect = (reason) => {
        setAskDisc(false);
        setBusy(true);
        setMsg(__('Disconnecting…', 'easy-optimizer'));
        setMsgColor(noteColor('info'));
        api.post('/cloud/disconnect', { reason: reason || '' }).then((r) => {
            if (r && r.success) {
                window.location.reload();
                return;
            }
            setBusy(false);
            setMsg((r && r.message) || NO_SERVER_MSG);
            setMsgColor(noteColor('error'));
        });
    };
    // Freemius checkout is hosted, so the plugin cannot complete a purchase.
    // It opens the checkout window, then asks the server whether the webhook
    // has landed. Nothing about the plan is decided on this side — a client
    // that could talk itself into a paid plan would be a free upgrade for
    // anyone who can open devtools. (2.7.4) Shared with the Cloud tab, and it
    // now also finishes for a Freemius trial (same plan, trial ended).
    const doUpgrade = (plan) => {
        setBusy(true);
        startCloudUpgrade(plan, (text, kind) => { setMsg(text); setMsgColor(noteColor(kind)); }).then(() => setBusy(false));
    };
    const msgEl = msg
        ? React.createElement("p", { style: { margin: '10px 0 0', color: msgColor, fontSize: '13px' } }, msg, fallback ? React.createElement("a", { href: fallback, target: "_blank", rel: "noopener", style: { marginLeft: '8px' } }, __("Continue in your browser →", 'easy-optimizer')) : null, upgradeUrl ? React.createElement("a", { href: upgradeUrl, target: "_blank", rel: "noopener", style: { marginLeft: '8px', fontWeight: 600 } }, __("Upgrade to Pro →", 'easy-optimizer')) : null)
        : null;
    const keyLink = React.createElement("p", { style: { margin: '14px 0 0', fontSize: '13px' } }, React.createElement("a", { href: "#", onClick: (e) => { e.preventDefault(); setShowKey(!showKey); }, style: { color: '#50575e' } }, __("I already have a license key", 'easy-optimizer')));
    const keyBox = showKey && React.createElement("div", { style: { marginTop: '10px' } }, React.createElement("input", { type: "password", value: keyInput, placeholder: __("License key (starts with sk_)", 'easy-optimizer'), onChange: (e) => setKeyInput(e.target.value),
        // (2.7.4) Enter connects instead of submitting the surrounding settings form.
        onKeyDown: (e) => { if (e.key === 'Enter') {
            e.preventDefault();
            doConnect();
        } }, autoComplete: "new-password", style: { minWidth: '340px', fontFamily: 'monospace' } }), React.createElement("button", { type: "button", className: "button", style: { marginLeft: '8px' }, disabled: busy, onClick: doConnect }, busy ? __('Connecting…', 'easy-optimizer') : __('Connect', 'easy-optimizer')), React.createElement("p", { className: "description", style: { marginTop: '6px' } }, __("Lost your license key? ", 'easy-optimizer'), React.createElement("a", { href: (CFG() && CFG().recoverUrl) || 'https://customers.freemius.com/store/14517/password/recover', target: "_blank", rel: "noopener" }, __("Recover it from your account", 'easy-optimizer')), __(" \u2014 opens your account at FluxPress.", 'easy-optimizer')));
    // ── Connected ─────────────────────────────────────
    if (state === 'connected' && cloud) {
        const u = cloud.usage || {};
        const isTrial = cloud.plan === 'trial'; // unpaid: token signing, image cap
        // (2.7.4) Any trial, including a Freemius trial licence (paid mechanics),
        // for what the customer is TOLD; it used to read "Paid plan".
        const onTrial = onCloudTrial(cloud);
        const daysLeft = Number(u.trial_days_left || 0);
        const trialOver = u.reason === 'trial_expired';
        const cap = Number(u.image_cap || 0);
        const imgs = Number(u.images_used || 0);
        const used = Number(u.used_bytes || 0);
        const quota = Number(u.quota_bytes || 0);
        const bytePct = quota > 0 ? Math.min(100, Math.round(used / quota * 100)) : 0;
        const imgPct = cap > 0 ? Math.min(100, Math.round(imgs / cap * 100)) : 0;
        // (2.6.1) "No usage data yet" is NOT "delivery is paused".
        //
        // This was `Number(u.active || 0) === 0`, which cannot tell the two
        // apart. A freshly connected site has no usage payload at all — the
        // connect handler deletes the stale transient, and the panel then
        // loads over REST, where usage() bails on `!is_admin()` because a
        // REST request is not an admin page load. So `u` was empty, `u.active`
        // was undefined, and a working paid account was told its delivery had
        // stopped while its images were being served from the CDN perfectly
        // well. Only claim paused when the server has actually said so.
        const hasUsage = u && typeof u.active !== 'undefined';
        const inactive = hasUsage && Number(u.active) === 0;
        return React.createElement("div", { style: { display: "block" }, className: "eop-panel", id: "eop-panel-imgopt" }, React.createElement("h2", null, __("Smart Images: AVIF or WebP, sized for each screen", 'easy-optimizer')), React.createElement("div", { className: "eop-callout", style: { borderLeft: '3px solid ' + (inactive ? 'var(--eop-warning, #dba617)' : 'var(--eop-success, #0c9d57)') } }, React.createElement("p", { style: { margin: 0 } }, 
        // Honest headline: only claim "Live" when the server actually
        // says we are delivering. When it says inactive (revoked,
        // trial ended, over quota) the badge must read Paused, not a
        // green "✓ Live — Paid plan" over a site served from origin.
        inactive
            ? React.createElement("strong", null, __("Paused", 'easy-optimizer'))
            : React.createElement("strong", null, __("✓ Live", 'easy-optimizer')), " — ", inactive
            ? (onTrial ? (trialOver ? __('Trial ended', 'easy-optimizer') : __('Trial', 'easy-optimizer')) : __('Serving from your own server', 'easy-optimizer'))
            : (onTrial
                ? (trialOver ? __('Trial ended', 'easy-optimizer') : (daysLeft > 0 ? sprintf(/* translators: %s: number of days */ _n('Trial · %s day left', 'Trial · %s days left', daysLeft, 'easy-optimizer'), daysLeft) : __('Trial', 'easy-optimizer')))
                : __('Paid plan', 'easy-optimizer')), __(" · account ", 'easy-optimizer'), React.createElement("code", null, cloud.account), React.createElement("button", { type: "button", className: "button button-secondary", style: { marginLeft: '12px' }, disabled: busy, onClick: () => setAskDisc(true) }, __("Disconnect", 'easy-optimizer')), React.createElement(DisconnectModal, { open: askDisc, title: __("Disconnect Easy Optimizer Pro?", 'easy-optimizer'), message: __("Files load from your own server again, and the settings Pro switched on go back to how they were. Nothing breaks.", 'easy-optimizer'), onConfirm: doDisconnect, onCancel: () => setAskDisc(false) })), inactive && React.createElement("p", { style: { margin: '10px 0 0', fontSize: '13px' } }, React.createElement("strong", null, __("Serving from your own server right now. ", 'easy-optimizer')), u.reason === 'trial_expired'
            ? __("Your trial has ended. Easy Optimizer is still optimizing your images locally, for free — you are just not getting per-device sizes or edge delivery any more.", 'easy-optimizer')
            : u.reason === 'quota'
                ? __("You've used this month's allowance. Optimization resumes when the month resets — your site is working normally in the meantime.", 'easy-optimizer')
                : __("Delivery is paused. Your site is working normally, just unoptimized.", 'easy-optimizer')), 
        // Images is the number that means something to a site owner.
        // Bandwidth is shown second because almost nobody can
        // self-assess "1 GB of images".
        // What the free plan actually covers, stated up front. Without
        // this a new user sees "Live" plus a small number and
        // reasonably assumes their whole site is optimized.
        onTrial && React.createElement("p", { style: { margin: '12px 0 0', fontSize: '13px' } }, React.createElement("strong", null, __("Your trial: ", 'easy-optimizer')), trialLine(daysLeft, quota ? Math.round(quota / 1e9) : 0) + " ", __("Images beyond that load from your own server, exactly as before.", 'easy-optimizer')), isTrial && cap > 0 && React.createElement("div", { style: { marginTop: '14px' } }, React.createElement("div", { style: { fontSize: '13px', marginBottom: '4px' } }, React.createElement("strong", null, sprintf(/* translators: %1$s: images optimized this month, %2$s: monthly image limit */ _n('%1$s of %2$s image', '%1$s of %2$s images', Number(cap), 'easy-optimizer'), imgs, cap)), __(" optimized this month", 'easy-optimizer')), React.createElement("div", { style: { background: '#e2e4e7', borderRadius: '4px', height: '8px', overflow: 'hidden', maxWidth: '420px' } }, React.createElement("div", { style: { width: imgPct + '%', height: '100%', background: imgPct >= 90 ? '#d63638' : (imgPct >= 70 ? '#dba617' : '#0c9d57') } }))), 
        // Bandwidth is read from CDN logs and rolled up twice a day.
        // Showing "0 KB of 1 GB" before the first roll-up states a
        // number we do not have; say we are still measuring instead.
        quota > 0 && (used > 0 || !u.meter_stale)
            ? React.createElement("div", { style: { marginTop: '12px' } }, React.createElement("div", { style: { fontSize: '12px', color: '#50575e', marginBottom: '4px' } }, sprintf(/* translators: %1$s: bandwidth used, %2$s: monthly bandwidth limit */ __('%1$s of %2$s delivered this month', 'easy-optimizer'), fmtBytes(used), fmtBytes(quota))), React.createElement("div", { style: { background: '#e2e4e7', borderRadius: '4px', height: '6px', overflow: 'hidden', maxWidth: '420px' } }, React.createElement("div", { style: { width: bytePct + '%', height: '100%', background: bytePct >= 90 ? '#d63638' : (bytePct >= 70 ? '#dba617' : '#0c9d57') } })))
            : React.createElement("p", { style: { margin: '12px 0 0', fontSize: '12px', color: '#8c8f94' } }, __("Measuring bandwidth — the first figures appear within a day.", 'easy-optimizer')), 
        // A quiet, permanent line rather than a surprise at 70%, and
        // it names a concrete difference instead of just "upgrade".
        onTrial && React.createElement("div", { style: { marginTop: '16px', paddingTop: '14px', borderTop: '1px solid #e5e5e5' } }, React.createElement("p", { style: { margin: 0, fontSize: '13px' } }, (imgPct >= 70 || bytePct >= 70) ? React.createElement("strong", null, typeof u.days_left === 'number'
            ? (u.days_left === 0
                ? __("You are out of room for this month. ", 'easy-optimizer')
                : sprintf(/* translators: %s: number of days */ _n('About %s day left at your current rate. ', 'About %s days left at your current rate. ', u.days_left, 'easy-optimizer'), u.days_left))
            : __("You are running out of room. ", 'easy-optimizer')) : null, 
        // (2.7.4) A Freemius trial already has the paid allowance, so
        // "Paid removes the limits" was not true for it.
        isTrial ? React.createElement("strong", null, __("Paid removes the limits", 'easy-optimizer')) : React.createElement("strong", null, __("Keep Easy Optimizer Pro after your trial", 'easy-optimizer')), isTrial
            ? __(" — unlimited images and 10× the trial's bandwidth (100 GB a month on 1 site), so every page stays fully optimized as your traffic grows. From $49/year or $4.90/month, cancel anytime.", 'easy-optimizer')
            : __(" — upgrade the license you already have; your site, settings and key stay exactly the same. From $49/year or $4.90/month, cancel anytime.", 'easy-optimizer')), React.createElement("p", { style: { margin: '10px 0 0' } }, React.createElement("button", { type: "button", className: "button button-primary", disabled: busy, onClick: () => doUpgrade('single') }, __("Upgrade", 'easy-optimizer')), React.createElement("a", { href: (u.pricing_url || 'https://fluxpress.io/') + "?utm_source=plugin&utm_medium=cloud_panel", target: "_blank", rel: "noopener", style: { marginLeft: '12px', fontSize: '13px' } }, __("Compare plans →", 'easy-optimizer')))), 
        // A customer who bought on the website must be able to paste
        // their key HERE. Requiring them to disconnect first means
        // deliberately breaking a working site in order to upgrade it.
        isTrial && React.createElement("div", { style: { marginTop: '12px' } }, keyLink, keyBox), 
        // (2.6.1) NO RE-CHECK ON A CONNECTED ACCOUNT, free or paid.
        //
        // The analyzer measures the homepage only — it exists to earn
        // the email during signup, where a six-image sample is exactly
        // the right promise. Offering it after connection framed a
        // spot-check as a site measurement, which is wrong on paid
        // (the whole site is optimized, so one page proves nothing)
        // and merely redundant on free (the images bar above already
        // states coverage against the cap).
        //
        // doAnalyze() and /cloud/analyze are untouched and still drive
        // the signup funnel; this only stops rendering the entry point
        // in the connected state.
        u.meter_stale && used > 0 ? React.createElement("p", { style: { margin: '10px 0 0', fontSize: '12px', color: '#8c8f94' } }, __("Usage figures are catching up and may be a few hours behind.", 'easy-optimizer')) : null, msg ? React.createElement("p", { style: { margin: '12px 0 0', fontSize: '13px', color: msgColor } }, msg) : null), React.createElement(CloudSettings, { settings: settings, onChange: onChange, isFree: isTrial }));
    }
    // ── Trial started → paste the key Freemius just emailed ──
    if (state === 'trialstarted') {
        return React.createElement("div", { style: { display: "block" }, className: "eop-panel", id: "eop-panel-imgopt" }, React.createElement("h2", null, __("Smart Images: AVIF or WebP, sized for each screen", 'easy-optimizer')), React.createElement("div", { className: "eop-callout", style: { borderLeft: '3px solid var(--eop-success, #0c9d57)' } }, React.createElement("h3", { style: { marginTop: 0 } }, __("🎉 Your 14-day free trial has started", 'easy-optimizer')), React.createElement("p", { style: { margin: '4px 0 0', fontSize: '13px' } }, sprintf(/* translators: %s: another part of this message */ __('We\'ve emailed your license key%s. Paste it below to switch on edge delivery — everything else is already set up.', 'easy-optimizer'), (email ? " to " + email : ""))), keyBox, msgEl));
    }
    // ── Analyzing ─────────────────────────────────────
    if (state === 'analyzing') {
        return React.createElement("div", { style: { display: "block" }, className: "eop-panel", id: "eop-panel-imgopt" }, React.createElement("h2", null, __("Smart Images: AVIF or WebP, sized for each screen", 'easy-optimizer')), React.createElement("div", { className: "eop-callout" }, React.createElement("p", null, React.createElement("strong", null, __("Measuring your images…", 'easy-optimizer'))), React.createElement("p", { className: "description" }, __("Reading your homepage, then compressing a sample through Easy Optimizer Pro to compare real file sizes. Usually about five seconds.", 'easy-optimizer'))));
    }
    // ── Analyzed → the ask ────────────────────────────
    // (2.6.1) Analyzed, but the before/after preview could not be measured
    // (locked-down origin, CDN still warming). DO NOT dead-end the user — the
    // images are signed and connecting works. Show the offer with an honest
    // note and no fabricated number.
    if (state === 'analyzed' && analysis && analysis.measured === false) {
        return React.createElement("div", { style: { display: "block" }, className: "eop-panel", id: "eop-panel-imgopt" }, React.createElement("h2", null, __("Smart Images: AVIF or WebP, sized for each screen", 'easy-optimizer')), React.createElement("div", { className: "eop-callout", style: { borderLeft: '3px solid var(--eop-accent, #2271b1)' } }, React.createElement("h3", { style: { marginTop: 0 } }, __("Your images are ready to optimize", 'easy-optimizer')), React.createElement("p", { style: { margin: '4px 0 0', fontSize: '13px', color: '#8a6d1a', background: '#fcf3d7', borderLeft: '3px solid #dba617', padding: '6px 10px', borderRadius: '3px' } }, analysis.note || __("We could not measure a before/after preview from this server, but connecting will start optimizing your images.", 'easy-optimizer')), React.createElement("p", { className: "description", style: { marginTop: '12px' } }, sprintf(/* translators: %s: another part of this message */ __('%s Setup is one click; there is nothing to configure afterwards.', 'easy-optimizer'), trialLine(analysis.trial_days, analysis.trial_quota_gb))), React.createElement("p", { style: { marginTop: '12px' } }, React.createElement("button", { type: "button", className: "button button-primary", onClick: doTrial }, __("Try It Free — no card", 'easy-optimizer'))), React.createElement("p", { style: { margin: '10px 0 0', fontSize: '13px' } }, React.createElement("a", { href: "#", onClick: (e) => { e.preventDefault(); doAnalyze(); } }, busy ? __('Trying again…', 'easy-optimizer') : __('Try the preview again', 'easy-optimizer'))), msgEl, keyLink, keyBox));
    }
    if (state === 'analyzed' && analysis && analysis.rows && analysis.rows.length) {
        const rows = analysis.rows.slice(0, 4);
        return React.createElement("div", { style: { display: "block" }, className: "eop-panel", id: "eop-panel-imgopt" }, React.createElement("h2", null, __("Smart Images: AVIF or WebP, sized for each screen", 'easy-optimizer')), React.createElement("div", { className: "eop-af" }, React.createElement("div", { className: "eop-af__proof" }, React.createElement("div", { className: "eop-af__stat" }, React.createElement("span", { className: "eop-af__pct" }, analysis.pct + "%"), React.createElement("span", { className: "eop-af__pctlabel" }, __("smaller, homepage-wide", 'easy-optimizer'))), React.createElement("p", { className: "eop-af__bytes" }, React.createElement("s", null, fmtBytes(analysis.before)), " \u2192 ", React.createElement("strong", null, fmtBytes(analysis.after)), __(" \u00b7 measured on your own images just now, not an estimate.", 'easy-optimizer')), React.createElement("p", { className: "eop-af__sample" }, __("A sample of your ", 'easy-optimizer'), React.createElement("strong", null, "homepage"), __(" \u2014 every page is optimized the same way once connected.", 'easy-optimizer')), React.createElement("table", { className: "eop-af__tbl" }, React.createElement("thead", null, React.createElement("tr", null, React.createElement("th", null, __("Image", 'easy-optimizer')), React.createElement("th", null, __("Now", 'easy-optimizer')), React.createElement("th", null, __("After", 'easy-optimizer')), React.createElement("th", null, __("Saved", 'easy-optimizer')))), React.createElement("tbody", null, rows.map((r, i) => React.createElement("tr", { key: i }, React.createElement("td", null, React.createElement("code", null, r.name)), React.createElement("td", null, fmtBytes(r.before)), React.createElement("td", { className: "eop-af__after" }, fmtBytes(r.after)), React.createElement("td", null, React.createElement("strong", { className: "eop-af__saved" }, r.pct + "%")))))), React.createElement("p", { className: "eop-af__reanalyze" }, React.createElement("a", { href: "#", onClick: (e) => { e.preventDefault(); doAnalyze(); } }, busy ? __('Re-analyzing\u2026', 'easy-optimizer') : __('Re-analyze', 'easy-optimizer'))), (function () {
            const sk = analysis.skipped_local || {};
            const label = { svg: __('SVG logos', 'easy-optimizer'), gif: __('GIFs', 'easy-optimizer'), noext: __('unrecognised files', 'easy-optimizer'), foreign: __('images on other domains', 'easy-optimizer'), encoded: __('filenames with spaces or symbols', 'easy-optimizer') };
            const parts = Object.keys(sk).filter((k) => sk[k] > 0).map((k) => sk[k] + ' ' + (label[k] || k));
            if (!parts.length) {
                return null;
            }
            return React.createElement("p", { className: "eop-af__skip" }, sprintf(/* translators: %s: another part of this message */ __('Skipped here: %s — these keep loading from your own server.', 'easy-optimizer'), parts.join(', ')));
        })(), keyLink, keyBox, msgEl), React.createElement("div", { className: "eop-af__offer" }, React.createElement("div", { className: "eop-af__eyebrow" }, __("14-day free trial", 'easy-optimizer')), React.createElement("div", { className: "eop-af__head" }, __("Keep every image this light \u2014 everywhere.", 'easy-optimizer')), React.createElement("ul", { className: "eop-af__checks" }, React.createElement("li", null, __("No card needed. Start free.", 'easy-optimizer')), React.createElement("li", null, __("Unlimited images, sized for each screen", 'easy-optimizer')), React.createElement("li", null, __("Your site keeps working when it ends", 'easy-optimizer'))), React.createElement("button", { type: "button", className: "eop-btn eop-btn--solid eop-btn--lg eop-btn--block eop-af__cta", onClick: doTrial }, __("Start free trial", 'easy-optimizer')), React.createElement("p", { className: "eop-af__terms" }, __("By continuing you agree to the ", 'easy-optimizer'), React.createElement("a", { href: "https://fluxpress.io/terms", target: "_blank", rel: "noopener" }, __("Terms", 'easy-optimizer')), " and ", React.createElement("a", { href: "https://fluxpress.io/privacy", target: "_blank", rel: "noopener" }, __("Privacy", 'easy-optimizer')), "."))));
    }
    // Idle -> the offer
    return React.createElement("div", { style: { display: "block" }, className: "eop-panel", id: "eop-panel-imgopt" }, React.createElement("h2", null, __("Smart Images: AVIF or WebP, sized for each screen", 'easy-optimizer')), React.createElement("div", { className: "eop-callout" }, React.createElement("h3", { style: { marginTop: 0 } }, __("Next-gen images from 119 edges \u2014 without touching your server", 'easy-optimizer')), React.createElement("div", { className: "eop-tiles" }, React.createElement("div", { className: "eop-tile" }, React.createElement("div", { className: "eop-tile__ic" }, React.createElement("svg", { width: "20", height: "20", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: "2", strokeLinecap: "round", strokeLinejoin: "round" }, React.createElement("rect", { x: 3, y: 3, width: 18, height: 18, rx: 2 }), React.createElement("circle", { cx: 9, cy: 9, r: 2 }), React.createElement("path", { d: "m21 15-5-5L5 21" }))), React.createElement("h5", null, __("AVIF + WebP", 'easy-optimizer')), React.createElement("p", null, __("The right format per browser, automatically. No queues, no credits.", 'easy-optimizer'))), React.createElement("div", { className: "eop-tile" }, React.createElement("div", { className: "eop-tile__ic" }, React.createElement("svg", { width: "20", height: "20", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: "2", strokeLinecap: "round", strokeLinejoin: "round" }, React.createElement("polygon", { points: "13 2 3 14 12 14 11 22 21 10 12 10 13 2" }))), React.createElement("h5", null, __("Zero server load", 'easy-optimizer')), React.createElement("p", null, __("No extra copies on disk, no CPU burn. Your originals are never touched.", 'easy-optimizer'))), React.createElement("div", { className: "eop-tile" }, React.createElement("div", { className: "eop-tile__ic" }, React.createElement("svg", { width: "20", height: "20", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: "2", strokeLinecap: "round", strokeLinejoin: "round" }, React.createElement("circle", { cx: 12, cy: 12, r: 10 }), React.createElement("path", { d: "M2 12h20M12 2a15 15 0 0 1 0 20 15 15 0 0 1 0-20" }))), React.createElement("h5", null, __("Exact edge sizes", 'easy-optimizer')), React.createElement("p", null, __("Every device downloads the pixels it renders \u2014 faster LCP, better Core Web Vitals.", 'easy-optimizer')))), React.createElement("div", { className: "eop-scan-row" }, React.createElement("button", { type: "button", className: "eop-btn eop-btn--solid eop-btn--lg", disabled: busy, onClick: doAnalyze }, __("Analyze my images", 'easy-optimizer')), React.createElement("span", { className: "eop-scan-note" }, __("No account, no email \u2014 about five seconds", 'easy-optimizer'))), msgEl, keyLink, keyBox));
}
// Transform settings, shown only once connected. Nothing is removed —
// these are the same controls the legacy panel exposes, behind a
// disclosure so they are not pre-sale noise.
function CloudSettings({ settings, onChange, isFree }) {
    const [open, setOpen] = useState(false);
    // (2.6.1) Uses the shared eop-collapsible markup and the chevron Icon,
    // matching every other disclosure in the panel. It was a bare <a> with
    // literal ▾/▸ characters, which rendered at a different size and weight
    // to the real toggles and did not pick up their focus or hover styling.
    //
    // Not the <Collapsible> component itself: the body here must stay mounted
    // and hidden rather than unmounted, so the settings fields keep their
    // state — and their pending unsaved changes — while the section is shut.
    return React.createElement("div", { className: `eop-collapsible ${open ? 'eop-collapsible--open' : ''}`, style: { marginTop: '18px' } }, React.createElement("button", { type: "button", className: "eop-collapsible__toggle", "aria-expanded": open ? 'true' : 'false', onClick: () => setOpen(!open) }, React.createElement(Icon, { id: open ? 'chev-down' : 'chev-right', cls: "eop-icon eop-icon--xs" }), React.createElement("span", null, __("Advanced settings", 'easy-optimizer'))), React.createElement("div", { className: "eop-collapsible__body", style: !open ? { display: 'none' } : { marginTop: '12px' } }, 
    // Image-only settings. The CSS/JS/fonts (static-asset) toggle lives
    // on the Cloud Optimization tab — this tab is images only.
    React.createElement(SelectField, { name: "easyopt_fluxcdn_format", label: __("Image format", 'easy-optimizer'), settings: settings, onChange: onChange, options: [
            { value: 'auto', label: __('Auto (recommended) — AVIF, then WebP, then original, per browser', 'easy-optimizer') },
            { value: 'webp', label: __('Always WebP', 'easy-optimizer') },
            { value: 'avif', label: __('Always AVIF (large images fall back to WebP)', 'easy-optimizer') },
        ] }), React.createElement(SelectField, { name: "easyopt_fluxcdn_quality", label: __("Quality", 'easy-optimizer'), settings: settings, onChange: onChange, options: [
            { value: '0', label: __('Smart (recommended) — best quality per browser and format', 'easy-optimizer') },
            { value: '85', label: __('85 — highest', 'easy-optimizer') },
            { value: '80', label: '80' },
            { value: '75', label: '75' },
            { value: '70', label: '70' },
            { value: '60', label: __('60 — smallest files', 'easy-optimizer') },
        ] }), React.createElement("div", { className: "easyopt-row" }, React.createElement("label", { htmlFor: "easyopt_fluxcdn_max_width" }, __("Max image width (px)", 'easy-optimizer')), React.createElement("input", { type: "number", id: "easyopt_fluxcdn_max_width", name: "easyopt_fluxcdn_max_width", min: 0, max: 4096, step: 1, value: settings.easyopt_fluxcdn_max_width === '' ? 2560 : Number(settings.easyopt_fluxcdn_max_width), onChange: (e) => onChange('easyopt_fluxcdn_max_width', e.target.value), style: { width: '90px' } })), React.createElement("p", { className: "description" }, __("Shrinks oversized images when delivered; never enlarges. 2560 matches WordPress's big-image limit. 0 turns it off.", 'easy-optimizer')), React.createElement(Check, { name: "easyopt_fluxcdn_srcset_resize", label: __("Exact srcset sizes", 'easy-optimizer'), bold: true, settings: settings, onChange: onChange, desc: __("Resizes each srcset size to its exact width, so every device downloads only the pixels it shows.", 'easy-optimizer') }), React.createElement(Check, { name: "easyopt_fluxcdn_error_fallback", label: __("Fallback to original on error", 'easy-optimizer'), bold: true, settings: settings, onChange: onChange, desc: __("If an optimized image fails to load, the browser shows the original instead, so images don't appear broken.", 'easy-optimizer') }), React.createElement("div", { className: "eop-chipgrid" }, React.createElement(ChipList, { name: "easyopt_image_exclude", title: __("Exclude from CDN", 'easy-optimizer'), example: ".no-cdn", help: __("Class names or file paths to skip.", 'easy-optimizer'), settings: settings, onChange: onChange })), CFG().isElementor && React.createElement("div", { style: { marginTop: '14px' } }, React.createElement(Check, { name: "easyopt_elementor_bg_cdn", label: __("Rewrite Elementor Background Images", 'easy-optimizer'), bold: true, settings: settings, onChange: onChange, desc: __("Also serves Elementor background images through the CDN.", 'easy-optimizer') }))));
}
function BloatPanel({ settings, onChange }) {
    const front = [
        ['emojis', __('Disable emojis', 'easy-optimizer'), __('Stops loading WordPress\'s emoji script. Emojis still show.', 'easy-optimizer')],
        ['embeds', __('Disable embeds', 'easy-optimizer'), __('Removes post-embed code. YouTube embeds still work.', 'easy-optimizer')],
        ['jquery_migrate', __('Remove jQuery Migrate', 'easy-optimizer'), __('Removes jQuery Migrate (only old themes need it).', 'easy-optimizer')],
        ['dashicons', __('Disable Dashicons (front end)', 'easy-optimizer'), __('Removes WordPress admin icons for logged-out visitors.', 'easy-optimizer')],
        ['block_css', __('Disable block library CSS', 'easy-optimizer'), __('Removes WordPress and WooCommerce block styles. Leave off if you build pages with blocks.', 'easy-optimizer')],
        ['wc_cart_fragments', __('Disable WooCommerce cart fragments', 'easy-optimizer'), __('Removes mini-cart refresh; cached pages may show wrong counts.', 'easy-optimizer')],
        ['rsd_wlw', __('Remove RSD and WLW links', 'easy-optimizer'), __('Removes old blog-editor links from your page code (most sites don\'t need them).', 'easy-optimizer')],
        ['shortlinks', __('Remove shortlinks', 'easy-optimizer'), __('Removes the hidden ?p= shortlink tag from page code.', 'easy-optimizer')],
        ['self_pingbacks', __('Disable self-pingbacks', 'easy-optimizer'), __('Stops your site sending pingbacks to itself.', 'easy-optimizer')],
        ['rss_feeds', __('Disable RSS feeds', 'easy-optimizer'), __('Turns off /feed/ pages (they show 404).', 'easy-optimizer'), __('Breaks podcast plugins and RSS readers.', 'easy-optimizer')],
    ];
    const security = [
        ['xmlrpc', __('Disable XML-RPC', 'easy-optimizer'), __('Turns off XML-RPC (used by some apps) and pingbacks.', 'easy-optimizer')],
        ['wp_version', __('Hide WordPress version', 'easy-optimizer'), __('Hides your WordPress version in page code.', 'easy-optimizer')],
        ['app_passwords', __('Disable Application Passwords', 'easy-optimizer'), __('Turns off app passwords; apps using them stop.', 'easy-optimizer')],
        ['rest_api_logged_out', __('Limit REST API to logged-in users', 'easy-optimizer'), __('Blocks the REST API for logged-out visitors.', 'easy-optimizer'), __('Popular forms and WooCommerce checkout keep working; others may break.', 'easy-optimizer')],
    ];
    const rows = (list) => list.map(([key, label, desc, caution]) => React.createElement(Check, { key: key, name: `easyopt_bloat_${key}`, label: label, bold: true, desc: desc, caution: caution, settings: settings, onChange: onChange }));
    return (React.createElement(CardPage, { id: "cleanup" }, React.createElement(Card, { title: __("Visitor-side extras", 'easy-optimizer') }, rows(front)), React.createElement(Card, { title: __("Security tweaks", 'easy-optimizer') }, rows(security))));
}
// ═══════════════════════════════════════════════════
//  CLOUDFLARE PANEL
// ═══════════════════════════════════════════════════
function CloudflarePanel({ settings, onChange }) {
    const on = Number(settings.easyopt_cf_enabled) === 1;
    const cdnOn = Number(settings.easyopt_cdn_custom) === 1;
    const fluxAssets = Number(settings.easyopt_cloud_assets) === 1;
    const [cdnH, setCdnH] = useState((CFG().cdnHealth || {}).custom || null);
    const [cdnBusy, setCdnBusy] = useState(false);
    const checkCdn = () => {
        setCdnBusy(true);
        api.post('/cdn/check', {}).then((r) => { setCdnH((r && r.custom) || null); setCdnBusy(false); }).catch(() => setCdnBusy(false));
    };
    const [msg, setMsg] = useState('');
    const [msgColor, setMsgColor] = useState('');
    const doTest = () => {
        setMsg(__('Testing…', 'easy-optimizer'));
        setMsgColor('');
        api.post('/cloudflare/test', { token: settings.easyopt_cf_api_token || '', zone_id: settings.easyopt_cf_zone_id || '' }).then((r) => {
            setMsg(r?.message || (r?.success ? 'OK' : __('Connection failed', 'easy-optimizer')));
            setMsgColor(r?.success ? 'var(--eop-success)' : 'var(--eop-danger)');
        });
    };
    const doPurge = () => {
        if (!confirm(__('Purge entire Cloudflare cache?', 'easy-optimizer')))
            return;
        setMsg(__('Purging…', 'easy-optimizer'));
        api.post('/cloudflare/purge').then((r) => { setMsg(r?.message || __('Done', 'easy-optimizer')); setMsgColor(r?.success ? 'var(--eop-success)' : 'var(--eop-danger)'); });
    };
    // (2.9.0) Easy Optimizer CDN first: the Cloud's CSS/JS/fonts delivery.
    // Without Pro it is a locked card that opens the Pro popup.
    const entitled = !!(CFG().cloudCss || {}).entitled;
    const eoCdnDesc = __("Your CSS, JavaScript, fonts and images load from CDN locations close to each visitor. One switch: no DNS change, no CDN account, works with Cloudflare.", 'easy-optimizer');
    const eoCdnBadges = React.createElement(React.Fragment, null, React.createElement("span", { className: "eop-seg__tag eop-protag" }, __("Pro", 'easy-optimizer')), React.createElement("span", { className: "eop-reco" }, __("Recommended", 'easy-optimizer')));
    const eoCdn = entitled
        ? React.createElement(MasterCard, { name: "easyopt_cloud_assets", title: __("Easy Optimizer CDN", 'easy-optimizer'), badge: eoCdnBadges, desc: eoCdnDesc, settings: settings, onChange: onChange })
        : React.createElement("section", { className: "eop-set eop-set--pro" }, React.createElement("div", { className: "eop-set__master" }, React.createElement("button", { type: "button", className: "eop-lockswitch", "aria-label": __("Easy Optimizer CDN (Pro)", 'easy-optimizer'), onClick: () => openPro('cdn') }, React.createElement(Icon, { id: "lock", cls: "eop-icon" })), React.createElement("div", { className: "eop-set__head" }, React.createElement("h2", { className: "eop-set__title" }, __("Easy Optimizer CDN", 'easy-optimizer'), eoCdnBadges), React.createElement("p", { className: "eop-set__desc" }, eoCdnDesc))), React.createElement("div", { className: "eop-set__rows eop-set__rows--under" }, React.createElement("div", { className: "eop-compare" }, React.createElement("div", { className: "eop-compare__col" }, React.createElement("div", { className: "eop-compare__hd" }, __("Your own CDN", 'easy-optimizer')), React.createElement("ul", null, React.createElement("li", null, React.createElement(Icon, { id: "x", cls: "eop-icon" }), __("Sign up, create a pull zone, paste a URL", 'easy-optimizer')), React.createElement("li", null, React.createElement(Icon, { id: "x", cls: "eop-icon" }), __("Fonts and icons break until you fix CORS", 'easy-optimizer')), React.createElement("li", null, React.createElement(Icon, { id: "x", cls: "eop-icon" }), __("The same big image for every screen", 'easy-optimizer')))), React.createElement("div", { className: "eop-compare__col eop-compare__col--pro" }, React.createElement("div", { className: "eop-compare__hd" }, __("Easy Optimizer CDN", 'easy-optimizer')), React.createElement("ul", null, React.createElement("li", null, React.createElement(Icon, { id: "check", cls: "eop-icon" }), __("One switch, nothing to set up", 'easy-optimizer')), React.createElement("li", null, React.createElement(Icon, { id: "check", cls: "eop-icon" }), __("Fonts and icons just work", 'easy-optimizer')), React.createElement("li", null, React.createElement(Icon, { id: "check", cls: "eop-icon" }), __("Images resized per screen, AVIF or WebP", 'easy-optimizer'))))), React.createElement("div", { className: "eop-compare__cta" }, React.createElement("button", { type: "button", className: "eop-btn eop-btn--solid", onClick: () => openPro('cdn') }, __("Turn on with a free trial", 'easy-optimizer')), React.createElement("span", { className: "eop-scan-note" }, __("14 days free · No card · Nothing breaks when it ends", 'easy-optimizer')))));
    return (React.createElement(CardPage, { id: "purge-cdn" }, eoCdn, React.createElement(MasterCard, { name: "easyopt_cf_enabled", title: __("Cloudflare", 'easy-optimizer'), desc: __("When you clear Easy Optimizer's cache, Cloudflare's copy is cleared too.", 'easy-optimizer'), settings: settings, onChange: onChange }, React.createElement("div", { className: "easyopt-row" }, React.createElement("label", { htmlFor: "easyopt_cf_api_token" }, __("API Token", 'easy-optimizer')), React.createElement(SecretInput, { name: "easyopt_cf_api_token", settings: settings, onChange: onChange, style: { fontFamily: 'monospace' } })), React.createElement("div", { className: "easyopt-row" }, React.createElement("label", { htmlFor: "easyopt_cf_zone_id" }, __("Zone ID", 'easy-optimizer')), React.createElement("input", { type: "text", id: "easyopt_cf_zone_id", name: "easyopt_cf_zone_id", value: settings.easyopt_cf_zone_id || '', onChange: (e) => onChange('easyopt_cf_zone_id', e.target.value), style: { fontFamily: 'monospace' } })), React.createElement(SelectField, { name: "easyopt_cf_purge_strategy", label: __("Purge Strategy", 'easy-optimizer'), settings: settings, onChange: onChange, options: [{ value: 'host', label: __('By cache tag (Enterprise only) — others purge everything', 'easy-optimizer') }, { value: 'everything', label: __('Purge everything (all plans)', 'easy-optimizer') }] }), React.createElement(CardActions, null, React.createElement("button", { type: "button", className: "button button-secondary", onClick: doTest }, __("Test Connection", 'easy-optimizer')), React.createElement("button", { type: "button", className: "button button-secondary", onClick: doPurge }, __("Purge Cloudflare Now", 'easy-optimizer')), msg && React.createElement("span", { style: { color: msgColor, fontSize: '13px' } }, msg)), React.createElement(Collapsible, { title: __("How to get your API Token & Zone ID", 'easy-optimizer') }, React.createElement("div", { style: { lineHeight: '1.7', fontSize: '13px' } }, React.createElement("strong", null, __("API Token", 'easy-optimizer')), React.createElement("ol", { style: { margin: '6px 0 14px', paddingLeft: '20px' } }, React.createElement("li", null, __("Log in to your ", 'easy-optimizer'), React.createElement("a", { href: "https://dash.cloudflare.com/profile/api-tokens", target: "_blank", rel: "noopener" }, __("Cloudflare dashboard \u2192 My Profile \u2192 API Tokens", 'easy-optimizer'))), React.createElement("li", null, __("Click ", 'easy-optimizer'), React.createElement("strong", null, __("Create Token", 'easy-optimizer'))), React.createElement("li", null, __("Choose ", 'easy-optimizer'), React.createElement("em", null, __("Create Custom Token", 'easy-optimizer')), __(" and give it only the ", 'easy-optimizer'), React.createElement("strong", null, __("Zone \u2192 Cache Purge \u2192 Purge", 'easy-optimizer')), " permission"), React.createElement("li", null, __("Set zone resources to ", 'easy-optimizer'), React.createElement("strong", null, __("Include \u2192 Specific zone \u2192 your domain", 'easy-optimizer'))), React.createElement("li", null, __("Click ", 'easy-optimizer'), React.createElement("strong", null, __("Continue to summary \u2192 Create Token", 'easy-optimizer'))), React.createElement("li", null, __("Copy the token — it's shown only once", 'easy-optimizer'))), React.createElement("strong", null, __("Zone ID", 'easy-optimizer')), React.createElement("ol", { style: { margin: '6px 0 0', paddingLeft: '20px' } }, React.createElement("li", null, __("Go to your ", 'easy-optimizer'), React.createElement("a", { href: "https://dash.cloudflare.com/", target: "_blank", rel: "noopener" }, __("Cloudflare dashboard", 'easy-optimizer')), __(" \u2192 select your site", 'easy-optimizer')), React.createElement("li", null, __("On the ", 'easy-optimizer'), React.createElement("strong", null, __("Overview", 'easy-optimizer')), __(" page, look in the right-hand column", 'easy-optimizer')), React.createElement("li", null, __("Your ", 'easy-optimizer'), React.createElement("strong", null, __("Zone ID", 'easy-optimizer')), __(" is in the ", 'easy-optimizer'), React.createElement("strong", null, __("API", 'easy-optimizer')), " section"), React.createElement("li", null, __("Click to copy it", 'easy-optimizer')))))), React.createElement(MasterCard, { name: "easyopt_cdn_custom", title: __("Use my CDN", 'easy-optimizer'), desc: __("Load your theme, plugin and media files from a CDN you already use (BunnyCDN, KeyCDN, CloudFront or any pull zone). Not needed with Cloudflare.", 'easy-optimizer'), settings: settings, onChange: onChange }, fluxAssets && React.createElement(DepWarning, { message: __("Easy Optimizer Pro is delivering your CSS, JS and fonts, so this is not used until that is turned off.", 'easy-optimizer') }), React.createElement("div", { className: "easyopt-row" }, React.createElement("label", { htmlFor: "easyopt_cdn_custom_url" }, __("CDN URL", 'easy-optimizer')), React.createElement("input", { type: "url", id: "easyopt_cdn_custom_url", name: "easyopt_cdn_custom_url", placeholder: "https://cdn.example.com", value: settings.easyopt_cdn_custom_url || '', onChange: (e) => onChange('easyopt_cdn_custom_url', e.target.value), style: { fontFamily: 'monospace' } }), React.createElement("p", { className: "description" }, __("Your CSS, JavaScript, fonts, images and videos (from /wp-content/ and /wp-includes/) load from this address. Set your CDN's origin to this site's URL. Logged-in users still load files from your server.", 'easy-optimizer'))), React.createElement(CardActions, null, React.createElement("button", { type: "button", className: "button button-secondary", disabled: cdnBusy, onClick: checkCdn }, cdnBusy ? __('Checking…', 'easy-optimizer') : __('Check now', 'easy-optimizer')), React.createElement("span", { style: { fontSize: '13px', color: !cdnH ? 'inherit' : (!cdnH.ok ? 'var(--eop-danger)' : (cdnH.cors === false ? 'var(--eop-warning, #b26200)' : 'var(--eop-success)')) } }, !cdnH
        ? __('Not checked yet. Saving the address checks it.', 'easy-optimizer')
        : !cdnH.ok
            ? sprintf(/* translators: %s: another part of this message */ __('Not reachable (%s). Files load from your server until it answers; checked every 15 minutes.', 'easy-optimizer'), (cdnH.error || __('no answer', 'easy-optimizer')))
            : cdnH.cors === false
                ? __('Your CDN works, but it sends no CORS header, so fonts and stylesheets keep loading from your server. Turn on Access-Control-Allow-Origin at your CDN, then check again.', 'easy-optimizer')
                : sprintf(/* translators: %s: another part of this message */ __('Reachable ✓ — checked %s.', 'easy-optimizer'), eopAgo(Date.now() / 1000 - cdnH.checked)))), React.createElement("div", { className: "eop-chipgrid" }, React.createElement(ChipList, { name: "easyopt_cdn_custom_exclude", title: __("Exclude files", 'easy-optimizer'), example: "/plugins/some-plugin/", help: __("Parts of file URLs to keep on your server.", 'easy-optimizer'), settings: settings, onChange: onChange }))), React.createElement(ServerCachesCard, null)));
}
// Detected server caches, on the page about what gets told when the cache is
// cleared. The Dashboard keeps its own copy of this card.
function ServerCachesCard() {
    const [stats, setStats] = useState(__eopStatsCache || CFG().stats || null);
    useEffect(() => {
        api.get('/dashboard-stats').then((r) => {
            if (r) {
                __eopStatsCache = r;
                setStats(r);
            }
        });
    }, []);
    const layers = (stats && stats.server_cache && stats.server_cache.layers) || [];
    if (!layers.length)
        return null;
    return React.createElement(Card, { title: __("Detected server caches", 'easy-optimizer'), desc: __("These server caches are cleared automatically when you clear all cache. Saving a post clears only the pages that changed.", 'easy-optimizer') }, React.createElement("div", { className: "eop-set__chips" }, layers.map((l) => (React.createElement("span", { key: l.key, className: "eop-set__chip" }, React.createElement("span", { className: "eop-set__chip-dot" }), l.label)))));
}
// ═══════════════════════════════════════════════════
//  DATABASE — CLEANUP sub-tab
// ═══════════════════════════════════════════════════
function DbCleanupSubPanel({ settings, onChange }) {
    const [cleaning, setCleaning] = useState(false);
    const [cleanMsg, setCleanMsg] = useState('');
    const [snapshots, setSnapshots] = useState([]);
    const [retention, setRetention] = useState(14);
    const tasks = CFG().dbTasks || {};
    const [counts, setCounts] = useState(null);
    const [countsLoading, setCountsLoading] = useState(false);
    // Fetch counts via REST (async, not blocking render)
    useEffect(() => {
        setCountsLoading(true);
        api.get('/database/counts').then((c) => {
            if (c)
                setCounts(c);
        }).finally(() => setCountsLoading(false));
    }, []);
    const loadSnaps = useCallback(() => {
        api.get('/database/snapshots').then((r) => {
            if (r?.snapshots)
                setSnapshots(r.snapshots);
            if (r?.retention)
                setRetention(r.retention);
        });
    }, []);
    useEffect(() => { loadSnaps(); }, []);
    const runCleanup = useCallback(async () => {
        setCleaning(true);
        setCleanMsg(__('Starting…', 'easy-optimizer'));
        const sid = Date.now().toString();
        let total = 0;
        let safety = 200;
        while (safety-- > 0) {
            try {
                const r = await api.post('/database/run', { task: 'all', session_id: sid });
                if (r?.counts)
                    setCounts(r.counts);
                const rep = r?.report || {};
                Object.keys(rep).forEach(k => { total += parseInt(rep[k], 10) || 0; });
                setCleanMsg(sprintf(/* translators: %s: number of items */ _n('Running… %s item deleted so far.', 'Running… %s items deleted so far.', Number(total), 'easy-optimizer'), total));
                if (r?.done) {
                    setCleanMsg(sprintf(/* translators: %s: number of items */ _n('Done. %s item deleted.', 'Done. %s items deleted.', Number(total), 'easy-optimizer'), total));
                    setCleaning(false);
                    loadSnaps();
                    return;
                }
            }
            catch {
                setCleanMsg(__('Connection lost. Run it again.', 'easy-optimizer'));
                setCleaning(false);
                return;
            }
            await new Promise(r => setTimeout(r, 100));
        }
        setCleaning(false);
    }, []);
    const deleteSnap = (basename) => {
        if (!confirm(__('Delete this snapshot permanently?', 'easy-optimizer')))
            return;
        api.post('/database/snapshot-delete', { basename }).then(() => loadSnaps());
    };
    const [restoring, setRestoring] = useState('');
    const [restoreMsg, setRestoreMsg] = useState('');
    const [confirmRestore, setConfirmRestore] = useState('');
    const restoreSnap = async (basename) => {
        setConfirmRestore('');
        setRestoring(basename);
        setRestoreMsg(__('Restoring…', 'easy-optimizer'));
        let offset = 0;
        let total = 0;
        let safety = 500;
        while (safety-- > 0) {
            try {
                const r = await api.post('/database/snapshot-restore', { basename, offset });
                if (!r?.ok) {
                    setRestoreMsg(sprintf(/* translators: %s: another part of this message */ __('Restore failed: %s', 'easy-optimizer'), (r?.error || __('Unknown error', 'easy-optimizer'))));
                    setRestoring('');
                    return;
                }
                total += r.inserted || 0;
                setRestoreMsg(sprintf(/* translators: %s: number of items */ _n('Restoring… %s item so far.', 'Restoring… %s items so far.', Number(total), 'easy-optimizer'), total));
                if (r.done) {
                    setRestoreMsg(sprintf(/* translators: %s: number of items */ _n('✓ Restore complete. %s item restored.', '✓ Restore complete. %s items restored.', Number(total), 'easy-optimizer'), total));
                    api.get('/database/counts').then((c) => {
                        if (c)
                            setCounts(c);
                    });
                    loadSnaps();
                    setTimeout(() => setRestoreMsg(''), 8000);
                    break;
                }
                offset = r.next_offset || 0;
            }
            catch {
                setRestoreMsg(__('Connection lost. Run the restore again.', 'easy-optimizer'));
                break;
            }
        }
        setRestoring('');
    };
    const taskHelp = { post_revisions: __('Old saved versions of posts. The current version stays.', 'easy-optimizer'), auto_drafts: __('Blank drafts WordPress creates on its own.', 'easy-optimizer'), trashed_posts: __('Everything in the Trash, including products.', 'easy-optimizer'), spam_comments: __('Comments marked as spam.', 'easy-optimizer'), trashed_comments: __('Comments in the Trash.', 'easy-optimizer'), expired_transients: __('Leftover temporary data that has already expired.', 'easy-optimizer'), all_transients: __('All temporary data, even unexpired. Plugins rebuild what they need.', 'easy-optimizer'), optimize_tables: __('Reclaims free space. Tables over 100 MB are skipped.', 'easy-optimizer') };
    return (React.createElement("div", { style: { display: "block" }, className: "eop-panel", id: "eop-panel-database" }, React.createElement("div", { className: "easyopt-field-row" }, Object.entries(tasks).map(([key, label]) => {
        const opt = `easyopt_db_${key}`;
        const cnt = counts ? counts[key] : null;
        return (React.createElement("div", { key: key, className: "easyopt-db-row", style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '10px 0', borderBottom: '1px solid var(--eop-border-soft)' } }, React.createElement("div", { style: { flex: 1, minWidth: 0 } }, React.createElement("label", { style: { display: 'block', fontWeight: 500 } }, React.createElement("input", { type: "checkbox", name: opt, value: "1", checked: Number(settings[opt]) === 1, onChange: () => onChange(opt, Number(settings[opt]) === 1 ? '0' : '1') }), " ", label), React.createElement("p", { className: "description", style: { margin: '4px 0 0 24px', fontSize: '12.5px' } }, taskHelp[key] || '')), cnt != null && key !== 'optimize_tables' && React.createElement("span", { className: "easyopt-db-count", style: { marginLeft: '14px', fontSize: '13px', background: 'var(--eop-bg-tab)', padding: '2px 10px', borderRadius: '999px', color: 'var(--eop-text-muted)' } }, nf(cnt), Number(cnt) === 1 ? " item" : " items"), cnt == null && countsLoading && key !== 'optimize_tables' && React.createElement("span", { style: { marginLeft: '14px', fontSize: '12px', color: 'var(--eop-text-muted)' } }, "…")));
    })), React.createElement("div", { className: "easyopt-field-row", style: { marginTop: '18px' } }, React.createElement("button", { type: "button", className: "button button-secondary", disabled: cleaning, onClick: runCleanup }, cleaning ? __('Running…', 'easy-optimizer') : __('Run Cleanup Now', 'easy-optimizer')), React.createElement("span", { style: { marginLeft: '12px', fontSize: '13px' } }, cleanMsg)), React.createElement("p", { className: "description", style: { margin: '6px 0 0' } }, __("Deleted for good unless Snapshots are on.", 'easy-optimizer')), React.createElement("h3", { style: { marginTop: '28px' } }, __("Scheduled Cleanup", 'easy-optimizer')), React.createElement(Check, { name: "easyopt_db_cron_enabled", label: __("Schedule automatic cleanup", 'easy-optimizer'), settings: settings, onChange: onChange }), React.createElement("div", { className: "easyopt-cron-fields", style: Number(settings.easyopt_db_cron_enabled) !== 1 ? { display: 'none' } : {} }, React.createElement(SelectField, { name: "easyopt_db_schedule", label: __("Frequency", 'easy-optimizer'), settings: settings, onChange: onChange, options: [{ value: 'daily', label: __('Daily', 'easy-optimizer') }, { value: 'weekly', label: __('Weekly', 'easy-optimizer') }, { value: 'monthly', label: __('Monthly', 'easy-optimizer') }] })), React.createElement("h3", { style: { marginTop: '28px' } }, __("Snapshots", 'easy-optimizer')), React.createElement(Check, { name: "easyopt_db_snapshot_enabled", label: __("Save a restorable snapshot before cleanup", 'easy-optimizer'), settings: settings, onChange: onChange }), React.createElement("div", { className: "easyopt-snapshot-fields", style: Number(settings.easyopt_db_snapshot_enabled) !== 1 ? { display: 'none' } : {} }, React.createElement("div", { className: "easyopt-row" }, React.createElement("label", null, __("Keep snapshots for (days)", 'easy-optimizer')), React.createElement("input", { type: "number", name: "easyopt_db_snapshot_retention_days", value: settings.easyopt_db_snapshot_retention_days ?? 14, onChange: (e) => onChange('easyopt_db_snapshot_retention_days', e.target.value), min: "1", max: "90", style: { width: '80px' } }))), React.createElement("div", { id: "easyopt_db_snapshots_list", style: { marginTop: '14px' } }, snapshots.length === 0 ? React.createElement("p", null, __("No snapshots yet.", 'easy-optimizer')) : React.createElement(React.Fragment, null, React.createElement("p", { className: "description" }, __("Snapshots kept for ", 'easy-optimizer'), React.createElement("strong", null, retention, " days"), "."), React.createElement("table", { className: "widefat striped" }, React.createElement("thead", null, React.createElement("tr", null, React.createElement("th", null, __("When", 'easy-optimizer')), React.createElement("th", null, __("Task", 'easy-optimizer')), React.createElement("th", null, __("Rows", 'easy-optimizer')), React.createElement("th", null, __("Size", 'easy-optimizer')), React.createElement("th", null))), React.createElement("tbody", null, snapshots.map((s, i) => React.createElement("tr", { key: s.basename || i }, React.createElement("td", null, s.started_at ? new Date(s.started_at * 1000).toLocaleString() : '—'), React.createElement("td", null, React.createElement("code", null, s.task || '')), React.createElement("td", null, nf(s.row_count), " rows"), React.createElement("td", null, s.size_bytes > 1024 * 1024 ? sprintf(/* translators: %s: another part of this message */ __('%s MB', 'easy-optimizer'), (s.size_bytes / 1024 / 1024).toFixed(1)) : sprintf(/* translators: %s: size in KB */ __('%s KB', 'easy-optimizer'), Math.round(s.size_bytes / 1024))), React.createElement("td", null, React.createElement("button", { type: "button", className: "button", disabled: !!restoring, onClick: () => setConfirmRestore(s.basename) }, restoring === s.basename ? __('Restoring…', 'easy-optimizer') : __('Restore', 'easy-optimizer')), " ", React.createElement("button", { type: "button", className: "button eop-snap-delete", onClick: () => deleteSnap(s.basename) }, __("Delete", 'easy-optimizer')))))))), restoreMsg && React.createElement("p", { style: { marginTop: '10px', fontSize: '13px', color: restoreMsg.startsWith('✓') ? '#00a32a' : restoreMsg.includes('fail') || restoreMsg.includes('error') ? '#d63638' : '#666' } }, restoreMsg)), React.createElement(ConfirmModal, { open: !!confirmRestore, title: __("Restore Snapshot", 'easy-optimizer'), message: __("Restore this snapshot? Items already on your site are skipped, not overwritten.", 'easy-optimizer'), confirmLabel: __("Restore", 'easy-optimizer'), onConfirm: () => restoreSnap(confirmRestore), onCancel: () => setConfirmRestore('') })));
}
// ═══════════════════════════════════════════════════
//  DATABASE — AUTOLOAD HEALTH sub-tab
// ═══════════════════════════════════════════════════
function DbAutoloadSubPanel({ settings, onChange }) {
    const [autoload, setAutoload] = useState(null);
    const [autoloadLoading, setAutoloadLoading] = useState(false);
    const [alToggleBusy, setAlToggleBusy] = useState('');
    const [alConfirm, setAlConfirm] = useState(null);
    const fetchAutoload = () => {
        setAutoloadLoading(true);
        api.get('/database/autoload').then((r) => { setAutoload(r); setAutoloadLoading(false); }).catch(() => setAutoloadLoading(false));
    };
    const doAutoloadToggle = (optionName, newValue) => {
        setAlConfirm(null);
        setAlToggleBusy(optionName);
        api.post('/database/autoload-toggle', { option_name: optionName, autoload: newValue }).then((r) => {
            setAlToggleBusy('');
            if (r?.success)
                fetchAutoload();
        }).catch(() => setAlToggleBusy(''));
    };
    return (React.createElement("div", { style: { display: "block" }, className: "eop-panel", id: "eop-panel-autoload" }, !autoload && React.createElement("button", { type: "button", className: "button button-secondary", disabled: autoloadLoading, onClick: fetchAutoload }, autoloadLoading ? __('Loading…', 'easy-optimizer') : __('Check Autoload Size', 'easy-optimizer')), autoload && React.createElement(React.Fragment, null, React.createElement("div", { style: { display: 'flex', gap: '24px', marginBottom: '18px', flexWrap: 'wrap' } }, React.createElement("div", { style: { background: 'var(--eop-bg-tab)', borderRadius: '8px', padding: '14px 20px', minWidth: '140px' } }, React.createElement("div", { style: { fontSize: '12px', color: 'var(--eop-text-muted)', marginBottom: '4px' } }, __("Total Autoload Size", 'easy-optimizer')), React.createElement("div", { style: { fontSize: '22px', fontWeight: 700, color: (autoload.total_bytes || 0) > 1048576 ? 'var(--eop-danger)' : (autoload.total_bytes || 0) > 524288 ? '#d97706' : 'var(--eop-success)' } }, autoload.total_human)), React.createElement("div", { style: { background: 'var(--eop-bg-tab)', borderRadius: '8px', padding: '14px 20px', minWidth: '140px' } }, React.createElement("div", { style: { fontSize: '12px', color: 'var(--eop-text-muted)', marginBottom: '4px' } }, __("Autoloaded Options", 'easy-optimizer')), React.createElement("div", { style: { fontSize: '22px', fontWeight: 700 } }, nf(autoload.count))), React.createElement("div", { style: { background: 'var(--eop-bg-tab)', borderRadius: '8px', padding: '14px 20px', minWidth: '140px' } }, React.createElement("div", { style: { fontSize: '12px', color: 'var(--eop-text-muted)', marginBottom: '4px' } }, __("Health", 'easy-optimizer')), React.createElement("div", { style: { fontSize: '22px', fontWeight: 700, color: (autoload.total_bytes || 0) > 1048576 ? 'var(--eop-danger)' : (autoload.total_bytes || 0) > 524288 ? '#d97706' : 'var(--eop-success)' } }, (autoload.total_bytes || 0) > 1048576 ? __('Needs attention', 'easy-optimizer') : (autoload.total_bytes || 0) > 524288 ? __('Fair', 'easy-optimizer') : __('Healthy', 'easy-optimizer')))), (autoload.total_bytes || 0) > 1048576 && React.createElement("p", { style: { color: 'var(--eop-danger)', fontSize: '13px', margin: '0 0 14px' } }, __("⚠ Autoload size is over 1 MB. Review the largest options below and turn off autoload for ones you don't need.", 'easy-optimizer')), autoload.top && autoload.top.length > 0 && React.createElement(React.Fragment, null, React.createElement("h4", { style: { margin: '0 0 8px' } }, __("Autoloaded Options", 'easy-optimizer')), React.createElement("p", { className: "description", style: { margin: '0 0 10px', fontSize: '12px' } }, __("Turn off autoload for options you don't need to save memory. Core WordPress options are protected.", 'easy-optimizer')), React.createElement("table", { className: "widefat striped", style: { maxWidth: '780px' } }, React.createElement("thead", null, React.createElement("tr", null, React.createElement("th", null, __("Option Name", 'easy-optimizer')), React.createElement("th", { style: { textAlign: 'right' } }, __("Size", 'easy-optimizer')), React.createElement("th", { style: { textAlign: 'center', width: '90px' } }, __("Autoload", 'easy-optimizer')))), React.createElement("tbody", null, autoload.top.map((row) => React.createElement("tr", { key: row.option_name, style: row.autoload === 'no' ? { opacity: 0.65 } : {} }, React.createElement("td", null, React.createElement("code", { style: { fontSize: '12px' } }, row.option_name), row.autoload === 'no' && React.createElement("span", { style: { fontSize: '10px', color: 'var(--eop-text-muted)', marginLeft: '6px' } }, __("(disabled)", 'easy-optimizer'))), React.createElement("td", { style: { textAlign: 'right', whiteSpace: 'nowrap' } }, row.size_human), React.createElement("td", { style: { textAlign: 'center' } }, row.protected
        ? React.createElement("span", { style: { fontSize: '11px', color: 'var(--eop-text-muted)' }, title: __("Core WordPress option — always loaded", 'easy-optimizer') }, __("\uD83D\uDD12 On", 'easy-optimizer'))
        : row.autoload === 'no'
            ? React.createElement("button", { type: "button", className: "button button-small", disabled: alToggleBusy === row.option_name, style: { minWidth: '60px', fontSize: '12px', color: 'var(--eop-success)' }, onClick: () => doAutoloadToggle(row.option_name, 'yes') }, alToggleBusy === row.option_name ? '…' : __('Enable Autoload', 'easy-optimizer'))
            : React.createElement("button", { type: "button", className: "button button-small", disabled: alToggleBusy === row.option_name, style: { minWidth: '60px', fontSize: '12px' }, onClick: () => setAlConfirm({ name: row.option_name, action: 'no' }) }, alToggleBusy === row.option_name ? '…' : __('Disable Autoload', 'easy-optimizer')))))))), React.createElement("button", { type: "button", className: "button button-secondary", style: { marginTop: '12px' }, onClick: fetchAutoload }, autoloadLoading ? __('Refreshing…', 'easy-optimizer') : __('Refresh', 'easy-optimizer'))), React.createElement(ConfirmModal, { open: !!alConfirm, title: __("Disable Autoload", 'easy-optimizer'), message: alConfirm ? sprintf(/* translators: %s: option name */ __('Disable autoload for "%s"? Nothing is deleted, and you can turn it back on.', 'easy-optimizer'), alConfirm.name) : '', confirmLabel: __("Disable Autoload", 'easy-optimizer'), onConfirm: () => alConfirm && doAutoloadToggle(alConfirm.name, 'no'), onCancel: () => setAlConfirm(null) })));
}
// ═══════════════════════════════════════════════════
//  HEARTBEAT & CRON PANEL (moved from Bloat + Database)
// ═══════════════════════════════════════════════════
function HeartbeatCronPanel({ settings, onChange }) {
    const hbOn = Number(settings.easyopt_bloat_heartbeat) === 1;
    const [cronData, setCronData] = useState(null);
    const [cronLoading, setCronLoading] = useState(false);
    const [cronBusy, setCronBusy] = useState('');
    const fetchCron = () => {
        setCronLoading(true);
        api.get('/cron/events').then((r) => { setCronData(r); setCronLoading(false); }).catch(() => setCronLoading(false));
    };
    const cronRun = (hook, hash) => {
        setCronBusy(hook + hash);
        api.post('/cron/run', { hook, hash }).then(() => { setCronBusy(''); fetchCron(); }).catch(() => setCronBusy(''));
    };
    const cronDelete = (hook, hash, timestamp) => {
        setCronBusy(hook + hash);
        api.post('/cron/delete', { hook, hash, timestamp }).then(() => { setCronBusy(''); fetchCron(); }).catch(() => setCronBusy(''));
    };
    return (React.createElement(CardPage, { id: "heartbeat" }, React.createElement(MasterCard, { name: "easyopt_bloat_heartbeat", title: __("Heartbeat control", 'easy-optimizer'), desc: __("Control where and how often WordPress Heartbeat runs, to reduce server load.", 'easy-optimizer'), settings: settings, onChange: onChange, on: hbOn }, React.createElement(SelectField, { name: "easyopt_heartbeat_location", label: __("Heartbeat Location", 'easy-optimizer'), settings: settings, onChange: onChange, options: [
            { value: 'everywhere', label: __('Everywhere (just control frequency)', 'easy-optimizer') },
            { value: 'allow_admin', label: __('Admin pages only (off for site visitors)', 'easy-optimizer') },
            { value: 'allow_editor', label: __('Post editor only (disable elsewhere)', 'easy-optimizer') },
            { value: 'disabled', label: __('Disabled everywhere', 'easy-optimizer') },
        ] }), settings.easyopt_heartbeat_location !== 'disabled' && React.createElement(SelectField, { name: "easyopt_heartbeat_frequency", label: __("Frequency", 'easy-optimizer'), settings: settings, onChange: onChange, options: [
            { value: '15', label: __('15 seconds (WordPress default)', 'easy-optimizer') },
            { value: '30', label: __('30 seconds', 'easy-optimizer') },
            { value: '60', label: __('60 seconds (recommended)', 'easy-optimizer') },
            { value: '120', label: __('120 seconds', 'easy-optimizer') },
            { value: '300', label: __('300 seconds (5 minutes)', 'easy-optimizer') },
        ] })), React.createElement(MasterCard, { name: "easyopt_cron_throttle", title: __("Limit WP-Cron", 'easy-optimizer'), desc: __("WP-Cron (WordPress's task scheduler) runs on page loads. This limits how often. Only for busy sites with a server cron job.", 'easy-optimizer'), settings: settings, onChange: onChange }, React.createElement(SelectField, { name: "easyopt_cron_frequency", label: __("Run WP-Cron at most every", 'easy-optimizer'), settings: settings, onChange: onChange, options: [
            { value: '120', label: __('Every 2 minutes', 'easy-optimizer') },
            { value: '300', label: __('Every 5 minutes', 'easy-optimizer') },
            { value: '600', label: __('Every 10 minutes', 'easy-optimizer') },
        ] })), React.createElement(Card, { title: __("Cron Events", 'easy-optimizer'), desc: __("See, run or delete WordPress scheduled tasks.", 'easy-optimizer') }, !cronData && React.createElement("button", { type: "button", className: "button button-secondary", disabled: cronLoading, onClick: fetchCron }, cronLoading ? __('Loading…', 'easy-optimizer') : __('View Cron Events', 'easy-optimizer')), cronData && React.createElement(React.Fragment, null, React.createElement("div", { style: { display: 'flex', gap: '24px', marginBottom: '18px', flexWrap: 'wrap' } }, React.createElement("div", { style: { background: 'var(--eop-bg-tab)', borderRadius: '8px', padding: '14px 20px', minWidth: '140px' } }, React.createElement("div", { style: { fontSize: '12px', color: 'var(--eop-text-muted)', marginBottom: '4px' } }, __("Total Events", 'easy-optimizer')), React.createElement("div", { style: { fontSize: '22px', fontWeight: 700 } }, nf(cronData.total))), React.createElement("div", { style: { background: 'var(--eop-bg-tab)', borderRadius: '8px', padding: '14px 20px', minWidth: '140px' } }, React.createElement("div", { style: { fontSize: '12px', color: 'var(--eop-text-muted)', marginBottom: '4px' } }, "WP-Cron"), React.createElement("div", { style: { fontSize: '22px', fontWeight: 700, color: cronData.wp_cron ? 'var(--eop-success)' : '#d97706' } }, cronData.wp_cron ? __('Active', 'easy-optimizer') : __('Disabled', 'easy-optimizer')))), !cronData.wp_cron && React.createElement("p", { style: { color: '#d97706', fontSize: '13px', margin: '0 0 14px' } }, __("DISABLE_WP_CRON is set in wp-config.php, so a server cron job must run wp-cron.php.", 'easy-optimizer'), cronData.last_cron_ago ? sprintf(/* translators: %s: time, e.g. 5 minutes */ __(' Last run: %s ago.', 'easy-optimizer'), cronData.last_cron_ago) : __(' No run seen yet — your server cron may not be reaching wp-cron.php. Ask your host.', 'easy-optimizer')), cronData.events && cronData.events.length > 0 && React.createElement("div", { style: { maxHeight: '500px', overflowY: 'auto' } }, React.createElement("table", { className: "widefat striped", style: { maxWidth: '900px' } }, React.createElement("thead", null, React.createElement("tr", null, React.createElement("th", null, __("Hook", 'easy-optimizer')), React.createElement("th", null, __("Schedule", 'easy-optimizer')), React.createElement("th", null, __("Next Run", 'easy-optimizer')), React.createElement("th", { style: { textAlign: 'center', width: '140px' } }, __("Actions", 'easy-optimizer')))), React.createElement("tbody", null, cronData.events.map((ev, i) => React.createElement("tr", { key: ev.hook + ev.hash + i }, React.createElement("td", null, React.createElement("code", { style: { fontSize: '11px', wordBreak: 'break-all' } }, ev.hook)), React.createElement("td", { style: { whiteSpace: 'nowrap', fontSize: '12px' } }, ev.interval), React.createElement("td", { style: { whiteSpace: 'nowrap', fontSize: '12px', color: ev.overdue ? 'var(--eop-danger)' : undefined } }, ev.next_run, ev.overdue ? __(' (overdue)', 'easy-optimizer') : ''), React.createElement("td", { style: { textAlign: 'center' } }, React.createElement("button", { type: "button", className: "button button-small", disabled: cronBusy === ev.hook + ev.hash, style: { fontSize: '11px', marginRight: '4px' }, onClick: () => cronRun(ev.hook, ev.hash) }, cronBusy === ev.hook + ev.hash ? '…' : __('Run', 'easy-optimizer')), React.createElement("button", { type: "button", className: "button button-small", disabled: cronBusy === ev.hook + ev.hash, style: { fontSize: '11px', color: 'var(--eop-danger)' }, onClick: () => cronDelete(ev.hook, ev.hash, ev.timestamp) }, cronBusy === ev.hook + ev.hash ? '…' : __('Delete', 'easy-optimizer')))))))), React.createElement("button", { type: "button", className: "button button-secondary", style: { marginTop: '12px' }, onClick: fetchCron }, cronLoading ? __('Refreshing…', 'easy-optimizer') : __('Refresh', 'easy-optimizer'))))));
}
// ═══════════════════════════════════════════════════
//  ACCESSIBILITY & SEO PANEL
// ═══════════════════════════════════════════════════
function AccessibilityPanel({ settings, onChange }) {
    const a11y = [
        ['easyopt_a11y_inputs', __('Form elements do not have associated labels', 'easy-optimizer')],
        ['easyopt_a11y_links', __('Links do not have a discernible name', 'easy-optimizer')],
        ['easyopt_a11y_buttons', __('Buttons do not have an accessible name', 'easy-optimizer')],
        ['easyopt_a11y_viewport', __('[user-scalable=\"no\"] is used in viewport, or [maximum-scale] < 5', 'easy-optimizer')],
        ['easyopt_a11y_role_elements', __('button, link, menuitem elements do not have accessible names', 'easy-optimizer')],
        ['easyopt_a11y_iframes', __('<frame>/<iframe> elements do not have a title', 'easy-optimizer')],
        ['easyopt_a11y_progressbar', __('ARIA progressbar elements do not have accessible names', 'easy-optimizer')],
        ['easyopt_a11y_tabindex', __('Some elements have a [tabindex] value greater than 0', 'easy-optimizer')],
        ['easyopt_a11y_skip_link', __('Skip links are not focusable', 'easy-optimizer')],
        ['easyopt_a11y_main_landmark', __('Document does not have a main landmark', 'easy-optimizer')],
    ];
    return (React.createElement(CardPage, { id: "lighthouse" }, React.createElement(Card, { title: __("Accessibility", 'easy-optimizer'), desc: __("Fix common Lighthouse accessibility audits. Enable only the options relevant to your site.", 'easy-optimizer') }, a11y.map(([key, label]) => React.createElement(Check, { key: key, name: key, label: label, bold: true, settings: settings, onChange: onChange }))), React.createElement(Card, { title: __("SEO", 'easy-optimizer'), desc: __("Fix common Lighthouse SEO audits.", 'easy-optimizer') }, React.createElement(Check, { name: "easyopt_seo_crawlable_links", label: __("Make non-crawlable links crawlable", 'easy-optimizer'), bold: true, settings: settings, onChange: onChange, desc: __('Any <a> with missing/empty/javascript:void(0) href is rewritten to "#".', 'easy-optimizer') }), React.createElement(Check, { name: "easyopt_seo_image_alts", label: __("Add missing image alt attributes", 'easy-optimizer'), bold: true, settings: settings, onChange: onChange, desc: __("Fills missing alt from image title or filename.", 'easy-optimizer') }))));
}
// ═══════════════════════════════════════════════════
//  BACKEND ANALYZER PANEL (2.4.0)
// ═══════════════════════════════════════════════════
// ═══════════════════════════════════════════════════
//  TOOLS — URL INSPECTOR (2.8.0)
// ═══════════════════════════════════════════════════
// Everything the plugin knows about one URL, on one screen, plus "Test this
// page": the page loads in a frame as a visitor sees it, one interaction is
// simulated so delayed scripts run, and the JavaScript errors come back with
// exclusions worth trying. Suggestions are only ever applied by a click.
const eopAgo = (secs) => {
    const s = Math.max(0, Number(secs) || 0);
    if (s < 90)
        return __('just now', 'easy-optimizer');
    if (s < 5400)
        return sprintf(/* translators: %s: number of minutes */ __('%s min ago', 'easy-optimizer'), Math.round(s / 60));
    if (s < 129600)
        return sprintf(/* translators: %s: number of hours */ __('%s h ago', 'easy-optimizer'), Math.round(s / 3600));
    return sprintf(/* translators: %s: number of days */ _n('%s day ago', '%s days ago', Math.round(s / 86400), 'easy-optimizer'), Math.round(s / 86400));
};
const PRELOAD_STATUS = {
    cached: __('Warmed', 'easy-optimizer'), pending: __('Waiting in the queue', 'easy-optimizer'), redirected: __('Redirects', 'easy-optimizer'),
    uncacheable: __('Not cacheable', 'easy-optimizer'), failed: __('Failed', 'easy-optimizer'),
};
function InspectorRow({ label, children, tone }) {
    const dot = tone === 'ok' ? 'var(--eop-success)' : tone === 'warn' ? 'var(--eop-warn, #f59e0b)' : 'var(--eop-border, #c3c4c7)';
    return React.createElement("div", { className: "eop-inspect-row" }, React.createElement("div", { style: { fontWeight: 600, display: 'flex', alignItems: 'center', gap: '8px' } }, React.createElement("span", { style: { width: 7, height: 7, borderRadius: '50%', background: dot, flexShrink: 0 } }), label), React.createElement("div", null, children));
}
// Page builders switch behaviour by viewport, so "Test this page" loads the page
// at these widths rather than at the width of the admin panel.
const TEST_PASSES = [
    { key: 'desktop', w: 1366, h: 768 },
    { key: 'mobile', w: 390, h: 844 },
];
const TEST_FRAME_H = 360;
function UrlInspectorPanel({ settings, saveOne, showToast: toast }) {
    const home = CFG().homeUrl || CFG().siteUrl || '';
    const [url, setUrl] = useState(home);
    const [data, setData] = useState(null);
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState('');
    const [testing, setTesting] = useState(false);
    const [test, setTest] = useState(null);
    const [frame, setFrame] = useState(null);
    const inspect = (target = '') => {
        const u = (target || url || '').trim();
        if (!u)
            return;
        setBusy(true);
        setErr('');
        api.get('/debug/url-inspect?url=' + encodeURIComponent(u)).then((r) => {
            if (!r || r.code) {
                setErr((r && r.message) || NO_SERVER_MSG);
                setData(null);
                return;
            }
            setData(r);
            setTest(r.test || null);
        }).finally(() => setBusy(false));
    };
    useEffect(() => { inspect(home); }, []);
    // One test at a time, one frame per width; each frame's listener and safety
    // timeout end together. An error seen at both widths is listed once.
    const runTest = () => {
        const u = (data && data.url) || url;
        let origin = '';
        try {
            origin = new URL(u).origin;
        }
        catch (e) {
            return;
        }
        setTesting(true);
        const src = u.split('#')[0] + (u.indexOf('?') === -1 ? '?' : '&') + 'eopview=1&eoptest=' + encodeURIComponent(CFG().pageTestNonce || '');
        const seen = {};
        const errors = [];
        let delayed = 0;
        const runPass = (i) => {
            if (i >= TEST_PASSES.length) {
                api.post('/debug/page-test', { url: u, errors, delayed })
                    .then((r) => { if (r && !r.code)
                    setTest(r); })
                    .finally(() => setTesting(false));
                return;
            }
            const pass = TEST_PASSES[i];
            let done = false;
            const finish = (payload) => {
                if (done)
                    return;
                done = true;
                window.removeEventListener('message', onMsg);
                clearTimeout(timer);
                setFrame(null);
                if (!payload) {
                    setTesting(false);
                    toast(__("The page didn't report back. It may refuse to be shown in a frame — open it in a new tab with the Debug Issues tools instead.", 'easy-optimizer'), 'error');
                    return;
                }
                (payload.errors || []).forEach((e) => {
                    const k = [e.type, e.message, e.src, e.line].join('|');
                    if (!seen[k]) {
                        seen[k] = Object.assign({}, e, { viewports: [] });
                        errors.push(seen[k]);
                    }
                    if (seen[k].viewports.indexOf(pass.key) === -1)
                        seen[k].viewports.push(pass.key);
                });
                delayed = Math.max(delayed, payload.delayed || 0);
                runPass(i + 1);
            };
            const onMsg = (e) => {
                if (e.origin === origin && e.data && e.data.easyoptPageTest) {
                    finish(e.data);
                }
            };
            const timer = setTimeout(() => finish(null), 35000);
            window.addEventListener('message', onMsg);
            setFrame({ key: pass.key, src, w: pass.w, h: pass.h });
        };
        runPass(0);
    };
    const testErrors = test ? test.errors.filter((e) => e.type !== 'resource') : [];
    const testFailed = test ? test.errors.filter((e) => e.type === 'resource') : [];
    const apply = (s) => {
        let value = s.value;
        if (s.kind === 'line' || s.kind === 'oneclick') {
            const lines = String(settings[s.setting] || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
            if (lines.includes(s.value)) {
                toast(__('Already there.', 'easy-optimizer'), 'ok');
                return;
            }
            value = lines.concat(s.value).join('\n');
        }
        saveOne(s.setting, value);
        toast(__('Saved. Run the test again to check.', 'easy-optimizer'), 'ok');
    };
    const c = data && data.cache;
    const cacheRow = c && (() => {
        const skip = (data.skips || []).find((s) => s.feature === 'Page cache');
        if (Number(c.enabled) !== 1)
            return React.createElement(InspectorRow, { label: __("Page cache", 'easy-optimizer') }, __("Off — every visit is rendered fresh.", 'easy-optimizer'));
        if (skip)
            return React.createElement(InspectorRow, { label: __("Page cache", 'easy-optimizer'), tone: "warn" }, __("Never cached — matches ", 'easy-optimizer'), React.createElement("code", null, skip.rule), ".");
        const dev = (d, name) => d && d.cached ? sprintf(/* translators: %1$s: device, e.g. Mobile, %2$s: how long ago, e.g. 5 min ago */ __('%1$s: cached %2$s', 'easy-optimizer'), name, eopAgo(d.age)) : sprintf(/* translators: %s: device, e.g. Mobile */ __('%s: not cached yet', 'easy-optimizer'), name);
        const parts = [dev(c.desktop, __('Desktop', 'easy-optimizer'))];
        if (Number(c.separate_mobile) === 1)
            parts.push(dev(c.mobile, __('Mobile', 'easy-optimizer')));
        const hit = c.desktop && c.desktop.cached;
        return React.createElement(InspectorRow, { label: __("Page cache", 'easy-optimizer'), tone: hit ? 'ok' : 'warn' }, parts.join(' · '));
    })();
    const p = data && data.preload;
    const u = data && data.used_css;
    const l = data && data.lcp;
    const j = data && data.js;
    return React.createElement("div", { style: { display: 'block' }, className: "eop-panel", id: "eop-panel-inspector" }, React.createElement("h2", { className: "eop-section-h" }, __("URL Inspector", 'easy-optimizer')), React.createElement("p", { className: "description", style: { marginBottom: '14px' } }, __("See what Easy Optimizer does to one page: whether it's cached, its Used CSS, its LCP image, which features skip it — and test it for JavaScript errors.", 'easy-optimizer')), React.createElement("div", { style: { display: 'flex', gap: '8px', maxWidth: '640px' } }, React.createElement("input", { type: "url", placeholder: home, value: url, onChange: (e) => setUrl(e.target.value), onKeyDown: (e) => { if (e.key === 'Enter')
            inspect(); }, style: { flex: 1 } }), React.createElement("button", { type: "button", className: "button button-primary", disabled: busy, onClick: () => inspect() }, busy ? __('Inspecting…', 'easy-optimizer') : __('Inspect', 'easy-optimizer'))), err && React.createElement("p", { style: { color: 'var(--eop-danger)', marginTop: '10px' } }, err), data && React.createElement("div", { className: "eop-card", style: { marginTop: '16px' } }, cacheRow, React.createElement(InspectorRow, { label: __("Preload", 'easy-optimizer'), tone: p.status === 'cached' ? 'ok' : (p.status === 'failed' || p.status === 'uncacheable' ? 'warn' : '') }, Number(p.enabled) !== 1 ? __('Off.', 'easy-optimizer')
        : p.status ? (PRELOAD_STATUS[p.status] || p.status) + (p.code ? sprintf(/* translators: %s: HTTP status code */ __(' (HTTP %s)', 'easy-optimizer'), p.code) : '') + (p.note ? ' — ' + p.note : '') + (p.updated ? sprintf(/* translators: %s: date and time */ __(' · %s UTC', 'easy-optimizer'), p.updated) : '')
            : __('Not in the preload list yet.', 'easy-optimizer')), React.createElement(InspectorRow, { label: __("Reduce unused CSS", 'easy-optimizer'), tone: Number(u.enabled) === 1 && u.files && u.files.desktop && u.files.desktop.exists ? 'ok' : '' }, Number(u.enabled) !== 1 ? __('Off.', 'easy-optimizer')
        : !u.context ? __('Archive pages share a Used CSS file per type; it is chosen when the page renders.', 'easy-optimizer')
            : React.createElement(React.Fragment, null, __("Context ", 'easy-optimizer'), React.createElement("code", null, u.context), ". ", Object.keys(u.files || {}).map((k) => {
                const f = u.files[k];
                const txt = !f.exists ? (f.failed ? __('last build failed — original CSS is served', 'easy-optimizer') : __('not built yet', 'easy-optimizer'))
                    : sprintf(/* translators: %1$s: another part of this message, %2$s: file size, %3$s: another part of this message */ __('built %1$s, %2$s%3$s', 'easy-optimizer'), (f.built ? eopAgo(Math.floor(Date.now() / 1000) - f.built) : ''), fmtBytes(f.bytes), (f.sheets ? sprintf(/* translators: %s: number of stylesheets */ _n(', from %s stylesheet', ', from %s stylesheets', Number(f.sheets), 'easy-optimizer'), f.sheets) : ''));
                return React.createElement("div", { key: k }, (k === 'mobile' ? __('Mobile: ', 'easy-optimizer') : __('Desktop: ', 'easy-optimizer')) + txt);
            }))), React.createElement(InspectorRow, { label: __("Main image (LCP)", 'easy-optimizer'), tone: Number(l.enabled) === 1 && l.rows.length ? 'ok' : '' }, Number(l.enabled) !== 1 ? __('Off.', 'easy-optimizer')
        : l.rows.length ? l.rows.map((r, i) => React.createElement("div", { key: i }, (r.viewport || 'any') + ': <' + (r.tag || 'img') + '> ', r.image ? React.createElement("code", { style: { wordBreak: 'break-all' } }, r.image) : __('no image', 'easy-optimizer')))
            : __('Not measured yet — it is measured on the first real visits.', 'easy-optimizer')), React.createElement(InspectorRow, { label: __("JavaScript", 'easy-optimizer') }, [
        sprintf(/* translators: %s: another part of this message */ __('Minify %s', 'easy-optimizer'), (Number(j.minify) ? 'on' : 'off')),
        sprintf(/* translators: %s: another part of this message */ __('Delay %s', 'easy-optimizer'), (Number(j.delay) ? (Number(j.delay_external) ? __('on, external only', 'easy-optimizer') : 'on') : 'off')),
        sprintf(/* translators: %s: another part of this message */ __('Defer %s', 'easy-optimizer'), (Number(j.defer) ? 'on' : 'off')),
    ].join(' · ') + (j.oneclick && j.oneclick.length ? sprintf(/* translators: %s: another part of this message */ __('. One-click exclusions: %s.', 'easy-optimizer'), j.oneclick.join(', ')) : '')), React.createElement(InspectorRow, { label: __("Skipped by", 'easy-optimizer'), tone: (data.skips || []).length ? 'warn' : 'ok' }, (data.skips || []).length
        ? (data.skips || []).map((s, i) => React.createElement("div", { key: i }, s.feature + ' — ', React.createElement("code", null, s.rule)))
        : __('Nothing — every feature that is on runs on this page.', 'easy-optimizer'))), data && React.createElement(React.Fragment, null, React.createElement("h2", { className: "eop-section-h", style: { marginTop: '26px' } }, __("Test this page", 'easy-optimizer')), React.createElement("p", { className: "description", style: { margin: '0 0 10px' } }, __("Loads the page below at desktop width, then at phone width, as a logged-out visitor gets it, scrolls once so delayed scripts and styles run, and lists any JavaScript errors. Nothing is cached and your visitors are not affected.", 'easy-optimizer')), React.createElement("button", { type: "button", className: "button", disabled: testing, onClick: runTest }, testing ? __('Testing… (up to a minute)', 'easy-optimizer') : __('Test this page', 'easy-optimizer')), frame && React.createElement("div", { style: { width: Math.round(frame.w * TEST_FRAME_H / frame.h) + 'px', maxWidth: '100%', height: TEST_FRAME_H + 'px', overflow: 'hidden', marginTop: '12px', border: '1px solid var(--eop-border-soft)', borderRadius: '8px', background: '#fff' } }, React.createElement("iframe", { key: frame.key, src: frame.src, title: __("Page test", 'easy-optimizer'), style: { display: 'block', border: 0, width: frame.w + 'px', height: frame.h + 'px', transform: 'scale(' + (TEST_FRAME_H / frame.h) + ')', transformOrigin: 'top left' } })), !testing && test && React.createElement("div", { className: "eop-card", style: { marginTop: '12px' } }, React.createElement("p", { style: { marginTop: 0 } }, React.createElement("strong", null, testErrors.length ? testErrors.length + (testErrors.length === 1 ? ' error' : ' errors') : __('No JavaScript errors', 'easy-optimizer')), sprintf(/* translators: %s: another part of this message */ __(' · tested %s', 'easy-optimizer'), eopAgo(Math.floor(Date.now() / 1000) - test.time)), test.delayed ? sprintf(/* translators: %s: number of scripts */ _n(' · %s delayed script still waiting at the end', ' · %s delayed scripts still waiting at the end', Number(test.delayed), 'easy-optimizer'), test.delayed) : ''), testErrors.map((e, i) => React.createElement("div", { key: i, style: { fontFamily: 'monospace', fontSize: '12px', padding: '6px 0', borderTop: '1px solid var(--eop-border-soft)', wordBreak: 'break-all' } }, React.createElement("strong", null, e.type === 'console' ? 'console.error' : __('Error', 'easy-optimizer')), (e.viewports && e.viewports.length === 1 ? (e.viewports[0] === 'mobile' ? __(' (phone only)', 'easy-optimizer') : __(' (desktop only)', 'easy-optimizer')) : ''), ' ', e.message, e.src ? ' — ' + e.src + (e.line ? ':' + e.line : '') : '')), testFailed.length > 0 && React.createElement("div", { className: "description", style: { marginTop: '12px' } }, __("These files did not download. That isn't a JavaScript error, and excluding them from Delay would not help:", 'easy-optimizer'), testFailed.map((e, i) => React.createElement("div", { key: i, style: { fontFamily: 'monospace', fontSize: '12px', paddingTop: '4px', wordBreak: 'break-all' } }, e.src))), (test.suggestions || []).length > 0 && React.createElement("div", { style: { marginTop: '12px' } }, React.createElement("strong", null, __("Worth trying", 'easy-optimizer')), test.suggestions.map((s, i) => React.createElement("div", { key: i, style: { display: 'flex', alignItems: 'center', gap: '10px', marginTop: '6px' } }, React.createElement("span", { style: { flex: 1 } }, s.label), React.createElement("button", { type: "button", className: "button button-small", onClick: () => apply(s) }, __("Apply", 'easy-optimizer'))))))));
}
function BackendPanel({ settings, onChange, saveOne, showToast: toast }) {
    const SUBS = [
        { key: 'callbacks', label: __('Slow Callbacks', 'easy-optimizer'), icon: 'code' },
        { key: 'queries', label: __('Slow Database Queries', 'easy-optimizer'), icon: 'db' },
    ];
    const [sub, setSub] = useState(localStorage.getItem('easyopt_backend_sub') || 'callbacks');
    const pickSub = (k) => { setSub(k); localStorage.setItem('easyopt_backend_sub', k); };
    const cbOn = Number(settings['easyopt_backend_callbacks']) === 1;
    const qOn = Number(settings['easyopt_backend_queries']) === 1;
    const setSubFeature = (name, on) => {
        saveOne('easyopt_backend_analyzer', (on || (name === 'easyopt_backend_callbacks' ? qOn : cbOn)) ? 1 : 0);
        saveOne(name, on ? 1 : 0);
    };
    const homeUrl = CFG().homeUrl || '';
    const [url, setUrl] = useState(homeUrl);
    const [running, setRunning] = useState(0);
    const [lastRun, setLastRun] = useState(null);
    const [cbData, setCbData] = useState(null);
    const [qData, setQData] = useState(null);
    const [selUrl, setSelUrl] = useState('');
    const [expanded, setExpanded] = useState('');
    const [expandedComp, setExpandedComp] = useState('');
    const fetchResults = (hash) => {
        api.get('/backend/callbacks' + (hash ? '?url_hash=' + encodeURIComponent(hash) : '')).then((r) => setCbData(r));
        api.get('/backend/queries').then((r) => setQData(r));
    };
    const iframePass = (target, token, pass) => new Promise((resolve, reject) => {
        const sep = target.indexOf('?') === -1 ? '?' : '&';
        const frame = document.createElement('iframe');
        frame.style.cssText = 'position:absolute;width:1px;height:1px;left:-9999px;visibility:hidden;';
        const done = (ok) => { clearTimeout(timer); frame.remove(); ok ? resolve() : reject(new Error('timeout')); };
        const timer = setTimeout(() => done(false), 60000);
        frame.onload = () => done(true);
        frame.src = target + sep + 'easyopt_profile=1&eoptoken=' + encodeURIComponent(token) + '&eopass=' + pass;
        document.body.appendChild(frame);
    });
    const runProfile = async () => {
        const target = url.trim() || homeUrl || '/';
        setRunning(1);
        let last = null;
        let needFallback = false;
        // 0) Make sure the analyzer feature is enabled AND saved server-side
        //    before we call its REST routes. On a fresh enable the routes only
        //    register once the option is persisted, so without this a quick
        //    Test click can hit a not-yet-registered route ("could not start
        //    profiling"). Awaiting one idempotent save removes that race.
        try {
            await api.post('/settings', { changes: { easyopt_backend_analyzer: 1, [sub === 'callbacks' ? 'easyopt_backend_callbacks' : 'easyopt_backend_queries']: 1 } });
        }
        catch (e) { /* non-fatal: fall through and try anyway */ }
        // 1) Try the server-side loopback first. It's the most compatible path
        //    and security firewalls (Sucuri, Wordfence, Cloudflare WAF) trust a
        //    server-to-server request, so it isn't flagged the way a browser
        //    request with token query-params can be.
        try {
            for (let pass = 1; pass <= 3; pass++) {
                setRunning(pass);
                const r = await api.post('/backend/profile', { url: target, pass });
                if (!r || r.code) {
                    needFallback = true;
                    break;
                } // loopback blocked, or an admin URL
                last = r;
            }
        }
        catch (e) {
            needFallback = true;
        }
        // 2) Only if loopback couldn't do it (host blocks loopbacks, or it's a
        //    /wp-admin URL): fall back to a hidden browser iframe.
        if (needFallback) {
            try {
                last = null;
                const t = await api.post('/backend/token', {});
                if (!t || !t.token) {
                    toast(__('Couldn\u2019t start profiling. Make sure \u201CFind slow callbacks\u201D is on, give it a second to save, then try again.', 'easy-optimizer'), 'error');
                    setRunning(0);
                    return;
                }
                for (let pass = 1; pass <= 3; pass++) {
                    setRunning(pass);
                    await iframePass(target, t.token, pass);
                }
                last = { status: 200, elapsed_ms: 0, url: target, url_hash: '' };
            }
            catch (e) {
                toast(__('Profile timed out — the page took over 60s to load.', 'easy-optimizer'), 'error');
                setRunning(0);
                return;
            }
        }
        setRunning(0);
        setLastRun(last);
        if (last && last.url_hash)
            setSelUrl(last.url_hash);
        fetchResults(last && last.url_hash ? last.url_hash : undefined);
        toast(__('Profile complete.', 'easy-optimizer'), 'ok');
    };
    const purge = (what) => {
        api.post('/backend/purge', { what }).then(() => { setCbData(null); setQData(null); setLastRun(null); toast(__('Profiling data cleared.', 'easy-optimizer'), 'ok'); });
    };
    const phaseRows = (cbData && cbData.rows ? cbData.rows : []).filter((r) => r.hook.indexOf('_phase:') === 0);
    const hookRows = (cbData && cbData.rows ? cbData.rows : []).filter((r) => r.hook.indexOf('_phase:') !== 0);
    const compRows = (cbData && cbData.by_component ? cbData.by_component : []).filter((c) => c.component !== '');
    const activeOn = sub === 'callbacks' ? cbOn : qOn;
    return React.createElement("div", { style: { display: 'block' }, className: "eop-panel", id: "eop-panel-backend" }, React.createElement("h2", { className: "eop-section-h" }, __("Backend Analyzer", 'easy-optimizer')), React.createElement("p", { className: "description", style: { marginBottom: '14px' } }, __("Find out what slows your site down behind the scenes. Pick a URL and we run a few test loads of it — nothing runs on your normal visitors, so there's no slowdown for them.", 'easy-optimizer')), React.createElement(SubTabNav, { tabs: SUBS, active: sub, onChange: pickSub }), sub === 'callbacks' && React.createElement("div", { style: { marginTop: '16px' } }, React.createElement(Check, { name: "easyopt_backend_callbacks", label: __("Find slow callbacks", 'easy-optimizer'), bold: true, settings: settings, onChange: (_n, v) => setSubFeature('easyopt_backend_callbacks', Number(v) === 1), desc: __("Shows how much time each plugin and your theme adds while a page is being built, so you can spot the heavy ones.", 'easy-optimizer') })), sub === 'queries' && React.createElement("div", { style: { marginTop: '16px' } }, React.createElement(Check, { name: "easyopt_backend_queries", label: __("Find slow database queries", 'easy-optimizer'), bold: true, settings: settings, onChange: (_n, v) => setSubFeature('easyopt_backend_queries', Number(v) === 1), desc: __("Catches database lookups that take too long and points to what's responsible. All saved queries have their values hidden — nothing private is stored.", 'easy-optimizer') }), qOn && React.createElement("div", { style: { display: 'flex', alignItems: 'center', gap: '8px', marginLeft: '22px', marginTop: '12px', flexWrap: 'nowrap' } }, React.createElement("label", { htmlFor: "eop-q-threshold", style: { whiteSpace: 'nowrap' } }, __("Only record queries slower than", 'easy-optimizer')), React.createElement("input", { id: "eop-q-threshold", type: "number", min: "1", max: "5000", style: { width: '80px', flex: 'none' }, value: settings['easyopt_backend_query_threshold_ms'] || 50, onChange: (e) => saveOne('easyopt_backend_query_threshold_ms', e.target.value) }), React.createElement("span", { style: { color: 'var(--eop-text-soft, #6b7280)' } }, "ms"))), !activeOn && React.createElement("p", { className: "description", style: { marginTop: '14px', padding: '12px 14px', background: 'var(--eop-bg-alt, #fafafb)', border: '1px solid var(--eop-border-soft)', borderRadius: '8px' } }, __("Turn this on above to start profiling.", 'easy-optimizer')), activeOn && React.createElement(React.Fragment, null, React.createElement("h2", { className: "eop-section-h", style: { marginTop: '26px' } }, __("Test a page", 'easy-optimizer')), React.createElement("p", { className: "description", style: { margin: '0 0 10px' } }, __("We load this page a few times to measure it (the first load is just a warm-up and isn't counted). If your host blocks our background request, we automatically fall back to measuring it through your own browser. Admin pages (/wp-admin/) are always measured through your browser.", 'easy-optimizer')), React.createElement("div", { style: { display: 'flex', gap: '8px', maxWidth: '640px' } }, React.createElement("input", { type: "url", placeholder: homeUrl, value: url, onChange: (e) => setUrl(e.target.value), style: { flex: 1 }, disabled: running > 0 }), React.createElement("button", { type: "button", className: "button button-primary", disabled: running > 0, onClick: runProfile }, running === 1 ? __('Warming up…', 'easy-optimizer') : running > 1 ? sprintf(/* translators: %s: test number, 1 or 2 */ __('Test %s/2…', 'easy-optimizer'), (running - 1)) : __('Test now', 'easy-optimizer'))), lastRun && React.createElement("p", { className: "description", style: { marginTop: '6px' } }, lastRun.elapsed_ms > 0 ? sprintf(/* translators: %1$s: time in milliseconds, %2$s: HTTP status code */ __('Last load: %1$s ms (HTTP %2$s).', 'easy-optimizer'), nf(lastRun.elapsed_ms), lastRun.status) : __('Test complete — see results below.', 'easy-optimizer')), React.createElement("div", { style: { display: 'flex', gap: '8px', alignItems: 'center', marginTop: '24px' } }, React.createElement("h2", { className: "eop-section-h", style: { margin: 0, flex: 1 } }, __("Results", 'easy-optimizer')), React.createElement("button", { type: "button", className: "button button-small", onClick: () => fetchResults(selUrl) }, __("Refresh", 'easy-optimizer')), React.createElement("button", { type: "button", className: "button button-small", style: { color: 'var(--eop-danger)' }, onClick: () => purge('all') }, __("Clear data", 'easy-optimizer'))), sub === 'callbacks' && React.createElement(React.Fragment, null, !cbData && React.createElement("p", { className: "description", style: { marginTop: '10px' } }, React.createElement("button", { type: "button", className: "button button-secondary", onClick: () => fetchResults() }, __("Load results", 'easy-optimizer'))), cbData && cbData.urls && cbData.urls.length > 0 && React.createElement("div", { style: { margin: '10px 0' } }, React.createElement("select", { value: selUrl, onChange: (e) => { setSelUrl(e.target.value); fetchResults(e.target.value); }, style: { maxWidth: '480px' } }, React.createElement("option", { value: "" }, __("All tested pages", 'easy-optimizer')), cbData.urls.map((u) => React.createElement("option", { key: u.url_hash, value: u.url_hash }, sprintf(/* translators: %1$s: page address, %2$s: another part of this message */ __('%1$s — %2$s ms', 'easy-optimizer'), u.url, nf(Math.round(u.sum_ms))))))), cbData && phaseRows.length > 0 && React.createElement("div", { style: { display: 'flex', gap: '8px', flexWrap: 'wrap', margin: '0 0 10px' } }, phaseRows.map((r) => React.createElement("span", { key: r.id, style: { background: 'var(--eop-bg-alt, #f1f5f9)', borderRadius: '6px', padding: '4px 10px', fontSize: '12px' } }, r.hook.replace('_phase:', '') + ': ', React.createElement("strong", null, sprintf(/* translators: %s: another part of this message */ __('%s ms', 'easy-optimizer'), nf(Math.round(r.total_ms))))))), cbData && hookRows.length === 0 && React.createElement("p", { className: "description", style: { marginTop: '10px' } }, __("No data yet — run a test above.", 'easy-optimizer')), cbData && compRows.length > 0 && React.createElement("div", { className: "eop-table-scroll" }, React.createElement("table", { className: "widefat striped", style: { marginTop: '4px', minWidth: '560px' } }, React.createElement("thead", null, React.createElement("tr", null, React.createElement("th", null, __("Plugin / theme", 'easy-optimizer')), React.createElement("th", { style: { textAlign: 'right' } }, __("Total ms", 'easy-optimizer')), React.createElement("th", { style: { textAlign: 'right' } }, __("Steps", 'easy-optimizer')), React.createElement("th", { style: { textAlign: 'right' } }, __("Slowest ms", 'easy-optimizer')), React.createElement("th", { style: { textAlign: 'right' } }, __("Memory", 'easy-optimizer')))), React.createElement("tbody", null, compRows.slice(0, 60).map((c) => {
        const comp = c.component || '—';
        const isOpen = expandedComp === comp;
        const detail = hookRows.filter((r) => (r.component || '') === c.component).slice(0, 40);
        const label = comp === '(page render / core)' ? __('Page render / WordPress core', 'easy-optimizer')
            : comp === '(shared)' ? __('Shared (multiple plugins)', 'easy-optimizer')
                : comp === '(code after hook)' ? __('Theme / core code', 'easy-optimizer')
                    : comp === 'core' ? __('WordPress core', 'easy-optimizer')
                        : comp.indexOf('plugin:') === 0 ? sprintf(/* translators: %s: plugin name */ __('Plugin: %s', 'easy-optimizer'), comp.slice(7))
                            : comp.indexOf('theme:') === 0 ? sprintf(/* translators: %s: theme name */ __('Theme: %s', 'easy-optimizer'), comp.slice(6))
                                : comp;
        return [
            React.createElement("tr", { key: comp, style: { cursor: 'pointer' }, onClick: () => setExpandedComp(isOpen ? '' : comp) }, React.createElement("td", null, React.createElement("strong", null, (isOpen ? '\u25BE ' : '\u25B8 ') + label)), React.createElement("td", { style: { textAlign: 'right', fontWeight: Number(c.total_ms) > 100 ? 700 : 400, color: Number(c.total_ms) > 100 ? 'var(--eop-danger)' : 'inherit' } }, nf(Math.round(c.total_ms * 10) / 10)), React.createElement("td", { style: { textAlign: 'right' } }, nf(c.steps)), React.createElement("td", { style: { textAlign: 'right' } }, nf(Math.round(c.max_ms * 10) / 10)), React.createElement("td", { style: { textAlign: 'right', fontSize: '12px' } }, c.mem_kb > 1024 ? sprintf(/* translators: %s: another part of this message */ __('%s MB', 'easy-optimizer'), (c.mem_kb / 1024).toFixed(1)) : sprintf(/* translators: %s: memory in KB */ __('%s KB', 'easy-optimizer'), c.mem_kb))),
            isOpen && React.createElement("tr", { key: comp + '_d' }, React.createElement("td", { colSpan: 5, style: { background: 'var(--eop-bg-alt, #f8fafc)', padding: '8px 12px' } }, detail.length === 0 ? React.createElement("span", { className: "description" }, __("No individual steps recorded for this one.", 'easy-optimizer')) :
                React.createElement("table", { className: "widefat", style: { margin: 0 } }, React.createElement("thead", null, React.createElement("tr", null, React.createElement("th", null, __("Step / hook", 'easy-optimizer')), React.createElement("th", { style: { textAlign: 'right' } }, __("Times run", 'easy-optimizer')), React.createElement("th", { style: { textAlign: 'right' } }, __("Total ms", 'easy-optimizer')), React.createElement("th", { style: { textAlign: 'right' } }, __("Slowest ms", 'easy-optimizer')))), React.createElement("tbody", null, detail.map((r) => React.createElement("tr", { key: r.id }, React.createElement("td", null, React.createElement("code", { style: { fontSize: '12px' } }, r.hook)), React.createElement("td", { style: { textAlign: 'right' } }, nf(r.calls)), React.createElement("td", { style: { textAlign: 'right' } }, nf(Math.round(r.total_ms * 10) / 10)), React.createElement("td", { style: { textAlign: 'right' } }, nf(Math.round(r.max_ms * 10) / 10))))))))
        ];
    })))), cbData && compRows.length > 0 && React.createElement("p", { className: "description", style: { marginTop: '6px', fontSize: '12px' } }, __("Each row is one plugin or theme and the total time spent running its own code while the page was built — heaviest at the top. Click a row to see which steps. \u201CPage render / WordPress core\u201D is the time spent in WordPress itself (templates, options, database) that doesn\u2019t belong to any single plugin.", 'easy-optimizer'))), sub === 'queries' && React.createElement(React.Fragment, null, !qData && React.createElement("p", { className: "description", style: { marginTop: '10px' } }, React.createElement("button", { type: "button", className: "button button-secondary", onClick: () => fetchResults() }, __("Load results", 'easy-optimizer'))), qData && (!qData.rows || qData.rows.length === 0) && React.createElement("p", { className: "description", style: { marginTop: '10px' } }, __("No slow queries recorded yet — run a test above. Fast queries aren't stored.", 'easy-optimizer')), qData && qData.rows && qData.rows.length > 0 && React.createElement("div", { className: "eop-table-scroll" }, React.createElement("table", { className: "widefat striped", style: { marginTop: '10px', minWidth: '640px' } }, React.createElement("thead", null, React.createElement("tr", null, React.createElement("th", null, __("Query (values hidden)", 'easy-optimizer')), React.createElement("th", null, __("Plugin / theme", 'easy-optimizer')), React.createElement("th", { style: { textAlign: 'right' } }, __("Times", 'easy-optimizer')), React.createElement("th", { style: { textAlign: 'right' } }, __("Total ms", 'easy-optimizer')), React.createElement("th", { style: { textAlign: 'right' } }, __("Slowest ms", 'easy-optimizer')))), React.createElement("tbody", null, qData.rows.slice(0, 60).map((r) => React.createElement(React.Fragment, { key: r.id }, React.createElement("tr", { style: { cursor: 'pointer' }, onClick: () => setExpanded(expanded === r.fingerprint ? '' : r.fingerprint) }, React.createElement("td", null, React.createElement("code", { style: { fontSize: '11px' } }, (r.sample_sql || '').slice(0, 110) + ((r.sample_sql || '').length > 110 ? '…' : '')), r.findings && r.findings.length > 0 && React.createElement("span", { style: { marginLeft: '6px', background: '#fef3c7', color: '#92400e', borderRadius: '4px', padding: '1px 6px', fontSize: '10px' } }, sprintf(/* translators: %s: number of tips */ _n('%s tip', '%s tips', r.findings.length, 'easy-optimizer'), r.findings.length))), React.createElement("td", { style: { fontSize: '12px' } }, r.component || '—'), React.createElement("td", { style: { textAlign: 'right' } }, nf(r.hits)), React.createElement("td", { style: { textAlign: 'right', fontWeight: Number(r.total_ms) > 200 ? 700 : 400, color: Number(r.total_ms) > 200 ? 'var(--eop-danger)' : 'inherit' } }, nf(Math.round(r.total_ms))), React.createElement("td", { style: { textAlign: 'right' } }, nf(Math.round(r.max_ms)))), expanded === r.fingerprint && React.createElement("tr", null, React.createElement("td", { colSpan: 5, style: { background: 'var(--eop-bg-alt, #f8fafc)' } }, React.createElement("code", { style: { fontSize: '11px', display: 'block', whiteSpace: 'pre-wrap', margin: '6px 0' } }, r.sample_sql), r.tables_used && React.createElement("p", { className: "description", style: { margin: '4px 0', fontSize: '12px' } }, sprintf(/* translators: %s: list of database tables */ __('Tables: %s', 'easy-optimizer'), r.tables_used)), r.caller && React.createElement("p", { className: "description", style: { margin: '4px 0', fontSize: '12px' } }, __("Comes from: ", 'easy-optimizer'), React.createElement("code", { style: { fontSize: '11px' } }, r.caller)), (r.findings || []).map((f, i) => React.createElement("p", { key: i, style: { margin: '4px 0', fontSize: '12px', color: '#92400e' } }, "\uD83D\uDCA1 " + f))))))))), React.createElement("p", { className: "description", style: { marginTop: '14px', fontSize: '12px' } }, __("Results are kept for 14 days, then cleared automatically.", 'easy-optimizer')))));
}
// ═══════════════════════════════════════════════════
//  SETTINGS PANEL — Import/Export + Delete on Uninstall
// ═══════════════════════════════════════════════════
function SettingsPanel({ settings, onChange, showToast: toast }) {
    const fileRef = useRef(null);
    const [importMsg, setImportMsg] = useState('');
    const [tracking, setTracking] = useState(!!CFG().trackingOptin);
    const toggleTracking = () => {
        const next = !tracking;
        setTracking(next);
        api.post('/tracking', { enabled: next }).then((r) => {
            if (!r || !r.ok) {
                setTracking(!next);
                toast(__('Couldn\'t save. Try again.', 'easy-optimizer'), 'error');
            }
            else {
                // This toggle saves itself instantly (consent must apply
                // immediately) — confirm it, since no Save bar will appear.
                toast(next ? __('Saved — diagnostics sharing enabled', 'easy-optimizer') : __('Saved — diagnostics sharing disabled', 'easy-optimizer'), 'ok');
            }
        }).catch(() => { setTracking(!next); toast(__('Couldn\'t save. Try again.', 'easy-optimizer'), 'error'); });
    };
    // (2.5.7) Keys holding live third-party credentials. NEVER written to an
    // export file: these travel to support inboxes, forum posts, shared drives
    // and repos, because the UI calls the file a configuration backup. The
    // Redis set in particular exported host + port + username + password
    // together — everything needed to connect.
    // Mirrors secret_setting_keys() in class-easyopt-rest-dashboard.php.
    // (2.6.1) The four easyopt_cloud_* credentials are on both lists now: they
    // live in their own option but are still declared in the registry, so the
    // settings payload carries them as empty strings. Exporting those empties
    // and importing them back deleted the real credentials server-side.
    // (2.8.0) The server sends the list (secret_setting_keys()), so the two
    // can no longer drift — they had: the PSI key and the legacy FluxCDN
    // licence were on neither. The literal is only the fallback.
    const SECRET_KEYS = (Array.isArray(CFG().secretKeys) && CFG().secretKeys.length) ? CFG().secretKeys : [
        'easyopt_cf_api_token',
        'easyopt_oc_password',
        'easyopt_oc_username',
        'easyopt_psi_api_key',
        'easyopt_cloud_key',
        'easyopt_cloud_salt',
        'easyopt_cloud_license_key',
    ];
    const exportSettings = () => {
        const exported = { ...settings, _exported_at: new Date().toISOString(), _plugin_version: CFG().version };
        let redacted = 0;
        SECRET_KEYS.forEach((k) => {
            // Delete unconditionally, not only when truthy — an empty value is
            // exactly what must not reach the import side.
            if (k in exported) {
                if (exported[k]) {
                    redacted++;
                }
                delete exported[k];
            }
        });
        exported._redacted_keys = SECRET_KEYS;
        const blob = new Blob([JSON.stringify(exported, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `easy-optimizer-settings-${new Date().toISOString().split('T')[0]}.json`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        toast(redacted
            ? sprintf(/* translators: %s: number of keys */ _n('Settings exported — %s saved key left out for safety. Enter them again on the new site.', 'Settings exported — %s saved keys left out for safety. Enter them again on the new site.', redacted, 'easy-optimizer'), redacted)
            : __('Settings exported', 'easy-optimizer'), 'ok');
    };
    const importSettings = (e) => {
        const file = e.target.files?.[0];
        if (!file)
            return;
        setImportMsg(__('Importing…', 'easy-optimizer'));
        const reader = new FileReader();
        reader.onload = (ev) => {
            try {
                const parsed = JSON.parse(ev.target.result);
                // Remove metadata keys
                delete parsed._exported_at;
                delete parsed._plugin_version;
                api.post('/settings/import', { settings: parsed }).then((r) => {
                    if (r?.success && r?.settings) {
                        // Force full reload of settings
                        window.location.reload();
                    }
                    else {
                        setImportMsg(r?.message || __('Import failed. Nothing changed.', 'easy-optimizer'));
                        setTimeout(() => setImportMsg(''), 4000);
                    }
                }).catch(() => { setImportMsg(__('Import failed. Nothing changed.', 'easy-optimizer')); setTimeout(() => setImportMsg(''), 4000); });
            }
            catch {
                setImportMsg(__('Not an Easy Optimizer export file.', 'easy-optimizer'));
                setTimeout(() => setImportMsg(''), 4000);
            }
        };
        reader.readAsText(file);
        // Reset input so re-importing the same file works
        e.target.value = '';
    };
    return (React.createElement(CardPage, { id: "settings" }, React.createElement(Card, { title: __("Import / Export Settings", 'easy-optimizer'), desc: __("Transfer your Easy Optimizer configuration between sites or create a backup before making changes.", 'easy-optimizer') }, React.createElement(CardActions, null, React.createElement("button", { type: "button", className: "button button-secondary", onClick: exportSettings }, React.createElement(Icon, { id: "download", cls: "eop-icon eop-icon--sm" }), __(" Export Settings", 'easy-optimizer')), React.createElement("button", { type: "button", className: "button button-secondary", onClick: () => fileRef.current?.click() }, React.createElement(Icon, { id: "upload", cls: "eop-icon eop-icon--sm" }), __(" Import Settings", 'easy-optimizer')), React.createElement("input", { ref: fileRef, type: "file", accept: ".json", style: { display: 'none' }, onChange: importSettings }), importMsg && React.createElement("span", { style: { fontSize: '13px', color: importMsg.includes('fail') || importMsg.includes('Invalid') ? 'var(--eop-danger)' : 'var(--eop-text-muted)' } }, importMsg)), React.createElement("p", { className: "description" }, __("Importing will overwrite all current settings and reload the page.", 'easy-optimizer'))), React.createElement(Card, { title: __("Google PageSpeed", 'easy-optimizer'), desc: __("The Dashboard's speed test compares your site's Google PageSpeed score with and without Easy Optimizer's improvements.", 'easy-optimizer') }, React.createElement("div", { className: "easyopt-row" }, React.createElement("label", { htmlFor: "easyopt_psi_api_key" }, __("Google API key ", 'easy-optimizer'), React.createElement("span", { style: { fontWeight: 400, color: 'var(--eop-text-soft, #6b7280)' } }, __("(optional)", 'easy-optimizer'))), React.createElement(SecretInput, { name: "easyopt_psi_api_key", type: "text", settings: settings, onChange: onChange, placeholder: __("Paste your key here for unlimited tests", 'easy-optimizer') }), React.createElement("p", { className: "description" }, __("You get 3 free speed tests a day with no setup. For unlimited tests, get a free Google key: at console.cloud.google.com, create a project, enable “PageSpeed Insights API”, create an API key and paste it above. About 2 minutes.", 'easy-optimizer')))), React.createElement(Card, { title: __("Debug Logging", 'easy-optimizer'), desc: __("Controls what Easy Optimizer records to its Debug Log (open it from the button in the top bar). Logging only happens on rare events, so it has no measurable performance cost.", 'easy-optimizer') }, React.createElement(Check, { name: "easyopt_log_errors", label: __("Log errors", 'easy-optimizer'), bold: true, settings: settings, onChange: onChange, desc: __("Records failures such as cache-write failures, background-task failures, and .htaccess write failures. Recommended — leave enabled.", 'easy-optimizer') }), React.createElement(Check, { name: "easyopt_log_warnings", label: __("Log warnings", 'easy-optimizer'), bold: true, settings: settings, onChange: onChange, desc: __("Records early warnings, like too many cache purges, a stuck preload queue, or .htaccess mode not confirmed. Useful when cache or preload acts up.", 'easy-optimizer') }), React.createElement("div", { style: { marginTop: '18px', padding: '12px 14px', background: 'var(--eop-bg-alt)', border: '1px solid var(--eop-border-soft)', borderRadius: 'var(--eop-radius-sm)' } }, React.createElement("strong", { style: { display: 'block', marginBottom: '6px' } }, __("URL debug switches", 'easy-optimizer')), React.createElement("p", { className: "description", style: { margin: '0 0 8px' } }, __("Add one of these to the end of any page URL to turn off one feature for that single visit — your settings don't change. Handy for finding which feature causes a problem. That visit never uses or fills the page cache, so you always see a fresh page.", 'easy-optimizer')), React.createElement("ul", { style: { margin: '0', paddingLeft: '18px', fontSize: '13px', lineHeight: 1.7 } }, React.createElement("li", null, React.createElement("code", null, "?nooptimize"), __(" — disable ", 'easy-optimizer'), React.createElement("em", null, "all"), __(" optimizations for this visit", 'easy-optimizer')), React.createElement("li", null, React.createElement("code", null, "?nocache"), __(" — skip the page cache for this visit", 'easy-optimizer')), React.createElement("li", null, React.createElement("code", null, "?nodelayjs"), __(" — don't delay/defer JavaScript for this visit", 'easy-optimizer')), React.createElement("li", null, React.createElement("code", null, "?norucss"), __(" — don't apply Reduce unused CSS for this visit", 'easy-optimizer'))), React.createElement("p", { className: "description", style: { margin: '8px 0 0', fontSize: '12px' } }, __("Example: ", 'easy-optimizer'), React.createElement("code", null, "https://example.com/?nodelayjs"), __(" (use ", 'easy-optimizer'), React.createElement("code", null, "&"), __(" instead of ", 'easy-optimizer'), React.createElement("code", null, "?"), __(" if the URL already has a query string, e.g. ", 'easy-optimizer'), React.createElement("code", null, "?ver=2&nooptimize"), ")."))), React.createElement(Card, { title: __("Uninstall Behavior", 'easy-optimizer') }, React.createElement(Check, { name: "easyopt_delete_on_uninstall", label: __("Delete plugin data on uninstall", 'easy-optimizer'), bold: true, settings: settings, onChange: onChange, desc: __("When on, deleting Easy Optimizer also removes its settings, its own database tables, cache files and its advanced-cache.php file. Your posts, products and orders aren't touched. Leave off if you may reinstall.", 'easy-optimizer') })), React.createElement(MasterCard, { name: "easyopt_help_improve", title: __("Help improve Easy Optimizer", 'easy-optimizer'), desc: __("Share your site URL, WordPress, PHP and plugin versions, host and enabled features. No customer or order data. Saves instantly — no need to press Save.", 'easy-optimizer'), on: tracking, onToggle: toggleTracking })));
}
// ═══════════════════════════════════════════════════
//  DEBUG LOG DRAWER (2.1.1)
// ═══════════════════════════════════════════════════
function DebugLogDrawer({ entries, counts, loading, onClose, onClear, onRefresh }) {
    return createElement('div', {
        style: {
            position: 'fixed', top: 0, right: 0, bottom: 0, width: '460px', maxWidth: '100vw',
            background: 'var(--eop-bg, #fff)', boxShadow: '-4px 0 24px rgba(0,0,0,0.12)',
            zIndex: 100000, display: 'flex', flexDirection: 'column', borderLeft: '1px solid var(--eop-border, #e2e8f0)'
        }
    }, createElement('div', {
        style: {
            display: 'flex', alignItems: 'center', justifyContent: 'space-between',
            padding: '16px 20px', borderBottom: '1px solid var(--eop-border, #e2e8f0)',
            flexShrink: 0
        }
    }, createElement('div', { style: { display: 'flex', alignItems: 'center', gap: '10px' } }, createElement('strong', { style: { fontSize: '15px' } }, __('Debug Log', 'easy-optimizer')), counts.errors > 0 && createElement('span', {
        style: { background: '#fef2f2', color: '#dc2626', fontSize: '12px', fontWeight: 600, padding: '2px 8px', borderRadius: '10px' }
    }, sprintf(/* translators: %s: number of errors */ _n('%s error', '%s errors', counts.errors, 'easy-optimizer'), counts.errors)), counts.warnings > 0 && createElement('span', {
        style: { background: '#fffbeb', color: '#d97706', fontSize: '12px', fontWeight: 600, padding: '2px 8px', borderRadius: '10px' }
    }, sprintf(/* translators: %s: number of warnings */ _n('%s warning', '%s warnings', counts.warnings, 'easy-optimizer'), counts.warnings))), createElement('div', { style: { display: 'flex', gap: '6px' } }, createElement('button', { onClick: onRefresh, className: 'eop-btn eop-btn--ghost eop-btn--sm', disabled: loading }, loading ? __('Loading…', 'easy-optimizer') : __('Refresh', 'easy-optimizer')), entries.length > 0 && createElement('button', { onClick: onClear, className: 'eop-btn eop-btn--ghost eop-btn--sm', style: { color: '#dc2626' } }, __('Clear', 'easy-optimizer')), createElement('button', { onClick: onClose, className: 'eop-btn eop-btn--ghost eop-btn--sm' }, '✕'))), createElement('div', {
        style: { flex: 1, overflowY: 'auto', padding: '12px 20px', fontSize: '12.5px', fontFamily: 'ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace', lineHeight: '1.6' }
    }, entries.length === 0
        ? createElement('div', { style: { color: 'var(--eop-text-muted, #94a3b8)', textAlign: 'center', padding: '40px 0', fontSize: '13px', fontFamily: 'inherit' } }, __('No warnings or errors logged.', 'easy-optimizer'))
        : entries.map((e, i) => createElement('div', {
            key: i,
            style: {
                padding: '8px 10px', marginBottom: '4px', borderRadius: '6px',
                background: e.level === 'error' ? '#fef2f2' : '#fffbeb',
                borderLeft: '3px solid ' + (e.level === 'error' ? '#ef4444' : '#f59e0b')
            }
        }, createElement('div', { style: { display: 'flex', justifyContent: 'space-between', marginBottom: '3px' } }, createElement('span', {
            style: { fontWeight: 700, textTransform: 'uppercase', fontSize: '10px', letterSpacing: '0.5px',
                color: e.level === 'error' ? '#dc2626' : '#d97706' }
        }, e.level), createElement('span', { style: { color: '#94a3b8', fontSize: '11px' } }, e.time)), createElement('div', { style: { color: '#334155' } }, createElement('span', { style: { color: '#6366f1', fontWeight: 600 } }, '[' + e.subsystem + '] '), e.message)))));
}
// ═══════════════════════════════════════════════════
//  DEBUG ISSUES DRAWER (2.6.0)
// ═══════════════════════════════════════════════════
// easyopt_debug_switch() (easy-optimizer.php) has read per-request query
// switches for several releases, but nothing in the UI ever mentioned them, so
// the only self-service tools a user had when a page broke were "toggle
// settings one at a time and clear cache" or Safe Mode, which rewrites their
// settings. This panel exposes the switches and, more importantly, turns the
// answer into a next action.
//
// Deliberately limited to the FOUR switches that already exist. Each maps to a
// whole category (everything / cache / JS / CSS), which is the level a
// non-expert can reason about; a longer list would be a worse tool, not a more
// powerful one, and adding switches would mean touching every module's render
// gate for no diagnostic gain.
const EOP_DEBUG_SWITCHES = [
    {
        key: 'nooptimize',
        label: __('All page optimizations', 'easy-optimizer'),
        note: __('Minify, CSS, JS, images, fonts — the whole pipeline', 'easy-optimizer'),
        opt: null,
    },
    {
        key: 'nocache',
        label: __('Page cache', 'easy-optimizer'),
        note: __('Force a fresh render instead of the stored HTML', 'easy-optimizer'),
        opt: 'easyopt_cache',
        tab: 'cache',
        sub: 'page-cache',
    },
    {
        key: 'nodelayjs',
        label: __('Delay / Defer JavaScript', 'easy-optimizer'),
        note: __('The most common cause of broken sliders, menus and forms', 'easy-optimizer'),
        opt: 'easyopt_delay_js',
        tab: 'cssjs',
        sub: 'js',
    },
    {
        key: 'norucss',
        label: __('Reduce unused CSS', 'easy-optimizer'),
        note: __('The most common cause of missing styles and layout shifts', 'easy-optimizer'),
        opt: 'easyopt_unused_css',
        tab: 'cssjs',
        sub: 'css',
    },
];
function eopBuildDebugUrl(base, keys) {
    if (!base) {
        return '';
    }
    const clean = String(base).split('#')[0];
    const list = (keys || []).filter(Boolean);
    if (!list.length) {
        return clean;
    }
    // nocache is emitted FIRST when present. It is matched as a plain substring
    // in the URL-exclusion list, and while 2.6.0 also accepts '&nocache', the
    // leading position stays the most compatible with older drop-in files that
    // a site may not have regenerated yet.
    const ordered = list.slice().sort((a, b) => (a === 'nocache' ? -1 : b === 'nocache' ? 1 : 0));
    // (2.6.0) `eopview` rides along on every generated link. Delay JS and
    // Defer JS skip administrators, and Remove Unused CSS and LCP Preload skip
    // any logged-in user, so without it a test run from an admin session
    // switches off things that were never on — the page looks unchanged and
    // the user concludes, wrongly, that the feature is not the cause. See the
    // easyopt_view_as_visitor block in easy-optimizer.php.
    return clean + (clean.indexOf('?') === -1 ? '?' : '&') + ordered.join('&') + '&eopview=1';
}
function DebugIssuesDrawer({ settings, onClose, switchTab }) {
    const home = CFG().homeUrl || CFG().siteUrl || '';
    const [url, setUrl] = useState(home);
    const [manual, setManual] = useState({});
    const [asked, setAsked] = useState(false);
    const [answered, setAnswered] = useState('');
    const [copied, setCopied] = useState(false);
    const [status, setStatus] = useState(null);
    const [statusBusy, setStatusBusy] = useState(false);
    // One call when the panel opens, one per manual re-check. Two file_exists()
    // server-side; never polled.
    const checkStatus = useCallback((target) => {
        if (!target) {
            return;
        }
        setStatusBusy(true);
        api.get('/debug/url-status?url=' + encodeURIComponent(target))
            .then((r) => setStatus(r || null))
            .finally(() => setStatusBusy(false));
    }, []);
    useEffect(() => { checkStatus(home); }, []);
    const selected = EOP_DEBUG_SWITCHES.filter((s) => manual[s.key]);
    const manualKeys = selected.map((s) => s.key);
    const manualUrl = eopBuildDebugUrl(url, manualKeys);
    // The result step can only name a culprit when exactly ONE feature was
    // switched off. `nooptimize` disables everything at once, so it proves the
    // plugin is involved but not which part.
    const featureOnly = selected.filter((s) => s.key !== 'nooptimize' && s.key !== 'nocache');
    const culprit = (1 === featureOnly.length && featureOnly[0].tab) ? featureOnly[0] : null;
    const open = (target) => {
        if (!target) {
            return;
        }
        window.open(target, '_blank', 'noopener');
        setAsked(true);
        setAnswered('');
    };
    const copy = () => {
        if (!manualUrl) {
            return;
        }
        const done = () => { setCopied(true); setTimeout(() => setCopied(false), 1800); };
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(manualUrl).then(done).catch(() => { });
            return;
        }
        // http:// admin origins get no navigator.clipboard — it is a
        // secure-context API — and plenty of self-hosted installs are exactly
        // that. Fall back rather than silently doing nothing.
        try {
            const ta = document.createElement('textarea');
            ta.value = manualUrl;
            ta.style.position = 'fixed';
            ta.style.opacity = '0';
            document.body.appendChild(ta);
            ta.select();
            document.execCommand('copy');
            document.body.removeChild(ta);
            done();
        }
        catch (e) { /* clipboard unavailable — the field is selectable */ }
    };
    const sectionTitle = (t) => createElement('div', {
        style: {
            fontSize: '11px', fontWeight: 800, letterSpacing: '.07em',
            textTransform: 'uppercase', color: 'var(--eop-mute, #94a3b8)', marginBottom: '8px'
        }
    }, t);
    const divider = () => createElement('div', {
        style: { height: '1px', background: 'var(--eop-line, #e6e8ee)', margin: '18px 0' }
    });
    // ── Cache status line ──
    let statusNode = null;
    if (status) {
        const cacheOff = Number(status.cache_enabled) !== 1;
        const hit = !!status.desktop || !!status.mobile;
        const tone = cacheOff || status.excluded ? 'warn' : (hit ? 'ok' : 'warn');
        const colours = {
            ok: { bg: 'var(--eop-ok-soft, #d1fae5)', fg: 'var(--eop-ok-fg, #047857)', dot: 'var(--eop-ok, #10b981)' },
            warn: { bg: 'var(--eop-warn-soft, #fef3c7)', fg: 'var(--eop-warn-fg, #92400e)', dot: 'var(--eop-warn, #f59e0b)' }
        };
        const c = colours[tone];
        let text;
        if (cacheOff) {
            text = __('Page cache is switched off, so this page is rendered fresh every time.', 'easy-optimizer');
        }
        else if (status.excluded) {
            text = __('This URL matches a cache exclusion rule, so it is never cached.', 'easy-optimizer');
        }
        else if (hit) {
            const both = Number(status.separate_mobile) === 1;
            text = both
                ? sprintf(/* translators: %s: another part of this message */ __('In cache — %s', 'easy-optimizer'), (status.desktop && status.mobile ? __('desktop and mobile', 'easy-optimizer') : (status.desktop ? __('desktop only', 'easy-optimizer') : __('mobile only', 'easy-optimizer'))))
                : __('In cache.', 'easy-optimizer');
        }
        else {
            text = __('Not in cache yet. Visit it once, or run a preload, before judging its speed.', 'easy-optimizer');
        }
        statusNode = createElement('div', {
            style: {
                display: 'flex', alignItems: 'flex-start', gap: '8px', marginTop: '10px',
                padding: '9px 11px', borderRadius: 'var(--eop-r-sm, 8px)',
                background: c.bg, color: c.fg, fontSize: '12.5px', lineHeight: 1.45, fontWeight: 500
            }
        }, createElement('span', {
            style: { width: 7, height: 7, borderRadius: '50%', background: c.dot, flexShrink: 0, marginTop: '6px' }
        }), createElement('span', null, text));
    }
    // ── Result capture ──
    // Only appears once a test link has actually been opened. Kept to a single
    // question, because the value of this panel is not the URL builder — it is
    // turning "yes, that fixed it" into the exclusion field that makes the fix
    // permanent.
    let resultNode = null;
    if (asked) {
        resultNode = createElement('div', { style: { marginTop: '14px' } }, !answered && createElement('div', null, createElement('div', {
            style: { fontSize: '13px', fontWeight: 700, marginBottom: '8px' }
        }, __('Did that fix the problem?', 'easy-optimizer')), createElement('div', { style: { display: 'flex', gap: '8px' } }, createElement('button', {
            type: 'button', className: 'eop-btn eop-btn--soft eop-btn--sm', onClick: () => { setAnswered('yes'); api.post('/cloud/event', { event: 'debug_issue_result', feature: manualKeys.join(','), result: 'fixed' }); }
        }, __('Yes', 'easy-optimizer')), createElement('button', {
            type: 'button', className: 'eop-btn eop-btn--ghost eop-btn--sm', onClick: () => { setAnswered('no'); api.post('/cloud/event', { event: 'debug_issue_result', feature: manualKeys.join(','), result: 'not_fixed' }); }
        }, __('No, still broken', 'easy-optimizer')))), answered && createElement('div', {
            style: {
                border: '1px solid ' + ('yes' === answered ? 'var(--eop-ok, #10b981)' : 'var(--eop-warn, #f59e0b)'),
                background: 'yes' === answered ? 'var(--eop-ok-soft, #d1fae5)' : 'var(--eop-warn-soft, #fef3c7)',
                borderRadius: 'var(--eop-r-sm, 8px)', padding: '12px 13px'
            }
        }, createElement('div', {
            style: { fontSize: '12.5px', lineHeight: 1.5, color: 'var(--eop-text, #0f172a)' }
        }, 'yes' === answered
            ? (culprit
                ? createElement('span', null, createElement('strong', null, sprintf(/* translators: %s: setting name */ __('%s is the cause.', 'easy-optimizer'), culprit.label)), __(' Add the file or selector that breaks to its exclusion list to keep the fix.', 'easy-optimizer'))
                : __('Easy Optimizer is involved. Switch one item off at a time to find which.', 'easy-optimizer'))
            : (manual.nooptimize
                ? __('With every page optimization off the page is still wrong, so the cause is your theme, another plugin, or the server.', 'easy-optimizer')
                : __('Try another switch, or tick "All page optimizations" to rule Easy Optimizer out entirely.', 'easy-optimizer'))), createElement('div', {
            style: { display: 'flex', gap: '8px', marginTop: '10px', flexWrap: 'wrap' }
        }, 'yes' === answered && culprit && createElement('button', {
            type: 'button', className: 'eop-btn eop-btn--primary eop-btn--sm',
            onClick: () => { switchTab(culprit.tab, culprit.sub || undefined); onClose(); }
        }, sprintf(/* translators: %s: setting name */ __('Open %s settings', 'easy-optimizer'), culprit.label)), createElement('button', {
            type: 'button', className: 'eop-btn eop-btn--ghost eop-btn--sm',
            onClick: () => { setAsked(false); setAnswered(''); }
        }, __('Test something else', 'easy-optimizer')))));
    }
    return createElement('div', {
        style: {
            position: 'fixed', top: 0, right: 0, bottom: 0, width: '460px', maxWidth: '100vw',
            background: 'var(--eop-bg, #fff)', boxShadow: '-4px 0 24px rgba(0,0,0,0.12)',
            zIndex: 100000, display: 'flex', flexDirection: 'column',
            borderLeft: '1px solid var(--eop-border, #e2e8f0)'
        }
    }, 
    // Header — mirrors DebugLogDrawer so the two read as one family.
    createElement('div', {
        style: {
            display: 'flex', alignItems: 'center', justifyContent: 'space-between',
            padding: '16px 20px', borderBottom: '1px solid var(--eop-border, #e2e8f0)', flexShrink: 0
        }
    }, createElement('div', { style: { display: 'flex', alignItems: 'center', gap: '10px' } }, createElement(Icon, { id: 'wrench', cls: 'eop-icon eop-icon--sm' }), createElement('strong', { style: { fontSize: '15px' } }, __('Debug Issues', 'easy-optimizer'))), createElement('button', {
        onClick: onClose, className: 'eop-btn eop-btn--ghost eop-btn--sm', 'aria-label': __('Close', 'easy-optimizer')
    }, '✕')), 
    // Body
    createElement('div', { style: { flex: 1, overflowY: 'auto', padding: '18px 20px' } }, 
    // ── 1. Which page ──
    sectionTitle(__('Page to test', 'easy-optimizer')), createElement('input', {
        type: 'url', value: url, spellCheck: false,
        onChange: (e) => setUrl(e.target.value),
        onBlur: () => checkStatus(url),
        style: { width: '100%', boxSizing: 'border-box', fontSize: '13px' },
        placeholder: home
    }), statusBusy
        ? createElement('div', { style: { marginTop: '10px', fontSize: '12px', color: 'var(--eop-mute, #94a3b8)' } }, __('Checking cache status…', 'easy-optimizer'))
        : statusNode, divider(), 
    // ── 2. The switches. This IS the tool; everything else supports it. ──
    sectionTitle(__('Switch things off yourself', 'easy-optimizer')), createElement('div', null, EOP_DEBUG_SWITCHES.map((s) => {
        // A feature that is already off cannot be the cause, so its switch
        // would prove nothing. Shown greyed rather than hidden: a user whose
        // settings drifted needs to see that it IS off, and a panel that
        // changes shape between sites is harder to compare in a support
        // thread. nooptimize has no single setting behind it (opt: null) and
        // is therefore always available.
        const off = s.opt ? Number(settings[s.opt]) !== 1 : false;
        return createElement('label', {
            key: s.key,
            style: {
                display: 'flex', alignItems: 'flex-start', gap: '10px', padding: '9px 0',
                borderBottom: '1px solid var(--eop-line-soft, #f0f2f6)',
                cursor: off ? 'not-allowed' : 'pointer', opacity: off ? 0.55 : 1
            }
        }, createElement('input', {
            type: 'checkbox', checked: !!manual[s.key], disabled: off,
            style: { margin: '2px 0 0' },
            onChange: () => setManual((p) => ({ ...p, [s.key]: !p[s.key] }))
        }), createElement('span', null, createElement('span', {
            style: { display: 'block', fontSize: '13px', fontWeight: 600 }
        }, s.label, off && createElement('span', {
            style: { marginLeft: '6px', fontSize: '11px', fontWeight: 600, color: 'var(--eop-mute, #94a3b8)' }
        }, __('· already off', 'easy-optimizer'))), createElement('span', {
            style: { display: 'block', fontSize: '11.5px', color: 'var(--eop-text-muted, #475569)', marginTop: '2px', lineHeight: 1.4 }
        }, s.note)));
    })), 
    // ── 3. The generated URL ──
    manualKeys.length > 0 && createElement('div', { style: { marginTop: '14px' } }, createElement('div', {
        style: {
            fontFamily: 'ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace',
            fontSize: '11.5px', wordBreak: 'break-all', background: 'var(--eop-bg-alt, #f6f7f9)',
            border: '1px solid var(--eop-line, #e6e8ee)', borderRadius: 'var(--eop-r-sm, 8px)',
            padding: '10px 11px', color: 'var(--eop-text, #0f172a)', lineHeight: 1.5
        }
    }, manualUrl), createElement('div', { style: { display: 'flex', gap: '8px', marginTop: '9px' } }, createElement('button', {
        type: 'button', className: 'eop-btn eop-btn--soft eop-btn--sm', onClick: () => open(manualUrl)
    }, __('Open in new tab', 'easy-optimizer')), createElement('button', {
        type: 'button', className: 'eop-btn eop-btn--ghost eop-btn--sm', onClick: copy
    }, copied ? __('Copied', 'easy-optimizer') : __('Copy link', 'easy-optimizer')))), 
    // ── 4. Result capture — the step that turns an answer into a fix ──
    resultNode, divider(), 
    // ── 5. Why these links work from a logged-in session ──
    // Replaces the old "use a private window" instruction. Every generated
    // link carries &eopview=1, which makes this one request render the way a
    // logged-out visitor sees it (see easy-optimizer.php).
    createElement('div', {
        style: {
            display: 'flex', gap: '9px', alignItems: 'flex-start', padding: '11px 12px',
            background: 'var(--eop-brand-soft-2, #f4f2ff)', border: '1px solid var(--eop-brand-soft, #eeebff)',
            borderRadius: 'var(--eop-r-sm, 8px)'
        }
    }, createElement(Icon, { id: 'info', cls: 'eop-icon eop-icon--sm' }), createElement('div', {
        style: { fontSize: '12.5px', lineHeight: 1.5, color: 'var(--eop-text, #0f172a)' }
    }, createElement('strong', null, __('These links show the visitor version.', 'easy-optimizer')), __(' Normally some optimizations are skipped while you are logged in, so no private window is needed — just open the link.', 'easy-optimizer')))));
}
// ═══════════════════════════════════════════════════
//  MAIN APP
// ═══════════════════════════════════════════════════
// ═══════════════════════════════════════════════════
//  OBJECT CACHE PANEL (2.4.7)
// ═══════════════════════════════════════════════════
function ocBytes(n) {
    if (!n || n <= 0)
        return '—';
    const u = [__('B', 'easy-optimizer'), __('KB', 'easy-optimizer'), __('MB', 'easy-optimizer'), __('GB', 'easy-optimizer'), __('TB', 'easy-optimizer')];
    let i = 0, v = n;
    while (v >= 1024 && i < u.length - 1) {
        v /= 1024;
        i++;
    }
    return v.toFixed(v >= 10 || i === 0 ? 0 : 1) + ' ' + u[i];
}
function OcChip({ ok, label, note, tone }) {
    var t = tone || (ok ? 'ok' : 'off');
    var palette = {
        ok: { fg: '#0c9d57', bg: 'rgba(12,157,87,.10)', dot: '#0c9d57' },
        warn: { fg: '#b45309', bg: 'rgba(217,119,6,.12)', dot: '#f59e0b' },
        off: { fg: 'var(--eop-text-muted, #6b7280)', bg: 'var(--eop-bg-alt, #f6f7f9)', dot: '#c4c8cf' }
    }[t];
    return React.createElement("span", { style: {
            display: 'inline-flex', alignItems: 'center', gap: '6px',
            padding: '4px 10px', borderRadius: '20px', fontSize: '12px', fontWeight: 600,
            border: '1px solid var(--eop-border, #e3e5e8)',
            background: palette.bg,
            color: palette.fg,
        } }, React.createElement("span", { style: { width: '8px', height: '8px', borderRadius: '50%', background: palette.dot } }), label, note ? React.createElement("span", { style: { opacity: .7, fontWeight: 400 } }, note) : null);
}
function OcRedisWarning({ error, errorCode, errorHint, onCloudways, wooActive }) {
    // Title + guidance branch on the server-side error classification, so we
    // never tell someone with a NOAUTH error that "no server is running".
    const titles = {
        auth_required: __('Redis needs a password', 'easy-optimizer'),
        auth_failed: __('Wrong Redis username or password', 'easy-optimizer'),
        auth_noperm: __('Redis user lacks permission', 'easy-optimizer'),
        bad_database: __("This database number doesn't exist on your Redis server. Use the one your host gave you (often 0).", 'easy-optimizer'),
        loading: __('Redis is starting up', 'easy-optimizer'),
        ext_missing: __('Redis client missing', 'easy-optimizer'),
        no_server: __("Redis isn't connected", 'easy-optimizer'),
    };
    const title = titles[errorCode] || __("Redis isn't connected", 'easy-optimizer');
    const isAuth = errorCode === 'auth_required' || errorCode === 'auth_failed' || errorCode === 'auth_noperm';
    // "No server reachable" and the unknown/unclassified bucket both mean the
    // same thing to a site owner — nothing is answering — so they share the
    // promo block below. The 6 specific codes (auth*, bad_database, loading,
    // ext_missing) keep their own hint and show NO promo.
    const isNoServer = errorCode === 'no_server' || !errorCode;
    // The hosting suggestion is shown only for no_server/unknown AND only when
    // the site isn't already on Cloudways (they'd just add Redis in-console).
    const showHostCta = isNoServer && !onCloudways;
    return React.createElement("div", { style: { marginTop: '14px', padding: '14px 16px', borderRadius: '10px', background: 'rgba(217,119,6,.08)', border: '1px solid rgba(217,119,6,.35)' } }, React.createElement("div", { style: { display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 700, color: '#b45309', marginBottom: '6px', fontSize: '14px' } }, React.createElement(Icon, { id: "warn", cls: "eop-icon eop-icon--sm" }), title), 
    // Actionable hint from the server-side classifier. For no_server/
    // unknown when a hosting suggestion will follow, we lead with the
    // promo copy instead of the generic classifier line (they say the
    // same thing; the promo copy says it better). Auth cases keep the
    // classifier hint plus the ACL tip.
    React.createElement("p", { style: { margin: '0 0 8px', fontSize: '13px', color: 'var(--eop-text, #374151)', lineHeight: 1.55 } }, showHostCta
        ? React.createElement(Fragment, null, __("Most shared hosting can talk to Redis but doesn't run a Redis server, so there's nothing to connect to. Ask your host. ", 'easy-optimizer'), wooActive
            ? __("Redis keeps sessions and frequently accessed data in memory, helping deliver a faster checkout experience. ", 'easy-optimizer')
            : __("Redis-ready hosting takes load off your database and speeds up your site. ", 'easy-optimizer'), React.createElement("a", { href: "https://www.cloudways.com/en/wordpress-hosting.php?id=662383&a_bid=4869f424#basic", target: "_blank", rel: "sponsored nofollow noopener", style: { color: 'var(--eop-accent, #5b4ee8)', fontWeight: 700, textDecoration: 'underline', whiteSpace: 'nowrap' } }, __("Try Redis-Ready Hosting \u2192", 'easy-optimizer')))
        : React.createElement(Fragment, null, errorHint || __("Redis could not be reached with the current settings. Check the connection details below, then use Test Connection.", 'easy-optimizer'), isAuth ? React.createElement(Fragment, null, " ", React.createElement("strong", null, __("Tip:", 'easy-optimizer')), __(" on Cloudways and other hosts with Redis 6+ ACL, copy the Username, Password and Database number from your hosting panel into the connection fields.", 'easy-optimizer')) : null)), 
    // Raw error for support/debugging — small and unmissable-by-devs.
    error ? React.createElement("p", { style: { margin: onCloudways && isNoServer ? '0 0 8px' : 0, fontSize: '12px', color: 'var(--eop-text-muted, #6b7280)', fontFamily: 'var(--eop-mono, monospace)', lineHeight: 1.5, wordBreak: 'break-word' } }, error) : null, (onCloudways && isNoServer)
        ? React.createElement("p", { style: { margin: 0, fontSize: '13px', color: 'var(--eop-text-soft, #6b7280)', lineHeight: 1.55 } }, __("Your Cloudways server can run Redis: add it in the Cloudways console, then enter its details here (or a developer can set WP_REDIS_* in wp-config.php).", 'easy-optimizer'))
        : null);
}
function OcStat({ label, value }) {
    return React.createElement("div", { style: { display: 'flex', justifyContent: 'space-between', padding: '9px 0', borderBottom: '1px solid var(--eop-border, #eceef2)', fontSize: '13px' } }, React.createElement("span", { style: { color: 'var(--eop-text-muted, #6b7280)' } }, label), React.createElement("span", { style: { fontWeight: 600, fontFamily: 'var(--eop-mono, monospace)' } }, value));
}
function ObjectCachePanel({ settings, onChange, showToast }) {
    const on = Number(settings.easyopt_object_cache) === 1;
    const [status, setStatus] = useState(null);
    const [loading, setLoading] = useState(true);
    const [busy, setBusy] = useState('');
    const [msg, setMsg] = useState('');
    const [msgColor, setMsgColor] = useState('');
    const load = useCallback(() => {
        setLoading(true);
        api.get('/objectcache/status').then((r) => {
            if (r && r.status)
                setStatus(r.status);
            setLoading(false);
        }).catch(() => setLoading(false));
    }, []);
    useEffect(() => { load(); }, []);
    // Refresh status once after a save that touched Object Cache settings — no
    // polling (a dead Redis would hang each poll ~1s). The drop-in is installed
    // server-side during the save, so this next request reflects the new state.
    useEffect(() => {
        const onSaved = (e) => {
            const ks = (e && e.detail && e.detail.keys) || [];
            if (ks.some((k) => k === 'easyopt_object_cache' || k.indexOf('easyopt_oc_') === 0)) {
                load();
            }
        };
        window.addEventListener('easyopt:saved', onSaved);
        return () => window.removeEventListener('easyopt:saved', onSaved);
    }, []);
    const doFlush = () => {
        setBusy('flush');
        api.post('/objectcache/flush').then((r) => {
            setBusy('');
            if (r && r.status)
                setStatus(r.status);
            if (showToast)
                showToast(r && r.message ? r.message : __('Done', 'easy-optimizer'), r && r.success ? 'ok' : 'error');
        }).catch(() => { setBusy(''); if (showToast)
            showToast(__('Flush failed', 'easy-optimizer'), 'error'); });
    };
    const doTest = () => {
        setBusy('test');
        setMsg(__('Testing…', 'easy-optimizer'));
        setMsgColor('');
        api.post('/objectcache/test', {
            client: settings.easyopt_oc_client || 'auto',
            host: settings.easyopt_oc_host || '',
            port: settings.easyopt_oc_port || '',
            username: settings.easyopt_oc_username || '',
            password: settings.easyopt_oc_password || '',
            database: settings.easyopt_oc_database || '',
            prefix: settings.easyopt_oc_prefix || '',
            tls: Number(settings.easyopt_oc_tls) === 1 ? 1 : 0,
        }).then((r) => {
            setBusy('');
            setMsg(r && r.message ? r.message : (r && r.success ? 'OK' : __('Failed', 'easy-optimizer')));
            setMsgColor(r && r.success ? 'var(--eop-success)' : 'var(--eop-danger)');
            load();
        }).catch(() => { setBusy(''); setMsg(__('Test failed', 'easy-optimizer')); setMsgColor('var(--eop-danger)'); });
    };
    const d = (status && status.detect) || {};
    const foreign = !!d.dropin_foreign;
    const ocActive = !!(status && status.active);
    const ocConnected = !!(status && status.connected);
    const redisDown = ocActive && !ocConnected && !!d.dropin_ours;
    const onCloudways = !!(CFG().onCloudways);
    const configSources = (status && status.config_sources) || {};
    const lockedKeys = Object.keys(configSources);
    const hasWrc = !!(status && status.has_wp_redis_config);
    return React.createElement(CardPage, { id: "objectcache" }, foreign && React.createElement(DepWarning, { message: sprintf(/* translators: %s: another part of this message */ __('Another object-cache drop-in (%s) is installed. Easy Optimizer is deferring to it and will not overwrite it — you can still flush from here.', 'easy-optimizer'), d.foreign_name || 'unknown') }), React.createElement(MasterCard, { name: "easyopt_object_cache", title: __("Object cache (Redis)", 'easy-optimizer'), badge: React.createElement(CardBadge, { tone: "muted", text: __("Needs Redis on your hosting", 'easy-optimizer') }), desc: foreign ? __("Off because another plugin's object cache is installed. Turn that one off to use Easy Optimizer's.", 'easy-optimizer') : __("Connects WordPress to Redis so repeated database lookups come from memory. Turn off to go back to WordPress's built-in cache.", 'easy-optimizer'), on: on, disabled: foreign, settings: settings, onChange: onChange }, React.createElement(Collapsible, { title: __("Connection settings (optional — defaults to localhost)", 'easy-optimizer') }, React.createElement("p", { className: "description", style: { marginTop: 0 } }, __("Blank fields connect to Redis on this server. If your host set WP_REDIS_* or WP_REDIS_CONFIG in wp-config.php, those win and you can leave these blank.", 'easy-optimizer')), lockedKeys.length > 0 && React.createElement("div", { style: { margin: '0 0 12px', padding: '10px 14px', borderRadius: '8px', background: 'rgba(91,78,232,.07)', border: '1px solid rgba(91,78,232,.25)', fontSize: '13px', color: 'var(--eop-text, #374151)', lineHeight: 1.55 } }, React.createElement("strong", null, __("Managed by wp-config.php: ", 'easy-optimizer')), lockedKeys.join(', '), hasWrc ? __(" — found a WP_REDIS_CONFIG array (Object Cache Pro format, common on Cloudways). Easy Optimizer uses it automatically; the matching fields below are ignored.", 'easy-optimizer') : __(" — these override the matching fields below.", 'easy-optimizer')), React.createElement(SelectField, { name: "easyopt_oc_client", label: __("Client", 'easy-optimizer'), settings: settings, onChange: onChange, options: [
            { value: 'auto', label: __('Auto (Relay → PhpRedis → Predis)', 'easy-optimizer') },
            { value: 'relay', label: __('Relay', 'easy-optimizer') },
            { value: 'phpredis', label: __('PhpRedis', 'easy-optimizer') },
            { value: 'predis', label: __('Predis (built in — nothing to install)', 'easy-optimizer') },
        ] }), React.createElement("div", { className: "easyopt-row" }, React.createElement("label", { htmlFor: "easyopt_oc_host" }, __("Host", 'easy-optimizer')), React.createElement("input", { type: "text", id: "easyopt_oc_host", name: "easyopt_oc_host", value: settings.easyopt_oc_host || '', placeholder: __("127.0.0.1 or /path/to/redis.sock", 'easy-optimizer'), onChange: (e) => onChange('easyopt_oc_host', e.target.value), style: { fontFamily: 'monospace' } }), React.createElement("p", { className: "description" }, __("The Redis address from your host: hostname, IP or socket path (starts with /).", 'easy-optimizer'))), React.createElement("div", { className: "easyopt-row" }, React.createElement("label", { htmlFor: "easyopt_oc_port" }, __("Port", 'easy-optimizer')), React.createElement("input", { type: "number", id: "easyopt_oc_port", name: "easyopt_oc_port", value: settings.easyopt_oc_port || '', placeholder: "6379", onChange: (e) => onChange('easyopt_oc_port', e.target.value), style: { fontFamily: 'monospace' } })), React.createElement("div", { className: "easyopt-row" }, React.createElement("label", { htmlFor: "easyopt_oc_username" }, __("Username", 'easy-optimizer')), React.createElement("input", { type: "text", id: "easyopt_oc_username", name: "easyopt_oc_username", value: settings.easyopt_oc_username || '', autoComplete: "off", placeholder: __("(leave blank unless your host gave one)", 'easy-optimizer'), onChange: (e) => onChange('easyopt_oc_username', e.target.value), style: { fontFamily: 'monospace' } }), React.createElement("p", { className: "description" }, __("Leave blank unless your host gave you a Redis username (e.g. Cloudways). Password-only servers don't need it.", 'easy-optimizer'))), React.createElement("div", { className: "easyopt-row" }, React.createElement("label", { htmlFor: "easyopt_oc_password" }, __("Password", 'easy-optimizer')), React.createElement(SecretInput, { name: "easyopt_oc_password", settings: settings, onChange: onChange, placeholder: __("(none)", 'easy-optimizer'), style: { fontFamily: 'monospace' } })), React.createElement("div", { className: "easyopt-row" }, React.createElement("label", { htmlFor: "easyopt_oc_database" }, __("Database (number)", 'easy-optimizer')), React.createElement("input", { type: "number", id: "easyopt_oc_database", name: "easyopt_oc_database", value: settings.easyopt_oc_database || '', placeholder: "0", onChange: (e) => onChange('easyopt_oc_database', e.target.value), style: { fontFamily: 'monospace' } })), React.createElement("div", { className: "easyopt-row" }, React.createElement("label", { htmlFor: "easyopt_oc_prefix" }, __("Key prefix", 'easy-optimizer')), React.createElement("input", { type: "text", id: "easyopt_oc_prefix", name: "easyopt_oc_prefix", value: settings.easyopt_oc_prefix || '', placeholder: "auto", onChange: (e) => onChange('easyopt_oc_prefix', e.target.value), style: { fontFamily: 'monospace' } })), React.createElement(Check, { name: "easyopt_oc_tls", label: __("Use TLS (rediss://)", 'easy-optimizer'), bold: true, settings: settings, onChange: onChange, desc: __("Turn on only if your Redis provider requires it (e.g. Upstash, DigitalOcean, Azure).", 'easy-optimizer') }), React.createElement(CardActions, null, React.createElement("button", { type: "button", className: "button button-secondary", onClick: doTest, disabled: busy === 'test' }, busy === 'test' ? __('Testing…', 'easy-optimizer') : __('Test Connection', 'easy-optimizer')), msg && React.createElement("span", { style: { color: msgColor, fontSize: '13px' } }, msg)))), React.createElement("div", { className: "eop-card" }, React.createElement("div", { className: "eop-card__header" }, React.createElement("div", null, React.createElement("div", { className: "eop-card__kicker" }, __("Status", 'easy-optimizer')), React.createElement("div", { className: "eop-card__title" }, __("Redis & environment", 'easy-optimizer'))), React.createElement("button", { type: "button", className: "button button-secondary button-small", onClick: load, disabled: loading }, loading ? __('Refreshing…', 'easy-optimizer') : __('Refresh', 'easy-optimizer'))), (loading && !status)
        ? React.createElement("div", { className: "eop-spinner", style: { margin: '20px auto' } })
        : React.createElement(Fragment, null, React.createElement("div", { style: { display: 'flex', flexWrap: 'wrap', gap: '8px', margin: '6px 0 16px' } }, React.createElement(OcChip, { tone: ocActive ? (ocConnected ? 'ok' : 'warn') : 'off', label: ocActive ? (ocConnected ? __('Object cache active', 'easy-optimizer') : __('On — Redis not connected', 'easy-optimizer')) : __('Not active', 'easy-optimizer') }), React.createElement(OcChip, { ok: !!d.phpredis, label: __('PhpRedis', 'easy-optimizer'), note: d.phpredis && d.phpredis_version ? 'v' + d.phpredis_version : '' }), React.createElement(OcChip, { ok: !!d.relay, label: __('Relay', 'easy-optimizer') }), React.createElement(OcChip, { ok: !!d.predis, label: __('Predis', 'easy-optimizer') }), React.createElement(OcChip, { ok: !!d.igbinary, label: 'igbinary' }), React.createElement(OcChip, { ok: !!d.dropin_present, label: d.dropin_ours ? __('Drop-in: Easy Optimizer', 'easy-optimizer') : (d.dropin_foreign ? sprintf(/* translators: %s: another part of this message */ __('Drop-in: %s', 'easy-optimizer'), (d.foreign_name || 'other')) : __('Drop-in: none', 'easy-optimizer')) }), d.plugin ? React.createElement(OcChip, { ok: true, label: d.plugin }) : null), status ? React.createElement("div", null, React.createElement(OcStat, { label: __('Provider', 'easy-optimizer'), value: status.provider || '—' }), React.createElement(OcStat, { label: __('Connection', 'easy-optimizer'), value: status.connected ? (status.client || 'connected') : 'not connected' }), React.createElement(OcStat, { label: __('Redis version', 'easy-optimizer'), value: status.redis_version || '—' }), React.createElement(OcStat, { label: __('Memory used', 'easy-optimizer'), value: ocBytes(status.memory_used) }), React.createElement(OcStat, { label: __('Memory limit', 'easy-optimizer'), value: ocBytes(status.memory_total) }), React.createElement(OcStat, { label: __('Database', 'easy-optimizer'), value: String(status.database) }), React.createElement(OcStat, { label: __('Key prefix', 'easy-optimizer'), value: status.prefix || '—' }), (status.hits !== null && status.hits !== undefined) ? React.createElement(OcStat, { label: ocConnected ? __('Hits / misses (this page load)', 'easy-optimizer') : __('Runtime hits / misses (not Redis)', 'easy-optimizer'), value: status.hits + ' / ' + status.misses }) : null, (redisDown ? React.createElement(OcRedisWarning, { error: status.error, errorCode: status.error_code || '', errorHint: status.error_hint || '', onCloudways: onCloudways, wooActive: !!(CFG().wooActive) }) : ((on && status.error) ? React.createElement("p", { className: "description", style: { color: 'var(--eop-danger)', marginTop: '10px' } }, status.error) : null))) : null, React.createElement("div", { style: { marginTop: '14px' } }, React.createElement("button", { type: "button", className: "button button-secondary", onClick: doFlush, disabled: busy === 'flush' || !(status && status.active) }, busy === 'flush' ? __('Flushing…', 'easy-optimizer') : __('Flush Object Cache', 'easy-optimizer'))))));
}
function App() {
    const init = CFG();
    // Which section is open, and the tab last used in each section.
    const [nav, setNav] = useState(() => {
        // (2.9.0) ?eo_tab=speed&eo_sub=visitors opens a page directly (the
        // posts list's Speed column and the Speed Report mails link here).
        const q = new URLSearchParams(window.location.search);
        const [t, sub] = q.get('eo_tab') ? resolveRoute(q.get('eo_tab'), q.get('eo_sub') || undefined) : resolveRoute(localStorage.getItem('easyopt_tab') || 'dashboard');
        let subs = {};
        try {
            subs = JSON.parse(localStorage.getItem('easyopt_subs')) || {};
        }
        catch (e) { /* nothing stored yet */ }
        return { tab: t, subs: sub ? { ...subs, [t]: sub } : subs };
    });
    const tab = nav.tab;
    useEffect(() => {
        localStorage.setItem('easyopt_tab', nav.tab);
        localStorage.setItem('easyopt_subs', JSON.stringify(nav.subs));
    }, [nav]);
    const [settings, setSettings] = useState(init.settings || {});
    const [baseline, setBaseline] = useState(init.settings || {});
    // FluxCDN connect/disconnect writes settings server-side directly, then
    // returns the authoritative values. Adopt them into BOTH settings and
    // baseline so fields read as saved (not dirty) and survive reload.
    const applyServerSettings = useCallback((changes) => {
        setSettings((p) => ({ ...p, ...changes }));
        setBaseline((b) => ({ ...b, ...changes }));
    }, []);
    const [saving, setSaving] = useState(false);
    const [latestStats, setLatestStats] = useState(null);
    const [toast, setToast] = useState({ text: '', kind: '' });
    const [logOpen, setLogOpen] = useState(false);
    const [debugOpen, setDebugOpen] = useState(false); // (2.6.0) Debug Issues drawer
    const [logEntries, setLogEntries] = useState([]);
    const [logCounts, setLogCounts] = useState({ warnings: 0, errors: 0, total: 0 });
    const [logLoading, setLogLoading] = useState(false);
    const [safeMode, setSafeMode] = useState(!!init.safeMode);
    const [safeBusy, setSafeBusy] = useState(false);
    const toggleSafeMode = useCallback(() => {
        if (safeBusy)
            return;
        const next = !safeMode;
        setSafeBusy(true);
        api.post('/safe-mode', { enable: next }).then((r) => {
            if (r && r.ok) {
                // Settings changed wholesale — reload so every panel reflects them.
                window.location.reload();
            }
            else {
                setSafeBusy(false);
            }
        }).catch(() => setSafeBusy(false));
    }, [safeMode, safeBusy]);
    const fetchLog = useCallback(() => {
        setLogLoading(true);
        api.get('/debug-log').then((data) => {
            if (data) {
                setLogEntries(data.entries || []);
                setLogCounts(data.counts || { warnings: 0, errors: 0, total: 0 });
            }
            setLogLoading(false);
        });
    }, []);
    const clearLog = useCallback(() => {
        api.post('/debug-log/clear').then(() => {
            setLogEntries([]);
            setLogCounts({ warnings: 0, errors: 0, total: 0 });
        });
    }, []);
    // Fetch log counts on mount (lightweight).
    useEffect(() => { fetchLog(); }, []);
    const dirty = useMemo(() => {
        const d = {};
        for (const k of Object.keys(settings)) {
            if (String(settings[k]) !== String(baseline[k]))
                d[k] = settings[k];
        }
        return d;
    }, [settings, baseline]);
    const showToast = (text, kind) => { setToast({ text, kind }); setTimeout(() => setToast({ text: '', kind: '' }), 2500); };
    const onChange = useCallback((name, value) => {
        setSettings((p) => ({ ...p, [name]: value }));
    }, []);
    const saveOne = useCallback((name, value) => {
        setSettings((p) => ({ ...p, [name]: value }));
        api.post('/settings', { changes: { [name]: value } }).then((r) => {
            adoptSecrets(r);
            if (r?.settings) {
                setBaseline((b) => ({ ...b, [name]: r.settings[name] }));
            }
        });
    }, []);
    // (2.9.0) Several keys in ONE request: parallel saveOne calls each
    // read-modify-write the whole settings row and can undo each other.
    const saveMany = useCallback((changes) => {
        setSettings((p) => ({ ...p, ...changes }));
        return api.post('/settings', { changes: changes }).then((r) => {
            adoptSecrets(r);
            if (r?.settings) {
                setBaseline((b) => {
                    const n = { ...b };
                    for (const k of Object.keys(changes))
                        n[k] = r.settings[k];
                    return n;
                });
            }
            return r;
        });
    }, []);
    const [psiData, setPsiData] = useState(null);
    const psiPollRef = useRef(null);
    // Loopback-blocked fallback (2.5.5): when the job has been 'running' for
    // ~15s and cron never checked in (no cron_seen), wp-cron's loopback is
    // blocked (typically a firewall such as Sucuri challenging the server's
    // request to its own domain). Drive the job from this browser session
    // instead via /psi/run-step. Fire once per job (keyed by job.started).
    const psiFallbackRef = useRef(0);
    const maybeRunViaBrowser = (rr) => {
        const j = rr && rr.job;
        if (!j || j.status !== 'running' || j.cron_seen)
            return;
        const age = Math.floor(Date.now() / 1000) - (Number(j.started) || 0);
        if (age < 15 || psiFallbackRef.current === Number(j.started))
            return;
        psiFallbackRef.current = Number(j.started);
        api.post('/psi/run-step', {}).then((sr) => { if (sr && sr.job)
            setPsiData((cur) => ({ ...cur, job: sr.job })); });
    };
    const refreshPsi = useCallback(() => api.get('/psi/data').then((r) => {
        setPsiData(r);
        const running = r && r.job && r.job.status === 'running';
        if (running && !psiPollRef.current) {
            // (2.9.1) One request at a time: a slow answer is not stacked
            // under the next tick's.
            let inFlight = false;
            psiPollRef.current = setInterval(() => {
                if (inFlight) {
                    return;
                }
                inFlight = true;
                api.get('/psi/data').then((rr) => {
                    inFlight = false;
                    setPsiData(rr);
                    maybeRunViaBrowser(rr);
                    if (!rr.job || rr.job.status !== 'running') {
                        clearInterval(psiPollRef.current);
                        psiPollRef.current = null;
                        if (rr.job && rr.job.status === 'done')
                            showToast(__('Speed test complete.', 'easy-optimizer'), 'ok');
                        else if (rr.job && rr.job.status === 'partial')
                            showToast(__('Speed test finished with some failures.', 'easy-optimizer'), 'error');
                        else if (rr.job && rr.job.status === 'error')
                            showToast((rr.job && rr.job.message) || __('Speed test failed.', 'easy-optimizer'), 'error');
                    }
                }, () => { inFlight = false; });
            }, 5000);
        }
    }), []);
    useEffect(() => { refreshPsi(); return () => { if (psiPollRef.current)
        clearInterval(psiPollRef.current); }; }, []);
    const switchTab = useCallback((t, s) => {
        const [next, sub] = resolveRoute(t, s);
        setNav((p) => ({ tab: next, subs: sub ? { ...p.subs, [next]: sub } : p.subs }));
    }, []);
    // The sidebar chip and the cloud bar share one reading. It is taken again on
    // leaving the Cloud tab, because connecting and switching happen there.
    const [cloud, setCloud] = useState(null);
    const fetchCloud = useCallback(() => api.get('/cloud/usage').then((r) => setCloud(r || {})), []);
    useEffect(() => { if (tab !== 'flux' || !cloud)
        fetchCloud(); }, [tab === 'flux']);
    useEffect(() => {
        // (2.7.6) The Cloud tab announces a started trial without a reload.
        window.addEventListener('easyopt-cloud-changed', fetchCloud);
        return () => window.removeEventListener('easyopt-cloud-changed', fetchCloud);
    }, []);
    // (2.9.0) 'try' for sites that never connected (no trial waiting either).
    const cloudOn = cloud ? (!cloud.connected && !cloud.trial_pending ? 'try' : (!!cloud.connected && Number((cloud.usage && cloud.usage.active) || 0) !== 0)) : null;
    const save = useCallback(() => {
        const keys = Object.keys(dirty);
        if (!keys.length)
            return;
        setSaving(true);
        api.post('/settings', { changes: dirty }).then((r) => {
            adoptSecrets(r);
            if (r?.settings) {
                setBaseline(r.settings);
                setSettings((p) => ({ ...p, ...r.settings }));
            }
            if (r?.stats) {
                setLatestStats(r.stats);
            }
            showToast(__('All changes saved', 'easy-optimizer'), 'ok');
            try {
                window.dispatchEvent(new CustomEvent('easyopt:saved', { detail: { keys: keys } }));
            }
            catch (e) { /* CustomEvent unsupported — ignore */ }
        }).catch(() => showToast(__('Save failed', 'easy-optimizer'), 'error')).finally(() => setSaving(false));
    }, [dirty]);
    const discard = useCallback(() => { setSettings({ ...baseline }); showToast(__('Changes discarded', 'easy-optimizer'), 'muted'); }, [baseline]);
    const cacheOn = Number(settings.easyopt_cache) === 1;
    const mode = settings.easyopt_cache_mode;
    const modeLabel = cacheOn ? (mode === 'htaccess' ? __('Apache mode', 'easy-optimizer') : __('PHP mode', 'easy-optimizer')) : __('Cache off', 'easy-optimizer');
    const crumb = NAV.flatMap(g => g.items).find(i => i.key === tab)?.label || __('Dashboard', 'easy-optimizer');
    const section = SECTIONS[tab];
    const sub = section && section.tabs ? (section.tabs.find((t) => t.key === nav.subs[tab]) || section.tabs[0]) : null;
    const page = sub ? tab + '/' + sub.key : tab;
    return (React.createElement("div", { className: "eop_wrap" }, React.createElement("div", { className: "eop-app" }, React.createElement("aside", { className: "eop-sidebar" }, React.createElement("div", { className: "eop-brand" }, React.createElement("div", { className: "eop-brand__mark" }, React.createElement(Icon, { id: "zap" })), React.createElement("div", null, React.createElement("div", { className: "eop-brand__name" }, __("Easy Optimizer", 'easy-optimizer')), React.createElement("div", { className: "eop-brand__meta" }, "v", init.version))), React.createElement("nav", { className: "eop-nav" }, NAV.map((g, gi) => (React.createElement(NavGroup, { key: g.group || ('bottom' + gi), g: g, tab: tab, switchTab: switchTab, cloudOn: cloudOn })))), React.createElement("div", { className: "eop-sidebar__help" }, React.createElement("div", { className: "eop-help__title" }, __("Need help?", 'easy-optimizer')), React.createElement("div", { className: "eop-help__body" }, __("Contact us or ", 'easy-optimizer'), React.createElement("a", { href: "https://wordpress.org/support/plugin/easy-optimizer/", target: "_blank", rel: "noopener" }, __("open a support ticket", 'easy-optimizer')), __(" on WordPress.org", 'easy-optimizer'))), React.createElement("div", { className: "eop-sidebar__rate", style: { padding: '12px 16px', fontSize: '13px', color: 'var(--eop-text-muted)', textAlign: 'center' } }, __("Enjoying Easy Optimizer? ", 'easy-optimizer'), React.createElement("div", { style: { marginTop: '6px' } }, React.createElement("a", { href: "https://wordpress.org/support/plugin/easy-optimizer/reviews/#new-post", target: "_blank", rel: "noopener", style: { fontWeight: 600, color: 'var(--eop-brand)', textDecoration: 'none' } }, __("\u2B50 Rate us", 'easy-optimizer'))))), React.createElement("main", { className: "eop-main" }, React.createElement("div", { className: "eop-topbar" }, React.createElement("div", { className: "eop-crumbs" }, React.createElement("span", { className: "eop-crumbs__home" }, __("Easy Optimizer", 'easy-optimizer')), React.createElement("span", { className: "eop-crumbs__sep" }, "\u203A"), sub && React.createElement(Fragment, null, React.createElement("span", { className: "eop-crumbs__home" }, crumb), React.createElement("span", { className: "eop-crumbs__sep" }, "\u203A")), React.createElement("span", { className: "eop-crumbs__active" }, sub ? sub.label : crumb)), React.createElement("div", { className: "eop-topbar__right" }, React.createElement("span", { className: `eop-pill ${cacheOn ? 'eop-pill--ok' : 'eop-pill--warn'}` }, React.createElement("span", { className: "eop-pill__dot" }), cacheOn ? __('Healthy', 'easy-optimizer') : __('Idle', 'easy-optimizer')), React.createElement("span", { className: "eop-pill eop-pill--brand" }, modeLabel), React.createElement("button", { onClick: toggleSafeMode, disabled: safeBusy, title: safeMode ? __('Safe Mode is ON — click to restore your previous settings', 'easy-optimizer') : __('Switch to safe settings. Your current settings are saved so you can switch back.', 'easy-optimizer'), className: 'eop-btn eop-btn--sm ' + (safeMode ? 'eop-btn--safe-on' : 'eop-btn--ghost'), style: { position: 'relative' } }, React.createElement(Icon, { id: "lock", cls: "eop-icon eop-icon--sm" }), " ", safeBusy ? '…' : (safeMode ? __('Safe Mode: On', 'easy-optimizer') : __('Safe Mode', 'easy-optimizer'))), 
    // (2.6.0) Sits between Safe Mode and Debug Log because
    // that is the order of escalation: something looks
    // wrong → find out what (Debug Issues) → read the
    // errors (Debug Log) → give up and neutralise the
    // settings (Safe Mode). Uses eop-btn--soft so it reads
    // as the actionable control between two ghost buttons
    // without competing with Safe Mode's amber warning
    // state — brand indigo, already in the token set, no
    // new colour introduced.
    React.createElement("button", { onClick: () => setDebugOpen(true), title: __("Find which optimization is breaking a page", 'easy-optimizer'), className: "eop-btn eop-btn--soft eop-btn--sm" }, React.createElement(Icon, { id: "wrench", cls: "eop-icon eop-icon--sm" }), __(" Debug Issues", 'easy-optimizer')), React.createElement("button", { onClick: () => { setLogOpen(true); fetchLog(); }, className: "eop-btn eop-btn--ghost eop-btn--sm", style: { position: 'relative' } }, __("Debug Log ", 'easy-optimizer'), React.createElement(Icon, { id: "ext", cls: "eop-icon eop-icon--sm" }), logCounts.total > 0 && React.createElement("span", { style: {
            position: 'absolute', top: '-4px', right: '-6px',
            background: logCounts.errors > 0 ? '#ef4444' : '#f59e0b',
            color: '#fff', fontSize: '10px', fontWeight: 700,
            borderRadius: '8px', padding: '1px 5px', lineHeight: '14px',
            minWidth: '16px', textAlign: 'center'
        } }, logCounts.total)))), React.createElement("div", { className: "eop-content" }, tab !== 'flux' && React.createElement(ServiceBar, { switchTab: switchTab, d: cloud }), React.createElement(section ? "div" : Fragment, section ? { className: "eop-page" } : null, section && React.createElement("header", { className: "eop-page-header" }, React.createElement("h1", { className: "eop-page-title" }, section.title), React.createElement("p", { className: "eop-page-desc" }, section.desc)), sub && React.createElement(SubTabNav, { tabs: section.tabs, active: sub.key, page: true, onChange: (k) => switchTab(tab, k) }), sub && sub.desc && React.createElement("p", { className: "eop-tab-desc" }, sub.desc), tab === 'speed' && React.createElement(SpeedReportPanel, { sub: sub ? sub.key : 'scores', switchTab: switchTab, showToast: showToast, settings: settings, applyServerSettings: applyServerSettings }), page === 'dashboard' && React.createElement(DashboardPanel, { cloud: cloud, settings: settings, saveMany: saveMany, stats: init.stats, modules: (init.modules || []).map((m) => ({ ...m, enabled: Number(settings[m.opt]) === 1 })), switchTab: switchTab, latestStats: latestStats, showToast: showToast, psiData: psiData, refreshPsi: refreshPsi }), page === 'cache/page-cache' && React.createElement(CachePanel, { settings: settings, onChange: onChange }), page === 'cache/warmup' && React.createElement(WarmupPanel, { settings: settings, onChange: onChange, switchTab: switchTab }), page === 'cache/rules' && React.createElement(CacheRulesPanel, { settings: settings, onChange: onChange, switchTab: switchTab }), page === 'cdn' && React.createElement(CloudflarePanel, { settings: settings, onChange: onChange }), page === 'cssjs/js' && React.createElement(JsSubPanel, { settings: settings, onChange: onChange, switchTab: switchTab }), page === 'cssjs/css' && React.createElement(CssSubPanel, { settings: settings, onChange: onChange }), page === 'media/images' && React.createElement(SmartImagesPanel, { settings: settings, onChange: onChange, applyServerSettings: applyServerSettings }), page === 'media/lazy' && React.createElement(LazySubPanel, { settings: settings, onChange: onChange }), page === 'media/fonts' && React.createElement(FontsPanel, { settings: settings, onChange: onChange, switchTab: switchTab }), page === 'media/priority' && React.createElement(LcpSubPanel, { settings: settings, onChange: onChange }), page === 'cssjs/prefetch' && React.createElement(PrefetchSubPanel, { settings: settings, onChange: onChange }), page === 'server/database' && React.createElement(DbCleanupSubPanel, { settings: settings, onChange: onChange }), page === 'server/autoload' && React.createElement(DbAutoloadSubPanel, { settings: settings, onChange: onChange }), page === 'server/objectcache' && React.createElement(ObjectCachePanel, { settings: settings, onChange: onChange, showToast: showToast }), page === 'server/heartbeat' && React.createElement(HeartbeatCronPanel, { settings: settings, onChange: onChange }), page === 'server/cleanup' && React.createElement(BloatPanel, { settings: settings, onChange: onChange }), page === 'diagnostics/inspector' && React.createElement(UrlInspectorPanel, { settings: settings, saveOne: saveOne, showToast: showToast }), page === 'diagnostics/analyzer' && React.createElement(BackendPanel, { settings: settings, onChange: onChange, saveOne: saveOne, showToast: showToast }), page === 'lighthouse' && React.createElement(AccessibilityPanel, { settings: settings, onChange: onChange }), page === 'flux' && React.createElement(FluxPressPanel, { settings: settings, onChange: onChange, switchTab: switchTab, showToast: showToast, applyServerSettings: applyServerSettings, psiData: psiData }), page === 'settings' && React.createElement(SettingsPanel, { settings: settings, onChange: onChange, showToast: showToast }))))), logOpen && React.createElement(DebugLogDrawer, { entries: logEntries, counts: logCounts, loading: logLoading, onClose: () => setLogOpen(false), onClear: clearLog, onRefresh: fetchLog }), debugOpen && React.createElement(DebugIssuesDrawer, { settings: settings, onClose: () => setDebugOpen(false), switchTab: switchTab }), React.createElement(SaveBar, { dirty: dirty, onSave: save, onDiscard: discard, saving: saving }), React.createElement(Toast, { text: toast.text, kind: toast.kind }), React.createElement(ProPopup, { cloud: cloud, switchTab: switchTab, psiData: psiData })));
}
// ── MOUNT ──
const container = document.getElementById('easyopt-app');
if (container) {
    if (createRoot) {
        createRoot(container).render(React.createElement(App, null));
    }
    else {
        wp.element.render(React.createElement(App, null), container);
    }
}

})();
