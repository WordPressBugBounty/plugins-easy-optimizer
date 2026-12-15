=== Easy Optimizer – Speed, Cache, Lazy Load & Core Web Vitals for PageSpeed (Unused CSS, Delay JS) ===
Contributors: easywpstuff, uzairwp
Donate link: https://paypal.me/uzairwp
Tags: speed, cache, core web vitals, pagespeed, lazy load
Requires at least: 6.4
Tested up to: 7.2
Requires PHP: 7.4
Stable tag: 2.9.4
License: GNU General Public License v2 or later
License URI: https://www.gnu.org/licenses/gpl-2.0.html

Free speed optimization plugin: page cache, unused CSS, delay JS, lazy load, LCP preload, WebP/AVIF for a higher PageSpeed score and Core Web Vitals.

== Description ==

Speed up your WordPress site and improve your Google PageSpeed score from a single dashboard. **Easy Optimizer** is a free, all-in-one performance optimization plugin that can replace several separate speed plugins — page caching, unused CSS, JavaScript delay/defer, image lazy loading, LCP preloading, WebP/AVIF delivery and more — to help you pass Core Web Vitals: Largest Contentful Paint (LCP), Cumulative Layout Shift (CLS) and Interaction to Next Paint (INP). It runs on Apache, Nginx, LiteSpeed and OpenLiteSpeed, and is fully WooCommerce-aware.

One cache plugin, one dashboard. Everything that runs on your server is free, with no limits; the optional Easy Optimizer Pro adds the parts that need our servers. Prefer to keep your current cache plugin? Turn off the modules that overlap and use only the tools you want (see the FAQ).

Every toggle maps to a specific Google Lighthouse recommendation — turn it on, save and re-run the speed test: your PageSpeed score moves right away, and the Core Web Vitals report catches up over the next 28 days. Features you don't enable never touch your page load or your admin.

= Core Features =

* **Full Page Caching:** Serve ready-made static HTML from disk before WordPress loads, for a fast TTFB, with separate mobile and desktop caches and automatic preloading that warms your homepage, menus and content in the background, and again after a full cache clear.
* **Compression & Browser Caching:** Turn on Gzip or Brotli text compression and long-lived browser-cache (Expires) headers to shrink transfer size and stop repeat visitors re-downloading the same assets — resolving Lighthouse's "Enable text compression" and "Serve static assets with an efficient cache policy".
* **Redis Object Cache:** Add a persistent object cache that keeps repeated database and option lookups in Redis, cutting MySQL load on dynamic, logged-in and WooCommerce pages. Works with Relay, PhpRedis or the bundled Predis client (no PHP extension required) and reads your host's `WP_REDIS_*` constants automatically. It defers to any object-cache drop-in already installed instead of overwriting it, never edits `wp-config.php`, and includes a one-click flush plus a live status panel (connection, memory, Redis version).
* **Reduce Unused CSS:** Fix Lighthouse's "Reduce unused CSS" by serving a slim, per-page-type stylesheet, inline or as a file, while the original CSS files wait for the first interaction (Delay) or load in the background (Async) — lifting your LCP. A built-in fail-safe keeps your original styles until a valid stylesheet is generated, so pages never render unstyled. Removing the unused rules outright is Smart CSS, part of Easy Optimizer Pro (below).
* **Minify CSS & JavaScript:** Strip comments and whitespace from your local CSS and JS files, caching each minified file on disk so it is processed only once. Already-minified files are skipped, and relative `url()`/`@import` paths are rewritten so assets keep resolving. Works independently of Reduce Unused CSS and Delay JS.
* **Delay & Defer JavaScript:** Cut Total Blocking Time and improve INP by delaying script execution until user interaction, deferring scripts natively, or both, each with its own exclusion list. Defer leaves jQuery alone by default and Delay can in one click; common analytics, ads and chat tags and your active plugins can be excluded in one click too, and a script's dependencies and inline data stay with it.
* **Smart Lazy Loading:** Defer offscreen images, iframes, videos and CSS background images (in inline styles and in your theme's and plugins' stylesheet files), show a preview image in place of YouTube players until the visitor presses play, and add missing width/height attributes to prevent layout shift (CLS).
* **Automatic LCP Preload:** Detect each page's Largest Contentful Paint image and preload it — including responsive `srcset`, `<picture>` and CSS background heroes — stored per URL so every page preloads its own correct hero for faster visual loading.
* **Image Optimization (WebP & AVIF):** Convert your images to WebP and AVIF on your own server for free, and serve the smaller file to browsers that support it, or connect the optional Easy Optimizer Pro (paid, 14-day trial) to deliver every image resized for each device. Resolves Lighthouse's "Improve image delivery".
* **Prefetch Pages:** Start loading the next page while the visitor is still deciding. Easy Optimizer writes one compact set of browser speculation rules into the top of every page, so the browser itself picks the moment — a short hover starts a lightweight prefetch, and, if you switch on prerendering, the mouse going down starts a full prerender. A small inline script also predicts the likeliest next page, such as your most-linked page or a link where a phone stops scrolling, up to four pages per visit. Cart, checkout, account, feed, admin, download and query-string URLs are never touched, and while it is on it replaces WordPress's own speculative loading so a page never carries two competing rule sets.
* **Font Optimization:** Add `font-display: swap` so text stays visible during webfont loads, with optional per-device font preloading learned from a lightweight beacon.
* **WordPress Cleanup:** 14 independent toggles to safely switch off unused WordPress core scripts and features (emojis, embeds, XML-RPC, jQuery Migrate, Dashicons, Block Library CSS and more).
* **Database Cleanup & Optimization:** Schedule cleanups of revisions, auto-drafts, trashed posts, spam and transients — each with a pre-cleanup snapshot so you can restore safely. The built-in Autoload Health auditor finds the heaviest autoloaded options and lets you switch off the ones you don't need, directly resolving the Site Health warning "Autoloaded options could affect performance."
* **Heartbeat & Cron Manager:** Limit WordPress Heartbeat frequency and throttle WP-Cron from the dashboard (no `wp-config.php` edits), and view, run or delete scheduled cron events.
* **Your Own CDN:** Serve CSS, JavaScript, fonts and images from your own CDN address (any pull-zone or CNAME CDN). A failed stylesheet falls back to your site, and a CDN that stops answering is set aside until it is back.
* **Cloudflare Integration:** Purge your Cloudflare edge cache (tag-based or full zone) whenever the page cache clears, and test your API connection instantly without saving credentials first.
* **Hosting Integrations:** Detect your environment and purge server-level cache on managed hosts including Kinsta, WP Engine, SiteGround, Cloudways, GridPane, RunCloud, SpinupWP, Rocket.net and WordPress.com.
* **Accessibility & SEO Fixes:** Resolve common Lighthouse accessibility warnings in real time — missing form labels, ARIA names, iframe titles and un-crawlable links — without editing your theme.
* **PageSpeed Speed Test:** Run a Google PageSpeed test from your dashboard and compare your score with and without Easy Optimizer, for both mobile and desktop, including Core Web Vitals (LCP, CLS, INP). Works out of the box, or add your own free Google API key for unlimited tests. Test any post, page or product from the Speed column in its list.
* **Speed Insights:** Keep your PageSpeed results on one page: the latest test, what makes up the score and what to fix next. With Easy Optimizer Pro, your chosen pages are tested on phone and desktop every week and kept for 12 months, you get an email when the score drops, and you can measure Core Web Vitals for real visitors.
* **Debug Issues Panel:** If a page ever looks wrong, switch individual optimizations off for a single page load and find the cause in a couple of clicks — no settings changed, no cache cleared, and no private browsing window needed. It tells you which feature caused it and takes you straight to the exclusion field that makes the fix permanent.
* **URL Inspector:** See everything Easy Optimizer knows about one page — cache, preload, Used CSS, LCP element and which rules skip it — and "Test this page" to catch JavaScript errors with a suggested fix for each.
* **WP-CLI & AI Diagnostics:** Clear the cache, run the preload, inspect a page and export or import settings with `wp easyopt`. On WordPress 6.9+, AI assistants connected through the MCP Adapter can read diagnostics (never credentials, never changes).
* **Find Slow Plugins & Themes (Backend Analyzer):** Profile any page or your admin area on demand to see exactly which plugins, themes and database queries take the most time — so you can pinpoint what is slowing your site down. Nothing runs for real visitors, so there is no added overhead.
* **Easy Optimizer Pro (optional, paid, 14-day free trial):** Smart CSS opens each page in a real browser, scrolls and clicks it, and keeps only the CSS and fonts the page really uses (Remove), or loads the first screen's CSS first (Critical CSS). Pro also serves images resized for each device, plus CSS, JavaScript and fonts, from a global CDN, and adds scheduled Speed Insights tests and alerts. Everything else in this list is free.

= PageSpeed Insights & Lighthouse Recommendations Addressed =

Lighthouse 13 renamed and merged many performance audits. Where the name changed, the previous wording is shown in brackets so you can match either against your report.

**Performance**

* Render blocking requests (was: Eliminate render-blocking resources) — Reduce unused CSS, Defer JavaScript
* Reduce unused CSS — Reduce unused CSS (Smart CSS in Pro removes the unused rules outright)
* Reduce unused JavaScript — Delay JavaScript
* Minimize main-thread work — Delay JavaScript
* Third parties — Delay JavaScript, YouTube preview image
* Minify CSS / Minify JavaScript — Minify CSS, Minify JavaScript
* Improve image delivery (was: Serve images in next-gen formats / Properly size images) — Optimize images on this server (WebP/AVIF), Easy Optimizer Pro
* Layout shift culprits (was: Image elements do not have explicit width and height) — Add missing image dimensions
* LCP request discovery (was: Preload Largest Contentful Paint image) — Preload main image (LCP)
* Font display (was: Ensure text remains visible during webfont load) — Keep text visible while fonts load
* Use efficient cache lifetimes (was: Serve static assets with an efficient cache policy) — Browser caching
* Document request latency (was: Enable text compression / Reduce server response time) — Page cache, Gzip / Brotli compression
* Network dependency tree (was: Preconnect to required origins) — Preconnect, Smart preload fonts

**Accessibility**

* Form elements do not have associated labels
* Links do not have a discernible name
* Buttons do not have an accessible name
* [user-scalable="no"] in viewport or [maximum-scale] < 5
* Frame or iframe elements do not have a title
* ARIA progressbar elements do not have accessible names
* Some elements have a [tabindex] value greater than 0
* Image elements do not have [alt] attributes
* Skip links are not focusable
* Document does not have a main landmark

**SEO**

* Links are not crawlable
* Image elements do not have [alt] attributes.

= Works With Your Setup =
 
* **WordPress & PHP:** WP 6.4+ and PHP 7.4+
* **Web Servers:** Apache, Nginx, LiteSpeed, OpenLiteSpeed
* **WooCommerce:** Fully compatible. Cart, checkout, and my-account pages are automatically excluded from caching and optimization to protect the purchase flow.
* **Page Builders:** Elementor, Beaver Builder, Divi, Gutenberg, Bricks, Oxygen, Breakdance.

= A Free Alternative to Premium Speed Plugins =

Easy Optimizer is a genuine free alternative to paid performance plugins such as WP Rocket, FlyingPress and Perfmatters: page caching, unused CSS, Delay/Defer JavaScript, LCP preload, lazy load, Cloudflare and hosting-cache purging, database cleanup and the Backend Analyzer are all included, and nothing that runs on your server is locked or limited. Run it as a complete all-in-one, or use just the tools you need alongside your existing setup — the only rule is to never run two of the same optimization (especially two page caches) at once.

= Want It Done for You? =

Easy Optimizer is free, and you can set it up yourself in a few minutes. If you would rather hand the job over, our [WordPress speed optimization service](https://fluxpress.io/services/wordpress-speed-optimization/) sets up caching, fixes render-blocking requests and unused CSS, optimizes your images and works through your Core Web Vitals for you.

== Installation ==

1. In your WordPress admin, go to **Plugins → Add New** and search for "Easy Optimizer", or upload the plugin to `/wp-content/plugins/easy-optimizer/`.
2. Activate the plugin.
3. Open **Easy Optimizer** in the admin sidebar. On a new install the setup wizard opens automatically — nothing is enabled until you choose a preset.
4. Pick a preset: **Safe** (best for shared hosting), **Balanced** (recommended for most sites) or **Maximum**. If you're not sure, choose **Balanced**.
5. Save. The cache preloader starts warming your site automatically. You can fine-tune any individual feature from the tabs at any time, and the top bar includes a one-click **Safe Mode** if you ever need a known-good baseline.

== Frequently Asked Questions ==

= Is Easy Optimizer compatible with WP Rocket, FlyingPress, Perfmatters, LiteSpeed Cache and other popular plugins? =
Yes. Easy Optimizer is built to play nicely alongside other plugins, including WP Rocket, FlyingPress, Perfmatters, LiteSpeed Cache, W3 Total Cache, WP Super Cache, WP Fastest Cache, Autoptimize, NitroPack and the common page builders (Elementor, Divi, Beaver Builder, Oxygen) and SEO plugins (Yoast, Rank Math). It also works with WooCommerce and Cloudflare.

The only rule is simple: don't run the same optimization twice. Every module is independent and only runs when you switch it on, so just turn off whatever overlaps with another plugin you're already using. Most importantly, never run two page caches at once — if another plugin is handling caching, leave Easy Optimizer's Page cache off (or turn the other one off and let Easy Optimizer handle it). The same applies to features like unused CSS, delay JavaScript, or lazy load: pick one plugin to do each job.

This means you can use Easy Optimizer as a complete all-in-one replacement, or keep your current setup and use only the parts you want — for example the Backend Analyzer, Autoload Health, database cleanup, or heartbeat and cron controls — while another plugin keeps doing the caching. Either way works.

= Is Easy Optimizer a free alternative to WP Rocket, FlyingPress or Perfmatters? =
Yes. Everything that runs on your server is free, with no limits: caching, unused CSS, Delay/Defer JS, LCP preload, lazy load, Cloudflare and hosting-cache purging, database cleanup and the Backend Analyzer. Easy Optimizer Pro is an optional paid plan for the parts that need our servers: the CDN, Smart Images, Smart CSS and scheduled speed tests. Those paid plugins are mature and excellent; Easy Optimizer aims to give you the same core speed wins for free, and to coexist cleanly if you already run one — just don't run two of the same optimization at once.

= Something on my site looks broken — how do I find which feature caused it? =
Use the **Debug Issues** button in the top bar. Pick the page that looks wrong, tick one optimization at a time, and open the generated link — that single page load runs with the feature switched off, while your settings and your cache stay exactly as they are. Answer "did that fix it?" and Easy Optimizer tells you which feature was responsible and takes you to the exclusion field that keeps the fix permanently.

You do not need a private browsing window. Some optimizations are normally skipped while you are logged in, so the panel's links quietly render the page the way a visitor sees it. If the page is still wrong with everything switched off, the cause is your theme, another plugin or your server — and the panel says so rather than sending you round the loop again.

= Will Easy Optimizer speed up my WooCommerce store? =
Yes. Every optimization module runs on your shop, while Cart, Checkout and My Account are automatically excluded so the purchase flow is never cached or altered — including custom or translated slugs. Multi-currency stores cache a correct copy per selected currency, and you can disable WooCommerce cart fragments from Backend → WordPress cleanup to speed up pages that don't need them.

= Does it work on Nginx, LiteSpeed and OpenLiteSpeed, or only Apache? =
All of them. On Apache it can optionally write `.htaccess` rules (after a per-server safety probe that prevents a bad rule from ever 500-ing your site); on Nginx, LiteSpeed and OpenLiteSpeed it serves cached pages through PHP. On hosts with their own server-level cache (Varnish / LiteSpeed / nginx FastCGI), preloading and on-visit caching are handled correctly.

= What's the difference between Delay JS and Defer JS — which should I use? =
Defer keeps scripts in order but runs them after HTML parsing; it is the safer choice and rarely breaks anything. Delay goes further, holding scripts until the first user interaction (scroll, tap, move) for the biggest INP and blocking-time win, at a slightly higher chance of needing exclusions. Start with Defer if you're cautious, or Delay for maximum speed. If a menu or slider stops working, tick "jQuery and WordPress core scripts" under One-click exclusions, and add any other problem script to the exclusion list.

= Does Delay JavaScript break Google Analytics, the Facebook Pixel or ads? =
Usually not. Delayed scripts run on the first interaction, so analytics and pixels still fire for engaged visitors. If you need a tag to load immediately — for example to measure bounces or run consent logic — add it to the Delay JS exclusion list and it will load normally.

= My site looks broken after enabling Reduce unused CSS (unused CSS) — how do I fix it? =
Add the affected stylesheet or CSS selector to the exclusion fields under Optimization → CSS and rebuild. It also learns JavaScript-generated classes (sliders, menus, tabs) automatically so their styles aren't stripped. To confirm it really is the cause, use the Debug Issues panel. To revert quickly, use Safe Mode in the top bar to return to a conservative baseline.

= How do I exclude a page from caching, or a script from Delay JS? =
Use the exclusion fields on each tab — Cache → Rules has URL and cookie exclusions for pages you never want cached, and Optimization → JavaScript lets you exclude scripts by name or URL from Delay/Defer. For a one-off test, the Debug Issues panel builds the right link for you; you can also append `?nocache`, `?nodelayjs`, `?norucss` or `?nooptimize` to any front-end URL by hand to disable that feature for that single request.

= Does it minify and combine CSS and JavaScript? =
It minifies your local CSS and JS (caching each file on disk and processing it once). It does not force-combine files into one — under HTTP/2 and HTTP/3 that usually no longer helps and can hurt caching — so Easy Optimizer focuses on minification, delay/defer and removing unused CSS instead.

= Do I need a CDN to use Easy Optimizer? =
No. Every core feature works without a CDN, including WebP and AVIF conversion on your own server. Easy Optimizer Pro can optionally deliver images resized for each device, and you can connect Cloudflare for edge-cache purging, but neither is required.

= Will it slow down my wp-admin dashboard? =
No. Optimization features run on your front end, and modules you don't enable are never loaded, so your admin stays responsive. The Backend Analyzer's profiling is on-demand and never runs for real visitors.

= What's the best starting configuration to improve my PageSpeed / Core Web Vitals score? =
Enable Page cache, Reduce unused CSS, Delay or Defer JavaScript, Lazy Load, Preload main image (LCP) and Keep text visible while fonts load, then turn on the accessibility and SEO toggles relevant to your site. Save and re-run the built-in speed test to compare before and after. The dashboard's "What to fix next" card then lists what is still worth changing, ranked by impact, so you don't have to guess. If you used the setup wizard, the Balanced preset already enables most of these.

= How do I fix "Render blocking requests" in WordPress? =
Turn on Reduce unused CSS (Optimization → CSS) so each page gets only the styles it uses, and Defer JavaScript (Optimization → JavaScript) so scripts stop holding up the first paint. Keep text visible while fonts load (Media → Fonts) keeps text visible while web fonts load. Re-run the speed test on the Dashboard to see the change.

= How do I fix "LCP request discovery" in WordPress? =
Turn on Preload main image (LCP) (Media → Main image (LCP)). Easy Optimizer measures each page's main image, including `srcset`, `<picture>` and CSS background heroes, then preloads it with high priority and makes sure it is never lazy-loaded.

= How do I fix "Improve image delivery" in WordPress? =
Turn on "Optimize images on this server" (Media → Images) to convert your images to WebP and AVIF for free; browsers that support them get the smaller file. To deliver every image resized for each device, connect Easy Optimizer Pro (optional, paid). Add missing image dimensions (Media → Lazy load) also stops images from moving the layout as they load.

= How do I fix "Use efficient cache lifetimes" in WordPress? =
Turn on Browser caching (Cache → Page cache). On Apache and LiteSpeed it adds long-lived cache headers for images, CSS, JavaScript and fonts, so repeat visitors don't download them again. On Nginx these headers come from your server configuration, so ask your host to add them.

= How do I fix "Document request latency" or a slow TTFB? =
Turn on Page cache so visitors get a ready-made copy instead of WordPress building the page, and Gzip / Brotli compression (Cache → Page cache, Apache and LiteSpeed) to shrink it. For pages that can't be cached, such as logged-in or cart pages, Object cache (Backend → Object cache) cuts database time, and the Backend Analyzer (Diagnostics) shows which plugin or theme is slow.

= How do I fix "Network dependency tree" in WordPress? =
Turn on Preconnect (Cache → Page cache) so the browser connects early to the other sites your page loads files from, and Smart preload fonts (Media → Fonts) so each page's fonts start downloading before the CSS that asks for them. Reduce unused CSS also takes stylesheets out of the critical path.

= How do I fix "Layout shift culprits" (CLS) in WordPress? =
Turn on Add missing image dimensions (Media → Lazy load) so images reserve their space before they load, and Keep text visible while fonts load (Media → Fonts). Shifts caused by ads, cookie banners or content added by other scripts come from those scripts and have to be fixed there.

= How do I fix "Reduce unused JavaScript" and "Minimize main-thread work"? =
Turn on Delay JavaScript (Optimization → JavaScript). Scripts wait until the visitor scrolls, taps or moves the mouse, so they no longer run while the page loads. For the safest start, choose "External scripts only", and use One-click exclusions for any script that must run straight away.

= Can Easy Optimizer fix "Forced reflow" or "Legacy JavaScript"? =
Not directly. Both come from the code of your theme or another plugin: forced reflow when a script reads the layout while changing it, legacy JavaScript when a file is built for old browsers. If that script isn't needed while the page loads, Delay JavaScript keeps it out of the way; otherwise ask its author for an updated version.

= Why does my Core Web Vitals assessment fail when my PageSpeed score is green? =
The Core Web Vitals assessment at the top of PageSpeed Insights uses real visits from the last 28 days (Chrome UX Report), while the score below it comes from one lab test. After you change settings, the score moves straight away, but the assessment takes up to 28 days to catch up. Sites with little traffic may show no assessment at all.

= Which preset and warm-up speed should I use for my hosting? =
As a rule of thumb — shared hosting: the Safe wizard preset with the Gentle warm-up speed; most sites and managed hosting: Balanced; VPS or high-performance managed hosting: Maximum with the Turbo (or Balanced) warm-up speed. Preload also auto-tunes to your server's real capacity and backs off automatically if it detects errors or rate-limiting, so you can't overload your host.

= Do I need Redis, and does it work without the PHP extension? =
The Object Cache module needs a running Redis server (many shared hosts ship the PhpRedis extension but no server — if the status panel shows "not connected", leave Object Cache off). You do not need a Redis PHP extension, though: the pure-PHP Predis client is bundled, so the object cache works without PhpRedis or Relay. Enter your host, port and password in the settings, or define `WP_REDIS_*` constants in `wp-config.php` and they'll be used automatically. Easy Optimizer never edits `wp-config.php`, and if another object-cache plugin is active it defers to it rather than overwriting its drop-in.

= What do "Pages cached" and "Pages waiting to warm up" actually count? =
Both count unique URLs, not files. With Separate Mobile Cache on, one page can have a desktop copy and a mobile copy on disk, but it is still one page in both figures. The two numbers are not meant to converge: a page whose desktop copy is cached while its mobile copy is still queued is legitimately counted in each at the same time.

= Can I use this with Cloudflare? =
Yes. Add your API token and Zone ID under Cloudflare & CDN. Cache purges sync automatically.

= Does it support multisite? =
Works on individual sites within a multisite network.

= How do I migrate settings between sites? =
Export settings as JSON from the Settings tab, then import on the destination site. Credentials (Cloudflare token, Redis password, CDN key) are deliberately left out of the export, so re-enter those on the destination site.

= What happens to my cache when I edit a post or product? =
Editing content clears only the affected URLs — the post or product itself plus its archives, author, date and taxonomy pages (with pagination) — instead of wiping the whole cache, and changing a slug also clears the old URL. Comment and term edits trigger the same targeted, lightweight clears.

= Does Easy Optimizer collect any data? Is it privacy-friendly? =
Usage analytics are sent only if you leave "Help improve Easy Optimizer" ticked when you apply a setup in the wizard (Skip sends nothing), and you can turn them off anytime in Settings. When on, they send only technical, non-personal data (plugin/WordPress/PHP versions, server and host type, whether WooCommerce is active, which Easy Optimizer settings are on, error codes, and your site URL) — never your email, visitor IPs, user data or page content. With analytics off, nothing is sent unless you use a feature that needs an outside service, such as the speed test (see External Services). Real-visitor tracking in Speed Insights (Easy Optimizer Pro) is also off until you switch it on; it uses no cookies, keeps no IP addresses and skips logged-in users. See the Privacy and External Services sections for the full list.

= What is Speed Insights? =
A page under Easy Optimizer that keeps your PageSpeed results. Free sites see their latest test and what to fix next. With Easy Optimizer Pro, your home page and up to 4 more pages are tested on phone and desktop every week (the home page daily if you like), the history is kept for 12 months, and you get an email when the phone score drops, with the plugin or theme update that came just before it. Pro can also measure real visitors (optional), and a Speed column in Posts, Pages and Products tests any page in one click.

= How do I completely uninstall Easy Optimizer and remove all of its data? =
On the Settings tab, turn on "Delete plugin data on uninstall" before deleting the plugin. With it on, removing the plugin cleans up its options, cache files, drop-ins and snapshots; with it off, your settings are preserved in case you reinstall.

= Is there a developer API for clearing the cache? =
Yes. You can trigger purges from your own code with these action hooks:

`do_action( 'easyopt_purge_all' );` — clear the entire page cache.
`do_action( 'easyopt_purge_url', 'https://example.com/some-page/' );` — clear one URL.
`do_action( 'easyopt_purge_url_type', 'home' );` — clear a key page type (home, front or posts page).

`do_action( 'easyopt_purge_url', get_permalink( $post_id ) );` is the call to use from a plugin that shows content on a page other than its own, for example forum replies embedded in a post. It also clears that URL in Cloudflare and in your host's cache when those are connected.

The plugin also fires events you can listen to: `easyopt_cache_cleared_all`, `easyopt_cache_cleared_url` (passes the URL) and `easyopt_page_cached`. For Cloudflare, `EasyOpt_Cloudflare::purge_url( $url )` and `EasyOpt_Cloudflare::purge_all()` are available when the integration is connected.

== External Services ==

Each service is optional and used only by the feature named.

* **FluxPress** (fluxpress.io, hosted on bunny.net). PageSpeed test: the address of the page tested. Easy Optimizer Pro: serves your images, CSS, JavaScript and fonts from cdn.fluxpress.io (originals are never uploaded) and receives your license key, site URL, the pages to optimize or test (tested with Google PageSpeed Insights), your alert email, plugin, theme and setting changes, and during a trial your PageSpeed score before and after. Usage analytics (opt-in): versions, host, settings in use, error codes, site URL, Safe Mode and Debug Issues use, and any reason you give when you deactivate or disconnect. Real-visitor timings (Pro, opt-in): page path, device, country and load times of 1 in 4 logged-out page views; no cookies, no IP address stored. [Terms & Privacy](https://fluxpress.io/privacy)
* **Freemius** (checkout.freemius.com). Try Pro free or Buy opens the checkout; the user ID, license ID and email from it go to fluxpress.io so the site connects itself. [Terms](https://freemius.com/terms/) · [Privacy](https://freemius.com/privacy/)
* **Google PageSpeed Insights.** Only with your own API key: the address of the page tested. [Terms](https://developers.google.com/terms) · [Privacy](https://policies.google.com/privacy)
* **Cloudflare API.** Only if connected, when your page cache clears: the URLs to clear from Cloudflare's cache and your zone ID. [Terms](https://www.cloudflare.com/website-terms/) · [Privacy](https://www.cloudflare.com/privacypolicy/)

== Privacy ==

Usage analytics are sent only if "Help improve Easy Optimizer" stays ticked in the setup wizard, and real-visitor timings (Speed Insights, Pro) are off until you turn them on. Neither collects emails, visitor IP addresses or page content, and timings are kept only as totals. External Services lists what each sends. With Delay JavaScript on, those measured visits also report script errors (message, file name, page address) to your own site only, kept 14 days. The real-visitor script bundles Google's web-vitals 6.2.3 (Apache 2.0, license in `assets/vendor-licenses/`).

== Screenshots ==

1. Dashboard — your PageSpeed score before and after Easy Optimizer on mobile and desktop, with LCP, CLS and TBT, plus cache statistics, what to fix next and quick actions to preload or clear the cache.
2. Cache settings — page cache with serving mode (PHP or .htaccess), cache lifetime, separate mobile cache, cache for logged-in users, browser caching, Gzip/Brotli and preconnect; warm-up and exclusion rules have their own tabs.
3. JavaScript optimization — Minify, Delay (all scripts or external scripts only) and Defer, each with its own exclusions, plus one-click exclusions for analytics, ads, chat and your plugins.
4. CSS optimization — Used CSS inline or as a file, and how the original CSS loads: Delay, Async, or Remove and Critical CSS with Smart CSS (Pro); selector and stylesheet exclusions.
5. Lazy load — toggle images, iframes and videos independently; add missing dimensions; exclude first N images; class and URL exclusion.
6. LCP preload — automatic detection with zero configuration; URL exclusion for edge cases.
7. Prefetch pages — eagerness selection, prerender toggle, URL and CSS selector exclusions.
8. Font optimization — Force font-display: swap, Smart preload fonts for the fonts at the top of each page, and Smart Lazy Load Fonts for the rest.
9. WordPress Cleanup — 14 independent toggles for emojis, embeds, jQuery Migrate, Dashicons, Block Library CSS, cart fragments, RSD/WLW, shortlinks, self-pingbacks, RSS, XML-RPC, version meta, App Passwords and REST API.
10. Cloudflare & CDN — Cloudflare API token, zone ID and purge strategy with Test Connection and Purge buttons, your own CDN, and the Easy Optimizer CDN (Pro).
11. Database cleanup — task toggles with item counts, scheduled cleanup, snapshot and restore, chunked processing.
12. Autoload health — total autoload size, per-option size breakdown, one-click autoload disable/enable with core option protection.
13. Heartbeat & Cron — heartbeat location and frequency control, WP-Cron throttle, cron event viewer with manual run and delete.
14. Lighthouse Fixes — ten accessibility and two SEO toggles, each named after the Lighthouse audit it fixes.

== Changelog ==

= 2.9.4 =
* Fixed: a critical error under the Plugins list, and wp-admin stopping after its header on sites whose Pro licence was revoked (2.9.3).
* Fixed: a "critical error" email after every finished speed test (since 2.9.2).
* Security: made-up visitor error reports can no longer add Delay JavaScript exclusions or undo a Try it.
* Fixed: the WP-Cron warning no longer shows when a system cron runs every 15 to 60 minutes.
* Fixed: two background jobs are removed on deactivation, and a page check that recovered is no longer counted as an error in usage data.

= 2.9.3 =
* New: Try it (Pro): switch on a Speed Insights tip, test before and after, and keep it only if the phone score goes up.
* New: visitor script errors (Pro): pages with Delay JavaScript report errors to your own site, with a one-click exclusion to fix each.
* Changed: connecting Pro no longer switches on Delay JavaScript or LCP preload.
* Changed: the Pro tab and pop-up follow your home page score, show Smart CSS savings, and say what stopped when a trial ends.
* Changed: exclusion lists are edited in place, one entry at a time.
* Changed: shorter labels, yearly prices first, and the wizard, Speed Insights and Pro tab can be translated.

= 2.9.2 =
* Security: fixed CVE-2026-149745 (reported through Wordfence): only real CSS, JS and image files inside your site are read.
* Security: hardened the visitor beacon, backup file names, multisite Redis and drop-in rights, Optimize tables and the page test.
* Fixed: per-currency and per-language cache copies are capped; Speed Insights numbers always show correctly.

= 2.9.1 =
* New: Smart CSS Remove renders one page per post type, so a 2,000-product store needs a handful of renders a month.
* Fixed: Smart CSS keeps its renders on save, update and disconnect, sends fewer repeat or failed renders, and styles new markup at once.
* Fixed: deleting a post, CDN checks and template edits no longer empty the whole cache.
* Fixed: the real largest element (often the logo) is preloaded, with at most 4 preconnects.
* Fixed: Pro images: background shorthand, lazy-loaded images, small logos and subfolder installs.
* Fixed: WPML and Polylang get their own cache and Used CSS per language; WooCommerce carts are never cached.
* Changed: an ended trial puts back the settings that connecting switched on.
* Changed: the Speed column is narrower and hidden on Posts; the Speed Insights files are minified.
* New: Disconnect asks why (optional), and a trial checks the site really runs Easy Optimizer.
* Fixed: many smaller speed test, Redis, WP-Cron-off, Media Library and trial-connect timeouts.

= 2.9.0 =
* Security: fixed CVE-2026-137005 (reported through Wordfence, Host header in preload), plus signed preloads and a private debug log.
* New: Speed Insights page, score-drop emails, and a Speed column with a bulk "Test speed".
* New: Smart CSS (Pro) renders pages in a real browser: Remove or Critical CSS.
* New: real-visitor tracking (Pro, off by default): Core Web Vitals from real visits.
* Changed: Cloud Optimization is now Easy Optimizer Pro; the trial connects itself, one trial per site.
* New: lazy CSS backgrounds in stylesheet files, longer-lasting nonces, and "Turn it back on" in Compatibility.
* Changed: CSS and JavaScript tabs redesigned, Defer gets its own exclusions, and Delay no longer keeps jQuery out on new installs.
* Fixed: currency and language switchers each get their own cached page.
* Fixed: Redis settings kept after a cache clear; transients kept while Redis is down.
* Fixed: WordPress.com caching, WP 7.2 browser uploads, PHP 8.5 notices, icon fonts, Elementor CSS regeneration.

= 2.8.2 =
* Fixed: Used CSS rebuilt again and again on sites with per-post classes, could run out of memory on a huge inline script, and cleared caches when nothing had changed.
* Fixed: Delay, Defer, Minify, lazy load and image dimensions now handle more markup (unquoted attributes, `<template>`, query strings, layered backgrounds) without breaking the page.
* Fixed: Cache Lifetime now expires pages in .htaccess mode, a WooCommerce sale starting or ending clears its pages, and Cache Query String keeps at most 50 copies of a page.
* Fixed: Disconnect puts back the settings that connecting Pro switched on, and the page cache clears when Pro starts or stops serving.
* Improved: `*` wildcards in Delay, Defer, Minify and Lazy Load exclusions, and less work on admin pages.

= 2.8.1 =
* Fixed: the main image (LCP) loads sooner: its preload comes before the Used CSS, uses the image's own address, and only the current device's main image gets top priority.
* Fixed: Used CSS leaves out animations the page doesn't use (up to a third less inline CSS on Elementor), and Add Missing Image Dimensions now covers the main image and CDN images.

= 2.8.0 =
* Changed: new admin layout with a shorter sidebar, tabs and cards. Your settings are unchanged.
* New: Delay and Defer JavaScript can run together, each with its own exclusions, plus "External scripts only" and one-click exclusions for analytics, ads, chat and your plugins.
* New: URL Inspector with "Test this page", YouTube preview images, lazy-loaded CSS background images, your own CDN with a fallback when it stops answering, WP-CLI commands (`wp easyopt`) and read-only diagnostics for AI assistants.
* Security: credentials are no longer autoloaded, sent to the browser or exported; preload requests are signed; logged-in cached pages are tied to a signed cookie.
* Fixed: a speed test stuck at "0/4 done", errors with plain permalinks, bbPress forums filling the preload, a preload that stalled on some hosts, and cookie exclusions ignored in .htaccess mode.
= 2.7.5 =
* Fixed: Independent Analytics counts visitors again with "Limit REST API" or Delay JavaScript on.

= 2.7.4 =
* Fixed: Bloat Removal toggles now take effect; bbPress replies clear the cached topic and forum; faster image optimization.

= 2.7.3 =
* New: optimize or restore a single image from the Media Library, a Stop button for image optimization, two accessibility fixes.

= 2.7.2 =
* Fixed: Remove Unused CSS with Tailwind classes, LCP preload with Cloud Optimization, lazy load inside noscript.

= 2.7.1 =
* Fixed: page-builder background images through the CDN; Debug Log warning count.

= 2.7.0 =
* New: Cloud Optimization (images, CSS, JS and fonts from the edge) and free WebP/AVIF image optimization on your own server.

= 2.6.7 =
* New: Prefetch Pages rebuilt on browser speculation rules, with a head start on phones. Fixed: slider gaps with Remove Unused CSS.

= 2.6.6 =
* Fixed: Cache for Logged-in Users now serves cached pages; fewer background prerenders.

= 2.6.5 =
* New: safely takes over page caching from another cache plugin. Fixed: Excluded URLs with Defer, wildcards in every exclusion field.

= 2.6.4 =
* Changed: a smaller, faster CSS parser for Remove Unused CSS.

= 2.6.3 =
* Fixed: Remove Unused CSS keeps modern CSS (@layer, @container and more); the before/after speed test runs by itself.

= 2.6.2 =
* Fixed: fatal error on hardened hosts (Flywheel, WP Engine); host and Cloudflare purging with page cache off.

= 2.6.1 =
* New: Cache Query String. Fixed: multilingual sites, Nginx and Apache edge cases.

= 2.6.0 =
* New: Debug Issues panel, "What to fix next" card, a setup wizard that checks your site first.

= 2.5.6 =
* Fixed: font preloading on mobile; robots.txt cached too long.

= 2.5.5 =
* New: browser-native lazy load, preconnect, optional Nginx rules. Fixed: OpenLiteSpeed pages downloading instead of displaying.

= 2.5.4 =
* Performance release: faster purges, minify, Used CSS and preload.

= 2.5.3 =
* New: Smart Images, cache for logged-in users, Cron Events tool.

= 2.5.2 =
* Fixed: Remove Unused CSS across template variants; blank very large pages.

= 2.5.1 =
* New: Redis ACL, TLS and socket support. Fixed: Elementor animations with Remove Unused CSS.

= 2.5.0 =
* New: Redis Object Cache, adaptive preload speed, per-page LCP preload.

= 2.4.2 =
* Fixed: open_basedir warnings on restricted hosts.

= 2.4.1 =
* New: per-plugin timings in Backend Analyzer; developer purge hooks.

= 2.4.0 =
* New: dashboard speed test and Backend Analyzer.

= 2.3.2 =
* Improved: editing a post clears only its pages; WooCommerce cart and checkout never cached.

= 2.3.0 =
* New: setup wizard with presets, Minify CSS and JavaScript, Safe Mode.

= 2.2.2 =
* Fixed: cached page count; cache files written safely.

= 2.2.1 =
* Fixed: HTTP 500 on some servers after writing .htaccess.

= 2.2.0 =
* New: automatic purging of host caches (Cloudways, Kinsta, WP Engine, SiteGround and more).

= 2.1.0 =
* New: separate settings tabs, Heartbeat & Cron, settings import and export.

= 2.0.3 =
* New: Heartbeat control, Cron manager, Defer JavaScript, Autoload Health.

= 2.0.2 =
* Improved: database snapshot restore.

= 2.0.1 =
* Improved: modules load only when switched on.

= 2.0.0 =
* Rewrite: page cache, Remove Unused CSS, Delay JavaScript, LCP preload and 20+ more features.

= 1.1 =
* Initial release: lazy load and image CDN.

Full release notes for 2.7.5 and older are in the [2.7.5 readme](https://plugins.svn.wordpress.org/easy-optimizer/tags/2.7.5/readme.txt).

== Upgrade Notice ==

= 2.9.4 =
Fixes the critical error under the Plugins list (2.9.3) and the error email after a speed test (2.9.2). Please update.

= 2.9.3 =
New in Easy Optimizer Pro: Try it on Speed Insights tips, and Delay JavaScript exclusions learned from visitors' script errors. Connecting Pro no longer switches on Delay JavaScript or LCP preload.

= 2.9.2 =
Security fix (CVE-2026-149745, stylesheet and script file paths, reported through Wordfence); please update. Also hardens the visitor beacon, database cleanup backups and the multisite drop-ins.

= 2.9.1 =
Smart CSS Remove now shares one render per post type (far fewer renders), plus fixes for Pro images, Smart CSS and cache clears. A Pro trial that ends now puts back the settings that connecting switched on. Deleting a post no longer empties the whole cache.

= 2.9.0 =
Security fix (CVE-2026-137005, cache preload Host header); please update. New Smart CSS renders pages in a real browser. Without Easy Optimizer Pro, original CSS files are delayed or loaded async (Remove is Pro). The trial connects the site by itself; old FluxCDN and free account keys are removed.

= 2.8.2 =
Fixes from a full audit: Used CSS no longer rebuilds over and over on large sites or runs out of memory, Delay and Defer cannot blank a very large page, image dimensions keep the image's shape, exclude lists accept wildcards, and Disconnect restores the settings Cloud switched on.

= 2.8.1 =
Faster main-image loading: the image preload now sits above the Used CSS and names the file the image really loads, only one image per device is top priority, unused animations are left out of the Used CSS, and Add Missing Image Dimensions now covers the main image and Cloud images.

= 2.8.0 =
A shorter admin layout with tabs. Delay and Defer JavaScript can run together with separate exclusion lists, plus one-click exclusions, a URL Inspector, YouTube preview images, lazy CSS backgrounds, your own CDN and WP-CLI commands. Credentials are no longer autoloaded or sent to the browser.

= 2.7.5 =
Independent Analytics counts visitors again with "Limit REST API to Logged-in Users" or Delay JavaScript turned on.

= 2.7.4 =
Bloat Removal toggles now take effect (they did nothing before). bbPress replies now clear the cached topic, forum and linked post pages. Image optimization runs several encodes at once on servers with spare CPUs, and no longer gets stuck on an image the server keeps stopping.

= 2.7.3 =
Adds Restore and Optimize for single images in the Media Library, a Stop button for image optimization, and two optional accessibility fixes (skip links, main landmark). Background checks now run only while work is queued.

= 2.7.2 =
Fixes Remove Unused CSS dropping rules on Tailwind sites, lazy-loaded <noscript> iframes, and several Cloud Optimization issues (LCP preload, edge-served fonts, the Images toggle). Used CSS is rebuilt once after updating, so expect a short regeneration period.