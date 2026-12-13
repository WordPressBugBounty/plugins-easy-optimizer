<?php
/**
 * (audit 06) Try it: one click on a "What to fix next" tip.
 *
 * Easy Optimizer Pro only. The setting the tip names is switched on, the home
 * page is tested with a Pro test, and the setting stays only if the phone
 * score went up by KEEP_GAIN or more without the layout shifting more. If
 * not, it goes back to what it was. On a site whose real-visitor tracking
 * catches script errors (EasyOpt_JS_Errors), a kept setting is watched for a
 * day and put back if new errors show up.
 *
 *   start ─▶ before (a fresh "before" test, unless the latest is under 6 h old)
 *         ─▶ wait   (setting on; the home page warms for a minute)
 *         ─▶ after  (the test with the setting on)
 *         ─▶ kept | put_back | failed
 *
 * One try at a time. Each try costs one or two of the day's Pro tests.
 * Advanced by the screen's polling, a one-off cron event and the hourly
 * Speed Insights sync, so it finishes with the screen closed too.
 *
 * @package EasyOptimizer
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class EasyOpt_Try_It {

	/** The current (or last) try. Not autoloaded. */
	const OPT = 'easyopt_try_it';

	const CRON = 'easyopt_try_it_tick';

	/** A home page test newer than this is the "before". */
	const FRESH = 6 * HOUR_IN_SECONDS;

	/** Seconds between switching on and testing: cache, Used CSS and LCP rows rebuild. */
	const WAIT = 60;

	/** A test not finished by then failed. */
	const MAX_TEST = 20 * MINUTE_IN_SECONDS;

	/** Phone points a setting must add to be kept. A single run moves 1-2 points on its own. */
	const KEEP_GAIN = 2;

	/** CLS (x1000) it may add before it is put back. */
	const CLS_SLACK = 50;

	/** A kept setting is watched for new script errors this long. */
	const WATCH = DAY_IN_SECONDS;

	/** Settings a try may switch on. Each is a plain on/off with no files to write. */
	public static function allowed() {
		return array(
			'easyopt_delay_js',
			'easyopt_lcp_preload',
			'easyopt_unused_css',
			'easyopt_add_missing_dims',
			'easyopt_font_display_swap',
			'easyopt_preconnect',
			'easyopt_lazy_images',
		);
	}

	public static function state() {
		$s = get_option( self::OPT );
		return is_array( $s ) ? $s : array();
	}

	private static function put( array $s ) {
		update_option( self::OPT, $s, false );
	}

	public static function running( $s = null ) {
		$s = null === $s ? self::state() : $s;
		return in_array( $s['step'] ?? '', array( 'before', 'wait', 'after' ), true );
	}

	/** wp-admin, cron and REST: the cron tick. */
	public static function init() {
		add_action( self::CRON, array( __CLASS__, 'advance' ) );
	}

	public static function routes() {
		$ns    = 'easyopt/v1';
		$admin = function () {
			return current_user_can( 'manage_options' );
		};
		register_rest_route( $ns, '/speed/try', array(
			array( 'methods' => 'GET', 'callback' => array( __CLASS__, 'rest_get' ), 'permission_callback' => $admin ),
			array( 'methods' => 'POST', 'callback' => array( __CLASS__, 'rest_start' ), 'permission_callback' => $admin ),
		) );
		register_rest_route( $ns, '/speed/try/undo', array( 'methods' => 'POST', 'callback' => array( __CLASS__, 'rest_undo' ), 'permission_callback' => $admin ) );
		register_rest_route( $ns, '/speed/try/clear', array( 'methods' => 'POST', 'callback' => array( __CLASS__, 'rest_clear' ), 'permission_callback' => $admin ) );
	}

	/* ── REST ── */

	public static function rest_get() {
		// The screen asks every 6 s; the control plane is asked at most every 15 s.
		if ( self::running() && false === get_transient( 'easyopt_try_poll' ) ) {
			set_transient( 'easyopt_try_poll', 1, 15 );
			self::advance();
		}
		return rest_ensure_response( array( 'ok' => true, 'try' => self::for_ui(), 'settings' => self::settings_now() ) );
	}

	public static function rest_start( WP_REST_Request $req ) {
		$r = self::start( sanitize_key( (string) $req->get_param( 'opt' ) ) );
		if ( is_wp_error( $r ) ) {
			return $r;
		}
		return rest_ensure_response( array( 'ok' => true, 'try' => self::for_ui(), 'settings' => self::settings_now() ) );
	}

	public static function rest_undo() {
		$s = self::state();
		if ( 'kept' !== ( $s['step'] ?? '' ) ) {
			return new WP_Error( 'easyopt_try_nothing', __( 'There is nothing to undo.', 'easy-optimizer' ), array( 'status' => 400 ) );
		}
		self::put_back( $s, 'undone' );
		return rest_ensure_response( array( 'ok' => true, 'try' => self::for_ui(), 'settings' => self::settings_now() ) );
	}

	public static function rest_clear() {
		if ( ! self::running() ) {
			delete_option( self::OPT );
		}
		return rest_ensure_response( array( 'ok' => true, 'try' => self::for_ui() ) );
	}

	/** The tried setting's value now, for the screen's copy of the settings. */
	private static function settings_now() {
		$opt = (string) ( self::state()['opt'] ?? '' );
		return '' === $opt ? new stdClass() : array( $opt => (string) EasyOpt_Config::get( $opt, 0 ) );
	}

	/* ── The steps ── */

	/** @return true|WP_Error */
	public static function start( $opt ) {
		if ( ! class_exists( 'EasyOpt_Speed_Report' ) || ! EasyOpt_Speed_Report::connected() || ! EasyOpt_CDN_Cloud::is_entitled() ) {
			return new WP_Error( 'easyopt_try_not_pro', __( 'Try it needs Easy Optimizer Pro.', 'easy-optimizer' ), array( 'status' => 403 ) );
		}
		if ( ! in_array( $opt, self::allowed(), true ) ) {
			return new WP_Error( 'easyopt_try_opt', __( 'This tip can\'t be tried automatically. Open its setting instead.', 'easy-optimizer' ), array( 'status' => 400 ) );
		}
		if ( 1 === (int) EasyOpt_Config::get( $opt, 0 ) ) {
			return new WP_Error( 'easyopt_try_on', __( 'That setting is already on.', 'easy-optimizer' ), array( 'status' => 400 ) );
		}
		if ( self::running() ) {
			return new WP_Error( 'easyopt_try_busy', __( 'Another try is still running. Wait for it to finish.', 'easy-optimizer' ), array( 'status' => 409 ) );
		}
		$home = EasyOpt_Speed_Report::latest_home();
		$row  = $home['mobile'] ?? null;
		$base = ( is_array( $row ) && isset( $row[0], $row[1], $row[3] ) && (int) $row[0] > time() - self::FRESH )
			? array( (int) $row[1], (int) $row[3] )
			: null;
		$need = $base ? 1 : 2;
		if ( EasyOpt_Speed_Report::tests_left() < $need ) {
			return new WP_Error( 'easyopt_try_tests', sprintf(
				/* translators: %d: Pro speed tests a try needs. */
				_n( 'Try it needs %d speed test and none are left today. Try again tomorrow.', 'Try it needs %d speed tests and not enough are left today. Try again tomorrow.', $need, 'easy-optimizer' ),
				$need
			), array( 'status' => 400 ) );
		}
		$s = array(
			'opt'  => $opt,
			'was'  => (string) EasyOpt_Config::get( $opt, 0 ),
			'at'   => time(),
			'base' => $base,
			'res'  => null,
			'job'  => '',
			'step' => '',
			'why'  => '',
		);
		if ( $base ) {
			self::switch_on( $s );
		} else {
			$job = EasyOpt_Speed_Report::start_home_test();
			if ( is_wp_error( $job ) ) {
				return $job;
			}
			$s['step']   = 'before';
			$s['job']    = $job;
			$s['job_at'] = time();
			self::put( $s );
		}
		self::tick_later( self::WAIT + 5 );
		return true;
	}

	/** Move a running try on, as far as it can go now. */
	public static function advance() {
		$s = self::state();
		if ( 'kept' === ( $s['step'] ?? '' ) ) {
			self::watch( $s );
			return;
		}
		if ( ! self::running( $s ) ) {
			return;
		}
		if ( ! EasyOpt_Speed_Report::connected() ) {
			self::put_back( $s, 'failed', 'not_pro' );
			return;
		}
		if ( 'wait' === $s['step'] ) {
			if ( time() < (int) $s['on_at'] + self::WAIT ) {
				self::tick_later( (int) $s['on_at'] + self::WAIT - time() + 2 );
				return;
			}
			$job = EasyOpt_Speed_Report::start_home_test();
			if ( is_wp_error( $job ) ) {
				self::put_back( $s, 'failed', 'test' );
				return;
			}
			$s['step']   = 'after';
			$s['job']    = $job;
			$s['job_at'] = time();
			self::put( $s );
			self::tick_later( 120 );
			return;
		}
		// 'before' or 'after': a test is out.
		$j  = EasyOpt_Speed_Report::poll_job( (string) $s['job'] );
		$st = is_array( $j ) ? (string) ( $j['status'] ?? '' ) : '';
		if ( 'done' === $st ) {
			$row = $j['result']['mobile'] ?? null;
			if ( ! is_array( $row ) || ! isset( $row[1], $row[3] ) ) {
				self::put_back( $s, 'failed', 'test' );
				return;
			}
			$pair = array( (int) $row[1], (int) $row[3] );
			if ( 'before' === $s['step'] ) {
				$s['base'] = $pair;
				self::switch_on( $s );
				self::tick_later( self::WAIT + 5 );
				return;
			}
			$s['res'] = $pair;
			$gain     = $pair[0] - (int) $s['base'][0];
			$shift    = $pair[1] - (int) $s['base'][1];
			if ( $gain >= self::KEEP_GAIN && $shift <= self::CLS_SLACK ) {
				$s['step']  = 'kept';
				$s['done']  = time();
				$s['watch'] = class_exists( 'EasyOpt_JS_Errors' ) && EasyOpt_JS_Errors::collecting() ? time() + self::WATCH : 0;
				self::put( $s );
				return;
			}
			self::put_back( $s, 'put_back', $shift > self::CLS_SLACK ? 'shift' : 'gain' );
			return;
		}
		if ( 'failed' === $st || 'unknown' === $st || time() - (int) $s['job_at'] > self::MAX_TEST ) {
			self::put_back( $s, 'failed', 'test' );
			return;
		}
		self::tick_later( 60 );
	}

	/** Switch the setting on and warm the home page for the test. */
	private static function switch_on( array $s ) {
		EasyOpt_Config::update_many( array( $s['opt'] => '1' ) );
		$s['step']  = 'wait';
		$s['on_at'] = time();
		self::put( $s );
		wp_remote_get( home_url( '/' ), array( 'timeout' => 0.01, 'blocking' => false, 'sslverify' => false, 'headers' => array( 'User-Agent' => 'Easy Optimizer warm-up' ) ) );
	}

	/** Put the setting back as it was (if it was switched on) and close the try. */
	private static function put_back( array $s, $step, $why = '' ) {
		if ( ! empty( $s['on_at'] ) && 1 === (int) EasyOpt_Config::get( (string) $s['opt'], 0 ) ) {
			EasyOpt_Config::update_many( array( (string) $s['opt'] => (string) $s['was'] ) );
		}
		$s['step']  = $step;
		$s['why']   = (string) $why;
		$s['done']  = time();
		$s['watch'] = 0;
		self::put( $s );
	}

	/** A kept setting during its day of watching: new script errors put it back. */
	private static function watch( array $s ) {
		if ( empty( $s['watch'] ) ) {
			return;
		}
		if ( 1 !== (int) EasyOpt_Config::get( (string) $s['opt'], 0 ) ) {
			$s['watch'] = 0; // switched off by hand meanwhile
			self::put( $s );
			return;
		}
		if ( class_exists( 'EasyOpt_JS_Errors' ) && EasyOpt_JS_Errors::new_since( (int) $s['on_at'] ) ) {
			self::put_back( $s, 'put_back', 'errors' );
			return;
		}
		if ( time() > (int) $s['watch'] ) {
			$s['watch'] = 0;
			self::put( $s );
		}
	}

	private static function tick_later( $secs ) {
		wp_clear_scheduled_hook( self::CRON );
		wp_schedule_single_event( time() + max( 10, (int) $secs ), self::CRON );
	}

	/** What the screen shows. */
	public static function for_ui() {
		$s = self::state();
		if ( empty( $s['opt'] ) || empty( $s['step'] ) ) {
			return null;
		}
		return array(
			'opt'   => (string) $s['opt'],
			'step'  => (string) $s['step'],
			'why'   => (string) ( $s['why'] ?? '' ),
			'base'  => is_array( $s['base'] ?? null ) ? (int) $s['base'][0] : null,
			'res'   => is_array( $s['res'] ?? null ) ? (int) $s['res'][0] : null,
			'at'    => (int) ( $s['at'] ?? 0 ),
			'done'  => (int) ( $s['done'] ?? 0 ),
			'watch' => (int) ( $s['watch'] ?? 0 ),
		);
	}
}
