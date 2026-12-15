<?php
/**
 * (audit 06 E7) Learned exclusions: script errors from real visitors.
 *
 * Easy Optimizer Pro, only while real-visitor tracking is on and only on
 * pages where Delay JavaScript runs. A few lines in <head> note the page's
 * JavaScript errors (message and script file, at most 5 per page view); the
 * real-visitor script sends them, for the same 1 in 4 measured visits, to
 * this site's own REST route. Nothing goes to Easy Optimizer's servers.
 *
 * Errors are kept as totals for 14 days, at most 50 kinds. From each kind
 * Speed Insights suggests the Delay JavaScript exclusion most likely to fix
 * it: jQuery for "jQuery is not defined", the missing name for "Swiper is
 * not defined" or "….slick is not a function", else the failing file. One
 * click adds it; Undo takes it out. With "Add exclusions for me" on, a
 * suggestion seen AUTO_N times on AUTO_PAGES pages is added at the hourly
 * sync and the site's admin gets an email; (2.9.4) unattended, only jQuery
 * or a file of this site's own that exists on disk, since reports can be
 * made up. A keyword that would match nearly every script is never offered.
 *
 * @package EasyOptimizer
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class EasyOpt_JS_Errors {

	/** key => { f, m, n, mob, pages{}, first, last, gone } Not autoloaded. */
	const OPT = 'easyopt_js_errors';

	/** Exclusions added from errors: key => { kind, kw, at, auto }. Not autoloaded. */
	const LEARNED = 'easyopt_js_learned';

	/** "Add exclusions for me" (1/0). Not autoloaded. */
	const AUTO = 'easyopt_js_errors_auto';

	const MAX_KINDS  = 50;
	const KEEP       = 14 * DAY_IN_SECONDS;
	const MIN_N      = 2;  // reports before a kind is shown with a suggestion
	const AUTO_N     = 5;  // …and before it is added automatically
	const AUTO_PAGES = 2;
	const RATE       = 300; // reports accepted per 10 minutes

	/** Names too common to be a script's own: never offered as an exclusion. */
	const STOP = array( 'undefined', 'null', 'window', 'document', 'this', 'self', 'event', 'require', 'module', 'exports', 'define', 'process', 'global', 'globalthis', 'object', 'function', 'array', 'string', 'promise' );

	/**
	 * (2.9.4) What nearly every <script> tag holds. Delay JavaScript matches an
	 * exclusion anywhere in the tag, inline code included, so a keyword found
	 * in here (content, plugins, script…) would switch Delay off for the whole
	 * site. Reports come from visitors' browsers and can be made up, so such a
	 * keyword is never suggested. The site's own host is checked as well.
	 */
	const BROAD = '<script type="text/javascript" src="https://www./wp-content/plugins/themes/uploads/cache/assets/static/dist/build/vendor/wp-includes/js/" id="-js-extra-after-before-translations" async defer module nomodule crossorigin="anonymous" integrity nonce data-cfasync="false" charset="utf-8" var let const function return window document location ?ver=';

	/* ─────────────────────────────────────────────
	 *  Front end
	 * ───────────────────────────────────────────── */

	/** Real-visitor tracking is on for this Pro site. */
	public static function collecting() {
		$c = get_option( 'easyopt_rum' );
		return is_array( $c ) && ! empty( $c['url'] ) && class_exists( 'EasyOpt_Config' ) && EasyOpt_Config::js_delay_on();
	}

	/** Delay JavaScript runs on this page view. */
	public static function delay_here() {
		return EasyOpt_Config::js_delay_on()
			&& ! ( class_exists( 'EasyOpt_Delay_JS' ) && EasyOpt_Delay_JS::is_url_excluded() );
	}

	/**
	 * wp_head, first: the error catcher, so errors from scripts in <head>
	 * are caught too. Its id starts with easyopt-rum, which keeps it out of
	 * Delay JavaScript (EasyOpt_Delay_JS::get_exclusions()).
	 */
	public static function print_catcher() {
		if ( ! EasyOpt_RUM::measurable() || ! self::delay_here() ) {
			return;
		}
		echo "<script id=\"easyopt-rum-err\">(function(w){var q=w.easyoptRumE=[],k={};w.addEventListener('error',function(e){if(!e||!e.message||q.length>=5)return;var f=String(e.filename||'').split(/[?#]/)[0],m=String(e.message).slice(0,200);if(!f&&/^Script error\\.?$/.test(m))return;if(k[f+m])return;k[f+m]=1;q.push([f.slice(0,300),m]);});})(window);</script>\n";
	}

	/* ─────────────────────────────────────────────
	 *  REST
	 * ───────────────────────────────────────────── */

	public static function routes() {
		$ns    = 'easyopt/v1';
		$admin = function () {
			return current_user_can( 'manage_options' );
		};
		// Public: visitors' browsers send here. Only while tracking is on.
		if ( get_option( 'easyopt_rum' ) ) {
			register_rest_route( $ns, '/rum/errors', array( 'methods' => 'POST', 'callback' => array( __CLASS__, 'rest_ingest' ), 'permission_callback' => '__return_true' ) );
		}
		register_rest_route( $ns, '/speed/errors/apply', array( 'methods' => 'POST', 'callback' => array( __CLASS__, 'rest_apply' ), 'permission_callback' => $admin ) );
		register_rest_route( $ns, '/speed/errors/undo', array( 'methods' => 'POST', 'callback' => array( __CLASS__, 'rest_undo' ), 'permission_callback' => $admin ) );
		register_rest_route( $ns, '/speed/errors/dismiss', array( 'methods' => 'POST', 'callback' => array( __CLASS__, 'rest_dismiss' ), 'permission_callback' => $admin ) );
		register_rest_route( $ns, '/speed/errors/auto', array( 'methods' => 'POST', 'callback' => array( __CLASS__, 'rest_auto' ), 'permission_callback' => $admin ) );
	}

	/**
	 * Body: { p: '/path/', d: 'm'|'d', e: [ [file, message], … ] }, sent with
	 * sendBeacon (text/plain), so it is read raw.
	 */
	public static function rest_ingest( WP_REST_Request $req ) {
		$raw = (string) $req->get_body();
		if ( strlen( $raw ) > 4096 || ! self::collecting() ) {
			return new WP_REST_Response( null, 204 );
		}
		$n = (int) get_transient( 'easyopt_jserr_rate' );
		if ( $n >= self::RATE ) {
			return new WP_REST_Response( null, 204 );
		}
		set_transient( 'easyopt_jserr_rate', $n + 1, 10 * MINUTE_IN_SECONDS );

		$p = json_decode( $raw, true );
		if ( ! is_array( $p ) || ! is_array( $p['e'] ?? null ) ) {
			return new WP_REST_Response( null, 204 );
		}
		$path = self::clean_path( (string) ( $p['p'] ?? '' ) );
		$mob  = 'm' === ( $p['d'] ?? '' ) ? 1 : 0;
		$all  = self::all();
		$now  = time();
		foreach ( array_slice( $p['e'], 0, 5 ) as $e ) {
			if ( ! is_array( $e ) || ! isset( $e[0], $e[1] ) ) {
				continue;
			}
			$file = self::clean_file( (string) $e[0], $path );
			$msg  = trim( preg_replace( '/\s+/', ' ', wp_strip_all_tags( (string) $e[1] ) ) );
			$msg  = preg_replace( '/^Uncaught\s+/i', '', mb_substr( $msg, 0, 200 ) );
			// A script on another host without CORS: no name, no line, nothing to suggest.
			if ( '' === $msg || preg_match( '/^Script error\.?$/i', $msg ) ) {
				continue;
			}
			$key = substr( md5( $file . '|' . $msg ), 0, 12 );
			$row = $all[ $key ] ?? array( 'f' => $file, 'm' => $msg, 'n' => 0, 'mob' => 0, 'pages' => array(), 'first' => $now, 'last' => 0, 'gone' => 0 );
			++$row['n'];
			$row['mob'] += $mob;
			$row['last'] = $now;
			if ( '' !== $path && ( isset( $row['pages'][ $path ] ) || count( $row['pages'] ) < 10 ) ) {
				$row['pages'][ $path ] = (int) ( $row['pages'][ $path ] ?? 0 ) + 1;
			}
			$all[ $key ] = $row;
		}
		self::save( $all );
		return new WP_REST_Response( null, 204 );
	}

	public static function rest_apply( WP_REST_Request $req ) {
		$r = self::apply( sanitize_key( (string) $req->get_param( 'key' ) ), false );
		return is_wp_error( $r ) ? $r : rest_ensure_response( array( 'ok' => true, 'errors' => self::report(), 'settings' => self::settings_now() ) );
	}

	public static function rest_undo( WP_REST_Request $req ) {
		$r = self::undo( sanitize_key( (string) $req->get_param( 'key' ) ) );
		return is_wp_error( $r ) ? $r : rest_ensure_response( array( 'ok' => true, 'errors' => self::report(), 'settings' => self::settings_now() ) );
	}

	public static function rest_dismiss( WP_REST_Request $req ) {
		$key = sanitize_key( (string) $req->get_param( 'key' ) );
		$all = self::all();
		if ( isset( $all[ $key ] ) ) {
			$all[ $key ]['gone'] = time();
			self::save( $all );
		}
		return rest_ensure_response( array( 'ok' => true, 'errors' => self::report() ) );
	}

	public static function rest_auto( WP_REST_Request $req ) {
		update_option( self::AUTO, $req->get_param( 'on' ) ? 1 : 0, false );
		return rest_ensure_response( array( 'ok' => true, 'errors' => self::report() ) );
	}

	private static function settings_now() {
		return array(
			'easyopt_delay_js_exclude'        => (string) EasyOpt_Config::get( 'delay_js_exclude', '' ),
			'easyopt_delay_js_exclude_jquery' => (string) EasyOpt_Config::get( 'delay_js_exclude_jquery', 0 ),
		);
	}

	/* ─────────────────────────────────────────────
	 *  Store
	 * ───────────────────────────────────────────── */

	private static function all() {
		$a = get_option( self::OPT );
		return is_array( $a ) ? $a : array();
	}

	/** Drop kinds not seen for KEEP; keep the MAX_KINDS seen most recently. */
	private static function save( array $all ) {
		$cut = time() - self::KEEP;
		$all = array_filter( $all, function ( $r ) use ( $cut ) {
			return is_array( $r ) && (int) ( $r['last'] ?? 0 ) >= $cut;
		} );
		if ( count( $all ) > self::MAX_KINDS ) {
			uasort( $all, function ( $a, $b ) {
				return (int) $b['last'] - (int) $a['last'];
			} );
			$all = array_slice( $all, 0, self::MAX_KINDS, true );
		}
		update_option( self::OPT, $all, false );
	}

	private static function learned() {
		$l = get_option( self::LEARNED );
		return is_array( $l ) ? $l : array();
	}

	/** A path without its query, ids and addresses (as the collector stores page paths). */
	private static function clean_path( $p ) {
		$p = (string) wp_parse_url( $p, PHP_URL_PATH );
		if ( '' === $p || '/' !== $p[0] ) {
			return '';
		}
		$segs = array_map( function ( $seg ) {
			$dec = rawurldecode( $seg );
			if ( false !== strpos( $dec, '@' ) ) {
				return ':e';
			}
			return preg_match( '/^\d{5,}$/', $dec ) ? ':n' : $seg;
		}, explode( '/', $p ) );
		return mb_substr( implode( '/', $segs ), 0, 180 );
	}

	/** This site's scripts by path, others by host and path; the page itself is 'inline'. */
	private static function clean_file( $f, $page ) {
		if ( '' === $f ) {
			return '';
		}
		$host = (string) wp_parse_url( $f, PHP_URL_HOST );
		$path = (string) wp_parse_url( $f, PHP_URL_PATH );
		$own  = strtolower( (string) wp_parse_url( home_url(), PHP_URL_HOST ) );
		if ( '' === $host || strtolower( $host ) === $own ) {
			$clean = self::clean_path( $path );
			return ( '' === $clean || $clean === $page || ! preg_match( '/\.m?js$/i', $clean ) ) ? 'inline' : $clean;
		}
		return mb_substr( strtolower( $host ) . $path, 0, 200 );
	}

	/* ─────────────────────────────────────────────
	 *  Suggestions
	 * ───────────────────────────────────────────── */

	/**
	 * The Delay JavaScript change most likely to fix one kind of error.
	 *
	 * @return array{kind:string,kw:string,from:string}|null kind 'jquery'
	 *         (Delay's jQuery exclusion) or 'exclude' (a line for its Exclude
	 *         list); from 'name' (the missing name) or 'file' (the failing file).
	 */
	public static function suggest( array $row ) {
		$m = (string) $row['m'];
		$name = '';
		if ( preg_match( '/^(?:ReferenceError:\s*)?([A-Za-z_$][\w$]*) is not defined/', $m, $x )
			|| preg_match( "/Can't find variable: ([A-Za-z_$][\\w$]*)/", $m, $x ) ) {
			$name = $x[1];
		} elseif ( preg_match( '/(?:^|[\s.(])([A-Za-z_$][\w$]*)(?:\(\.\.\.\))? is not a function/', $m, $x ) ) {
			$name = $x[1];
		}
		if ( in_array( $name, array( 'jQuery', '$', 'jquery' ), true ) ) {
			return (int) EasyOpt_Config::get( 'delay_js_exclude_jquery', 0 ) ? null : array( 'kind' => 'jquery', 'kw' => 'jquery', 'from' => 'name' );
		}
		$kw   = '';
		$from = '';
		if ( strlen( $name ) >= 3 && ! in_array( strtolower( $name ), self::STOP, true ) && ! self::too_broad( strtolower( $name ) ) ) {
			$kw   = strtolower( $name );
			$from = 'name';
		} elseif ( '' !== (string) $row['f'] && 'inline' !== $row['f'] && false === strpos( (string) $row['f'], '/cache/easyopt/' ) ) {
			$base = strtolower( basename( (string) $row['f'] ) );
			$kw   = preg_replace( '/(\.min)?\.m?js$/', '', $base );
			$kw   = strlen( $kw ) >= 3 && ! self::too_broad( $base ) ? $base : '';
			$from = 'file';
		}
		if ( '' === $kw || self::excluded( $kw ) ) {
			return null;
		}
		return array( 'kind' => 'exclude', 'kw' => $kw, 'from' => $from );
	}

	/** (2.9.4) A keyword that would match almost every script on the site. */
	private static function too_broad( $kw ) {
		$host = strtolower( (string) wp_parse_url( home_url(), PHP_URL_HOST ) );
		return false !== strpos( self::BROAD . ' ' . $host, $kw );
	}

	/**
	 * (2.9.4) The failing file is one of this site's own and exists on disk.
	 * The hourly sync adds a file on its own only then: a report can name any
	 * file, but it can't put one on the server.
	 */
	private static function own_file( $f ) {
		$f = (string) $f;
		if ( '' === $f || '/' !== $f[0] || false !== strpos( $f, '..' ) || false !== strpos( $f, ':' ) || ! preg_match( '/\.m?js$/i', $f ) ) {
			return false;
		}
		$base = (string) wp_parse_url( site_url( '/' ), PHP_URL_PATH );
		$rel  = ( '' !== $base && '/' !== $base && 0 === strpos( $f, $base ) ) ? substr( $f, strlen( $base ) ) : ltrim( $f, '/' );
		return is_file( ABSPATH . $rel );
	}

	/** Already in Delay JavaScript's Exclude list. */
	private static function excluded( $kw ) {
		$lines = array_map( 'trim', explode( "\n", (string) EasyOpt_Config::get( 'delay_js_exclude', '' ) ) );
		return in_array( $kw, array_map( 'strtolower', $lines ), true );
	}

	/** @return true|WP_Error */
	public static function apply( $key, $auto ) {
		$all = self::all();
		$row = $all[ $key ] ?? null;
		$sug = is_array( $row ) ? self::suggest( $row ) : null;
		if ( ! $sug ) {
			return new WP_Error( 'easyopt_jserr_none', __( 'There is no exclusion to add for this error.', 'easy-optimizer' ), array( 'status' => 400 ) );
		}
		if ( 'jquery' === $sug['kind'] ) {
			EasyOpt_Config::update_many( array( 'easyopt_delay_js_exclude_jquery' => '1' ) );
		} else {
			$list = trim( (string) EasyOpt_Config::get( 'delay_js_exclude', '' ) );
			EasyOpt_Config::update_many( array( 'easyopt_delay_js_exclude' => ( '' === $list ? '' : $list . "\n" ) . $sug['kw'] ) );
		}
		$l         = self::learned();
		$l[ $key ] = array( 'kind' => $sug['kind'], 'kw' => $sug['kw'], 'f' => $row['f'], 'm' => $row['m'], 'at' => time(), 'auto' => $auto ? 1 : 0 );
		update_option( self::LEARNED, $l, false );
		return true;
	}

	/** @return true|WP_Error */
	public static function undo( $key ) {
		$l = self::learned();
		$e = $l[ $key ] ?? null;
		if ( ! is_array( $e ) ) {
			return new WP_Error( 'easyopt_jserr_none', __( 'There is nothing to undo.', 'easy-optimizer' ), array( 'status' => 400 ) );
		}
		if ( 'jquery' === $e['kind'] ) {
			EasyOpt_Config::update_many( array( 'easyopt_delay_js_exclude_jquery' => '0' ) );
		} else {
			$lines = array_filter( array_map( 'trim', explode( "\n", (string) EasyOpt_Config::get( 'delay_js_exclude', '' ) ) ), function ( $line ) use ( $e ) {
				return '' !== $line && strtolower( $line ) !== strtolower( (string) $e['kw'] );
			} );
			EasyOpt_Config::update_many( array( 'easyopt_delay_js_exclude' => implode( "\n", $lines ) ) );
		}
		unset( $l[ $key ] );
		update_option( self::LEARNED, $l, false );
		return true;
	}

	/** Hourly: with "Add exclusions for me" on, add the well-seen suggestions and say so by email. */
	public static function maybe_auto() {
		if ( ! get_option( self::AUTO ) || ! self::collecting() ) {
			return;
		}
		$l     = self::learned();
		$added = array();
		foreach ( self::all() as $key => $row ) {
			if ( isset( $l[ $key ] ) || ! empty( $row['gone'] ) || (int) $row['n'] < self::AUTO_N || count( (array) $row['pages'] ) < self::AUTO_PAGES ) {
				continue;
			}
			$sug = self::suggest( $row );
			// (2.9.4) Unattended, only jQuery or one of this site's own files.
			// A missing name stays a one-click suggestion: an admin reads it first.
			if ( ! $sug || ( 'jquery' !== $sug['kind'] && ! ( 'file' === $sug['from'] && self::own_file( $row['f'] ) ) ) ) {
				continue;
			}
			if ( true === self::apply( $key, true ) ) {
				$added[] = 'jquery' === $sug['kind'] ? __( 'jQuery and WordPress core scripts', 'easy-optimizer' ) : $sug['kw'];
			}
		}
		if ( $added ) {
			$to = (string) get_option( 'admin_email' );
			if ( is_email( $to ) ) {
				wp_mail(
					$to,
					/* translators: %s: site name */
					sprintf( __( '[%s] Easy Optimizer kept a script from being delayed', 'easy-optimizer' ), wp_specialchars_decode( get_bloginfo( 'name' ), ENT_QUOTES ) ),
					sprintf(
						/* translators: 1: scripts, one per line, 2: Speed Insights address */
						__( "Visitors' browsers reported JavaScript errors on pages where Delay JavaScript runs. To stop them, Easy Optimizer added these to Delay JavaScript's exclusions:\n\n%1\$s\n\nTo take one out again, open Speed Insights and click Undo:\n%2\$s", 'easy-optimizer' ),
						implode( "\n", array_map( function ( $a ) {
							return '- ' . $a;
						}, $added ) ),
						admin_url( 'admin.php?page=easy-optimizer&eo_tab=speed' )
					)
				);
			}
		}
	}

	/** Has a kind of error first been seen after $since (for Try it's day of watching)? */
	public static function new_since( $since ) {
		foreach ( self::all() as $row ) {
			// (2.9.4) On two pages at least, as for adding an exclusion, so a
			// couple of made-up reports can't put a kept setting back.
			if ( (int) $row['first'] > (int) $since && (int) $row['n'] >= self::MIN_N
				&& count( (array) $row['pages'] ) >= self::AUTO_PAGES && empty( $row['gone'] ) ) {
				return true;
			}
		}
		return false;
	}

	/* ─────────────────────────────────────────────
	 *  Speed Insights
	 * ───────────────────────────────────────────── */

	/** What the card shows, or null while tracking is off. */
	public static function report() {
		if ( ! get_option( 'easyopt_rum' ) ) {
			return null;
		}
		$all   = self::all();
		$l     = self::learned();
		$items = array();
		foreach ( $all as $key => $row ) {
			if ( isset( $l[ $key ] ) || ! empty( $row['gone'] ) || (int) $row['n'] < self::MIN_N ) {
				continue;
			}
			$sug     = self::suggest( $row );
			$items[] = array(
				'key'   => (string) $key,
				'file'  => (string) $row['f'],
				'msg'   => (string) $row['m'],
				'n'     => (int) $row['n'],
				'mob'   => (int) $row['mob'],
				'pages' => count( (array) $row['pages'] ),
				'page'  => (string) ( array_keys( (array) $row['pages'] )[0] ?? '' ),
				'last'  => (int) $row['last'],
				'fix'   => $sug,
			);
		}
		usort( $items, function ( $a, $b ) {
			return $b['n'] - $a['n'];
		} );
		$done = array();
		foreach ( $l as $key => $e ) {
			$seen   = $all[ $key ]['last'] ?? 0;
			$done[] = array(
				'key'   => (string) $key,
				'kind'  => (string) $e['kind'],
				'kw'    => (string) $e['kw'],
				'file'  => (string) ( $e['f'] ?? '' ),
				'at'    => (int) $e['at'],
				'auto'  => (int) $e['auto'],
				'since' => (int) $seen > (int) $e['at'] ? (int) $seen : 0,
			);
		}
		usort( $done, function ( $a, $b ) {
			return $b['at'] - $a['at'];
		} );
		return array(
			'delay'   => EasyOpt_Config::js_delay_on() ? 1 : 0,
			'auto'    => get_option( self::AUTO ) ? 1 : 0,
			'sample'  => class_exists( 'EasyOpt_RUM' ) ? EasyOpt_RUM::SAMPLE : 4,
			'items'   => array_slice( $items, 0, 10 ),
			'learned' => array_slice( $done, 0, 10 ),
		);
	}
}
