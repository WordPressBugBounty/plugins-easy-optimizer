=== Easy Optimizer – Speed, Cache & Core Web Vitals for PageSpeed (Unused CSS, Delay JS) ===
Contributors: easywpstuff, uzairwp
Donate link: https://paypal.me/uzairwp
Tags: speed, cache, core web vitals, pagespeed, lazy load
Requires at least: 6.4
Tested up to: 7.2
Requires PHP: 7.4
Stable tag: 2.9.2
License: GNU General Public License v2 or later
License URI: https://www.gnu.org/licenses/gpl-2.0.html

Free page speed plugin: page cache, unused CSS, delay JS, lazy load, LCP preload and WebP/AVIF for a higher PageSpeed score and Core Web Vitals.

== Description ==

Speed up your WordPress site and improve your Google PageSpeed score from a single dashboard. **Easy Optimizer** is a free, all-in-one performance optimization plugin that can replace the 3–5 separate speed plugins most sites run today — page caching, unused-CSS removal, JavaScript delay/defer, image lazy loading, LCP preloading, WebP/AVIF delivery and more — to help you pass Core Web Vitals: Largest Contentful Paint (LCP), Cumulative Layout Shift (CLS) and Interaction to Next Paint (INP). It runs on Apache, Nginx, LiteSpeed and OpenLiteSpeed, and is fully WooCommerce-aware.

One cache plugin, one dashboard, no premium upsells for core features. Prefer to keep your current cache plugin? Turn off the modules that overlap and use only the tools you want (see the FAQ).

Every toggle maps to a specific Google Lighthouse recommendation — enable it, save, and your Core Web Vitals improve immediately. Features you don't enable never touch your page load or your admin.

= Core Features =

* **Full Page Caching:** Serve static HTML with sub-millisecond TTFB, with separate mobile and desktop caches and automatic preloading that warms your homepage, menus and content in the background, and again after a full cache clear.
* **Compression & Browser Caching:** Turn on Gzip or Brotli text compression and long-lived browser-cache (Expires) headers to shrink transfer size and stop repeat visitors re-downloading the same assets — resolving Lighthouse's "Enable text compression" and "Serve static assets with an efficient cache policy".
* **Redis Object Cache:** Add a persistent object cache that keeps repeated database and option lookups in Redis, cutting MySQL load on dynamic, logged-in and WooCommerce pages. Works with Relay, PhpRedis or the bundled Predis client (no PHP extension required) and reads your host's `WP_REDIS_*` constants automatically. It defers to any object-cache drop-in already installed instead of overwriting it, never edits `wp-config.php`, and includes a one-click flush plus a live status panel (connection, memory, Redis version).
* **Remove Unused CSS:** Fix Lighthouse's "Reduce unused CSS" by serving a slim, per-page-type stylesheet, inline or as a file, while the original CSS files wait for the first interaction (Delay) or load in the background (Async) — lifting your LCP. A built-in fail-safe keeps your original styles until a valid stylesheet is generated, so pages never render unstyled.
* **Minify CSS & JavaScript:** Strip comments and whitespace from your local CSS and JS files, caching each minified file on disk so it is processed only once. Already-minified files are skipped, and relative `url()`/`@import` paths are rewritten so assets keep resolving. Works independently of Remove Unused CSS and Delay JS.
* **Delay & Defer JavaScript:** Cut Total Blocking Time and improve INP by delaying script execution until user interaction, deferring scripts natively, or both, each with its own exclusion list. Defer leaves jQuery alone by default and Delay can in one click; common analytics, ads and chat tags and your active plugins can be excluded in one click too, and a script's dependencies and inline data stay with it.
* **Smart Lazy Loading:** Defer offscreen images, iframes, videos and CSS background images (in inline styles and in your theme's and plugins' stylesheet files), show a preview image in place of YouTube players until the visitor presses play, and add missing width/height attributes to prevent layout shift (CLS).
* **Automatic LCP Preload:** Detect each page's Largest Contentful Paint image and preload it — including responsive `srcset`, `<picture>` and CSS background heroes — stored per URL so every page preloads its own correct hero for faster visual loading.
* **Image Optimization (WebP & AVIF):** Convert your images to WebP and AVIF on your own server for free, and serve the smaller file to browsers that support it, or connect the optional Easy Optimizer Pro (paid, 14-day trial) to deliver every image resized for each device. Resolves Lighthouse's "Improve image delivery".
* **Prefetch Pages:** Start loading the next page while the visitor is still deciding. Easy Optimizer writes one compact set of browser speculation rules into the top of every page, so the browser itself picks the moment — a short hover starts a lightweight prefetch, and, if you switch on prerendering, the mouse going down starts a full prerender. A small inline script also predicts the likeliest next page, such as your most-linked page or a link where a phone stops scrolling, up to four pages per visit. Cart, checkout, account, feed, admin, download and query-string URLs are never touched, and while it is on it replaces WordPress's own speculative loading so a page never carries two competing rule sets.
* **Font Optimization:** Add `font-display: swap` so text stays visible during webfont loads, with optional per-device font preloading learned from a lightweight beacon.
* **WordPress Cleanup:** 15 independent toggles to safely switch off unused WordPress core scripts and features (emojis, embeds, XML-RPC, jQuery Migrate, Dashicons, Block Library CSS and more).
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

* Render blocking requests (was: Eliminate render-blocking resources) — Remove Unused CSS, Defer JavaScript
* Reduce unused CSS — Remove Unused CSS
* Reduce unused JavaScript — Delay JavaScript Execution
* Minimize main-thread work — Delay JavaScript Execution
* Third parties — Delay JavaScript Execution, YouTube preview image
* Minify CSS / Minify JavaScript — Minify CSS, Minify JavaScript
* Improve image delivery (was: Serve images in next-gen formats / Properly size images) — Optimize images on this server (WebP/AVIF), Easy Optimizer Pro
* Layout shift culprits (was: Image elements do not have explicit width and height) — Add Missing Image Dimensions
* LCP request discovery (was: Preload Largest Contentful Paint image) — Preload LCP
* Font display (was: Ensure text remains visible during webfont load) — Force Font Display Swap
* Use efficient cache lifetimes (was: Serve static assets with an efficient cache policy) — Browser Caching
* Document request latency (was: Enable text compression / Reduce server response time) — Page Cache, Gzip / Brotli Compression
* Network dependency tree (was: Preconnect to required origins) — Preconnect, Smart Preload Fonts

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

Easy Optimizer is a genuine free alternative to paid performance plugins such as WP Rocket, FlyingPress and Perfmatters: page caching, Remove Unused CSS, Delay/Defer JavaScript, LCP preload, lazy load, Cloudflare and hosting-cache purging, database cleanup and the Backend Analyzer are all included, with no premium-locked features and no upsells. Run it as a complete all-in-one, or use just the tools you need alongside your existing setup — the only rule is to never run two of the same optimization (especially two page caches) at once.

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

The only rule is simple: don't run the same optimization twice. Every module is independent and only runs when you switch it on, so just turn off whatever overlaps with another plugin you're already using. Most importantly, never run two page caches at once — if another plugin is handling caching, leave Easy Optimizer's Page Cache off (or turn the other one off and let Easy Optimizer handle it). The same applies to features like unused CSS, delay JavaScript, or lazy load: pick one plugin to do each job.

This means you can use Easy Optimizer as a complete all-in-one replacement, or keep your current setup and use only the parts you want — for example the Backend Analyzer, Autoload Health, database cleanup, or heartbeat and cron controls — while another plugin keeps doing the caching. Either way works.

= Is Easy Optimizer a free alternative to WP Rocket, FlyingPress or Perfmatters? =
Easy Optimizer is free and open, with no premium-locked core features and no upsells: caching, Remove Unused CSS, Delay/Defer JS, LCP preload, lazy load, Cloudflare and hosting-cache purging, database cleanup and the Backend Analyzer are all included. Those paid plugins are mature and excellent; Easy Optimizer aims to give you the same core speed wins for free, and to coexist cleanly if you already run one — just don't run two of the same optimization at once.

= Something on my site looks broken — how do I find which feature caused it? =
Use the **Debug Issues** button in the top bar. Pick the page that looks wrong, tick one optimization at a time, and open the generated link — that single page load runs with the feature switched off, while your settings and your cache stay exactly as they are. Answer "did that fix it?" and Easy Optimizer tells you which feature was responsible and takes you to the exclusion field that keeps the fix permanently.

You do not need a private browsing window. Some optimizations are normally skipped while you are logged in, so the panel's links quietly render the page the way a visitor sees it. If the page is still wrong with everything switched off, the cause is your theme, another plugin or your server — and the panel says so rather than sending you round the loop again.

= Will Easy Optimizer speed up my WooCommerce store? =
Yes. Every optimization module runs on your shop, while Cart, Checkout and My Account are automatically excluded so the purchase flow is never cached or altered — including custom or translated slugs. Multi-currency stores cache a correct copy per selected currency, and you can disable WooCommerce cart fragments from Backend → WordPress Cleanup to speed up pages that don't need them.

= Does it work on Nginx, LiteSpeed and OpenLiteSpeed, or only Apache? =
All of them. On Apache it can optionally write `.htaccess` rules (after a per-server safety probe that prevents a bad rule from ever 500-ing your site); on Nginx, LiteSpeed and OpenLiteSpeed it serves cached pages through PHP. On hosts with their own server-level cache (Varnish / LiteSpeed / nginx FastCGI), preloading and on-visit caching are handled correctly.

= What's the difference between Delay JS and Defer JS — which should I use? =
Defer keeps scripts in order but runs them after HTML parsing; it is the safer choice and rarely breaks anything. Delay goes further, holding scripts until the first user interaction (scroll, tap, move) for the biggest INP and blocking-time win, at a slightly higher chance of needing exclusions. Start with Defer if you're cautious, or Delay (jQuery excluded by default) for maximum speed, and add any problem script to the exclusion list.

= Does Delay JavaScript break Google Analytics, the Facebook Pixel or ads? =
Usually not. Delayed scripts run on the first interaction, so analytics and pixels still fire for engaged visitors. If you need a tag to load immediately — for example to measure bounces or run consent logic — add it to the Delay JS exclusion list and it will load normally.

= My site looks broken after enabling Remove Unused CSS — how do I fix it? =
Add the affected stylesheet or CSS selector to the exclusion fields under Optimization → CSS and rebuild. Remove Unused CSS also learns JavaScript-generated classes (sliders, menus, tabs) automatically so their styles aren't stripped. To confirm it really is the cause, use the Debug Issues panel. To revert quickly, use Safe Mode in the top bar to return to a conservative baseline.

= How do I exclude a page from caching, or a script from Delay JS? =
Use the exclusion fields on each tab — Cache → Rules has URL and cookie exclusions for pages you never want cached, and Optimization → JavaScript lets you exclude scripts by name or URL from Delay/Defer. For a one-off test, the Debug Issues panel builds the right link for you; you can also append `?nocache`, `?nodelayjs`, `?norucss` or `?nooptimize` to any front-end URL by hand to disable that feature for that single request.

= Does it minify and combine CSS and JavaScript? =
It minifies your local CSS and JS (caching each file on disk and processing it once). It does not force-combine files into one — under HTTP/2 and HTTP/3 that usually no longer helps and can hurt caching — so Easy Optimizer focuses on minification, delay/defer and removing unused CSS instead.

= Do I need a CDN to use Easy Optimizer? =
No. Every core feature works without a CDN, including WebP and AVIF conversion on your own server. Easy Optimizer Pro can optionally deliver images resized for each device, and you can connect Cloudflare for edge-cache purging, but neither is required.

= Will it slow down my wp-admin dashboard? =
No. Optimization features run on your front end, and modules you don't enable are never loaded, so your admin stays responsive. The Backend Analyzer's profiling is on-demand and never runs for real visitors.

= What's the best starting configuration to improve my PageSpeed / Core Web Vitals score? =
Enable Page Cache, Remove Unused CSS, Delay or Defer JavaScript, Lazy Load, LCP Preload and Font Display Swap, then turn on the accessibility and SEO toggles relevant to your site. Save and re-run the built-in speed test to compare before and after. The dashboard's "What to fix next" card then lists what is still worth changing, ranked by impact, so you don't have to guess. If you used the setup wizard, the Balanced preset already enables most of these.

= How do I fix "Render blocking requests" in WordPress? =
Turn on Remove Unused CSS (Optimization → CSS) so each page gets only the styles it uses, and Defer JavaScript (Optimization → JavaScript) so scripts stop holding up the first paint. Force Font Display Swap (Media → Fonts) keeps text visible while web fonts load. Re-run the speed test on the Dashboard to see the change.

= How do I fix "LCP request discovery" in WordPress? =
Turn on Preload LCP (Media → Preload LCP). Easy Optimizer measures each page's main image, including `srcset`, `<picture>` and CSS background heroes, then preloads it with high priority and makes sure it is never lazy-loaded.

= How do I fix "Improve image delivery" in WordPress? =
Turn on "Optimize images on this server" (Media → Images) to convert your images to WebP and AVIF for free; browsers that support them get the smaller file. To deliver every image resized for each device, connect Easy Optimizer Pro (optional, paid). Add Missing Image Dimensions (Media → Lazy Load) also stops images from moving the layout as they load.

= How do I fix "Use efficient cache lifetimes" in WordPress? =
Turn on Browser Caching (Cache → Page Cache). On Apache and LiteSpeed it adds long-lived cache headers for images, CSS, JavaScript and fonts, so repeat visitors don't download them again. On Nginx these headers come from your server configuration, so ask your host to add them.

= How do I fix "Document request latency" or a slow TTFB? =
Turn on Page Cache so visitors get a ready-made copy instead of WordPress building the page, and Gzip / Brotli Compression (Cache → Page Cache, Apache and LiteSpeed) to shrink it. For pages that can't be cached, such as logged-in or cart pages, Object Cache (Backend → Object Cache) cuts database time, and the Backend Analyzer (Diagnostics) shows which plugin or theme is slow.

= How do I fix "Network dependency tree" in WordPress? =
Turn on Preconnect (Cache → Page Cache) so the browser connects early to the other sites your page loads files from, and Smart Preload Fonts (Media → Fonts) so each page's fonts start downloading before the CSS that asks for them. Remove Unused CSS also takes stylesheets out of the critical path.

= How do I fix "Layout shift culprits" (CLS) in WordPress? =
Turn on Add Missing Image Dimensions (Media → Lazy Load) so images reserve their space before they load, and Force Font Display Swap (Media → Fonts). Shifts caused by ads, cookie banners or content added by other scripts come from those scripts and have to be fixed there.

= How do I fix "Reduce unused JavaScript" and "Minimize main-thread work"? =
Turn on Delay JavaScript Execution (Optimization → JavaScript). Scripts wait until the visitor scrolls, taps or moves the mouse, so they no longer run while the page loads. For the safest start, turn on "Delay external scripts only", and use One-click exclusions for any script that must run straight away.

= Can Easy Optimizer fix "Forced reflow" or "Legacy JavaScript"? =
Not directly. Both come from the code of your theme or another plugin: forced reflow when a script reads the layout while changing it, legacy JavaScript when a file is built for old browsers. If that script isn't needed while the page loads, Delay JavaScript Execution keeps it out of the way; otherwise ask its author for an updated version.

= Why does my Core Web Vitals assessment fail when my PageSpeed score is green? =
The Core Web Vitals assessment at the top of PageSpeed Insights uses real visits from the last 28 days (Chrome UX Report), while the score below it comes from one lab test. After you change settings, the score moves straight away, but the assessment takes up to 28 days to catch up. Sites with little traffic may show no assessment at all.

= Which preset and preload speed should I use for my hosting? =
As a rule of thumb — shared hosting: the Safe wizard preset with the Gentle preload speed; most sites and managed hosting: Balanced; VPS or high-performance managed hosting: Maximum with the Turbo (or Balanced) preload speed. Preload also auto-tunes to your server's real capacity and backs off automatically if it detects errors or rate-limiting, so you can't overload your host.

= Do I need Redis, and does it work without the PHP extension? =
The Object Cache module needs a running Redis server (many shared hosts ship the PhpRedis extension but no server — if the status panel shows "not connected", leave Object Cache off). You do not need a Redis PHP extension, though: the pure-PHP Predis client is bundled, so the object cache works without PhpRedis or Relay. Enter your host, port and password in the settings, or define `WP_REDIS_*` constants in `wp-config.php` and they'll be used automatically. Easy Optimizer never edits `wp-config.php`, and if another object-cache plugin is active it defers to it rather than overwriting its drop-in.

= What do "Pages cached" and "URLs in waiting" actually count? =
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
The usage analytics are opt-in and off by default. When enabled they send only technical, non-personal data (plugin/WordPress/PHP versions, server and host type, whether WooCommerce is active, which Easy Optimizer settings are on, error codes, and your site URL) — never your email, visitor IPs, user data or page content. With analytics left off, nothing is sent anywhere. Real-visitor tracking in Speed Insights (Easy Optimizer Pro) is also off until you switch it on; it uses no cookies, keeps no IP addresses and skips logged-in users. See the Privacy and External Services sections for the full list.

= What is Speed Insights? =
A page under Easy Optimizer that keeps your PageSpeed results. Free sites see their latest test and what to fix next. With Easy Optimizer Pro, your home page and up to 4 more pages are tested on phone and desktop every week (the home page daily if you like), the history is kept for 12 months, and you get an email when the phone score drops, with the plugin or theme update that came just before it. Pro can also measure real visitors (optional), and a Speed column in Posts, Pages and Products tests any page in one click.

= How do I completely uninstall Easy Optimizer and remove all of its data? =
On the Settings tab, turn on "Delete all plugin data on uninstall" before deleting the plugin. With it on, removing the plugin cleans up its options, cache files, drop-ins and snapshots; with it off, your settings are preserved in case you reinstall.

= Is there a developer API for clearing the cache? =
Yes. You can trigger purges from your own code with these action hooks:

`do_action( 'easyopt_purge_all' );` — clear the entire page cache.
`do_action( 'easyopt_purge_url', 'https://example.com/some-page/' );` — clear one URL.
`do_action( 'easyopt_purge_url_type', 'home' );` — clear a key page type (home, front or posts page).

`do_action( 'easyopt_purge_url', get_permalink( $post_id ) );` is the call to use from a plugin that shows content on a page other than its own, for example forum replies embedded in a post. It also clears that URL in Cloudflare and in your host's cache when those are connected.

The plugin also fires events you can listen to: `easyopt_cache_cleared_all`, `easyopt_cache_cleared_url` (passes the URL) and `easyopt_page_cached`. For Cloudflare, `EasyOpt_Cloudflare::purge_url( $url )` and `EasyOpt_Cloudflare::purge_all()` are available when the integration is connected.

== External Services ==

Each service below is optional and used only for the feature noted.

* Easy Optimizer Pro (optional, paid, 14-day trial) — while connected, the public addresses of your images, CSS, JavaScript and font files are rewritten to cdn.fluxpress.io, which fetches them from your site, converts and resizes images, and serves them from a global network (hosted on bunny.net). The plugin contacts fluxpress.io with your license key and site URL on connect and about hourly, and during a trial with your mobile PageSpeed score before and after Pro. When you press Disconnect, the reason you pick, if any, is sent with it. Originals are never uploaded. [Terms & Privacy](https://fluxpress.io/privacy)
* Easy Optimizer Pro Smart CSS (optional, Pro) — the plugin sends fluxpress.io the public address of each page to optimize. FluxPress opens the page in a browser (hosted on bunny.net) as a logged-out visitor, scrolls and clicks it, and returns which CSS rules, fonts and characters the page uses. [Terms & Privacy](https://fluxpress.io/privacy)
* Freemius checkout (optional) — pressing Try Pro free or Buy loads the Freemius checkout from checkout.freemius.com, where the trial or purchase is made. After a trial starts, the plugin sends fluxpress.io the Freemius user ID, license ID and email from the checkout, with your site URL, so the site connects itself. [Terms](https://freemius.com/terms/) · [Privacy](https://freemius.com/privacy/)
* FluxPress PageSpeed proxy — the default speed test; sends the public address of the page being tested (the home page, or a page from the Speed column) so no Google API key is needed. [Terms & Privacy](https://fluxpress.io/privacy)
* Google PageSpeed Insights — if you use your own API key, the public address of the page being tested is sent to Google. [Terms](https://developers.google.com/terms) · [Privacy](https://policies.google.com/privacy)
* Cloudflare API — if connected, purges your edge cache when the page cache clears; sends only the URLs and zone ID. [Terms](https://www.cloudflare.com/website-terms/) · [Privacy](https://www.cloudflare.com/privacypolicy/)
* FluxPress usage analytics — opt-in, off by default; non-personal data only (versions, host, settings in use, error codes, when Safe Mode is used and which preset it replaced, your Debug Issues answer, your reason when you deactivate or disconnect Pro and give one, site URL). [Terms & Privacy](https://fluxpress.io/privacy)
* Easy Optimizer Pro Speed Insights (optional, Pro) — while Pro is connected, the plugin sends fluxpress.io the public addresses of the pages you chose to test, your alert settings and alert email, and a list of changes on the site (plugins and themes activated, deactivated or updated, WordPress updates, Easy Optimizer settings changed), about hourly and two minutes after a change. FluxPress tests those pages with Google PageSpeed Insights and emails you when a score drops. Testing a page from the posts list without Pro uses the FluxPress PageSpeed proxy above. [Terms & Privacy](https://fluxpress.io/privacy)
* Easy Optimizer real-visitor tracking (optional, Pro, off by default) — when you switch it on, 1 in 4 page views by visitors who are not logged in load a small script that sends the page's path (without the query string), phone or desktop, and its loading, responsiveness and stability times to the FluxPress collector (hosted on bunny.net). The visitor's country is read from the request at the network edge; the IP address is not stored. No cookies or browser storage are used. [Terms & Privacy](https://fluxpress.io/privacy)

== Privacy ==
 
Easy Optimizer's usage analytics are opt-in and disabled by default. When enabled, it sends the data listed under External Services over an encrypted connection. It never collects your email address, IP address, user data, or site content.

Real-visitor tracking (Speed Insights, Easy Optimizer Pro) is off by default. While it is on, it measures about 1 in 4 page views by visitors who are not logged in, as described under External Services. Timings are kept only as totals: page by page for 90 days and for the whole site for 12 months. Switching it on adds suggested text for your privacy policy to Settings › Privacy.

The real-visitor script includes Google's web-vitals library (version 6.2.3, Apache License 2.0; the license is in `assets/vendor-licenses/`).

== Screenshots ==

1. Dashboard — your PageSpeed score before and after Easy Optimizer on mobile and desktop, with LCP, CLS and TBT, plus cache statistics, what to fix next and quick actions to preload or clear the cache.
2. Cache settings — page cache with serving mode (PHP or .htaccess), cache lifetime, separate mobile cache, cache for logged-in users, browser caching, Gzip/Brotli and preconnect; warm-up and exclusion rules have their own tabs.
3. JavaScript optimization — Minify, Delay (all scripts or external scripts only) and Defer, each with its own exclusions, plus one-click exclusions for analytics, ads, chat and your plugins.
4. CSS optimization — Used CSS inline or as a file, and how the original CSS loads: Delay, Async, or Remove and Critical CSS with Smart CSS (Pro); selector and stylesheet exclusions.
5. Lazy load — toggle images, iframes and videos independently; add missing dimensions; exclude first N images; class and URL exclusion.
6. LCP preload — automatic detection with zero configuration; URL exclusion for edge cases.
7. Prefetch pages — eagerness selection, prerender toggle, URL and CSS selector exclusions.
8. Font optimization — Force font-display: swap, Smart Preload Fonts for the fonts at the top of each page, and Smart Lazy Load Fonts for the rest.
9. WordPress Cleanup — 14 independent toggles for emojis, embeds, jQuery Migrate, Dashicons, Block Library CSS, cart fragments, RSD/WLW, shortlinks, self-pingbacks, RSS, XML-RPC, version meta, App Passwords and REST API.
10. Cloudflare & CDN — Cloudflare API token, zone ID and purge strategy with Test Connection and Purge buttons, your own CDN, and the Easy Optimizer CDN (Pro).
11. Database cleanup — task toggles with item counts, scheduled cleanup, snapshot and restore, chunked processing.
12. Autoload health — total autoload size, per-option size breakdown, one-click autoload disable/enable with core option protection.
13. Heartbeat & Cron — heartbeat location and frequency control, WP-Cron throttle, cron event viewer with manual run and delete.
14. Lighthouse Fixes — ten accessibility and two SEO toggles, each named after the Lighthouse audit it fixes.

== Changelog ==

= 2.9.2 =
* Security: Remove Unused CSS, Minify, font loading and lazy load read a stylesheet, script or image named in a page only when it is a file of that type inside the site's own folders. A crafted link in post content could make them copy another file into the cache folder (CVE-2026-149745, reported through Wordfence). Used CSS is rebuilt once on update, and minified copies that only the old behaviour could have written are deleted.
* Security: the visitor beacon (LCP preload, classes, fonts) now needs the page's own signed token. Images on other hosts are no longer preloaded from a report, a report can't clear a page's cache more than once every 15 minutes, and font and class reports add to what was measured instead of replacing it.
* Security: database cleanup backups and the 1.7.0 settings backup have unguessable file names on every web server, and older ones are renamed on update. Restore writes only into this site's own tables.
* Security: on multisite, only a network administrator can change the Redis object cache or install and remove the page cache drop-in, which every site shares. Each site keeps its own page cache settings.
* Security: Optimize tables no longer touches other sites' tables on a network, or tables whose names only look like this site's.
* Security: the page test, the URL inspector and the PHP profiler accept only this site's own address and port.
* Security: where pages are cached per currency or language cookie, an unusually long cookie value is no longer cached, and a page keeps at most 50 such copies.
* Fixed: Speed Insights always shows the numbers it receives as numbers.

= 2.9.1 =
* New: Smart CSS Remove renders one page per post type, like Critical CSS, with "One render per post type" on (the default): all posts share one render, all products another, all categories another, plus up to three more per type when a page shows markup the first render didn't. A store with 2,000 products needs a handful of renders a month instead of 2,000. Pages still get one render each. Turn it off to render every post and product on its own.
* Fixed: with Easy Optimizer Pro images on, an inline background written as a shorthand (`background: #000 url(…) center / cover`) lost both its image and its color, and a gradient before the image was dropped. Only the image address changes now.
* Fixed: every full cache clear deleted what visitors' browsers had reported (classes that scripts add, fonts on the first screen), so menus, sliders and popups could lose their styling until visitors reported them again. They are kept now.
* Fixed: with Smart CSS set to Remove, markup added after a page was rendered (a sale badge, an out-of-stock notice, a Customizer change) had no styles until the next render. Its rules now come from the page's own markup, and the page is rendered again.
* Fixed: saving a page or product deleted its Smart CSS render, so a bulk edit could use up the month's renders and leave the pages after that without Smart CSS. The render is now kept until the new one is back, and revisions, autosaves and post types nobody can view no longer count.
* Fixed: a plugin or theme update made every page render again, and count toward the month, even when only file dates had changed. A page now renders again only when its CSS has rules the render hasn't seen.
* Fixed: Smart CSS sent more requests than the service accepts in an hour, and past that, pages were marked failed for a day. It now waits 15 minutes instead. Two checks running at once could also send the same page twice, and a page asked for during a check could be forgotten.
* Fixed: a render that came back with no CSS was asked for again, and counted, on every cache cycle. It now counts as a failed render, and the page uses Delay for a day.
* New: the Smart CSS line on the CSS tab shows how many pages couldn't be rendered, and why.
* Fixed: Disconnect kept the Smart CSS renders, so reconnecting months later built pages from old renders.
* Changed: when an Easy Optimizer Pro trial ends unpaid, the settings that connecting switched on (Delay JavaScript with jQuery, Remove Unused CSS…) go back to what they were, as Disconnect does, unless you changed them since.
* Fixed: a site whose address is no longer on its Pro account, or whose account is gone, kept printing CDN addresses that the CDN refuses.
* Fixed: a Pro trial is checked a minute after it ends, not up to an hour later.
* Fixed: when the CDN check went back and forth, each change emptied the page cache, and a store's preload started over every 30 to 45 minutes. The CDN now comes back after two good checks in a row, and these changes empty the cache at most once every six hours.
* Fixed: deleting one post or product emptied the whole page cache and stopped the preload. Only that page and the pages that list it are cleared now. The `easyopt_clear_all_on_post_delete` filter brings back the full clear.
* Fixed: while you edited page builder templates, the cache was emptied once a minute. It is now emptied once, a minute after the last save.
* Fixed: the first visitor to an uncached page could wait about a second more while the preload started. The preload now starts after the page is sent, or within a minute. Same for image uploads.
* Fixed: with WPML or Polylang set to show the language in the address or domain, the language cookies turned off fast serving through .htaccess, and the preload cached a copy that cookie visitors never got.
* Fixed: with WPML or Polylang, all languages shared one Used CSS for the front page and blog page, so one language could miss another's rules, right-to-left ones included. Each language has its own now.
* Fixed: on sites installed in a subfolder, fonts and files served from the CDN had the folder twice in their address and failed to load.
* Fixed: Easy Optimizer Pro images gave a srcset to images that a lazy-load script loads later, so the browser loaded them at once, at full width.
* Fixed: with a low memory limit, a stylesheet too big to process was put whole into the head of every page. It now loads as a normal stylesheet.
* Fixed: with Delay JavaScript on, the image preloaded as the page's largest element (LCP) could be one that only appears once scripts run, after a mouse move or after the page has loaded, such as a slider image. PageSpeed never sees those, so the real largest element, often the logo, was left slow. Only what shows before held-back scripts and stylesheets run counts now.
* Fixed: a largest element under 10,000 square pixels, such as a header logo, was never recorded, so the page stayed unmeasured and the measuring script loaded on every visit.
* Changed: after this update every page measures its largest element again, once, and the page cache is emptied once so pages get the new preloads.
* Changed: after this update every page's Used CSS is rebuilt once. Smart CSS keeps the renders it already has, so this uses none of your monthly pages.
* Changed: sites on Smart CSS Remove that had "One CSS per post type" turned off get "One render per post type" turned on, once, with this update. It is the same setting, so local Used CSS shares per post type too. Turn it off again under CSS → Optimize CSS Delivery if every post needs its own render.
* Fixed: PageSpeed's "Unused preconnect" and "More than 4 preconnect connections". Preconnects are now added only for hosts the page loads from while it first renders, not for scripts Delay JavaScript holds back, video placeholders, lazy images or lazy iframes, and the page gets at most 4 in all, its theme's own included (the `easyopt_preconnect_max` filter now counts those too). The Delay JavaScript loader no longer adds any.
* Fixed: clearing Used CSS emptied every plugin's transients on sites with Redis or Memcached.
* Fixed: while the speed service was slow, the dashboard's Speed Insights card could tie up several PHP workers.
* Changed: real-visitor tracking (Pro) now waits for statistics consent when a cookie banner that uses the WP Consent API is active, and skips search result pages.
* Fixed: real-visitor tracking emptied the page cache when its collector address changed or when it was switched off. Only switching it on does that now.
* Fixed: on hosts with WP-Cron turned off, Easy Optimizer pages ran the Pro status check every 10 minutes and could take up to 10 seconds to open.
* Fixed: "Test speed" on many posts waited 15 seconds for each one while the speed service was down. It now stops at the first failure. A free test whose request died no longer shows "Testing" forever.
* Changed: the Speed column is narrower, so titles keep their room next to SEO plugins' columns. Scores stay on one line, and the actions are small icon buttons, with their names shown on hover and read out by screen readers. "Tests left today" shows once, above the list.
* Changed: the Speed column starts hidden on Posts, where most rows would be empty. Turn it on in Screen Options. Pages and Products still show it, and a choice you already saved in Screen Options is kept.
* Changed: the Speed Insights script and styles are minified (about 107 KB down to 82 KB).
* Fixed: with Easy Optimizer Pro images on, an image printed without a width (often the logo) was offered at sizes up to 2560 px even when the file is smaller, so one small file had up to five CDN addresses, each loaded separately. Easy Optimizer now reads the file's real width first: a logo smaller than 480 px gets one address, and larger images stop at their own width.
* Fixed: the Smart CSS list kept failed pages forever and was rewritten in full for each new page. Failed pages are dropped after a day and don't count toward the 3,000-page limit.
* Fixed: one network error marked your own PageSpeed API key as invalid until you changed it.
* Fixed: speed tests with your own API key ignored `WP_HTTP_BLOCK_EXTERNAL`, proxy settings and HTTP filters.
* Fixed: "Optimize" on a large Media Library could time out. Images are now queued 200 at a time.
* Fixed: on WooCommerce themes that print the mini cart without cart fragments, a shopper's cart could be saved into the cached page. Pages built for a shopper with items in the cart are no longer cached.
* Fixed: an optimization step that failed on a page was dropped without a trace. The last 20 are kept, with the page, for support.
* Fixed: starting the free trial could run past a 60-second proxy limit and show an error although the trial had started. Connecting is now its own request.
* Fixed: on large stores the dashboard counted every cache file once a minute. The count now stops after 2 seconds.
* New: Disconnect in the Pro panels asks why you are leaving (optional, one click to skip).
* New: when Pro connects, the service checks that the site really runs Easy Optimizer before it counts the trial for that address, so a stranger can't use up your site's free trial.
* Fixed: the deactivation reason was lost on slow hosts, and bulk Deactivate never asked for one. The reason now travels with the deactivation itself.
* Fixed: with usage data on, uninstall reports carried no plugin version, and errors were never reported. Error codes are now sent once a day per code, in the background, never with paths or page content.
* Changed: usage data (opt-in only) now includes whether the main 2.9 features are on, the Smart CSS and Used CSS modes, which preset Safe Mode replaced, and the answer to Debug Issues' "Did that fix the problem?". The readme lists exactly what is sent.

= 2.9.0 =
* New: Speed Insights, a new page under Easy Optimizer. It shows your latest PageSpeed result, what makes up the score and what to fix next. With Easy Optimizer Pro, your home page and up to 4 more pages are tested on phone and desktop every week, with 12 months of history on a chart that marks plugin and theme updates and your own settings changes.
* New: Speed Insights alerts, written as sentences you can edit: an email when the phone score drops by 5, 8 or 12 points (confirmed by a re-test first, with the change that came just before it), a test an hour or three after a plugin or theme updates, and a monthly summary.
* New: Speed column in Posts, Pages and Products (administrators only, can be hidden in Screen Options) with a "Test speed" bulk action. Test any page in one click; with paid Pro, add it to the weekly tests.
* New: real-visitor tracking (Easy Optimizer Pro, off by default). How fast pages load, respond and stay still for the people who actually visit, by page, country and phone or desktop, and whether you pass Core Web Vitals. No cookies, no IP addresses kept, nothing from logged-in users.
* New: the dashboard's PageSpeed card shows the latest Speed Insights result in one line, or the drop when there is one.
* Security: a request with a forged Host header could make the cache preload fetch a page from another server and save it in the cache folder (CVE-2026-137005, reported through Wordfence). The preload, the page cache and minified file addresses now accept only this site's own hosts. Cache folders written for other hosts are deleted on update.
* Security: preload signatures change with every update, so a signature seen on an older version no longer works.
* Security: the debug log file has an unguessable name and its folder can't be listed, on any web server. The old `debug.log` is moved into it on update.
* Security: a page is not cached when it repeats a Host header that isn't this site's, so a theme or plugin that prints that header can't plant it for other visitors.
* Changed: an extra domain that serves the same single site (one per language, for example) is no longer mixed into the main domain's cache. Its pages are not cached until the domain is added with the `easyopt_cache_known_hosts` filter. Multisite domains are recognised automatically.
* Changed: Cloud Optimization is now called Easy Optimizer Pro. Its tab was redesigned: one card for where your account stands, then what Pro measured on your site, then each feature with what the free plugin does and what Pro adds.
* Changed: the bar above each tab now follows your Pro account (trial days left, active, ended) and is not shown on sites that never connected. The "Unlock the edge" card on the dashboard is gone.
* New: when a speed test leaves mobile under 90, the result shows one Pro suggestion, with "Not now" to hide it for 30 days. It never shows next to the review request.
* New: Smart CSS. With Easy Optimizer Pro, each page is opened in a real browser, scrolled to the bottom and clicked, so the CSS that menus, sliders and popups add is found too. Choose Remove (only the used CSS loads; the original CSS files are removed) or Critical CSS (the first screen's CSS loads first; the original files load in the background). A trial renders up to 100 pages a month and a plan up to 1,000 per site; pages past that use the server version.
* New: when the trial starts, your mobile PageSpeed score is measured before Easy Optimizer Pro switches on, so the before and after scores compare like with like.
* New: the trial emails quote your site's own mobile score before and after Easy Optimizer Pro. The plugin sends those two numbers with its regular Cloud usage check, and nothing else about your pages.
* New: start the free Easy Optimizer Pro trial and the site connects itself. You no longer copy the license key out of the trial email; the paste box stays for when that can't work.
* New: a site gets one free trial. A second trial for the same site, under a new email address, is refused; choose a plan to keep Easy Optimizer Pro on.
* New: with usage sharing on, the trial steps are counted too: Cloud page seen, Try It Free pressed, trial started and plan bought. Nothing is sent without your opt-in.
* Fixed: "Regenerate Elementor CSS" stopped with an error when Elementor background images and image optimization were both on.
* Fixed: Used CSS was not rebuilt when Easy Optimizer Pro was connected or its address changed, so it could keep image addresses from before.
* Fixed: on WordPress.com, the page cache stopped WordPress.com's own cache from keeping pages, so every visit rebuilt the page. There, Easy Optimizer now optimizes each page and WordPress.com caches the optimized copy.
* Fixed: on servers that answer the warm-up's one-byte request, three pages that simply weren't cached could pause on-visit optimization for every visitor for up to 12 hours. A page now counts as blank only if it comes back empty twice in full, and the Page Cache tab shows when on-visit optimization is paused.
* Fixed: images uploaded in the block editor were not optimized automatically, and on WordPress 7.2 neither were Media Library uploads in Chrome and Edge, which now make the image sizes in the browser. They are now optimized once WordPress has saved every size. Block editor uploads processed on the server (Firefox, Safari) also follow your image quality and size settings now.
* Fixed: PHP 8.5 deprecation notices for `imagedestroy()` and `curl_close()`, and PHP 8.4 notices from the bundled Predis Redis client (updated to 2.4.0).
* Fixed: with a currency or language switcher that uses a cookie (CURCY, WooCommerce Multilingual, Aelia, WOOCS, Polylang), the page cache could save one currency's prices into the page every visitor gets, so a few hours after a clear shoppers saw the wrong currency. Each currency now has its own cached copy, a browser that switches currency no longer keeps the old page, and these pages are no longer stored by a CDN.
* Fixed: a full cache clear deleted the Redis connection settings, so the object cache went back to the defaults (no password, `easyopt_` prefix) and said Redis needs a password. Clearing the cache now keeps them, and if the file goes missing it is rewritten from your saved settings.
* Fixed: while Redis was down, transients and locks were lost after every request. They are now kept in the database until Redis is back.
* New: Lazy Load CSS Background Images now also covers background images in your theme's and plugins' stylesheet files. Easy Optimizer serves a copy of each file with its backgrounds deferred; the original file is never changed.
* New: "Longer-lasting visitor nonces" (Cache tab, off by default) keeps nonce-protected buttons, such as Add to wishlist, working on older cached pages. Only affects logged-out visitors.
* New: Re-render Used CSS (Smart CSS) renders every page again; switching theme does the same.
* New: when Easy Optimizer switched a feature off because another plugin already did that job, and that plugin no longer does, the Compatibility card says so with a "Turn it back on" button.
* New: Easy Optimizer Pro and trial sites can run 10 speed tests a day per site.
* Changed: the CSS tab sets how the original CSS loads with four cards: Delay, Async, Remove and Critical CSS (the last two with Smart CSS). The JavaScript tab runs Minify, Delay and Defer in that order, and Defer has its own Exclude jQuery, file and page lists. Iframes and videos have their own lazy load exclude list.
* Changed: on new installs, Delay JavaScript no longer keeps jQuery out by default (Defer still does). Updated sites keep their setting.
* Changed: Defer JavaScript skips pages that are never cached (cart, checkout and your Never Cache URLs), and its Exclude jQuery keeps only jQuery and jQuery Migrate; other jQuery plugins are deferred.
* Changed: on a Pro site, the dashboard speed card runs and shows the same tests as Speed Insights, with one daily count, and shows Total Blocking Time.
* Changed: Smart CSS in Remove mode also folds the page's inline styles into the Used CSS and drops fonts and font subsets the page never shows. Critical CSS is always inline, with a fallback for browsers without JavaScript. Clear Used CSS now clears the page cache too.
* Changed: a WooCommerce stock quantity change clears only the product page. A product going in or out of stock, or a sale starting or ending, still clears its listings.
* Changed: a new setup wizard, and a redesigned Easy Optimizer Pro window with the price, guarantee and plans on one screen.
* Fixed: icon fonts showed as garbled characters behind some firewalls and caches (Sucuri, LiteSpeed), because the Used CSS pushed the page's character set too far down. The character set now always comes first.
* Fixed: a Google Fonts stylesheet written as `//fonts.googleapis.com` stayed render-blocking with Remove.
* Fixed: Font Display Swap could be missing from Used CSS served as a file, so icon fonts still blocked text.
* Fixed: with a CDN, the preload for a background-image hero named your site's address instead of the CDN address the CSS loads, and another image the theme marked top priority kept that priority.
* Fixed: Delay JavaScript added a second preconnect for a host the page already preconnected to.
* Fixed: with WordPress Cleanup › Emojis on, emoji in wp-admin showed as broken images.
* Removed: the FluxCDN image service from Easy Optimizer 2.5 (every licence for it has ended), with its settings, connection screen and notices. Its stored keys are deleted on update. Image delivery is Easy Optimizer Pro only.
* Removed: connecting with the old free account key (starts with `fpfree_`). Easy Optimizer Pro connects with a license key, from a trial or a purchase. A site still connected with an account key goes back to its own images; connect a license key to continue.

= 2.8.2 =
* Fixed: Remove Unused CSS rebuilt the Used CSS for a whole post type again and again on sites where every post carries its own class or id, such as `post-123`. A class or id that no stylesheet mentions no longer starts a rebuild.
* Fixed: building Used CSS could run out of memory on a page with a very large inline script or JSON block.
* Fixed: a Used CSS rebuild cleared the CDN or server cache even when the rebuilt CSS was the same as before, and 404 and search pages were built during the visitor's request.
* Fixed: Used CSS could be added twice to one page, picked up stylesheets inside `<noscript>`, removed a stylesheet it had not been able to read, and missed `</BODY>` written in capitals.
* Fixed: Delay and Defer JavaScript returned an empty page when a very large page went over PHP's regex limit. The page is now left as it was, and the Debug Log says so.
* Fixed: Delay, Defer and Minify missed scripts written without quotes around `type` or `src`, and changed code inside `<template>` tags.
* Fixed: with a custom CDN address, Delay external scripts only treated your own scripts on the CDN as external.
* Fixed: Minify did not replace stylesheet and script addresses containing `&#038;`, and with Defer on it could merge scripts Defer leaves alone.
* Fixed: Add Missing Image Dimensions gave an image the file's size when the tag already had one side set, which stretched it. It now works out the missing side from the file's shape.
* Fixed: lazy loading of inline background images dropped the other layers of a background with more than one image or a gradient, and lazy loaded the first background on the page even with Exclude First set.
* Fixed: lazy loading and image dimensions did not find the file for addresses with a query string, a different scheme or encoded characters, and changed images inside `<template>` tags.
* Fixed: Excluded URLs lost encoded characters on save (`/caf%C3%A9/` became `/caf/`) and did not match a full address pasted with the domain.
* Fixed: Cache Lifetime did not expire pages for logged-out visitors in .htaccess mode, because the web server serves those pages without PHP and nothing checked their age. Expired pages are now removed in the background every 5 to 60 minutes (a twelfth of the lifetime), in every serving mode. This runs on WP-Cron, so a real server cron keeps it on time on sites with little logged-in traffic.
* Fixed: when a WooCommerce scheduled sale started or ended, cached pages kept the old price until the cache was cleared, because WooCommerce changes the price without a normal product save. The product page, shop page, its categories and the home page are now cleared when a sale starts or ends.
* Fixed: with Cache Query String, one page could collect an unlimited number of cached copies. A page now keeps at most 50; further values are served without caching.
* Fixed: pages cached while Cloud Optimization was active kept CDN addresses after it stopped (trial ended or allowance used up), and the other way round. The page cache is now cleared when that changes.
* Fixed: Disconnect left on the settings that connecting to Cloud Optimization had switched on. It now puts each one back the way it was, unless you changed it since.
* Improved: exclude lists for Delay, Defer and Minify accept `*` as a wildcard, and WP Rocket's `(.*)`. Lazy Load and Missing Dimensions lists accept `.class`, `#id` and `*`, and match background images by address.
* Improved: the Cloud tab lists the settings that connecting switched on, and shows your PageSpeed score from before connecting next to one measured about 30 minutes after.
* Improved: less work on admin page loads (the lazy load and font conflict checks only run where their notice can show), no Redis reconnect attempt on every request while the server is down, and WooCommerce stock changes no longer look up pages to purge while the page cache is off.

= 2.8.1 =
* Fixed: with Remove Unused CSS on, the preload for the main image was placed after the Used CSS, so the browser could not start loading that image until it had read all of the CSS. The image preload now comes first, then the Used CSS, then the font preloads.
* Fixed: the Used CSS kept every animation (@keyframes) of an animation library, even on a page that uses one or two. Animations that neither the kept CSS nor the page refers to are now left out. On Elementor pages this can remove a third of the inline CSS. Clear Used CSS once to rebuild it.
* Fixed: the preload for the main image could name a different file than the image itself loads, for example the original file when the image is served from the CDN, so the image was downloaded twice. The preload now copies the address and sizes from the image tag.
* Fixed: when the main image differs between phones and desktops, both were marked as top priority on every device, along with the first large image WordPress marks itself (often the logo). Only the main image of the device the page is built for is top priority now; the others still load straight away, at normal priority.
* Fixed: Add Missing Image Dimensions skipped the images that shift the page most. It left out the main image (any image marked top priority or eager), every image served through Cloud Optimization, and images that have a srcset but an empty src. All three now get their width and height.

= 2.8.0 =
* Changed: a new admin layout. The sidebar is shorter: Dashboard, then Speed (Cache, Optimization, Media, Cloudflare & CDN), Server (Backend), Tools (Lighthouse Fixes, Diagnostics), Cloud Optimization and Settings. Each section's pages are tabs across the top, settings are grouped into cards, every main on/off switch is the same size, and every exclude list opens in a popup. Nothing was removed and your settings are unchanged. Bloat Removal is now WordPress Cleanup, under Backend, and Autoload Health has its own tab there.
* Fixed: on sites using plain permalinks, the URL Inspector, the Debug Issues page check, Backend Analyzer's per-page results and the Compatibility refresh failed with a "No route" error.
* Fixed: the dashboard speed test could stay on "Testing your site… 0/4 done" forever, with no way to run it again, if its background request was stopped before it finished, for example by a host time limit. After 10 minutes it now says what happened and the Run button comes back. It won't restart by itself after that, and it tries again if it was only held up by another run.
* New: Delay JavaScript and Defer JavaScript can now be on together, each with its own exclusion list. Before, Defer was a mode of Delay and they shared one list. Existing settings carry over unchanged: a site that deferred keeps deferring, with the same exclusions.
* New: "Delay external scripts only" in One-click exclusions under Delay JavaScript Execution, off by default. Your site's own scripts and jQuery run as normal, while analytics, ads and chat scripts wait for the first interaction. Much less likely to break anything, but scores improve less.
* New: one-click Delay JavaScript exclusions. Tick an analytics, ads or chat tag, or an active plugin or theme, to keep its scripts running on page load. Nothing is ticked for you. Entries survive Minify JavaScript renaming files.
* Improved: Delay JavaScript keeps what an excluded script needs with it: its WordPress dependencies and its inline data (`-js-extra`, `-js-before`, `-js-after`) run straight away too.
* Changed: Defer JavaScript now defers every script file except the ones you exclude, jQuery (while Exclude jQuery is on) and a built-in list of scripts known to break when deferred. Inline code that uses jQuery waits until the page has loaded. Defer now runs before Delay.
* New: URL Inspector (Diagnostics). Enter a page address to see, in one place, whether it is cached for desktop and mobile, its last preload result, its Used CSS, its measured LCP element, the JavaScript settings that apply and which exclusion rules skip it.
* New: "Test this page" in the URL Inspector loads the page as a visitor would, at desktop and at phone width, in a frame only you can see, records JavaScript errors and suggests the exclusion that fixes each one. Nothing changes for real visitors.
* New: "Replace YouTube videos with a preview image" (Lazy Load, under iframes). The video player loads only when the visitor presses play. Off by default; embeds controlled by a script, playlists and autoplaying videos are left alone.
* New: "Lazy Load CSS Background Images". Background images set in the page's inline `<style>` blocks, including inline Used CSS, load as they come near the screen. The LCP image and your lazy load exclusions are never deferred. Off by default.
* New: "Your own CDN" (Cloudflare & CDN). Enter your CDN's address and CSS, JavaScript, fonts, images and video under /wp-content/ and /wp-includes/ load from it, with srcset and preloads kept in step. Script modules stay on your site, and if your CDN sends no CORS header, so do fonts and stylesheets; "Check now" tells you. It is used only while FluxPress asset delivery is off.
* New: CDN safety net. If a stylesheet or script fails to load from a CDN, it loads from your site instead. A check every 15 minutes stops using a CDN that does not answer, and starts again when it does. A new CDN address is checked when you save it and is never used if it cannot be reached. "Check now" shows the result.
* Fixed: Cloud Optimization no longer loads script modules, such as the Navigation block's, from the CDN. Browsers need extra permission (CORS) to load them from another address, and the page's import map already points to your site.
* Fixed: with bbPress, forum, topic and reply pages, along with topic tags and profiles, are no longer warmed ahead of visitors. They are cached when someone visits them, so a large forum no longer fills the preload or logs hundreds of warnings.
* Improved: a page the preload cannot cache is retried up to 3 times, then left until the next full preload. The log shows one line per check instead of one per page, with the server's answer for one of them.
* Fixed: Remove Unused CSS now notices when a stylesheet changes, for example after a theme or plugin update. That page serves the original stylesheets while its Used CSS is rebuilt in the background, instead of keeping the old Used CSS. A rebuilt file replaces the old one only once it is complete.
* Improved: saving settings no longer waits for the cache to be cleared.
* Fixed: in Apache mode, visitors with a cookie on your "Never cache for cookies" list were still served cached pages straight from the server. The server rules now include your list.
* Security: all stored credentials (Cloudflare token, Redis password, PageSpeed API key, legacy Image CDN key and licence) are now kept out of the autoloaded settings and are never sent to the browser. Their fields are write-only and show only that a value is saved.
* Fixed: settings exports included the PageSpeed API key and the legacy Image CDN licence. Every credential is now left out. Restoring the Safe Mode snapshot no longer deletes saved credentials and licence keys.
* Security: a request is treated as the preload's own only when its marker is signed. Sites that upgraded from before 2.6.0 without a preload secret trusted any unsigned marker; the secret is now created before the first preload. The LCP beacon no longer accepts the token used by 2.5.x pages (the `easyopt_beacon_accept_legacy_token` filter turns it back on).
* New: WP-CLI commands: `wp easyopt cache clear [<url>]`, `wp easyopt cache status`, `wp easyopt preload start|stop|status`, `wp easyopt inspect <url>` and `wp easyopt settings export|import`.
* New: read-only diagnostics for AI assistants (WordPress 6.9 Abilities API, reached over MCP through the MCP Adapter plugin): settings without credentials, what a setting does, a page's status, preload health, conflicts and a redacted error log. Administrators only; nothing can be changed through them. Turn off with the `easyopt_enable_abilities` filter.
* Improved: the Fonts tab explains that Smart Preload Fonts and Smart Lazyload Fonts follow Remove Unused CSS page by page.
* Improved: after you start a Cloud Optimization trial, the Cloud Optimization page waits for your license key. It shows the address the key was emailed to, with the paste box at the top, and keeps asking after a reload or a closed tab. The Cloud bar on every other screen says the same until the key is in. Before, one line said to check your email, and a reload brought back the trial offer.
* Fixed: wording in the plugin and this readme that promised more than the plugin does, such as prerendering in Prefetch Pages, which is optional.
* Security: with "Cache for logged-in users" on, cached copies are tied to a signed cookie, so a forged cookie can no longer open another user's or role's cached page. New "Separate Cache for Each User" setting, off by default.
* Fixed: in .htaccess mode with Separate Mobile Cache on, some phones were served the desktop copy. The server rules now use the same phone test as the plugin.
* Fixed: the preload could stop after a few pages on some hosts, for example behind a CDN that blocks bursts of requests, and wait until a visitor happened to start WP-Cron. Easy Optimizer now sends its background requests straight to your own server, and opening wp-admin restarts a stalled preload.
* Fixed: preload results no longer list addresses from 404 pages (such as bots probing for old theme files) or files under /wp-content/ and /wp-includes/. Rows an earlier run left "pending" are cleared.
* Improved: the Warm-up status card now says first whether a preload is running: "Preloading. 3 pages waiting, 120 pages cached." or "Preload finished. 120 pages cached."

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