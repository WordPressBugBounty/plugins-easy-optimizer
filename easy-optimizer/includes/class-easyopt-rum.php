<?php
/**
 * (2.9.0) Speed Report real-visitor loader.
 *
 * While real-visitor tracking is on (an Easy Optimizer Pro choice, off by
 * default), every page sent to a visitor who is not logged in carries a
 * one-line loader. For 1 in 4 page views it loads assets/easyopt-rum.js
 * (Google's web-vitals library plus our beacon, about 4 KB gzipped, async),
 * which sends the page's loading, responsiveness and stability times, its
 * path without the query string, and phone or desktop to the collector.
 * No cookies, no storage, no IDs. (2.9.1) With a cookie banner that uses the
 * WP Consent API, only visitors who allowed statistics are measured.
 *
 * The only cost on a page view while tracking is off is reading one
 * autoloaded option.
 *
 * @package EasyOptimizer
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class EasyOpt_RUM {

	/** { url, account } while the collector accepts this site. Autoloaded. */
	const OPT = 'easyopt_rum';

	/** Share of page views measured: 1 in SAMPLE. The control plane assumes 4. */
	const SAMPLE = 4;

	public static function init() {
		add_action( 'wp_footer', array( __CLASS__, 'print_loader' ), 99 );
		// (audit 06 E7) Script errors on pages where Delay JS runs.
		if ( class_exists( 'EasyOpt_JS_Errors' ) ) {
			add_action( 'wp_head', array( 'EasyOpt_JS_Errors', 'print_catcher' ), 0 );
		}
	}

	/** (audit 06) A page view that may be measured: a visitor's, on a normal page. */
	public static function measurable() {
		if ( is_admin() || is_feed() || is_preview() || is_user_logged_in() || is_customize_preview() || is_404() || is_search() ) {
			return false;
		}
		if ( ( function_exists( 'amp_is_request' ) && amp_is_request() ) || ( defined( 'REST_REQUEST' ) && REST_REQUEST ) ) {
			return false;
		}
		$c = get_option( self::OPT );
		return is_array( $c ) && ! empty( $c['url'] ) && ! empty( $c['account'] );
	}

	/**
	 * Called after each sync with what the control plane said. Switching on
	 * clears the page cache, so cached pages gain the loader. (2.9.1) Only
	 * that: a new collector address or switching off cleared every site's
	 * cache too. Cached pages keep the old loader until they expire, and the
	 * collector refuses what it no longer accepts.
	 */
	public static function set( $url, $account ) {
		$want = ( '' !== $url && preg_match( '/^fp[a-z0-9]{12}$/', $account ) )
			? array( 'url' => esc_url_raw( $url ), 'account' => $account )
			: null;
		$have = get_option( self::OPT );
		if ( $want === $have || ( ! $want && ! $have ) ) {
			return;
		}
		// Kept (empty) when off, so the front-end check reads the autoloaded
		// options instead of asking the database for a missing one.
		update_option( self::OPT, $want ? $want : '', true );
		if ( $want && ! $have && class_exists( 'EasyOpt_Cache' ) && EasyOpt_Cache::is_enabled() ) {
			EasyOpt_Cache::clear_all();
		}
	}

	public static function print_loader() {
		// (2.9.1) Not on search results either: their paths hold what
		// visitors typed.
		if ( ! self::measurable() ) {
			return;
		}
		$c   = get_option( self::OPT );
		$src = add_query_arg( 'ver', defined( 'EASYOPT_VERSION' ) ? EASYOPT_VERSION : '1', EASYOPT_URL . 'assets/easyopt-rum.js' );
		$cfg = array( 'u' => (string) $c['url'], 'a' => (string) $c['account'] );
		// (audit 06 E7) Where the page's script errors go: this site.
		if ( class_exists( 'EasyOpt_JS_Errors' ) && EasyOpt_JS_Errors::delay_here() ) {
			$cfg['e'] = esc_url_raw( rest_url( 'easyopt/v1/rum/errors' ) );
		}
		$cfg = wp_json_encode( $cfg );
		// (2.9.1) With a cookie banner that uses the WP Consent API, only
		// visitors who allowed statistics are measured: at once when they
		// already have, or when they allow it (web-vitals still reads the
		// page's buffered timings then). Sites without one: as before.
		$consent = function_exists( 'wp_has_consent' ) ? 1 : 0;
		// Kept out of Delay JavaScript by its id (see EasyOpt_Delay_JS::get_exclusions()).
		// Speed tests are not visitors: PageSpeed / Lighthouse, GTmetrix,
		// WebPageTest (PTST), headless and automated browsers are skipped. They
		// load from data centres on fast machines and made the site, and their
		// country, look faster than real visitors find it. In the browser,
		// because cached pages never reach PHP.
		printf(
			"<script id=\"easyopt-rum\">(function(w,d,n,c){if(Math.random()*%d>=1||!('PerformanceObserver' in w)||n.webdriver||/Lighthouse|HeadlessChrome|GTmetrix|PTST/i.test(n.userAgent))return;w.easyoptRum=%s;var on=0,go=function(){if(on)return;on=1;var s=d.createElement('script');s.src=%s;s.async=true;d.head.appendChild(s);},ok=function(){return typeof w.wp_has_consent==='function'&&w.wp_has_consent('statistics');};if(!c){go();return;}if(ok()){go();return;}d.addEventListener('wp_listen_for_consent_change',function(e){var x=e&&e.detail||{};if(x.statistics==='allow'||ok())go();});w.addEventListener('load',function(){if(ok())go();});})(window,document,navigator,%d);</script>\n",
			(int) self::SAMPLE,
			$cfg, // phpcs:ignore WordPress.Security.EscapeOutput -- JSON from our own option
			wp_json_encode( esc_url_raw( $src ) ), // phpcs:ignore WordPress.Security.EscapeOutput
			(int) $consent
		);
	}
}
