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
 * No cookies, no storage, no IDs.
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
	}

	/**
	 * Called after each sync with what the control plane said. A change
	 * clears the page cache, so cached pages gain or lose the loader.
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
		if ( class_exists( 'EasyOpt_Cache' ) && EasyOpt_Cache::is_enabled() ) {
			EasyOpt_Cache::clear_all();
		}
	}

	public static function print_loader() {
		if ( is_admin() || is_feed() || is_preview() || is_user_logged_in() || is_customize_preview() || is_404() ) {
			return;
		}
		if ( ( function_exists( 'amp_is_request' ) && amp_is_request() ) || ( defined( 'REST_REQUEST' ) && REST_REQUEST ) ) {
			return;
		}
		$c = get_option( self::OPT );
		if ( ! is_array( $c ) || empty( $c['url'] ) || empty( $c['account'] ) ) {
			return;
		}
		$src = add_query_arg( 'ver', defined( 'EASYOPT_VERSION' ) ? EASYOPT_VERSION : '1', EASYOPT_URL . 'assets/easyopt-rum.js' );
		$cfg = wp_json_encode( array( 'u' => (string) $c['url'], 'a' => (string) $c['account'] ) );
		// Kept out of Delay JavaScript by its id (see EasyOpt_Delay_JS::get_exclusions()).
		// Speed tests are not visitors: PageSpeed / Lighthouse, GTmetrix,
		// WebPageTest (PTST), headless and automated browsers are skipped. They
		// load from data centres on fast machines and made the site, and their
		// country, look faster than real visitors find it. In the browser,
		// because cached pages never reach PHP.
		printf(
			"<script id=\"easyopt-rum\">(function(w,d,n){if(Math.random()*%d>=1||!('PerformanceObserver' in w)||n.webdriver||/Lighthouse|HeadlessChrome|GTmetrix|PTST/i.test(n.userAgent))return;w.easyoptRum=%s;var s=d.createElement('script');s.src=%s;s.async=true;d.head.appendChild(s);})(window,document,navigator);</script>\n",
			(int) self::SAMPLE,
			$cfg, // phpcs:ignore WordPress.Security.EscapeOutput -- JSON from our own option
			wp_json_encode( esc_url_raw( $src ) ) // phpcs:ignore WordPress.Security.EscapeOutput
		);
	}
}
