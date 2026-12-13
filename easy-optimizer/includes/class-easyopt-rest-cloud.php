<?php
/**
 * FluxPress Adaptive Images — v3 REST routes.
 *
 * Registers its own routes on the existing easyopt/v1 namespace.
 * (2.8.2) The email signup and key resend of the retired Free Plan are gone,
 * and so are the v2.5 /fluxcdn/* routes.
 *
 *   POST /easyopt/v1/cloud/analyze      no account — the proof
 *   POST /easyopt/v1/cloud/connect      paste an existing licence key
 *   POST /easyopt/v1/cloud/disconnect
 *   GET  /easyopt/v1/cloud/usage
 *   POST /easyopt/v1/cloud/upgrade
 *   POST /easyopt/v1/cloud/trial-started  remember a trial awaiting its key
 *   POST /easyopt/v1/cloud/claim          (2.9.0) connect that trial, no paste
 *   POST /easyopt/v1/cloud/event          (2.9.0) funnel steps seen in the panel
 *
 * Every route requires manage_options — these are wp-admin actions, not
 * public endpoints.
 *
 * @package EasyOptimizer
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class EasyOpt_REST_Cloud {

	const NS = 'easyopt/v1';

	/** Images measured in one analyze pass. */
	const ANALYZE_MAX = 6;

	/** Refuse to measure originals larger than this — an outlier would
	 *  dominate the "before" number and imgproxy will refuse them anyway. */
	const MAX_SRC_BYTES = 10485760;

	/** (2.7.6) A trial started from the panel whose licence key is not pasted yet. */
	const PENDING_OPTION = 'easyopt_cloud_trial_pending';

	/** Stop showing the pending state once the trial itself would be over. */
	const PENDING_TTL = 14 * DAY_IN_SECONDS;

	public static function register() {
		add_action( 'rest_api_init', array( __CLASS__, 'routes' ) );

		// Cloud upkeep: refresh usage.
		//
		// (2.6.1) The refresh no longer blocks wp-admin.
		//
		// maintain() makes an HTTP call with a 10s timeout. Hooked directly to
		// admin_init it ran inline, so once per throttle window an admin page
		// load stalled on the network — and tightening the window to keep
		// status fresher made that worse, not better.
		//
		// Now admin_init only ARMS a single cron event. WordPress spawns due
		// cron at shutdown via a non-blocking loopback request, so the page
		// returns immediately and the work happens in a separate request a
		// moment later. Client sites have no system cron — an admin visit is
		// the trigger, which is exactly when freshness matters.
		add_action( 'admin_init', array( __CLASS__, 'arm_maintenance' ), 30 );
		add_action( 'template_redirect', array( __CLASS__, 'arm_frontend_check' ) );
		add_action( 'easyopt_cloud_maintain', array( 'EasyOpt_CDN_Cloud', 'maintain' ) );
		add_action( 'easyopt_cloud_trial_end', array( 'EasyOpt_CDN_Cloud', 'on_trial_end' ) );
		if ( ! wp_next_scheduled( 'easyopt_cloud_maintain' ) ) {
			wp_schedule_event( time() + 900, 'hourly', 'easyopt_cloud_maintain' );
		}
	}

	/** (2.7.3) Status-check age after which a front-end request steps in. */
	const FRONTEND_CHECK_AFTER = 3 * HOUR_IN_SECONDS;

	/**
	 * (2.7.3) Status check for sites whose WP-Cron never runs.
	 *
	 * The hourly check is how a site learns its licence was revoked; with no
	 * cron and no admin visits it never runs, so the site keeps emitting CDN
	 * URLs and the edge 302s every asset back to origin — an extra round trip
	 * per file, for good. When the last check is over 3 hours old, the next
	 * front-end page view runs it AFTER the response has been sent, so the
	 * visitor never waits. Hosts that cannot finish a response early (no
	 * PHP-FPM or LiteSpeed) are left exactly as before.
	 *
	 * Cost on every other page view: two autoloaded option reads.
	 */
	public static function arm_frontend_check() {
		// Settings read first: sites that never connected must not autoload
		// the 40 KB cloud class on every page view for this.
		if ( '' === (string) EasyOpt_Config::get( 'cloud_account', '' ) || ! EasyOpt_CDN_Cloud::is_connected() ) {
			return;
		}
		if ( time() - (int) get_option( EasyOpt_CDN_Cloud::CHECKED_OPTION, 0 ) < self::FRONTEND_CHECK_AFTER ) {
			return;
		}
		if ( ! function_exists( 'fastcgi_finish_request' ) && ! function_exists( 'litespeed_finish_request' ) ) {
			return;
		}
		// Last on shutdown: the page (and Easy Optimizer's cache write, on
		// wp_ob_end_flush_all at priority 1) is already done.
		add_action( 'shutdown', array( __CLASS__, 'frontend_check' ), PHP_INT_MAX );
	}

	/** Hand the page to the visitor, then ask for the status. */
	public static function frontend_check() {
		if ( function_exists( 'fastcgi_finish_request' ) ) {
			fastcgi_finish_request();
		} elseif ( function_exists( 'litespeed_finish_request' ) ) {
			litespeed_finish_request();
		} else {
			return;
		}
		EasyOpt_CDN_Cloud::check_now();
	}

	/**
	 * (2.6.1) Arm the cloud status refresh without blocking the admin page.
	 *
	 * Schedules the real work for cron instead of running it inline. The
	 * throttle transient is checked here too, so the common case costs one
	 * transient read and nothing else.
	 *
	 * Falls back to running inline when WP-Cron is disabled AND no external
	 * cron is configured — but only on Easy Optimizer's own screens, so it can
	 * never slow down Posts, Media or Plugins.
	 */
	public static function arm_maintenance() {
		if ( ! EasyOpt_CDN_Cloud::is_connected() ) {
			return;
		}
		if ( get_transient( 'easyopt_cloud_maint' ) ) {
			return;
		}

		$cron_disabled = defined( 'DISABLE_WP_CRON' ) && DISABLE_WP_CRON;
		if ( ! $cron_disabled ) {
			if ( ! wp_next_scheduled( 'easyopt_cloud_maintain' ) ) {
				wp_schedule_single_event( time(), 'easyopt_cloud_maintain' );
			}
			return;
		}

		// No WP-Cron. Run inline, but only where the user is already looking
		// at our data and a short pause is explicable.
		$screen = isset( $_GET['page'] ) ? sanitize_key( wp_unslash( $_GET['page'] ) ) : '';
		// (2.9.1) Hosts that set DISABLE_WP_CRON mostly run WP-Cron from a
		// system cron, which keeps the check fresh: inline only when the last
		// one is over two hours old, not every ten minutes (up to 10 s each).
		if ( ( 0 === strpos( $screen, 'easy-optimizer' ) || 0 === strpos( $screen, 'easyopt' ) )
			&& (int) get_option( EasyOpt_CDN_Cloud::CHECKED_OPTION, 0 ) < time() - 2 * HOUR_IN_SECONDS ) {
			EasyOpt_CDN_Cloud::maintain();
		}
	}

	public static function routes() {
		$auth = array(
			'permission_callback' => function () {
				return current_user_can( 'manage_options' );
			},
		);
		foreach ( array(
			'analyze'    => 'analyze',
			'connect'    => 'connect',
			'disconnect' => 'disconnect',
			'upgrade'    => 'upgrade',
			'refresh'    => 'refresh',
			'trial-started' => 'trial_started',
			'claim'      => 'claim',
			'baseline'   => 'baseline',
			'event'      => 'event',
		) as $route => $fn ) {
			register_rest_route( self::NS, '/cloud/' . $route, array(
				'methods'  => 'POST',
				'callback' => array( __CLASS__, $fn ),
			) + $auth );
		}
		register_rest_route( self::NS, '/cloud/usage', array(
			'methods'  => 'GET',
			'callback' => array( __CLASS__, 'usage' ),
		) + $auth );
		// (2.9.1) Public on purpose: the control plane asks it, logged out.
		register_rest_route( self::NS, '/cloud/verify', array(
			'methods'             => 'GET',
			'callback'            => array( __CLASS__, 'verify' ),
			'permission_callback' => '__return_true',
		) );
	}

	/**
	 * (2.9.1) Proof that the site that connected runs here. /connect hands the
	 * plugin a random value for a trial; the control plane then fetches this
	 * URL on the site's own address and checks the hash. Until it has, the
	 * site's free trial is not marked as used, so nobody can use up another
	 * site's trial by typing its address. Answers only the hash, never the
	 * value, and nothing when there is nothing to prove.
	 */
	public static function verify() {
		$nonce = (string) get_transient( self::VERIFY_NONCE );
		if ( '' === $nonce ) {
			return new WP_REST_Response( array( 'proof' => '' ), 404 );
		}
		$resp = new WP_REST_Response( array( 'proof' => hash( 'sha256', 'easyopt-cloud-verify|' . $nonce ) ), 200 );
		$resp->header( 'Cache-Control', 'no-store' );
		return $resp;
	}

	/** (2.9.1) Where the /connect verification value is kept (2 days). */
	const VERIFY_NONCE = 'easyopt_cloud_verify_nonce';

	/** Fire a funnel event. Silently inert unless the user opted in. */
	private static function track( $event, $meta = array() ) {
		if ( class_exists( 'EasyOpt_Tracker' ) ) {
			EasyOpt_Tracker::send( $event, $meta );
		}
	}

	/**
	 * (2.9.0) Funnel steps only the panel sees: the Cloud page shown to a site
	 * that is not connected, and "Try It Free" pressed. Before this the trial
	 * button sent nothing, so the funnel report only covered the older
	 * "Analyze my images" path. Named one by one so the telemetry contract
	 * probe can read them.
	 */
	public static function event( WP_REST_Request $req ) {
		switch ( sanitize_key( (string) $req->get_param( 'event' ) ) ) {
			case 'cloud_viewed':
				self::track( 'cloud_viewed' );
				break;
			case 'trial_clicked':
				self::track( 'trial_clicked' );
				break;
			case 'debug_issue_result':
				// (2.9.1) S3: what the Debug Issues drawer switched off, and
				// whether that fixed the page. Settings keys only, no URL.
				$feature = array_slice( array_filter( array_map( 'sanitize_key', explode( ',', (string) $req->get_param( 'feature' ) ) ) ), 0, 6 );
				self::track( 'debug_issue_result', array(
					'feature' => substr( implode( ',', $feature ), 0, 120 ),
					'result'  => 'fixed' === (string) $req->get_param( 'result' ) ? 'fixed' : 'not_fixed',
				) );
				break;
			default:
				return rest_ensure_response( array( 'success' => false ) );
		}
		return rest_ensure_response( array( 'success' => true ) );
	}

	/* ─────────────────────────────────────────────
	 *  Analyze — the proof before the ask
	 * ───────────────────────────────────────────── */

	/**
	 * Measure this site's real images, before and after.
	 *
	 * No account, no email. The whole point is that the user sees their own
	 * numbers before being asked for anything.
	 */
	public static function analyze() {
		self::track( 'analyze_started' );

		$images = self::homepage_images();
		if ( empty( $images ) ) {
			return rest_ensure_response( array(
				'success' => false,
				'code'    => 'no_images',
				'message' => __( 'We could not find any images on your homepage to measure. Add an image and try again.', 'easy-optimizer' ),
			) );
		}

		$resp = wp_remote_post(
			apply_filters( 'easyopt_cloud_api', EasyOpt_CDN_Cloud::API ) . 'analyze',
			array(
				'timeout' => 20,
				'headers' => array( 'Content-Type' => 'application/json' ),
				'body'    => wp_json_encode( array(
					'install_hash' => EasyOpt_CDN_Cloud::install_hash(),
					'site'         => esc_url_raw( get_site_url() ),
					'urls'         => $images,
				) ),
			)
		);
		if ( is_wp_error( $resp ) ) {
			return rest_ensure_response( array(
				'success' => false,
				'code'    => 'unreachable',
				'message' => __( 'Could not reach Easy Optimizer Pro. Check your connection and try again.', 'easy-optimizer' ),
			) );
		}
		$body = json_decode( wp_remote_retrieve_body( $resp ), true );
		if ( ! is_array( $body ) || empty( $body['ok'] ) || empty( $body['urls'] ) ) {
			$code = is_array( $body ) && ! empty( $body['code'] ) ? (string) $body['code'] : 'failed';
			self::track( 'analyze_failed', array( 'reason' => $code ) );
			return rest_ensure_response( array(
				'success' => false,
				'code'    => $code,
				'message' => is_array( $body ) && ! empty( $body['message'] )
					? (string) $body['message']
					: __( 'The analysis could not be completed. Please try again shortly.', 'easy-optimizer' ),
			) );
		}

		$rows = self::measure( $body['urls'] );
		if ( empty( $rows ) ) {
			// (2.6.1) MEASUREMENT FAILING NO LONGER BLOCKS SIGNUP.
			//
			// The analyzer exists to EARN the signup, so gating the signup on
			// it was backwards — a user whose server cannot loopback-fetch its
			// own images (Sucuri, locked-down origin, no hairpin NAT) is
			// exactly who we most want on the free tier, and we were the ones
			// stopping them. The images were still signed; only the before/after
			// number is missing. Return success WITHOUT a number — never a
			// fabricated one — and let the panel show the offer and Connect.
			//
			// The leg-specific note is informational, so a user who can act on
			// it (whitelist an IP) still sees how.
			switch ( self::$measure_fail ) {
				case 'cdn':
					$note = __( 'Your images are ready to optimize. We could not fetch the optimized preview just now (the image CDN can take a minute to warm up), so the savings figure is not shown — but connecting will start optimizing them.', 'easy-optimizer' );
					break;
				case 'origin':
					$note = __( 'Your images are ready to optimize. We could not read your originals from this server to show a preview — a security plugin or firewall may be blocking your site from requesting its own files — but connecting will still optimize them.', 'easy-optimizer' );
					break;
				default:
					$note = __( 'Your images are ready to optimize. We could not measure a before/after preview from this server, but connecting will start optimizing them.', 'easy-optimizer' );
			}
			self::track( 'analyze_no_measure', array( 'leg' => self::$measure_fail ) );
			self::track( 'signup_shown' );
			// No stale result should linger behind the note.
			delete_option( 'easyopt_cloud_analysis' );
			return rest_ensure_response( array(
				'success'  => true,
				'measured' => false,
				'rows'     => array(),
				'note'     => $note,
				'leg'      => self::$measure_fail,
			) );
		}

		$before = 0;
		$after  = 0;
		foreach ( $rows as $r ) {
			$before += (int) $r['before'];
			$after  += (int) $r['after'];
		}
		// Only claim a saving we actually measured. If the transformed copy
		// came back larger (already-optimised WebP, tiny PNG), that image is
		// reported honestly rather than quietly dropped from the total.
		$pct = $before > 0 ? max( 0, round( ( 1 - $after / $before ) * 100 ) ) : 0;

		usort( $rows, function ( $a, $b ) {
			return (int) $b['before'] - (int) $a['before'];
		} );

		update_option( 'easyopt_cloud_analysis', array(
			'rows'   => $rows,
			'before' => $before,
			'after'  => $after,
			'pct'    => $pct,
			'at'     => time(),
		), false );

		self::track( 'analyze_completed', array( 'pct' => $pct, 'n' => count( $rows ) ) );
		self::track( 'signup_shown' );

		return rest_ensure_response( array(
			'success'  => true,
			'measured' => true,
			'rows'    => $rows,
			'before'  => $before,
			'after'   => $after,
			'pct'     => $pct,
			'skipped' => isset( $body['skipped'] ) ? $body['skipped'] : array(),
			// Counts of what we refused BEFORE asking the server, by reason.
			// Without this "we found 2 images" is indistinguishable from a
			// broken plugin.
			'skipped_local' => get_option( 'easyopt_cloud_skipped', array() ),
		) );
	}

	/**
	 * Collect candidate images from the site's own homepage.
	 *
	 * Reads the rendered homepage rather than the media library, because
	 * what matters is what a visitor actually downloads. The LCP candidate
	 * — in practice the first large image in source order — goes first, so
	 * a capped run still measures the image that dominates the user's
	 * Core Web Vitals.
	 */
	/**
	 * (2.6.1) Recover the original image URL from one of our own CDN URLs.
	 *
	 * Grammar: {endpoint}/{account}/{sig}/{processing}/plain/{origin}
	 * Everything after the first "/plain/" is the origin, with imgproxy's
	 * escaping undone in the reverse of the order it was applied (? before %,
	 * because % was escaped first).
	 *
	 * Returns the input untouched when it is not one of ours, so it is safe to
	 * run over every URL scraped from a page.
	 *
	 * @since 2.6.1
	 * @param string $url
	 * @return string
	 */
	public static function unwrap_cdn_url( $url ) {
		$url = (string) $url;
		if ( false === stripos( $url, '/plain/' ) ) {
			return $url;
		}

		// Recognise our own URLs by their GRAMMAR, not by the stored endpoint.
		//
		// Matching the configured endpoint alone failed in the one case that
		// matters most: disconnect() clears cloud_endpoint, so immediately
		// afterwards the still-cached HTML is full of CDN URLs that we can no
		// longer identify — every one was then rejected as a foreign host and
		// the analyzer reported "we could not find any images on your
		// homepage". Which is exactly when someone re-runs it.
		//
		// The path shape is specific enough to be safe on its own: a minted
		// account id (fp + 12 base36), a base64url signature, a processing
		// segment, then /plain/ and an absolute URL. A customer's own upload
		// path cannot look like that.
		$path = (string) wp_parse_url( $url, PHP_URL_PATH );
		$ours = (bool) preg_match(
			'#^/fp[a-z0-9]{12}/[A-Za-z0-9_-]{6,16}/.+?/plain/https?%3A|^/fp[a-z0-9]{12}/[A-Za-z0-9_-]{6,16}/.+?/plain/https?:/#i',
			$path
		);

		// Still honour a configured endpoint, so a custom or future hostname
		// keeps working even if the path shape ever changes.
		if ( ! $ours ) {
			$host = strtolower( (string) wp_parse_url( $url, PHP_URL_HOST ) );
			foreach ( array( 'cloud_endpoint' ) as $k ) {
				$e = (string) EasyOpt_Config::get( $k, '' );
				if ( '' !== $e && $host === strtolower( (string) wp_parse_url( $e, PHP_URL_HOST ) ) ) {
					$ours = true;
					break;
				}
			}
		}
		if ( ! $ours ) {
			return $url;
		}

		$pos    = stripos( $url, '/plain/' );
		$origin = substr( $url, $pos + 7 );
		$origin = str_replace( array( '%3F', '%3f', '%25' ), array( '?', '?', '%' ), $origin );
		// Edge path normalisation can collapse '//' to '/'.
		if ( 0 === strpos( $origin, 'https:/' ) && 0 !== strpos( $origin, 'https://' ) ) {
			$origin = 'https://' . substr( $origin, 7 );
		}
		return ( 0 === strpos( $origin, 'http' ) ) ? $origin : $url;
	}

	/**
	 * (2.6.1) Pull background image URLs out of the homepage's linked builder
	 * CSS files.
	 *
	 * Elementor's default "External Files" CSS mode writes backgrounds to
	 * uploads/elementor/css/post-N.css, referenced by a <link>. The homepage
	 * HTML therefore never contains the hero background at all. This fetches
	 * those stylesheets (bounded, same-origin only) and extracts their
	 * background url()s so the LCP hero is measured too.
	 *
	 * Scoped tightly: only same-origin CSS under the uploads or theme dirs,
	 * at most a handful of files, short timeout. A homepage that references no
	 * builder CSS costs one preg_match and no requests.
	 *
	 * @param string $html Rendered homepage HTML.
	 * @return string[] Absolute background image URLs.
	 */
	private static function builder_css_backgrounds( $html ) {
		if ( '' === $html || ! preg_match_all( '/<link\b[^>]*\shref=["\']([^"\']+\.css[^"\']*)["\']/i', $html, $lm ) ) {
			return array();
		}
		$site_host = strtolower( (string) wp_parse_url( home_url(), PHP_URL_HOST ) );
		$targets   = array();
		foreach ( $lm[1] as $href ) {
			$href = html_entity_decode( trim( $href ), ENT_QUOTES );
			if ( 0 === strpos( $href, '//' ) ) {
				$href = 'https:' . $href;
			} elseif ( '' !== $href && '/' === $href[0] ) {
				$href = untrailingslashit( home_url() ) . $href;
			}
			// Only same-origin builder stylesheets — never fetch third-party CSS.
			if ( strtolower( (string) wp_parse_url( $href, PHP_URL_HOST ) ) !== $site_host ) {
				continue;
			}
			$path = strtolower( (string) wp_parse_url( $href, PHP_URL_PATH ) );
			if ( false === strpos( $path, '/elementor/' )
				&& false === strpos( $path, '/uploads/' )
				&& false === strpos( $path, 'post-' ) ) {
				continue; // builder-generated CSS only; skip theme/plugin bundles
			}
			$targets[ $href ] = 1;
			if ( count( $targets ) >= 4 ) {
				break; // bounded — the LCP hero is on the first builder sheet
			}
		}

		$out = array();
		foreach ( array_keys( $targets ) as $css_url ) {
			$r = wp_remote_get( $css_url, array(
				'timeout'    => 8,
				'sslverify'  => true,
				'user-agent' => 'EasyOptimizer/' . ( defined( 'EASYOPT_VERSION' ) ? EASYOPT_VERSION : '3' ) . ' (image analyzer)',
			) );
			if ( is_wp_error( $r ) || 200 !== (int) wp_remote_retrieve_response_code( $r ) ) {
				continue;
			}
			$css = (string) wp_remote_retrieve_body( $r );
			if ( preg_match_all( '/background(?:-image)?\s*:[^;{}"\']*url\((["\']?)([^"\')]+)\1\)/i', $css, $bm ) ) {
				foreach ( $bm[2] as $u ) {
					$out[] = $u;
				}
			}
		}
		return $out;
	}

	public static function homepage_images( $limit = self::ANALYZE_MAX ) {
		$res = wp_remote_get( home_url( '/' ), array(
			'timeout'   => 15,
			'sslverify' => true,
			'headers'   => array( 'Accept' => 'text/html' ),
			// Identify ourselves so a firewall log shows what this was.
			'user-agent' => 'EasyOptimizer/' . ( defined( 'EASYOPT_VERSION' ) ? EASYOPT_VERSION : '3' ) . ' (image analyzer)',
		) );
		$html = is_wp_error( $res ) ? '' : (string) wp_remote_retrieve_body( $res );

		$found = array();

		if ( '' !== $html ) {
			// <img src>, in source order — the first ones are above the fold.
			if ( preg_match_all( '/<img\b[^>]*\ssrc=["\']([^"\']+)["\']/i', $html, $m ) ) {
				foreach ( $m[1] as $u ) {
					$found[] = $u;
				}
			}
			// Lazy-loaded images. On a Divi page these are most of them: the
			// slider ships <img data-src="…"> with no src at all, so reading
			// only src found 2 images out of 56.
			if ( preg_match_all( '/<img\b[^>]*\s(?:data-src|data-lazy-src|data-orig-src|data-original)=["\']([^"\']+)["\']/i', $html, $md ) ) {
				foreach ( $md[1] as $u ) {
					$found[] = $u;
				}
			}
			// First srcset candidate — some themes put the real image only there.
			if ( preg_match_all( '/<img\b[^>]*\s(?:data-)?srcset=["\']([^"\',]+)/i', $html, $ms ) ) {
				foreach ( $ms[1] as $u ) {
					$found[] = trim( $u );
				}
			}
			// CSS background-image, which page builders lean on heavily and
			// which is invisible to anything that only reads <img>. This
			// catches INLINE styles and <style> blocks in the HTML.
			if ( preg_match_all( '/background(?:-image)?\s*:[^;{}"\']*url\((["\']?)([^"\')]+)\1\)/i', $html, $m2 ) ) {
				foreach ( $m2[2] as $u ) {
					$found[] = $u;
				}
			}

			// (2.6.1) Elementor (and similar builders) default to writing
			// backgrounds into EXTERNAL CSS files, not the HTML — so the hero
			// background, usually the LCP element, is invisible to every scan
			// above and were never measured. Fetch the linked builder
			// CSS the homepage references and pull backgrounds out of it too,
			// so free actually signs the image that decides LCP.
			foreach ( self::builder_css_backgrounds( $html ) as $u ) {
				$found[] = $u;
			}
		}

		// Fall back to the media library when the homepage yields nothing —
		// a brand-new site is exactly the audience most likely to install a
		// fresh optimizer, and a dead-end analyzer loses them.
		if ( empty( $found ) && class_exists( 'EasyOpt_CDN_Cloud' ) ) {
			$found = EasyOpt_CDN_Cloud::collect_originals( 12 );
		}

		$out  = array();
		$seen = array();
		$skip = array();
		foreach ( $found as $u ) {
			$u = trim( html_entity_decode( (string) $u, ENT_QUOTES ) );
			if ( '' === $u || 0 === stripos( $u, 'data:' ) ) {
				continue; // inline placeholders are not images we can optimize
			}
			// (2.6.1) UN-REWRITE OUR OWN CDN URLS FIRST.
			//
			// This reads the RENDERED homepage, and on a connected site that
			// HTML has already been rewritten by us — every src is
			// https://cdn.fluxpress.io/{account}/{sig}/…/plain/https://site/x.png
			// The same-host test below then rejected every one of them as
			// foreign, so "Re-check my images" reported "we could not find any
			// images on your homepage" on precisely the sites where the plugin
			// was working. The feature could only ever succeed before it was
			// switched on.
			//
			// Recovering the origin from the /plain/ segment is the same trick
			// the inline JS error fallback and the legacy ShortPixel matcher
			// already use.
			$u = self::unwrap_cdn_url( $u );

			// One normaliser for both the analyzer and the rewriter, so what
			// we measure is exactly what we will later deliver.
			$u = EasyOpt_CDN_Cloud::absolutize( $u );
			if ( ! EasyOpt_CDN::same_host( $u ) ) {
				$skip['foreign'] = ( $skip['foreign'] ?? 0 ) + 1;
				continue;
			}
			$ext = strtolower( pathinfo( (string) wp_parse_url( $u, PHP_URL_PATH ), PATHINFO_EXTENSION ) );
			if ( ! in_array( $ext, array( 'jpg', 'jpeg', 'png', 'webp' ), true ) ) {
				$skip[ $ext ? $ext : 'noext' ] = ( $skip[ $ext ? $ext : 'noext' ] ?? 0 ) + 1;
				continue; // gif/svg/avif gain little or cannot be transformed
			}
			// Mirror the server's refusal set exactly — measuring an image we
			// will never sign would inflate the promise.
			if ( preg_match( '/[?#%\s]|[^\x21-\x7E]/', $u ) ) {
				$skip['encoded'] = ( $skip['encoded'] ?? 0 ) + 1;
				continue;
			}
			if ( isset( $seen[ $u ] ) ) {
				continue;
			}
			$seen[ $u ] = 1;
			$out[]      = $u;
			if ( count( $out ) >= (int) $limit ) {
				break;
			}
		}
		// Surfaced so "we found 2 images" can say WHY, instead of leaving
		// someone to guess whether the plugin is broken.
		update_option( 'easyopt_cloud_skipped', $skip, false );
		return $out;
	}

	/**
	 * Measure original vs transformed size for each signed URL.
	 *
	 * Parallel when curl_multi is available, which keeps a six-image run at
	 * roughly the slowest single request instead of the sum of twelve. The
	 * sequential fallback halves the sample rather than making the user wait
	 * two minutes — a smaller honest number beats a slow one.
	 *
	 * @param array $signed origin => { width => url }  (or origin => url)
	 */
	private static function measure( array $signed ) {
		$pairs = array();
		foreach ( $signed as $origin => $variants ) {
			$url = is_array( $variants ) ? ( end( $variants ) ?: '' ) : (string) $variants;
			if ( '' === $url ) {
				continue;
			}
			$pairs[] = array( 'origin' => (string) $origin, 'cdn' => $url );
		}
		if ( empty( $pairs ) ) {
			return array();
		}

		$parallel = function_exists( 'curl_multi_init' ) && function_exists( 'curl_init' );
		if ( ! $parallel ) {
			$pairs = array_slice( $pairs, 0, 3 );
		}

		// (2.6.1) READ THE "BEFORE" SIZE OFF DISK WHEN WE CAN.
		//
		// The original is almost always a local upload, so its exact size is
		// one filesize() call away. Fetching it over HTTP instead meant the
		// measurement depended on this server being able to reach its own
		// public hostname — which fails on any host behind a WAF that blocks
		// loopback (Sucuri, Cloudflare in some modes), on locked-down origins
		// that only accept the CDN's IPs, and on NAT setups without hairpin.
		// The user saw "your server may be blocking outbound requests" and had
		// no way to act on it.
		//
		// filesize() is also exact, where HTTP could report a proxy-rewritten
		// or recompressed length. HTTP stays as the fallback for genuinely
		// remote originals.
		$targets = array();
		$local   = array();
		foreach ( $pairs as $i => $p ) {
			$bytes = self::local_file_size( $p['origin'] );
			if ( $bytes > 0 ) {
				$local[ 'o' . $i ] = $bytes;
			} else {
				$targets[ 'o' . $i ] = array( 'url' => $p['origin'], 'accept' => 'image/*' );
			}
			$targets[ 'c' . $i ] = array( 'url' => $p['cdn'], 'accept' => 'image/avif,image/webp,image/*' );
		}
		$sizes = $parallel ? self::sizes_parallel( $targets ) : self::sizes_sequential( $targets );
		$sizes = $local + $sizes;

		// (2.6.1) Record WHICH side failed. The caller reported "your server may
		// be blocking outbound requests" for any empty result, which was both
		// vague and usually wrong — the common cause is a WAF blocking the
		// INBOUND loopback, and the two halves fail for entirely different
		// reasons and need different fixes.
		self::$measure_fail = '';
		$no_origin = 0;
		$no_cdn    = 0;

		$rows = array();
		foreach ( $pairs as $i => $p ) {
			$before = (int) ( $sizes[ 'o' . $i ] ?? 0 );
			$after  = (int) ( $sizes[ 'c' . $i ] ?? 0 );
			if ( $before <= 0 ) {
				$no_origin++;
			}
			if ( $after <= 0 ) {
				$no_cdn++;
			}
			// Both numbers must be real. A zero on either side means we did
			// not measure it, and inventing the missing half is exactly the
			// fabricated-savings figure the brief forbids.
			if ( $before <= 0 || $after <= 0 || $before > self::MAX_SRC_BYTES ) {
				continue;
			}
			$rows[] = array(
				'name'   => basename( (string) wp_parse_url( $p['origin'], PHP_URL_PATH ) ),
				'url'    => $p['origin'],
				'before' => $before,
				'after'  => $after,
				'pct'    => (int) max( 0, round( ( 1 - $after / $before ) * 100 ) ),
			);
		}

		if ( empty( $rows ) ) {
			$total = count( $pairs );
			if ( $no_cdn >= $total && $no_origin < $total ) {
				// Originals read fine, optimized copies did not — nothing to do
				// with this server's firewall.
				self::$measure_fail = 'cdn';
			} elseif ( $no_origin >= $total && $no_cdn < $total ) {
				self::$measure_fail = 'origin';
			} else {
				self::$measure_fail = 'both';
			}
		}
		return $rows;
	}

	/**
	 * Which half of the last measurement came back empty: 'origin', 'cdn',
	 * 'both', or '' when it succeeded. Read once by the /cloud/analyze handler.
	 *
	 * @var string
	 */
	private static $measure_fail = '';

	/**
	 * (2.6.1) Exact byte size of a URL that maps to a local upload.
	 *
	 * Only resolves URLs inside the uploads directory, and only after
	 * realpath() confirms the result is still under the uploads root — a URL
	 * is attacker-influenceable in principle, and "../../wp-config.php" must
	 * not become a readable size probe.
	 *
	 * @param string $url
	 * @return int Bytes, or 0 when the URL is not a readable local upload.
	 */
	private static function local_file_size( $url ) {
		$uploads = wp_get_upload_dir();
		if ( empty( $uploads['baseurl'] ) || empty( $uploads['basedir'] ) ) {
			return 0;
		}
		// Compare host-agnostically: the stored baseurl may use a different
		// scheme or www prefix than the URL we were handed.
		$strip = function ( $u ) {
			$p = wp_parse_url( (string) $u );
			$h = isset( $p['host'] ) ? preg_replace( '/^www\./i', '', strtolower( $p['host'] ) ) : '';
			return $h . ( isset( $p['path'] ) ? $p['path'] : '' );
		};
		$base = $strip( $uploads['baseurl'] );
		$want = $strip( $url );
		if ( '' === $base || 0 !== strpos( $want, $base ) ) {
			return 0;
		}

		$rel  = ltrim( substr( $want, strlen( $base ) ), '/' );
		$rel  = rawurldecode( $rel );
		$path = rtrim( (string) $uploads['basedir'], '/\\' ) . '/' . $rel;

		$real = realpath( $path );
		$root = realpath( (string) $uploads['basedir'] );
		if ( false === $real || false === $root || 0 !== strpos( $real, $root ) ) {
			return 0; // outside uploads, or does not exist
		}
		if ( ! is_file( $real ) || ! is_readable( $real ) ) {
			return 0;
		}
		$size = @filesize( $real );
		return is_int( $size ) && $size > 0 ? $size : 0;
	}

	/** curl_multi: all requests in flight at once. */
	private static function sizes_parallel( array $targets ) {
		// (2.6.2) curl_multi_* is disabled on some hardened hosts. On PHP 8 a
		// disabled function is undefined, so an unguarded call is fatal.
		if ( ! function_exists( 'curl_multi_init' ) ) {
			return array();
		}
		$mh      = curl_multi_init();
		$handles = array();
		foreach ( $targets as $key => $t ) {
			$ch = curl_init();
			curl_setopt_array( $ch, array(
				CURLOPT_URL            => $t['url'],
				CURLOPT_NOBODY         => false, // some origins omit Content-Length on HEAD
				CURLOPT_RETURNTRANSFER => true,
				CURLOPT_FOLLOWLOCATION => true,
				CURLOPT_MAXREDIRS      => 3,
				CURLOPT_TIMEOUT        => 20,
				CURLOPT_CONNECTTIMEOUT => 8,
				CURLOPT_SSL_VERIFYPEER => true,
				CURLOPT_HTTPHEADER     => array( 'Accept: ' . $t['accept'] ),
				CURLOPT_USERAGENT      => 'EasyOptimizer (image analyzer)',
			) );
			curl_multi_add_handle( $mh, $ch );
			$handles[ $key ] = $ch;
		}

		$running = null;
		do {
			curl_multi_exec( $mh, $running );
			if ( $running ) {
				curl_multi_select( $mh, 0.5 );
			}
		} while ( $running > 0 );

		$out = array();
		foreach ( $handles as $key => $ch ) {
			$code = (int) curl_getinfo( $ch, CURLINFO_RESPONSE_CODE );
			$body = curl_multi_getcontent( $ch );
			// Measure the bytes actually received rather than trusting a
			// Content-Length header, which proxies and compression rewrite.
			$out[ $key ] = ( 200 === $code && is_string( $body ) ) ? strlen( $body ) : 0;
			curl_multi_remove_handle( $mh, $ch );
			if ( PHP_VERSION_ID < 80000 ) { // A no-op since PHP 8.0, deprecated in 8.5.
				curl_close( $ch );
			}
		}
		curl_multi_close( $mh );
		return $out;
	}

	/** Fallback for hosts without curl_multi. */
	private static function sizes_sequential( array $targets ) {
		$out = array();
		foreach ( $targets as $key => $t ) {
			$r = wp_remote_get( $t['url'], array(
				'timeout' => 15,
				'headers' => array( 'Accept' => $t['accept'] ),
			) );
			$out[ $key ] = ( ! is_wp_error( $r ) && 200 === (int) wp_remote_retrieve_response_code( $r ) )
				? strlen( (string) wp_remote_retrieve_body( $r ) )
				: 0;
		}
		return $out;
	}

	/* ─────────────────────────────────────────────
	 *  Trial started, key not pasted yet
	 * ───────────────────────────────────────────── */

	/**
	 * (2.7.6) Remember that this site started a trial from the panel.
	 *
	 * The Freemius overlay never hands the licence key to the browser, so after
	 * "Start trial" the customer has to fetch it from their email. The panel
	 * used to say so in one line of text that a reload wiped, and a closed tab
	 * brought back the sales pitch — the step where trials were lost. Storing
	 * it here lets the Cloud tab and bar keep asking for the key, with the
	 * address it went to, until it is pasted or the trial would have run out.
	 */
	public static function trial_started( WP_REST_Request $req ) {
		$email = sanitize_email( (string) $req->get_param( 'email' ) );
		update_option( self::PENDING_OPTION, array(
			'email'      => is_email( $email ) ? $email : '',
			'at'         => time(),
			// (2.9.0) Who Freemius says bought it, for claim().
			'user_id'    => preg_replace( '/\D/', '', (string) $req->get_param( 'user_id' ) ),
			'license_id' => preg_replace( '/\D/', '', (string) $req->get_param( 'license_id' ) ),
		), false );
		self::track( 'trial_completed' );

		// (2.9.0) Fetch the key now, but connect only after one speed test of
		// the site as it is, when there is no recent score: the trial mails
		// show the customer their own before and after.
		$got = self::claim_key();
		if ( '' !== $got['key'] ) {
			$p        = get_option( self::PENDING_OPTION );
			$p['key'] = $got['key'];
			update_option( self::PENDING_OPTION, $p, false );
			// (2.9.1) Connect in the panel's next request (/cloud/claim), not
			// in this one: fetching the key and connecting, up to 25 s each,
			// passed 60 s proxy limits, and the panel showed a failure while
			// the seat was already in use.
			$baseline = class_exists( '\\EasyOpt\\Psi\\Client' ) && \EasyOpt\Psi\Client::baseline_needed();
			return rest_ensure_response( array(
				'success'       => true,
				'connected'     => false,
				'retry'         => false,
				'baseline'      => $baseline,
				'claim'         => ! $baseline,
				'trial_pending' => self::trial_pending(),
			) );
		}
		return self::claim( $got );
	}

	/**
	 * (2.9.0) One mobile test of the site before Cloud switches on. The panel
	 * calls claim() next whatever this answers.
	 */
	public static function baseline() {
		@set_time_limit( 150 ); // phpcs:ignore WordPress.PHP.NoSilencedErrors
		$score = class_exists( '\\EasyOpt\\Psi\\Client' ) ? \EasyOpt\Psi\Client::run_cloud_baseline() : null;
		return rest_ensure_response( array( 'success' => true, 'score' => $score ) );
	}

	/**
	 * (2.9.0) Connect the pending trial without the customer pasting its key.
	 *
	 * The service checks the buyer against Freemius and hands back the key of
	 * that fresh, never-used licence; it then goes through the same connect
	 * as a pasted key. Anything short of that leaves the paste step in place,
	 * with the service's reason. 'retry' tells the panel the licensing side
	 * was only slow, so asking again in a few seconds can still work.
	 */
	public static function claim( $got = null ) {
		$base = array( 'success' => true, 'connected' => false, 'retry' => false );
		if ( EasyOpt_CDN_Cloud::is_connected() ) {
			return rest_ensure_response( array_merge( $base, array( 'connected' => true ) ) );
		}
		$p = get_option( self::PENDING_OPTION );
		if ( ! is_array( $got ) ) {
			// (2.9.0) Kept from trial_started() while the speed test ran.
			$got = is_array( $p ) && self::key_shape_ok( (string) ( $p['key'] ?? '' ) )
				? array( 'key' => (string) $p['key'], 'code' => '', 'message' => '' )
				: self::claim_key();
		}

		if ( '' === $got['key'] ) {
			return rest_ensure_response( $base + array(
				'retry'         => in_array( $got['code'], array( 'not_ready', 'unreachable' ), true ),
				'code'          => $got['code'],
				'message'       => $got['message'],
				'trial_pending' => self::trial_pending(),
			) );
		}

		$r = self::connect_key( $got['key'], 'trial_claim' );
		return rest_ensure_response( array_merge( $base, array(
			'connected'     => ! empty( $r['success'] ),
			'message'       => (string) ( $r['message'] ?? '' ),
			'trial_pending' => self::trial_pending(),
		) ) );
	}

	/**
	 * Ask the service for the pending trial's key.
	 *
	 * @return array { key: string ('' when none), code: string, message: string }
	 */
	private static function claim_key() {
		$p = get_option( self::PENDING_OPTION );
		if ( ! is_array( $p ) || empty( $p['user_id'] ) || empty( $p['email'] ) ) {
			return array( 'key' => '', 'code' => 'no_trial', 'message' => '' );
		}

		$resp = wp_remote_post(
			apply_filters( 'easyopt_cloud_api', EasyOpt_CDN_Cloud::API ) . 'claim',
			array(
				'timeout' => 25,
				'headers' => array( 'Content-Type' => 'application/json' ),
				'body'    => wp_json_encode( array(
					'user_id'      => (string) $p['user_id'],
					'license_id'   => (string) ( $p['license_id'] ?? '' ),
					'email'        => (string) $p['email'],
					'site'         => esc_url_raw( get_site_url() ),
					'install_hash' => EasyOpt_CDN_Cloud::install_hash(),
				) ),
			)
		);
		$body = is_wp_error( $resp ) ? null : json_decode( wp_remote_retrieve_body( $resp ), true );
		$key  = is_array( $body ) && ! empty( $body['ok'] ) ? (string) ( $body['license_key'] ?? '' ) : '';
		if ( self::key_shape_ok( $key ) ) {
			return array( 'key' => $key, 'code' => '', 'message' => '' );
		}
		return array(
			'key'     => '',
			'code'    => is_array( $body ) && ! empty( $body['code'] ) ? (string) $body['code'] : 'unreachable',
			'message' => is_array( $body ) && ! empty( $body['message'] ) ? (string) $body['message'] : '',
		);
	}

	/** The pending trial, or null when connected, never started or too old. */
	private static function trial_pending() {
		$p = get_option( self::PENDING_OPTION );
		if ( ! is_array( $p ) || EasyOpt_CDN_Cloud::is_connected() ) {
			return null;
		}
		if ( time() - (int) ( $p['at'] ?? 0 ) > self::PENDING_TTL ) {
			delete_option( self::PENDING_OPTION );
			return null;
		}
		return array(
			'email' => (string) ( $p['email'] ?? '' ),
			'at'    => (int) $p['at'],
		);
	}

	/* ─────────────────────────────────────────────
	 *  Connect an existing licence
	 * ───────────────────────────────────────────── */

	/**
	 * (2.7.4) Does a pasted key look like one the service issues? A licence key
	 * is "sk_" plus 29 printable characters (32 in all). Mirrors
	 * fxv3_key_shape_ok() on the service, so a mis-paste is answered here, at
	 * once, in plain words. (2.8.2) The fpfree_ account key of the retired
	 * email signup is no longer accepted.
	 */
	public static function key_shape_ok( $key ) {
		return (bool) preg_match( '/^sk_[\x21-\x7e]{29}$/', (string) $key );
	}

	public static function connect( WP_REST_Request $req ) {
		// (2.7.4) Not sanitize_text_field(): it deletes %XX sequences and
		// tag-shaped text, both of which occur in Freemius keys. The stored
		// setting's sanitizer drops only what no key contains (whitespace,
		// non-ASCII), and key_shape_ok() below whitelists the rest.
		$key = EasyOpt_Settings_Registry::sanitize_license_key( $req->get_param( 'license_key' ) );
		if ( '' === $key ) {
			return rest_ensure_response( array(
				'success' => false,
				'code'    => 'empty',
				'message' => __( 'Paste your license key first.', 'easy-optimizer' ),
			) );
		}
		if ( ! self::key_shape_ok( $key ) ) {
			return rest_ensure_response( array(
				'success' => false,
				'code'    => 'invalid_key_format',
				'message' => __( 'That doesn\'t look like a license key. License keys are 32 characters long and start with sk_ — copy the whole key from your trial or purchase email.', 'easy-optimizer' ),
			) );
		}
		return rest_ensure_response( self::connect_key( $key, 'license' ) );
	}

	/**
	 * Connect a well-formed licence key: pasted, or (2.9.0) claimed for a
	 * trial just started in the panel ($mode 'trial_claim').
	 *
	 * @return array { success, code?, plan?, message }
	 */
	private static function connect_key( $key, $mode ) {
		self::track( 'connect_attempted', array( 'mode' => $mode ) );

		$resp = wp_remote_post(
			apply_filters( 'easyopt_cloud_api', EasyOpt_CDN_Cloud::API ) . 'connect',
			array(
				'timeout' => 25,
				'headers' => array( 'Content-Type' => 'application/json' ),
				'body'    => wp_json_encode( array(
					'license_key'  => $key,
					'site'         => esc_url_raw( get_site_url() ),
					'install_hash' => EasyOpt_CDN_Cloud::install_hash(),
				) ),
			)
		);
		$body = is_wp_error( $resp ) ? null : json_decode( wp_remote_retrieve_body( $resp ), true );

		if ( ! is_array( $body ) || empty( $body['ok'] ) ) {
			$code = is_array( $body ) && ! empty( $body['code'] ) ? (string) $body['code'] : ( is_wp_error( $resp ) ? 'unreachable' : 'failed' );
			self::track( 'connect_failed', array( 'reason' => $code ) );
			return array(
				'success' => false,
				'code'    => $code,
				'message' => is_array( $body ) && ! empty( $body['message'] )
					? (string) $body['message']
					: ( is_wp_error( $resp )
						? __( 'Couldn\'t reach Easy Optimizer Pro from this server. Check the site can make outgoing connections, then try again.', 'easy-optimizer' )
						: __( 'Couldn\'t connect that license key. Please try again in a minute.', 'easy-optimizer' ) ),
			);
		}

		self::store_account( $body, (string) ( $body['plan'] ?? 'single' ), $key );
		self::track( 'connect_ok', array( 'plan' => (string) ( $body['plan'] ?? '' ), 'mode' => $mode ) );
		EasyOpt_CDN_Cloud::note_paid( (string) ( $body['plan'] ?? '' ), (int) ( $body['trial_ends_at'] ?? 0 ) );

		return array(
			'success' => true,
			'plan'    => (string) ( $body['plan'] ?? '' ),
			'message' => __( 'Connected. Your images are being optimized.', 'easy-optimizer' ),
		);
	}

	/**
	 * Persist credentials and turn delivery ON.
	 *
	 * img_opt = 1 here is the fix for the single largest funnel loss in
	 * v2.5: users completed payment, licence, activation and provisioning,
	 * then saw nothing happen because delivery defaulted to off behind a
	 * checkbox. Routing it through EasyOpt_Config::set() fires the
	 * save-coordinator, which clears generated CSS and LCP rows.
	 *
	 * There is no probe gate to wait for: the shared endpoint's certificate
	 * is already live, so delivery is safe the moment credentials exist.
	 */
	private static function store_account( array $body, $plan, $license_key = null ) {
		$save = array(
			'easyopt_cloud_account'     => sanitize_key( (string) ( $body['account'] ?? '' ) ),
			'easyopt_cloud_endpoint'    => esc_url_raw( (string) ( $body['endpoint'] ?? '' ) ),
			'easyopt_cloud_plan'        => sanitize_key( $plan ),
			'easyopt_cloud_key'         => (string) ( $body['key'] ?? '' ),
			'easyopt_cloud_salt'        => (string) ( $body['salt'] ?? '' ),
			'easyopt_cloud_fingerprint' => esc_url_raw( get_site_url() ),
			'easyopt_cloud_active'      => 1,
			// (2.6.1) Proof that THIS site owns its seat. /v3/disconnect now
			// requires it before it will release a host from a multi-site
			// licence — otherwise any one site on the licence could strip
			// another's delivery, and stripping the last one hands the whole
			// Freemius seat back.
			'easyopt_cloud_activation_id' => sanitize_text_field( (string) ( $body['activation_id'] ?? '' ) ),
		);
		if ( null !== $license_key ) {
			$save['easyopt_cloud_license_key'] = (string) $license_key;
		}
		// (2.9.1) A trial's site check: see verify().
		$vn = preg_replace( '/[^a-f0-9]/', '', strtolower( (string) ( $body['verify_nonce'] ?? '' ) ) );
		if ( '' !== $vn ) {
			set_transient( self::VERIFY_NONCE, substr( $vn, 0, 64 ), 2 * DAY_IN_SECONDS );
		}
		// A fresh (re)connect clears any prior revoke, so the reconnect prompt and
		// its admin notice disappear the moment a valid licence is connected again.
		delete_option( 'easyopt_cloud_revoked' );
		delete_option( 'easyopt_cloud_revoked_dismissed' );
		delete_option( 'easyopt_cloud_unknown' ); // (2.9.1) see EasyOpt_CDN_Cloud::usage()
		// (2.7.6) The key is in, so stop asking for it.
		delete_option( self::PENDING_OPTION );

		// (2.7.1) Force the connected-account optimization set ON, every connect,
		// regardless of prior state. A connected account is opting into the whole
		// stack — images, edge assets, and the local score-movers that actually
		// shift Lighthouse (Unused CSS inlines critical CSS, which is also what
		// makes edge-served CSS/JS safe: only the deferred sheet leaves origin).
		// Unconditional by design: a reconnect re-asserts the intended config so a
		// site that drifted (or a lapsed trial that fell back) comes back correct.
		// Saved with the credentials below, in one batch, so the save-coordinator
		// clears generated CSS / LCP rows for every change.
		// (audit 06 E1) Pro's own switches only. Delay JavaScript (with
		// jQuery and the site's own scripts) and LCP preload are free and stay as
		// the owner set them: forcing jQuery delay was the classic page-breaker,
		// and it made "+N from Pro" count free settings. The Pro tab suggests
		// Delay JS when it is off. Reduce unused CSS stays: Smart CSS runs
		// inside it (EasyOpt_Cloud_CSS::enabled()).
		$force = array(
			'easyopt_img_opt'                 => 1,        // Images
			'easyopt_cloud_assets'            => 1,        // CSS, JS & fonts from the edge
			'easyopt_unused_css'              => 1,        // Unused CSS…
			'easyopt_unused_css_behavior'     => 'delayed', // …delayed (not async/remove)
			'easyopt_cloud_unused_css'        => 1,        // cloud (headless) Unused CSS
			'easyopt_cloud_css_mode'          => 'remove', // (2.9.0) …in Remove mode. Smart Lazyload Fonts is no longer forced: it does nothing while Smart CSS is on.
		);
		// (2.7.4) ONE save. Each Config::set() was its own option write plus a
		// full save-coordinator pass — about twenty per connect. A single
		// update_many() hands the coordinator the same set of changes once, so
		// it clears generated CSS / LCP rows exactly as before.
		// (2.8.2) Remember what each of these was, once, so Disconnect (or a
		// revoked licence) can put them back. A reconnect keeps the first
		// record: by then the "current" values are our own.
		if ( ! is_array( get_option( EasyOpt_CDN_Cloud::FORCED_OPTION ) ) ) {
			$now  = EasyOpt_Config::get_all();
			$snap = array();
			foreach ( $force as $fk => $fv ) {
				if ( isset( $now[ $fk ] ) && (string) $now[ $fk ] !== (string) $fv ) {
					$snap[ $fk ] = array( 'was' => $now[ $fk ], 'set' => $fv );
				}
			}
			update_option( EasyOpt_CDN_Cloud::FORCED_OPTION, $snap, false );
		}
		// (2.8.2) Note the PageSpeed score on record as "before". (2.9.0) The
		// "after" is the first Pro test, below.
		$was_connected = EasyOpt_CDN_Cloud::is_connected();
		if ( ! $was_connected && class_exists( '\\EasyOpt\\Psi\\Client' ) ) {
			\EasyOpt\Psi\Client::on_cloud_connected();
		}

		EasyOpt_Config::update_many( $save + $force );
		delete_transient( 'easyopt_cloud_maint' );

		// (2.9.0) Speed Report: Pro's first test (day 0) runs at the next sync, in 40 seconds.
		if ( ! $was_connected && class_exists( 'EasyOpt_Speed_Report' ) ) {
			EasyOpt_Speed_Report::on_connected();
		}

		// (2.6.1) PRIME THE USAGE CACHE from the connect response.
		//
		// Deleting the stale transient and leaving it empty meant the panel
		// had nothing to render until the next successful /usage poll — and
		// that poll cannot happen on the very next request, because the panel
		// loads over REST and EasyOpt_CDN_Cloud::usage() refuses to call out
		// on a non-admin, non-cron request. The result was a freshly connected
		// paid site reporting "Delivery is paused" and "Measuring bandwidth"
		// while its images were being served from the CDN correctly.
		//
		// /connect already returns everything needed for an honest first
		// render. used_bytes is genuinely 0 and meter_stale is genuinely 1
		// (the roll-up runs twice a day), so this states nothing we do not
		// know — it just stops the absence of data reading as bad news.
		set_transient( 'easyopt_cloud_usage', array(
			'used_bytes'  => 0,
			'quota_bytes' => (int) ( $body['quota_bytes'] ?? 0 ),
			'images_used' => 0,
			'image_cap'   => (int) ( $body['image_cap'] ?? 0 ),
			'plan'        => (string) $plan,
			'trial_days_left' => (int) ( $body['trial_days_left'] ?? 0 ),
			// (2.7.4) A Freemius trial is a trial from the first render.
			'trial_ends_at'   => (int) ( $body['trial_ends_at'] ?? 0 ),
			'active'      => 1,
			'reason'      => '',
			'period'      => gmdate( 'Y-m' ),
			'meter_stale' => 1,
			'pricing_url' => '',
		), HOUR_IN_SECONDS );

		// CLEAR EVERYTHING GENERATED, every connect: Used CSS, LCP rows,
		// Elementor CSS and the page cache. Without the page-cache wipe the site
		// keeps serving HTML built before the connection and nothing appears to
		// happen. (2.7.2) Unconditional: the save-coordinator only clears Used
		// CSS / LCP when img_opt or cloud_active actually CHANGE, so a reconnect
		// (or a site already on images) kept Used CSS built under the previous
		// config. Font beacon measurements are kept — they describe the page,
		// not the settings.
		EasyOpt_CDN_Cloud::flush_generated();
	}

	/* ─────────────────────────────────────────────
	 *  Usage / disconnect / upgrade
	 * ───────────────────────────────────────────── */

	// No type hint: `WP_REST_Request $req = null` is an implicitly-nullable
	// parameter, deprecated in PHP 8.4. `?WP_REST_Request` would fix it but
	// this is also called internally with no argument, and a bare parameter
	// works identically on every PHP version the plugin supports (§8.11).
	public static function usage( $req = null ) {
		$force = ( $req instanceof WP_REST_Request ) && (bool) $req->get_param( 'force' );
		$u     = EasyOpt_CDN_Cloud::usage( $force );

		return rest_ensure_response( array(
			'connected'   => EasyOpt_CDN_Cloud::is_connected(),
			'delivering'  => EasyOpt_CDN_Cloud::is_delivering(),
			'plan'        => EasyOpt_CDN_Cloud::plan(),
			'account'     => EasyOpt_CDN_Cloud::account(),
			'usage'       => is_array( $u ) ? $u : null,
			'analysis'    => get_option( 'easyopt_cloud_analysis' ) ?: null,
			'trial_pending' => self::trial_pending(),
			// (2.8.2) Settings Cloud switched on that are still on, and the
			// PageSpeed score before and after connecting.
			'forced'      => EasyOpt_CDN_Cloud::forced_settings(),
			'scores'      => class_exists( '\\EasyOpt\\Psi\\Client' ) ? \EasyOpt\Psi\Client::cloud_scores() : null,
			// (2.9.0) Pages with Cloud CSS built, for the Pro tab.
			'css_pages'   => class_exists( 'EasyOpt_Cloud_CSS' ) ? EasyOpt_Cloud_CSS::page_count() : 0,
			// (audit 06) Smart CSS renders this month out of the plan's
			// allowance, and the home page's CSS before and after.
			'css_render'  => class_exists( 'EasyOpt_Cloud_CSS' ) && EasyOpt_Cloud_CSS::enabled() ? self::css_render() : null,
		) );
	}

	/** (audit 06) For usage(): { used, limit, compare } while Smart CSS is on. */
	private static function css_render() {
		$s = EasyOpt_Cloud_CSS::summary();
		return array(
			'used'    => (int) $s['pagesUsed'],
			'limit'   => (int) $s['pagesLimit'],
			'compare' => class_exists( 'EasyOpt_Unused_CSS' ) ? EasyOpt_Unused_CSS::home_css_compare() : null,
		);
	}

	public static function disconnect( $req = null ) {
		// (2.9.1) The optional reason from the Disconnect dialog. It goes to
		// the control plane with the site, so a disconnect is never a mystery;
		// and on the funnel event, when the owner opted in to usage data.
		$reason = $req instanceof WP_REST_Request
			? mb_substr( sanitize_text_field( (string) $req->get_param( 'reason' ) ), 0, 255 )
			: '';
		$meta = array( 'plan' => EasyOpt_CDN_Cloud::plan(), 'source' => 'button' );
		if ( '' !== $reason ) {
			$meta['reason'] = mb_substr( $reason, 0, 255 );
		}
		self::track( 'disconnected', $meta );
		EasyOpt_CDN_Cloud::disconnect( 'button', $reason );
		return rest_ensure_response( array(
			'success' => true,
			'message' => __( 'Disconnected. Images are served from your own server again.', 'easy-optimizer' ),
		) );
	}

	/**
	 * Start an upgrade.
	 *
	 * Under Freemius a purchase cannot be completed server-side — checkout is
	 * hosted. So this returns a URL for the panel to open, and the plan only
	 * changes when Freemius fires a webhook at the control plane. The panel
	 * then polls /cloud/usage and picks up the new plan.
	 *
	 * Deliberately does NOT write any plan state here. A client that could
	 * talk itself into a paid plan would be a free upgrade for anyone who
	 * can open devtools.
	 */
	public static function upgrade( WP_REST_Request $req ) {
		$plan = sanitize_key( (string) $req->get_param( 'plan' ) );
		// (2.7.4) A Freemius trial connects with its licence key; the service
		// upgrades that licence in place.
		$auth = array( 'license_key' => (string) EasyOpt_Config::get( 'cloud_license_key', '' ) );
		$resp = wp_remote_post(
			apply_filters( 'easyopt_cloud_api', EasyOpt_CDN_Cloud::API ) . 'upgrade',
			array(
				'timeout' => 20,
				'headers' => array( 'Content-Type' => 'application/json' ),
				'body'    => wp_json_encode( $auth + array(
					'plan' => $plan ? $plan : 'single',
				) ),
			)
		);
		$body = is_wp_error( $resp ) ? null : json_decode( wp_remote_retrieve_body( $resp ), true );

		if ( ! is_array( $body ) || empty( $body['ok'] ) || empty( $body['checkout_url'] ) ) {
			return rest_ensure_response( array(
				'success' => false,
				'code'    => is_array( $body ) ? (string) ( $body['code'] ?? 'failed' ) : 'failed',
				'message' => is_array( $body ) && ! empty( $body['message'] )
					? (string) $body['message']
					: __( 'Could not open checkout. Please try again in a moment.', 'easy-optimizer' ),
			) );
		}

		self::track( 'upgrade_started', array( 'plan' => $plan ) );

		return rest_ensure_response( array(
			'success'      => true,
			'checkout_url' => esc_url_raw( (string) $body['checkout_url'] ),
			'plan'         => (string) ( $body['plan'] ?? $plan ),
		) );
	}

	/**
	 * Called by the panel after the checkout window closes.
	 *
	 * Re-reads entitlement from the control plane. If the webhook has landed
	 * the plan is now paid. (2.8.2) The reconnect that moved a token-based
	 * Trial onto local signing went with the token path: every connected site
	 * already signs locally, so a plan change needs only usage().
	 */
	public static function refresh() {
		EasyOpt_CDN_Cloud::usage( true );
		return self::usage();
	}
}
