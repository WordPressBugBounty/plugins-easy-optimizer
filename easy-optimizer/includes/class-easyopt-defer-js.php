<?php
/**
 * Defer JS — adds the native `defer` attribute to external scripts.
 *
 * Scripts download in parallel and execute after HTML parsing completes,
 * in document order, before DOMContentLoaded.
 *
 * (2.8.0) Its own engine with its own toggle (easyopt_defer_js) and its own
 * exclusion list (easyopt_defer_js_exclude), so it can run alongside Delay
 * JS. Defer runs first in the buffer pipeline; Delay then rewrites the
 * delayed scripts and keeps `defer`, so its loader replays plain scripts,
 * then deferred, then async. Exclude URLs and Exclude jQuery stay shared
 * with Delay JS.
 *
 * (2.9.0) Exclude jQuery keeps jQuery itself and jQuery Migrate only, found
 * by WordPress's script ids or the file name (WP Rocket matches the file
 * name). It used to match "jquery" anywhere in the tag, so plugin files such
 * as jquery.tctabs.min.js stayed render-blocking while the scripts they need
 * were deferred, and they crashed (TM Extra Product Options on chashmah.com).
 *
 * (2.8.0) Works the way WP Rocket's Defer JS does (3.24, DeferJS.php):
 *   - every script file gets `defer`, unless it is already async/defer or
 *     matches an exclusion: the user's list, Exclude jQuery, or the built-in
 *     list of files known to break when deferred (EXTERNAL_EXCLUSIONS);
 *   - inline code that calls jQuery is wrapped in a DOMContentLoaded
 *     listener so it runs after the deferred jQuery, unless it matches
 *     INLINE_EXCLUSIONS. When jQuery itself is excluded nothing is wrapped.
 * Script dependencies are not checked: inline code that calls another
 * deferred file straight away runs before it, and the fix is to exclude
 * that file. Two things differ on purpose: non-JavaScript blocks (JSON,
 * templates, modules) are never wrapped, and neither are our own scripts.
 *
 * @package EasyOptimizer
 * @since   2.0.3
 */

if ( ! defined( 'ABSPATH' ) ) {
    exit;
}

class EasyOpt_Defer_JS {

    /** Classic-script type values. Anything else (module, JSON, easyoptscript) is left alone. */
    const JS_TYPES = array( '', 'text/javascript', 'application/javascript', 'application/ecmascript', 'application/x-javascript' );

    /**
     * (2.8.0) Script files that break when deferred, matched as regular
     * expressions against the src. WP Rocket's defer_js_external_exclusions
     * list (dynamic-lists.json, 3.24), with its LCP beacon swapped for ours.
     */
    const EXTERNAL_EXCLUSIONS = array(
        'gist.github.com',
        'content.jwplatform.com',
        'js.hsforms.net',
        'www.uplaunch.com',
        'google.com/recaptcha',
        'widget.reviews.co.uk',
        'verify.authorize.net/anetseal',
        'lib/admin/assets/lib/webfont/webfont.min.js',
        'app.mailerlite.com',
        'widget.reviews.io',
        'simplybook.(.*)/v2/widget/widget.js',
        '/wp-includes/js/dist/i18n.min.js',
        '/wp-content/plugins/wpfront-notification-bar/js/wpfront-notification-bar(.*).js',
        '/wp-content/plugins/oxygen/component-framework/vendor/aos/aos.js',
        '/wp-content/plugins/ewww-image-optimizer/includes/check-webp(.min)?.js',
        'static.mailerlite.com/data/(.*).js',
        'cdn.voxpow.com/static/libs/v1/(.*).js',
        'cdn.voxpow.com/media/trackers/js/(.*).js',
        'use.typekit.net',
        'www.idxhome.com',
        '/wp-includes/js/dist/vendor/lodash(.min)?.js',
        '/wp-includes/js/dist/api-fetch(.min)?.js',
        '/wp-includes/js/dist/i18n(.min)?.js',
        '/wp-includes/js/dist/vendor/wp-polyfill(.min)?.js',
        '/wp-includes/js/dist/url(.min)?.js',
        '/wp-includes/js/dist/hooks(.min)?.js',
        'www.paypal.com/sdk/js',
        'js-eu1.hsforms.net',
        'yanovis.Voucher.js',
        '/carousel-upsells-and-related-product-for-woocommerce/assets/js/glide.min.js',
        'use.typekit.com',
        '/artale/modules/kirki/assets/webfont.js',
        '/api/scripts/lb_cs.js',
        'js.hscta.net/cta/current.js',
        'widget.refari.co',
        'player.vdocipher.com',
        '/assets/easyopt-beacon(.min)?.js',
    );

    /**
     * (2.8.0) Inline code that is never wrapped, matched as plain text.
     * WP Rocket's defer_js_inline_exclusions list (dynamic-lists.json, 3.24).
     */
    const INLINE_EXCLUSIONS = array(
        'DOMContentLoaded',
        'document.write',
        'window.lazyLoadOptions',
        'N.N2_',
        'rev_slider_wrapper',
        'FB3D_CLIENT_LOCALE',
        'ewww_webp_supported',
        'anr_captcha_field_div',
        'renderInvisibleReCaptcha',
        'bookingInProgress',
    );

    /**
     * (2.9.0) jQuery itself and jQuery Migrate: WordPress's script ids, or a
     * jquery[-migrate][-version][.slim][.min].js file (code.jquery.com, cdnjs).
     */
    const JQUERY_ID   = '/(?<![\w-])id\s*=\s*["\']?jquery(?:-core|-migrate)?-js(?![\w-])/i';
    const JQUERY_FILE = '#/jquery(?:-migrate)?(?:-?\d+(?:\.\d+)*)?(?:\.slim)?(?:\.min)?\.js(?:[?\#]|$)#i';

    /** (2.8.0) What marks inline code as calling jQuery (WP Rocket's rocket_defer_jquery_patterns). */
    const JQUERY_PATTERNS = 'jQuery|\$\.\(|\$\(';

    /**
     * Process the HTML buffer — add defer to external scripts.
     *
     * @param string $html Full HTML buffer.
     * @return string Modified HTML.
     */
    public static function process_buffer( $html ) {

        if ( ! EasyOpt_Config::js_defer_on() ) {
            return $html;
        }

        // WooCommerce dynamic pages — skip entirely. (2.9.0) And every other
        // page the cache never stores (DONOTCACHEPAGE, EDD and other built-in
        // never-cache URLs, the site's own Never Cache URLs), as WP Rocket does.
        if ( EasyOpt_Config::is_woo_dynamic_page()
             || ( class_exists( 'EasyOpt_Cache' ) && method_exists( 'EasyOpt_Cache', 'is_dynamic_page' )
                  && EasyOpt_Cache::is_dynamic_page() ) ) {
            return $html;
        }

        // Per-request debug switch: ?nodelayjs (or the master ?nooptimize).
        if ( function_exists( 'easyopt_debug_switch' )
             && ( easyopt_debug_switch( 'nodelayjs' ) || easyopt_debug_switch( 'nooptimize' ) ) ) {
            return $html;
        }

        // (2.6.2) Logged-in gate — see easyopt_skip_for_logged_in(). The
        // legacy easyopt_defer_js_admin filter still forces it back on.
        if ( easyopt_skip_for_logged_in( 'defer_js' )
             && ! apply_filters( 'easyopt_defer_js_admin', false ) ) {
            return $html;
        }

        // (2.6.5) Per-URL exclusions. Reported by a Tutor LMS user whose
        // course pages hung on a loading spinner. (2.9.0) Defer's own list.
        if ( class_exists( 'EasyOpt_Delay_JS' )
             && method_exists( 'EasyOpt_Delay_JS', 'is_url_excluded' )
             && EasyOpt_Delay_JS::is_url_excluded( 'defer_js_exclude_urls' ) ) {
            return $html;
        }

        $excludes = self::get_excludes();
        $builtin  = self::builtin_regex();
        // Once jQuery is kept out of Defer, inline code has nothing to wait for.
        $wrap = ! self::keeps_jquery()
            && ! in_array( 'jquery', $excludes, true )
            && 1 !== preg_match( '/jquery(?:.*)?\.js/i', implode( '|', $excludes ) );

        $easyopt_original = $html;
        $mask = class_exists( 'EasyOpt_HTML_Mask' ) ? new EasyOpt_HTML_Mask() : null;
        if ( $mask ) {
            $html = $mask->mask( $html );
        }

        $html = preg_replace_callback(
            '#<script\b([^>]*)>(.*?)</script>#si',
            function ( $m ) use ( $excludes, $builtin, $wrap ) {
                return self::rewrite( $m[0], $m[1], $m[2], $excludes, $builtin, $wrap );
            },
            $html
        );

        // (2.8.2) See EasyOpt_Delay_JS: too large to scan, say so in the log.
        if ( null === $html ) {
            if ( class_exists( 'EasyOpt_Debug_Log' ) ) {
                EasyOpt_Debug_Log::warn( 'defer-js', sprintf( 'Defer JS skipped this page: it is too large to scan (%d KB, PCRE error %d).', (int) ( strlen( $easyopt_original ) / 1024 ), preg_last_error() ) );
            }
            return $easyopt_original;
        }
        $easyopt_original = null;

        if ( $mask ) {
            $html = $mask->unmask( $html );
        }

        return $html;
    }

    /** (2.8.2) The built-in list as one regex. Minify JS skips the same files. */
    public static function builtin_regex() {
        return '#(' . str_replace( '#', '\#', implode( '|', self::EXTERNAL_EXCLUSIONS ) ) . ')#i';
    }

    /** Defer one script file, or wrap one inline jQuery snippet. */
    private static function rewrite( $tag, $atts, $body, array $excludes, $builtin, $wrap ) {
        if ( ! self::is_classic( $atts ) ) {
            return $tag;
        }

        if ( ! self::has_src( $atts ) ) {
            if ( $wrap && self::wraps( $tag, $atts, $body, $excludes ) ) {
                // (2.8.2) Newline first: code ending in a `// comment` used
                // to swallow the closing `});` and never ran.
                return '<script' . $atts . ">window.addEventListener('DOMContentLoaded', function() {" . $body . "\n});</script>";
            }
            return $tag;
        }

        if ( ! self::eligible( $tag, $atts, $excludes, $builtin ) ) {
            return $tag;
        }
        $open = '<script' . $atts . '>';
        return preg_replace( '/\s*>$/', ' defer>', $open, 1 ) . $body . '</script>';
    }

    /** Should this script file get defer? */
    private static function eligible( $tag, $atts, array $excludes, $builtin ) {
        if ( preg_match( '/\b(?:defer|async)\b/i', $atts ) ) {
            return false;
        }
        if ( self::keeps_jquery() && self::is_jquery( $atts ) ) {
            return false;
        }
        foreach ( $excludes as $pattern ) {
            if ( '' !== $pattern && EasyOpt_Config::text_matches( $tag, $pattern ) ) {
                return false;
            }
        }
        return ! ( preg_match( '/(?<![\w-])src\s*=\s*(?:["\']([^"\']+)["\']|([^\s"\'>]+))/i', $atts, $src )
                   && preg_match( $builtin, isset( $src[2] ) && '' !== $src[2] ? $src[2] : $src[1] ) );
    }

    /** Does this inline code call jQuery, and may it be wrapped? */
    private static function wraps( $tag, $atts, $body, array $excludes ) {
        if ( '' === trim( $body ) || preg_match( '/\bid\s*=\s*["\']easyopt-/i', $atts ) ) {
            return false;
        }
        if ( 1 !== preg_match( '/(' . self::JQUERY_PATTERNS . ')/msi', $body ) ) {
            return false;
        }
        foreach ( array_merge( self::INLINE_EXCLUSIONS, $excludes ) as $pattern ) {
            if ( '' !== $pattern && EasyOpt_Config::text_matches( $tag, $pattern ) ) {
                return false;
            }
        }
        return true;
    }

    /** A classic script? (Not a module, JSON, template, or a tag Delay JS already rewrote.) */
    private static function is_classic( $atts ) {
        // (2.8.2) Unquoted values too; `data-type=` is not a type.
        if ( preg_match( '/(?<![\w-])type\s*=\s*(?:["\']([^"\']*)["\']|([^\s"\'>]+))/i', $atts, $m ) ) {
            return in_array( strtolower( trim( isset( $m[2] ) && '' !== $m[2] ? $m[2] : $m[1] ) ), self::JS_TYPES, true );
        }
        return true;
    }

    /** (2.9.0) Is "Keep jQuery running normally" on? */
    private static function keeps_jquery() {
        return 1 === (int) EasyOpt_Config::get( 'defer_js_exclude_jquery', 1 );
    }

    /** (2.9.0) jQuery itself or jQuery Migrate, by id or file name. Not jquery.*.js plugin files. */
    public static function is_jquery( $atts ) {
        if ( preg_match( self::JQUERY_ID, $atts ) ) {
            return true;
        }
        return preg_match( '/(?<![\w-])src\s*=\s*(?:["\']([^"\']+)["\']|([^\s"\'>]+))/i', $atts, $src )
            && preg_match( self::JQUERY_FILE, isset( $src[2] ) && '' !== $src[2] ? $src[2] : $src[1] );
    }

    /** Has a real src (not Delay JS's data-easyopt-src)? */
    private static function has_src( $atts ) {
        return 1 === preg_match( '/(?<![\w-])src\s*=\s*(?:["\'][^"\']+["\']|[^\s"\'>]+)/i', $atts );
    }

    /**
     * The user's exclusions, matched as text against the whole tag: the
     * Delay loader and Defer's own list. jQuery is checked by is_jquery().
     *
     * @return string[]
     */
    private static function get_excludes() {
        // The Delay JS loader is injected after this pass; kept as a guard.
        $list = array( 'easyopt-delay-js' );

        $user = EasyOpt_Config::defer_js_exclude();
        if ( '' !== trim( $user ) ) {
            $list = array_merge( $list, array_filter( array_map( 'trim', preg_split( '/\r\n|\r|\n/', $user ) ) ) );
        }
        return (array) apply_filters( 'easyopt_defer_js_exclusions', $list );
    }
}
