<?php
/**
 * (2.9.0) Cloud CSS — Used CSS and Critical CSS from a real browser render.
 *
 * The local engine decides which CSS a page uses from the HTML the server
 * sends, so anything a script adds (menus, sliders, popups, lazy sections)
 * is invisible to it, and that is why its originals have to stay delayed.
 * With Cloud, each Used CSS context is rendered once by the FluxPress render
 * worker: Chrome loads the page, scrolls it, simulates a first interaction,
 * and reports for every selector whether the page used it and whether it was
 * on the first screen. The Used CSS engine then builds the file exactly as
 * before, with the worker's answer deciding each selector:
 *
 *   Remove   — Used CSS inlined, original stylesheets removed.
 *   Critical — first-screen CSS inlined, originals loaded in the background.
 *
 * The answer is keyed by selector hash (norm() below must match the worker's
 * src/selectors.js byte for byte; both test suites check the same fixture).
 * Nothing the worker returns is ever printed into a page.
 *
 * A context without an answer yet is served as it is, and asked for. The
 * answer arrives a minute or two later through a cron tick, which clears that
 * context's Used CSS and page cache so the next visit builds it. When no
 * answer is coming (allowance spent, service off, render failed) the context
 * uses the local engine, delayed, like a site without Cloud.
 *
 * @package EasyOptimizer
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class EasyOpt_Cloud_CSS {

	const OPT        = 'easyopt_cloud_css_jobs';  // base context => request state
	const OPT_STATE  = 'easyopt_cloud_css_state'; // service-wide state
	const OPT_SIG    = 'easyopt_cloud_css_sig';   // what the existing Used CSS files were built for
	const OPT_REDO   = 'easyopt_cloud_css_redo';  // base context => 1: render afresh (forgotten on purpose)
	const HOOK       = 'easyopt_cloud_css_tick';
	const LOCK       = 'easyopt_cloud_css_lock';  // (2.9.1) one tick at a time
	const MAX_AGE    = 30 * DAY_IN_SECONDS;       // re-render a context monthly
	const RETRY_FAIL = DAY_IN_SECONDS;            // a failed render is asked for again after a day
	const MAX_JOBS   = 3000;
	const MAX_EXTRA  = 3;                         // (2.9.1) extra renders per shared type

	/** Per-request cache of loaded answers. */
	private static $loaded = array();

	public static function init() {
		add_action( self::HOOK, array( __CLASS__, 'tick' ) );
		// (2.9.0) A new theme changes the markup on every page: an answer from
		// the old one could call a rule the new theme needs unused. Each page
		// uses the local engine until it is rendered again.
		add_action( 'switch_theme', array( __CLASS__, 'forget_answers' ), 10, 0 );
	}

	/* ── Gates ── */

	/** Cloud is active for this site and its Unused CSS is set to use it. */
	public static function enabled() {
		return class_exists( 'EasyOpt_CDN_Cloud' )
			&& EasyOpt_CDN_Cloud::is_entitled()
			&& (int) EasyOpt_Config::get( 'unused_css', 0 )
			&& (int) EasyOpt_Config::get( 'cloud_unused_css', 0 );
	}

	/** 'remove' or 'critical'. */
	public static function mode() {
		return 'critical' === EasyOpt_Config::get( 'cloud_css_mode', 'remove' ) ? 'critical' : 'remove';
	}

	/** Can a render be asked for right now? */
	public static function available() {
		if ( ! self::enabled() ) {
			return false;
		}
		$s = get_option( self::OPT_STATE );
		if ( ! is_array( $s ) ) {
			return true;
		}
		if ( ! empty( $s['off_until'] ) && (int) $s['off_until'] > time() ) {
			return false;
		}
		if ( ! empty( $s['spent'] ) && gmdate( 'Y-m' ) === $s['spent'] ) {
			return false;
		}
		return true;
	}

	/**
	 * Clear the Used CSS when what it was built for changes: Cloud switched
	 * on or off (trial ended, disconnect), or the Cloud mode changed. A
	 * Critical CSS file must never be served as a full Used CSS, nor the
	 * reverse. One autoloaded option read per request.
	 */
	public static function check_flip() {
		$sig = self::enabled() ? 'cloud:' . self::mode() : 'local';
		if ( get_option( self::OPT_SIG ) === $sig ) {
			return;
		}
		update_option( self::OPT_SIG, $sig, true );
		if ( class_exists( 'EasyOpt_Unused_CSS' ) && method_exists( 'EasyOpt_Unused_CSS', 'clear_used_css_only' ) ) {
			EasyOpt_Unused_CSS::clear_used_css_only();
		}
	}

	/* ── Selector hash (must match fluxcss-worker/src/selectors.js) ── */

	public static function norm( $sel ) {
		$s = (string) preg_replace( '#/\*.*?\*/#s', '', (string) $sel );
		$s = strtolower( $s );
		$s = str_replace( array( '"', "'" ), '', $s );
		$s = trim( (string) preg_replace( '/\s+/', ' ', $s ) );
		$s = (string) preg_replace( '/\s*([>+~,=])\s*/', '$1', $s );
		$s = (string) preg_replace( '/([(\[])\s+/', '$1', $s );
		$s = (string) preg_replace( '/\s+([)\]])/', '$1', $s );
		return str_replace( '::', ':', $s );
	}

	public static function hash( $sel ) {
		return substr( sha1( self::norm( $sel ) ), 0, 12 );
	}

	/* ── Answers on disk ── */

	public static function dir() {
		return trailingslashit( WP_CONTENT_DIR ) . 'cache/easyopt/css/cloud/';
	}

	public static function base( $context ) {
		return (string) preg_replace( '/-mobile$/', '', (string) $context );
	}

	private static function file( $base ) {
		return self::dir() . sanitize_file_name( $base ) . '.json';
	}

	/**
	 * (2.9.0) Pages that have a stored answer, for the Pro tab's "Built for
	 * N pages". One directory listing, read only when the tab's data loads.
	 */
	public static function page_count() {
		$f = glob( self::dir() . '*.json', GLOB_NOSORT );
		return is_array( $f ) ? count( $f ) : 0;
	}

	public static function has_answer( $context ) {
		return is_file( self::file( self::base( $context ) ) );
	}

	/**
	 * (2.9.1) Extra renders of a shared type: '<type>.x<8 hex>', one per page
	 * that showed markup the type's render did not (want_extra()).
	 */
	private static function extra_files( $base ) {
		$f = glob( self::dir() . sanitize_file_name( (string) $base ) . '.x*.json', GLOB_NOSORT );
		return is_array( $f ) ? $f : array();
	}

	/** (2.9.1) The type an extra render belongs to ('product.x1a2b3c4d' → 'product'). */
	public static function owner( $base ) {
		return (string) preg_replace( '/\.x[0-9a-f]{8}$/', '', (string) $base );
	}

	/** (2.9.0) When the stored answer was written (0 = none). */
	public static function answer_time( $context ) {
		$t = @filemtime( self::file( self::base( $context ) ) ); // phpcs:ignore
		return false === $t ? 0 : (int) $t;
	}

	/**
	 * Is the stored answer old enough to ask again (keeping it meanwhile)?
	 * (2.9.1) Or its page changed since (refresh()).
	 */
	public static function answer_is_old( $context ) {
		$t = @filemtime( self::file( self::base( $context ) ) );
		if ( false === $t ) {
			return false;
		}
		if ( $t < time() - self::MAX_AGE ) {
			return true;
		}
		$redo = get_option( self::OPT_REDO );
		return is_array( $redo ) && isset( $redo[ self::base( $context ) ] );
	}

	/**
	 * The answer for one Used CSS context: hash => flags (1 used, 2 first
	 * screen) plus the class and id names the page ever showed.
	 *
	 * A '-mobile' context reads the phone render. Without a separate mobile
	 * cache one Used CSS serves every device, so both renders are merged.
	 *
	 * @return array{v:array<string,int>,c:array<string,int>,i:array<string,int>}|null
	 */
	public static function answer( $context ) {
		$context = (string) $context;
		if ( array_key_exists( $context, self::$loaded ) ) {
			return self::$loaded[ $context ];
		}
		$out  = null;
		$base = self::base( $context );
		$raw  = @file_get_contents( self::file( $base ) ); // phpcs:ignore
		$doc  = is_string( $raw ) ? json_decode( $raw, true ) : null;
		if ( is_array( $doc ) && isset( $doc['result'] ) && is_array( $doc['result'] ) ) {
			// (2.9.1) A shared type's extra renders (want_extra()) add to its answer.
			$results = array( $doc['result'] );
			foreach ( self::extra_files( $base ) as $xf ) {
				$xd = json_decode( (string) @file_get_contents( $xf ), true ); // phpcs:ignore
				if ( is_array( $xd ) && isset( $xd['result'] ) && is_array( $xd['result'] ) ) {
					$results[] = $xd['result'];
				}
			}
			$views = array();
			foreach ( $results as $r ) {
				if ( '-mobile' === substr( $context, -7 ) ) {
					$views[] = $r['mobile'] ?? null;
				} elseif ( (int) EasyOpt_Config::get( 'cache_separate_mobile', 1 ) ) {
					$views[] = $r['desktop'] ?? null;
				} else {
					$views[] = $r['mobile'] ?? null;
					$views[] = $r['desktop'] ?? null;
				}
			}
			$v = array();
			$c = array();
			$i = array();
			$f = null; // (2.9.0) @font-face key => 1 used / 0 unused; null from a worker that did not report fonts
			$cu = array(); // (2.9.0) worker 1.3.0: the characters each view showed, as hex ranges
			$n_views = 0;
			foreach ( $views as $view ) {
				if ( ! is_array( $view ) || ! isset( $view['v'] ) || ! is_array( $view['v'] ) ) {
					continue;
				}
				++$n_views;
				foreach ( $view['v'] as $h => $fl ) {
					$v[ $h ] = ( $v[ $h ] ?? 0 ) | (int) $fl;
				}
				if ( isset( $view['u'] ) && is_string( $view['u'] ) && '' !== $view['u'] ) {
					$cu[] = $view['u'];
				}
				foreach ( (array) ( $view['tok']['c'] ?? array() ) as $n ) {
					$c[ (string) $n ] = 1;
				}
				foreach ( (array) ( $view['tok']['i'] ?? array() ) as $n ) {
					$i[ (string) $n ] = 1;
				}
				if ( isset( $view['f'] ) && is_array( $view['f'] ) ) {
					$f = (array) $f;
					foreach ( $view['f'] as $k => $u ) {
						$f[ (string) $k ] = ( $f[ (string) $k ] ?? 0 ) | ( (int) $u ? 1 : 0 );
					}
				}
			}
			if ( $v ) {
				// 'u' only when every view reported its characters.
				$out = array( 'v' => $v, 'c' => $c, 'i' => $i, 'f' => $f, 'u' => ( $cu && count( $cu ) === $n_views ) ? implode( ',', $cu ) : null );
			}
		}
		self::$loaded[ $context ] = $out;
		return $out;
	}

	/** Forget a context's answer (its page changed). The next visit asks again. */
	public static function forget( $context ) {
		$base = self::base( $context );
		$f    = self::file( $base );
		if ( is_file( $f ) ) {
			@unlink( $f ); // phpcs:ignore
		}
		unset( self::$loaded[ $base ], self::$loaded[ $base . '-mobile' ] );
		$jobs = get_option( self::OPT );
		if ( is_array( $jobs ) && isset( $jobs[ $base ] ) ) {
			if ( 'pending' === ( $jobs[ $base ]['status'] ?? '' ) ) {
				// The service will not start a second render while this one
				// runs, and this one may have loaded the page before the change.
				$jobs[ $base ]['stale'] = 1;
			} else {
				unset( $jobs[ $base ] );
			}
			update_option( self::OPT, $jobs, false );
		}
		self::redo( array( $base ) );
	}

	/**
	 * (2.9.1) A page changed (post saved): render it again, but keep its
	 * answer until the new one lands, and for good when none comes
	 * (allowance spent, service off). forget() dropped it, so a bulk edit
	 * past the month's allowance left those pages without Smart CSS.
	 */
	public static function refresh( $context ) {
		$base = self::base( $context );
		if ( '' === $base ) {
			return;
		}
		$jobs = get_option( self::OPT );
		if ( is_array( $jobs ) && 'pending' === ( $jobs[ $base ]['status'] ?? '' ) ) {
			// May have loaded the page before the change: see forget().
			$jobs[ $base ]['stale'] = 1;
			update_option( self::OPT, $jobs, false );
		}
		self::redo( array( $base ) );
	}

	/**
	 * (2.9.1) An answer that cannot be used (unreadable, or no selectors):
	 * dropped, and the page uses the local engine for a day like a failed
	 * render. forget() asked again at once, forced, and charged, and the same
	 * answer came back on every cache cycle.
	 */
	public static function discard( $context ) {
		$base = self::base( $context );
		$f    = self::file( $base );
		if ( is_file( $f ) ) {
			@unlink( $f ); // phpcs:ignore
		}
		unset( self::$loaded[ $base ], self::$loaded[ $base . '-mobile' ] );
		$jobs = get_option( self::OPT );
		$jobs = is_array( $jobs ) ? $jobs : array();
		if ( 'pending' === ( $jobs[ $base ]['status'] ?? '' ) ) {
			return; // a new render is on its way
		}
		$jobs[ $base ] = array(
			'url'    => (string) ( $jobs[ $base ]['url'] ?? '' ),
			'force'  => 0,
			'status' => 'failed',
			'at'     => time(),
			'job'    => '',
			'tries'  => 0,
			'error'  => 'empty',
		);
		update_option( self::OPT, $jobs, false );
		self::set_state( array( 'last_error' => 'empty' ) );
		do_action( 'easyopt_track_error', 'EO_SMART_CSS', array( 'empty' ) ); // (2.9.1) S1
	}

	/**
	 * (2.9.0) The service keeps each context's last render and hands it back,
	 * free, to an unforced ask: that recovers answer files a cache wipe lost.
	 * An answer forgotten on purpose (page saved, Re-render, theme switch)
	 * must be rendered afresh, so its next ask is forced until it lands.
	 */
	private static function redo( array $bases ) {
		$r = get_option( self::OPT_REDO );
		$r = is_array( $r ) ? $r : array();
		foreach ( $bases as $b ) {
			if ( '' !== (string) $b ) {
				unset( $r[ (string) $b ] );
				$r[ (string) $b ] = 1;
			}
		}
		// (2.9.1) Bounded: the oldest marks go first.
		if ( count( $r ) > self::MAX_JOBS ) {
			$r = array_slice( $r, -self::MAX_JOBS, null, true );
		}
		update_option( self::OPT_REDO, $r, false );
	}

	/**
	 * (2.9.0) "Render again": drop every stored answer and request so each
	 * page is rendered afresh on its next visit. The service state (backoff,
	 * allowance) is kept.
	 *
	 * @return int Answers dropped.
	 */
	public static function forget_answers() {
		$n     = 0;
		$jobs  = get_option( self::OPT );
		$bases = is_array( $jobs ) ? array_keys( $jobs ) : array();
		foreach ( (array) glob( self::dir() . '*.json' ) as $f ) {
			if ( is_file( $f ) && @unlink( $f ) ) { // phpcs:ignore
				$n++;
				$bases[] = basename( $f, '.json' );
			}
		}
		self::$loaded = array();
		// Renders still running are kept, marked stale: see forget().
		$keep = array();
		foreach ( is_array( $jobs ) ? $jobs : array() as $b => $e ) {
			if ( 'pending' === ( $e['status'] ?? '' ) ) {
				$keep[ $b ] = array( 'stale' => 1 ) + $e;
			}
		}
		if ( $keep ) {
			update_option( self::OPT, $keep, false );
		} else {
			delete_option( self::OPT );
		}
		self::redo( $bases );
		return $n;
	}

	/** Every answer and request, on disconnect or a manual reset. */
	public static function forget_all() {
		foreach ( (array) glob( self::dir() . '*.json' ) as $f ) {
			if ( is_file( $f ) ) {
				@unlink( $f ); // phpcs:ignore
			}
		}
		self::$loaded = array();
		delete_option( self::OPT );
		delete_option( self::OPT_STATE );
		delete_option( self::OPT_REDO );
		delete_option( self::LOCK );
		wp_clear_scheduled_hook( self::HOOK );
	}

	/* ── Asking ── */

	/**
	 * Ask for a context to be rendered.
	 *
	 * @param string $context Used CSS context (device suffix allowed).
	 * @param string $url     The page to render.
	 * @param bool   $force   Render again even if an answer exists.
	 * @return bool True when an answer is on its way; false when none is
	 *              coming and the caller should use the local engine.
	 */
	public static function want( $context, $url, $force = false ) {
		if ( ! self::available() || '' === (string) $url ) {
			return false;
		}
		$base = self::base( $context );
		if ( '' === $base || in_array( $base, array( '404', 'search' ), true ) ) {
			return false;
		}
		$jobs = get_option( self::OPT );
		$jobs = is_array( $jobs ) ? $jobs : array();
		$e    = $jobs[ $base ] ?? null;
		if ( is_array( $e ) ) {
			$status = (string) ( $e['status'] ?? '' );
			if ( 'wanted' === $status || 'pending' === $status ) {
				return true;
			}
			if ( 'failed' === $status && (int) ( $e['at'] ?? 0 ) > time() - self::RETRY_FAIL ) {
				return false;
			}
		}
		// (2.9.1) Failed entries do not count: they are dropped after a day.
		if ( ! is_array( $e ) && self::open_count( $jobs ) >= self::MAX_JOBS ) {
			return false;
		}
		if ( ! $force ) {
			$redo  = get_option( self::OPT_REDO );
			$force = is_array( $redo ) && isset( $redo[ $base ] );
		}
		$jobs[ $base ] = array(
			'url'    => esc_url_raw( (string) $url ),
			'force'  => $force ? 1 : 0,
			'status' => 'wanted',
			'at'     => time(),
			'job'    => '',
			'tries'  => 0,
		);
		update_option( self::OPT, $jobs, false );
		if ( ! wp_next_scheduled( self::HOOK ) ) {
			wp_schedule_single_event( time() + 5, self::HOOK );
		}
		return true;
	}

	/**
	 * (2.9.1) A page of a shared type shows markup (classes, ids) the type's
	 * render never saw. Its own markup already keeps those rules; what a
	 * script adds to that markup on load or on a click does not show in it.
	 * The page is rendered as well and its answer merged into the type's
	 * (answer()), at most MAX_EXTRA per type until the type's own render is
	 * renewed (fetch() then drops them).
	 *
	 * @return bool True when a render is on its way.
	 */
	public static function want_extra( $context, $url ) {
		$owner = self::base( $context );
		if ( '' === $owner || '' === (string) $url || self::owner( $owner ) !== $owner ) {
			return false;
		}
		$n    = count( self::extra_files( $owner ) );
		$jobs = get_option( self::OPT );
		foreach ( is_array( $jobs ) ? $jobs : array() as $b => $e ) {
			if ( 0 === strpos( (string) $b, $owner . '.x' ) && 'failed' !== ( $e['status'] ?? '' ) ) {
				$n++;
			}
		}
		if ( $n >= self::MAX_EXTRA ) {
			return false;
		}
		return self::want( $owner . '.x' . substr( md5( (string) $url ), 0, 8 ), $url );
	}

	/* ── The tick: submit, poll, fetch ── */

	private static function api( $route, array $body, $timeout = 15 ) {
		$body['license_key'] = (string) EasyOpt_Config::get( 'cloud_license_key', '' );
		$body['site']        = esc_url_raw( get_site_url() );
		$res = wp_remote_post(
			apply_filters( 'easyopt_cloud_api', EasyOpt_CDN_Cloud::API ) . ltrim( $route, '/' ),
			array(
				'timeout' => $timeout,
				'headers' => array( 'Content-Type' => 'application/json' ),
				'body'    => wp_json_encode( $body ),
			)
		);
		if ( is_wp_error( $res ) ) {
			return null;
		}
		$json = json_decode( wp_remote_retrieve_body( $res ), true );
		return is_array( $json ) ? $json : null;
	}

	private static function set_state( array $fields ) {
		$s = get_option( self::OPT_STATE );
		$s = is_array( $s ) ? $s : array();
		update_option( self::OPT_STATE, array_merge( $s, $fields ), false );
	}

	/** The service said no for every page: drop what was waiting so pages use the local engine. */
	private static function stand_down( array &$jobs, array $state ) {
		self::set_state( $state );
		foreach ( $jobs as $b => $e ) {
			if ( 'wanted' === ( $e['status'] ?? '' ) ) {
				unset( $jobs[ $b ] );
			}
		}
	}

	/** Requests still open (not failed). */
	private static function open_count( array $jobs ) {
		$n = 0;
		foreach ( $jobs as $e ) {
			if ( 'failed' !== ( $e['status'] ?? '' ) ) {
				$n++;
			}
		}
		return $n;
	}

	/**
	 * (2.9.1) Write what this tick changed onto the option as it is now.
	 * want() runs on page renders while a tick waits on the service; the
	 * tick's one write at the end dropped those asks. An entry another
	 * request changed meanwhile keeps that request's version.
	 */
	private static function save_jobs( array $orig, array $jobs ) {
		wp_cache_delete( self::OPT, 'options' );
		$fresh = get_option( self::OPT );
		$fresh = is_array( $fresh ) ? $fresh : array();
		foreach ( array_keys( $orig + $jobs ) as $b ) {
			$was = $orig[ $b ] ?? null;
			$now = $jobs[ $b ] ?? null;
			if ( $was === $now || ( $fresh[ $b ] ?? null ) !== $was ) {
				continue;
			}
			if ( null === $now ) {
				unset( $fresh[ $b ] );
			} else {
				$fresh[ $b ] = $now;
			}
		}
		update_option( self::OPT, $fresh, false );
		return $fresh;
	}

	public static function tick() {
		if ( ! self::enabled() ) {
			return;
		}
		// (2.9.1) One tick at a time: two overlapping ticks submitted the
		// same pages twice. A lock older than five minutes is a dead tick's.
		if ( ! add_option( self::LOCK, time(), '', false ) ) {
			if ( (int) get_option( self::LOCK ) > time() - 5 * MINUTE_IN_SECONDS ) {
				return;
			}
			update_option( self::LOCK, time(), false );
		}
		try {
			self::run_tick();
		} finally {
			delete_option( self::LOCK );
		}
	}

	private static function run_tick() {
		$jobs = get_option( self::OPT );
		$jobs = is_array( $jobs ) ? $jobs : array();
		$orig = $jobs;

		// (2.9.1) A failed request only holds its page back for a day;
		// after that it is dropped rather than kept in the option forever.
		foreach ( $jobs as $base => $e ) {
			if ( 'failed' === ( $e['status'] ?? '' ) && (int) ( $e['at'] ?? 0 ) < time() - self::RETRY_FAIL ) {
				unset( $jobs[ $base ] );
			}
		}

		// (2.9.1) The service asked us to slow down: submit nothing until then.
		$state  = get_option( self::OPT_STATE );
		$paused = is_array( $state ) && (int) ( $state['pause_until'] ?? 0 ) > time();

		// 1. Submit what is waiting, a few per tick.
		$sent = 0;
		foreach ( $jobs as $base => $e ) {
			if ( $paused || 'wanted' !== ( $e['status'] ?? '' ) || $sent >= 10 ) {
				continue;
			}
			$sent++;
			$r = self::api( 'css/submit', array( 'context' => (string) $base, 'url' => (string) $e['url'], 'force' => (int) $e['force'] ) );
			if ( is_array( $r ) && isset( $r['pages_used'], $r['pages_limit'] ) ) {
				self::set_state( array( 'pages_used' => (int) $r['pages_used'], 'pages_limit' => (int) $r['pages_limit'] ) );
			}
			if ( is_array( $r ) && ! empty( $r['ok'] ) && ! empty( $r['job'] ) ) {
				$jobs[ $base ]['job']    = (string) $r['job'];
				$jobs[ $base ]['status'] = 'pending';
				$jobs[ $base ]['at']     = time();
				if ( 'failed' === ( $r['status'] ?? '' ) ) {
					$jobs[ $base ]['status'] = 'failed';
				}
				continue;
			}
			$code = is_array( $r ) ? (string) ( $r['code'] ?? '' ) : '';
			if ( 'rate_limited' === $code ) {
				// (2.9.1) 10 asks every 45 s is above the service's hourly
				// cap: past it, every ask counted as a failed try and pages
				// were marked failed for a day. Pause and keep them waiting.
				self::set_state( array( 'pause_until' => time() + 15 * MINUTE_IN_SECONDS ) );
				break;
			}
			if ( 'allowance' === $code ) {
				self::stand_down( $jobs, array( 'spent' => gmdate( 'Y-m' ) ) );
				break;
			}
			if ( in_array( $code, array( 'not_ready', 'inactive', 'unknown_account', 'site_mismatch' ), true ) ) {
				self::stand_down( $jobs, array( 'off_until' => time() + ( 'not_ready' === $code ? 6 : 1 ) * HOUR_IN_SECONDS, 'reason' => $code ) );
				break;
			}
			if ( 'bad_request' === $code ) {
				$jobs[ $base ]['status'] = 'failed';
				$jobs[ $base ]['at']     = time();
				$jobs[ $base ]['error']  = 'bad_request';
				self::set_state( array( 'last_error' => 'bad_request' ) );
				do_action( 'easyopt_track_error', 'EO_SMART_CSS', array( 'bad_request' ) ); // (2.9.1) S1
				continue;
			}
			// Network trouble: try again next tick, a few times.
			$jobs[ $base ]['tries'] = (int) ( $e['tries'] ?? 0 ) + 1;
			if ( $jobs[ $base ]['tries'] >= 5 ) {
				$jobs[ $base ]['status'] = 'failed';
				$jobs[ $base ]['at']     = time();
				$jobs[ $base ]['error']  = 'unreachable';
				self::set_state( array( 'last_error' => 'unreachable' ) );
			}
		}

		// 2. Poll what is rendering.
		$pending = array();
		foreach ( $jobs as $base => $e ) {
			if ( 'pending' === ( $e['status'] ?? '' ) && ! empty( $e['job'] ) ) {
				$pending[ (string) $e['job'] ] = $base;
			}
		}
		foreach ( array_chunk( array_keys( $pending ), 50 ) as $chunk ) {
			$r = self::api( 'css/status', array( 'jobs' => implode( ',', $chunk ) ) );
			if ( ! is_array( $r ) || empty( $r['ok'] ) || ! isset( $r['jobs'] ) || ! is_array( $r['jobs'] ) ) {
				break;
			}
			foreach ( $r['jobs'] as $id => $st ) {
				$base = $pending[ $id ] ?? null;
				if ( null === $base ) {
					continue;
				}
				$status = (string) ( $st['status'] ?? '' );
				if ( 'done' === $status && ! empty( $jobs[ $base ]['stale'] ) ) {
					// Started before its answer was forgotten: thrown away and
					// asked again, forced, now that nothing runs for it.
					$jobs[ $base ] = array( 'url' => $jobs[ $base ]['url'], 'force' => 1, 'status' => 'wanted', 'at' => time(), 'job' => '', 'tries' => 0 );
				} elseif ( 'done' === $status ) {
					$got = self::fetch( (string) $id, (string) $base, (string) $jobs[ $base ]['url'] );
					if ( true === $got ) {
						unset( $jobs[ $base ] );
					} elseif ( 'empty' === $got ) {
						// (2.9.1) No selectors in it: a failed render, for a day.
						$jobs[ $base ]['status'] = 'failed';
						$jobs[ $base ]['at']     = time();
						$jobs[ $base ]['error']  = 'empty';
						self::set_state( array( 'last_error' => 'empty' ) );
					}
				} elseif ( 'failed' === $status ) {
					$jobs[ $base ]['status'] = 'failed';
					$jobs[ $base ]['at']     = time();
					$jobs[ $base ]['error']  = sanitize_key( (string) ( $st['error'] ?? '' ) );
					self::set_state( array( 'last_error' => '' !== $jobs[ $base ]['error'] ? $jobs[ $base ]['error'] : 'failed' ) );
				} elseif ( 'unknown' === $status ) {
					$jobs[ $base ]['status'] = 'wanted';
					$jobs[ $base ]['job']    = '';
					if ( ! empty( $jobs[ $base ]['stale'] ) ) {
						$jobs[ $base ]['force'] = 1;
						unset( $jobs[ $base ]['stale'] );
					}
				} elseif ( (int) $jobs[ $base ]['at'] < time() - 2 * HOUR_IN_SECONDS ) {
					$jobs[ $base ]['status'] = 'failed';
					$jobs[ $base ]['at']     = time();
				}
			}
		}

		$jobs = self::save_jobs( $orig, $jobs );

		foreach ( $jobs as $e ) {
			$s = (string) ( $e['status'] ?? '' );
			if ( 'wanted' === $s || 'pending' === $s ) {
				if ( ! wp_next_scheduled( self::HOOK ) ) {
					wp_schedule_single_event( time() + 45, self::HOOK );
				}
				break;
			}
		}
	}

	/**
	 * Download one answer, store it, and make the context rebuild.
	 *
	 * @return bool|string True when stored, 'empty' for an answer with no
	 *                     selectors, false to try again next tick.
	 */
	private static function fetch( $job, $base, $url ) {
		$r = self::api( 'css/result', array( 'job' => $job ), 30 );
		if ( ! is_array( $r ) || empty( $r['ok'] ) || ! isset( $r['result'] ) || ! is_array( $r['result'] ) ) {
			return false;
		}
		// (2.9.1) An answer with no selectors is unusable (answer() reads it
		// as none): stored, it was dropped on the next build and asked for
		// again, forced and charged, on every cache cycle.
		$any = false;
		foreach ( array( 'mobile', 'desktop' ) as $view ) {
			if ( ! empty( $r['result'][ $view ]['v'] ) && is_array( $r['result'][ $view ]['v'] ) ) {
				$any = true;
			}
		}
		if ( ! $any ) {
			return 'empty';
		}
		$dir = self::dir();
		if ( ! is_dir( $dir ) ) {
			wp_mkdir_p( $dir );
		}
		$path = self::file( $base );
		$tmp  = $path . '.' . ( function_exists( 'easyopt_tmp_token' ) ? easyopt_tmp_token() : uniqid() ) . '.tmp';
		if ( false === @file_put_contents( $tmp, wp_json_encode( array( 'at' => time(), 'job' => $job, 'url' => $url, 'result' => $r['result'] ) ) ) // phpcs:ignore
			|| ! @rename( $tmp, $path ) ) {
			@unlink( $tmp ); // phpcs:ignore
			return false;
		}
		// (2.9.1) An extra render belongs to its shared type, whose Used CSS
		// is rebuilt. The type's own render landing again (monthly, or asked
		// afresh) drops the extras made against the old one; its pages may
		// ask again.
		$owner = self::owner( $base );
		if ( $owner === $base ) {
			foreach ( self::extra_files( $base ) as $xf ) {
				@unlink( $xf ); // phpcs:ignore
			}
			if ( class_exists( 'EasyOpt_Unused_CSS' ) && method_exists( 'EasyOpt_Unused_CSS', 'forget_cloud_new' ) ) {
				EasyOpt_Unused_CSS::forget_cloud_new( $base );
			}
		}
		unset( self::$loaded[ $owner ], self::$loaded[ $owner . '-mobile' ] );
		$redo = get_option( self::OPT_REDO );
		if ( is_array( $redo ) && isset( $redo[ $base ] ) ) {
			unset( $redo[ $base ] );
			update_option( self::OPT_REDO, $redo, false );
		}

		if ( class_exists( 'EasyOpt_Unused_CSS' ) ) {
			EasyOpt_Unused_CSS::clear_type_used_css( $owner );
			EasyOpt_Unused_CSS::clear_type_used_css( $owner . '-mobile' );
		}
		if ( class_exists( 'EasyOpt_Cache' ) && method_exists( 'EasyOpt_Cache', 'clear_url' ) && '' !== $url ) {
			EasyOpt_Cache::clear_url( $url );
		}
		/** This page's served HTML changes; caches above ours must drop it. */
		do_action( 'easyopt_purge_upstream_url', $url );
		return true;
	}

	/** For the settings page. */
	public static function summary() {
		$s    = get_option( self::OPT_STATE );
		$s    = is_array( $s ) ? $s : array();
		$jobs = get_option( self::OPT );
		$wait = 0;
		$fail = 0;
		foreach ( is_array( $jobs ) ? $jobs : array() as $e ) {
			if ( in_array( $e['status'] ?? '', array( 'wanted', 'pending' ), true ) ) {
				$wait++;
			} elseif ( 'failed' === ( $e['status'] ?? '' ) ) {
				$fail++;
			}
		}
		return array(
			'entitled'   => class_exists( 'EasyOpt_CDN_Cloud' ) && EasyOpt_CDN_Cloud::is_entitled(),
			'pagesUsed'  => (int) ( $s['pages_used'] ?? 0 ),
			'pagesLimit' => (int) ( $s['pages_limit'] ?? 0 ),
			'spent'      => ! empty( $s['spent'] ) && gmdate( 'Y-m' ) === $s['spent'],
			'rendering'  => $wait,
			'ready'      => count( (array) glob( self::dir() . '*.json' ) ),
			// (2.9.1) Pages whose render failed (they use the local engine
			// for a day) and why the last one did.
			'failed'     => $fail,
			'lastError'  => $fail ? sanitize_key( (string) ( $s['last_error'] ?? '' ) ) : '',
			'pausedTill' => (int) ( $s['pause_until'] ?? 0 ) > time() ? (int) $s['pause_until'] : 0,
		);
	}
}
