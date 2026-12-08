<?php
/**
 * Image CDN bridge.
 *
 * (2.8.2) This class used to be the v2.5 "FluxCDN" client: a SureCart licence,
 * a per-customer pull zone, an fpcdn_ signing key stored in the options table,
 * a background SSL re-probe and its own usage check. That service is retired
 * (every v2.5 licence has expired) and all of it was removed. Image delivery
 * is Cloud Optimization only — EasyOpt_CDN_Cloud.
 *
 * What is left is the glue the rest of the plugin still calls by this name:
 * the exact-host check, the buffer and CSS rewriters that hand off to Cloud,
 * the Elementor background filter, the image-error fallback and the
 * Elementor CSS regeneration helper.
 *
 * @package EasyOptimizer
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class EasyOpt_CDN {

	public function __construct() {}

	/**
	 * EXACT host comparison against this site (www-variant tolerant).
	 * Replaces the old stripos() substring checks, which matched hostile
	 * URLs like https://mysite.com.evil.com/… (H6).
	 */
	public static function same_host( $url ) {
		static $hosts = null;
		if ( null === $hosts ) {
			$h = strtolower( (string) wp_parse_url( get_site_url(), PHP_URL_HOST ) );
			$hosts = array( $h, 0 === strpos( $h, 'www.' ) ? substr( $h, 4 ) : 'www.' . $h );
		}
		$uh = strtolower( (string) wp_parse_url( (string) $url, PHP_URL_HOST ) );
		return '' !== $uh && in_array( $uh, $hosts, true );
	}

	/** Normalize a site URL for fingerprint comparison: host+path, no scheme/www/trailing slash. */
	public static function norm_site( $url ) {
		$p = wp_parse_url( strtolower( trim( (string) $url ) ) );
		$h = isset( $p['host'] ) ? $p['host'] : '';
		if ( 0 === strpos( $h, 'www.' ) ) {
			$h = substr( $h, 4 );
		}
		return untrailingslashit( $h . ( isset( $p['path'] ) ? $p['path'] : '' ) );
	}

	/** Is Cloud delivering images right now (connected, active, within quota)? */
	public static function any_delivering() {
		return class_exists( 'EasyOpt_CDN_Cloud' ) && EasyOpt_CDN_Cloud::is_delivering();
	}

	/**
	 * Sign one origin URL through Cloud.
	 *
	 * @return string CDN URL, or '' when this URL is not signable.
	 */
	public static function any_sign( $url, $width = 0 ) {
		if ( ! self::any_delivering() ) {
			return '';
		}
		return (string) EasyOpt_CDN_Cloud::cdn_url( $url, $width );
	}

	/**
	 * Elementor integration (2.5.6): inject CDN URLs at CSS GENERATION time
	 * via the elementor/files/css/selectors filter — Elementor's own lifecycle
	 * then maintains them across edits/regenerations.
	 *
	 * @param array $control Elementor control definition (selectors map).
	 * @param array $value   Control value; background image URL in $value['url'].
	 * @return array
	 */
	public static function elementor_selectors_filter( $control, $value ) {
		if ( ! (int) EasyOpt_Config::get( 'img_opt', 0 )
			|| ! (int) EasyOpt_Config::get( 'elementor_bg_cdn', 0 )
			|| ! self::any_delivering()
			|| empty( $value['url'] )
			|| empty( $control['selectors'] ) || ! is_array( $control['selectors'] ) ) {
			return $control;
		}
		$cdn = self::any_sign( (string) $value['url'] );
		if ( '' === $cdn ) {
			return $control;
		}
		foreach ( $control['selectors'] as $selector => $css_property ) {
			if ( is_string( $css_property )
				&& 0 === strpos( $css_property, 'background-image' )
				&& false === strpos( $css_property, 'background-color' ) ) {
				$control['selectors'][ $selector ] = str_replace(
					'url("{{URL}}")',
					'url("' . $cdn . '")',
					$css_property
				);
			}
		}
		return $control;
	}

	/**
	 * Rewrite local image url(...) references inside a CSS string to the CDN.
	 * Used for Used CSS output and Elementor CSS files. Only same-origin
	 * https image URLs are touched; fonts, data: URIs and externals are left
	 * alone. Any legacy proxied-URL prefixes are migrated back to the original.
	 *
	 * @param string $css
	 * @return string
	 */
	public static function rewrite_css_urls( $css ) {
		if ( ! is_string( $css ) || '' === $css || ! self::any_delivering() ) {
			return $css;
		}
		$ep = (string) EasyOpt_Config::get( 'cloud_endpoint', '' );
		$ep = '' !== $ep ? untrailingslashit( $ep ) . '/' : '';
		return preg_replace_callback(
			'/url\(\s*(["\']?)([^"\')\s]+)\1\s*\)/i',
			function ( $m ) use ( $ep ) {
				$url = $m[2];
				if ( 0 === stripos( $url, 'data:' ) ) {
					return $m[0];
				}
				if ( '' !== $ep && 0 === strpos( $url, $ep ) ) {
					return $m[0]; // already ours
				}
				// Migrate any legacy proxied-URL prefix back to the original.
				if ( 0 === strpos( $url, 'https://cdn.shortpixel.ai/spai/' ) ) {
					$pos = strpos( $url, '/http' );
					if ( false !== $pos ) {
						$url = substr( $url, $pos + 1 );
					}
				}
				if ( ! self::same_host( $url ) ) { // H6: exact host, not substring
					return $m[0];
				}
				$path = wp_parse_url( $url, PHP_URL_PATH );
				$ext  = $path ? strtolower( pathinfo( $path, PATHINFO_EXTENSION ) ) : '';
				if ( ! in_array( $ext, array( 'jpg', 'jpeg', 'png', 'gif', 'bmp', 'webp', 'avif' ), true ) ) {
					return $m[0];
				}
				$cdn = self::any_sign( $url );
				return '' === $cdn ? $m[0] : 'url(' . $cdn . ')';
			},
			$css
		);
	}

	/** Global image-error fallback script (Cloud builds it against its endpoint). */
	public static function print_fallback_script() {
		if ( self::any_delivering() ) {
			EasyOpt_CDN_Cloud::print_fallback_script();
		}
	}

	/**
	 * Rewrite image URLs in the HTML buffer to the CDN.
	 *
	 * @param string $html
	 * @return string
	 */
	public function modify_content_with_cdn( $html ) {
		if ( self::any_delivering() ) {
			return EasyOpt_CDN_Cloud::rewrite( $html );
		}
		return $html;
	}

	/**
	 * Clear Elementor's generated CSS so it is rebuilt from scratch, picking
	 * up (or dropping) CDN background URLs.
	 */
	public static function regenerate_elementor_css() {
		if ( ! class_exists( '\Elementor\Plugin' ) ) {
			return false;
		}
		$instance = \Elementor\Plugin::$instance;
		if ( isset( $instance->files_manager ) && method_exists( $instance->files_manager, 'clear_cache' ) ) {
			$instance->files_manager->clear_cache();
			return true;
		}
		return false;
	}
}
