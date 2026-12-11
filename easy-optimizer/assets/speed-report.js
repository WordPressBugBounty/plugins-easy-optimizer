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

	/* ─────────────── helpers ─────────────── */

	const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
	const ic = (n, cls) => `<svg class="${cls || 'sr-ico'}" aria-hidden="true" focusable="false"><use href="#eop-i-${n}"></use></svg>`;
	const now = () => Math.floor(Date.now() / 1000);
	const fmtN = (n) => Math.round(n).toLocaleString();
	const plural = (n, one, many) => (n === 1 ? one : many);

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
					const err = new Error((j && j.message) || 'Something went wrong. Try again in a minute.');
					err.code = j && j.code;
					err.data = j;
					throw err;
				}
				return j;
			}),
			() => { throw new Error("Couldn't reach your site. Check your connection and try again."); }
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
		m.innerHTML = `<div class="sr-modal__box" role="dialog" aria-modal="true" aria-labelledby="srm-t"><button type="button" class="sr-modal__x" aria-label="Close">${ic('x')}</button><span class="sr-lock__ic">${ic('trend')}</span><h3 id="srm-t"></h3><p></p><div class="sr-modal__ft"><a class="sr-btn sr-btn--solid"></a><button type="button" class="sr-btn sr-btn--ghost">Not now</button></div></div>`;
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
	const fmtDay = (d) => d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
	const fmtShort = (d) => d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
	const fmtTime = (d) => d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
	function ago(t) {
		const s = now() - t;
		if (s < 90) { return 'just now'; }
		if (s < 3600) { return Math.round(s / 60) + ' min ago'; }
		if (s < 86400) { const h = Math.round(s / 3600); return h + plural(h, ' hour ago', ' hours ago'); }
		const d = Math.round(s / 86400);
		if (d === 1) { return 'yesterday'; }
		return d < 14 ? d + ' days ago' : 'on ' + fmtShort(D(t));
	}
	function nextTxt(t) {
		if (!t) { return ''; }
		return t <= now() + 300 ? 'in a few minutes' : fmtDay(D(t));
	}

	/* ─────────────── status: colour + shape + word ─────────────── */

	const MIN_COUNTRY = 20; // measured visits a country needs before the Real visitors tab lists it
	const LABEL = { good: 'Good', needs: 'Needs work', poor: 'Poor' };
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
	const labTag = (s, score) => stTag(s, s === 'needs' && Number(score) >= 90 ? 'Almost good' : '');
	const stTag = (s, txt) => (s ? `<span class="sr-st sr-st--${s}">${shape(s)}${esc(txt || LABEL[s])}</span>` : '<span class="sr-soft">–</span>');
	const pill = (v) => (v == null ? '<span class="sr-score sr-score--none">–</span>' : `<span class="sr-score sr-score--${scoreSt(v)}" title="${LABEL[scoreSt(v)]}">${shape(scoreSt(v))}${Number(v)}</span>`);
	const sec = (v) => (v / 1000).toFixed(1) + ' s';
	const FMT = { lcp: sec, fcp: sec, si: sec, tbt: (v) => Math.round(v) + ' ms', inp: (v) => Math.round(v) + ' ms', cls: (v) => (v / 1000).toFixed(2), ttfb: (v) => (v / 1000).toFixed(2) + ' s' };
	const fmt = (k, v) => (v == null || isNaN(v) ? '–' : FMT[k](v));
	// Score rows: [t, score, lcp, cls, tbt, fcp, si, source]. Visitor rows: [key, n, lcp, inp, cls, fcp, ttfb].
	const RK = { lcp: 2, cls: 3, tbt: 4, fcp: 5, si: 6 };
	const VK = { lcp: 2, inp: 3, cls: 4, fcp: 5, ttfb: 6 };
	const DEVL = { mobile: 'Phone', desktop: 'Desktop' };
	const LAB_META = [
		{ k: 'lcp', name: 'LCP', long: 'Largest Contentful Paint', hint: 'Main content shows', w: '25%' },
		{ k: 'tbt', name: 'TBT', long: 'Total Blocking Time', hint: 'Phone is busy', w: '30%' },
		{ k: 'cls', name: 'CLS', long: 'Cumulative Layout Shift', hint: 'Layout jumps', w: '25%' },
		{ k: 'fcp', name: 'FCP', long: 'First Contentful Paint', hint: 'First thing shows', w: '10%' },
		{ k: 'si', name: 'SI', long: 'Speed Index', hint: 'Page fills in', w: '10%' },
	];
	const FIELD_META = [
		{ k: 'lcp', name: 'LCP', long: 'Loading', hint: 'main content shows' },
		{ k: 'inp', name: 'INP', long: 'Responsiveness', hint: 'taps get an answer' },
		{ k: 'cls', name: 'CLS', long: 'Stability', hint: 'nothing jumps around' },
		{ k: 'fcp', name: 'FCP', long: 'First paint', hint: 'first thing shows' },
		{ k: 'ttfb', name: 'TTFB', long: 'Server response', hint: 'server answers' },
	];
	const JOB_ERR = {
		redirected_offsite: 'the page redirects to another site', blocked: "the address isn't public", load_failed: "the page didn't load",
		psi_quota: 'Google is busy, try again later', timeout: 'it took too long', tests_used: 'no tests left today',
	};
	const jobErr = (c) => (/^http_\d{3}$/.test(c || '') ? 'the page returned ' + c.slice(5) : JOB_ERR[c] || (String(c || '').indexOf('lh_') === 0 ? "Google couldn't test it" : 'the test failed'));

	function ring(v, size, sw, o) {
		o = o || {};
		const r = (size - sw) / 2, c = 2 * Math.PI * r, s = scoreSt(v), h = size / 2;
		const fs = o.fs || Math.round(size * (o.suffix ? 0.27 : 0.32));
		return `<div class="sr-ring" style="width:${size}px;height:${size}px" role="img" aria-label="${esc(o.aria || 'Score ' + v + ', ' + LABEL[s])}"><svg width="${size}" height="${size}"><circle cx="${h}" cy="${h}" r="${r}" fill="none" style="stroke:#eef0f4" stroke-width="${sw}"/><circle cx="${h}" cy="${h}" r="${r}" fill="none" style="stroke:${COL[s]}" stroke-width="${sw}" stroke-linecap="round" stroke-dasharray="${(c * v / 100).toFixed(1)} ${c.toFixed(1)}"/></svg><div class="sr-ring__v" style="font-size:${fs}px;color:${FG[s]}">${v}${o.suffix || ''}</div></div>`;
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
		if (!d) { return suffix ? `<span class="sr-delta sr-delta--flat">no change ${esc(suffix)}</span>` : '<span class="sr-delta sr-delta--flat">±0</span>'; }
		return `<span class="sr-delta sr-delta--${d > 0 ? 'up' : 'down'}">${d > 0 ? '▲ +' : '▼ −'}${Math.abs(d)}</span>${suffix ? ' <span class="sr-soft">' + esc(suffix) + '</span>' : ''}`;
	}
	let TITLES = {}; // url → post title, from the last report
	let MEMO = null, MEMO_SIG = ''; // (2.9.0) the last report on this page load, shown at once on the next open
	function pageName(u, home) {
		if (home) { return 'Home page'; }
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
		if (!cc || cc === 'XX' || cc === '(other)') { return cc === '(other)' ? 'Other countries' : 'Unknown'; }
		try {
			regionNames = regionNames || new Intl.DisplayNames(undefined, { type: 'region' });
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
			case 'plugin_activated': return label + ' turned on';
			case 'plugin_deactivated': return label + ' turned off';
			case 'theme_switched': return 'Theme changed to ' + label;
			case 'core_updated': return 'WordPress updated to ' + label;
			case 'eo_settings': return 'You changed Easy Optimizer: ' + label;
			case 'pro_started': return 'Easy Optimizer Pro switched on';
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
			h = S.err ? errorCard(S.err) : '<div class="sr-card sr-loading"><span class="sr-spinner"></span>Loading Speed Insights…</div>';
		} else if (S.data.tier === 'error') {
			h = errorCard(S.data.message);
		} else {
			h = S.sub === 'visitors' ? visitors(S) : scores(S);
		}
		S.el.innerHTML = h;
		drawCharts(S.el);
	}
	function errorCard(msg) {
		return `<div class="sr-card sr-errcard">${ic('warn')}<div><b>Couldn't load Speed Insights</b><p>${esc(msg)}</p><button type="button" class="sr-btn sr-btn--ghost sr-btn--sm" data-act="reload">Try again</button></div></div>`;
	}

	/* ── shared pieces ── */

	function devSeg(S) {
		return `<div class="sr-seg" role="group" aria-label="Device">${['mobile', 'desktop'].map((k) => `<button type="button" class="${S.dev === k ? 'on' : ''}" data-set="dev=${k}" aria-pressed="${S.dev === k}">${ic(k === 'mobile' ? 'phone' : 'desktop', 'sr-ico sr-ico--sm')}${DEVL[k]}</button>`).join('')}</div>`;
	}
	function viewSeg(S) {
		return `<div class="sr-seg" role="group" aria-label="View">${[['chart', 'Chart'], ['table', 'Table']].map((kv) => `<button type="button" class="${S.cv === kv[0] ? 'on' : ''}" data-set="cv=${kv[0]}" aria-pressed="${S.cv === kv[0]}">${kv[1]}</button>`).join('')}</div>`;
	}
	function seg(S, key, label, list) {
		return `<div class="sr-seg" role="group" aria-label="${esc(label)}">${list.map((kv) => `<button type="button" class="${S[key] === kv[0] ? 'on' : ''}" data-set="${key}=${kv[0]}" aria-pressed="${S[key] === kv[0]}">${kv[1]}</button>`).join('')}</div>`;
	}
	function proBtn(label, cls) {
		return `<button type="button" class="sr-btn ${cls || 'sr-btn--solid'}" data-act="pro">${esc(label || 'Try Pro free for 14 days')}</button>`;
	}
	/* ── examples for free sites ──
	 * The blocks a Pro site sees, drawn with sample numbers, faded under a
	 * lock card and marked "Example". Never the site's own data; the faded
	 * copy is inert, so nothing in it can be clicked or focused. */

	const exTag = '<span class="sr-tag sr-tag--ex" title="Sample numbers, not your site">Example</span>';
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
		const events = [[last - 7 * wk - 3 * 86400, 'eo_settings', 'Delay JavaScript on'], [last - 3 * wk - 2 * 86400, 'plugin_updated', 'WooCommerce updated']];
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

	function fixCard(S, rows, src) {
		const settings = (S.o.getSettings && S.o.getSettings()) || {};
		const items = (rows || []).filter((r) => r.state !== 'enable' || !r.opt || Number(settings[r.opt]) !== 1).slice(0, 3);
		let body;
		if (!items.length) {
			body = `<p class="sr-muted sr-small">${src ? 'Nothing left that Easy Optimizer can fix on this page. What remains is your theme, your plugins or your host.' : 'Run a test to see what is slowing the page down.'}</p>`;
		} else {
			body = items.map((r, i) => {
				const chips = (r.metrics || []).map((m) => `<span class="sr-tag">${esc(m)}</span>`).join('');
				const save = r.display || (r.savings_ms > 0 ? (r.savings_ms >= 1000 ? 'about ' + (r.savings_ms / 1000).toFixed(1) + ' s' : 'about ' + Math.round(r.savings_ms) + ' ms') : '');
				const note = (r.state === 'tune' || r.video) && r.note ? `<p>${esc(r.note)}</p>` : '';
				return `<div class="sr-fix"><span class="sr-fix__n">${i + 1}</span><div class="sr-fix__t"><b>${esc(r.title)}</b>${note}<div class="sr-impact"><button type="button" class="sr-btn sr-btn--soft sr-btn--sm" data-act="nav" data-tab="${esc(r.tab || '')}" data-sub="${esc(r.sub || '')}">${esc(r.label || 'Open settings')}</button>${chips}${save ? `<span class="sr-soft sr-small">${esc(save)}</span>` : ''}</div></div></div>`;
			}).join('');
		}
		return `<div class="sr-card" id="sr-fix"><div class="sr-card__hd"><h3>What to fix next</h3>${src ? `<p>${esc(src)} Each one is a setting you already have.</p>` : ''}</div>${body}</div>`;
	}

	/* ── alerts, written as sentences ── */

	function alertsCard(S) {
		const d = S.data, pro = isPro(d), paid = d.tier === 'paid';
		const p = d.prefs || { alerts: 1, drop: 8, retest: 1, retest_delay: 3600, monthly: 1, home: 'weekly' };
		const dis = pro ? '' : ' disabled';
		const email = p.email || d.email || '';
		const tg = (key, on, lock) => `<button type="button" class="sr-tg${on ? ' on' : ''}" role="switch" aria-checked="${!!on}" data-pref="${key}"${!pro || lock ? ' disabled' : ''}><span class="screen-reader-text">On</span></button>`;
		const sel = (key, val, list, label) => `<select class="sr-select" data-pref="${key}" aria-label="${esc(label)}"${dis}>${list.map((kv) => `<option value="${kv[0]}"${String(val) === String(kv[0]) ? ' selected' : ''}>${kv[1]}</option>`).join('')}</select>`;
		const line = (toggle, html, lock) => `<div class="b-line">${toggle || '<span class="b-line__sp"></span>'}<div>${html}${lock ? `<div class="sr-locknote">${ic('lock', 'sr-ico sr-ico--sm')} ${esc(lock)}</div>` : ''}</div></div>`;
		let h = line(tg('alerts', pro && p.alerts), `Email <input type="email" class="sr-input" data-pref="email" value="${esc(email)}" placeholder="you@example.com" aria-label="Email address"${dis}> when the phone score drops ${sel('drop', p.drop, [['5', '5'], ['8', '8'], ['12', '12']], 'Points')} points or more.`);
		h += line(tg('retest', pro && p.retest), `Test again ${sel('retest_delay', p.retest_delay, [['3600', 'an hour'], ['10800', '3 hours']], 'Delay')} after a plugin or theme updates.`);
		h += line(tg('monthly', paid && p.monthly, !paid), 'Send me a monthly summary on the first Monday.', d.tier === 'trial' ? 'Paid Pro only.' : '');
		if (paid) {
			h += line('', `Test the home page ${sel('home', p.home, [['weekly', 'every Monday'], ['daily', 'every day']], 'Home page schedule')}. Other pages are tested every Monday.`);
		}
		const foot = pro ? '' : (d.tier === 'ended' ? proBtn('Keep Pro', 'sr-btn--solid sr-btn--sm') : `<button type="button" class="sr-btn sr-btn--soft sr-btn--sm" data-act="pro">${ic('lock', 'sr-ico sr-ico--sm')}See what Pro adds</button>`);
		return `<div class="sr-card" id="sr-alerts"><div class="sr-card__hd"><h3>Tell me when…</h3>${pro ? '' : '<span class="sr-tag sr-tag--pro">Pro</span>'}</div><div class="b-sentence">${h}</div>${foot ? `<div style="margin-top:10px">${foot}</div>` : ''}</div>`;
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
			S.toast("That email address doesn't look right.", 'error');
			return;
		}
		['drop', 'retest_delay'].forEach((k) => { if (k in out) { out[k] = Number(out[k]); } });
		S.api('POST', '/speed/prefs', { prefs: out }).then((r) => {
			S.data.prefs = Object.assign({}, S.data.prefs || {}, out);
			S.toast(r.message || 'Saved.', 'ok');
		}).catch((e) => S.toast(e.message, 'error'));
	}

	/* ── Scores ── */

	function curPage(S) {
		const ps = S.data.pages || [];
		return ps[S.pg] || ps[0] || { url: S.data.home, home: true, mobile: [], desktop: [] };
	}
	function sourceLabel(S, src, home) {
		if (src === 'manual') { return 'Your test'; }
		if (src === 'event') { return 'Test after a change'; }
		if (src === 'confirm') { return 'Re-test'; }
		if (S.data.tier === 'trial') { return 'Scheduled check'; }
		return home && (S.data.prefs || {}).home === 'daily' ? 'Daily test' : 'Weekly test';
	}
	function refScore(S, dev) {
		const d = S.data;
		if (d.tier === 'trial' && d.before_pro && d.before_pro[dev] != null) {
			return { v: Number(d.before_pro[dev]), label: 'Before Pro', since: 'since Pro switched on' };
		}
		if (d.before && d.before[dev] != null) {
			return { v: Number(d.before[dev]), label: 'Before Easy Optimizer', since: 'since Easy Optimizer' };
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
			return f.own_key ? '' : `${Number(f.manual_left) || 0} of ${Number(f.manual_limit) || 3} left today`;
		}
		const t = d.tests || { used: 0, limit: 10 };
		return `${Math.max(0, Number(t.limit) - Number(t.used)) || 0} of ${Number(t.limit) || 0} left today`;
	}

	function filters(S) {
		const d = S.data, pro = isPro(d), page = curPage(S);
		let h = `<div class="sr-filters">${devSeg(S)}`;
		if (pro && (d.pages || []).length > 1) {
			h += `<select class="sr-select" data-sel="pg" aria-label="Page">${d.pages.map((p, i) => `<option value="${i}"${S.pg === i ? ' selected' : ''}>${esc(pageName(p.url, p.home))}</option>`).join('')}</select>`;
		}
		h += '<span class="sp"></span>';
		const running = S.jobs.length || S.freeRun;
		if (pro) {
			const nx = page.home ? (d.next && d.next.home) : (d.next && d.next.pages);
			if (nx && !running) { h += `<span class="sr-next">${ic('calendar', 'sr-ico sr-ico--sm')}Next test ${esc(nextTxt(nx))}</span>`; }
		}
		if (running) {
			h += `<span class="sr-next sr-next--busy"><span class="sr-spinner"></span>${S.freeRun ? 'Testing your site, 1 to 2 minutes' : 'Testing now, about a minute'}</span>`;
		} else if (d.tier === 'free' && freeOut(d)) {
			// (2.9.0) Out of free tests: the Pro ask instead of a Run button
			// that could only fail. Soft: the page's solid Pro button is in a lock card.
			h += `<span class="sr-soft sr-small"><b>No free tests left today.</b> Pro gives you 10 a day.</span><button type="button" class="sr-btn sr-btn--soft sr-btn--sm" data-act="pro">Try Pro free</button>`;
		} else if (pro || d.tier === 'free') {
			h += `<button type="button" class="sr-btn sr-btn--ghost sr-btn--sm" data-act="runtest">${ic('refresh', 'sr-ico sr-ico--sm')}Run test now</button>`;
			const left = testsLeft(S);
			if (left) { h += `<span class="sr-soft sr-small">${left}</span>`; }
		}
		return h + '</div>';
	}

	function statusStrip(S) {
		const d = S.data;
		if (d.tier === 'free') {
			const a = freeResult(S, 'mobile');
			return `<div class="sr-strip sr-strip--free"><span class="dot"></span><span>${a ? `<b>Your latest test</b> · ${esc(fmtDay(D(a.tested_at)))}, ${esc(fmtTime(D(a.tested_at)))} · run from the dashboard` : '<b>No test yet.</b> Run one to see your scores.'}</span></div>`;
		}
		if (d.tier === 'ended') {
			return '<div class="sr-strip sr-strip--free"><span class="dot"></span><span><b>Your Pro trial has ended,</b> so the tests have stopped. Your results stay here.</span><span class="sp"></span><button type="button" class="sr-link" data-act="pro">Keep Pro</button></div>';
		}
		if (d.tier === 'trial') {
			const left = Number(d.trial_days_left) || 0;
			return `<div class="sr-strip sr-strip--trial"><span class="dot"></span><span><b>Pro trial</b> · we test your home page on day 0, day 1, then every 3 days${left ? ` · ${left} ${plural(left, 'day', 'days')} left` : ''}</span><span class="sp"></span><button type="button" class="sr-link" data-act="pro">Keep Pro</button></div>`;
		}
		const n = (d.pages || []).length || 1, daily = (d.prefs || {}).home === 'daily';
		let last = 0;
		(d.pages || []).forEach((p) => { const r = p.mobile[p.mobile.length - 1]; if (r && r[0] > last) { last = r[0]; } });
		return `<div class="sr-strip"><span class="dot"></span><span><b>Testing ${n} ${plural(n, 'page', 'pages')}</b> · ${daily ? 'home page every day, others every Monday' : 'every Monday'} · phone and desktop · middle of 3 runs</span><span class="sp"></span>${last ? `<span class="sr-soft">Last test ${esc(fmtDay(D(last)))}, ${esc(fmtTime(D(last)))}</span>` : ''}</div>`;
	}

	function dropAlert(S) {
		const d = S.data, x = d.drop;
		if (!x || !isPro(d)) { return ''; }
		const m = x.metric && x.metric.k ? ` Biggest change: ${esc(x.metric.k.toUpperCase())} ${esc(fmt(x.metric.k, x.metric.from))} → ${esc(fmt(x.metric.k, x.metric.to))}.` : '';
		const ev = (x.events || []).filter((e) => e[1] !== 'cache_cleared').slice(-2).map((e) => `On ${esc(fmtDay(D(e[0])))}, ${esc(midSentence(eventText(e[1], e[2])))}.`).join(' ');
		const mail = x.mailed ? ` We emailed ${esc(x.mailed)}.` : '';
		return `<div class="sr-alert" role="alert"><div class="sr-alert__ic">${ic('down')}</div><div class="sr-alert__t"><b>Phone score dropped from ${Number(x.from)} to ${Number(x.to)}</b><p>${esc(fmtDay(D(x.at)))} · home page · confirmed by a re-test.${m} ${ev}${mail}</p><div class="sr-alert__acts"><button type="button" class="sr-btn sr-btn--solid sr-btn--sm" data-act="scrollfix">See how to fix it</button><button type="button" class="sr-btn sr-btn--ghost sr-btn--sm" data-act="runtest">Test again</button></div></div></div>`;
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
				return `<div class="sr-card a-scorecard"><div class="lbl">${devL} score · Home page</div><div class="sr-ring sr-ring--empty">?</div><p class="sr-small sr-muted">No test yet. Run one from here or the dashboard.</p></div>`;
			}
			const was = r.before && r.after && r.after.score != null && r.before.score != null ? Number(r.before.score) : null;
			return `<div class="sr-card a-scorecard"><div class="lbl">${devL} score · Home page</div>${ring(Number(a.score), 140, 12, { fs: 48 })}${stTag(scoreSt(Number(a.score)))}<div class="sr-small sr-muted">Your test · ${esc(fmtDay(D(a.tested_at)))}</div>${was != null ? gainLine(Number(a.score) - was, 'since Easy Optimizer', was) : ''}</div>`;
		}
		const page = curPage(S), rows = page[dev] || [], L = rows[rows.length - 1], P = rows[rows.length - 2];
		const name = esc(pageName(page.url, page.home));
		if (!L) {
			return `<div class="sr-card a-scorecard"><div class="lbl">${devL} score · ${name}</div><div class="sr-ring sr-ring--empty"><span class="sr-spinner"></span></div><p class="sr-small sr-muted">${d.tier === 'ended' ? 'No results for this page.' : 'The first test runs within a few minutes.'}</p></div>`;
		}
		const ref = page.home ? refScore(S, dev) : null;
		return `<div class="sr-card a-scorecard"><div class="lbl">${devL} score · ${name}</div>${ring(L[1], 140, 12, { fs: 48 })}${stTag(scoreSt(L[1]))}<div class="sr-small sr-muted">${esc(sourceLabel(S, L[7], page.home))} · ${esc(fmtDay(D(L[0])))}${P ? ' · ' + deltaTxt(L[1] - P[1], 'since the test before') : ''}</div>${ref ? gainLine(L[1] - ref.v, ref.since, ref.v) : ''}</div>`;
	}
	function gainLine(g, since, was) {
		return `<div class="sr-small"><span class="${g >= 0 ? 'gain' : 'sr-delta sr-delta--down'}">${g >= 0 ? '+' : '−'}${Math.abs(g)}</span> <span class="sr-muted">${esc(since)} (was ${was})</span></div>`;
	}

	function rumLine(S) {
		const d = S.data, link = (t) => `<button type="button" class="sr-link" data-go="visitors">${t}</button>`;
		const ico = ic('users', 'sr-ico sr-ico--sm');
		if (!isPro(d)) {
			return `<div class="a-rum">${ico}<span><b>Real visitors</b> <span class="sr-tag sr-tag--pro">Pro</span> How fast it is for the people who actually visit.</span><span class="sp"></span>${link('How it works →')}</div>`;
		}
		if (!Number(d.rum_on)) {
			return `<div class="a-rum">${ico}<span>How fast is it for real visitors? A lab test can't tell you that.</span><span class="sp"></span>${link('Turn on real-visitor tracking →')}</div>`;
		}
		const dv = S.dev === 'mobile' ? 'm' : 'd', x = d.rum && d.rum.ranges && d.rum.ranges['30'] && d.rum.ranges['30'][dv];
		if (!x || !x.n || !x.dist || !x.dist.lcp) {
			return `<div class="a-rum">${ico}<span><b>Real visitors:</b> waiting for the first visits. Numbers usually appear within the hour.</span><span class="sp"></span>${link('Real visitors →')}</div>`;
		}
		return `<div class="a-rum">${ico}<span><b>Real visitors:</b> ${x.dist.lcp[0]}% of ${S.dev === 'mobile' ? 'phone' : 'desktop'} visits show the main content in under 2.5 s.</span>${stTag(mSt(FIELD.lcp, x.p75 && x.p75.lcp))}<span class="sp"></span>${link('See real visitors →')}</div>`;
	}

	function metricsCard(S) {
		const d = S.data, dev = S.dev;
		let tiles = '';
		let label = 'Lab test · middle of 3 runs';
		if (d.tier === 'free') {
			const a = freeResult(S, dev);
			label = 'Lab test';
			const list = [
				{ k: 'lcp', name: 'LCP', long: 'Largest Contentful Paint', hint: 'Main content shows', raw: a && a.lcp, v: a ? parseMs(a.lcp) : null, thr: LAB.lcp },
				{ k: 'cls', name: 'CLS', long: 'Cumulative Layout Shift', hint: 'Layout jumps', raw: a && a.cls, v: a && a.cls !== '' && !isNaN(parseFloat(a.cls)) ? 1000 * parseFloat(String(a.cls).replace(',', '.')) : null, thr: LAB.cls },
				// (2.9.0) Lab TBT; older results kept it under `inp`.
				{ k: 'tbt', name: 'TBT', long: 'Total Blocking Time', hint: 'Page answers taps', raw: a && (a.tbt || a.inp), v: a ? parseMs(a.tbt || a.inp) : null, thr: LAB.tbt },
			];
			tiles = list.map((x) => {
				const s = mSt(x.thr, x.v);
				return `<div class="a-metric${s ? ' is-' + s : ''}"><div class="k"><abbr title="${esc(x.long)}">${x.name}</abbr></div><div class="v">${esc(x.raw || '–')}</div>${labTag(s, a && a.score)}<div class="h">${esc(x.hint)}</div></div>`;
			}).join('');
		} else {
			const page = curPage(S), rows = page[dev] || [], L = rows[rows.length - 1], P = rows[rows.length - 2];
			if (L && L[7] === 'manual') { label = 'Lab test · 1 run'; }
			tiles = LAB_META.map((x) => {
				const v = L ? L[RK[x.k]] : null, s = mSt(LAB[x.k], v);
				let h = esc(x.hint);
				if (L && P) {
					const diff = v - P[RK[x.k]], sig = { lcp: 200, fcp: 150, si: 300, tbt: 40, cls: 20 }[x.k];
					if (Math.abs(diff) >= sig) {
						const word = x.k === 'cls' ? (diff > 0 ? 'more shift' : 'less shift') : x.k === 'tbt' ? (diff > 0 ? 'longer' : 'shorter') : (diff > 0 ? 'slower' : 'faster');
						h = `<span class="sr-delta sr-delta--${diff > 0 ? 'down' : 'up'}">${diff > 0 ? '▲' : '▼'} ${esc(fmt(x.k, Math.abs(diff)))} ${word}</span>`;
					}
				}
				return `<div class="a-metric${s ? ' is-' + s : ''}"><div class="k"><abbr title="${esc(x.long)}">${x.name}</abbr><span class="sr-soft" title="Share of the score">${x.w}</span></div><div class="v">${esc(fmt(x.k, v))}</div>${labTag(s, L && L[1])}<div class="h">${h}</div></div>`;
			}).join('');
		}
		return `<div class="sr-card"><div class="sr-card__hd"><h3>What makes up the score</h3><span class="sp"></span><span class="sr-soft sr-small">${label}</span></div><div class="a-metrics">${tiles}</div>${rumLine(S)}</div>`;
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
			const box = `<span class="sr-lock__ic">${ic('lock')}</span><h4>See your score every week</h4><p>Pro tests your home page and up to 4 more pages every Monday, keeps 12 months of history and emails you if the score drops.</p>${proBtn()}`;
			return `<div class="sr-card"><div class="sr-card__hd"><h3>${devL} score, week by week</h3><span class="sr-tag sr-tag--pro">Pro</span><span class="sp"></span>${exTag}</div>${exLock(ghost, box)}</div>`;
		}
		const x = scoreSeries(S, dev), rows = x.rows, ref = x.page.home ? refScore(S, dev) : null;
		const title = d.tier === 'paid' ? `${devL} score${(d.pages || []).length > 1 ? ' · ' + esc(pageName(x.page.url, x.page.home)) : ''}` : `${devL} score since your trial started`;
		const range = d.tier === 'paid' ? seg(S, 'span', 'Time range', [['84', '12 weeks'], ['365', '12 months']]) : '';
		if (!rows.length) {
			return `<div class="sr-card"><div class="sr-card__hd"><h3>${title}</h3><span class="sp"></span>${range}</div><div class="sr-lock"><div class="sr-lock__ghost">${skeletonChart()}</div><div class="sr-lock__msg"><div class="sr-lock__box"><p>${d.tier === 'ended' ? 'No results in this period.' : 'Results appear here after the first test.'}</p></div></div></div></div>`;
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
			body = `<div class="sr-scroll"><table class="sr-table"><thead><tr><th>Date</th><th class="num">${devL}</th><th class="num">${dev === 'mobile' ? 'Desktop' : 'Phone'}</th><th class="num">LCP</th><th class="num">TBT</th><th>What changed before it</th></tr></thead><tbody>${trs}</tbody></table></div>`;
		} else {
			const ys = rows.map((r) => r[1]);
			const badLast = !!(d.drop && x.page.home && dev === 'mobile' && ys.length > 1 && ys[ys.length - 1] <= ys[ys.length - 2] - 5);
			const cfg = {
				h: 250, xs: x.xs, ys: ys, dates: dates, short: rows.map((r) => fmtShort(D(r[0]))), tags: rows.map((r) => sourceLabel(S, r[7], x.page.home).toLowerCase()),
				yMin: 0, yMax: 100, yTicks: [{ v: 0, label: '0' }, { v: 50, label: '50', thr: true }, { v: 90, label: '90', thr: true }, { v: 100, label: '100' }],
				ref: ref ? { v: ref.v, label: ref.label } : null, events: x.events, fmt: (v) => String(Math.round(v)), name: devL + ' score', area: false,
				markers: rows.length <= 14, badLast: badLast,
				extra: (i) => { const r = rows[i], tw = x.twin(r[0]); return [['LCP', fmt('lcp', r[2])], ['TBT', fmt('tbt', r[4])], [dev === 'mobile' ? 'Desktop' : 'Phone', tw ? String(tw[1]) : '–']]; },
				aria: `${devL} score from ${dates[0]} to ${dates[dates.length - 1]}: ${ys.join(', ')}`,
			};
			const evLegend = x.events.map((e, i) => `<span><i class="dot ${e.kind === 'upd' ? '' : esc(e.kind)}"></i><b>${i + 1}</b>&nbsp;${esc(e.date)} · ${esc(e.text)}</span>`).join('');
			body = chartSlot(cfg, S.charts) + `<div class="sr-legend"><span><i></i>${devL} score</span>${ref ? `<span><i class="ref"></i>${esc(ref.label)}</span>` : ''}<span>90+ good · 50–89 needs work · under 50 poor</span></div>${evLegend ? `<div class="sr-legend">${evLegend}</div>` : ''}`;
		}
		if (bodyOnly) { return body; }
		return `<div class="sr-card"><div class="sr-card__hd"><h3>${title}</h3><span class="sp"></span>${range}${viewSeg(S)}</div>${body}</div>`;
	}

	function pagesCard(S, bodyOnly) {
		const d = S.data;
		if (d.tier === 'free') {
			const table = asExample(S, (X) => pagesCard(X, true));
			const box = `<span class="sr-lock__ic sr-lock__ic--sm">${ic('lock', 'sr-ico sr-ico--sm')}</span><p><b>Up to 5 pages, every week.</b> Your shop, products and posts, on phone and desktop.</p><button type="button" class="sr-btn sr-btn--soft sr-btn--sm" data-act="pro">See what Pro adds</button>`;
			return `<div class="sr-card"><div class="sr-card__hd"><h3>Pages we test</h3><span class="sr-tag sr-tag--pro">Pro</span><span class="sp"></span>${exTag}</div>${exLock(table, box, 'sr-lock--sm')}</div>`;
		}
		const paid = d.tier === 'paid', max = Number(d.max_pages) || 1, list = d.pages || [];
		const rows = list.map((p, i) => {
			const a = p.mobile || [], b = p.desktop || [], L = a[a.length - 1], P = a[a.length - 2], B = b[b.length - 1];
			const rm = paid && !p.home ? `<button type="button" class="sr-x" data-act="rmpage" data-url="${esc(p.url)}" aria-label="Stop testing ${esc(pageName(p.url, p.home))}" title="Stop testing this page">${ic('x', 'sr-ico sr-ico--sm')}</button>` : '';
			const click = list.length > 1 ? ` class="is-click${S.pg === i ? ' is-on' : ''}" data-set="pg=${i}" tabindex="0"` : ' class="is-on"';
			return `<tr${click}><td><div class="sr-pg"><b>${esc(pageName(p.url, p.home))}</b><span>${esc(pathOf(p.url))}</span></div></td><td class="num">${L ? pill(L[1]) + (P ? ' ' + deltaTxt(L[1] - P[1]) : '') : '<span class="sr-soft sr-small">first test soon</span>'}</td><td class="num sr-hide-sm">${B ? pill(B[1]) : '–'}</td><td class="sr-hide-sm">${spark(a.slice(-12).map((r) => r[1]))}</td><td class="sr-rm">${rm}</td></tr>`;
		}).join('');
		let foot = '';
		if (paid) {
			const full = list.length >= max;
			foot = `<div class="a-add" data-form="addpage"><input type="text" class="sr-input" name="page" placeholder="Add a page: paste its address or type a title" aria-label="Add a page"${full ? ' disabled' : ''}><button type="button" class="sr-btn sr-btn--ghost sr-btn--sm" data-act="addpage"${full ? ' disabled' : ''}>${ic('plus', 'sr-ico sr-ico--sm')}Add page</button></div><div class="sr-small sr-soft" style="margin-top:8px">${full ? 'All 5 used. Remove one to add another. ' : ''}You can also add pages from the Speed column in Posts, Pages and Products.</div>`;
		} else if (d.tier === 'trial') {
			foot = `<div class="sr-small sr-muted" style="margin-top:10px">${ic('lock', 'sr-ico sr-ico--sm')} During the trial we test your home page. Paid Pro tests up to 5 pages. <button type="button" class="sr-link" data-act="pro">Keep Pro</button></div>`;
		}
		const table = `<div class="sr-scroll"><table class="sr-table"><thead><tr><th>Page</th><th class="num">Phone</th><th class="num sr-hide-sm">Desktop</th><th class="sr-hide-sm">Trend</th><th><span class="screen-reader-text">Remove</span></th></tr></thead><tbody>${rows}</tbody></table></div>`;
		if (bodyOnly) { return table; }
		const sub = paid ? 'Every Monday, on phone and desktop. Click a page to chart it.' : d.tier === 'trial' ? 'Day 0, day 1, then every 3 days.' : 'Tests stopped when the trial ended.';
		return `<div class="sr-card"><div class="sr-card__hd"><h3>Pages we test</h3>${paid ? `<span class="sr-tag">${list.length} of ${max}</span>` : ''}<p>${sub}</p></div>${table}${foot}</div>`;
	}

	function scores(S) {
		const d = S.data;
		let fixes, src;
		if (isPro(d) || d.tier === 'ended') {
			fixes = d.fixes && d.fixes.length ? d.fixes : ((d.free || {}).recommendations || {}).mobile;
			src = d.has_audits ? 'From the latest phone test of your home page.' : (fixes && fixes.length ? 'From your latest dashboard test.' : '');
		} else {
			fixes = ((d.free || {}).recommendations || {})[S.dev];
			src = fixes && fixes.length ? 'From your latest test.' : '';
		}
		let h = filters(S) + statusStrip(S) + dropAlert(S);
		h += `<div class="a-hero">${scoreCard(S)}${metricsCard(S)}</div>`;
		h += chartCard(S);
		h += `<div class="a-two">${pagesCard(S)}${fixCard(S, fixes, src)}</div>`;
		return h + `<div class="a-alerts">${alertsCard(S)}</div>`;
	}

	/* ── Real visitors ── */

	function lockedVisitors(d) {
		const li = (i, t) => `<li>${i}<span>${t}</span></li>`;
		const ok = ic('check', 'sr-ico sr-ico--sm'), sh = ic('shield', 'sr-ico sr-ico--sm');
		const ended = d.tier === 'ended';
		return `<div class="sr-card sr-optin"><div class="sr-optin__hd"><span class="sr-lock__ic">${ic('users')}</span><div><h3>How fast is your site for real visitors?</h3><p>PageSpeed tests run on Google's servers, from one place, on one simulated phone. Real-visitor tracking measures the people who actually visit: their phones, their networks, their countries.</p></div></div><div class="sr-cols2"><ul class="sr-list">${li(ok, 'Loading, responsiveness and stability, page by page')}${li(ok, 'Your slowest pages and countries')}${li(ok, "Whether you pass Google's Core Web Vitals")}</ul><ul class="sr-list">${li(sh, 'Off until you switch it on')}${li(sh, 'No cookies, no IP addresses kept')}${li(sh, 'Measures 1 in 4 visits with a 4 KB script')}</ul></div><div class="sr-optin__ft">${proBtn(ended ? 'Keep Pro' : 'Try Pro free for 14 days')}<span class="sr-soft sr-small">Part of Easy Optimizer Pro.</span></div></div>`;
	}
	function optIn() {
		const li = (t) => `<li>${ic('check', 'sr-ico sr-ico--sm')}<span>${t}</span></li>`;
		const no = (t) => `<li>${ic('x', 'sr-ico sr-ico--sm')}<span>${t}</span></li>`;
		return `<div class="sr-card sr-optin"><div class="sr-optin__hd"><span class="sr-lock__ic">${ic('users')}</span><div><h3>Measure real visitors</h3><p>A small script (about 4 KB) measures how fast each page loads for 1 in 4 visitors and sends the timings to Easy Optimizer's servers. It loads after the page, so it doesn't slow anything down.</p></div></div><div class="sr-cols2"><div><h4>What's collected</h4><ul class="sr-list">${li('The page address, without anything after the ?')}${li('Loading, responsiveness and stability times')}${li('Phone or desktop, and the country')}</ul></div><div><h4>What isn't</h4><ul class="sr-list sr-list--no">${no('No cookies or local storage')}${no('No IP addresses: used for the country, then dropped')}${no('Nothing from logged-in users')}</ul></div></div><div class="sr-optin__note">${ic('info', 'sr-ico sr-ico--sm')}<span>When you switch it on, we add suggested text for your privacy policy to Settings › Privacy.</span></div><div class="sr-optin__ft"><button type="button" class="sr-btn sr-btn--solid" data-act="rum" data-on="1">Turn on real-visitor tracking</button><span class="sr-soft sr-small">Turn it off any time. Page detail is kept 90 days, site totals 12 months.</span></div></div>`;
	}
	function sampleNote(S, x) {
		const d = S.data, sample = (d.rum && Number(d.rum.sample)) || 4;
		const n = x ? x.n : 0;
		const since = S.rg === '7' ? 'in the last 7 days' : 'in the last ' + S.rg + ' days';
		return `<p class="sr-note">${ic('shield', 'sr-ico sr-ico--sm')}<span>${n ? `Based on ${fmtN(n)} of about ${fmtN(n * sample)} ${S.dev === 'mobile' ? 'phone' : 'desktop'} visits ${since} (1 in ${sample} is measured). ` : ''}No cookies. IP addresses give the country, then are dropped. Logged-in users aren't measured. <button type="button" class="sr-link" data-act="rum" data-on="0">Turn off</button></span></p>`;
	}
	function cwvStrip(x, devWord) {
		const g = (k) => (x.dist && x.dist[k] ? x.dist[k][0] : null);
		const failing = ['lcp', 'inp', 'cls'].filter((k) => g(k) != null && g(k) < 75);
		if (!failing.length) {
			return `<div class="a-cwv">${shape('good')}<b>Passes Core Web Vitals</b><span class="sr-muted">Loading, responsiveness and stability are good for at least 75% of ${devWord} visits.</span></div>`;
		}
		const names = failing.map((k) => FIELD_META.find((m) => m.k === k).long.toLowerCase());
		return `<div class="a-cwv is-needs">${shape('needs')}<b>Doesn't pass Core Web Vitals yet</b><span class="sr-muted">${esc(names.join(' and ').replace(/^./, (c) => c.toUpperCase()))} ${names.length > 1 ? 'are' : 'is'} good for fewer than 75% of ${devWord} visits.</span><span class="sp"></span><button type="button" class="sr-link" data-go="scores">See the fixes →</button></div>`;
	}
	function visitors(S) {
		const d = S.data;
		if (d.tier === 'free') {
			const ghost = asExample(S, (X) => visitors(X));
			const box = `<span class="sr-lock__ic">${ic('users')}</span><h4>How fast is your site for real visitors?</h4><p>Google's test is one simulated phone in one place. Real-visitor tracking measures the people who actually visit: their phones, their networks, their countries.</p><p class="sr-ex__fine">${ic('shield', 'sr-ico sr-ico--sm')}Off until you switch it on · No cookies · No IP addresses kept · 1 in 4 visits, 4 KB script</p>${proBtn()}<div class="sr-soft sr-small" style="margin-top:8px">Part of Easy Optimizer Pro.</div>`;
			return `<div class="sr-ex-row">${exTag}<span>What this tab shows on a Pro site, with sample numbers.</span></div>` + exLock(ghost, box, 'sr-lock--top');
		}
		if (!isPro(d)) { return lockedVisitors(d); }
		if (!Number(d.rum_on)) { return optIn(); }
		const dv = S.dev === 'mobile' ? 'm' : 'd', devWord = S.dev === 'mobile' ? 'phone' : 'desktop';
		const rum = d.rum || {}, x = rum.ranges && rum.ranges[S.rg] && rum.ranges[S.rg][dv];
		let h = `<div class="sr-filters">${devSeg(S)}${seg(S, 'rg', 'Time range', [['7', '7 days'], ['30', '30 days'], ['90', '90 days']])}<span class="sp"></span><span class="sr-next">${ic('shield', 'sr-ico sr-ico--sm')}Tracking on · 1 in ${Number(rum.sample) || 4} visits · no cookies</span></div>`;
		if (!x || !x.n) {
			return h + `<div class="sr-card sr-empty">${ic('users')}<div><b>Waiting for the first visits</b><p>Numbers appear after the first ${devWord} visits are measured, usually within the hour. Visits by logged-in users, like you, aren't measured.</p></div></div>` + sampleNote(S, null);
		}
		h += cwvStrip(x, devWord);
		h += `<div class="a-vtiles">${FIELD_META.map((m) => {
			const v = x.p75 ? x.p75[m.k] : null, s = mSt(FIELD[m.k], v), dist = x.dist && x.dist[m.k];
			return `<button type="button" class="a-vtile${S.vm === m.k ? ' on' : ''}" data-set="vm=${m.k}" aria-pressed="${S.vm === m.k}"><div class="k">${m.name} · ${esc(m.long)}</div><div class="v">${esc(fmt(m.k, v))}</div>${stTag(s)}<div class="sr-small sr-soft" style="margin-top:4px">${dist ? dist[0] + '% of visits good' : 'not enough visits'}</div></button>`;
		}).join('')}</div>`;
		const meta = FIELD_META.find((m) => m.k === S.vm), thr = FIELD[S.vm], idx = VK[S.vm];
		const cut = new Date();
		cut.setHours(0, 0, 0, 0);
		cut.setDate(cut.getDate() - Number(S.rg) + 1);
		const days = ((rum.daily || {})[dv] || []).filter((r) => dayOf(r[0]) >= cut && r[idx] != null);
		let chart;
		if (!days.length) {
			chart = '<p class="sr-muted sr-small">Not enough visits yet to chart this.</p>';
		} else if (S.cv === 'table') {
			chart = `<div class="sr-scroll"><table class="sr-table"><thead><tr><th>Day</th><th class="num">p75</th><th>Status</th><th class="num">Visits measured</th></tr></thead><tbody>${days.slice().reverse().map((r) => `<tr><td>${esc(fmtDay(dayOf(r[0])))}</td><td class="num">${esc(fmt(S.vm, r[idx]))}</td><td>${stTag(mSt(thr, r[idx]))}</td><td class="num">${fmtN(r[1])}</td></tr>`).join('')}</tbody></table></div>`;
		} else {
			const ys = days.map((r) => r[idx]);
			chart = chartSlot({
				h: 230, padL: S.vm === 'inp' ? 52 : S.vm === 'cls' ? 40 : 44, xs: days.map((r) => (dayOf(r[0]) - dayOf(days[0][0])) / 86400000), ys: ys,
				dates: days.map((r) => fmtDay(dayOf(r[0]))), short: days.map((r) => fmtShort(dayOf(r[0]))), tags: null,
				yMin: 0, yMax: Math.max(thr[1] * 1.12, Math.max.apply(null, ys) * 1.12),
				yTicks: [{ v: 0, label: '0' }, { v: thr[0], label: fmt(S.vm, thr[0]), thr: true }, { v: thr[1], label: fmt(S.vm, thr[1]), thr: true }],
				ref: null, events: [], fmt: (v) => fmt(S.vm, v), name: meta.name + ' at p75', markers: days.length <= 7, badLast: false,
				extra: (i) => [['Status', LABEL[mSt(thr, ys[i])]], ['Visits measured', fmtN(days[i][1])]],
				aria: `${meta.name} at p75 per day, last ${S.rg} days`,
			}, S.charts);
		}
		h += `<div class="sr-card"><div class="sr-card__hd"><h3>${meta.name} (${esc(meta.long.toLowerCase())}), day by day</h3><span class="sp"></span>${viewSeg(S)}<p>75% of ${devWord} visits were at least this fast (the p75). Good is ${esc(fmt(S.vm, thr[0]))} or less, poor is over ${esc(fmt(S.vm, thr[1]))}.</p></div>${chart}</div>`;
		const val = (r) => r[idx];
		const pages = (x.pages || []).filter((r) => val(r) != null).sort((a, b) => val(b) - val(a)).map((r) => {
			const name = r[0] === '(other)' ? 'Other pages' : (r[0] === '/' ? 'Home page' : pageName('https://x' + r[0], false));
			return `<tr><td><div class="sr-pg"><b>${esc(name)}</b><span>${esc(r[0] === '(other)' ? 'pages with few visits' : r[0])}</span></div></td><td class="num sr-hide-sm">${fmtN(r[1] * (Number(rum.sample) || 4))}</td><td class="num">${esc(fmt(S.vm, val(r)))}</td><td>${stTag(mSt(thr, val(r)))}</td></tr>`;
		}).join('');
		// A country needs MIN_COUNTRY measured visits: with 2 or 3 the p75 is
		// noise, and "Poor" for a whole country would be a false alarm.
		const ctry = (x.countries || []).filter((r) => val(r) != null && r[1] >= MIN_COUNTRY).map((r) => `<tr><td><span class="sr-cc">${esc(r[0] === '(other)' ? '…' : r[0])}</span>${esc(country(r[0]))}</td><td class="num sr-hide-sm">${fmtN(r[1] * (Number(rum.sample) || 4))}</td><td class="num">${esc(fmt(S.vm, val(r)))}</td><td>${stTag(mSt(thr, val(r)))}</td></tr>`).join('');
		const tbl = (first, body) => (body ? `<div class="sr-scroll"><table class="sr-table"><thead><tr><th>${first}</th><th class="num sr-hide-sm">Visits</th><th class="num">${meta.name}</th><th>Status</th></tr></thead><tbody>${body}</tbody></table></div>` : '<p class="sr-muted sr-small">Not enough visits yet.</p>');
		h += `<div class="a-two"><div class="sr-card"><div class="sr-card__hd"><h3>Pages</h3><p>Slowest first, by ${meta.name} at p75. Visits are estimated from the 1 in ${Number(rum.sample) || 4} measured.</p></div>${tbl('Page', pages)}</div><div class="sr-card"><div class="sr-card__hd"><h3>Countries</h3><p>Where your visitors are, and how fast it is there. Countries with fewer than ${MIN_COUNTRY} measured visits are left out.</p></div>${tbl('Country', ctry)}</div></div>`;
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
			S.toast(r.message || 'Saved.', 'ok');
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
				S.toast('Test started. Results in about a minute.', 'ok');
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
					S.toast(p && p.job && p.job.status === 'error' ? (p.job.message || 'The speed test failed.') : 'Speed test complete.', p && p.job && p.job.status === 'error' ? 'error' : 'ok');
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
						S.toast(`Test finished: phone ${m ? m[1] : '–'}, desktop ${k ? k[1] : '–'}.`, 'ok');
					} else if (j.status === 'failed') {
						S.toast("Couldn't test the page: " + jobErr(j.error) + '.', 'error');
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
			return wrap(false, 'trend', '<b>Your Pro trial has ended.</b> Speed Insights keeps the results it collected.', btn('Speed Insights →'));
		}
		const x = d.drop;
		if (x && x.to) {
			const ev = (x.events || []).filter((e) => e[1] !== 'cache_cleared').slice(-1)[0];
			return wrap(true, 'down', `<b>Phone score dropped from ${Number(x.from)} to ${Number(x.to)}</b> on ${esc(fmtDay(D(x.at)))}${ev ? ', after ' + esc(midSentence(eventText(ev[1], ev[2]))) : ''}.`, btn('See what changed', true));
		}
		const m = d.latest && d.latest.mobile, k = d.latest && d.latest.desktop;
		if (!m) {
			return wrap(false, 'calendar', '<b>Speed Insights:</b> your first Pro test runs within a few minutes.', btn('Speed Insights →'));
		}
		const visitors = d.rum_fast != null && Number(d.rum_on) ? ` · Real visitors ${stTag(fastSt(d.rum_fast), d.rum_fast + '% fast')}` : '';
		let lead;
		if (d.tier === 'trial' && d.before_pro && d.before_pro.mobile != null) {
			lead = `<b>Pro trial:</b> phone ${Number(d.before_pro.mobile)} → ${m[1]}${d.next ? ' · next check ' + esc(nextTxt(d.next)) : ''}`;
		} else {
			const p = d.prev && d.prev.mobile;
			lead = `<b>Latest test, ${esc(fmtDay(D(m[0])))}:</b> phone ${m[1]}${k ? ' · desktop ' + k[1] : ''} ${p ? deltaTxt(m[1] - p[1], 'since the test before') : ''}`;
		}
		return wrap(false, 'calendar', lead + visitors, btn('Speed Insights →'));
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
				if (!picked.length) { ownToast('Tick the posts to test first.'); return; }
				if (colOut(C.meta) && C.meta.pro) { outModal(C); return; }
				if (picked.length > 20) { ownToast('Up to 20 at a time. The first 20 are being started.'); }
				startTests(C, picked.slice(0, 20), true);
				form.querySelectorAll('input[name="post[]"]:checked, #cb-select-all-1, #cb-select-all-2').forEach((i) => { i.checked = false; });
			});
		}
		maybePoll(C);
	}
	function leftText(m, speed) {
		if (m.left < 0) { return ''; }
		return `${Number(m.left)} of ${Number(m.limit)} ${speed ? 'speed ' : ''}${plural(Number(m.limit), 'test', 'tests')} left today`;
	}
	/** (2.9.0) A free site with no own Google key that has used today's tests. */
	function colOut(m) {
		return (m.tier || 'free') === 'free' && Number(m.left) === 0;
	}
	function outModal(C) {
		modal('No free tests left today', `You get ${Number(C.meta.limit) || 3} free speed tests a day, and more tomorrow. Easy Optimizer Pro gives you 10 a day, tests up to 5 pages every week and emails you when a score drops. Free for 14 days.`, 'Try Pro free for 14 days', C.meta.pro);
	}
	function paintAll(C) {
		Object.keys(C.cells).forEach((id) => paint(C, id));
		const l = document.querySelector('.eosr-left');
		if (l) {
			const t = leftText(C.meta, true);
			l.innerHTML = colOut(C.meta) && C.meta.pro
				? `${ic('trend', 'sr-ico sr-ico--sm')}No free speed tests left today · <a href="${esc(C.meta.pro)}">Get 10 a day with Pro</a>`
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
		const report = `<a class="ca__ib" href="${esc(m.report)}" title="Speed Insights" aria-label="Speed Insights">${ic('trend', 'sr-ico sr-ico--sm')}</a>`;
		switch (c.kind) {
			case 'never':
				return `<div class="ca"><button type="button" class="ca__btn" data-eosr-act="test" data-id="${c.id}" title="Test this page on phone and desktop">${ic('play', 'sr-ico sr-ico--sm')}Test</button></div>`;
			case 'queued': return '<div class="ca"><span class="ca__spin" title="One test at a time, about a minute each"><span class="sr-spinner"></span>Waiting</span></div>';
			case 'testing': return '<div class="ca"><span class="ca__spin" title="Phone and desktop, about a minute"><span class="sr-spinner"></span>Testing</span></div>';
			case 'draft': return '<div class="ca"><span class="ca__meta" title="Drafts and private pages can\'t be tested">Not public</span></div>';
			case 'failed': return `<div class="ca"><span class="ca__err">${shape('poor')} Couldn't test</span><span class="ca__meta">${esc(c.err || 'the test failed')}</span><span class="ca__acts">${ib('test', 'refresh', 'Try again')}</span></div>`;
			case 'waiting': return `<div class="ca"><span class="ca__meta"><span class="sr-tag sr-tag--brand">Weekly</span> First test within the hour</span><span class="ca__acts">${c.home ? '' : ib('unmon', 'x', 'Stop monitoring')}${report}</span></div>`;
			default: break;
		}
		const mon = c.kind === 'monitored';
		const ph = c.ph || [], dk = c.dk || [];
		let h = `<div class="ca"><div class="ca__row"><span class="ca__dev" title="Phone">${ic('phone', 'sr-ico sr-ico--sm')}</span>${pill(ph[0] != null ? ph[0] : null)}<span class="ca__dev" title="Desktop">${ic('desktop', 'sr-ico sr-ico--sm')}</span>${pill(dk[0] != null ? dk[0] : null)}</div>`;
		const lcp = ph[1] != null ? `<span class="ca__nb">LCP ${esc(fmt('lcp', ph[1]))}</span>` : '';
		h += `<span class="ca__meta">${mon ? '<span class="sr-tag sr-tag--brand">Weekly</span> ' : ''}${c.at ? `<span class="ca__nb" title="Tested ${esc(ago(c.at))}">${esc(ago(c.at))}</span> ` : ''}${lcp}</span>`;
		if (m.rum && c.rum) { h += `<span class="ca__visit" title="Real visitors">${ic('users', 'sr-ico sr-ico--sm')}${stTag(mSt(FIELD.lcp, c.rum))}<span>LCP ${esc(fmt('lcp', c.rum))}</span></span>`; }
		const acts = [];
		if (mon) {
			acts.push(ib('test', 'refresh', 'Test now'));
			if (!c.home) { acts.push(ib('unmon', 'x', 'Stop monitoring')); }
		} else {
			acts.push(ib('test', 'refresh', 'Test again'));
			acts.push(paid ? ib('mon', 'calendar', 'Test every Monday') : ib(pro ? 'trialmon' : 'promon', 'calendar', 'Test every Monday (Pro)', 'lock'));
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
				ownToast(r.message || 'Saved.');
			}).catch((err) => { t.disabled = false; ownToast(err.message); });
		} else if (a === 'trialmon') {
			modal('Watch more pages with paid Pro', 'During your trial, Pro tests your home page. Paid Pro tests up to 5 pages every week, on phone and desktop, and emails you if one gets slower.', 'Keep Pro', C.meta.pro);
		} else if (a === 'promon') {
			modal('Watch your speed every week', 'Easy Optimizer Pro tests your home page and up to 4 more pages every Monday, keeps 12 months of history, emails you when a score drops and shows how fast your site is for real visitors. Free for 14 days.', 'Try Pro free for 14 days', C.meta.pro);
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
			if (!msg && !r.started) { msg = 'Nothing to test: drafts and pages already being tested are skipped.'; }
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
