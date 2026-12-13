<?php
/**
 * (2.9.0) Speed Report: PageSpeed scores over time, alerts, real visitors
 * and the posts list's Speed column.
 *
 * Free sites see their latest dashboard test here (EasyOpt\Psi\Client).
 * Pro sites (trial or paid) are tested by our control plane on a schedule:
 * this class tells it which pages to test, when the site changed (a plugin
 * update, a settings save) and how the owner wants to be told, and reads
 * the report back. Nothing is tested from this server for Pro.
 *
 * Sync: hourly from EasyOpt_CDN_Cloud::maintain(), daily from its own cron
 * event (so tests keep running when nobody opens wp-admin), and two minutes
 * after a change was recorded.
 *
 * Nothing here runs on a front-end page view. The real-visitor loader is
 * EasyOpt_RUM, which only reads one autoloaded option.
 *
 * @package EasyOptimizer
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class EasyOpt_Speed_Report {

	/** Last sync: tier, pages, latest results, real-visitor page times. Not autoloaded. */
	const OPT = 'easyopt_speed';

	/** Changes on the site not yet sent. Not autoloaded. */
	const OPT_EVENTS = 'easyopt_speed_events';

	/** (2.9.0) The last report: { at, stale, data }. Not autoloaded. */
	const OPT_CACHE = 'easyopt_speed_report_cache';

	/** (2.9.0) A kept report older than this is shown, then refreshed. */
	const CACHE_AGE = 15 * MINUTE_IN_SECONDS;

	/** Free posts-list tests waiting for the cron runner (post IDs). */
	const OPT_QUEUE = 'easyopt_speed_queue';

	/** Per-post result of a posts-list test. */
	const META = '_easyopt_speed';

	const CRON_DAILY = 'easyopt_speed_daily';
	const CRON_FLUSH = 'easyopt_speed_flush';
	const CRON_POST  = 'easyopt_speed_post_test';

	/** Pages a paid site can have tested, the home page included. */
	const MAX_PAGES = 5;

	/** (2.9.0) A dashboard test not finished by then is reported as failed. */
	const DASH_JOB_MAX = 15 * MINUTE_IN_SECONDS;

	/** (2.9.0) After connect: the first Pro test starts 40 s later, and its result is fetched until it lands (20 min at most). */
	const FIRST_TEST_AT   = 40;
	const FIRST_TEST_POLL = 90;
	const FIRST_TEST_MAX  = 20 * MINUTE_IN_SECONDS;

	private static $hooked = false;

	/* ─────────────────────────────────────────────
	 *  Boot
	 * ───────────────────────────────────────────── */

	/** wp-admin, cron and WP-CLI. */
	public static function init() {
		if ( self::$hooked ) {
			return;
		}
		self::$hooked = true;

		add_action( self::CRON_DAILY, array( __CLASS__, 'sync' ) );
		add_action( self::CRON_FLUSH, array( __CLASS__, 'sync' ) );
		add_action( self::CRON_POST, array( __CLASS__, 'run_post_queue' ) );
		add_action( 'admin_init', array( __CLASS__, 'admin_init' ) );

		// What changed on the site, for the chart and the drop alert.
		add_action( 'activated_plugin', array( __CLASS__, 'on_plugin_activated' ) );
		add_action( 'deactivated_plugin', array( __CLASS__, 'on_plugin_deactivated' ) );
		add_action( 'upgrader_process_complete', array( __CLASS__, 'on_upgraded' ), 20, 2 );
		add_action( 'switch_theme', array( __CLASS__, 'on_theme_switched' ) );
		add_action( 'easyopt_cache_cleared_all', array( __CLASS__, 'on_cache_cleared' ) );
		// Any settings write: the settings page, a preset, Safe Mode, an import.
		add_action( 'easyopt_settings_saved', array( __CLASS__, 'on_config_saved' ), 30, 3 );

		if ( is_admin() && class_exists( 'EasyOpt_Speed_Column' ) ) {
			EasyOpt_Speed_Column::init();
		}
		// (audit 06) Try it's cron tick.
		if ( class_exists( 'EasyOpt_Try_It' ) ) {
			EasyOpt_Try_It::init();
		}
	}

	/** REST requests: the routes, and the same change hooks (the block editor saves over REST). */
	public static function rest_init() {
		self::init();
		self::routes();
		// (audit 06) Try it, and visitors' script errors.
		if ( class_exists( 'EasyOpt_Try_It' ) ) {
			EasyOpt_Try_It::routes();
		}
		if ( class_exists( 'EasyOpt_JS_Errors' ) ) {
			EasyOpt_JS_Errors::routes();
		}
	}

	public static function admin_init() {
		if ( self::connected() ) {
			if ( ! wp_next_scheduled( self::CRON_DAILY ) ) {
				wp_schedule_event( time() + 600, 'daily', self::CRON_DAILY );
			}
		} elseif ( wp_next_scheduled( self::CRON_DAILY ) ) {
			wp_clear_scheduled_hook( self::CRON_DAILY );
		}

		// Present and autoloaded from the start (empty while tracking is off),
		// so the front-end check never asks the database for a missing option.
		if ( false === get_option( EasyOpt_RUM::OPT ) ) {
			add_option( EasyOpt_RUM::OPT, '', '', true );
		}

		// The suggested privacy-policy text, while real visitors are measured.
		if ( function_exists( 'wp_add_privacy_policy_content' ) && get_option( EasyOpt_RUM::OPT ) ) {
			wp_add_privacy_policy_content( 'Easy Optimizer', self::privacy_text() );
		}
	}

	/* ─────────────────────────────────────────────
	 *  State
	 * ───────────────────────────────────────────── */

	/** A Pro account (trial or paid) is connected to this site. */
	public static function connected() {
		return class_exists( 'EasyOpt_CDN_Cloud' ) && EasyOpt_CDN_Cloud::is_connected();
	}

	public static function state() {
		$s = get_option( self::OPT );
		return is_array( $s ) ? $s : array();
	}

	private static function put_state( array $fields ) {
		update_option( self::OPT, array_merge( self::state(), $fields ), false );
	}

	/**
	 * (2.9.0) New results may be waiting: the kept report is still shown at
	 * once, and the screen fetches a fresh one behind it.
	 */
	private static function report_stale() {
		$c = get_option( self::OPT_CACHE );
		if ( is_array( $c ) && empty( $c['stale'] ) ) {
			$c['stale'] = 1;
			update_option( self::OPT_CACHE, $c, false );
		}
	}

	public static function home() {
		return home_url( '/' );
	}

	/** The pages to test: the home page first, then up to four the owner added. */
	public static function pages() {
		$s     = self::state();
		$home  = self::home();
		$extra = array();
		foreach ( (array) ( $s['my_pages'] ?? array() ) as $u ) {
			$u = (string) $u;
			if ( '' !== $u && $u !== $home && ! in_array( $u, $extra, true ) ) {
				$extra[] = $u;
			}
		}
		return array_merge( array( $home ), array_slice( $extra, 0, self::MAX_PAGES - 1 ) );
	}

	/** The site's UTC offset in seconds now, for "about 6 am" test times. */
	private static function tz() {
		try {
			return (int) wp_timezone()->getOffset( new DateTime( 'now', new DateTimeZone( 'UTC' ) ) );
		} catch ( Exception $e ) {
			return (int) round( (float) get_option( 'gmt_offset', 0 ) * HOUR_IN_SECONDS );
		}
	}

	/** Pro manual tests used today, as last heard from the control plane. */
	private static function pro_tests() {
		$t = self::state()['tests'] ?? array();
		if ( ! is_array( $t ) || ( $t['day'] ?? '' ) !== gmdate( 'Y-m-d' ) ) {
			return array( 'used' => 0, 'limit' => 10 );
		}
		return array( 'used' => (int) $t['used'], 'limit' => (int) $t['limit'] );
	}

	private static function note_tests( $t ) {
		if ( is_array( $t ) && isset( $t['used'], $t['limit'] ) ) {
			self::put_state( array( 'tests' => array( 'used' => (int) $t['used'], 'limit' => (int) $t['limit'], 'day' => gmdate( 'Y-m-d' ) ) ) );
		}
	}

	/* ─────────────────────────────────────────────
	 *  Control plane
	 * ───────────────────────────────────────────── */

	/**
	 * POST to the control plane. Always returns an array with 'ok'; a failure
	 * carries 'code' and a 'message' fit to show.
	 */
	private static function cp( $route, array $body = array(), $timeout = 15 ) {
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
			return array( 'ok' => false, 'code' => 'unreachable', 'message' => __( 'Couldn\'t reach Easy Optimizer\'s servers. Try again in a minute.', 'easy-optimizer' ) );
		}
		$j = json_decode( wp_remote_retrieve_body( $res ), true );
		if ( ! is_array( $j ) ) {
			return array( 'ok' => false, 'code' => 'bad_response', 'message' => __( 'Easy Optimizer\'s servers sent an answer we couldn\'t read. Try again in a minute.', 'easy-optimizer' ) );
		}
		$j['ok'] = ! empty( $j['ok'] );
		if ( ! $j['ok'] && empty( $j['message'] ) ) {
			$j['message'] = __( 'Something went wrong. Try again in a minute.', 'easy-optimizer' );
		}
		return $j;
	}

	/** From maintain(): at most hourly, sooner when changes are waiting. */
	public static function maybe_sync() {
		// (audit 06) Finish a try left running, and add learned
		// exclusions when the owner asked for that.
		if ( class_exists( 'EasyOpt_Try_It' ) ) {
			EasyOpt_Try_It::advance();
		}
		if ( class_exists( 'EasyOpt_JS_Errors' ) ) {
			EasyOpt_JS_Errors::maybe_auto();
		}
		$waiting = get_option( self::OPT_EVENTS );
		if ( time() - (int) ( self::state()['synced_at'] ?? 0 ) < HOUR_IN_SECONDS && empty( $waiting ) ) {
			return;
		}
		self::sync();
	}

	/**
	 * Tell the control plane the pages, settings and changes; keep what it
	 * answers. $prefs are only the alert settings the owner just changed.
	 *
	 * @return array The control plane's answer.
	 */
	public static function sync( $prefs = array() ) {
		if ( ! self::connected() ) {
			return array( 'ok' => false, 'code' => 'not_connected', 'message' => '' );
		}
		$state  = self::state();
		$events = get_option( self::OPT_EVENTS );
		$events = is_array( $events ) ? array_values( $events ) : array();
		$body   = array(
			'pages'      => self::pages(),
			'prefs'      => array_merge( is_array( $prefs ) ? $prefs : array(), array( 'tz' => self::tz() ) ),
			'rum'        => (int) ! empty( $state['rum_on'] ),
			'plugin_ver' => defined( 'EASYOPT_VERSION' ) ? EASYOPT_VERSION : '',
		);
		if ( $events ) {
			$body['events'] = $events;
		}
		$r = self::cp( 'speed/sync', $body, 20 );
		if ( ! $r['ok'] ) {
			self::await_first_test();
			return $r;
		}
		if ( $events ) {
			// Keep anything recorded while this request was out.
			$now  = get_option( self::OPT_EVENTS );
			$left = is_array( $now ) ? array_slice( array_values( $now ), count( $events ) ) : array();
			if ( $left ) {
				update_option( self::OPT_EVENTS, $left, false );
			} else {
				delete_option( self::OPT_EVENTS );
			}
		}
		self::put_state( array(
			'tier'      => sanitize_key( (string) ( $r['tier'] ?? '' ) ),
			'latest'    => is_array( $r['latest'] ?? null ) ? $r['latest'] : array(),
			'home_prev' => is_array( $r['home_prev'] ?? null ) ? $r['home_prev'] : array(),
			'next'      => (int) ( $r['next'] ?? 0 ),
			'drop'      => is_array( $r['drop'] ?? null ) ? $r['drop'] : null,
			'rum_paths' => is_array( $r['rum_paths'] ?? null ) ? $r['rum_paths'] : array(),
			'rum_fast'  => isset( $r['rum_fast'] ) ? (int) $r['rum_fast'] : null,
			'synced_at' => time(),
		) );
		self::note_tests( $r['tests'] ?? null );
		if ( class_exists( 'EasyOpt_RUM' ) ) {
			EasyOpt_RUM::set( (string) ( $r['rum_url'] ?? '' ), (string) ( $r['account'] ?? '' ) );
		}
		self::report_stale();
		self::await_first_test();
		return $r;
	}

	/* ─────────────────────────────────────────────
	 *  What changed on the site
	 * ───────────────────────────────────────────── */

	/** Note a change, to be sent with the next sync (in about two minutes). */
	public static function event( $type, $label = '' ) {
		if ( ! self::connected() ) {
			return;
		}
		$q   = get_option( self::OPT_EVENTS );
		$q   = is_array( $q ) ? $q : array();
		$q[] = array(
			'type'  => (string) $type,
			'label' => mb_substr( wp_strip_all_tags( (string) $label ), 0, 180 ),
			'at'    => time(),
		);
		update_option( self::OPT_EVENTS, array_slice( $q, -30 ), false );
		if ( 'cache_cleared' !== $type && ! wp_next_scheduled( self::CRON_FLUSH ) ) {
			wp_schedule_single_event( time() + 2 * MINUTE_IN_SECONDS, self::CRON_FLUSH );
		}
	}

	private static function plugin_name( $file ) {
		if ( ! function_exists( 'get_plugin_data' ) ) {
			require_once ABSPATH . 'wp-admin/includes/plugin.php';
		}
		$path = WP_PLUGIN_DIR . '/' . $file;
		$data = file_exists( $path ) ? get_plugin_data( $path, false, false ) : array();
		return array(
			'name'    => ! empty( $data['Name'] ) ? (string) $data['Name'] : dirname( (string) $file ),
			'version' => (string) ( $data['Version'] ?? '' ),
		);
	}

	public static function on_plugin_activated( $file ) {
		self::event( 'plugin_activated', self::plugin_name( $file )['name'] );
	}

	public static function on_plugin_deactivated( $file ) {
		self::event( 'plugin_deactivated', self::plugin_name( $file )['name'] );
	}

	public static function on_upgraded( $upgrader, $extra ) {
		if ( ! is_array( $extra ) || 'update' !== ( $extra['action'] ?? '' ) ) {
			return;
		}
		$type = (string) ( $extra['type'] ?? '' );
		if ( 'plugin' === $type ) {
			$files = isset( $extra['plugins'] ) ? (array) $extra['plugins'] : ( isset( $extra['plugin'] ) ? array( $extra['plugin'] ) : array() );
			foreach ( $files as $f ) {
				$p = self::plugin_name( $f );
				/* translators: 1: plugin name, 2: version */
				self::event( 'plugin_updated', '' !== $p['version'] ? sprintf( /* translators: 1: plugin name, 2: version number. */ __( '%1$s updated to %2$s', 'easy-optimizer' ), $p['name'], $p['version'] ) : sprintf( /* translators: %s: plugin name. */ __( '%s updated', 'easy-optimizer' ), $p['name'] ) );
			}
		} elseif ( 'theme' === $type ) {
			$slugs = isset( $extra['themes'] ) ? (array) $extra['themes'] : ( isset( $extra['theme'] ) ? array( $extra['theme'] ) : array() );
			foreach ( $slugs as $slug ) {
				$t = wp_get_theme( $slug );
				/* translators: 1: theme name, 2: version */
				self::event( 'theme_updated', sprintf( /* translators: 1: theme name, 2: version number. */ __( '%1$s (theme) updated to %2$s', 'easy-optimizer' ), $t->get( 'Name' ) ? $t->get( 'Name' ) : $slug, $t->get( 'Version' ) ) );
			}
		} elseif ( 'core' === $type ) {
			$wp_version = '';
			include ABSPATH . WPINC . '/version.php'; // The new version; the global still holds the old one.
			self::event( 'core_updated', (string) $wp_version );
		}
	}

	public static function on_theme_switched( $name ) {
		self::event( 'theme_switched', (string) $name );
	}

	public static function on_cache_cleared() {
		self::event( 'cache_cleared', '' );
	}

	/**
	 * Pro was just connected: the first test runs when the control plane
	 * first hears of the site, at the sync 40 seconds from now. (2.9.0) It
	 * is the only speed test after connect (the dashboard, the Pro tab and
	 * Speed Insights all show it), so its result is fetched every 90 seconds
	 * until it lands instead of at the next hourly sync.
	 */
	public static function on_connected() {
		// (2.9.0) The kept report may be another licence's.
		delete_option( self::OPT_CACHE );
		self::event( 'pro_started', '' );
		self::put_state( array( 'first_wait' => time() ) );
		wp_clear_scheduled_hook( self::CRON_FLUSH );
		wp_schedule_single_event( time() + self::FIRST_TEST_AT, self::CRON_FLUSH );
	}

	/** (2.9.0) The first Pro test after connect is still on its way. */
	public static function first_test_pending() {
		$at = (int) ( self::state()['first_wait'] ?? 0 );
		return $at > 0 && time() - $at < self::FIRST_TEST_MAX && self::connected();
	}

	/** (2.9.0) After a sync: done waiting for the first test, or sync again soon. */
	private static function await_first_test() {
		$at = (int) ( self::state()['first_wait'] ?? 0 );
		if ( ! $at ) {
			return;
		}
		$home = self::latest_home();
		if ( ( isset( $home['mobile'][0] ) && (int) $home['mobile'][0] >= $at ) || time() - $at >= self::FIRST_TEST_MAX ) {
			self::put_state( array( 'first_wait' => 0 ) );
			return;
		}
		if ( ! wp_next_scheduled( self::CRON_FLUSH ) ) {
			wp_schedule_single_event( time() + self::FIRST_TEST_POLL, self::CRON_FLUSH );
		}
	}

	/**
	 * Settings saved from the plugin's pages. The label names the switches
	 * that moved: "Delay JavaScript on, Defer JavaScript off".
	 *
	 * @param string[] $keys Changed option names.
	 */
	public static function on_config_saved( $new, $old, $changed ) {
		self::on_settings_saved( (array) $changed );
	}

	public static function on_settings_saved( $keys ) {
		$names = array(
			'easyopt_cache'             => __( 'Page Cache', 'easy-optimizer' ),
			'easyopt_cache_preload'     => __( 'Cache Warm-up', 'easy-optimizer' ),
			'easyopt_delay_js'          => __( 'Delay JavaScript', 'easy-optimizer' ),
			'easyopt_defer_js'          => __( 'Defer JavaScript', 'easy-optimizer' ),
			'easyopt_unused_css'        => __( 'Remove Unused CSS', 'easy-optimizer' ),
			'easyopt_minify_css'        => __( 'Minify CSS', 'easy-optimizer' ),
			'easyopt_minify_js'         => __( 'Minify JavaScript', 'easy-optimizer' ),
			'easyopt_lazy_images'       => __( 'Lazy Load Images', 'easy-optimizer' ),
			'easyopt_lcp_preload'       => __( 'Preload LCP', 'easy-optimizer' ),
			'easyopt_add_missing_dims'  => __( 'Add Missing Dimensions', 'easy-optimizer' ),
			'easyopt_img_opt'           => __( 'Image Optimizer', 'easy-optimizer' ),
			'easyopt_font_display_swap' => __( 'Font Display Swap', 'easy-optimizer' ),
		);
		$parts = array();
		$other = 0;
		foreach ( (array) $keys as $k ) {
			$k = (string) $k;
			if ( 0 === strpos( $k, 'easyopt_cloud_' ) || 0 === strpos( $k, 'easyopt_psi_' ) || EasyOpt_Config::is_secret_key( $k ) ) {
				continue; // bookkeeping and keys, not a change to how pages are built
			}
			if ( isset( $names[ $k ] ) ) {
				$on      = (int) EasyOpt_Config::get( $k ) === 1;
				$parts[] = $names[ $k ] . ' ' . ( $on ? __( 'on', 'easy-optimizer' ) : __( 'off', 'easy-optimizer' ) );
			} else {
				$other++;
			}
		}
		if ( ! $parts && ! $other ) {
			return;
		}
		if ( $other ) {
			/* translators: %d: number of settings */
			$parts[] = $parts ? sprintf( /* translators: %d: number of other settings. */ _n( '%d more', '%d more', $other, 'easy-optimizer' ), $other ) : sprintf( /* translators: %d: number of settings. */ _n( '%d setting', '%d settings', $other, 'easy-optimizer' ), $other );
		}
		self::event( 'eo_settings', implode( ', ', $parts ) );
	}

	/* ─────────────────────────────────────────────
	 *  REST
	 * ───────────────────────────────────────────── */

	public static function routes() {
		$admin = function () {
			return current_user_can( 'manage_options' );
		};
		$ns = 'easyopt/v1';
		register_rest_route( $ns, '/speed/report', array( 'methods' => 'GET', 'callback' => array( __CLASS__, 'rest_report' ), 'permission_callback' => $admin ) );
		register_rest_route( $ns, '/speed/summary', array( 'methods' => 'GET', 'callback' => array( __CLASS__, 'rest_summary' ), 'permission_callback' => $admin ) );
		register_rest_route( $ns, '/speed/prefs', array( 'methods' => 'POST', 'callback' => array( __CLASS__, 'rest_prefs' ), 'permission_callback' => $admin ) );
		register_rest_route( $ns, '/speed/test', array( 'methods' => 'POST', 'callback' => array( __CLASS__, 'rest_test' ), 'permission_callback' => $admin ) );
		register_rest_route( $ns, '/speed/job', array( 'methods' => 'GET', 'callback' => array( __CLASS__, 'rest_job' ), 'permission_callback' => $admin ) );
		register_rest_route( $ns, '/speed/posts', array( 'methods' => 'GET', 'callback' => array( __CLASS__, 'rest_posts' ), 'permission_callback' => $admin ) );
		register_rest_route( $ns, '/speed/posts/test', array( 'methods' => 'POST', 'callback' => array( __CLASS__, 'rest_posts_test' ), 'permission_callback' => $admin ) );
		register_rest_route( $ns, '/speed/posts/monitor', array( 'methods' => 'POST', 'callback' => array( __CLASS__, 'rest_posts_monitor' ), 'permission_callback' => $admin ) );
	}

	/** What every view needs, whatever the plan. */
	private static function base() {
		$psi    = class_exists( '\\EasyOpt\\Psi\\Client' ) ? \EasyOpt\Psi\Client::rest_data()->get_data() : array();
		$cloud  = class_exists( '\\EasyOpt\\Psi\\Client' ) ? \EasyOpt\Psi\Client::cloud_scores() : null;
		$before = array();
		// 'results' is an empty object (not an array) until the first test.
		$results = isset( $psi['results'] ) && is_array( $psi['results'] ) ? $psi['results'] : array();
		foreach ( array( 'mobile', 'desktop' ) as $d ) {
			if ( isset( $results[ $d ]['before']['score'] ) ) {
				$before[ $d ] = (int) $results[ $d ]['before']['score'];
			}
		}
		return array(
			'host'      => (string) wp_parse_url( self::home(), PHP_URL_HOST ),
			'home'      => self::home(),
			'tz'        => self::tz(),
			'free'      => $psi,
			// "Before Easy Optimizer" (the dashboard's baseline) and "before Pro".
			'before'    => (object) $before,
			'before_pro' => $cloud && ! empty( $cloud['before'] ) ? $cloud['before'] : new stdClass(),
			'pro_since' => $cloud ? (int) $cloud['connected_at'] : 0,
			'rum_on'    => (int) ! empty( self::state()['rum_on'] ),
		);
	}

	public static function rest_report( WP_REST_Request $req ) {
		$base = self::base();
		if ( ! self::connected() ) {
			return rest_ensure_response( $base + array( 'tier' => 'free' ) );
		}
		// (2.9.0) The kept report is answered at once; one that is old or out
		// of date comes back marked `stale`, and the screen asks again with
		// fresh=1 behind it. Asking the control plane took up to 20 seconds.
		$c     = get_option( self::OPT_CACHE );
		$kept  = is_array( $c ) && isset( $c['data'] ) && is_array( $c['data'] ) ? $c['data'] : null;
		$stale = $kept && ( ! empty( $c['stale'] ) || time() - (int) ( $c['at'] ?? 0 ) > self::CACHE_AGE );
		$hit   = $req->get_param( 'fresh' ) ? null : $kept;
		if ( null === $hit ) {
			// The first visit: let the control plane meet this site first.
			if ( empty( self::state()['synced_at'] ) ) {
				self::sync();
			}
			$hit = self::cp( 'speed/report', array( 'days' => 365 ), 20 );
			if ( ! $hit['ok'] ) {
				if ( ! $kept ) {
					return rest_ensure_response( $base + array( 'tier' => 'error', 'message' => (string) $hit['message'] ) );
				}
				$hit   = $kept; // a failed refresh keeps what the screen shows
				$stale = true;
			} else {
				unset( $hit['ok'] );
				update_option( self::OPT_CACHE, array( 'at' => time(), 'stale' => 0, 'data' => $hit ), false );
				self::note_tests( $hit['tests'] ?? null );
				$stale = false;
			}
		}
		if ( $stale ) {
			$hit['stale'] = 1;
		}
		$hit['fixes'] = class_exists( '\\EasyOpt\\Psi\\Client' ) ? \EasyOpt\Psi\Client::fixes_from_audits( $hit['audits'] ?? array() ) : array();
		$hit['has_audits'] = ! empty( $hit['audits'] );
		// (audit 06) Try it, and real visitors' script errors.
		$hit['try']       = class_exists( 'EasyOpt_Try_It' ) ? EasyOpt_Try_It::for_ui() : null;
		$hit['try_opts']  = class_exists( 'EasyOpt_Try_It' ) ? EasyOpt_Try_It::allowed() : array();
		$hit['js_errors'] = class_exists( 'EasyOpt_JS_Errors' ) ? EasyOpt_JS_Errors::report() : null;
		// The control plane only knows addresses; name pages by their titles.
		$titles = array();
		foreach ( (array) ( $hit['pages'] ?? array() ) as $p ) {
			$u  = is_array( $p ) ? (string) ( $p['url'] ?? '' ) : '';
			$id = '' !== $u ? url_to_postid( $u ) : 0;
			if ( $id ) {
				$titles[ $u ] = html_entity_decode( get_the_title( $id ), ENT_QUOTES, 'UTF-8' );
			}
		}
		$hit['titles'] = $titles ? $titles : new stdClass();
		unset( $hit['audits'] );
		return rest_ensure_response( array_merge( $base, $hit ) );
	}

	/** The dashboard line: what the last sync said, no call out. */
	public static function rest_summary() {
		$s    = self::state();
		$home = self::home();
		$base = self::base();
		unset( $base['free'] );
		if ( ! self::connected() ) {
			return rest_ensure_response( $base + array( 'tier' => 'free' ) );
		}
		if ( empty( $s['synced_at'] ) ) {
			self::sync();
			$s = self::state();
		}
		return rest_ensure_response( $base + array(
			'tier'     => (string) ( $s['tier'] ?? '' ),
			'latest'   => $s['latest'][ $home ] ?? new stdClass(),
			'prev'     => ! empty( $s['home_prev'] ) ? $s['home_prev'] : new stdClass(),
			'next'     => (int) ( $s['next'] ?? 0 ),
			'drop'     => $s['drop'] ?? null,
			'rum_fast' => $s['rum_fast'] ?? null,
		) );
	}

	/**
	 * Save the alert settings, the pages to test, or real visitors on/off.
	 * Params: prefs{}, pages[] (paid; added pages, the home page is implied),
	 * add (a URL or a title to add), remove (a URL), rum 0|1.
	 */
	public static function rest_prefs( WP_REST_Request $req ) {
		if ( ! self::connected() ) {
			return new WP_Error( 'easyopt_speed_not_pro', __( 'This needs Easy Optimizer Pro.', 'easy-optimizer' ), array( 'status' => 403 ) );
		}
		$state = self::state();
		$mine  = array_values( array_diff( self::pages(), array( self::home() ) ) );
		$msg   = '';

		$add = trim( (string) $req->get_param( 'add' ) );
		if ( '' !== $add ) {
			if ( 'paid' !== ( $state['tier'] ?? '' ) ) {
				return new WP_Error( 'easyopt_speed_paid', __( 'Testing more pages is part of paid Pro.', 'easy-optimizer' ), array( 'status' => 403 ) );
			}
			$url = self::resolve_page( $add );
			if ( is_wp_error( $url ) ) {
				return $url;
			}
			if ( $url === self::home() || in_array( $url, $mine, true ) ) {
				return new WP_Error( 'easyopt_speed_dupe', __( 'That page is already tested.', 'easy-optimizer' ), array( 'status' => 400 ) );
			}
			if ( count( $mine ) >= self::MAX_PAGES - 1 ) {
				return new WP_Error( 'easyopt_speed_full', __( '5 of 5 pages tested. Remove one to add another.', 'easy-optimizer' ), array( 'status' => 400 ) );
			}
			$mine[] = $url;
			/* translators: %d: pages tested, out of 5 */
			$msg = sprintf( /* translators: %d: this page's number in the list of 5. */ __( 'Added. Its first test runs within a few minutes (%d of 5).', 'easy-optimizer' ), count( $mine ) + 1 );
		}
		$remove = (string) $req->get_param( 'remove' );
		if ( '' !== $remove ) {
			$mine = array_values( array_diff( $mine, array( $remove ) ) );
			$msg  = __( 'Removed. Its results stay in Speed Insights.', 'easy-optimizer' );
		}

		$fields = array( 'my_pages' => $mine );
		$rum    = $req->get_param( 'rum' );
		if ( null !== $rum ) {
			$fields['rum_on'] = (int) (bool) $rum;
			$msg              = $fields['rum_on'] ? __( 'Real-visitor tracking is on. Numbers appear after the first visits, usually within the hour.', 'easy-optimizer' ) : __( 'Real-visitor tracking is off.', 'easy-optimizer' );
		}
		self::put_state( $fields );

		$prefs = $req->get_param( 'prefs' );
		$r     = self::sync( is_array( $prefs ) ? $prefs : array() );
		if ( ! $r['ok'] ) {
			return new WP_Error( 'easyopt_speed_sync', (string) $r['message'], array( 'status' => 502 ) );
		}
		return rest_ensure_response( array( 'ok' => true, 'message' => '' !== $msg ? $msg : __( 'Saved.', 'easy-optimizer' ) ) );
	}

	/** A URL on this site, or the permalink of a published post with that title. */
	private static function resolve_page( $in ) {
		$host = strtolower( (string) wp_parse_url( self::home(), PHP_URL_HOST ) );
		if ( preg_match( '#^https?://#i', $in ) ) {
			$h = strtolower( (string) wp_parse_url( $in, PHP_URL_HOST ) );
			if ( preg_replace( '/^www\./', '', $h ) !== preg_replace( '/^www\./', '', $host ) ) {
				return new WP_Error( 'easyopt_speed_offsite', __( 'That address isn\'t on this site.', 'easy-optimizer' ), array( 'status' => 400 ) );
			}
			return esc_url_raw( preg_replace( '/#.*$/', '', $in ) );
		}
		if ( '/' === substr( $in, 0, 1 ) ) {
			return esc_url_raw( home_url( $in ) );
		}
		$q = new WP_Query( array(
			'post_type'      => self::post_types(),
			'post_status'    => 'publish',
			's'              => $in,
			'posts_per_page' => 1,
			'orderby'        => 'relevance',
			'no_found_rows'  => true,
			'fields'         => 'ids',
		) );
		if ( empty( $q->posts ) ) {
			return new WP_Error( 'easyopt_speed_nomatch', __( 'No published page has that title. Paste its address instead.', 'easy-optimizer' ), array( 'status' => 400 ) );
		}
		return (string) get_permalink( (int) $q->posts[0] );
	}

	/** One manual test. Pro: the control plane, phone and desktop, one run each. */
	public static function rest_test( WP_REST_Request $req ) {
		if ( ! self::connected() ) {
			return new WP_Error( 'easyopt_speed_not_pro', __( 'This needs Easy Optimizer Pro.', 'easy-optimizer' ), array( 'status' => 403 ) );
		}
		$url = (string) $req->get_param( 'url' );
		$url = '' !== $url ? esc_url_raw( $url ) : self::home();
		$r   = self::cp( 'speed/test', array( 'url' => $url ) );
		self::note_tests( $r['tests'] ?? null );
		if ( ! $r['ok'] ) {
			return new WP_Error( 'easyopt_speed_' . sanitize_key( (string) ( $r['code'] ?? 'test' ) ), (string) $r['message'], array( 'status' => 400, 'tests' => $r['tests'] ?? null ) );
		}
		self::report_stale();
		// (2.9.0) The dashboard card shows a home page test as running too.
		if ( $url === self::home() ) {
			self::watch_dash_job( $r['job'] ?? null );
		}
		return rest_ensure_response( array( 'ok' => true, 'job' => $r['job'], 'tests' => $r['tests'] ?? null ) );
	}

	public static function rest_job( WP_REST_Request $req ) {
		if ( ! self::connected() ) {
			return new WP_Error( 'easyopt_speed_not_pro', __( 'This needs Easy Optimizer Pro.', 'easy-optimizer' ), array( 'status' => 403 ) );
		}
		$ids = preg_replace( '/[^a-f0-9,]/', '', (string) $req->get_param( 'jobs' ) );
		$r   = self::cp( 'speed/job', array( 'jobs' => $ids ) );
		if ( ! $r['ok'] ) {
			return new WP_Error( 'easyopt_speed_job', (string) $r['message'], array( 'status' => 502 ) );
		}
		self::note_tests( $r['tests'] ?? null );
		$stale = false;
		foreach ( (array) ( $r['jobs'] ?? array() ) as $id => $j ) {
			self::settle( (string) $id, $j );
			if ( is_array( $j ) && 'done' === ( $j['status'] ?? '' ) ) {
				$stale = true;
			}
		}
		if ( $stale ) {
			self::report_stale();
		}
		return rest_ensure_response( array( 'ok' => true, 'jobs' => $r['jobs'] ?? new stdClass(), 'tests' => $r['tests'] ?? null ) );
	}

	/* ─────────────────────────────────────────────
	 *  (2.9.0) The dashboard's speed card on a Pro site
	 *
	 *  It shows what Speed Insights shows: the latest test of the home
	 *  page, the same daily tests, and its Run speed test starts the same
	 *  test as Run test now. Only the "before" score is still measured on
	 *  this server: only it can show Google the page without Easy Optimizer.
	 * ───────────────────────────────────────────── */

	/** The latest home page rows [t, score, lcp, cls, tbt, …] by device, as last heard. No call out. */
	public static function latest_home() {
		$l = self::state()['latest'][ self::home() ] ?? array();
		return is_array( $l ) ? $l : array();
	}

	/** The findings of the latest phone test of the home page, from the kept report, or null. */
	public static function latest_audits() {
		$c = get_option( self::OPT_CACHE );
		$a = is_array( $c ) ? ( $c['data']['audits'] ?? null ) : null;
		return is_array( $a ) && $a ? $a : null;
	}

	/**
	 * The dashboard's Run speed test: the home page, phone and desktop,
	 * counted in the day's Pro tests. A test already running is not doubled.
	 *
	 * @return true|WP_Error
	 */
	public static function dash_test() {
		$dj = self::state()['dash_job'] ?? null;
		if ( is_array( $dj ) && 'running' === ( $dj['status'] ?? '' ) && time() - (int) $dj['at'] < self::DASH_JOB_MAX ) {
			return true;
		}
		$r = self::cp( 'speed/test', array( 'url' => self::home() ) );
		self::note_tests( $r['tests'] ?? null );
		if ( ! $r['ok'] ) {
			return new WP_Error( 'easyopt_speed_' . sanitize_key( (string) ( $r['code'] ?? 'test' ) ), (string) $r['message'], array( 'status' => 400 ) );
		}
		self::report_stale();
		self::watch_dash_job( $r['job'] ?? null );
		return true;
	}

	/**
	 * What the dashboard card shows on a Pro site, or null on a free one:
	 * after { mobile?, desktop? } in the card's shape, the tests left today,
	 * and the card's test { status, at, message } or null. While a test runs,
	 * asks the control plane about it at most every 5 seconds.
	 */
	public static function dash_data() {
		if ( ! self::connected() ) {
			return null;
		}
		$dj = self::state()['dash_job'] ?? null;
		if ( is_array( $dj ) && 'running' === ( $dj['status'] ?? '' ) ) {
			if ( time() - (int) $dj['at'] >= self::DASH_JOB_MAX ) {
				$dj['status']  = 'error';
				$dj['message'] = __( 'The speed test took too long. Try again.', 'easy-optimizer' );
				self::put_state( array( 'dash_job' => $dj ) );
			} elseif ( false === get_transient( 'easyopt_speed_dash_poll' ) ) {
				// (2.9.1) 20 s between asks and 5 s to answer: with a slow
				// service each 5 s poll held a PHP worker for up to 15 s,
				// about three per open dashboard.
				set_transient( 'easyopt_speed_dash_poll', 1, 20 );
				$r = self::cp( 'speed/job', array( 'jobs' => (string) $dj['id'] ), 5 );
				if ( $r['ok'] ) {
					self::note_tests( $r['tests'] ?? null );
					$j = $r['jobs'][ $dj['id'] ] ?? null;
					self::settle( (string) $dj['id'], $j );
					if ( is_array( $j ) && 'done' === ( $j['status'] ?? '' ) ) {
						self::report_stale();
					}
				}
			}
			$dj = self::state()['dash_job'] ?? null;
		}
		$after = array();
		foreach ( self::latest_home() as $dev => $row ) {
			if ( in_array( $dev, array( 'mobile', 'desktop' ), true ) && is_array( $row ) && isset( $row[0], $row[1], $row[2], $row[3], $row[4] ) ) {
				$after[ $dev ] = array(
					'score'     => (int) $row[1],
					'lcp'       => number_format( (int) $row[2] / 1000, 1 ) . 's',
					'cls'       => number_format( (int) $row[3] / 1000, 3 ),
					'tbt'       => number_format( (int) $row[4] ) . 'ms',
					'tested_at' => (int) $row[0],
					'pro'       => 1,
				);
			}
		}
		$t = self::pro_tests();
		return array(
			'after' => $after,
			'left'  => max( 0, $t['limit'] - $t['used'] ),
			'limit' => $t['limit'],
			'job'   => is_array( $dj ) ? $dj : null,
		);
	}

	/**
	 * (audit 06) For Try it: start one Pro test of the home page,
	 * counted in the day's tests like Run test now.
	 *
	 * @return string|WP_Error The job id.
	 */
	public static function start_home_test() {
		$r = self::cp( 'speed/test', array( 'url' => self::home() ) );
		self::note_tests( $r['tests'] ?? null );
		$id = is_array( $r['job'] ?? null ) ? (string) ( $r['job']['job'] ?? '' ) : '';
		if ( ! $r['ok'] || '' === $id ) {
			return new WP_Error( 'easyopt_speed_' . sanitize_key( (string) ( $r['code'] ?? 'test' ) ), (string) ( $r['message'] ?? '' ), array( 'status' => 400 ) );
		}
		self::report_stale();
		return $id;
	}

	/**
	 * (audit 06) How one test is doing: { status, result?, error? }, or null when
	 * the control plane could not be asked. A finished one is kept as the
	 * page's latest result, as rest_job() does.
	 */
	public static function poll_job( $id ) {
		$r = self::cp( 'speed/job', array( 'jobs' => preg_replace( '/[^a-f0-9]/', '', (string) $id ) ), 10 );
		if ( ! $r['ok'] ) {
			return null;
		}
		self::note_tests( $r['tests'] ?? null );
		$j = $r['jobs'][ $id ] ?? null;
		self::settle( (string) $id, $j );
		if ( is_array( $j ) && 'done' === ( $j['status'] ?? '' ) ) {
			self::report_stale();
		}
		return is_array( $j ) ? $j : array( 'status' => 'unknown' );
	}

	/** (audit 06) Pro tests left today, as last heard. */
	public static function tests_left() {
		$t = self::pro_tests();
		return max( 0, $t['limit'] - $t['used'] );
	}

	/** Remember a home page test the dashboard card shows as running. */
	private static function watch_dash_job( $job ) {
		$id = is_array( $job ) ? (string) ( $job['job'] ?? '' ) : '';
		if ( '' !== $id ) {
			self::put_state( array( 'dash_job' => array( 'id' => $id, 'at' => time(), 'status' => 'running', 'message' => '' ) ) );
		}
	}

	/**
	 * A test the control plane answered about: a finished one's results
	 * become the latest for its page at once (not at the next sync), and
	 * the dashboard card's test learns how it ended.
	 */
	private static function settle( $id, $j ) {
		$st = is_array( $j ) ? (string) ( $j['status'] ?? '' ) : '';
		if ( 'done' === $st ) {
			self::note_result( $j );
		}
		$dj = self::state()['dash_job'] ?? null;
		if ( ! is_array( $dj ) || ( $dj['id'] ?? '' ) !== $id || 'running' !== ( $dj['status'] ?? '' ) ) {
			return;
		}
		if ( 'done' === $st ) {
			$dj['status'] = 'done';
		} elseif ( 'failed' === $st || 'unknown' === $st ) {
			$dj['status'] = 'error';
			/* translators: %s: why the test failed, e.g. "page didn't load" */
			$dj['message'] = sprintf( /* translators: %s: why the test failed. */ __( 'Couldn\'t test the page: %s.', 'easy-optimizer' ), self::friendly_error( is_array( $j ) ? ( $j['error'] ?? '' ) : '' ) );
		} else {
			return;
		}
		self::put_state( array( 'dash_job' => $dj ) );
	}

	/** A finished test's rows become the latest for its page; the home page's last one becomes "the test before". */
	private static function note_result( array $j ) {
		$url = (string) ( $j['url'] ?? '' );
		$res = $j['result'] ?? null;
		if ( '' === $url || ! is_array( $res ) ) {
			return;
		}
		$s      = self::state();
		$latest = is_array( $s['latest'] ?? null ) ? $s['latest'] : array();
		$prev   = is_array( $s['home_prev'] ?? null ) ? $s['home_prev'] : array();
		$seen   = false;
		foreach ( array( 'mobile', 'desktop' ) as $dev ) {
			$row = $res[ $dev ] ?? null;
			if ( ! is_array( $row ) || ! isset( $row[0], $row[1] ) ) {
				continue;
			}
			$old = $latest[ $url ][ $dev ] ?? null;
			if ( is_array( $old ) && (int) ( $old[0] ?? 0 ) >= (int) $row[0] ) {
				continue; // already known
			}
			if ( $url === self::home() && is_array( $old ) ) {
				$prev[ $dev ] = $old;
			}
			$latest[ $url ][ $dev ] = array_values( $row );
			$seen = true;
		}
		if ( $seen ) {
			self::put_state( array( 'latest' => $latest, 'home_prev' => $prev ) );
		}
	}

	/* ─────────────────────────────────────────────
	 *  Posts list
	 * ───────────────────────────────────────────── */

	/** Post types that get the Speed column: public ones with an admin list. */
	public static function post_types() {
		$types = get_post_types( array( 'public' => true, 'show_ui' => true ), 'names' );
		unset( $types['attachment'] );
		return array_values( apply_filters( 'easyopt_speed_post_types', $types ) );
	}

	private static function friendly_error( $code ) {
		$code = (string) $code;
		if ( preg_match( '/^http_(\d{3})$/', $code, $m ) ) {
			/* translators: %s: HTTP status code */
			return sprintf( __( 'page returned %s', 'easy-optimizer' ), $m[1] );
		}
		$map = array(
			'redirected_offsite' => __( 'page redirects to another site', 'easy-optimizer' ),
			'blocked'            => __( 'address isn\'t public', 'easy-optimizer' ),
			'load_failed'        => __( 'page didn\'t load', 'easy-optimizer' ),
			'psi_quota'          => __( 'Google is busy, try later', 'easy-optimizer' ),
			'timeout'            => __( 'it took too long', 'easy-optimizer' ),
			'tests_used'         => __( 'no tests left today', 'easy-optimizer' ),
		);
		if ( isset( $map[ $code ] ) ) {
			return $map[ $code ];
		}
		return 0 === strpos( $code, 'lh_' ) ? __( 'Google couldn\'t test it', 'easy-optimizer' ) : __( 'the test failed', 'easy-optimizer' );
	}

	/** "2.1 s" / "850 ms" / "0.05" from the free test's display strings. */
	private static function num( $s, $cls = false ) {
		$s = strtolower( (string) preg_replace( '/[\s\x{00A0}]+/u', '', (string) $s ) );
		$s = str_replace( ',', '.', $s );
		if ( $cls ) {
			return is_numeric( $s ) ? (int) round( 1000 * (float) $s ) : null;
		}
		if ( preg_match( '/^([\d.]+)(ms|s)$/', $s, $m ) ) {
			return (int) round( 's' === $m[2] ? 1000 * (float) $m[1] : (float) $m[1] );
		}
		return null;
	}

	/** A control-plane row [t, score, lcp, cls, tbt, ...] as the cell's [score, lcp, cls]. */
	private static function row3( $row ) {
		return is_array( $row ) && isset( $row[1] ) ? array( (int) $row[1], (int) $row[2], (int) $row[3] ) : null;
	}

	/**
	 * Everything one Speed cell shows.
	 *
	 * kind: never | queued | testing | draft | failed | once | monitored
	 */
	public static function cell( $post ) {
		$post = get_post( $post );
		if ( ! $post ) {
			return null;
		}
		$out = array( 'id' => (int) $post->ID, 'kind' => 'never' );
		if ( 'publish' !== $post->post_status || ! is_post_publicly_viewable( $post ) || post_password_required( $post ) ) {
			$out['kind'] = 'draft';
			return $out;
		}
		$url   = (string) get_permalink( $post );
		$state = self::state();
		$out['url'] = $url;

		// Visitor timings are kept by path, without the query string, so a
		// plain-permalink address (/?page_id=2) can't be told from the home page.
		$path = (string) wp_parse_url( $url, PHP_URL_PATH );
		if ( '' === (string) wp_parse_url( $url, PHP_URL_QUERY ) && ! empty( $state['rum_paths'][ $path ] ) && is_array( $state['rum_paths'][ $path ] ) ) {
			$out['rum'] = (int) $state['rum_paths'][ $path ][0];
		}

		$m = get_post_meta( $post->ID, self::META, true );
		$m = is_array( $m ) ? $m : array();
		$monitored = self::connected() && in_array( $url, self::pages(), true );
		if ( $monitored ) {
			$out['kind'] = 'monitored';
			$lt          = $state['latest'][ $url ] ?? array();
			$out['ph']   = self::row3( $lt['mobile'] ?? null );
			$out['dk']   = self::row3( $lt['desktop'] ?? null );
			$out['at']   = isset( $lt['mobile'][0] ) ? (int) $lt['mobile'][0] : 0;
			$out['home'] = $url === self::home();
		}
		$s = (string) ( $m['s'] ?? '' );
		// (2.9.1) A free test whose PHP request died mid-test stayed
		// "testing" for good (Pro tests time out in advance_pro_tests()).
		if ( 'testing' === $s && 'free' === ( $m['src'] ?? '' ) && time() - (int) ( $m['at'] ?? 0 ) > 10 * MINUTE_IN_SECONDS ) {
			$m = array( 's' => 'failed', 'err' => 'timeout', 'at' => time() );
			update_post_meta( $post->ID, self::META, $m );
			$s = 'failed';
		}
		if ( in_array( $s, array( 'queued', 'testing' ), true ) ) {
			$out['kind'] = $s;
		} elseif ( 'failed' === $s && ! $monitored ) {
			$out['kind'] = 'failed';
			$out['err']  = self::friendly_error( $m['err'] ?? '' );
		} elseif ( 'done' === $s && ( ! $monitored || (int) ( $m['at'] ?? 0 ) > (int) ( $out['at'] ?? 0 ) ) ) {
			if ( ! $monitored ) {
				$out['kind'] = 'once';
			}
			$out['ph'] = $m['ph'] ?? null;
			$out['dk'] = $m['dk'] ?? null;
			$out['at'] = (int) ( $m['at'] ?? 0 );
		}
		if ( 'monitored' === $out['kind'] && empty( $out['ph'] ) ) {
			$out['kind'] = 'waiting'; // added, first scheduled test not back yet
		}
		return $out;
	}

	/** What the whole column needs besides the cells. */
	public static function column_meta() {
		$connected = self::connected();
		$state     = self::state();
		$tier      = $connected ? (string) ( $state['tier'] ?? 'trial' ) : 'free';
		if ( $connected && in_array( $tier, array( 'trial', 'paid' ), true ) ) {
			$t     = self::pro_tests();
			$left  = max( 0, $t['limit'] - $t['used'] );
			$limit = $t['limit'];
		} else {
			$left  = class_exists( '\\EasyOpt\\Psi\\Client' ) ? (int) \EasyOpt\Psi\Client::tests_left() : 0;
			$limit = 3;
		}
		return array(
			'tier'      => $tier,
			'left'      => $left,
			'limit'     => $limit,
			'monitored' => $connected ? count( self::pages() ) : 0,
			'max'       => self::MAX_PAGES,
			'rum'       => (int) ! empty( $state['rum_on'] ),
			'report'    => admin_url( 'admin.php?page=easy-optimizer&eo_tab=speed' ),
			'pro'       => admin_url( 'admin.php?page=easy-optimizer&eo_tab=flux' ),
		);
	}

	/** Cells for these posts; moves on any test still out. Param: ids (comma list). */
	public static function rest_posts( WP_REST_Request $req ) {
		$ids = array_slice( array_filter( array_map( 'absint', explode( ',', (string) $req->get_param( 'ids' ) ) ) ), 0, 100 );
		self::advance_pro_tests( $ids );
		self::maybe_run_queue_inline();
		$cells = array();
		foreach ( $ids as $id ) {
			if ( current_user_can( 'edit_post', $id ) ) {
				$c = self::cell( $id );
				if ( $c ) {
					$cells[ $id ] = $c;
				}
			}
		}
		return rest_ensure_response( array( 'cells' => (object) $cells, 'meta' => self::column_meta() ) );
	}

	/** Start tests for posts. Param: ids[]. */
	public static function rest_posts_test( WP_REST_Request $req ) {
		$ids = array_slice( array_filter( array_map( 'absint', (array) $req->get_param( 'ids' ) ) ), 0, 20 );
		$r   = self::start_post_tests( $ids );
		return rest_ensure_response( $r + array( 'meta' => self::column_meta() ) );
	}

	/**
	 * Test these posts now (Pro) or queue them (free). Skips drafts and
	 * posts already being tested; stops when today's tests run out.
	 *
	 * @return array { started: int, skipped: int, message: string, cells: {id: cell} }
	 */
	public static function start_post_tests( array $ids ) {
		$pro     = self::connected() && in_array( (string) ( self::state()['tier'] ?? '' ), array( 'trial', 'paid' ), true );
		$left    = $pro ? max( 0, self::pro_tests()['limit'] - self::pro_tests()['used'] ) : ( class_exists( '\\EasyOpt\\Psi\\Client' ) ? (int) \EasyOpt\Psi\Client::tests_left() : 0 );
		$queue   = get_option( self::OPT_QUEUE );
		$queue   = is_array( $queue ) ? $queue : array();
		$started = 0;
		$skipped = 0;
		$down    = false; // (2.9.1) the service did not answer: stop asking for the rest
		$message = '';
		$cells   = array();
		$endless = ! $pro && $left < 0; // own Google key
		if ( ! $pro && ! $endless ) {
			$left = max( 0, $left - count( $queue ) ); // the waiting ones will use theirs
		}
		foreach ( $ids as $id ) {
			if ( ! current_user_can( 'edit_post', $id ) ) {
				continue;
			}
			$c = self::cell( $id );
			if ( ! $c || in_array( $c['kind'], array( 'draft', 'queued', 'testing' ), true ) ) {
				$skipped++;
				continue;
			}
			if ( $down ) {
				$skipped++;
				continue;
			}
			if ( ! $endless && $left <= 0 ) {
				$skipped++;
				/* translators: %d: Pro speed tests a day */
				$message = $pro ? sprintf( /* translators: %d: tests a day. */ __( 'No tests left today. %d more tomorrow.', 'easy-optimizer' ), self::pro_tests()['limit'] ) : __( 'No tests left today. 3 more tomorrow, or 10 a day with Pro.', 'easy-optimizer' );
				continue;
			}
			if ( $pro ) {
				$r = self::cp( 'speed/test', array( 'url' => $c['url'] ) );
				self::note_tests( $r['tests'] ?? null );
				if ( ! $r['ok'] ) {
					$skipped++;
					$message = (string) $r['message'];
					if ( 'tests_used' === ( $r['code'] ?? '' ) ) {
						$left = 0;
					}
					// (2.9.1) 20 posts with the service down cost 20 × 15 s.
					if ( in_array( (string) ( $r['code'] ?? '' ), array( 'unreachable', 'bad_response' ), true ) ) {
						$down = true;
					}
					continue;
				}
				update_post_meta( $id, self::META, array( 's' => 'testing', 'src' => 'pro', 'job' => (string) $r['job']['job'], 'at' => time() ) );
			} else {
				update_post_meta( $id, self::META, array( 's' => 'queued', 'src' => 'free', 'at' => time() ) );
				$queue[] = $id;
			}
			$left--;
			$started++;
			$cells[ $id ] = self::cell( $id );
		}
		if ( ! $pro && $queue ) {
			update_option( self::OPT_QUEUE, array_values( array_unique( $queue ) ), false );
			self::arm_queue();
		}
		if ( '' === $message && $started ) {
			$message = $pro
				/* translators: %d: number of pages */
				? sprintf( _n( '%d page is being tested. Results in about a minute.', '%d pages are being tested. Results in about a minute.', $started, 'easy-optimizer' ), $started )
				/* translators: %d: number of pages */
				: sprintf( _n( '%d page queued. Each test takes about a minute.', '%d pages queued. Each test takes about a minute.', $started, 'easy-optimizer' ), $started );
		}
		return array( 'started' => $started, 'skipped' => $skipped, 'message' => $message, 'cells' => (object) $cells );
	}

	/** Paid: test this post's page every Monday, or stop. Params: id, on. */
	public static function rest_posts_monitor( WP_REST_Request $req ) {
		$id = absint( $req->get_param( 'id' ) );
		if ( ! current_user_can( 'edit_post', $id ) ) {
			return new WP_Error( 'easyopt_speed_forbidden', __( 'You can\'t change this post.', 'easy-optimizer' ), array( 'status' => 403 ) );
		}
		$on  = (bool) $req->get_param( 'on' );
		$sub = new WP_REST_Request( 'POST' );
		if ( $on ) {
			$sub->set_param( 'add', (string) get_permalink( $id ) );
		} else {
			$sub->set_param( 'remove', (string) get_permalink( $id ) );
		}
		$r = self::rest_prefs( $sub );
		if ( is_wp_error( $r ) ) {
			return $r;
		}
		$data = $r->get_data();
		return rest_ensure_response( array(
			'ok'      => true,
			'message' => $on ? $data['message'] : __( 'Stopped. This page keeps its last result.', 'easy-optimizer' ),
			'cell'    => self::cell( $id ),
			'meta'    => self::column_meta(),
		) );
	}

	/** Ask the control plane about Pro tests still out for these posts. */
	private static function advance_pro_tests( array $ids ) {
		$jobs = array();
		foreach ( $ids as $id ) {
			$m = get_post_meta( $id, self::META, true );
			if ( is_array( $m ) && 'testing' === ( $m['s'] ?? '' ) && 'pro' === ( $m['src'] ?? '' ) && ! empty( $m['job'] ) ) {
				if ( time() - (int) $m['at'] > 30 * MINUTE_IN_SECONDS ) {
					update_post_meta( $id, self::META, array( 's' => 'failed', 'err' => 'timeout', 'at' => time() ) );
					continue;
				}
				$jobs[ (string) $m['job'] ] = $id;
			}
		}
		if ( ! $jobs || ! self::connected() ) {
			return;
		}
		$r = self::cp( 'speed/job', array( 'jobs' => implode( ',', array_keys( $jobs ) ) ) );
		if ( ! $r['ok'] ) {
			return;
		}
		self::note_tests( $r['tests'] ?? null );
		foreach ( (array) ( $r['jobs'] ?? array() ) as $jid => $j ) {
			if ( ! isset( $jobs[ $jid ] ) || ! is_array( $j ) ) {
				continue;
			}
			$st = (string) ( $j['status'] ?? '' );
			if ( 'done' === $st ) {
				update_post_meta( $jobs[ $jid ], self::META, array(
					's'   => 'done',
					'src' => 'pro',
					'at'  => time(),
					'ph'  => self::row3( $j['result']['mobile'] ?? null ),
					'dk'  => self::row3( $j['result']['desktop'] ?? null ),
				) );
				self::report_stale();
			} elseif ( in_array( $st, array( 'failed', 'unknown' ), true ) ) {
				update_post_meta( $jobs[ $jid ], self::META, array( 's' => 'failed', 'err' => (string) ( $j['error'] ?? '' ), 'at' => time() ) );
			}
		}
	}

	/* ── Free posts-list tests: one at a time, on cron ── */

	private static function arm_queue() {
		if ( ! wp_next_scheduled( self::CRON_POST ) ) {
			wp_schedule_single_event( time() - 1, self::CRON_POST );
		}
		if ( function_exists( 'spawn_cron' ) ) {
			spawn_cron();
		}
	}

	/** Cron: test the next post in the queue, then come back for the rest. */
	public static function run_post_queue() {
		if ( get_transient( 'easyopt_speed_post_lock' ) ) {
			return;
		}
		$queue = get_option( self::OPT_QUEUE );
		$queue = is_array( $queue ) ? array_values( $queue ) : array();
		if ( ! $queue ) {
			return;
		}
		set_transient( 'easyopt_speed_post_lock', 1, 3 * MINUTE_IN_SECONDS );
		$id = (int) array_shift( $queue );
		update_option( self::OPT_QUEUE, $queue, false );
		$post = get_post( $id );
		if ( $post && class_exists( '\\EasyOpt\\Psi\\Client' ) ) {
			update_post_meta( $id, self::META, array( 's' => 'testing', 'src' => 'free', 'at' => time() ) );
			$r = \EasyOpt\Psi\Client::test_url( (string) get_permalink( $post ) );
			if ( is_wp_error( $r ) ) {
				$err = 'easyopt_quota' === $r->get_error_code() ? 'tests_used' : (string) $r->get_error_message();
				update_post_meta( $id, self::META, array( 's' => 'failed', 'err' => $err, 'at' => time() ) );
			} else {
				$m = array( 's' => 'done', 'src' => 'free', 'at' => time() );
				foreach ( array( 'mobile' => 'ph', 'desktop' => 'dk' ) as $dev => $k ) {
					if ( isset( $r[ $dev ]['score'] ) ) {
						$m[ $k ] = array( (int) $r[ $dev ]['score'], self::num( $r[ $dev ]['lcp'] ?? '' ), self::num( $r[ $dev ]['cls'] ?? '', true ) );
					}
				}
				update_post_meta( $id, self::META, $m );
			}
		}
		delete_transient( 'easyopt_speed_post_lock' );
		if ( $queue ) {
			self::arm_queue();
		}
	}

	/**
	 * Cron that never runs (a firewall blocking the loopback) would leave
	 * the column spinning; the column's poll runs the next test itself.
	 */
	private static function maybe_run_queue_inline() {
		$queue = get_option( self::OPT_QUEUE );
		if ( ! is_array( $queue ) || ! $queue || get_transient( 'easyopt_speed_post_lock' ) ) {
			return;
		}
		$m = get_post_meta( (int) $queue[0], self::META, true );
		if ( is_array( $m ) && time() - (int) ( $m['at'] ?? 0 ) > 30 ) {
			self::run_post_queue();
		}
	}

	/* ─────────────────────────────────────────────
	 *  Privacy
	 * ───────────────────────────────────────────── */

	public static function privacy_text() {
		return '<p class="privacy-policy-tutorial">' . esc_html__( 'This applies while real-visitor tracking is on in Easy Optimizer, Speed Insights.', 'easy-optimizer' ) . '</p>'
			. '<p><strong class="privacy-policy-tutorial">' . esc_html__( 'Suggested text:', 'easy-optimizer' ) . ' </strong>'
			. esc_html__( 'To keep this site fast, we measure how quickly pages load for about 1 in 4 visits. A small script records loading, responsiveness and layout-stability times, the page address (without anything after the ?), and whether you use a phone or a computer, and sends them to our performance service, Easy Optimizer by FluxPress. Your country is worked out from your IP address by the service\'s network and the address is then dropped; it is not stored. No cookies or similar storage are used, nothing is collected from logged-in users, and the timings are only kept as totals: page by page for 90 days and for the whole site for 12 months.', 'easy-optimizer' )
			. ' ' . esc_html__( 'On the same visits, if a script on the page fails, the error message, the script\'s file name and the page address are sent to this website (not to the performance service), kept as totals for 14 days, and used to keep scripts working.', 'easy-optimizer' )
			. '</p>';
	}
}
