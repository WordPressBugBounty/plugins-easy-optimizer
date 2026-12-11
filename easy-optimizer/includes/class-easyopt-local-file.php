<?php
/**
 * (2.9.2) One guard for every URL → local file the optimizers read.
 *
 * Used CSS, Minify, Fonts, Lazy load (and Lazy BG, through Used CSS) turn a
 * URL found in the page into a file on disk and read it. The URL can come
 * from post content, so before 2.9.2 a stylesheet link to /wp-config.php,
 * /../outside.txt or a link inside uploads pointing elsewhere was read and its
 * contents written to a public cache file (CVE-2026-149745).
 *
 * Each resolver still maps a URL to a candidate path its own way (subdirectory
 * installs, the CDN host, Cloud CDN wrapping, %20 names all stay as they
 * were). The candidate is then accepted only when:
 *
 *   - the URL as written, and after one rawurldecode, has no NUL byte and
 *     no `..` segment (either slash);
 *   - an absolute or protocol-relative URL is on the site's own host
 *     (www-insensitive) or the Used CSS CDN host (easyopt_rucss_cdn_url);
 *   - realpath() finds a regular file inside one of the allowed roots
 *     (ABSPATH, WP_CONTENT_DIR, WP_PLUGIN_DIR, WPMU_PLUGIN_DIR, the uploads
 *     base dir, the theme directories), compared resolved-to-resolved with a
 *     trailing separator and case-insensitively on Windows, so a symlinked
 *     wp-content or a Bedrock layout keeps working;
 *   - no folder or file below that root starts with a dot (.env, .git/…),
 *     counted from the root so Flywheel's dot-named core folder is fine;
 *   - the extension is on the caller's list.
 *
 * A refused URL is simply "not a local file": every caller already keeps the
 * original tag as it is in that case, so a page never loses its CSS.
 *
 * Cost: only when a resolver runs, i.e. while a page is being optimized (a
 * cache MISS). Roots are resolved once per request; a result is remembered
 * for the rest of the request. Nothing here runs on a cache HIT.
 *
 * Loaded through the classmap in class-easyopt-autoloader.php; the resolvers
 * also require this file when no autoloader is registered (standalone tests).
 *
 * @since 2.9.2
 */

if ( ! defined( 'ABSPATH' ) ) {
    exit;
}

if ( ! class_exists( 'EasyOpt_Local_File', false ) ) {

    final class EasyOpt_Local_File {

        const CSS    = array( 'css' );
        const JS     = array( 'js', 'mjs' );
        const IMAGES = array( 'jpg', 'jpeg', 'jpe', 'jfif', 'png', 'gif', 'webp', 'avif', 'svg', 'bmp', 'ico', 'tif', 'tiff', 'heic', 'heif' );

        /** Results remembered per request, at most this many. */
        const MEMO_MAX = 2000;

        /** @var string[]|null Resolved roots, '/'-separated, trailing '/', longest first. */
        private static $roots = null;

        /** @var string[]|null Lower-case hosts a local URL may name, without "www.". */
        private static $hosts = null;

        /** @var array<string,string|false> */
        private static $memo = array();

        /**
         * Accept a resolver's candidate path, or refuse it.
         *
         * @param string       $url  The URL as found in the page (query and fragment allowed).
         * @param string|false $path The absolute path the resolver mapped it to.
         * @param string[]     $exts Allowed extensions, lower-case, without the dot.
         * @return string|false The same $path when it is safe to read, otherwise false.
         */
        public static function contain( $url, $path, array $exts ) {
            if ( ! is_string( $path ) || '' === $path ) {
                return false;
            }
            $key = $path . "\n" . implode( ',', $exts ) . "\n" . (string) $url;
            if ( array_key_exists( $key, self::$memo ) ) {
                return self::$memo[ $key ];
            }

            $verdict = self::check( (string) $url, $path, $exts );

            // A missing file is not remembered: a stylesheet a builder writes
            // later in the same request (Elementor post CSS) must still count.
            if ( 'missing' === $verdict ) {
                return false;
            }
            $result = ( true === $verdict ) ? $path : false;
            if ( count( self::$memo ) < self::MEMO_MAX ) {
                self::$memo[ $key ] = $result;
            }
            return $result;
        }

        /**
         * True when the URL's path has a NUL byte or a `..` segment, as written
         * or after one rawurldecode. Query and fragment are ignored.
         *
         * @param string $url
         * @return bool
         */
        public static function is_suspect_url( $url ) {
            $url  = (string) $url;
            $path = substr( $url, 0, strcspn( $url, '?#' ) );
            foreach ( array( $path, rawurldecode( $path ) ) as $s ) {
                if ( false !== strpos( $s, "\0" ) ) {
                    return true;
                }
                foreach ( preg_split( '#[/\\\\]#', $s ) as $seg ) {
                    if ( '..' === $seg ) {
                        return true;
                    }
                }
            }
            return false;
        }

        /**
         * False for content that must never be copied into a public file or
         * fed to a minifier: PHP open tags and NUL bytes. A stylesheet or
         * script never needs them; the caller then keeps the original tag.
         *
         * @param string $contents
         * @return bool
         */
        public static function is_safe_contents( $contents ) {
            $contents = (string) $contents;
            return false === stripos( $contents, '<?php' )
                && false === strpos( $contents, '<?=' )
                && false === strpos( $contents, "\0" );
        }

        /**
         * Forget the remembered roots, hosts and results (tests, multisite
         * switches in long CLI runs).
         */
        public static function reset() {
            self::$roots = null;
            self::$hosts = null;
            self::$memo  = array();
        }

        /* ── internals ─────────────────────────────────────────────── */

        /**
         * @return true|false|string true = safe, false = refused, 'missing' = no such file.
         */
        private static function check( $url, $path, array $exts ) {
            if ( self::is_suspect_url( $url ) || false !== strpos( $path, "\0" ) ) {
                return false;
            }
            if ( ! self::is_local_url( $url ) ) {
                return false;
            }

            $real = @realpath( $path ); // phpcs:ignore WordPress.PHP.NoSilencedErrors.Discouraged
            if ( false === $real ) {
                return 'missing';
            }
            // is_file() on $path, not $real: same file (both follow links),
            // and the caller's own is_file()/stat() of $path right after is
            // then answered from PHP's stat cache instead of the disk again.
            if ( ! @is_file( $path ) ) { // phpcs:ignore WordPress.PHP.NoSilencedErrors.Discouraged
                return false;
            }
            $norm = self::norm( $real );

            $root = self::root_of( $norm );
            if ( '' === $root ) {
                return false;
            }
            $rel = substr( $norm, strlen( $root ) );
            foreach ( explode( '/', $rel ) as $seg ) {
                if ( '' !== $seg && '.' === $seg[0] ) {
                    return false; // .env, .git/config, .hidden/x.css
                }
            }
            $base = basename( $norm );
            if ( false !== strpos( $base, ':' ) ) {
                return false; // Windows alternate data stream (file.php::$DATA)
            }
            $ext = strtolower( (string) pathinfo( $base, PATHINFO_EXTENSION ) );
            return '' !== $ext && in_array( $ext, $exts, true );
        }

        /** Root-relative, relative, or on one of the site's own hosts. */
        private static function is_local_url( $url ) {
            $url = trim( (string) $url );
            if ( 0 === strpos( $url, '//' ) ) {
                $host = wp_parse_url( 'http:' . $url, PHP_URL_HOST );
            } elseif ( preg_match( '#^[a-z][a-z0-9+.\-]*:#i', $url ) ) {
                if ( ! preg_match( '#^https?://#i', $url ) ) {
                    return false; // file:, data:, php:, C:\…
                }
                $host = wp_parse_url( $url, PHP_URL_HOST );
            } else {
                return true; // /path or path: resolved against the root, then contained
            }
            $host = self::bare_host( $host );
            return '' !== $host && in_array( $host, self::hosts(), true );
        }

        private static function hosts() {
            if ( null !== self::$hosts ) {
                return self::$hosts;
            }
            $hosts = array();
            $urls  = array( home_url(), site_url() );
            $cdn   = (string) apply_filters( 'easyopt_rucss_cdn_url', '' );
            if ( '' !== $cdn ) {
                $urls[] = 0 === strpos( $cdn, '//' ) ? 'http:' . $cdn : $cdn;
            }
            foreach ( $urls as $u ) {
                $h = self::bare_host( wp_parse_url( (string) $u, PHP_URL_HOST ) );
                if ( '' !== $h ) {
                    $hosts[] = $h;
                }
            }
            self::$hosts = array_values( array_unique( $hosts ) );
            return self::$hosts;
        }

        private static function bare_host( $host ) {
            $host = strtolower( trim( (string) $host ) );
            return 0 === strpos( $host, 'www.' ) ? substr( $host, 4 ) : $host;
        }

        /** The longest allowed root containing $norm, or ''. */
        private static function root_of( $norm ) {
            $ci = self::case_insensitive();
            foreach ( self::roots() as $root ) {
                $len = strlen( $root );
                if ( $ci ? 0 === strncasecmp( $norm, $root, $len ) : 0 === strncmp( $norm, $root, $len ) ) {
                    return $root;
                }
            }
            return '';
        }

        private static function roots() {
            if ( null !== self::$roots ) {
                return self::$roots;
            }
            $cands = array();
            foreach ( array( 'ABSPATH', 'WP_CONTENT_DIR', 'WP_PLUGIN_DIR', 'WPMU_PLUGIN_DIR' ) as $const ) {
                if ( defined( $const ) ) {
                    $cands[] = (string) constant( $const );
                }
            }
            if ( function_exists( 'wp_upload_dir' ) ) {
                $up = wp_upload_dir( null, false );
                if ( is_array( $up ) && ! empty( $up['basedir'] ) ) {
                    $cands[] = (string) $up['basedir'];
                }
            }
            if ( ! empty( $GLOBALS['wp_theme_directories'] ) ) {
                foreach ( (array) $GLOBALS['wp_theme_directories'] as $dir ) {
                    $cands[] = (string) $dir;
                }
            } elseif ( function_exists( 'get_theme_root' ) ) {
                $cands[] = (string) get_theme_root();
            }

            $roots = array();
            foreach ( $cands as $dir ) {
                // realpath() alone: it fails for a folder that does not exist,
                // and a root that is a file can contain nothing anyway.
                $real = '' === $dir ? false : @realpath( $dir ); // phpcs:ignore WordPress.PHP.NoSilencedErrors.Discouraged
                if ( false !== $real ) {
                    $roots[] = rtrim( self::norm( $real ), '/' ) . '/';
                }
            }
            $roots = array_values( array_unique( $roots ) );
            usort( $roots, function ( $a, $b ) {
                return strlen( $b ) - strlen( $a );
            } );
            self::$roots = $roots;
            return $roots;
        }

        private static function norm( $path ) {
            return str_replace( '\\', '/', (string) $path );
        }

        private static function case_insensitive() {
            return '\\' === DIRECTORY_SEPARATOR;
        }
    }
}
