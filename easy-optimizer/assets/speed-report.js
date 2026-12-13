/*!
 * Easy Optimizer 2.9.1, Speed Report (readable source; ships as speed-report.min.js, built by tools/min-speed-report.js).
 *
 * Plain JavaScript, no build step. Used in three places:
 *   EasyOptSpeed.mount(el, opts)      the Speed Report page inside the plugin's React app
 *   EasyOptSpeed.dashStrip(el, opts)  the one line under the dashboard's PageSpeed card
 *   EasyOptSpeed.column(cfg)          the Speed column in Posts, Pages and Products
 *
 * Every status is a colour, a shape and a word, never colour alone. Charts are
 * drawn at the container's real width so text stays crisp, and can be read
 * with the keyboard (arrow keys) or as a table.
 */
(function () {
	'use strict';
	if (window.EasyOptSpeed) {
		return;
	}
	// (audit 05) Translations come from wp.i18n (script deps include wp-i18n).
	const { __, _n, sprintf } = wp.i18n;
	// Dates and numbers follow the admin's language, not the browser's (I-07).
	const LOC = (() => {
		try {
			const l = document.documentElement.lang;
			if (l) { new Intl.DateTimeFormat(l); return l; }
		} catch (e) { /* not a valid language tag */ }
		return undefined;
	})();

	/* ─────────────── helpers ─────────────── */

	const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
	const ic = (n, cls) => `<svg class="${cls || 'sr-ico'}" aria-hidden="true" focusable="false"><use href="#eop-i-${n}"></use></svg>`;
	const now = () => Math.floor(Date.now() / 1000);
	const fmtN = (n) => Math.round(n).toLocaleString(LOC);

	function rest(base, nonce, method, path, body) {
		// On plain permalinks the base already carries "?rest_route=".
		const url = base + (base.indexOf('?') !== -1 ? path.replace('?', '&') : path);
		const headers = { 'X-WP-Nonce': nonce };
		if (body) {
			headers['Content-Type'] = 'application/json';
		}
		return fetch(url, { method: method, credentials: 'same-origin', headers: headers, body: body ? JSON.stringify(body) : undefined }).then(
			(r) => r.text().then((t) => {
				let j = null;
				try { j = JSON.parse(t); } catch (e) { /* not JSON */ }
				if (!r.ok || !j) {
					const err = new Error((j && j.message) || __( 'Something went wrong. Try again in a minute.', 'easy-optimizer' ));
					err.code = j && j.code;
					err.data = j;
					throw err;
				}
				return j;
			}),
			() => { throw new Error(__( "Couldn't reach your site. Check your connection and try again.", 'easy-optimizer' )); }
		);
	}

	function ownToast(msg) {
		let t = document.querySelector('.sr-toast');
		if (!t) {
			t = document.createElement('div');
			t.className = 'sr-toast';
			t.setAttribute('role', 'status');
			document.body.appendChild(t);
		}
		t.textContent = msg;
		t.classList.add('on');
		clearTimeout(ownToast.h);
		ownToast.h = setTimeout(() => t.classList.remove('on'), 3200);
	}

	function modal(title, text, cta, href) {
		const old = document.querySelector('.sr-modal');
		if (old) {
			old.remove();
		}
		const m = document.createElement('div');
		m.className = 'sr-modal';
		m.innerHTML = `<div class="sr-modal__box" role="dialog" aria-modal="true" aria-labelledby="srm-t"><button type="button" class="sr-modal__x" aria-label="${__( 'Close', 'easy-optimizer' )}">${ic('x')}</button><span class="sr-lock__ic">${ic('trend')}</span><h3 id="srm-t"></h3><p></p><div class="sr-modal__ft"><a class="sr-btn sr-btn--solid"></a><button type="button" class="sr-btn sr-btn--ghost">${__( 'Not now', 'easy-optimizer' )}</button></div></div>`;
		m.querySelector('h3').textContent = title;
		m.querySelector('p').textContent = text;
		const a = m.querySelector('a.sr-btn');
		a.textContent = cta;
		a.href = href;
		const close = () => { m.remove(); document.removeEventListener('keydown', onKey); };
		const onKey = (e) => { if (e.key === 'Escape') { close(); } };
		m.addEventListener('click', (e) => { if (e.target === m || e.target.closest('.sr-modal__x, .sr-btn--ghost')) { close(); } });
		document.addEventListener('keydown', onKey);
		document.body.appendChild(m);
		a.focus();
	}

	/* ─────────────── dates ─────────────── */

	const D = (t) => new Date(t * 1000);
	const dayOf = (s) => { const p = String(s).split('-'); return new Date(+p[0], +p[1] - 1, +p[2], 12); };
	const fmtDay = (d) => d.toLocaleDateString(LOC, { weekday: 'short', day: 'numeric', month: 'short' });
	const fmtShort = (d) => d.toLocaleDateString(LOC, { day: 'numeric', month: 'short' });
	const fmtTime = (d) => d.toLocaleTimeString(LOC, { hour: '2-digit', minute: '2-digit' });
	function ago(t) {
		const s = now() - t;
		if (s < 90) { return __( 'just now', 'easy-optimizer' ); }
		if (s < 3600) { return sprintf( /* translators: %s: number of minutes */ _n( '%s min ago', '%s min ago', Math.round(s / 60), 'easy-optimizer' ), Math.round(s / 60) ); }
		if (s < 86400) { const h = Math.round(s / 3600); return sprintf( /* translators: %s: number of hours */ _n( '%s hour ago', '%s hours ago', h, 'easy-optimizer' ), h ); }
		const d = Math.round(s / 86400);
		if (d === 1) { return __( 'yesterday', 'easy-optimizer' ); }
		return d < 14 ? sprintf( /* translators: %s: number of days */ _n( '%s day ago', '%s days ago', d, 'easy-optimizer' ), d ) : sprintf( /* translators: %s: another part of this message */ __( 'on %s', 'easy-optimizer' ), fmtShort(D(t)) );
	}
	function nextTxt(t) {
		if (!t) { return ''; }
		return t <= now() + 300 ? __( 'in a few minutes', 'easy-optimizer' ) : fmtDay(D(t));
	}

	/* ─────────────── status: colour + shape + word ─────────────── */

	const MIN_COUNTRY = 20; // measured visits a country needs before the Real visitors tab lists it
	const LABEL = { good: __( 'Good', 'easy-optimizer' ), needs: __( 'Needs work', 'easy-optimizer' ), poor: __( 'Poor', 'easy-optimizer' ) };
	const COL = { good: 'var(--sr-g)', needs: 'var(--sr-a)', poor: 'var(--sr-r)' };
	const FG = { good: 'var(--sr-g-fg)', needs: 'var(--sr-a-fg)', poor: 'var(--sr-r-fg)' };
	const scoreSt = (v) => (v >= 90 ? 'good' : v >= 50 ? 'needs' : 'poor');
	// Times in ms, CLS x1000, as the control plane stores them.
	const LAB = { lcp: [2500, 4000], tbt: [200, 600], cls: [100, 250], fcp: [1800, 3000], si: [3400, 5800], inp: [200, 500] };
	const FIELD = { lcp: [2500, 4000], inp: [200, 500], cls: [100, 250], fcp: [1800, 3000], ttfb: [800, 1800] };
	// Share of visits with good loading: Google asks for 75%.
	const fastSt = (p) => (p >= 75 ? 'good' : p >= 50 ? 'needs' : 'poor');
	const mSt = (thr, v) => (v == null || isNaN(v) ? null : v <= thr[0] ? 'good' : v <= thr[1] ? 'needs' : 'poor');
	const shape = (s) => `<i class="sr-shape sr-shape--${s}" aria-hidden="true"></i>`;
	// (2.9.0) A lab metric over Google's "good" line, in a test that scored
	// 90+: same orange as PageSpeed, a calmer word.
	const labTag = (s, score) => stTag(s, s === 'needs' && Number(score) >= 90 ? __( 'Almost good', 'easy-optimizer' ) : '');
	const stTag = (s, txt) => (s ? `<span class="sr-st sr-st--${s}">${shape(s)}${esc(txt || LABEL[s])}</span>` : '<span class="sr-soft">–</span>');
	const pill = (v) => (v == null ? '<span class="sr-score sr-score--none">–</span>' : `<span class="sr-score sr-score--${scoreSt(v)}" title="${LABEL[scoreSt(v)]}">${shape(scoreSt(v))}${Number(v)}</span>`);
	const sec = (v) => sprintf( /* translators: %s: another part of this message */ __( '%s s', 'easy-optimizer' ), (v / 1000).toFixed(1) );
	const FMT = { lcp: sec, fcp: sec, si: sec, tbt: (v) => sprintf( /* translators: %s: time in milliseconds */ __( '%s ms', 'easy-optimizer' ), Math.round(v) ), inp: (v) => sprintf( /* translators: %s: time in milliseconds */ __( '%s ms', 'easy-optimizer' ), Math.round(v) ), cls: (v) => (v / 1000).toFixed(2), ttfb: (v) => sprintf( /* translators: %s: another part of this message */ __( '%s s', 'easy-optimizer' ), (v / 1000).toFixed(2) ) };
	const fmt = (k, v) => (v == null || isNaN(v) ? '–' : FMT[k](v));
	// Score rows: [t, score, lcp, cls, tbt, fcp, si, source]. Visitor rows: [key, n, lcp, inp, cls, fcp, ttfb].
	const RK = { lcp: 2, cls: 3, tbt: 4, fcp: 5, si: 6 };
	const VK = { lcp: 2, inp: 3, cls: 4, fcp: 5, ttfb: 6 };
	const DEVL = { mobile: __( 'Phone', 'easy-optimizer' ), desktop: __( 'Desktop', 'easy-optimizer' ) };
	const LAB_META = [
		{ k: 'lcp', name: 'LCP', long: __( 'Largest Contentful Paint', 'easy-optimizer' ), hint: __( 'Main content shows', 'easy-optimizer' ), w: '25%' },
		{ k: 'tbt', name: 'TBT', long: __( 'Total Blocking Time', 'easy-optimizer' ), hint: __( 'Phone is busy', 'easy-optimizer' ), w: '30%' },
		{ k: 'cls', name: 'CLS', long: __( 'Cumulative Layout Shift', 'easy-optimizer' ), hint: __( 'Layout jumps', 'easy-optimizer' ), w: '25%' },
		{ k: 'fcp', name: 'FCP', long: __( 'First Contentful Paint', 'easy-optimizer' ), hint: __( 'First thing shows', 'easy-optimizer' ), w: '10%' },
		{ k: 'si', name: 'SI', long: __( 'Speed Index', 'easy-optimizer' ), hint: __( 'Page fills in', 'easy-optimizer' ), w: '10%' },
	];
	const FIELD_META = [
		{ k: 'lcp', name: 'LCP', long: __( 'Loading', 'easy-optimizer' ), hint: __( 'main content shows', 'easy-optimizer' ) },
		{ k: 'inp', name: 'INP', long: __( 'Responsiveness', 'easy-optimizer' ), hint: __( 'taps get an answer', 'easy-optimizer' ) },
		{ k: 'cls', name: 'CLS', long: __( 'Stability', 'easy-optimizer' ), hint: __( 'nothing jumps around', 'easy-optimizer' ) },
		{ k: 'fcp', name: 'FCP', long: __( 'First paint', 'easy-optimizer' ), hint: __( 'first thing shows', 'easy-optimizer' ) },
		{ k: 'ttfb', name: 'TTFB', long: __( 'Server response', 'easy-optimizer' ), hint: __( 'server answers', 'easy-optimizer' ) },
	];
	const JOB_ERR = {
		redirected_offsite: __( 'the page redirects to another site', 'easy-optimizer' ), blocked: __( "the address isn't public", 'easy-optimizer' ), load_failed: __( "the page didn't load", 'easy-optimizer' ),
		psi_quota: __( 'Google is busy, try again later', 'easy-optimizer' ), timeout: __( 'it took too long', 'easy-optimizer' ), tests_used: __( 'no tests left today', 'easy-optimizer' ),
	};
	const jobErr = (c) => (/^http_\d{3}$/.test(c || '') ? sprintf( /* translators: %s: HTTP status code */ __( 'the page returned %s', 'easy-optimizer' ), c.slice(5) ) : JOB_ERR[c] || (String(c || '').indexOf('lh_') === 0 ? __( "Google couldn't test it", 'easy-optimizer' ) : __( 'the test failed', 'easy-optimizer' )));

	function ring(v, size, sw, o) {
		o = o || {};
		const r = (size - sw) / 2, c = 2 * Math.PI * r, s = scoreSt(v), h = size / 2;
		const fs = o.fs || Math.round(size * (o.suffix ? 0.27 : 0.32));
		return `<div class="sr-ring" style="width:${size}px;height:${size}px" role="img" aria-label="${esc(o.aria || sprintf( /* translators: %1$s: score, %2$s: rating, e.g. Good */ __( 'Score %1$s, %2$s', 'easy-optimizer' ), v, LABEL[s] ))}"><svg width="${size}" height="${size}"><circle cx="${h}" cy="${h}" r="${r}" fill="none" style="stroke:#eef0f4" stroke-width="${sw}"/><circle cx="${h}" cy="${h}" r="${r}" fill="none" style="stroke:${COL[s]}" stroke-width="${sw}" stroke-linecap="round" stroke-dasharray="${(c * v / 100).toFixed(1)} ${c.toFixed(1)}"/></svg><div class="sr-ring__v" style="font-size:${fs}px;color:${FG[s]}">${v}${o.suffix || ''}</div></div>`;
	}
	function spark(vals, w, h) {
		w = w || 72; h = h || 24;
		if (vals.length < 2) { return ''; }
		const lo = Math.min.apply(null, vals), hi = Math.max.apply(null, vals), rng = Math.max(hi - lo, 6), y0 = (hi + lo) / 2 - rng / 2, P = 3;
		const X = (i) => P + (i / (vals.length - 1)) * (w - 2 * P);
		const Y = (v) => h - P - ((v - y0) / rng) * (h - 2 * P);
		const d = vals.map((v, i) => (i ? 'L' : 'M') + X(i).toFixed(1) + ' ' + Y(v).toFixed(1)).join(' ');
		const last = vals[vals.length - 1], fell = last <= vals[vals.length - 2] - 8;
		return `<svg class="sr-spark" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true"><path d="${d}" fill="none" style="stroke:${fell ? 'var(--sr-r)' : 'var(--sr-brand)'}" stroke-width="1.75" stroke-linejoin="round" stroke-linecap="round"/><circle cx="${X(vals.length - 1).toFixed(1)}" cy="${Y(last).toFixed(1)}" r="3" style="fill:${COL[scoreSt(last)]};stroke:#fff" stroke-width="1.5"/></svg>`;
	}
	function deltaTxt(d, suffix) {
		if (!d) { return suffix ? `<span class="sr-delta sr-delta--flat">${sprintf( /* translators: %s: a phrase, e.g. "since the test before" */ __( 'no change %s', 'easy-optimizer' ), esc(suffix) )}</span>` : '<span class="sr-delta sr-delta--flat">±0</span>'; }
		return `<span class="sr-delta sr-delta--${d > 0 ? 'up' : 'down'}">${d > 0 ? '▲ +' : '▼ −'}${Math.abs(d)}</span>${suffix ? ' <span class="sr-soft">' + esc(suffix) + '</span>' : ''}`;
	}
	let TITLES = {}; // url → post title, from the last report
	let MEMO = null, MEMO_SIG = ''; // (2.9.0) the last report on this page load, shown at once on the next open
	function pageName(u, home) {
		if (home) { return __( 'Home page', 'easy-optimizer' ); }
		if (TITLES[u]) { return TITLES[u]; }
		let p = u, q = '';
		try { const x = new URL(u); p = x.pathname; q = x.search; } catch (e) { /* keep */ }
		let n = p.split('/').filter(Boolean).pop() || q || '/';
		try { n = decodeURIComponent(n); } catch (e) { /* keep */ }
		n = n.replace(/\.\w+$/, '').replace(/[-_]+/g, ' ');
		return n.charAt(0).toUpperCase() + n.slice(1);
	}
	function pathOf(u) {
		try { const x = new URL(u); return x.pathname + x.search; } catch (e) { return u; }
	}
	let regionNames = null;
	function country(cc) {
		if (!cc || cc === 'XX' || cc === '(other)') { return cc === '(other)' ? __( 'Other countries', 'easy-optimizer' ) : __( 'Unknown', 'easy-optimizer' ); }
		try {
			regionNames = regionNames || new Intl.DisplayNames(LOC, { type: 'region' });
			return regionNames.of(cc) || cc;
		} catch (e) { return cc; }
	}

	/* ─────────────── line chart ─────────────── */

	const CH = {};
	let chSeq = 0;
	function chartSlot(cfg, owner) {
		const id = 'srch' + (++chSeq);
		CH[id] = cfg;
		owner.push(id);
		return `<div class="sr-chart" data-chart="${id}" style="min-height:${cfg.h}px"></div>`;
	}
	function drawCharts(root) {
		root.querySelectorAll('.sr-chart[data-chart]').forEach(drawChart);
	}
	function drawChart(el) {
		const c = CH[el.dataset.chart];
		if (!c || !el.clientWidth) { return; }
		const W = Math.max(260, Math.round(el.clientWidth)), H = c.h;
		const hasEv = c.events && c.events.length;
		const P = { l: c.padL || 34, r: 54, t: hasEv ? 32 : 12, b: 26 };
		const x0 = c.xs[0], x1 = c.xs[c.xs.length - 1];
		const X = (v) => P.l + (x1 === x0 ? 0.5 : (v - x0) / (x1 - x0)) * (W - P.l - P.r);
		const Y = (v) => P.t + (1 - (v - c.yMin) / (c.yMax - c.yMin)) * (H - P.t - P.b);
		let s = '';
		c.yTicks.forEach((t) => {
			const y = Y(t.v);
			s += `<line class="${t.thr ? 'thr' : 'grid'}" x1="${P.l}" x2="${W - P.r}" y1="${y.toFixed(1)}" y2="${y.toFixed(1)}"/>`;
			s += `<text class="ax" x="${P.l - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end">${esc(t.label)}</text>`;
		});
		if (c.ref) {
			const y = Y(c.ref.v);
			s += `<line class="ref" x1="${P.l}" x2="${W - P.r}" y1="${y.toFixed(1)}" y2="${y.toFixed(1)}"/><text class="reflbl" x="${W - P.r - 6}" y="${(y - 6).toFixed(1)}" text-anchor="end">${esc(c.ref.label)} · ${esc(c.fmt(c.ref.v))}</text>`;
		}
		(c.events || []).forEach((e, i) => {
			const x = X(Math.max(x0, Math.min(x1, e.x))).toFixed(1);
			s += `<g class="ev is-${esc(e.kind)}"><line x1="${x}" x2="${x}" y1="${P.t - 10}" y2="${H - P.b}"/><circle cx="${x}" cy="${P.t - 19}" r="8.5"/><text x="${x}" y="${P.t - 15.5}" text-anchor="middle">${i + 1}</text></g>`;
		});
		const pts = c.xs.map((v, i) => [X(v), Y(c.ys[i])]);
		const d = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' ');
		const base = Y(c.yMin).toFixed(1), L = pts[pts.length - 1];
		if (c.area !== false && pts.length > 1) {
			s += `<path class="area" d="${d} L${L[0].toFixed(1)} ${base} L${pts[0][0].toFixed(1)} ${base} Z"/>`;
		}
		s += `<path class="line" d="${d}"/>`;
		if (c.badLast && pts.length > 1) {
			const A = pts[pts.length - 2];
			s += `<path class="line" style="stroke:var(--sr-r)" d="M${A[0].toFixed(1)} ${A[1].toFixed(1)} L${L[0].toFixed(1)} ${L[1].toFixed(1)}"/>`;
		}
		(c.markers ? pts : [L]).forEach((p) => { s += `<circle class="pt" cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="4.5"${c.badLast && p === L ? ' style="fill:var(--sr-r)"' : ''}/>`; });
		s += `<text class="endlbl" x="${(L[0] + 10).toFixed(1)}" y="${(L[1] + 4).toFixed(1)}">${esc(c.fmt(c.ys[c.ys.length - 1]))}</text>`;
		// x labels: the newest always, then each one that has room
		let lastX = Infinity;
		for (let i = c.xs.length - 1; i >= 0; i--) {
			const x = X(c.xs[i]);
			if (i !== c.xs.length - 1 && lastX - x < 58) { continue; }
			lastX = x;
			s += `<text class="ax" x="${x.toFixed(1)}" y="${H - 6}" text-anchor="${x - P.l < 22 ? 'start' : 'middle'}">${esc(c.short[i])}</text>`;
		}
		s += `<line class="xh" x1="0" x2="0" y1="${P.t}" y2="${H - P.b}"/><circle class="fdot" r="5.5" cx="0" cy="0"/>`;
		s += `<rect class="hit" x="${P.l - 12}" y="0" width="${W - P.l - P.r + 24}" height="${H - P.b}" tabindex="0" role="img" aria-label="${esc(c.aria)}. Use the arrow keys to read each point."/>`;
		el.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${s}</svg><div class="sr-tip" aria-hidden="true"></div>`;

		const svg = el.querySelector('svg'), tip = el.querySelector('.sr-tip'), hit = el.querySelector('.hit');
		const xh = el.querySelector('.xh'), fd = el.querySelector('.fdot');
		let at = -1;
		const add = (cls, txt) => { const n = document.createElement('div'); n.className = cls; n.textContent = txt; tip.appendChild(n); };
		const show = (i) => {
			at = i;
			const px = pts[i][0], py = pts[i][1];
			xh.setAttribute('x1', px); xh.setAttribute('x2', px);
			fd.setAttribute('cx', px); fd.setAttribute('cy', py);
			tip.replaceChildren();
			add('v', c.fmt(c.ys[i]));
			add('l', c.name + ' · ' + c.dates[i] + (c.tags && c.tags[i] ? ' · ' + c.tags[i] : ''));
			(c.extra ? c.extra(i) : []).forEach((kv) => {
				const r = document.createElement('div'), a = document.createElement('span'), b = document.createElement('span');
				r.className = 'row'; a.textContent = kv[0]; b.textContent = kv[1]; r.append(a, b); tip.appendChild(r);
			});
			const lo = i > 0 ? c.xs[i - 1] : -Infinity;
			(c.events || []).forEach((e, n) => { if (e.x > lo && e.x <= c.xs[i]) { add('ev', (n + 1) + ' · ' + e.date + ': ' + e.text); } });
			el.classList.add('is-hover');
			const tw = tip.offsetWidth, th = tip.offsetHeight;
			let left = px + 16;
			if (left + tw > W) { left = px - tw - 16; }
			tip.style.left = Math.max(0, left) + 'px';
			tip.style.top = Math.max(0, Math.min(H - th, py - th / 2)) + 'px';
		};
		const near = (cx) => {
			const r = svg.getBoundingClientRect(), x = (cx - r.left) * (W / r.width);
			let bi = 0, bd = Infinity;
			pts.forEach((p, i) => { const dd = Math.abs(p[0] - x); if (dd < bd) { bd = dd; bi = i; } });
			return bi;
		};
		hit.addEventListener('pointermove', (e) => show(near(e.clientX)));
		hit.addEventListener('pointerdown', (e) => show(near(e.clientX)));
		hit.addEventListener('pointerleave', () => el.classList.remove('is-hover'));
		hit.addEventListener('focus', () => show(at < 0 ? pts.length - 1 : at));
		hit.addEventListener('blur', () => el.classList.remove('is-hover'));
		hit.addEventListener('keydown', (e) => {
			if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') { return; }
			e.preventDefault();
			e.stopPropagation();
			const from = at < 0 ? pts.length - 1 : at;
			show(Math.max(0, Math.min(pts.length - 1, from + (e.key === 'ArrowLeft' ? -1 : 1))));
		});
	}

	/* ─────────────── what changed on the site ─────────────── */

	// Mid-sentence: lower-case only our own words ("you changed…", "theme
	// changed…"), never a name like WordPress or a plugin's.
	const midSentence = (t) => (/^(You|Theme) /.test(t) ? t.charAt(0).toLowerCase() + t.slice(1) : t);
	function eventText(type, label) {
		switch (type) {
			case 'plugin_activated': return sprintf( /* translators: %s: setting name */ __( '%s turned on', 'easy-optimizer' ), label );
			case 'plugin_deactivated': return sprintf( /* translators: %s: setting name */ __( '%s turned off', 'easy-optimizer' ), label );
			case 'theme_switched': return sprintf( /* translators: %s: theme name */ __( 'Theme changed to %s', 'easy-optimizer' ), label );
			case 'core_updated': return sprintf( /* translators: %s: WordPress version */ __( 'WordPress updated to %s', 'easy-optimizer' ), label );
			case 'eo_settings': return sprintf( /* translators: %s: setting name */ __( 'You changed Easy Optimizer: %s', 'easy-optimizer' ), label );
			case 'pro_started': return __( 'Easy Optimizer Pro switched on', 'easy-optimizer' );
			default: return label || type;
		}
	}
	function eventsOf(d) {
		const bad = {};
		((d.drop && d.drop.events) || []).forEach((e) => { bad[e[0] + e[1]] = true; });
		return (d.events || []).filter((e) => e[1] !== 'cache_cleared').map((e) => ({
			at: e[0], text: eventText(e[1], e[2]), date: fmtDay(D(e[0])),
			kind: bad[e[0] + e[1]] ? 'bad' : (e[1] === 'eo_settings' || e[1] === 'pro_started' ? 'you' : 'upd'),
		}));
	}

	/* ═══════════════ Speed Report page ═══════════════ */

	const isPro = (d) => d.tier === 'trial' || d.tier === 'paid';

	function mount(el, opts) {
		const S = {
			el: el, o: opts || {}, sub: (opts && opts.sub) || 'scores',
			dev: 'mobile', pg: 0, cv: 'chart', span: '84', rg: '30', vm: 'lcp',
			data: MEMO, sig: MEMO_SIG, err: '', charts: [], jobs: [], poll: 0, freeRun: false, alive: true,
		};
		S.api = (m, p, b) => rest(S.o.restUrl, S.o.nonce, m, p, b);
		S.toast = (msg, kind) => (S.o.toast ? S.o.toast(msg, kind) : ownToast(msg));
		el.classList.add('sr');
		const onClick = (e) => click(S, e);
		const onChange = (e) => change(S, e);
		const onKey = (e) => {
			const t = e.target;
			if ((e.key === 'Enter' || e.key === ' ') && t.matches && t.matches('[data-set]:not(button)')) {
				e.preventDefault();
				t.click();
				return;
			}
			// This page sits inside WordPress's settings form: Enter in one of
			// our fields would submit that form (and press its first button).
			if (e.key === 'Enter' && t.tagName === 'INPUT') {
				e.preventDefault();
				if (t.closest('[data-form="addpage"]')) {
					addPage(S, t.closest('[data-form="addpage"]'));
				} else if (t.dataset.pref) {
					t.blur(); // saves on change
				}
			}
		};
		let rz = 0;
		const onResize = () => { clearTimeout(rz); rz = setTimeout(() => drawCharts(el), 120); };
		el.addEventListener('click', onClick);
		el.addEventListener('change', onChange);
		el.addEventListener('keydown', onKey);
		window.addEventListener('resize', onResize);
		render(S);
		load(S);
		return {
			setSub: (s) => { if (s !== S.sub) { S.sub = s; render(S); } },
			destroy: () => {
				S.alive = false;
				clearTimeout(S.poll);
				clearTimeout(S.tryPoll);
				el.removeEventListener('click', onClick);
				el.removeEventListener('change', onChange);
				el.removeEventListener('keydown', onKey);
				window.removeEventListener('resize', onResize);
				S.charts.forEach((id) => delete CH[id]);
			},
		};
	}

	function load(S, fresh) {
		return S.api('GET', '/speed/report' + (fresh ? '?fresh=1' : '')).then((d) => {
			if (!S.alive) { return; }
			// (2.9.0) The plugin's kept copy is out of date: fetch a fresh one
			// behind it. A failed refresh keeps what the screen shows.
			if (d.stale && !fresh) { load(S, true); }
			if (d.tier === 'error' && S.data && S.data.tier !== 'error') { return; }
			// The same report as on screen is not drawn again.
			const sig = JSON.stringify(Object.assign({}, d, { stale: 0 }));
			const same = !!S.data && S.sig === sig;
			S.sig = MEMO_SIG = sig;
			if (!same) {
				S.data = MEMO = d;
				S.err = '';
				TITLES = d.titles || {};
				// Only paid Pro tests more than the home page: leave out added
				// pages with no results (kept from a paid plan that ended).
				if (d.pages && d.tier !== 'paid') { d.pages = d.pages.filter((p) => p.home || (p.mobile || []).length); }
				if (d.pages && S.pg >= d.pages.length) { S.pg = 0; }
			}
			if (isPro(S.data)) {
				S.jobs = (S.data.pending || []).map((j) => j.job);
				if (S.jobs.length) { watchJobs(S); }
				tryWatch(S);
			}
			if (!same || S.jobs.length) { render(S); }
		}).catch((e) => {
			if (!S.alive || S.data) { return; }
			S.err = e.message;
			render(S);
		});
	}

	function render(S) {
		S.charts.forEach((id) => delete CH[id]);
		S.charts = [];
		let h;
		if (!S.data) {
			h = S.err ? errorCard(S.err) : `<div class="sr-card sr-loading"><span class="sr-spinner"></span>${__( 'Loading Speed Insights…', 'easy-optimizer' )}</div>`;
		} else if (S.data.tier === 'error') {
			h = errorCard(S.data.message);
		} else {
			h = S.sub === 'visitors' ? visitors(S) : scores(S);
		}
		S.el.innerHTML = h;
		drawCharts(S.el);
	}
	function errorCard(msg) {
		return `<div class="sr-card sr-errcard">${ic('warn')}<div><b>${__( 'Couldn\'t load Speed Insights', 'easy-optimizer' )}</b><p>${esc(msg)}</p><button type="button" class="sr-btn sr-btn--ghost sr-btn--sm" data-act="reload">${__( 'Try again', 'easy-optimizer' )}</button></div></div>`;
	}

	/* ── shared pieces ── */

	function devSeg(S) {
		return `<div class="sr-seg" role="group" aria-label="${__( 'Device', 'easy-optimizer' )}">${['mobile', 'desktop'].map((k) => `<button type="button" class="${S.dev === k ? 'on' : ''}" data-set="dev=${k}" aria-pressed="${S.dev === k}">${ic(k === 'mobile' ? 'phone' : 'desktop', 'sr-ico sr-ico--sm')}${DEVL[k]}</button>`).join('')}</div>`;
	}
	function viewSeg(S) {
		return `<div class="sr-seg" role="group" aria-label="${__( 'View', 'easy-optimizer' )}">${[['chart', __( 'Chart', 'easy-optimizer' )], ['table', __( 'Table', 'easy-optimizer' )]].map((kv) => `<button type="button" class="${S.cv === kv[0] ? 'on' : ''}" data-set="cv=${kv[0]}" aria-pressed="${S.cv === kv[0]}">${kv[1]}</button>`).join('')}</div>`;
	}
	function seg(S, key, label, list) {
		return `<div class="sr-seg" role="group" aria-label="${esc(label)}">${list.map((kv) => `<button type="button" class="${S[key] === kv[0] ? 'on' : ''}" data-set="${key}=${kv[0]}" aria-pressed="${S[key] === kv[0]}">${kv[1]}</button>`).join('')}</div>`;
	}
	function proBtn(label, cls) {
		return `<button type="button" class="sr-btn ${cls || 'sr-btn--solid'}" data-act="pro">${esc(label || __( 'Try Pro free for 14 days', 'easy-optimizer' ))}</button>`;
	}
	/* ── examples for free sites ──
	 * The blocks a Pro site sees, drawn with sample numbers, faded under a
	 * lock card and marked "Example". Never the site's own data; the faded
	 * copy is inert, so nothing in it can be clicked or focused. */

	const exTag = `<span class="sr-tag sr-tag--ex" title="${__( 'Sample numbers, not your site', 'easy-optimizer' )}">${__( 'Example', 'easy-optimizer' )}</span>`;
	function exLock(ghost, box, cls) {
		return `<div class="sr-lock sr-lock--ex${cls ? ' ' + cls : ''}"><div class="sr-lock__ghost" aria-hidden="true" inert>${ghost}</div><div class="sr-lock__msg"><div class="sr-lock__box">${box}</div></div></div>`;
	}
	function asExample(S, fn) {
		return fn(Object.assign({}, S, { data: sampleData(S.data), pg: 0, cv: 'chart', span: '84', rg: '30', vm: 'lcp', jobs: [], freeRun: false }));
	}
	// A paid site with 4 pages, 12 weekly tests and 30 days of real visitors.
	function sampleData(d) {
		const site = String(d.home || 'https://example.com/').replace(/\/+$/, '');
		const wk = 7 * 86400, last = now() - 2 * 86400;
		// Lab times that fit a score (ms, CLS x1000): further below the best, slower.
		const lab = (dev, s, add) => {
			const g = Math.max(0, (dev === 'mobile' ? 94 : 99) - s);
			return dev === 'mobile' ? [1900 + g * 95 + add, 20 + g * 0.8, 90 + g * 14.5, 1100 + g * 15, 2300 + g * 50] : [600 + g * 80, 10, g * 10, 300 + g * 25, 700 + g * 50];
		};
		const rows = (dev, list, add) => list.map((s, i) => [last - (list.length - 1 - i) * wk, s].concat(lab(dev, s, add || 0).map(Math.round), ['scheduled']));
		const page = (path, ph, dk, add) => ({ url: site + path, home: path === '/', mobile: rows('mobile', ph, add), desktop: rows('desktop', dk, 0) });
		const pages = [
			page('/', [88, 90, 91, 91, 92, 93, 92, 93, 94, 93, 94, 94], [97, 98, 98, 98, 99, 99, 98, 99, 99, 99, 99, 99]),
			page('/shop/', [84, 85, 86, 86, 87, 88, 88, 89, 90, 89, 89, 89], [96, 97, 97, 97, 98, 98, 97, 98, 98, 98, 98, 98], 250),
			page('/product/example-product/', [87, 88, 89, 89, 90, 91, 90, 91, 91, 91, 90, 91], [98, 98, 98, 99, 99, 99, 98, 99, 99, 99, 99, 99]),
			page('/blog/example-post/', [86, 88, 89, 90, 90, 91, 90, 91, 91, 91, 90, 91], [98, 98, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99]),
		];
		const events = [[last - 7 * wk - 3 * 86400, 'eo_settings', __( 'Delay JavaScript on', 'easy-optimizer' )], [last - 3 * wk - 2 * 86400, 'plugin_updated', __( 'WooCommerce updated', 'easy-optimizer' )]];
		// Real visitors. Rows: [key, measured visits, lcp, inp, cls, fcp, ttfb].
		const ymd = (i) => { const x = new Date(); x.setHours(12, 0, 0, 0); x.setDate(x.getDate() - i); return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0'); };
		const daily = (b, n) => {
			const out = [];
			for (let i = 29; i >= 0; i--) {
				const w = Math.sin(i * 0.7) + 0.5 * Math.cos(i * 1.9);
				out.push([ymd(i), Math.round(n * (1 + 0.15 * w))].concat(b.map((v) => Math.round(v * (1 + 0.06 * w)))));
			}
			return out;
		};
		const scale = (list, k, kn) => list.map((r) => [r[0], Math.round(r[1] * kn)].concat(r.slice(2).map((v) => Math.round(v * k))));
		const pm = [['/', 535, 1500, 130, 30, 950, 400], ['/shop/', 255, 2100, 180, 60, 1200, 520], ['/product/example-product/', 152, 1700, 150, 40, 1000, 430], ['/blog/example-post/', 107, 1400, 110, 20, 900, 380], ['/contact/', 52, 1200, 90, 10, 800, 360], ['/checkout/', 37, 2800, 260, 90, 1500, 700]];
		const cm = [['US', 690, 1500, 130, 30, 950, 400], ['GB', 210, 1700, 150, 40, 1000, 450], ['CA', 140, 1800, 150, 40, 1050, 470], ['AU', 55, 2900, 240, 80, 1500, 720], ['DE', 40, 2300, 190, 50, 1250, 600]];
		const range = (p75, dist, ps, cs, dd) => ({ n: dd.reduce((a, r) => a + r[1], 0), p75: p75, dist: dist, pages: ps, countries: cs });
		const dm = daily([1600, 140, 40, 1000, 420], 38), dd = daily([900, 60, 20, 600, 350], 15);
		return {
			tier: 'paid', home: d.home, host: d.host, tz: d.tz, max_pages: 5, pages: pages, titles: {},
			before: { mobile: 38, desktop: 71 }, before_pro: {}, prefs: { home: 'weekly' }, events: events, rum_on: 1,
			rum: {
				sample: 4,
				ranges: { 30: {
					m: range({ lcp: 1600, inp: 140, cls: 40, fcp: 1000, ttfb: 420 }, { lcp: [91, 6, 3], inp: [95, 4, 1], cls: [97, 2, 1], fcp: [93, 5, 2], ttfb: [88, 9, 3] }, pm, cm, dm),
					d: range({ lcp: 900, inp: 60, cls: 20, fcp: 600, ttfb: 350 }, { lcp: [97, 2, 1], inp: [99, 1, 0], cls: [98, 1, 1], fcp: [98, 1, 1], ttfb: [92, 6, 2] }, scale(pm, 0.55, 0.4), scale(cm, 0.55, 0.4), dd),
				} },
				daily: { m: dm, d: dd },
			},
		};
	}

	/* ── fixes, from the latest test's findings ── */

	// (audit 06) Settings Try it can switch on (EasyOpt_Try_It::allowed()).
	const TRY_OPTS = ['easyopt_delay_js', 'easyopt_lcp_preload', 'easyopt_unused_css', 'easyopt_add_missing_dims', 'easyopt_font_display_swap', 'easyopt_preconnect', 'easyopt_lazy_images'];
	const TRY_NAMES = {
		easyopt_delay_js: __( 'Delay JavaScript', 'easy-optimizer' ),
		easyopt_lcp_preload: __( 'Preload main image (LCP)', 'easy-optimizer' ),
		easyopt_unused_css: __( 'Reduce unused CSS', 'easy-optimizer' ),
		easyopt_add_missing_dims: __( 'Add missing image dimensions', 'easy-optimizer' ),
		easyopt_font_display_swap: __( 'Font display swap', 'easy-optimizer' ),
		easyopt_preconnect: __( 'Preconnect', 'easy-optimizer' ),
		easyopt_lazy_images: __( 'Lazy load images', 'easy-optimizer' ),
	};
	const tryRunning = (t) => !!t && ['before', 'wait', 'after'].indexOf(t.step) !== -1;
	// Where a try stands, in place of its tip.
	function tryBlock(t) {
		const name = esc(TRY_NAMES[t.opt] || t.opt);
		const run = (txt, pct) => `<div class="sr-try is-run" role="status"><div class="sr-try__line"><span class="sr-spinner"></span><span>${txt}</span></div><div class="sr-try__bar"><i style="width:${pct}%"></i></div></div>`;
		if (t.step === 'before') { return run(sprintf( /* translators: %s: setting name */ __( 'Trying %s: testing the page as it is now (test 1 of 2)…', 'easy-optimizer' ), name ), 25); }
		if (t.step === 'wait') { return run(sprintf( /* translators: %s: setting name */ __( 'Trying %s: switched on, testing the page in a minute…', 'easy-optimizer' ), name ), 55); }
		if (t.step === 'after') { return run(sprintf( /* translators: %s: setting name */ __( 'Trying %s: testing the page with it on…', 'easy-optimizer' ), name ), 80); }
		const ok = `<button type="button" class="sr-btn sr-btn--ghost sr-btn--sm" data-act="tryclear">${__( 'OK', 'easy-optimizer' )}</button>`;
		const scores = t.base != null && t.res != null ? ` (${t.base} → ${t.res})` : '';
		if (t.step === 'kept') {
			const watch = t.watch > now() ? ' ' + sprintf( /* translators: %s: a time, e.g. 14:30 tomorrow */ __( 'Real visitors are watched for new script errors until %s; if any show up, it is put back.', 'easy-optimizer' ), fmtDay(D(t.watch)) + ' ' + fmtTime(D(t.watch)) ) : '';
			return `<div class="sr-try is-ok"><span><b>${sprintf( /* translators: %1$s: setting name, %2$s: points gained, e.g. +6 */ __( 'Kept %1$s: %2$s on phone', 'easy-optimizer' ), name, '+' + (t.res - t.base) )}</b>${esc(scores)}.${esc(watch)}</span><span class="sr-try__acts"><button type="button" class="sr-btn sr-btn--ghost sr-btn--sm" data-act="tryundo">${__( 'Undo', 'easy-optimizer' )}</button>${ok}</span></div>`;
		}
		let why;
		if (t.step === 'undone') { why = sprintf( /* translators: %s: setting name */ __( '%s is off again, as it was before.', 'easy-optimizer' ), name ); }
		else if (t.step === 'failed') { why = sprintf( /* translators: %s: setting name */ __( 'Couldn\'t finish trying %s: the speed test didn\'t complete. The setting is as it was.', 'easy-optimizer' ), name ); }
		else if (t.why === 'shift') { why = sprintf( /* translators: %s: setting name */ __( 'Put back %s. The layout shifted more with it on, so it is off again.', 'easy-optimizer' ), name ); }
		else if (t.why === 'errors') { why = sprintf( /* translators: %s: setting name */ __( 'Put back %s. Visitors\' browsers reported new script errors after it was switched on.', 'easy-optimizer' ), name ); }
		else { why = sprintf( /* translators: %1$s: setting name, %2$s: scores, e.g. (78 → 79) */ __( 'Put back %1$s. The phone score didn\'t go up enough%2$s, so it is off again. Nothing else changed.', 'easy-optimizer' ), name, scores ); }
		return `<div class="sr-try"><span>${esc(why)}</span><span class="sr-try__acts">${ok}</span></div>`;
	}

	function fixCard(S, rows, src) {
		const settings = (S.o.getSettings && S.o.getSettings()) || {};
		const d = S.data, pro = isPro(d), tr = d.try || null, can = d.try_opts || TRY_OPTS, busy = tryRunning(tr);
		const items = (rows || []).filter((r) => (r.state !== 'enable' || !r.opt || Number(settings[r.opt]) !== 1) && !(tr && r.opt === tr.opt)).slice(0, 3);
		const tryBtn = (r) => {
			if (r.state !== 'enable' || !r.opt || can.indexOf(r.opt) === -1) { return ''; }
			return pro
				? `<button type="button" class="sr-btn sr-btn--solid sr-btn--sm" data-act="try" data-opt="${esc(r.opt)}"${busy ? ' disabled' : ''} title="${esc(__( 'Switch it on, test the page, and keep it only if the score goes up.', 'easy-optimizer' ))}">${__( 'Try it', 'easy-optimizer' )}</button>`
				: `<button type="button" class="sr-btn sr-btn--ghost sr-btn--sm" data-act="pro">${__( 'Try it', 'easy-optimizer' )} <span class="sr-tag sr-tag--pro">${__( 'Pro', 'easy-optimizer' )}</span></button>`;
		};
		let body = tr ? tryBlock(tr) : '';
		if (!items.length) {
			body += tr ? '' : `<p class="sr-muted sr-small">${src ? __( 'Nothing left that Easy Optimizer can fix on this page. What remains is your theme, your plugins or your host.', 'easy-optimizer' ) : __( 'Run a test to see what is slowing the page down.', 'easy-optimizer' )}</p>`;
		} else {
			body += items.map((r, i) => {
				const chips = (r.metrics || []).map((m) => `<span class="sr-tag">${esc(m)}</span>`).join('');
				const save = r.display || (r.savings_ms > 0 ? (r.savings_ms >= 1000 ? sprintf( /* translators: %s: another part of this message */ __( 'about %s s', 'easy-optimizer' ), (r.savings_ms / 1000).toFixed(1) ) : sprintf( /* translators: %s: time saved, in milliseconds */ __( 'about %s ms', 'easy-optimizer' ), Math.round(r.savings_ms) )) : '');
				const note = (r.state === 'tune' || r.video) && r.note ? `<p>${esc(r.note)}</p>` : '';
				return `<div class="sr-fix"><span class="sr-fix__n">${i + 1}</span><div class="sr-fix__t"><b>${esc(r.title)}</b>${note}<div class="sr-impact">${pro ? tryBtn(r) : ''}<button type="button" class="sr-btn sr-btn--soft sr-btn--sm" data-act="nav" data-tab="${esc(r.tab || '')}" data-sub="${esc(r.sub || '')}">${esc(r.label || __( 'Open settings', 'easy-optimizer' ))}</button>${pro ? '' : tryBtn(r)}${chips}${save ? `<span class="sr-soft sr-small">${esc(save)}</span>` : ''}</div></div></div>`;
			}).join('');
		}
		return `<div class="sr-card" id="sr-fix"><div class="sr-card__hd"><h3>${__( 'What to fix next', 'easy-optimizer' )}</h3>${src ? `<p>${sprintf( /* translators: %s: a sentence saying where the tips come from */ __( '%s Each one is a setting you already have.', 'easy-optimizer' ), esc(src) )}</p>` : ''}</div>${body}</div>`;
	}

	/* ── (audit 06 E7) script errors from real visitors ── */

	function errorsCard(S) {
		const d = S.data, x = d.js_errors;
		if (!isPro(d) || !x) { return ''; }
		const k = Number(x.sample) || 4;
		const items = x.items || [], learned = x.learned || [];
		let body = '';
		if (!x.delay) {
			body = `<p class="sr-muted sr-small">${__( 'Delay JavaScript is off, so there is nothing to watch: errors are collected only on pages where it runs.', 'easy-optimizer' )}</p>`;
		} else if (!items.length && !learned.length) {
			body = `<p class="sr-muted sr-small">${__( 'No script errors from visitors in the last 14 days.', 'easy-optimizer' )}</p>`;
		}
		const fname = (f) => (f === 'inline' || !f ? __( 'A script in the page', 'easy-optimizer' ) : String(f).split('/').pop());
		body += items.map((it, i) => {
			const visits = it.n * k;
			let where = sprintf( /* translators: %s: number of visits */ _n( 'about %s visit', 'about %s visits', visits, 'easy-optimizer' ), fmtN(visits) );
			where += ' · ' + (it.pages > 1 ? sprintf( /* translators: %s: number of pages */ _n( '%s page', '%s pages', it.pages, 'easy-optimizer' ), it.pages ) : it.page);
			if (it.n >= 4 && it.mob / it.n >= 0.6) { where += ' · ' + __( 'mostly phones', 'easy-optimizer' ); }
			const fix = it.fix
				? `<button type="button" class="sr-btn sr-btn--solid sr-btn--sm" data-act="errapply" data-key="${esc(it.key)}">${esc(it.fix.kind === 'jquery' ? __( 'Load jQuery without delay', 'easy-optimizer' ) : sprintf( /* translators: %s: a script name, e.g. swiper */ __( 'Exclude %s from Delay JavaScript', 'easy-optimizer' ), it.fix.kw ))}</button><span class="sr-tag">${__( 'Suggested', 'easy-optimizer' )}</span>`
				: `<button type="button" class="sr-btn sr-btn--soft sr-btn--sm" data-act="nav" data-tab="optimization" data-sub="js">${__( 'Open Delay JavaScript', 'easy-optimizer' )}</button>`;
			return `<div class="sr-fix"><span class="sr-fix__n">${i + 1}</span><div class="sr-fix__t"><b>${esc(fname(it.file))}</b><p>"${esc(it.msg)}" · ${esc(where)}</p><div class="sr-impact">${fix}<button type="button" class="sr-btn sr-btn--ghost sr-btn--sm" data-act="errdismiss" data-key="${esc(it.key)}">${__( 'Not a problem', 'easy-optimizer' )}</button></div></div></div>`;
		}).join('');
		body += learned.map((l) => {
			const what = l.kind === 'jquery' ? __( 'jQuery and WordPress core scripts', 'easy-optimizer' ) : l.kw;
			const note = l.since ? sprintf( /* translators: %s: when, e.g. 2 hours ago */ __( 'The error was seen again %s, so it may have another cause.', 'easy-optimizer' ), ago(l.since) ) : __( 'No errors from it since.', 'easy-optimizer' );
			return `<div class="sr-fix"><span class="sr-fix__n sr-fix__n--ok">✓</span><div class="sr-fix__t"><b>${esc(sprintf( /* translators: %1$s: script name, %2$s: when, e.g. 2 days ago */ __( '%1$s, kept out of Delay JavaScript %2$s', 'easy-optimizer' ), what, ago(l.at) ))}</b><p>${esc(note)}${l.auto ? ' ' + esc(__( 'Added for you.', 'easy-optimizer' )) : ''}</p><div class="sr-impact"><button type="button" class="sr-btn sr-btn--ghost sr-btn--sm" data-act="errundo" data-key="${esc(l.key)}">${__( 'Undo', 'easy-optimizer' )}</button><span class="sr-tag sr-tag--g">${__( 'Fixed', 'easy-optimizer' )}</span></div></div></div>`;
		}).join('');
		const auto = x.delay ? `<div class="sr-errauto"><label><input type="checkbox" data-act="errauto"${x.auto ? ' checked' : ''}> ${__( 'Add exclusions for me when a script breaks a page', 'easy-optimizer' )}</label><span class="sr-muted sr-small">${__( 'You get an email each time, and Undo is one click.', 'easy-optimizer' )}</span></div>` : '';
		return `<div class="sr-card"><div class="sr-card__hd"><h3>${__( 'JavaScript errors from real visitors', 'easy-optimizer' )}</h3><span class="sr-tag sr-tag--pro">${__( 'Pro', 'easy-optimizer' )}</span><span class="sp"></span><span class="sr-muted sr-small">${__( 'Last 14 days · pages where Delay JavaScript runs', 'easy-optimizer' )}</span></div>${body}${auto}<p class="sr-soft sr-small" style="margin:12px 0 0">${__( 'Only the error message, the script\'s file name and the page address are collected, from the visits real-visitor tracking measures, and they stay on this site.', 'easy-optimizer' )}</p></div>`;
	}

	/* ── alerts, written as sentences ── */

	function alertsCard(S) {
		const d = S.data, pro = isPro(d), paid = d.tier === 'paid';
		const p = d.prefs || { alerts: 1, drop: 8, retest: 1, retest_delay: 3600, monthly: 1, home: 'weekly' };
		const dis = pro ? '' : ' disabled';
		const email = p.email || d.email || '';
		const tg = (key, on, lock) => `<button type="button" class="sr-tg${on ? ' on' : ''}" role="switch" aria-checked="${!!on}" data-pref="${key}"${!pro || lock ? ' disabled' : ''}><span class="screen-reader-text">${__( 'On', 'easy-optimizer' )}</span></button>`;
		const sel = (key, val, list, label) => `<select class="sr-select" data-pref="${key}" aria-label="${esc(label)}"${dis}>${list.map((kv) => `<option value="${kv[0]}"${String(val) === String(kv[0]) ? ' selected' : ''}>${kv[1]}</option>`).join('')}</select>`;
		const line = (toggle, html, lock) => `<div class="b-line">${toggle || '<span class="b-line__sp"></span>'}<div>${html}${lock ? `<div class="sr-locknote">${ic('lock', 'sr-ico sr-ico--sm')} ${esc(lock)}</div>` : ''}</div></div>`;
		let h = line(tg('alerts', pro && p.alerts), `${__( 'Email', 'easy-optimizer' )} <input type="email" class="sr-input" data-pref="email" value="${esc(email)}" placeholder="${__( 'you@example.com', 'easy-optimizer' )}" aria-label="${__( 'Email address', 'easy-optimizer' )}"${dis}> ${sprintf( /* translators: %s: another part of this message */ __( 'when the phone score drops %s points or more.', 'easy-optimizer' ), sel('drop', p.drop, [['5', '5'], ['8', '8'], ['12', '12']], __( 'Points', 'easy-optimizer' )) )}`);
		h += line(tg('retest', pro && p.retest), sprintf( /* translators: %s: another part of this message */ __( 'Test again %s after a plugin or theme updates.', 'easy-optimizer' ), sel('retest_delay', p.retest_delay, [['3600', __( 'an hour', 'easy-optimizer' )], ['10800', __( '3 hours', 'easy-optimizer' )]], __( 'Delay', 'easy-optimizer' )) ));
		h += line(tg('monthly', paid && p.monthly, !paid), __( 'Send me a monthly summary on the first Monday.', 'easy-optimizer' ), d.tier === 'trial' ? __( 'Paid Pro only.', 'easy-optimizer' ) : '');
		if (paid) {
			h += line('', sprintf( /* translators: %s: another part of this message */ __( 'Test the home page %s. Other pages are tested every Monday.', 'easy-optimizer' ), sel('home', p.home, [['weekly', __( 'every Monday', 'easy-optimizer' )], ['daily', __( 'every day', 'easy-optimizer' )]], __( 'Home page schedule', 'easy-optimizer' )) ));
		}
		const foot = pro ? '' : (d.tier === 'ended' ? proBtn(__( 'Keep Pro', 'easy-optimizer' ), 'sr-btn--solid sr-btn--sm') : `<button type="button" class="sr-btn sr-btn--soft sr-btn--sm" data-act="pro">${ic('lock', 'sr-ico sr-ico--sm')}${__( 'See what Pro adds', 'easy-optimizer' )}</button>`);
		return `<div class="sr-card" id="sr-alerts"><div class="sr-card__hd"><h3>${__( 'Tell me when…', 'easy-optimizer' )}</h3>${pro ? '' : `<span class="sr-tag sr-tag--pro">${__( 'Pro', 'easy-optimizer' )}</span>`}</div><div class="b-sentence">${h}</div>${foot ? `<div style="margin-top:10px">${foot}</div>` : ''}</div>`;
	}
	function savePrefs(S) {
		const out = {};
		S.el.querySelectorAll('#sr-alerts [data-pref]').forEach((n) => {
			const k = n.dataset.pref;
			if (n.classList.contains('sr-tg')) {
				out[k] = n.classList.contains('on') ? 1 : 0;
			} else if (k !== 'monthly' || !n.disabled) {
				out[k] = n.value;
			}
		});
		if (out.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(out.email)) {
			S.toast(__( "That email address doesn't look right.", 'easy-optimizer' ), 'error');
			return;
		}
		['drop', 'retest_delay'].forEach((k) => { if (k in out) { out[k] = Number(out[k]); } });
		S.api('POST', '/speed/prefs', { prefs: out }).then((r) => {
			S.data.prefs = Object.assign({}, S.data.prefs || {}, out);
			S.toast(r.message || __( 'Saved.', 'easy-optimizer' ), 'ok');
		}).catch((e) => S.toast(e.message, 'error'));
	}

	/* ── Scores ── */

	function curPage(S) {
		const ps = S.data.pages || [];
		return ps[S.pg] || ps[0] || { url: S.data.home, home: true, mobile: [], desktop: [] };
	}
	function sourceLabel(S, src, home) {
		if (src === 'manual') { return __( 'Your test', 'easy-optimizer' ); }
		if (src === 'event') { return __( 'Test after a change', 'easy-optimizer' ); }
		if (src === 'confirm') { return __( 'Re-test', 'easy-optimizer' ); }
		if (S.data.tier === 'trial') { return __( 'Scheduled check', 'easy-optimizer' ); }
		return home && (S.data.prefs || {}).home === 'daily' ? __( 'Daily test', 'easy-optimizer' ) : __( 'Weekly test', 'easy-optimizer' );
	}
	function refScore(S, dev) {
		const d = S.data;
		if (d.tier === 'trial' && d.before_pro && d.before_pro[dev] != null) {
			return { v: Number(d.before_pro[dev]), label: __( 'Before Pro', 'easy-optimizer' ), since: __( 'since Pro switched on', 'easy-optimizer' ) };
		}
		if (d.before && d.before[dev] != null) {
			return { v: Number(d.before[dev]), label: __( 'Before Easy Optimizer', 'easy-optimizer' ), since: __( 'since Easy Optimizer', 'easy-optimizer' ) };
		}
		return null;
	}
	/** (2.9.0) A free site with no own Google key that has used today's tests. */
	function freeOut(d) {
		const f = d.free || {};
		return !f.own_key && f.manual_left != null && Number(f.manual_left) <= 0;
	}
	function testsLeft(S) {
		const d = S.data;
		if (!isPro(d)) {
			const f = d.free || {};
			return f.own_key ? '' : sprintf( /* translators: %1$s: tests left today, %2$s: tests allowed a day */ __( '%1$s of %2$s left today', 'easy-optimizer' ), Number(f.manual_left) || 0, Number(f.manual_limit) || 3 );
		}
		const t = d.tests || { used: 0, limit: 10 };
		return sprintf( /* translators: %1$s: another part of this message, %2$s: tests allowed a day */ __( '%1$s of %2$s left today', 'easy-optimizer' ), Math.max(0, Number(t.limit) - Number(t.used)) || 0, Number(t.limit) || 0 );
	}

	function filters(S) {
		const d = S.data, pro = isPro(d), page = curPage(S);
		let h = `<div class="sr-filters">${devSeg(S)}`;
		if (pro && (d.pages || []).length > 1) {
			h += `<select class="sr-select" data-sel="pg" aria-label="${__( 'Page', 'easy-optimizer' )}">${d.pages.map((p, i) => `<option value="${i}"${S.pg === i ? ' selected' : ''}>${esc(pageName(p.url, p.home))}</option>`).join('')}</select>`;
		}
		h += '<span class="sp"></span>';
		const running = S.jobs.length || S.freeRun;
		if (pro) {
			const nx = page.home ? (d.next && d.next.home) : (d.next && d.next.pages);
			if (nx && !running) { h += `<span class="sr-next">${ic('calendar', 'sr-ico sr-ico--sm')}${sprintf( /* translators: %s: another part of this message */ __( 'Next test %s', 'easy-optimizer' ), esc(nextTxt(nx)) )}</span>`; }
		}
		if (running) {
			h += `<span class="sr-next sr-next--busy"><span class="sr-spinner"></span>${S.freeRun ? 'Testing your site, 1 to 2 minutes' : 'Testing now, about a minute'}</span>`;
		} else if (d.tier === 'free' && freeOut(d)) {
			// (2.9.0) Out of free tests: the Pro ask instead of a Run button
			// that could only fail. Soft: the page's solid Pro button is in a lock card.
			h += `<span class="sr-soft sr-small"><b>${__( 'No free tests left today.', 'easy-optimizer' )}</b> ${__( 'Pro gives you 10 a day.', 'easy-optimizer' )}</span><button type="button" class="sr-btn sr-btn--soft sr-btn--sm" data-act="pro">${__( 'Try Pro free', 'easy-optimizer' )}</button>`;
		} else if (pro || d.tier === 'free') {
			h += `<button type="button" class="sr-btn sr-btn--ghost sr-btn--sm" data-act="runtest">${ic('refresh', 'sr-ico sr-ico--sm')}${__( 'Run test now', 'easy-optimizer' )}</button>`;
			const left = testsLeft(S);
			if (left) { h += `<span class="sr-soft sr-small">${left}</span>`; }
		}
		return h + '</div>';
	}

	function statusStrip(S) {
		const d = S.data;
		if (d.tier === 'free') {
			const a = freeResult(S, 'mobile');
			return `<div class="sr-strip sr-strip--free"><span class="dot"></span><span>${a ? `<b>${__( 'Your latest test', 'easy-optimizer' )}</b> ${sprintf( /* translators: %1$s: another part of this message, %2$s: another part of this message */ __( '· %1$s, %2$s · run from the dashboard', 'easy-optimizer' ), esc(fmtDay(D(a.tested_at))), esc(fmtTime(D(a.tested_at))) )}` : `<b>${__( 'No test yet.', 'easy-optimizer' )}</b> ${__( 'Run one to see your scores.', 'easy-optimizer' )}`}</span></div>`;
		}
		if (d.tier === 'ended') {
			return `<div class="sr-strip sr-strip--free"><span class="dot"></span><span><b>${__( 'Your Pro trial has ended,', 'easy-optimizer' )}</b> ${__( 'so the tests have stopped. Your results stay here.', 'easy-optimizer' )}</span><span class="sp"></span><button type="button" class="sr-link" data-act="pro">${__( 'Keep Pro', 'easy-optimizer' )}</button></div>`;
		}
		if (d.tier === 'trial') {
			const left = Number(d.trial_days_left) || 0;
			return `<div class="sr-strip sr-strip--trial"><span class="dot"></span><span><b>${__( 'Pro trial', 'easy-optimizer' )}</b> ${__( '· we test your home page on day 0, day 1, then every 3 days', 'easy-optimizer' )}${left ? sprintf( /* translators: %s: number of days */ _n( ' · %s day left', ' · %s days left', left, 'easy-optimizer' ), left ) : ''}</span><span class="sp"></span><button type="button" class="sr-link" data-act="pro">${__( 'Keep Pro', 'easy-optimizer' )}</button></div>`;
		}
		const n = (d.pages || []).length || 1, daily = (d.prefs || {}).home === 'daily';
		let last = 0;
		(d.pages || []).forEach((p) => { const r = p.mobile[p.mobile.length - 1]; if (r && r[0] > last) { last = r[0]; } });
		return `<div class="sr-strip"><span class="dot"></span><span><b>${sprintf( /* translators: %s: number of pages */ _n( 'Testing %s page', 'Testing %s pages', n, 'easy-optimizer' ), n )}</b> ${sprintf( /* translators: %s: another part of this message */ __( '· %s · phone and desktop · middle of 3 runs', 'easy-optimizer' ), daily ? __( 'home page every day, others every Monday', 'easy-optimizer' ) : __( 'every Monday', 'easy-optimizer' ) )}</span><span class="sp"></span>${last ? `<span class="sr-soft">${sprintf( /* translators: %1$s: another part of this message, %2$s: another part of this message */ __( 'Last test %1$s, %2$s', 'easy-optimizer' ), esc(fmtDay(D(last))), esc(fmtTime(D(last))) )}</span>` : ''}</div>`;
	}

	function dropAlert(S) {
		const d = S.data, x = d.drop;
		if (!x || !isPro(d)) { return ''; }
		const m = x.metric && x.metric.k ? sprintf( /* translators: %1$s: another part of this message, %2$s: another part of this message, %3$s: another part of this message */ __( ' Biggest change: %1$s %2$s → %3$s.', 'easy-optimizer' ), esc(x.metric.k.toUpperCase()), esc(fmt(x.metric.k, x.metric.from)), esc(fmt(x.metric.k, x.metric.to)) ) : '';
		const ev = (x.events || []).filter((e) => e[1] !== 'cache_cleared').slice(-2).map((e) => sprintf( /* translators: %1$s: another part of this message, %2$s: another part of this message */ __( 'On %1$s, %2$s.', 'easy-optimizer' ), esc(fmtDay(D(e[0]))), esc(midSentence(eventText(e[1], e[2]))) )).join(' ');
		const mail = x.mailed ? sprintf( /* translators: %s: email address */ __( ' We emailed %s.', 'easy-optimizer' ), esc(x.mailed) ) : '';
		return `<div class="sr-alert" role="alert"><div class="sr-alert__ic">${ic('down')}</div><div class="sr-alert__t"><b>${sprintf( /* translators: %1$s: phone score before, %2$s: phone score now */ __( 'Phone score dropped from %1$s to %2$s', 'easy-optimizer' ), Number(x.from), Number(x.to) )}</b><p>${sprintf( /* translators: %s: another part of this message */ __( '%s · home page · confirmed by a re-test.', 'easy-optimizer' ), esc(fmtDay(D(x.at))) )}${m} ${ev}${mail}</p><div class="sr-alert__acts"><button type="button" class="sr-btn sr-btn--solid sr-btn--sm" data-act="scrollfix">${__( 'See how to fix it', 'easy-optimizer' )}</button><button type="button" class="sr-btn sr-btn--ghost sr-btn--sm" data-act="runtest">${__( 'Test again', 'easy-optimizer' )}</button></div></div></div>`;
	}

	function freeResult(S, dev) {
		const r = ((S.data.free || {}).results || {})[dev] || {};
		const a = r.after && r.after.score != null ? r.after : (r.before && r.before.score != null ? r.before : null);
		return a;
	}
	function parseMs(s) {
		// (2.9.0) "1,450 ms": a comma before three digits groups thousands.
		const m = String(s || '').replace(/[\s ]+/g, '').replace(/,(?=\d{3}(?!\d))/g, '').replace(',', '.').match(/^([\d.]+)(ms|s)$/i);
		return m ? (m[2].toLowerCase() === 's' ? 1000 * parseFloat(m[1]) : parseFloat(m[1])) : null;
	}

	function scoreCard(S) {
		const d = S.data, dev = S.dev, devL = DEVL[dev];
		if (d.tier === 'free') {
			const a = freeResult(S, dev), r = ((d.free || {}).results || {})[dev] || {};
			if (!a) {
				return `<div class="sr-card a-scorecard"><div class="lbl">${sprintf( /* translators: %s: device, Phone or Desktop */ __( '%s score · Home page', 'easy-optimizer' ), devL )}</div><div class="sr-ring sr-ring--empty">?</div><p class="sr-small sr-muted">${__( 'No test yet. Run one from here or the dashboard.', 'easy-optimizer' )}</p></div>`;
			}
			const was = r.before && r.after && r.after.score != null && r.before.score != null ? Number(r.before.score) : null;
			return `<div class="sr-card a-scorecard"><div class="lbl">${sprintf( /* translators: %s: device, Phone or Desktop */ __( '%s score · Home page', 'easy-optimizer' ), devL )}</div>${ring(Number(a.score), 140, 12, { fs: 48 })}${stTag(scoreSt(Number(a.score)))}<div class="sr-small sr-muted">${sprintf( /* translators: %s: another part of this message */ __( 'Your test · %s', 'easy-optimizer' ), esc(fmtDay(D(a.tested_at))) )}</div>${was != null ? gainLine(Number(a.score) - was, __( 'since Easy Optimizer', 'easy-optimizer' ), was) : ''}</div>`;
		}
		const page = curPage(S), rows = page[dev] || [], L = rows[rows.length - 1], P = rows[rows.length - 2];
		const name = esc(pageName(page.url, page.home));
		if (!L) {
			return `<div class="sr-card a-scorecard"><div class="lbl">${sprintf( /* translators: %1$s: device, Phone or Desktop, %2$s: page name */ __( '%1$s score · %2$s', 'easy-optimizer' ), devL, name )}</div><div class="sr-ring sr-ring--empty"><span class="sr-spinner"></span></div><p class="sr-small sr-muted">${d.tier === 'ended' ? __( 'No results for this page.', 'easy-optimizer' ) : __( 'The first test runs within a few minutes.', 'easy-optimizer' )}</p></div>`;
		}
		const ref = page.home ? refScore(S, dev) : null;
		return `<div class="sr-card a-scorecard"><div class="lbl">${sprintf( /* translators: %1$s: device, Phone or Desktop, %2$s: page name */ __( '%1$s score · %2$s', 'easy-optimizer' ), devL, name )}</div>${ring(L[1], 140, 12, { fs: 48 })}${stTag(scoreSt(L[1]))}<div class="sr-small sr-muted">${esc(sourceLabel(S, L[7], page.home))} · ${esc(fmtDay(D(L[0])))}${P ? ' · ' + deltaTxt(L[1] - P[1], __( 'since the test before', 'easy-optimizer' )) : ''}</div>${ref ? gainLine(L[1] - ref.v, ref.since, ref.v) : ''}</div>`;
	}
	function gainLine(g, since, was) {
		return `<div class="sr-small"><span class="${g >= 0 ? 'gain' : 'sr-delta sr-delta--down'}">${g >= 0 ? '+' : '−'}${Math.abs(g)}</span> <span class="sr-muted">${sprintf( /* translators: %1$s: a phrase, e.g. "since Easy Optimizer", %2$s: score before */ __( '%1$s (was %2$s)', 'easy-optimizer' ), esc(since), was )}</span></div>`;
	}

	function rumLine(S) {
		const d = S.data, link = (t) => `<button type="button" class="sr-link" data-go="visitors">${t}</button>`;
		const ico = ic('users', 'sr-ico sr-ico--sm');
		if (!isPro(d)) {
			return `<div class="a-rum">${ico}<span><b>${__( 'Real visitors', 'easy-optimizer' )}</b> <span class="sr-tag sr-tag--pro">${__( 'Pro', 'easy-optimizer' )}</span> ${__( 'How fast it is for the people who actually visit.', 'easy-optimizer' )}</span><span class="sp"></span>${link(__( 'How it works →', 'easy-optimizer' ))}</div>`;
		}
		if (!Number(d.rum_on)) {
			return `<div class="a-rum">${ico}<span>${__( 'How fast is it for real visitors? A lab test can\'t tell you that.', 'easy-optimizer' )}</span><span class="sp"></span>${link(__( 'Turn on real-visitor tracking →', 'easy-optimizer' ))}</div>`;
		}
		const dv = S.dev === 'mobile' ? 'm' : 'd', x = d.rum && d.rum.ranges && d.rum.ranges['30'] && d.rum.ranges['30'][dv];
		if (!x || !x.n || !x.dist || !x.dist.lcp) {
			return `<div class="a-rum">${ico}<span><b>${__( 'Real visitors:', 'easy-optimizer' )}</b> ${__( 'waiting for the first visits. Numbers usually appear within the hour.', 'easy-optimizer' )}</span><span class="sp"></span>${link(__( 'Real visitors →', 'easy-optimizer' ))}</div>`;
		}
		return `<div class="a-rum">${ico}<span><b>${__( 'Real visitors:', 'easy-optimizer' )}</b> ${sprintf( /* translators: %1$s: percentage, %2$s: another part of this message */ __( '%1$s%% of %2$s visits show the main content in under 2.5 s.', 'easy-optimizer' ), x.dist.lcp[0], S.dev === 'mobile' ? 'phone' : 'desktop' )}</span>${stTag(mSt(FIELD.lcp, x.p75 && x.p75.lcp))}<span class="sp"></span>${link(__( 'See real visitors →', 'easy-optimizer' ))}</div>`;
	}

	function metricsCard(S) {
		const d = S.data, dev = S.dev;
		let tiles = '';
		let label = __( 'Lab test · middle of 3 runs', 'easy-optimizer' );
		if (d.tier === 'free') {
			const a = freeResult(S, dev);
			label = __( 'Lab test', 'easy-optimizer' );
			const list = [
				{ k: 'lcp', name: 'LCP', long: __( 'Largest Contentful Paint', 'easy-optimizer' ), hint: __( 'Main content shows', 'easy-optimizer' ), raw: a && a.lcp, v: a ? parseMs(a.lcp) : null, thr: LAB.lcp },
				{ k: 'cls', name: 'CLS', long: __( 'Cumulative Layout Shift', 'easy-optimizer' ), hint: __( 'Layout jumps', 'easy-optimizer' ), raw: a && a.cls, v: a && a.cls !== '' && !isNaN(parseFloat(a.cls)) ? 1000 * parseFloat(String(a.cls).replace(',', '.')) : null, thr: LAB.cls },
				// (2.9.0) Lab TBT; older results kept it under `inp`.
				{ k: 'tbt', name: 'TBT', long: __( 'Total Blocking Time', 'easy-optimizer' ), hint: __( 'Page answers taps', 'easy-optimizer' ), raw: a && (a.tbt || a.inp), v: a ? parseMs(a.tbt || a.inp) : null, thr: LAB.tbt },
			];
			tiles = list.map((x) => {
				const s = mSt(x.thr, x.v);
				return `<div class="a-metric${s ? ' is-' + s : ''}"><div class="k"><abbr title="${esc(x.long)}">${x.name}</abbr></div><div class="v">${esc(x.raw || '–')}</div>${labTag(s, a && a.score)}<div class="h">${esc(x.hint)}</div></div>`;
			}).join('');
		} else {
			const page = curPage(S), rows = page[dev] || [], L = rows[rows.length - 1], P = rows[rows.length - 2];
			if (L && L[7] === 'manual') { label = __( 'Lab test · 1 run', 'easy-optimizer' ); }
			tiles = LAB_META.map((x) => {
				const v = L ? L[RK[x.k]] : null, s = mSt(LAB[x.k], v);
				let h = esc(x.hint);
				if (L && P) {
					const diff = v - P[RK[x.k]], sig = { lcp: 200, fcp: 150, si: 300, tbt: 40, cls: 20 }[x.k];
					if (Math.abs(diff) >= sig) {
						const word = x.k === 'cls' ? (diff > 0 ? __( 'more shift', 'easy-optimizer' ) : __( 'less shift', 'easy-optimizer' )) : x.k === 'tbt' ? (diff > 0 ? 'longer' : 'shorter') : (diff > 0 ? 'slower' : 'faster');
						h = `<span class="sr-delta sr-delta--${diff > 0 ? 'down' : 'up'}">${diff > 0 ? '▲' : '▼'} ${esc(fmt(x.k, Math.abs(diff)))} ${word}</span>`;
					}
				}
				return `<div class="a-metric${s ? ' is-' + s : ''}"><div class="k"><abbr title="${esc(x.long)}">${x.name}</abbr><span class="sr-soft" title="${__( 'Share of the score', 'easy-optimizer' )}">${x.w}</span></div><div class="v">${esc(fmt(x.k, v))}</div>${labTag(s, L && L[1])}<div class="h">${h}</div></div>`;
			}).join('');
		}
		return `<div class="sr-card"><div class="sr-card__hd"><h3>${__( 'What makes up the score', 'easy-optimizer' )}</h3><span class="sp"></span><span class="sr-soft sr-small">${label}</span></div><div class="a-metrics">${tiles}</div>${rumLine(S)}</div>`;
	}

	function skeletonChart() {
		let s = '';
		[0, 1, 2, 3].forEach((i) => { const y = 24 + i * 60; s += `<line x1="44" x2="790" y1="${y}" y2="${y}" stroke="#e2e8f0"/><rect x="8" y="${y - 5}" width="24" height="10" rx="3" fill="#e2e8f0"/>`; });
		for (let i = 0; i < 12; i++) { s += `<rect x="${54 + i * 62}" y="216" width="34" height="8" rx="3" fill="#e2e8f0"/>`; }
		return `<svg viewBox="0 0 800 232" width="100%" height="232" preserveAspectRatio="none" aria-hidden="true">${s}</svg>`;
	}

	function scoreSeries(S, dev) {
		const d = S.data, page = curPage(S), all = page[dev] || [];
		const from = d.tier === 'paid' ? now() - Number(S.span) * 86400 : 0;
		const rows = all.filter((r) => r[0] >= from);
		const other = page[dev === 'mobile' ? 'desktop' : 'mobile'] || [];
		const t0 = rows.length ? rows[0][0] : now();
		const xs = rows.map((r) => (r[0] - t0) / 86400);
		const evs = eventsOf(d).filter((e) => rows.length && e.at >= t0 - 86400 && e.at <= rows[rows.length - 1][0]).slice(-8).map((e) => Object.assign(e, { x: (e.at - t0) / 86400 }));
		const twin = (t) => { let best = null; other.forEach((o) => { if (Math.abs(o[0] - t) < 1800) { best = o; } }); return best; };
		return { page: page, rows: rows, xs: xs, events: evs, twin: twin, t0: t0 };
	}

	function chartCard(S, bodyOnly) {
		const d = S.data, dev = S.dev, devL = DEVL[dev];
		if (!isPro(d) && d.tier !== 'ended') {
			const ghost = asExample(S, (X) => chartCard(X, true));
			const box = `<span class="sr-lock__ic">${ic('lock')}</span><h4>${__( 'See your score every week', 'easy-optimizer' )}</h4><p>${__( 'Pro tests your home page and up to 4 more pages every Monday, keeps 12 months of history and emails you if the score drops.', 'easy-optimizer' )}</p>${proBtn()}`;
			return `<div class="sr-card"><div class="sr-card__hd"><h3>${sprintf( /* translators: %s: device, Phone or Desktop */ __( '%s score, week by week', 'easy-optimizer' ), devL )}</h3><span class="sr-tag sr-tag--pro">${__( 'Pro', 'easy-optimizer' )}</span><span class="sp"></span>${exTag}</div>${exLock(ghost, box)}</div>`;
		}
		const x = scoreSeries(S, dev), rows = x.rows, ref = x.page.home ? refScore(S, dev) : null;
		const title = d.tier === 'paid' ? sprintf( /* translators: %1$s: device, Phone or Desktop, %2$s: another part of this message */ __( '%1$s score%2$s', 'easy-optimizer' ), devL, (d.pages || []).length > 1 ? ' · ' + esc(pageName(x.page.url, x.page.home)) : '' ) : sprintf( /* translators: %s: device, Phone or Desktop */ __( '%s score since your trial started', 'easy-optimizer' ), devL );
		const range = d.tier === 'paid' ? seg(S, 'span', __( 'Time range', 'easy-optimizer' ), [['84', __( '12 weeks', 'easy-optimizer' )], ['365', __( '12 months', 'easy-optimizer' )]]) : '';
		if (!rows.length) {
			return `<div class="sr-card"><div class="sr-card__hd"><h3>${title}</h3><span class="sp"></span>${range}</div><div class="sr-lock"><div class="sr-lock__ghost">${skeletonChart()}</div><div class="sr-lock__msg"><div class="sr-lock__box"><p>${d.tier === 'ended' ? __( 'No results in this period.', 'easy-optimizer' ) : __( 'Results appear here after the first test.', 'easy-optimizer' )}</p></div></div></div></div>`;
		}
		const dates = rows.map((r) => fmtDay(D(r[0])));
		let body;
		if (S.cv === 'table') {
			const trs = rows.map((r, i) => {
				const lo = i ? rows[i - 1][0] : -Infinity;
				const evs = x.events.filter((e) => e.at > lo && e.at <= r[0]).map((e) => esc(e.text)).join('; ');
				const tw = x.twin(r[0]);
				return `<tr><td>${esc(dates[i])} <span class="sr-soft">· ${esc(sourceLabel(S, r[7], x.page.home))}</span></td><td class="num">${pill(r[1])}</td><td class="num">${tw ? Number(tw[1]) : '–'}</td><td class="num">${esc(fmt('lcp', r[2]))}</td><td class="num">${esc(fmt('tbt', r[4]))}</td><td class="sr-muted">${evs || '–'}</td></tr>`;
			}).reverse().join('');
			body = `<div class="sr-scroll"><table class="sr-table"><thead><tr><th>${__( 'Date', 'easy-optimizer' )}</th><th class="num">${devL}</th><th class="num">${dev === 'mobile' ? __( 'Desktop', 'easy-optimizer' ) : __( 'Phone', 'easy-optimizer' )}</th><th class="num">LCP</th><th class="num">TBT</th><th>${__( 'What changed before it', 'easy-optimizer' )}</th></tr></thead><tbody>${trs}</tbody></table></div>`;
		} else {
			const ys = rows.map((r) => r[1]);
			const badLast = !!(d.drop && x.page.home && dev === 'mobile' && ys.length > 1 && ys[ys.length - 1] <= ys[ys.length - 2] - 5);
			const cfg = {
				h: 250, xs: x.xs, ys: ys, dates: dates, short: rows.map((r) => fmtShort(D(r[0]))), tags: rows.map((r) => sourceLabel(S, r[7], x.page.home).toLowerCase()),
				yMin: 0, yMax: 100, yTicks: [{ v: 0, label: '0' }, { v: 50, label: '50', thr: true }, { v: 90, label: '90', thr: true }, { v: 100, label: '100' }],
				ref: ref ? { v: ref.v, label: ref.label } : null, events: x.events, fmt: (v) => String(Math.round(v)), name: sprintf( /* translators: %s: device, Phone or Desktop */ __( '%s score', 'easy-optimizer' ), devL ), area: false,
				markers: rows.length <= 14, badLast: badLast,
				extra: (i) => { const r = rows[i], tw = x.twin(r[0]); return [['LCP', fmt('lcp', r[2])], ['TBT', fmt('tbt', r[4])], [dev === 'mobile' ? __( 'Desktop', 'easy-optimizer' ) : __( 'Phone', 'easy-optimizer' ), tw ? String(tw[1]) : '–']]; },
				aria: sprintf( /* translators: %1$s: device, Phone or Desktop, %2$s: first date, %3$s: last date, %4$s: another part of this message */ __( '%1$s score from %2$s to %3$s: %4$s', 'easy-optimizer' ), devL, dates[0], dates[dates.length - 1], ys.join(', ') ),
			};
			const evLegend = x.events.map((e, i) => `<span><i class="dot ${e.kind === 'upd' ? '' : esc(e.kind)}"></i><b>${i + 1}</b>&nbsp;${esc(e.date)} · ${esc(e.text)}</span>`).join('');
			body = chartSlot(cfg, S.charts) + `<div class="sr-legend"><span><i></i>${devL} score</span>${ref ? `<span><i class="ref"></i>${esc(ref.label)}</span>` : ''}<span>${__( '90+ good · 50–89 needs work · under 50 poor', 'easy-optimizer' )}</span></div>${evLegend ? `<div class="sr-legend">${evLegend}</div>` : ''}`;
		}
		if (bodyOnly) { return body; }
		return `<div class="sr-card"><div class="sr-card__hd"><h3>${title}</h3><span class="sp"></span>${range}${viewSeg(S)}</div>${body}</div>`;
	}

	function pagesCard(S, bodyOnly) {
		const d = S.data;
		if (d.tier === 'free') {
			const table = asExample(S, (X) => pagesCard(X, true));
			const box = `<span class="sr-lock__ic sr-lock__ic--sm">${ic('lock', 'sr-ico sr-ico--sm')}</span><p><b>${__( 'Up to 5 pages, every week.', 'easy-optimizer' )}</b> ${__( 'Your shop, products and posts, on phone and desktop.', 'easy-optimizer' )}</p><button type="button" class="sr-btn sr-btn--soft sr-btn--sm" data-act="pro">${__( 'See what Pro adds', 'easy-optimizer' )}</button>`;
			return `<div class="sr-card"><div class="sr-card__hd"><h3>${__( 'Pages we test', 'easy-optimizer' )}</h3><span class="sr-tag sr-tag--pro">${__( 'Pro', 'easy-optimizer' )}</span><span class="sp"></span>${exTag}</div>${exLock(table, box, 'sr-lock--sm')}</div>`;
		}
		const paid = d.tier === 'paid', max = Number(d.max_pages) || 1, list = d.pages || [];
		const rows = list.map((p, i) => {
			const a = p.mobile || [], b = p.desktop || [], L = a[a.length - 1], P = a[a.length - 2], B = b[b.length - 1];
			const rm = paid && !p.home ? `<button type="button" class="sr-x" data-act="rmpage" data-url="${esc(p.url)}" aria-label="${sprintf( /* translators: %s: another part of this message */ __( 'Stop testing %s', 'easy-optimizer' ), esc(pageName(p.url, p.home)) )}" title="${__( 'Stop testing this page', 'easy-optimizer' )}">${ic('x', 'sr-ico sr-ico--sm')}</button>` : '';
			const click = list.length > 1 ? ` class="is-click${S.pg === i ? ' is-on' : ''}" data-set="pg=${i}" tabindex="0"` : ' class="is-on"';
			return `<tr${click}><td><div class="sr-pg"><b>${esc(pageName(p.url, p.home))}</b><span>${esc(pathOf(p.url))}</span></div></td><td class="num">${L ? pill(L[1]) + (P ? ' ' + deltaTxt(L[1] - P[1]) : '') : `<span class="sr-soft sr-small">${__( 'first test soon', 'easy-optimizer' )}</span>`}</td><td class="num sr-hide-sm">${B ? pill(B[1]) : '–'}</td><td class="sr-hide-sm">${spark(a.slice(-12).map((r) => r[1]))}</td><td class="sr-rm">${rm}</td></tr>`;
		}).join('');
		let foot = '';
		if (paid) {
			const full = list.length >= max;
			foot = `<div class="a-add" data-form="addpage"><input type="text" class="sr-input" name="page" placeholder="${__( 'Add a page: paste its address or type a title', 'easy-optimizer' )}" aria-label="${__( 'Add a page', 'easy-optimizer' )}"${full ? ' disabled' : ''}><button type="button" class="sr-btn sr-btn--ghost sr-btn--sm" data-act="addpage"${full ? ' disabled' : ''}>${ic('plus', 'sr-ico sr-ico--sm')}${__( 'Add page', 'easy-optimizer' )}</button></div><div class="sr-small sr-soft" style="margin-top:8px">${full ? __( 'All 5 used. Remove one to add another. ', 'easy-optimizer' ) : ''}${__( 'You can also add pages from the Speed column in Posts, Pages and Products.', 'easy-optimizer' )}</div>`;
		} else if (d.tier === 'trial') {
			foot = `<div class="sr-small sr-muted" style="margin-top:10px">${ic('lock', 'sr-ico sr-ico--sm')} ${__( 'During the trial we test your home page. Paid Pro tests up to 5 pages.', 'easy-optimizer' )} <button type="button" class="sr-link" data-act="pro">${__( 'Keep Pro', 'easy-optimizer' )}</button></div>`;
		}
		const table = `<div class="sr-scroll"><table class="sr-table"><thead><tr><th>${__( 'Page', 'easy-optimizer' )}</th><th class="num">${__( 'Phone', 'easy-optimizer' )}</th><th class="num sr-hide-sm">${__( 'Desktop', 'easy-optimizer' )}</th><th class="sr-hide-sm">${__( 'Trend', 'easy-optimizer' )}</th><th><span class="screen-reader-text">${__( 'Remove', 'easy-optimizer' )}</span></th></tr></thead><tbody>${rows}</tbody></table></div>`;
		if (bodyOnly) { return table; }
		const sub = paid ? __( 'Every Monday, on phone and desktop. Click a page to chart it.', 'easy-optimizer' ) : d.tier === 'trial' ? __( 'Day 0, day 1, then every 3 days.', 'easy-optimizer' ) : __( 'Tests stopped when the trial ended.', 'easy-optimizer' );
		return `<div class="sr-card"><div class="sr-card__hd"><h3>${__( 'Pages we test', 'easy-optimizer' )}</h3>${paid ? `<span class="sr-tag">${list.length} of ${max}</span>` : ''}<p>${sub}</p></div>${table}${foot}</div>`;
	}

	function scores(S) {
		const d = S.data;
		let fixes, src;
		if (isPro(d) || d.tier === 'ended') {
			fixes = d.fixes && d.fixes.length ? d.fixes : ((d.free || {}).recommendations || {}).mobile;
			src = d.has_audits ? __( 'From the latest phone test of your home page.', 'easy-optimizer' ) : (fixes && fixes.length ? __( 'From your latest dashboard test.', 'easy-optimizer' ) : '');
		} else {
			fixes = ((d.free || {}).recommendations || {})[S.dev];
			src = fixes && fixes.length ? __( 'From your latest test.', 'easy-optimizer' ) : '';
		}
		let h = filters(S) + statusStrip(S) + dropAlert(S);
		h += `<div class="a-hero">${scoreCard(S)}${metricsCard(S)}</div>`;
		h += chartCard(S);
		h += `<div class="a-two">${pagesCard(S)}${fixCard(S, fixes, src)}</div>`;
		h += errorsCard(S);
		return h + `<div class="a-alerts">${alertsCard(S)}</div>`;
	}

	/* ── Real visitors ── */

	function lockedVisitors(d) {
		const li = (i, t) => `<li>${i}<span>${t}</span></li>`;
		const ok = ic('check', 'sr-ico sr-ico--sm'), sh = ic('shield', 'sr-ico sr-ico--sm');
		const ended = d.tier === 'ended';
		return `<div class="sr-card sr-optin"><div class="sr-optin__hd"><span class="sr-lock__ic">${ic('users')}</span><div><h3>${__( 'How fast is your site for real visitors?', 'easy-optimizer' )}</h3><p>${__( 'PageSpeed tests run on Google\'s servers, from one place, on one simulated phone. Real-visitor tracking measures the people who actually visit: their phones, their networks, their countries.', 'easy-optimizer' )}</p></div></div><div class="sr-cols2"><ul class="sr-list">${li(ok, __( 'Loading, responsiveness and stability, page by page', 'easy-optimizer' ))}${li(ok, __( 'Your slowest pages and countries', 'easy-optimizer' ))}${li(ok, __( "Whether you pass Google's Core Web Vitals", 'easy-optimizer' ))}</ul><ul class="sr-list">${li(sh, __( 'Off until you switch it on', 'easy-optimizer' ))}${li(sh, __( 'No cookies, no IP addresses kept', 'easy-optimizer' ))}${li(sh, __( 'Measures 1 in 4 visits with a 4 KB script', 'easy-optimizer' ))}</ul></div><div class="sr-optin__ft">${proBtn(ended ? __( 'Keep Pro', 'easy-optimizer' ) : __( 'Try Pro free for 14 days', 'easy-optimizer' ))}<span class="sr-soft sr-small">${__( 'Part of Easy Optimizer Pro.', 'easy-optimizer' )}</span></div></div>`;
	}
	function optIn() {
		const li = (t) => `<li>${ic('check', 'sr-ico sr-ico--sm')}<span>${t}</span></li>`;
		const no = (t) => `<li>${ic('x', 'sr-ico sr-ico--sm')}<span>${t}</span></li>`;
		return `<div class="sr-card sr-optin"><div class="sr-optin__hd"><span class="sr-lock__ic">${ic('users')}</span><div><h3>${__( 'Measure real visitors', 'easy-optimizer' )}</h3><p>${__( 'A small script (about 4 KB) measures how fast each page loads for 1 in 4 visitors and sends the timings to Easy Optimizer\'s servers. It loads after the page, so it doesn\'t slow anything down.', 'easy-optimizer' )}</p></div></div><div class="sr-cols2"><div><h4>${__( 'What\'s collected', 'easy-optimizer' )}</h4><ul class="sr-list">${li(__( 'The page address, without anything after the ?', 'easy-optimizer' ))}${li(__( 'Loading, responsiveness and stability times', 'easy-optimizer' ))}${li(__( 'Phone or desktop, and the country', 'easy-optimizer' ))}</ul></div><div><h4>${__( 'What isn\'t', 'easy-optimizer' )}</h4><ul class="sr-list sr-list--no">${no(__( 'No cookies or local storage', 'easy-optimizer' ))}${no(__( 'No IP addresses: used for the country, then dropped', 'easy-optimizer' ))}${no(__( 'Nothing from logged-in users', 'easy-optimizer' ))}</ul></div></div><div class="sr-optin__note">${ic('info', 'sr-ico sr-ico--sm')}<span>${__( 'When you switch it on, we add suggested text for your privacy policy to Settings › Privacy.', 'easy-optimizer' )}</span></div><div class="sr-optin__ft"><button type="button" class="sr-btn sr-btn--solid" data-act="rum" data-on="1">${__( 'Turn on real-visitor tracking', 'easy-optimizer' )}</button><span class="sr-soft sr-small">${__( 'Turn it off any time. Page detail is kept 90 days, site totals 12 months.', 'easy-optimizer' )}</span></div></div>`;
	}
	function sampleNote(S, x) {
		const d = S.data, sample = (d.rum && Number(d.rum.sample)) || 4;
		const n = x ? x.n : 0;
		const since = S.rg === '7' ? __( 'in the last 7 days', 'easy-optimizer' ) : sprintf( /* translators: %s: number of days */ _n( 'in the last %s day', 'in the last %s days', Number(S.rg), 'easy-optimizer' ), S.rg );
		return `<p class="sr-note">${ic('shield', 'sr-ico sr-ico--sm')}<span>${n ? sprintf( /* translators: %1$s: number of measured visits, %2$s: estimated number of visits, %3$s: another part of this message, %4$s: time period, e.g. "in the last 7 days", %5$s: a number, e.g. 4 (one visit in this many is measured) */ __( 'Based on %1$s of about %2$s %3$s visits %4$s (1 in %5$s is measured). ', 'easy-optimizer' ), fmtN(n), fmtN(n * sample), S.dev === 'mobile' ? 'phone' : 'desktop', since, sample ) : ''}${__( 'No cookies. IP addresses give the country, then are dropped. Logged-in users aren\'t measured.', 'easy-optimizer' )} <button type="button" class="sr-link" data-act="rum" data-on="0">${__( 'Turn off', 'easy-optimizer' )}</button></span></p>`;
	}
	function cwvStrip(x, devWord) {
		const g = (k) => (x.dist && x.dist[k] ? x.dist[k][0] : null);
		const failing = ['lcp', 'inp', 'cls'].filter((k) => g(k) != null && g(k) < 75);
		if (!failing.length) {
			return `<div class="a-cwv">${shape('good')}<b>${__( 'Passes Core Web Vitals', 'easy-optimizer' )}</b><span class="sr-muted">${sprintf( /* translators: %s: device, phone or desktop */ __( 'Loading, responsiveness and stability are good for at least 75%% of %s visits.', 'easy-optimizer' ), devWord )}</span></div>`;
		}
		const names = failing.map((k) => FIELD_META.find((m) => m.k === k).long.toLowerCase());
		return `<div class="a-cwv is-needs">${shape('needs')}<b>${__( 'Doesn\'t pass Core Web Vitals yet', 'easy-optimizer' )}</b><span class="sr-muted">${sprintf( /* translators: %1$s: another part of this message, %2$s: device, phone or desktop */ _n( '%1$s is good for fewer than 75%% of %2$s visits.', '%1$s are good for fewer than 75%% of %2$s visits.', names.length, 'easy-optimizer' ), esc(names.join(' and ').replace(/^./, (c) => c.toUpperCase())), devWord )}</span><span class="sp"></span><button type="button" class="sr-link" data-go="scores">${__( 'See the fixes →', 'easy-optimizer' )}</button></div>`;
	}
	function visitors(S) {
		const d = S.data;
		if (d.tier === 'free') {
			const ghost = asExample(S, (X) => visitors(X));
			const box = `<span class="sr-lock__ic">${ic('users')}</span><h4>${__( 'How fast is your site for real visitors?', 'easy-optimizer' )}</h4><p>${__( 'Google\'s test is one simulated phone in one place. Real-visitor tracking measures the people who actually visit: their phones, their networks, their countries.', 'easy-optimizer' )}</p><p class="sr-ex__fine">${ic('shield', 'sr-ico sr-ico--sm')}${__( 'Off until you switch it on · No cookies · No IP addresses kept · 1 in 4 visits, 4 KB script', 'easy-optimizer' )}</p>${proBtn()}<div class="sr-soft sr-small" style="margin-top:8px">${__( 'Part of Easy Optimizer Pro.', 'easy-optimizer' )}</div>`;
			return `<div class="sr-ex-row">${exTag}<span>${__( 'What this tab shows on a Pro site, with sample numbers.', 'easy-optimizer' )}</span></div>` + exLock(ghost, box, 'sr-lock--top');
		}
		if (!isPro(d)) { return lockedVisitors(d); }
		if (!Number(d.rum_on)) { return optIn(); }
		const dv = S.dev === 'mobile' ? 'm' : 'd', devWord = S.dev === 'mobile' ? 'phone' : 'desktop';
		const rum = d.rum || {}, x = rum.ranges && rum.ranges[S.rg] && rum.ranges[S.rg][dv];
		let h = `<div class="sr-filters">${devSeg(S)}${seg(S, 'rg', __( 'Time range', 'easy-optimizer' ), [['7', __( '7 days', 'easy-optimizer' )], ['30', __( '30 days', 'easy-optimizer' )], ['90', __( '90 days', 'easy-optimizer' )]])}<span class="sp"></span><span class="sr-next">${ic('shield', 'sr-ico sr-ico--sm')}${sprintf( /* translators: %s: a number, e.g. 4 (one visit in this many is measured) */ __( 'Tracking on · 1 in %s visits · no cookies', 'easy-optimizer' ), Number(rum.sample) || 4 )}</span></div>`;
		if (!x || !x.n) {
			return h + `<div class="sr-card sr-empty">${ic('users')}<div><b>${__( 'Waiting for the first visits', 'easy-optimizer' )}</b><p>${sprintf( /* translators: %s: device, phone or desktop */ __( 'Numbers appear after the first %s visits are measured, usually within the hour. Visits by logged-in users, like you, aren\'t measured.', 'easy-optimizer' ), devWord )}</p></div></div>` + sampleNote(S, null);
		}
		h += cwvStrip(x, devWord);
		h += `<div class="a-vtiles">${FIELD_META.map((m) => {
			const v = x.p75 ? x.p75[m.k] : null, s = mSt(FIELD[m.k], v), dist = x.dist && x.dist[m.k];
			return `<button type="button" class="a-vtile${S.vm === m.k ? ' on' : ''}" data-set="vm=${m.k}" aria-pressed="${S.vm === m.k}"><div class="k">${m.name} · ${esc(m.long)}</div><div class="v">${esc(fmt(m.k, v))}</div>${stTag(s)}<div class="sr-small sr-soft" style="margin-top:4px">${dist ? sprintf( /* translators: %s: percentage */ __( '%s%% of visits good', 'easy-optimizer' ), dist[0] ) : __( 'not enough visits', 'easy-optimizer' )}</div></button>`;
		}).join('')}</div>`;
		const meta = FIELD_META.find((m) => m.k === S.vm), thr = FIELD[S.vm], idx = VK[S.vm];
		const cut = new Date();
		cut.setHours(0, 0, 0, 0);
		cut.setDate(cut.getDate() - Number(S.rg) + 1);
		const days = ((rum.daily || {})[dv] || []).filter((r) => dayOf(r[0]) >= cut && r[idx] != null);
		let chart;
		if (!days.length) {
			chart = `<p class="sr-muted sr-small">${__( 'Not enough visits yet to chart this.', 'easy-optimizer' )}</p>`;
		} else if (S.cv === 'table') {
			chart = `<div class="sr-scroll"><table class="sr-table"><thead><tr><th>${__( 'Day', 'easy-optimizer' )}</th><th class="num">p75</th><th>${__( 'Status', 'easy-optimizer' )}</th><th class="num">${__( 'Visits measured', 'easy-optimizer' )}</th></tr></thead><tbody>${days.slice().reverse().map((r) => `<tr><td>${esc(fmtDay(dayOf(r[0])))}</td><td class="num">${esc(fmt(S.vm, r[idx]))}</td><td>${stTag(mSt(thr, r[idx]))}</td><td class="num">${fmtN(r[1])}</td></tr>`).join('')}</tbody></table></div>`;
		} else {
			const ys = days.map((r) => r[idx]);
			chart = chartSlot({
				h: 230, padL: S.vm === 'inp' ? 52 : S.vm === 'cls' ? 40 : 44, xs: days.map((r) => (dayOf(r[0]) - dayOf(days[0][0])) / 86400000), ys: ys,
				dates: days.map((r) => fmtDay(dayOf(r[0]))), short: days.map((r) => fmtShort(dayOf(r[0]))), tags: null,
				yMin: 0, yMax: Math.max(thr[1] * 1.12, Math.max.apply(null, ys) * 1.12),
				yTicks: [{ v: 0, label: '0' }, { v: thr[0], label: fmt(S.vm, thr[0]), thr: true }, { v: thr[1], label: fmt(S.vm, thr[1]), thr: true }],
				ref: null, events: [], fmt: (v) => fmt(S.vm, v), name: sprintf( /* translators: %s: metric name, e.g. LCP */ __( '%s at p75', 'easy-optimizer' ), meta.name ), markers: days.length <= 7, badLast: false,
				extra: (i) => [[__( 'Status', 'easy-optimizer' ), LABEL[mSt(thr, ys[i])]], [__( 'Visits measured', 'easy-optimizer' ), fmtN(days[i][1])]],
				aria: sprintf( /* translators: %1$s: metric name, e.g. LCP, %2$s: number of days */ __( '%1$s at p75 per day, last %2$s days', 'easy-optimizer' ), meta.name, S.rg ),
			}, S.charts);
		}
		h += `<div class="sr-card"><div class="sr-card__hd"><h3>${sprintf( /* translators: %1$s: metric name, e.g. LCP, %2$s: another part of this message */ __( '%1$s (%2$s), day by day', 'easy-optimizer' ), meta.name, esc(meta.long.toLowerCase()) )}</h3><span class="sp"></span>${viewSeg(S)}<p>${sprintf( /* translators: %1$s: device, phone or desktop, %2$s: another part of this message, %3$s: another part of this message */ __( '75%% of %1$s visits were at least this fast (the p75). Good is %2$s or less, poor is over %3$s.', 'easy-optimizer' ), devWord, esc(fmt(S.vm, thr[0])), esc(fmt(S.vm, thr[1])) )}</p></div>${chart}</div>`;
		const val = (r) => r[idx];
		const pages = (x.pages || []).filter((r) => val(r) != null).sort((a, b) => val(b) - val(a)).map((r) => {
			const name = r[0] === '(other)' ? __( 'Other pages', 'easy-optimizer' ) : (r[0] === '/' ? __( 'Home page', 'easy-optimizer' ) : pageName('https://x' + r[0], false));
			return `<tr><td><div class="sr-pg"><b>${esc(name)}</b><span>${esc(r[0] === '(other)' ? __( 'pages with few visits', 'easy-optimizer' ) : r[0])}</span></div></td><td class="num sr-hide-sm">${fmtN(r[1] * (Number(rum.sample) || 4))}</td><td class="num">${esc(fmt(S.vm, val(r)))}</td><td>${stTag(mSt(thr, val(r)))}</td></tr>`;
		}).join('');
		// A country needs MIN_COUNTRY measured visits: with 2 or 3 the p75 is
		// noise, and "Poor" for a whole country would be a false alarm.
		const ctry = (x.countries || []).filter((r) => val(r) != null && r[1] >= MIN_COUNTRY).map((r) => `<tr><td><span class="sr-cc">${esc(r[0] === '(other)' ? '…' : r[0])}</span>${esc(country(r[0]))}</td><td class="num sr-hide-sm">${fmtN(r[1] * (Number(rum.sample) || 4))}</td><td class="num">${esc(fmt(S.vm, val(r)))}</td><td>${stTag(mSt(thr, val(r)))}</td></tr>`).join('');
		const tbl = (first, body) => (body ? `<div class="sr-scroll"><table class="sr-table"><thead><tr><th>${first}</th><th class="num sr-hide-sm">${__( 'Visits', 'easy-optimizer' )}</th><th class="num">${meta.name}</th><th>${__( 'Status', 'easy-optimizer' )}</th></tr></thead><tbody>${body}</tbody></table></div>` : `<p class="sr-muted sr-small">${__( 'Not enough visits yet.', 'easy-optimizer' )}</p>`);
		h += `<div class="a-two"><div class="sr-card"><div class="sr-card__hd"><h3>${__( 'Pages', 'easy-optimizer' )}</h3><p>${sprintf( /* translators: %1$s: metric name, e.g. LCP, %2$s: a number, e.g. 4 (one visit in this many is measured) */ __( 'Slowest first, by %1$s at p75. Visits are estimated from the 1 in %2$s measured.', 'easy-optimizer' ), meta.name, Number(rum.sample) || 4 )}</p></div>${tbl(__( 'Page', 'easy-optimizer' ), pages)}</div><div class="sr-card"><div class="sr-card__hd"><h3>${__( 'Countries', 'easy-optimizer' )}</h3><p>${sprintf( /* translators: %s: smallest number of visits */ __( 'Where your visitors are, and how fast it is there. Countries with fewer than %s measured visits are left out.', 'easy-optimizer' ), MIN_COUNTRY )}</p></div>${tbl(__( 'Country', 'easy-optimizer' ), ctry)}</div></div>`;
		return h + sampleNote(S, x);
	}

	/* ── actions ── */

	function goPro(S) {
		if (S.o.onPro) { S.o.onPro('speed'); }
	}
	function click(S, e) {
		const t = e.target.closest('[data-set],[data-go],[data-act],[data-pref]');
		if (!t || t.disabled) { return; }
		if (t.dataset.set) {
			const kv = t.dataset.set.split('=');
			S[kv[0]] = kv[0] === 'pg' ? Number(kv[1]) : kv[1];
			render(S);
			return;
		}
		if (t.dataset.go) {
			if (S.o.onSub) { S.o.onSub(t.dataset.go); } else { S.sub = t.dataset.go; render(S); }
			return;
		}
		if (t.dataset.pref && t.classList.contains('sr-tg')) {
			t.classList.toggle('on');
			t.setAttribute('aria-checked', String(t.classList.contains('on')));
			savePrefs(S);
			return;
		}
		const a = t.dataset.act;
		if (a === 'reload') { S.data = null; S.err = ''; render(S); load(S, true); }
		else if (a === 'pro') { goPro(S); }
		else if (a === 'nav') { if (S.o.onNav) { S.o.onNav(t.dataset.tab, t.dataset.sub || undefined); } }
		else if (a === 'scrollfix') { const n = S.el.querySelector('#sr-fix'); if (n) { n.scrollIntoView({ behavior: 'smooth', block: 'start' }); } }
		else if (a === 'runtest') { runTest(S); }
		else if (a === 'rmpage') { pagePrefs(S, { remove: t.dataset.url }, t); }
		else if (a === 'addpage') { addPage(S, t.closest('[data-form="addpage"]')); }
		else if (a === 'rum') { pagePrefs(S, { rum: Number(t.dataset.on) }, t); }
		else if (a === 'try') { tryAct(S, 'POST', '/speed/try', { opt: t.dataset.opt }, t); }
		else if (a === 'tryundo') { tryAct(S, 'POST', '/speed/try/undo', {}, t); }
		else if (a === 'tryclear') { tryAct(S, 'POST', '/speed/try/clear', {}, t); }
		else if (a === 'errapply') { errAct(S, '/speed/errors/apply', { key: t.dataset.key }, t, __( 'Added to Delay JavaScript\'s exclusions.', 'easy-optimizer' )); }
		else if (a === 'errundo') { errAct(S, '/speed/errors/undo', { key: t.dataset.key }, t, __( 'Taken out of Delay JavaScript\'s exclusions.', 'easy-optimizer' )); }
		else if (a === 'errdismiss') { errAct(S, '/speed/errors/dismiss', { key: t.dataset.key }, t, ''); }
		else if (a === 'errauto') { errAct(S, '/speed/errors/auto', { on: t.checked ? 1 : 0 }, t, t.checked ? __( 'Exclusions will be added for you.', 'easy-optimizer' ) : __( 'Exclusions will only be suggested.', 'easy-optimizer' )); }
	}
	// (audit 06) Settings the server changed reach the app's copy,
	// so a later Save can't put them back.
	function applySettings(S, set) {
		if (set && typeof set === 'object' && Object.keys(set).length && S.o.applyServer) { S.o.applyServer(set); }
	}
	function tryAct(S, m, path, body, btn) {
		if (btn) { btn.disabled = true; }
		return S.api(m, path, body).then((r) => {
			if (!S.alive) { return; }
			S.data.try = r.try || null;
			applySettings(S, r.settings);
			render(S);
			tryWatch(S);
		}).catch((err) => {
			S.toast(err.message, 'error');
			if (btn) { btn.disabled = false; }
		});
	}
	function tryWatch(S) {
		clearTimeout(S.tryPoll);
		if (!S.data || !tryRunning(S.data.try)) { return; }
		S.tryPoll = setTimeout(() => {
			S.api('GET', '/speed/try').then((r) => {
				if (!S.alive) { return; }
				const was = S.data.try;
				S.data.try = r.try || null;
				applySettings(S, r.settings);
				if (tryRunning(S.data.try)) {
					if (!was || was.step !== S.data.try.step) { render(S); }
					tryWatch(S);
					return;
				}
				// Finished: the new test's scores and tips.
				load(S, true);
			}).catch(() => tryWatch(S));
		}, 6000);
	}
	function errAct(S, path, body, btn, ok) {
		if (btn) { btn.disabled = true; }
		return S.api('POST', path, body).then((r) => {
			if (!S.alive) { return; }
			if (r.errors !== undefined) { S.data.js_errors = r.errors; }
			applySettings(S, r.settings);
			if (ok) { S.toast(ok, 'ok'); }
			render(S);
		}).catch((err) => {
			S.toast(err.message, 'error');
			if (btn) { btn.disabled = false; }
		});
	}
	function change(S, e) {
		const t = e.target;
		if (t.dataset.sel) {
			S[t.dataset.sel] = Number(t.value);
			render(S);
		} else if (t.dataset.pref) {
			savePrefs(S);
		}
	}
	function addPage(S, row) {
		const v = row ? row.querySelector('input').value.trim() : '';
		if (v) { pagePrefs(S, { add: v }, row.querySelector('button')); }
	}
	function pagePrefs(S, body, btn) {
		if (btn) { btn.disabled = true; }
		return S.api('POST', '/speed/prefs', body).then((r) => {
			S.toast(r.message || __( 'Saved.', 'easy-optimizer' ), 'ok');
			return load(S, true);
		}).catch((err) => {
			S.toast(err.message, 'error');
			if (btn) { btn.disabled = false; }
		});
	}
	function runTest(S) {
		const d = S.data;
		if (isPro(d)) {
			const page = curPage(S);
			S.jobs = S.jobs.concat(['pending']);
			render(S);
			S.api('POST', '/speed/test', { url: page.url }).then((r) => {
				S.jobs = S.jobs.filter((j) => j !== 'pending').concat([r.job.job]);
				if (r.tests) { d.tests = r.tests; }
				S.toast(__( 'Test started. Results in about a minute.', 'easy-optimizer' ), 'ok');
				render(S);
				watchJobs(S);
			}).catch((err) => {
				S.jobs = S.jobs.filter((j) => j !== 'pending');
				if (err.data && err.data.data && err.data.data.tests) { d.tests = err.data.data.tests; }
				S.toast(err.message, 'error');
				render(S);
			});
			return;
		}
		if (d.tier !== 'free') { return; }
		S.freeRun = true;
		render(S);
		S.api('POST', '/psi/benchmark', {}).then(() => {
			const tick = () => {
				S.api('GET', '/psi/data').then((p) => {
					if (!S.alive) { return; }
					if (p && p.job && p.job.status === 'running') {
						S.poll = setTimeout(tick, 5000);
						// Same fallback as the dashboard: drive the test from here when wp-cron is blocked.
						if (!p.job.cron_seen && now() - (Number(p.job.started) || 0) > 15 && !S.stepped) {
							S.stepped = true;
							S.api('POST', '/psi/run-step', {}).catch(() => {});
						}
						return;
					}
					S.freeRun = false;
					S.toast(p && p.job && p.job.status === 'error' ? (p.job.message || __( 'The speed test failed.', 'easy-optimizer' )) : __( 'Speed test complete.', 'easy-optimizer' ), p && p.job && p.job.status === 'error' ? 'error' : 'ok');
					load(S, true);
				}).catch(() => { S.poll = setTimeout(tick, 8000); });
			};
			S.poll = setTimeout(tick, 5000);
		}).catch((err) => {
			S.freeRun = false;
			S.toast(err.message, 'error');
			render(S);
		});
	}
	function watchJobs(S) {
		clearTimeout(S.poll);
		const ids = S.jobs.filter((j) => j !== 'pending');
		if (!ids.length) { return; }
		S.poll = setTimeout(() => {
			S.api('GET', '/speed/job?jobs=' + ids.join(',')).then((r) => {
				if (!S.alive) { return; }
				if (r.tests) { S.data.tests = r.tests; }
				const jobs = r.jobs || {};
				let finished = false;
				ids.forEach((id) => {
					const j = jobs[id];
					if (!j || j.status === 'pending') { return; }
					finished = true;
					S.jobs = S.jobs.filter((x) => x !== id);
					if (j.status === 'done' && j.result) {
						const m = j.result.mobile, k = j.result.desktop;
						S.toast(sprintf( /* translators: %1$s: another part of this message, %2$s: another part of this message */ __( 'Test finished: phone %1$s, desktop %2$s.', 'easy-optimizer' ), m ? m[1] : '–', k ? k[1] : '–' ), 'ok');
					} else if (j.status === 'failed') {
						S.toast(sprintf( /* translators: %s: why the test failed */ __( 'Couldn\'t test the page: %s.', 'easy-optimizer' ), jobErr(j.error) ), 'error');
					}
				});
				if (finished) { load(S, true); } else { watchJobs(S); }
			}).catch(() => watchJobs(S));
		}, 8000);
	}

	/* ═══════════════ Dashboard line ═══════════════ */

	function dashStrip(el, opts) {
		const go = (sub) => opts.onNav && opts.onNav('speed', sub);
		if (el.__srClick) { el.removeEventListener('click', el.__srClick); }
		el.__srClick = (e) => {
			const t = e.target.closest('[data-go],[data-act]');
			if (!t) { return; }
			if (t.dataset.go) { go(t.dataset.go); } else if (t.dataset.act === 'pro' && opts.onPro) { opts.onPro('speed'); }
		};
		el.addEventListener('click', el.__srClick);
		rest(opts.restUrl, opts.nonce, 'GET', '/speed/summary').then((d) => {
			el.innerHTML = stripHtml(d);
		}).catch(() => { el.innerHTML = ''; });
	}
	function stripHtml(d) {
		const btn = (label, solid) => `<button type="button" class="sr-btn sr-btn--${solid ? 'solid' : 'soft'} sr-btn--sm" data-go="scores">${esc(label)}</button>`;
		const wrap = (bad, icon, text, b) => `<div class="d-new${bad ? ' is-bad' : ''}">${ic(icon)}<span>${text}</span><span class="sp"></span>${b}</div>`;
		if (d.tier === 'free') {
			return ''; // the card's Open Speed Insights button does this job
		}
		if (d.tier === 'ended') {
			return wrap(false, 'trend', `<b>${__( 'Your Pro trial has ended.', 'easy-optimizer' )}</b> ${__( 'Speed Insights keeps the results it collected.', 'easy-optimizer' )}`, btn(__( 'Speed Insights →', 'easy-optimizer' )));
		}
		const x = d.drop;
		if (x && x.to) {
			const ev = (x.events || []).filter((e) => e[1] !== 'cache_cleared').slice(-1)[0];
			return wrap(true, 'down', `<b>${sprintf( /* translators: %1$s: phone score before, %2$s: phone score now */ __( 'Phone score dropped from %1$s to %2$s', 'easy-optimizer' ), Number(x.from), Number(x.to) )}</b> ${sprintf( /* translators: %1$s: another part of this message, %2$s: another part of this message */ __( 'on %1$s%2$s.', 'easy-optimizer' ), esc(fmtDay(D(x.at))), ev ? sprintf( /* translators: %s: another part of this message */ __( ', after %s', 'easy-optimizer' ), esc(midSentence(eventText(ev[1], ev[2]))) ) : '' )}`, btn(__( 'See what changed', 'easy-optimizer' ), true));
		}
		const m = d.latest && d.latest.mobile, k = d.latest && d.latest.desktop;
		if (!m) {
			return wrap(false, 'calendar', `<b>${__( 'Speed Insights:', 'easy-optimizer' )}</b> ${__( 'your first Pro test runs within a few minutes.', 'easy-optimizer' )}`, btn(__( 'Speed Insights →', 'easy-optimizer' )));
		}
		const visitors = d.rum_fast != null && Number(d.rum_on) ? sprintf( /* translators: %s: another part of this message */ __( ' · Real visitors %s', 'easy-optimizer' ), stTag(fastSt(d.rum_fast), sprintf( /* translators: %s: percentage */ __( '%s%% fast', 'easy-optimizer' ), d.rum_fast )) ) : '';
		let lead;
		if (d.tier === 'trial' && d.before_pro && d.before_pro.mobile != null) {
			lead = `<b>${__( 'Pro trial:', 'easy-optimizer' )}</b> ${sprintf( /* translators: %1$s: phone score before Pro, %2$s: phone score now */ __( 'phone %1$s → %2$s', 'easy-optimizer' ), Number(d.before_pro.mobile), m[1] )}${d.next ? sprintf( /* translators: %s: another part of this message */ __( ' · next check %s', 'easy-optimizer' ), esc(nextTxt(d.next)) ) : ''}`;
		} else {
			const p = d.prev && d.prev.mobile;
			lead = `<b>${sprintf( /* translators: %s: another part of this message */ __( 'Latest test, %s:', 'easy-optimizer' ), esc(fmtDay(D(m[0]))) )}</b> phone ${m[1]}${k ? sprintf( /* translators: %s: desktop score */ __( ' · desktop %s', 'easy-optimizer' ), k[1] ) : ''} ${p ? deltaTxt(m[1] - p[1], __( 'since the test before', 'easy-optimizer' )) : ''}`;
		}
		return wrap(false, 'calendar', lead + visitors, btn(__( 'Speed Insights →', 'easy-optimizer' )));
	}

	/* ═══════════════ Posts list column ═══════════════ */

	function column(cfg) {
		const run = () => columnInit(cfg);
		if (document.readyState === 'loading') { document.addEventListener('DOMContentLoaded', run); } else { run(); }
	}
	function columnInit(cfg) {
		const C = { cfg: cfg, meta: cfg.meta || {}, cells: {}, poll: 0 };
		C.api = (m, p, b) => rest(cfg.restUrl, cfg.nonce, m, p, b);
		document.querySelectorAll('.eosr-cell[data-eosr]').forEach((el) => {
			let c = null;
			try { c = JSON.parse(el.dataset.eosr); } catch (e) { /* skip */ }
			if (c && c.id) { C.cells[c.id] = { el: el, c: c }; }
		});
		const ids = Object.keys(C.cells);
		if (!ids.length) { return; }
		// Header mark and the tests-left note above the table.
		document.querySelectorAll('th#easyopt_speed, th.column-easyopt_speed').forEach((th) => {
			const lbl = th.querySelector('a, span') || th;
			if (!th.querySelector('.eosr-mark')) { lbl.insertAdjacentHTML('afterbegin', `<span class="eosr-mark">${ic('zap', '')}</span>`); }
		});
		const nav = document.querySelector('.tablenav.top');
		if (nav && !nav.querySelector('.eosr-left')) {
			const span = document.createElement('span');
			span.className = 'eosr-left';
			const pages = nav.querySelector('.tablenav-pages');
			if (pages) { nav.insertBefore(span, pages); } else { nav.appendChild(span); }
		}
		// (2.9.1) The note goes with the column: hidden while the column is
		// (Posts start hidden), and back when it is ticked in Screen Options.
		const th = document.querySelector('th#easyopt_speed'), hideCb = document.getElementById('easyopt_speed-hide');
		const syncLeft = () => {
			const l = document.querySelector('.eosr-left');
			if (l) { l.hidden = hideCb ? !hideCb.checked : !!(th && th.classList.contains('hidden')); }
		};
		syncLeft();
		if (hideCb) { hideCb.addEventListener('change', syncLeft); }
		paintAll(C);
		document.addEventListener('click', (e) => columnClick(C, e));
		const form = document.getElementById('posts-filter');
		if (form) {
			form.addEventListener('submit', (e) => {
				const sub = e.submitter && e.submitter.id;
				const top = document.getElementById('bulk-action-selector-top'), bot = document.getElementById('bulk-action-selector-bottom');
				const act = sub === 'doaction2' ? bot && bot.value : sub === 'doaction' ? top && top.value : ((top && top.value !== '-1' && top.value) || (bot && bot.value));
				if (act !== cfg.bulk) { return; }
				e.preventDefault();
				const picked = Array.prototype.map.call(form.querySelectorAll('input[name="post[]"]:checked'), (i) => Number(i.value));
				if (!picked.length) { ownToast(__( 'Tick the posts to test first.', 'easy-optimizer' )); return; }
				if (colOut(C.meta) && C.meta.pro) { outModal(C); return; }
				if (picked.length > 20) { ownToast(__( 'Up to 20 at a time. The first 20 are being started.', 'easy-optimizer' )); }
				startTests(C, picked.slice(0, 20), true);
				form.querySelectorAll('input[name="post[]"]:checked, #cb-select-all-1, #cb-select-all-2').forEach((i) => { i.checked = false; });
			});
		}
		maybePoll(C);
	}
	function leftText(m, speed) {
		if (m.left < 0) { return ''; }
		return speed
			/* translators: %1$s: tests left, %2$s: tests a day. */
			? sprintf( _n( '%1$s of %2$s speed test left today', '%1$s of %2$s speed tests left today', Number(m.limit), 'easy-optimizer' ), Number(m.left), Number(m.limit) )
			/* translators: %1$s: tests left, %2$s: tests a day. */
			: sprintf( _n( '%1$s of %2$s test left today', '%1$s of %2$s tests left today', Number(m.limit), 'easy-optimizer' ), Number(m.left), Number(m.limit) );
	}
	/** (2.9.0) A free site with no own Google key that has used today's tests. */
	function colOut(m) {
		return (m.tier || 'free') === 'free' && Number(m.left) === 0;
	}
	function outModal(C) {
		modal(__( 'No free tests left today', 'easy-optimizer' ), sprintf( /* translators: %s: tests allowed a day */ __( 'You get %s free speed tests a day, and more tomorrow. Easy Optimizer Pro gives you 10 a day, tests up to 5 pages every week and emails you when a score drops. Free for 14 days.', 'easy-optimizer' ), Number(C.meta.limit) || 3 ), __( 'Try Pro free for 14 days', 'easy-optimizer' ), C.meta.pro);
	}
	function paintAll(C) {
		Object.keys(C.cells).forEach((id) => paint(C, id));
		const l = document.querySelector('.eosr-left');
		if (l) {
			const t = leftText(C.meta, true);
			l.innerHTML = colOut(C.meta) && C.meta.pro
				? `${ic('trend', 'sr-ico sr-ico--sm')}${__( 'No free speed tests left today ·', 'easy-optimizer' )} <a href="${esc(C.meta.pro)}">${__( 'Get 10 a day with Pro', 'easy-optimizer' )}</a>`
				: (t ? `${ic('trend', 'sr-ico sr-ico--sm')}${esc(t)}` : '');
		}
	}
	function paint(C, id) {
		const x = C.cells[id];
		if (x) { x.el.innerHTML = cellHtml(x.c, C.meta); }
	}
	// (2.9.1) Compact cells, so the column stays narrow (about 10em) and the
	// Title column keeps its width. Actions are icon buttons: the label is
	// the tooltip and what a screen reader reads. Tests left today show once,
	// above the table, not in every row.
	function cellHtml(c, m) {
		const tier = m.tier || 'free', paid = tier === 'paid', pro = paid || tier === 'trial';
		const ib = (act, icon, label, cls) => `<button type="button" class="ca__ib${cls ? ' ' + cls : ''}" data-eosr-act="${act}" data-id="${c.id}" title="${esc(label)}" aria-label="${esc(label)}">${ic(icon, 'sr-ico sr-ico--sm')}</button>`;
		const report = `<a class="ca__ib" href="${esc(m.report)}" title="${__( 'Speed Insights', 'easy-optimizer' )}" aria-label="${__( 'Speed Insights', 'easy-optimizer' )}">${ic('trend', 'sr-ico sr-ico--sm')}</a>`;
		switch (c.kind) {
			case 'never':
				return `<div class="ca"><button type="button" class="ca__btn" data-eosr-act="test" data-id="${c.id}" title="${__( 'Test this page on phone and desktop', 'easy-optimizer' )}">${ic('play', 'sr-ico sr-ico--sm')}${__( 'Test', 'easy-optimizer' )}</button></div>`;
			case 'queued': return `<div class="ca"><span class="ca__spin" title="${__( 'One test at a time, about a minute each', 'easy-optimizer' )}"><span class="sr-spinner"></span>${__( 'Waiting', 'easy-optimizer' )}</span></div>`;
			case 'testing': return `<div class="ca"><span class="ca__spin" title="${__( 'Phone and desktop, about a minute', 'easy-optimizer' )}"><span class="sr-spinner"></span>${__( 'Testing', 'easy-optimizer' )}</span></div>`;
			case 'draft': return `<div class="ca"><span class="ca__meta" title="${__( 'Drafts and private pages can\'t be tested', 'easy-optimizer' )}">${__( 'Not public', 'easy-optimizer' )}</span></div>`;
			case 'failed': return `<div class="ca"><span class="ca__err">${shape('poor')} ${__( 'Couldn\'t test', 'easy-optimizer' )}</span><span class="ca__meta">${esc(c.err || __( 'the test failed', 'easy-optimizer' ))}</span><span class="ca__acts">${ib('test', 'refresh', __( 'Try again', 'easy-optimizer' ))}</span></div>`;
			case 'waiting': return `<div class="ca"><span class="ca__meta"><span class="sr-tag sr-tag--brand">${__( 'Weekly', 'easy-optimizer' )}</span> ${__( 'First test within the hour', 'easy-optimizer' )}</span><span class="ca__acts">${c.home ? '' : ib('unmon', 'x', __( 'Stop monitoring', 'easy-optimizer' ))}${report}</span></div>`;
			default: break;
		}
		const mon = c.kind === 'monitored';
		const ph = c.ph || [], dk = c.dk || [];
		let h = `<div class="ca"><div class="ca__row"><span class="ca__dev" title="${__( 'Phone', 'easy-optimizer' )}">${ic('phone', 'sr-ico sr-ico--sm')}</span>${pill(ph[0] != null ? ph[0] : null)}<span class="ca__dev" title="${__( 'Desktop', 'easy-optimizer' )}">${ic('desktop', 'sr-ico sr-ico--sm')}</span>${pill(dk[0] != null ? dk[0] : null)}</div>`;
		const lcp = ph[1] != null ? `<span class="ca__nb">LCP ${esc(fmt('lcp', ph[1]))}</span>` : '';
		h += `<span class="ca__meta">${mon ? `<span class="sr-tag sr-tag--brand">${__( 'Weekly', 'easy-optimizer' )}</span> ` : ''}${c.at ? `<span class="ca__nb" title="${sprintf( /* translators: %s: another part of this message */ __( 'Tested %s', 'easy-optimizer' ), esc(ago(c.at)) )}">${esc(ago(c.at))}</span> ` : ''}${lcp}</span>`;
		if (m.rum && c.rum) { h += `<span class="ca__visit" title="${__( 'Real visitors', 'easy-optimizer' )}">${ic('users', 'sr-ico sr-ico--sm')}${stTag(mSt(FIELD.lcp, c.rum))}<span>LCP ${esc(fmt('lcp', c.rum))}</span></span>`; }
		const acts = [];
		if (mon) {
			acts.push(ib('test', 'refresh', __( 'Test now', 'easy-optimizer' )));
			if (!c.home) { acts.push(ib('unmon', 'x', __( 'Stop monitoring', 'easy-optimizer' ))); }
		} else {
			acts.push(ib('test', 'refresh', __( 'Test again', 'easy-optimizer' )));
			acts.push(paid ? ib('mon', 'calendar', __( 'Test every Monday', 'easy-optimizer' )) : ib(pro ? 'trialmon' : 'promon', 'calendar', __( 'Test every Monday (Pro)', 'easy-optimizer' ), 'lock'));
		}
		acts.push(report);
		return h + `<span class="ca__acts">${acts.join('')}</span></div>`;
	}
	function columnClick(C, e) {
		const t = e.target.closest('[data-eosr-act]');
		if (!t || t.disabled) { return; }
		e.preventDefault();
		const a = t.dataset.eosrAct, id = Number(t.dataset.id);
		if (a === 'test' && colOut(C.meta) && C.meta.pro) { outModal(C); }
		else if (a === 'test') { startTests(C, [id], false); }
		else if (a === 'mon' || a === 'unmon') {
			t.disabled = true;
			C.api('POST', '/speed/posts/monitor', { id: id, on: a === 'mon' ? 1 : 0 }).then((r) => {
				if (r.meta) { C.meta = r.meta; }
				if (r.cell && C.cells[id]) { C.cells[id].c = r.cell; }
				paintAll(C);
				ownToast(r.message || __( 'Saved.', 'easy-optimizer' ));
			}).catch((err) => { t.disabled = false; ownToast(err.message); });
		} else if (a === 'trialmon') {
			modal(__( 'Watch more pages with paid Pro', 'easy-optimizer' ), __( 'During your trial, Pro tests your home page. Paid Pro tests up to 5 pages every week, on phone and desktop, and emails you if one gets slower.', 'easy-optimizer' ), __( 'Keep Pro', 'easy-optimizer' ), C.meta.pro);
		} else if (a === 'promon') {
			modal(__( 'Watch your speed every week', 'easy-optimizer' ), __( 'Easy Optimizer Pro tests your home page and up to 4 more pages every Monday, keeps 12 months of history, emails you when a score drops and shows how fast your site is for real visitors. Free for 14 days.', 'easy-optimizer' ), __( 'Try Pro free for 14 days', 'easy-optimizer' ), C.meta.pro);
		}
	}
	function startTests(C, ids, bulk) {
		ids.forEach((id) => { if (C.cells[id]) { C.cells[id].el.classList.add('is-busy'); } });
		C.api('POST', '/speed/posts/test', { ids: ids }).then((r) => {
			if (r.meta) { C.meta = r.meta; }
			Object.keys(r.cells || {}).forEach((id) => { if (C.cells[id]) { C.cells[id].c = r.cells[id]; } });
			ids.forEach((id) => { if (C.cells[id]) { C.cells[id].el.classList.remove('is-busy'); } });
			paintAll(C);
			let msg = r.message || '';
			if (bulk && r.skipped && r.started) { msg += ` ${Number(r.skipped)} skipped (drafts, already testing or out of tests).`; }
			if (!msg && !r.started) { msg = __( 'Nothing to test: drafts and pages already being tested are skipped.', 'easy-optimizer' ); }
			if (msg) { ownToast(msg.trim()); }
			maybePoll(C);
		}).catch((err) => {
			ids.forEach((id) => { if (C.cells[id]) { C.cells[id].el.classList.remove('is-busy'); } });
			ownToast(err.message);
		});
	}
	function maybePoll(C) {
		clearTimeout(C.poll);
		const busy = Object.keys(C.cells).filter((id) => ['queued', 'testing', 'waiting'].indexOf(C.cells[id].c.kind) !== -1);
		const active = busy.filter((id) => C.cells[id].c.kind !== 'waiting');
		if (!busy.length) { return; }
		C.poll = setTimeout(() => {
			C.api('GET', '/speed/posts?ids=' + busy.join(',')).then((r) => {
				if (r.meta) { C.meta = r.meta; }
				Object.keys(r.cells || {}).forEach((id) => {
					const was = C.cells[id] && C.cells[id].c.kind, c = r.cells[id];
					if (!C.cells[id]) { return; }
					C.cells[id].c = c;
					if ((was === 'testing' || was === 'queued') && (c.kind === 'once' || c.kind === 'monitored')) {
						C.cells[id].el.classList.add('is-new');
					}
				});
				paintAll(C);
				maybePoll(C);
			}).catch(() => maybePoll(C));
		}, active.length ? 8000 : 60000);
	}

	window.EasyOptSpeed = { mount: mount, dashStrip: dashStrip, column: column };
})();
