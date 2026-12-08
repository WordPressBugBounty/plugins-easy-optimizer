<?php
/**
 * WooCommerce compatibility layer.
 *
 * Cache-level integrations for WooCommerce:
 *
 *  1. Dynamic-page exclusion — never WRITE the cart, checkout, account or any
 *     WC endpoint page to cache. The check runs at buffer time via the
 *     `easyopt_cache_html_cacheable` filter, where WooCommerce's conditional
 *     tags (is_cart()/is_checkout()/is_account_page()/is_wc_endpoint_url())
 *     are reliable, so it also covers custom and translated page slugs that a
 *     static URL list would miss.
 *
 *  2. Currency-cookie keying — when a multi-currency switcher is active, vary
 *     the cache by its currency cookie so shoppers always see prices in the
 *     currency they selected. Only registers a cookie when its plugin is
 *     detected, so single-currency stores keep one cache variant per page.
 *
 *  3. Stock-change cache purge — when a product's stock level changes
 *     (purchase, manual edit, variation update, REST inventory sync), purge
 *     the product page, shop page and related taxonomy archives so stock
 *     badges, counts and "Add to Cart" buttons stay accurate.
 *
 *     (2.9.0) Only a change the listings show clears the listings. A new
 *     stock count (every order line) clears the product page alone; the
 *     shop, home and category pages, with all their pagination, are cleared
 *     when the product sells out or comes back, when a sale starts or ends,
 *     or when a REST update changes something a product card shows. Clearing
 *     them on every order took ~1,000 of 4,500 cached pages on a store with
 *     1,900 products and 131 categories (chashmah.com).
 *
 * @package EasyOptimizer
 * @since   2.2.0
 */

if ( ! defined( 'ABSPATH' ) ) {
    exit;
}

class EasyOpt_Compat_WooCommerce {

    /**
     * Wire up — only when WooCommerce is present.
     */
    public static function init() {

        if ( ! class_exists( 'WooCommerce' ) ) {
            return;
        }

        // ── 1. Never cache cart / checkout / account / WC endpoints ──
        // Buffer-time filter: at this point WC conditional tags are resolved,
        // so custom/translated slugs are handled correctly.
        add_filter( 'easyopt_cache_html_cacheable', array( __CLASS__, 'exclude_dynamic_pages' ), 10, 2 );

        // ── 2. Vary cache by currency-switcher cookie (when one is active) ──
        // (2.9.0) Registered from easy-optimizer.php at load time instead,
        // so the cookie list is right before plugins_loaded:20.

        // ── 3. Stock change purge ──
        add_action( 'woocommerce_product_set_stock',  array( __CLASS__, 'on_stock_change' ) );
        add_action( 'woocommerce_variation_set_stock', array( __CLASS__, 'on_stock_change' ) );
        // (2.9.0) Sold out / back in stock: the listings change too.
        add_action( 'woocommerce_product_set_stock_status',   array( __CLASS__, 'on_stock_status_change' ), 10, 3 );
        add_action( 'woocommerce_variation_set_stock_status', array( __CLASS__, 'on_stock_status_change' ), 10, 3 );

        // REST inventory sync. (2.9.0) What changed is noted before the save.
        add_action( 'woocommerce_before_product_object_save', array( __CLASS__, 'note_changes' ) );
        add_action( 'woocommerce_rest_insert_product_object', array( __CLASS__, 'on_rest_product_update' ), 10, 3 );

        // ── 4. Scheduled sale start / end (2.8.2) ──
        add_action( 'wc_after_products_starting_sales', array( __CLASS__, 'on_scheduled_sales' ) );
        add_action( 'wc_after_products_ending_sales',   array( __CLASS__, 'on_scheduled_sales' ) );
    }

    /* ─────────────────────────────────────────────
     *  1. Dynamic-page exclusion (write-time)
     * ───────────────────────────────────────────── */

    /**
     * Block caching of WooCommerce dynamic pages. Returns false (do not cache)
     * for cart / checkout / account / WC endpoint pages; otherwise leaves the
     * decision untouched.
     *
     * @param  bool        $cacheable Current cacheable decision.
     * @param  string|null $html      Buffered HTML (unused).
     * @return bool
     */
    public static function exclude_dynamic_pages( $cacheable, $html = null ) {
        unset( $html );
        if ( ! $cacheable ) {
            return $cacheable;
        }
        if ( class_exists( 'EasyOpt_Config' ) && EasyOpt_Config::is_woo_dynamic_page() ) {
            return false;
        }
        return $cacheable;
    }

    /* ─────────────────────────────────────────────
     *  2. Currency-cookie keying
     * ───────────────────────────────────────────── */

    /**
     * Add the active currency switcher's cookie to the cache key. Detection is
     * per-plugin so stores without a switcher are never fragmented.
     *
     * Both the runtime writer (EasyOpt_Cache::include_cookie_tag()) and the
     * drop-in read this same filter, so the keys always line up.
     *
     * @param  array $cookies Existing include-cookie names.
     * @return array
     */
    public static function register_currency_cookies( $cookies ) {

        $cookies = (array) $cookies;

        // (2.9.0) Registered at load time now, so check for WooCommerce here
        // (init() used to do it before adding the filter).
        if ( ! class_exists( 'WooCommerce' ) ) {
            return $cookies;
        }

        // WooCommerce Multi Currency / CURCY (VillaTheme).
        if ( defined( 'WOOMULTI_CURRENCY_VERSION' )
             || defined( 'WOOMULTI_CURRENCY_F_VERSION' )
             || class_exists( 'WOOMULTI_CURRENCY_Data' )
             || class_exists( 'WOOMULTI_CURRENCY_F_Data' ) ) {
            $cookies[] = 'wmc_current_currency';
        }

        // WPML WooCommerce Multilingual (WCML).
        if ( class_exists( 'woocommerce_wpml' ) ) {
            $cookies[] = 'wcml_currency';
        }

        // Aelia Currency Switcher.
        if ( class_exists( 'WC_Aelia_CurrencySwitcher' ) ) {
            $cookies[] = 'aelia_cs_selected_currency';
        }

        // FOX – Currency Switcher Professional for WooCommerce (WOOCS).
        if ( class_exists( 'WOOCS' ) ) {
            $cookies[] = 'woocommerce_current_currency';
        }

        /**
         * Filter the WooCommerce currency cookies added to the cache key.
         * Lets store owners register a switcher we don't detect.
         *
         * @param array $cookies Currency cookie names.
         */
        $cookies = (array) apply_filters( 'easyopt_woo_currency_cookies', $cookies );

        return array_values( array_unique( array_filter( array_map( 'strval', $cookies ) ) ) );
    }

    /* ─────────────────────────────────────────────
     *  3. Stock-change cache purge
     * ───────────────────────────────────────────── */

    /**
     * (2.9.0) Product fields a product card in the shop, home or category
     * pages shows. A REST update that changes none of them clears only the
     * product page.
     */
    const LISTING_PROPS = array(
        'name', 'slug', 'status', 'catalog_visibility', 'featured', 'menu_order',
        'price', 'regular_price', 'sale_price', 'date_on_sale_from', 'date_on_sale_to',
        'image_id', 'category_ids', 'tag_ids', 'short_description', 'stock_status',
        'average_rating', 'rating_counts', 'review_count', 'attributes', 'parent_id',
        'post_password', 'date_created',
    );

    /** (2.9.0) Product id => names of the fields changed in this request. */
    private static $changed = array();

    /**
     * A new stock count: only the product page shows it. (2.9.0) Selling out
     * or coming back in stock clears the listings, in on_stock_status_change().
     *
     * @param \WC_Product $product Product object (passed by WooCommerce).
     */
    public static function on_stock_change( $product ) {
        self::purge_product_pages( $product, false );
    }

    /**
     * (2.9.0) In stock / out of stock / on backorder changed. A variation
     * clears its product's page; when the whole product's status changes
     * WooCommerce fires this again for the product, which clears the listings.
     *
     * @param int         $product_id   Product or variation id.
     * @param string      $stock_status New status.
     * @param \WC_Product $product      Product object (WooCommerce 3.x+).
     */
    public static function on_stock_status_change( $product_id, $stock_status = '', $product = null ) {
        if ( ! is_object( $product ) && function_exists( 'wc_get_product' ) ) {
            $product = wc_get_product( $product_id );
        }
        $variation = is_object( $product ) && method_exists( $product, 'is_type' ) && $product->is_type( 'variation' );
        self::purge_product_pages( $product, ! $variation );
    }

    /**
     * (2.9.0) Note which fields a save changes, for on_rest_product_update().
     *
     * @param \WC_Product $product Product about to be saved.
     */
    public static function note_changes( $product ) {
        if ( ! is_object( $product ) || ! method_exists( $product, 'get_changes' ) || ! method_exists( $product, 'get_id' ) ) {
            return;
        }
        $id = (int) $product->get_id();
        $was = isset( self::$changed[ $id ] ) ? self::$changed[ $id ] : array();
        self::$changed[ $id ] = array_values( array_unique( array_merge( $was, array_keys( (array) $product->get_changes() ) ) ) );
    }

    /**
     * Purge when a product is created / updated via the WC REST API.
     * (2.9.0) The listings only when a field they show changed; inventory
     * syncs that send the same product again, or a new count, clear the
     * product page alone.
     *
     * @param \WC_Product $product  Product object.
     * @param mixed       $request  REST request.
     * @param bool        $creating True when the product is new.
     */
    public static function on_rest_product_update( $product, $request = null, $creating = false ) {
        $id      = is_object( $product ) && method_exists( $product, 'get_id' ) ? (int) $product->get_id() : 0;
        $changed = isset( self::$changed[ $id ] ) ? self::$changed[ $id ] : null;
        unset( self::$changed[ $id ] );
        $listings = $creating || null === $changed || array() !== array_intersect( $changed, self::LISTING_PROPS );
        self::purge_product_pages( $product, $listings );
    }

    /**
     * (2.8.2) A scheduled sale started or ended.
     *
     * WooCommerce's daily sale job changes only the price fields, and its
     * data store then skips wp_update_post(), so save_post never fires and
     * the cached pages kept the old price until someone cleared the cache.
     *
     * @param int[] $product_ids Products and variations whose sale changed.
     */
    public static function on_scheduled_sales( $product_ids ) {
        if ( ! function_exists( 'wc_get_product' ) ) {
            return;
        }
        foreach ( array_unique( array_map( 'intval', (array) $product_ids ) ) as $id ) {
            $product = $id > 0 ? wc_get_product( $id ) : null;
            if ( $product ) {
                self::purge_product_pages( $product );
            }
        }
    }

    /* ─────────────────────────────────────────────
     *  Shared purge helper
     * ───────────────────────────────────────────── */

    /**
     * Purge a product's URL, the shop page, and its taxonomy archives. Archive
     * pages (shop, categories, tags, home) are purged WITH their pagination;
     * the single product page is purged on its own.
     *
     * @param \WC_Product $product  WooCommerce product object.
     * @param bool        $listings (2.9.0) False: the product page only.
     */
    private static function purge_product_pages( $product, $listings = true ) {

        if ( ! is_object( $product ) || ! method_exists( $product, 'get_id' ) ) {
            return;
        }

        $product_id = $product->get_id();
        if ( ! $product_id ) {
            return;
        }

        // For variations, purge the parent (the page visitors actually see).
        if ( method_exists( $product, 'is_type' ) && $product->is_type( 'variation' ) ) {
            $parent_id = $product->get_parent_id();
            if ( $parent_id ) {
                $product_id = $parent_id;
            }
        }

        if ( ! class_exists( 'EasyOpt_Cache' ) ) {
            return;
        }
        // (2.8.2) Nothing to purge with the page cache off; this used to run
        // 13 queries on every stock change regardless.
        if ( method_exists( 'EasyOpt_Cache', 'is_enabled' ) && ! EasyOpt_Cache::is_enabled() ) {
            return;
        }

        // (2.5.4 / perf #3) Stock changes fire inside CHECKOUT requests — a
        // multi-line-item order used to run this whole fan-out (globs + the
        // per-URL hosting/Cloudflare hooks) once per line item while the
        // customer waited. All URLs now go through the deduplicated purge
        // queue and are drained once on shutdown, after the response has been
        // flushed. Same URLs purged, none of the checkout latency.
        $queue = method_exists( 'EasyOpt_Cache', 'queue_url_purge' );

        // Product page (single — no pagination).
        $url = get_permalink( $product_id );
        if ( $url ) {
            $queue ? EasyOpt_Cache::queue_url_purge( $url ) : EasyOpt_Cache::clear_url( $url );
        }

        if ( ! $listings ) {
            if ( class_exists( 'EasyOpt_Debug_Log' ) ) {
                EasyOpt_Debug_Log::info( 'compat', sprintf( 'WooCommerce product %d stock changed — purged its page.', $product_id ) );
            }
            return;
        }

        // Shop page (archive — with pagination).
        if ( function_exists( 'wc_get_page_id' ) ) {
            $shop_id = wc_get_page_id( 'shop' );
            if ( $shop_id > 0 ) {
                $shop_url = get_permalink( $shop_id );
                if ( $shop_url ) {
                    $queue ? EasyOpt_Cache::queue_url_purge( $shop_url, true ) : EasyOpt_Cache::clear_url( $shop_url, true );
                }
            }
        }

        // Homepage (often shows featured / latest products) — with pagination.
        $queue ? EasyOpt_Cache::queue_url_purge( home_url( '/' ), true ) : EasyOpt_Cache::clear_url( home_url( '/' ), true );

        // Taxonomy archives (categories, tags) — with pagination.
        $taxonomies = get_object_taxonomies( get_post_type( $product_id ) );
        foreach ( $taxonomies as $tax ) {
            $tax_obj = get_taxonomy( $tax );
            if ( ! $tax_obj || empty( $tax_obj->public ) ) {
                continue;
            }
            $terms = wp_get_post_terms( $product_id, $tax, array( 'fields' => 'all' ) );
            if ( is_wp_error( $terms ) ) {
                continue;
            }
            foreach ( $terms as $term ) {
                $link = get_term_link( $term );
                if ( ! is_wp_error( $link ) ) {
                    $queue ? EasyOpt_Cache::queue_url_purge( $link, true ) : EasyOpt_Cache::clear_url( $link, true );
                }
            }
        }

        // Log.
        if ( class_exists( 'EasyOpt_Debug_Log' ) ) {
            // (2.9.0) Info, not a warning: this is routine.
            EasyOpt_Debug_Log::info(
                'compat',
                sprintf( 'WooCommerce product %d changed — purged product and related pages.', $product_id )
            );
        }
    }
}
