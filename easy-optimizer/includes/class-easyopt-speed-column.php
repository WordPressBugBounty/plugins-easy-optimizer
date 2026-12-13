<?php
/**
 * (2.9.0) The Speed column in Posts, Pages and Products (any public post
 * type with an admin list), and the "Test speed" bulk action.
 *
 * Admins only (manage_options); it can be hidden in Screen Options like any
 * column. The cells are drawn by assets/speed-report.js from the data each
 * row carries; tests start and report back over easyopt/v1/speed/posts*.
 * Feedback is a toast in the page, never an admin notice.
 *
 * @package EasyOptimizer
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class EasyOpt_Speed_Column {

	const COL  = 'easyopt_speed';
	const BULK = 'easyopt_speed_test';

	public static function init() {
		add_action( 'load-edit.php', array( __CLASS__, 'setup' ) );
	}

	/** The list screen of a post type that gets the column. */
	public static function setup() {
		global $typenow;
		if ( ! current_user_can( 'manage_options' ) ) {
			return;
		}
		$type = $typenow ? $typenow : 'post';
		if ( ! in_array( $type, EasyOpt_Speed_Report::post_types(), true ) ) {
			return;
		}
		add_filter( "manage_{$type}_posts_columns", array( __CLASS__, 'columns' ) );
		add_filter( 'default_hidden_columns', array( __CLASS__, 'default_hidden' ), 10, 2 );
		add_action( "manage_{$type}_posts_custom_column", array( __CLASS__, 'render_cell' ), 10, 2 );
		add_filter( "bulk_actions-edit-{$type}", array( __CLASS__, 'bulk_actions' ) );
		add_filter( "handle_bulk_actions-edit-{$type}", array( __CLASS__, 'handle_bulk' ), 10, 3 );
		add_action( 'admin_enqueue_scripts', array( __CLASS__, 'enqueue' ) );
		add_action( 'admin_footer', array( __CLASS__, 'footer' ) );
	}

	/** Before the date, or last. */
	public static function columns( $cols ) {
		$label = _x( 'Speed', 'posts list column', 'easy-optimizer' );
		$out   = array();
		foreach ( $cols as $k => $v ) {
			if ( 'date' === $k ) {
				$out[ self::COL ] = $label;
			}
			$out[ $k ] = $v;
		}
		if ( ! isset( $out[ self::COL ] ) ) {
			$out[ self::COL ] = $label;
		}
		return $out;
	}

	/**
	 * (2.9.1) Hidden on Posts until turned on in Screen Options: a blog lists
	 * many posts and most rows would show nothing. Pages, Products and other
	 * types show it. WordPress uses this only for someone who has never saved
	 * that screen's columns.
	 *
	 * @param string[]       $hidden Column ids hidden by default.
	 * @param WP_Screen|null $screen The list screen.
	 * @return string[]
	 */
	public static function default_hidden( $hidden, $screen ) {
		if ( $screen && 'edit' === $screen->base && 'post' === (string) $screen->post_type ) {
			$hidden[] = self::COL;
		}
		return $hidden;
	}

	public static function render_cell( $col, $post_id ) {
		if ( self::COL !== $col ) {
			return;
		}
		$c = EasyOpt_Speed_Report::cell( $post_id );
		printf(
			'<div class="eosr-cell" data-eosr="%s"><span class="eosr-cell__wait">&ndash;</span></div>',
			esc_attr( wp_json_encode( $c ) )
		);
	}

	public static function bulk_actions( $actions ) {
		$actions[ self::BULK ] = __( 'Test speed', 'easy-optimizer' );
		return $actions;
	}

	/** Without JavaScript: start the tests and come back; the cells show where each one is. */
	public static function handle_bulk( $redirect, $action, $ids ) {
		if ( self::BULK !== $action || ! current_user_can( 'manage_options' ) ) {
			return $redirect;
		}
		EasyOpt_Speed_Report::start_post_tests( array_slice( array_map( 'absint', (array) $ids ), 0, 20 ) );
		return $redirect;
	}

	public static function enqueue( $hook ) {
		if ( 'edit.php' !== $hook ) {
			return;
		}
		wp_enqueue_style( 'easyopt-speed-report', EASYOPT_URL . 'assets/speed-report.min.css', array(), EASYOPT_VERSION );
		wp_enqueue_script( 'easyopt-speed-report', EASYOPT_URL . 'assets/speed-report.min.js', array( 'wp-i18n' ), EASYOPT_VERSION, true );
		wp_set_script_translations( 'easyopt-speed-report', 'easy-optimizer' );
		wp_add_inline_script(
			'easyopt-speed-report',
			'window.EasyOptSpeed&&window.EasyOptSpeed.column(' . wp_json_encode( array(
				'restUrl' => esc_url_raw( rest_url( 'easyopt/v1' ) ),
				'nonce'   => wp_create_nonce( 'wp_rest' ),
				'bulk'    => self::BULK,
				'meta'    => EasyOpt_Speed_Report::column_meta(),
			) ) . ');'
		);
	}

	/** The icons the cells use. */
	public static function footer() {
		if ( class_exists( 'EasyOpt_Settings' ) ) {
			EasyOpt_Settings::render_icon_sprite();
		}
	}
}
