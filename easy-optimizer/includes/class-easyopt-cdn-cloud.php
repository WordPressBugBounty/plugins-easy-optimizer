<?php
/**
 * FluxPress Adaptive Images — v3 cloud client.
 *
 * (2.8.2) The only image CDN client. The v2.5 per-zone service it was built
 * alongside is retired and EasyOpt_CDN is now a thin bridge into this class.
 *
 * ─────────────────────────────────────────────────────────────────────────
 * WHAT IS DIFFERENT FROM EasyOpt_CDN
 *
 *   URL shape   {endpoint}/{account}/{sig}/{processing}/plain/{origin}
 *               The account is a path prefix, so one shared pull zone
 *               serves every tenant. No per-tenant hostname means no
 *               certificate, which means the entire probe gate
 *               (probe_state, warming, ssl_pending, reprobe) is gone —
 *               delivery starts the moment connect returns.
 *
 *   Signing     Local, with the key material /connect returns for a
 *               Freemius licence (trial or paid). Metered by bytes, so
 *               there is no scope for a local key to circumvent, and a
 *               10,000-image site cannot round-trip on every render.
 *               (2.8.2) The Free Plan's token + server-signed URL map is
 *               gone with the Free Plan.
 *
 * ─────────────────────────────────────────────────────────────────────────
 * THE DEGRADATION CONTRACT IS UNCHANGED AND NON-NEGOTIABLE
 *
 * If anything here fails — no key, quota exhausted, server
 * unreachable, malformed response — every affected image falls back to its
 * original URL. The site is perfect, just unoptimized. There is no path
 * through this file that can emit a URL we are not confident resolves.
 *
 * @package EasyOptimizer
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class EasyOpt_CDN_Cloud {

	/** Control plane. */
	const API = 'https://fluxpress.io/wp-json/fluxcdn/v3/';

	/** Widths offered in a generated srcset, matching common WP srcset sizes. */
	const SRCSET_WIDTHS = array( 480, 768, 1024, 1600, 2560 );

	/* ─────────────────────────────────────────────
	 *  Identity and state
	 * ───────────────────────────────────────────── */

	/**
	 * Stable, anonymous install id.
	 *
	 * SHA-256 over the normalised host plus AUTH_SALT — the same shape
	 * EasyOpt_Tracker::site_id() uses, so the funnel can be joined without
	 * either side transmitting a site URL it did not already send.
	 */
	public static function install_hash() {
		$host = strtolower( (string) wp_parse_url( get_site_url(), PHP_URL_HOST ) );
		if ( 0 === strpos( $host, 'www.' ) ) {
			$host = substr( $host, 4 );
		}
		$salt = defined( 'AUTH_SALT' ) ? AUTH_SALT : 'easyopt';
		return hash( 'sha256', rtrim( $host, '.' ) . $salt );
	}

	public static function account() {
		return (string) EasyOpt_Config::get( 'cloud_account', '' );
	}

	public static function plan() {
		$p = (string) EasyOpt_Config::get( 'cloud_plan', '' );
		// 'trial' is the default for a connected Account with no stored plan:
		// every new Account is created as a Trial, and treating an unknown
		// plan as paid would hand it the local signing path it has no key for.
		return '' !== $p ? $p : 'trial';
	}

	/**
	 * Unpaid Account: the 'trial' plan. (2.8.2) Only rows left from the
	 * retired token signup carry it; a Freemius trial is stored under its
	 * paid plan name. Such a row holds no key material, so is_connected()
	 * is false for it.
	 */
	public static function is_unpaid() {
		return 'trial' === self::plan();
	}

	/**
	 * (2.9.0) Report, once, the first time this site is on a paid plan: the
	 * last step of the Cloud funnel, which nothing sent before. A Freemius
	 * trial carries its paid plan name, so its end date is what tells the two
	 * apart.
	 */
	public static function note_paid( $plan, $trial_ends_at ) {
		if ( '' === (string) $plan || 'trial' === $plan || (int) $trial_ends_at > 0 || get_option( 'easyopt_cloud_paid_seen' ) ) {
			return;
		}
		update_option( 'easyopt_cloud_paid_seen', time(), false );
		if ( class_exists( 'EasyOpt_Tracker' ) ) {
			EasyOpt_Tracker::send( 'upgraded', array( 'plan' => sanitize_key( (string) $plan ) ) );
		}
	}

	/** Is this Account inside a Free Trial (as opposed to a legacy Free Plan)? */
	public static function is_trial() {
		return 'trial' === self::plan();
	}

	/**
	 * Whole days left in the Trial, or 0 when there is no Trial running.
	 * Read from the last /cloud/usage payload; the service is authoritative
	 * and we never compute an expiry locally.
	 */
	public static function trial_days_left() {
		$u = get_transient( 'easyopt_cloud_usage' );
		return is_array( $u ) ? max( 0, (int) ( $u['trial_days_left'] ?? 0 ) ) : 0;
	}

	/** Has the Trial lapsed? Only true once the service says so. */
	public static function trial_expired() {
		$u = get_transient( 'easyopt_cloud_usage' );
		return is_array( $u ) && 'trial_expired' === (string) ( $u['reason'] ?? '' );
	}

	public static function endpoint() {
		$ep = trim( (string) EasyOpt_Config::get( 'cloud_endpoint', '' ) );
		return $ep ? untrailingslashit( $ep ) : '';
	}

	/** A v3 account exists and is bound to THIS site. */
	public static function is_connected() {
		if ( '' === self::account() || '' === self::endpoint() ) {
			return false;
		}
		// Site-URL rebinding: a clone, staging copy or migration must not
		// silently keep consuming the original site's allowance. Same guard
		// EasyOpt_CDN applies, for the same reason.
		$fp = (string) EasyOpt_Config::get( 'cloud_fingerprint', '' );
		if ( '' !== $fp && EasyOpt_CDN::norm_site( $fp ) !== EasyOpt_CDN::norm_site( get_site_url() ) ) {
			return false;
		}
		// Signing needs key material. (2.8.2) A token-only connection from the
		// retired Free Plan is not connected any more.
		return '' !== (string) EasyOpt_Config::get( 'cloud_key', '' );
	}

	/**
	 * Delivery gate.
	 *
	 * Deliberately much simpler than the retired v2.5 CDN's gate: there is
	 * no probe_state to consult because there is no per-tenant certificate
	 * to wait for. Constraint §8.8 conditioned the probe gate explicitly on
	 * per-tenant zones existing — under a shared endpoint the TLS handshake
	 * is already proven by every other tenant on the same hostname.
	 */
	public static function is_delivering() {
		return self::is_entitled()
			&& (int) EasyOpt_Config::get( 'img_opt', 0 );
	}

	/**
	 * (2.7.2) Account gate WITHOUT the Images toggle: connected and the
	 * control plane says the plan is active. Edge CSS/JS/fonts and the cloud
	 * font mode key off this, so switching Images off no longer takes the
	 * rest of the CDN down with it. A revoked / lapsed plan still stops
	 * everything — cloud_active goes to 0.
	 */
	public static function is_entitled() {
		return self::is_connected()
			&& 1 === (int) EasyOpt_Config::get( 'cloud_active', 0 );
	}

	/* ─────────────────────────────────────────────
	 *  Transport
	 * ───────────────────────────────────────────── */

	/**
	 * POST to the control plane. Never throws, never fatals; a failure is
	 * always null and every caller treats null as "serve origin".
	 */
	private static function post( $route, array $body, $timeout = 15 ) {
		$res = wp_remote_post(
			apply_filters( 'easyopt_cloud_api', self::API ) . ltrim( $route, '/' ),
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

	/* ─────────────────────────────────────────────
	 *  Signing
	 * ───────────────────────────────────────────── */

	/**
	 * PAID ONLY — local signing, path-scoped.
	 *
	 * Eligibility rules are deliberately identical to
	 * EasyOpt_CDN::compose_url(): if client and server ever disagree about
	 * what is signable, the analyzer promises savings on images that will
	 * never be delivered.
	 */
	public static function sign( $origin_url, $width = 0 ) {
		static $ctx = null, $ctx_guard = null;
		$guard = self::account() . '|' . (string) EasyOpt_Config::get( 'cloud_key', '' ) . '|' . self::endpoint();
		if ( $ctx_guard !== $guard ) {
			$ctx = null;
			$ctx_guard = $guard;
		}
		if ( null === $ctx ) {
			$key  = @hex2bin( strtolower( preg_replace( '/[^0-9a-fA-F]/', '', (string) EasyOpt_Config::get( 'cloud_key', '' ) ) ) );
			$salt = @hex2bin( strtolower( preg_replace( '/[^0-9a-fA-F]/', '', (string) EasyOpt_Config::get( 'cloud_salt', '' ) ) ) );
			$ctx  = ( $key && $salt ) ? array(
				'key'       => $key,
				'salt'      => $salt,
				'account'   => self::account(),
				'endpoint'  => self::endpoint(),
				'quality'   => (int) EasyOpt_Config::get( 'fluxcdn_quality', 0 ),
				'format'    => (string) EasyOpt_Config::get( 'fluxcdn_format', 'auto' ),
				'max_width' => max( 0, min( 4096, (int) EasyOpt_Config::get( 'fluxcdn_max_width', 2560 ) ) ),
			) : false;
		}
		if ( false === $ctx ) {
			return '';
		}

		$origin_url = self::absolutize( $origin_url );
		if ( 0 !== strpos( $origin_url, 'https://' ) ) {
			return '';
		}
		// Same refusal set as the server's fxv3_url_eligible().
		if ( preg_match( '/[?#%\s]|[^\x21-\x7E]/', $origin_url ) ) {
			return '';
		}
		// (2.6.1) '\' and '@' too — the edge guard (WHATWG new URL) and
		// imgproxy (Go net/url) resolve the host of
		// https://mysite.com\@evil.com/x.jpg differently, so a locally-signed
		// URL could pass the guard as ours and be fetched from someone else's
		// server. Refused identically in fxv3_url_eligible(),
		// EasyOpt_CDN::compose_url() and the guard.
		if ( preg_match( '/[\\\\@]/', $origin_url ) ) {
			return '';
		}

		$w = (int) $width;
		if ( $w > 0 && $ctx['max_width'] > 0 ) {
			$w = min( $w, $ctx['max_width'] );
		} elseif ( 0 === $w ) {
			$w = $ctx['max_width'];
		}

		$parts = array();
		if ( $w > 0 ) {
			$parts[] = 'rs:fit:' . $w . ':0';
		}
		if ( $ctx['quality'] > 0 ) {
			$parts[] = 'q:' . max( 30, min( 100, $ctx['quality'] ) );
		}
		if ( 'webp' === $ctx['format'] || 'avif' === $ctx['format'] ) {
			$parts[] = 'f:' . $ctx['format'];
		}
		$processing = $parts ? implode( '/', $parts ) : 'rs:fit:0:0';

		$path   = '/' . $processing . '/plain/' . $origin_url;
		$digest = hash_hmac( 'sha256', $ctx['salt'] . $path, $ctx['key'], true );
		$sig    = rtrim( strtr( base64_encode( substr( $digest, 0, 6 ) ), '+/', '-_' ), '=' );

		return $ctx['endpoint'] . '/' . $ctx['account'] . '/' . $sig . $path;
	}

	/**
	 * Normalise an image URL to absolute https.
	 *
	 * Handles the four forms WordPress content actually contains:
	 *   /wp-content/…      root-relative
	 *   //host/wp-content/ protocol-relative
	 *   http://host/…      insecure, same host
	 *   https://host/…     already fine
	 *
	 * The http:// case matters more than it looks. Content written before a
	 * site moved to SSL keeps its http:// URLs in the database forever, and
	 * on a real Divi page that was 14 of 56 images silently refused. Since
	 * we only ever upgrade a URL whose host is THIS site, and the site is
	 * itself served over https, there is nothing being fetched that the site
	 * does not already publish over https.
	 */
	public static function absolutize( $url ) {
		$url = trim( (string) $url );
		if ( '' === $url || 0 === stripos( $url, 'data:' ) ) {
			return $url;
		}
		if ( 0 === strpos( $url, '//' ) ) {
			return 'https:' . $url;
		}
		if ( '/' === $url[0] && '/' !== ( $url[1] ?? '' ) ) {
			$host = (string) wp_parse_url( get_site_url(), PHP_URL_HOST );
			return 'https://' . $host . $url;
		}
		// Upgrade only when it is our own host AND we serve https ourselves.
		if ( 0 === stripos( $url, 'http://' ) ) {
			$upgraded = 'https://' . substr( $url, 7 );
			if ( EasyOpt_CDN::same_host( $url ) && 0 === stripos( get_site_url(), 'https://' ) ) {
				return $upgraded;
			}
		}
		return $url;
	}

	/**
	 * Build a responsive srcset for one source image.
	 *
	 * WHY THIS EXISTS
	 *
	 * Divi (and plenty of themes) ship an <img> with a SINGLE srcset
	 * candidate, or none at all. The browser then has nothing to choose
	 * from: a slider rendering at 526px downloaded the 2560px file, because
	 * that was the only file on offer. Rewriting that one URL to the CDN
	 * made it smaller, but it was still the wrong size.
	 *
	 * Offering the widths we already sign turns that into the browser's
	 * decision, which is where it belongs.
	 *
	 * TWO RULES THAT KEEP THE DESCRIPTORS HONEST
	 *
	 * 1. Never advertise a width larger than the original file. imgproxy
	 *    runs with enlargement off, so a "2560w" candidate for a 1254px
	 *    original would deliver 1254px under a false label and the browser
	 *    would size its choice on a number that is not true.
	 * 2. Only emit widths we can actually produce.
	 *
	 * `sizes` is deliberately left alone. It describes page layout, which we
	 * cannot see from here; guessing at it could make the choice worse than
	 * the browser's 100vw default.
	 *
	 * @param string $origin_url Absolute origin URL.
	 * @param int    $intrinsic  The file's real width, when known (the <img>
	 *                           width attribute). 0 = unknown.
	 * @return string srcset value, or '' when there is nothing useful to add.
	 */
	public static function srcset_for( $origin_url, $intrinsic = 0 ) {
		$origin_url = self::absolutize( $origin_url );
		if ( '' === $origin_url || ! EasyOpt_CDN::same_host( $origin_url ) ) {
			return '';
		}

		$cap = max( 0, min( 4096, (int) EasyOpt_Config::get( 'fluxcdn_max_width', 2560 ) ) );
		$out = array();

		// The file's own width is the most useful top candidate: it is the
		// largest size that is real. Without it a 746px original produced
		// only one usable rung (480) and was left alone entirely.
		$ladder = self::SRCSET_WIDTHS;
		if ( $intrinsic > 0 && ! in_array( $intrinsic, $ladder, true ) ) {
			$ladder[] = $intrinsic;
		}

		foreach ( $ladder as $w ) {
			if ( $cap > 0 && $w > $cap ) {
				continue;
			}
			// Rule 1 — never claim more than the file actually has.
			if ( $intrinsic > 0 && $w > $intrinsic ) {
				continue;
			}
			$url = self::sign( $origin_url, $w );
			if ( '' !== $url ) {
				$out[ $w ] = esc_url_raw( $url ) . ' ' . $w . 'w';
			}
		}

		// A single candidate is no better than what we started with.
		if ( count( $out ) < 2 ) {
			return '';
		}
		ksort( $out );
		return implode( ', ', $out );
	}

	/**
	 * Collect full-size original image URLs from this site's own content,
	 * homepage first. (2.8.2) Fed the retired Free Plan's signed map; now
	 * only the Analyzer's sample uses it (EasyOpt_REST_Cloud::analyze()).
	 */
	public static function collect_originals( $limit = 60 ) {
		$out = array();
		// The free plan promises "your homepage". An earlier version topped
		// the list up with the 60 most RECENT uploads, which on a real site
		// meant the cap filled with blog images nobody was looking at while
		// the homepage stayed unoptimized — 50 of 50 used, 2 images actually
		// rewritten. The page is now the only source that matters; the media
		// library is a last resort for sites whose homepage yields nothing.

		// HOMEPAGE FIRST. This is the whole point of the free tier and it is
		// easy to get wrong: an earlier version collected the most RECENT
		// uploads instead, which on a real site means blog images nobody is
		// looking at while the homepage hero — usually an older upload, and
		// usually the LCP element — went unoptimized. Source order matters
		// too: the first images in the HTML are the ones above the fold.
		if ( class_exists( 'EasyOpt_REST_Cloud' ) ) {
			// Ask for the full cap, not the analyzer's sample of six — this is
			// the set the site will actually deliver from.
			foreach ( (array) EasyOpt_REST_Cloud::homepage_images( (int) $limit ) as $u ) {
				$out[] = $u;
			}
		}

		// Site logo next — it appears on every page, so it is the single
		// highest-value image after the homepage set.
		$logo = get_theme_mod( 'custom_logo' );
		if ( $logo ) {
			$u = wp_get_attachment_url( $logo );
			if ( $u ) {
				$out[] = $u;
			}
		}

		$out = array_values( array_unique( array_filter( $out ) ) );
		if ( count( $out ) >= 8 ) {
			// The page gave us a real set. Do not pad it with library images
			// the visitor will never request.
			return array_slice( $out, 0, (int) $limit );
		}

		// Fallback only: a homepage that yielded almost nothing (a builder
		// that renders images in JS, or a brand-new site).
		$q = new WP_Query( array(
			'post_type'              => 'attachment',
			'post_status'            => 'inherit',
			'post_mime_type'         => array( 'image/jpeg', 'image/png', 'image/webp' ),
			'posts_per_page'         => (int) $limit,
			'fields'                 => 'ids',
			'no_found_rows'          => true,
			'update_post_meta_cache' => false,
			'update_post_term_cache' => false,
			'orderby'                => 'date',
			'order'                  => 'DESC',
		) );
		foreach ( (array) $q->posts as $id ) {
			$u = wp_get_attachment_image_url( $id, 'full' );
			if ( $u ) {
				$out[] = $u;
			}
		}

		$out = array_values( array_unique( array_filter( $out ) ) );
		return array_slice( $out, 0, (int) $limit );
	}

	/** Clear anything that has origin URLs baked into it. */
	public static function flush_generated() {
		if ( class_exists( 'EasyOpt_Unused_CSS' ) && method_exists( 'EasyOpt_Unused_CSS', 'clear_used_css_only' ) ) {
			EasyOpt_Unused_CSS::clear_used_css_only();
		}
		if ( class_exists( 'EasyOpt_LCP' ) && method_exists( 'EasyOpt_LCP', 'clear_all' ) ) {
			EasyOpt_LCP::clear_all();
		}
		// (2.6.1) Regenerate Elementor's CSS so its background URLs are rebuilt
		// through the CDN (or back to origin on disconnect). Elementor caches
		// generated CSS on disk and only rebuilds it on its own triggers, so
		// clearing the page cache alone would keep serving stale CSS with the
		// wrong URLs. Gated on the setting the filter itself reads.
		if ( class_exists( 'EasyOpt_CDN' ) && method_exists( 'EasyOpt_CDN', 'regenerate_elementor_css' )
			&& (int) EasyOpt_Config::get( 'elementor_bg_cdn', 0 ) ) {
			EasyOpt_CDN::regenerate_elementor_css();
		}
		if ( class_exists( 'EasyOpt_Cache' ) && method_exists( 'EasyOpt_Cache', 'clear_all' ) ) {
			EasyOpt_Cache::clear_all();
		}
	}

	/* ─────────────────────────────────────────────
	 *  URL dispatch
	 * ───────────────────────────────────────────── */

	/**
	 * The one entry point the rewriter uses. Returns '' to mean "leave the
	 * original alone", which is always a safe answer.
	 */
	public static function cdn_url( $origin_url, $width = 0 ) {
		$origin_url = self::absolutize( $origin_url );
		if ( ! EasyOpt_CDN::same_host( $origin_url ) ) {
			return '';
		}
		return self::sign( $origin_url, $width );
	}

	/* ─────────────────────────────────────────────
	 *  Buffer rewrite
	 * ───────────────────────────────────────────── */

	/**
	 * Rewrite image URLs in the page buffer.
	 *
	 * Structurally the same passes EasyOpt_CDN uses — <img src/srcset>,
	 * <source srcset>, CSS background-image, data-bg — with two differences:
	 * URLs come from cdn_url(), and a miss
	 * is a no-op rather than an error.
	 */
	public static function rewrite( $html ) {
		if ( ! is_string( $html ) || '' === $html || ! self::is_delivering() ) {
			return $html;
		}
		if ( class_exists( 'EasyOpt_Config' ) && EasyOpt_Config::is_woo_dynamic_page() ) {
			return $html;
		}

		$excludes = array();
		$raw      = (string) EasyOpt_Config::get( 'image_exclude', '' );
		foreach ( array_filter( array_map( 'trim', explode( "\n", $raw ) ) ) as $e ) {
			$excludes[] = $e;
			if ( strlen( $e ) > 2 && '.' === $e[0] && false === strpos( $e, '/' ) ) {
				$excludes[] = substr( $e, 1 ); // ".no-cdn" also matches class="no-cdn"
			}
		}

		// Lift <script> blocks out so no URL regex can reach inline JS,
		// JSON-LD or JS templates. Restored verbatim at the end.
		$scripts = array();
		$lifted  = preg_replace_callback(
			'#<script\b[^>]*>.*?</script>#is',
			function ( $m ) use ( &$scripts ) {
				$scripts[] = $m[0];
				return "\x01EOCL" . ( count( $scripts ) - 1 ) . "\x01";
			},
			$html
		);
		if ( null === $lifted ) {
			return $html; // PCRE failure — keep the page exactly as it was
		}
		$html = $lifted;

		$srcset_resize = (int) EasyOpt_Config::get( 'fluxcdn_srcset_resize', 1 );

		$to_cdn = function ( $url, $width = 0 ) {
			$url = trim( (string) $url );
			if ( '' === $url ) {
				return $url;
			}
			$cdn = self::cdn_url( $url, $width );
			return '' === $cdn ? $url : esc_url_raw( $cdn );
		};

		$rewrite_srcset = function ( $tag ) use ( $to_cdn, $srcset_resize ) {
			return preg_replace_callback(
				'/(\s(?:data-|data-lazy-)?srcset\s*=\s*)([\'"])([^\'"]+)\2/i',
				function ( $a ) use ( $to_cdn, $srcset_resize ) {
					$out = array();
					foreach ( explode( ',', $a[3] ) as $cand ) {
						$cand = trim( $cand );
						if ( '' === $cand ) {
							continue;
						}
						$parts = preg_split( '/\s+/', $cand, 2 );
						$w     = 0;
						if ( $srcset_resize && isset( $parts[1] ) && preg_match( '/^(\d+)w$/', $parts[1], $wm ) ) {
							$w = (int) $wm[1];
						}
						$u     = $to_cdn( $parts[0], $w );
						$out[] = isset( $parts[1] ) ? $u . ' ' . $parts[1] : $u;
					}
					return $a[1] . $a[2] . implode( ', ', $out ) . $a[2];
				},
				$tag
			);
		};

		// <img>
		$prev = $html;
		$html = preg_replace_callback(
			'/<img\s+[^>]*src=[\'"]([^\'"]+)[\'"][^>]*>/i',
			function ( $m ) use ( $excludes, $to_cdn, $rewrite_srcset ) {
				$tag = $m[0];
				if ( preg_match( '/\.(woff2?|ttf|eot|svg)(\?.*)?$/i', $m[1] ) ) {
					return $tag;
				}
				foreach ( $excludes as $v ) {
					if ( false !== stripos( $tag, $v ) ) {
						return $tag;
					}
				}
				$tag = preg_replace_callback(
					'/(\ssrc\s*=\s*)([\'"])([^\'"]+)\2/i',
					function ( $a ) use ( $to_cdn ) {
						return $a[1] . $a[2] . $to_cdn( $a[3] ) . $a[2];
					},
					$tag,
					1
				);

				// LAZY-LOAD ATTRIBUTES.
				//
				// Divi sliders, and most lazy-load implementations, ship an
				// <img> whose real URL is in data-src and whose src is either
				// absent or a placeholder. Rewriting only `src` left every one
				// of those images unoptimized — 25 of 56 on a real Divi page.
				//
				// The attribute list is explicit rather than a data-*src
				// wildcard: Divi also emits data-dbsrc, which holds a BASE64
				// copy of the URL, and rewriting that would corrupt the tag.
				$tag = preg_replace_callback(
					'/(\s(?:data-src|data-lazy-src|data-orig-src|data-original|data-echo)\s*=\s*)([\'"])([^\'"]+)\2/i',
					function ( $a ) use ( $to_cdn ) {
						return $a[1] . $a[2] . $to_cdn( $a[3] ) . $a[2];
					},
					$tag
				);

				$tag = $rewrite_srcset( $tag );

				// RESPONSIVE CANDIDATES.
				//
				// Only when the tag has fewer than two candidates of its own.
				// A theme that already ships a proper srcset knows its own
				// layout better than we do, and second-guessing it would be
				// a regression waiting to happen.
				if ( preg_match( '/\ssrcset\s*=\s*([\'"])([^\'"]*)\1/i', $tag, $ss ) ) {
					$existing = count( array_filter( array_map( 'trim', explode( ',', $ss[2] ) ) ) );
				} else {
					$existing = 0;
				}

				// (2.9.1) Not for a JS-lazy image (its URL in data-src or
				// data-srcset): a real srcset of ours made the browser load
				// it at once, at 100vw, before the lazy loader ran. The
				// greedy match above can also hold data-src, so the srcset
				// is built from the tag's real src.
				$real_src = preg_match( '/\ssrc\s*=\s*([\'"])([^\'"]+)\1/i', $m[0], $rs ) ? $rs[2] : '';
				$js_lazy  = (bool) preg_match( '/\sdata-(?:lazy-)?src(?:set)?\s*=/i', $m[0] );

				if ( $existing < 2 && '' !== $real_src && ! $js_lazy ) {
					// The width attribute is the file's intrinsic width, which
					// is what keeps the descriptors honest. Its absence just
					// means we cap by the configured max instead.
					$intrinsic = preg_match( '/\swidth\s*=\s*[\'"]?(\d+)/i', $tag, $wm ) ? (int) $wm[1] : 0;

					// (2.9.1) No width on the tag (a theme printing a bare
					// <img>, often the logo): read the file's own width.
					// Width/height are added later in the page, so a 305px
					// logo was offered at 480 to 2560: five addresses for one
					// file, each cold at the CDN on its own. Off this server
					// (offloaded media) nothing is found and the cap stays.
					if ( 0 === $intrinsic && class_exists( 'EasyOpt_LazyLoad' ) ) {
						// Looked up by the tag's src as it is now (the CDN
						// address), the one Add Missing Dimensions reads later:
						// the file is read and saved once, not under two names.
						$now_src = preg_match( '/\ssrc\s*=\s*([\'"])([^\'"]+)\1/i', $tag, $ns ) ? $ns[2] : $real_src;
						$dims    = EasyOpt_LazyLoad::file_dims( $now_src );
						if ( is_array( $dims ) && (int) $dims[0] > 0 ) {
							$intrinsic = (int) $dims[0];
						}
					}

					// Build from the ORIGINAL url — src may already be a CDN
					// URL by this point, and signing a signed URL is nonsense.
					$srcset = self::srcset_for( $real_src, $intrinsic );

					if ( '' !== $srcset ) {
						if ( $existing === 1 || 0 !== preg_match( '/\ssrcset\s*=/i', $tag ) ) {
							$tag = preg_replace(
								'/\ssrcset\s*=\s*([\'"])[^\'"]*\1/i',
								' srcset="' . $srcset . '"',
								$tag,
								1
							);
						} else {
							// No srcset at all — add one just before the close.
							$tag = preg_replace( '/\s*\/?>$/', ' srcset="' . $srcset . '">', $tag, 1 );
						}
					}
				}

				return $tag;
			},
			$html
		);
		$html = ( null === $html ) ? $prev : $html;

		// <source srcset>
		$prev = $html;
		$html = preg_replace_callback(
			'/<source\s+[^>]*(?:data-)?srcset\s*=\s*[\'"][^\'"]+[\'"][^>]*>/i',
			function ( $m ) use ( $excludes, $rewrite_srcset ) {
				foreach ( $excludes as $v ) {
					if ( false !== stripos( $m[0], $v ) ) {
						return $m[0];
					}
				}
				return $rewrite_srcset( $m[0] );
			},
			$html
		);
		$html = ( null === $html ) ? $prev : $html;

		// inline background-image
		$prev = $html;
		$html = preg_replace_callback(
			'/background(?:-image)?\s*:[^;\"\'{}]*?url\((["\']?)([^"\')]+)\1\)/i',
			function ( $m ) use ( $excludes, $to_cdn ) {
				foreach ( $excludes as $v ) {
					if ( false !== stripos( $m[0], $v ) ) {
						return $m[0];
					}
				}
				$cdn = $to_cdn( $m[2] );
				// (2.9.1) Swap only the URL. Rebuilding the whole match as
				// `background-image: url(…)` broke shorthands
				// (`background:#000 url(a) center/cover` lost its colour and
				// became invalid) and dropped a gradient before the url().
				return ( $cdn === trim( $m[2] ) ) ? $m[0] : str_replace( $m[2], $cdn, $m[0] );
			},
			$html
		);
		$html = ( null === $html ) ? $prev : $html;

		// data-bg
		$prev = $html;
		$html = preg_replace_callback(
			'/data-bg\s*=\s*([\'"])([^\'"]+)\1/i',
			function ( $m ) use ( $excludes, $to_cdn ) {
				foreach ( $excludes as $v ) {
					if ( false !== stripos( $m[0], $v ) ) {
						return $m[0];
					}
				}
				$cdn = $to_cdn( $m[2] );
				return ( $cdn === trim( $m[2] ) ) ? $m[0] : 'data-bg="' . $cdn . '"';
			},
			$html
		);
		$html = ( null === $html ) ? $prev : $html;

		if ( $scripts ) {
			$html = preg_replace_callback(
				'/\x01EOCL(\d+)\x01/',
				function ( $m ) use ( $scripts ) {
					return isset( $scripts[ (int) $m[1] ] ) ? $scripts[ (int) $m[1] ] : '';
				},
				$html
			);
		}

		return $html;
	}

	/**
	 * Browser-side last resort: if a CDN image fails to load, swap back to
	 * the original recovered from the URL itself. Capture-phase because
	 * error events do not bubble; covers late-injected images too.
	 */
	public static function print_fallback_script() {
		if ( ! self::is_delivering() || ! (int) EasyOpt_Config::get( 'fluxcdn_error_fallback', 1 ) ) {
			return;
		}
		$ep = esc_js( self::endpoint() );
		echo '<script>(function(){var E="' . $ep . '";document.addEventListener("error",function(e){var t=e.target;if(!t||t.tagName!=="IMG"||t.__fx)return;var s=t.currentSrc||t.src||"";if(s.indexOf(E)!==0)return;var i=s.indexOf("/plain/");if(i<0)return;t.__fx=1;t.removeAttribute("srcset");t.removeAttribute("sizes");t.src=s.slice(i+7);},true);})();</script>' . "\n";
	}

	/* ─────────────────────────────────────────────
	 *  Maintenance
	 * ───────────────────────────────────────────── */

	/**
	 * Admin/cron upkeep: refresh usage.
	 *
	 * Never runs on a front-end render (§8.10). Throttled so a busy admin
	 * session does not hammer the control plane.
	 */
	public static function maintain() {
		if ( ! self::is_connected() ) {
			// (2.9.0) Disconnected, revoked, or a copy at another address: the
			// hourly Speed Insights sync no longer runs, so it can't switch
			// real-visitor tracking off. Do it here (hourly cron runs while
			// disconnected too). Nothing to do when it is already off.
			if ( ( is_admin() || wp_doing_cron() ) && class_exists( 'EasyOpt_RUM' ) ) {
				EasyOpt_RUM::set( '', '' );
			}
			return;
		}
		if ( ! is_admin() && ! wp_doing_cron() ) {
			return;
		}
		if ( get_transient( 'easyopt_cloud_maint' ) ) {
			return;
		}
		// (2.6.1) 10 minutes, down from 15. Affordable now that the work runs
		// on cron rather than inline on an admin page load — see
		// EasyOpt_REST_Cloud::arm_maintenance().
		set_transient( 'easyopt_cloud_maint', 1, 10 * MINUTE_IN_SECONDS );
		update_option( self::CHECKED_OPTION, time(), true );

		self::usage( true );

		// (2.9.0) Speed Report: pages, alert settings and site changes, hourly.
		if ( class_exists( 'EasyOpt_Speed_Report' ) ) {
			EasyOpt_Speed_Report::maybe_sync();
		}
	}

	/**
	 * (2.7.3) Last time the status was asked for. Autoloaded: it is read on
	 * front-end requests by EasyOpt_REST_Cloud::arm_frontend_check().
	 */
	const CHECKED_OPTION = 'easyopt_cloud_checked_at';

	/**
	 * (2.7.3) The status check for sites whose WP-Cron never runs — see
	 * EasyOpt_REST_Cloud::arm_frontend_check(). Same throttle as maintain();
	 * only the usage call, which is what learns of a revoked licence.
	 */
	public static function check_now() {
		if ( ! self::is_connected() || get_transient( 'easyopt_cloud_maint' ) ) {
			return;
		}
		set_transient( 'easyopt_cloud_maint', 1, 10 * MINUTE_IN_SECONDS );
		update_option( self::CHECKED_OPTION, time(), true );
		self::usage( true );
	}

	/** (2.9.1) Cron, just after the trial's end: check now, not within the hour. */
	public static function on_trial_end() {
		delete_transient( 'easyopt_cloud_maint' );
		self::check_now();
	}

	/** Cached usage. Returns null when unknown — callers must fail open. */
	public static function usage( $force = false ) {
		if ( ! self::is_connected() ) {
			return null;
		}
		$t = get_transient( 'easyopt_cloud_usage' );
		if ( ! $force && is_array( $t ) ) {
			return $t;
		}
		if ( ! $force && ! is_admin() && ! wp_doing_cron() ) {
			return is_array( $t ) ? $t : null; // §8.10
		}
		$body = array(
			'site'        => esc_url_raw( get_site_url() ),
			'license_key' => (string) EasyOpt_Config::get( 'cloud_license_key', '' ),
		);
		// (2.9.0) The trial mails quote the site's own mobile score before and
		// after Cloud. Scores only; -1 when not measured.
		if ( class_exists( '\\EasyOpt\\Psi\\Client' ) ) {
			$s = \EasyOpt\Psi\Client::cloud_scores();
			$body['score_before'] = isset( $s['before']['mobile'] ) ? (int) $s['before']['mobile'] : -1;
			$body['score_after']  = isset( $s['after']['mobile'] ) ? (int) $s['after']['mobile'] : -1;
		}
		$r = self::post( 'usage', $body, 10 );
		if ( ! $r || empty( $r['ok'] ) ) {
			// (2.9.1) The service no longer knows this account (deleted,
			// or the licence moved elsewhere): the edge refuses its URLs.
			// Three answers in a row, so a passing glitch changes nothing,
			// and the site stops emitting them. Reconnecting clears it.
			if ( is_array( $r ) && 'unknown_account' === (string) ( $r['code'] ?? '' ) ) {
				$n = (int) get_option( 'easyopt_cloud_unknown', 0 ) + 1;
				update_option( 'easyopt_cloud_unknown', $n, false );
				if ( $n >= 3 && (int) EasyOpt_Config::get( 'cloud_active', 0 ) ) {
					EasyOpt_Config::set( 'easyopt_cloud_active', 0 );
				}
			}
			return is_array( $t ) ? $t : null;
		}
		delete_option( 'easyopt_cloud_unknown' );
		$out = array(
			'used_bytes'  => (int) ( $r['used_bytes'] ?? 0 ),
			'quota_bytes' => (int) ( $r['quota_bytes'] ?? 0 ),
			'images_used' => (int) ( $r['images_used'] ?? 0 ),
			'image_cap'   => (int) ( $r['image_cap'] ?? 0 ),
			'plan'        => (string) ( $r['plan'] ?? 'trial' ),
			'active'      => (int) ( $r['active'] ?? 0 ),
			'reason'      => (string) ( $r['reason'] ?? '' ),
			'period'      => (string) ( $r['period'] ?? '' ),
			'meter_stale' => (int) ( $r['meter_stale'] ?? 0 ),
			// Supplied by the server so the panel never hardcodes a marketing
			// URL — an earlier build shipped /pricing, which 404'd.
			'pricing_url' => isset( $r['pricing_url'] ) ? esc_url_raw( (string) $r['pricing_url'] ) : '',
			// Projected server-side. null means no honest projection exists —
			// kept as null rather than coerced to 0, which would read as
			// "no days left" and be a lie.
			'days_left'   => isset( $r['days_left'] ) && null !== $r['days_left'] ? (int) $r['days_left'] : null,
			// The Trial clock. This list is a WHITELIST — anything the server
			// sends that is not named here is dropped, which is why adding a
			// field to the service is not enough on its own.
			'trial_ends_at'   => (int) ( $r['trial_ends_at'] ?? 0 ),
			'trial_days_left' => (int) ( $r['trial_days_left'] ?? 0 ),
		);
		set_transient( 'easyopt_cloud_usage', $out, HOUR_IN_SECONDS );

		// (2.9.1) Look again a minute after the trial ends. Until the next
		// hourly check the site kept printing edge URLs the edge then only
		// redirected, and fonts from it failed in the browser.
		if ( $out['trial_ends_at'] > time() && ! wp_next_scheduled( 'easyopt_cloud_trial_end' ) ) {
			wp_schedule_single_event( $out['trial_ends_at'] + 60, 'easyopt_cloud_trial_end' );
		}

		// A paid licence that ENDED (cancelled / expired / refunded / disputed)
		// fully disconnects the site — there is no free tier to fall back to. The
		// server signals it with reason 'revoked', distinct from 'quota' and
		// 'trial_expired' (temporary — connection kept, edge serves origin). Clear
		// all cloud state (revert to origin + the local optimizer) and raise a
		// one-time reconnect prompt. disconnect() reads the licence key before
		// wiping it, so the seat is released on the way out.
		if ( 'revoked' === (string) ( $out['reason'] ?? '' ) ) {
			if ( ! get_option( 'easyopt_cloud_revoked' ) ) {
				update_option( 'easyopt_cloud_revoked', time(), false );
				if ( class_exists( 'EasyOpt_Tracker' ) ) {
					EasyOpt_Tracker::smartimg_fallback( 'revoked' );
				}
			}
			self::disconnect( 'revoked' );
			return $out;
		}

		// The server is authoritative on entitlement. A quota-exhausted or
		// moved account stops emitting CDN URLs here immediately rather
		// than waiting for the edge to redirect every image.
		// (2.9.1) 'moved' (this address is not one of the account's sites)
		// counts as inactive: the edge refuses this host, whatever 'active'
		// says about the account.
		$was_active = (int) EasyOpt_Config::get( 'cloud_active', 0 );
		$is_active  = $out['active'] && 'moved' !== $out['reason'];
		EasyOpt_Config::set( 'easyopt_cloud_active', $is_active ? 1 : 0 );
		// (2.9.1) Why Pro delivery stopped, for usage data (opt-in only).
		if ( $was_active && ! $is_active && class_exists( 'EasyOpt_Tracker' ) ) {
			EasyOpt_Tracker::smartimg_fallback( '' !== (string) $out['reason'] ? (string) $out['reason'] : 'inactive' );
		}

		// (2.9.1) A trial that ended unpaid puts back what connect switched
		// on and nobody has changed since (Delay JS with jQuery, Remove
		// Unused CSS…), as Disconnect does. The connection itself is kept.
		if ( $was_active && ! $is_active && 'trial_expired' === $out['reason'] ) {
			$restore = self::restored_settings();
			delete_option( self::FORCED_OPTION );
			if ( $restore ) {
				EasyOpt_Config::update_many( $restore );
			}
		}
		if ( '' !== $out['plan'] ) {
			EasyOpt_Config::set( 'easyopt_cloud_plan', $out['plan'] );
			self::note_paid( $out['plan'], $out['trial_ends_at'] );
		}

		// Pick up an ENDPOINT change from the server — e.g. an account whose
		// zone moved (free ↔ trial ↔ paid). Without this the plugin keeps
		// signing and serving URLs for the OLD zone, which the edge guard then
		// 302s as 'wrong-zone' — the free-cdn redirect bug. On a real change we
		// re-point and flush whatever still has the old URLs baked in.
		$new_ep = isset( $r['endpoint'] ) ? untrailingslashit( esc_url_raw( (string) $r['endpoint'] ) ) : '';
		if ( '' !== $new_ep && $new_ep !== self::endpoint() ) {
			EasyOpt_Config::set( 'easyopt_cloud_endpoint', $new_ep );
			self::flush_generated();
		}
		return $out;
	}


	/** (2.8.2) What connect changed: key => array( 'was' => …, 'set' => … ). */
	const FORCED_OPTION = 'easyopt_cloud_forced';

	/**
	 * (2.8.2) The settings connect switched on that are still as it left them.
	 *
	 * @return string[] Setting keys.
	 */
	public static function forced_settings() {
		$snap = get_option( self::FORCED_OPTION );
		if ( ! is_array( $snap ) || ! $snap ) {
			return array();
		}
		$now = EasyOpt_Config::get_all();
		$out = array();
		foreach ( $snap as $k => $pair ) {
			if ( is_array( $pair ) && array_key_exists( 'was', $pair ) && array_key_exists( 'set', $pair )
				&& isset( $now[ $k ] ) && (string) $now[ $k ] === (string) $pair['set'] ) {
				$out[] = $k;
			}
		}
		return $out;
	}

	/**
	 * (2.9.1) The values connect replaced, for the settings still as connect
	 * left them: key => value to put back.
	 */
	private static function restored_settings() {
		$snap = get_option( self::FORCED_OPTION );
		$out  = array();
		foreach ( self::forced_settings() as $k ) {
			$out[ $k ] = $snap[ $k ]['was'];
		}
		return $out;
	}

	/**
	 * Disconnect: release the site, wipe local state, restore origins.
	 *
	 * (2.9.1) $source says why, for the control plane's disconnect record:
	 * 'button' (the owner pressed Disconnect, with $reason if they gave one)
	 * or 'revoked' (clearing up after the licence ended there).
	 */
	public static function disconnect( $source = 'button', $reason = '' ) {
		if ( self::is_connected() ) {
			self::post( 'disconnect', array(
				'site'          => esc_url_raw( get_site_url() ),
				'license_key'   => (string) EasyOpt_Config::get( 'cloud_license_key', '' ),
				// (2.6.1) Proves this site owns the seat it is releasing. The
				// server refuses to drop a host from a multi-site licence
				// without it.
				'activation_id' => (string) EasyOpt_Config::get( 'cloud_activation_id', '' ),
				'source'        => sanitize_key( (string) $source ),
				'reason'        => (string) $reason,
			), 10 );
		}
		delete_transient( 'easyopt_cloud_verify_nonce' );
		// (2.7.4) One save instead of ten, each with its own coordinator pass.
		$wipe = array( 'easyopt_cloud_active' => 0 );
		foreach ( array( 'cloud_account', 'cloud_endpoint', 'cloud_plan', 'cloud_key', 'cloud_salt', 'cloud_license_key', 'cloud_fingerprint', 'cloud_activation_id' ) as $k ) {
			$wipe[ 'easyopt_' . $k ] = '';
		}
		// (2.8.2) Put back what connect changed. Only a setting that is still
		// exactly as connect left it: one the owner has changed since is theirs.
		// Before this, an ex-trial site kept Delay JS (jQuery included) and
		// Remove Unused CSS switched on although nobody had chosen them.
		$wipe = array_merge( $wipe, self::restored_settings() );
		delete_option( self::FORCED_OPTION );
		EasyOpt_Config::update_many( $wipe );
		delete_transient( 'easyopt_cloud_usage' );
		delete_transient( 'easyopt_cloud_maint' );
		delete_option( 'easyopt_cloud_unknown' );
		// (2.9.1) Smart CSS answers and requests go with the account: kept,
		// a reconnect months later built pages from stale answers.
		if ( class_exists( 'EasyOpt_Cloud_CSS' ) ) {
			EasyOpt_Cloud_CSS::forget_all();
		}
		// (2.9.0) Real-visitor tracking stops with Pro. Kept empty, not deleted
		// (see EasyOpt_RUM::set()); flush_generated() clears the page cache, so
		// cached pages lose the loader too.
		if ( class_exists( 'EasyOpt_RUM' ) && get_option( EasyOpt_RUM::OPT ) ) {
			update_option( EasyOpt_RUM::OPT, '', true );
		}
		self::flush_generated();
	}

}
