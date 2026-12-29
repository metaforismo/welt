pub mod engine;
pub mod ffi;
pub mod types;

pub use engine::{FnMeasurer, Measurer, NoopMeasurer, WeltLayoutTree};
pub use types::*;

#[cfg(test)]
mod tests {
    use super::*;

    fn approx(a: f32, b: f32) -> bool {
        (a - b).abs() < 0.05
    }

    #[test]
    fn row_flex_grow_and_gap() {
        let mut tree = WeltLayoutTree::new();
        let mut root_s = WeltStyle::default();
        root_s.width = WeltDimension::px(300.0);
        root_s.height = WeltDimension::px(100.0);
        root_s.column_gap = WeltDimension::px(20.0);
        let root = tree.add_node(0, root_s, false);

        let mut c1_s = WeltStyle::default();
        c1_s.flex_grow = 1.0;
        let c1 = tree.add_node(1, c1_s, false);

        let mut c2_s = WeltStyle::default();
        c2_s.flex_grow = 2.0;
        let c2 = tree.add_node(2, c2_s, false);

        tree.set_children(root, &[c1, c2]);
        assert!(tree.compute(root, 300.0, 100.0, &mut NoopMeasurer));

        let r1 = tree.get_rect(c1);
        let r2 = tree.get_rect(c2);
        // Available = 300 - 20 = 280 -> 93.333 and 186.666
        assert!(approx(r1.x, 0.0) && approx(r1.width, 280.0 / 3.0) && approx(r1.height, 100.0));
        assert!(approx(r2.x, 280.0 / 3.0 + 20.0) && approx(r2.width, 560.0 / 3.0) && approx(r2.height, 100.0));
    }

    #[test]
    fn shrink_uses_scaled_inner_basis() {
        let mut tree = WeltLayoutTree::new();
        let mut root_s = WeltStyle::default();
        root_s.width = WeltDimension::px(200.0);
        root_s.height = WeltDimension::px(50.0);
        let root = tree.add_node(0, root_s, false);

        let mut c1_s = WeltStyle::default();
        c1_s.width = WeltDimension::px(100.0);
        c1_s.flex_shrink = 1.0;
        c1_s.overflow = OVERFLOW_HIDDEN;
        let c1 = tree.add_node(1, c1_s, false);

        let mut c2_s = WeltStyle::default();
        c2_s.width = WeltDimension::px(200.0);
        c2_s.flex_shrink = 2.0;
        c2_s.overflow = OVERFLOW_HIDDEN;
        let c2 = tree.add_node(2, c2_s, false);

        tree.set_children(root, &[c1, c2]);
        assert!(tree.compute(root, 200.0, 50.0, &mut NoopMeasurer));
        // Overflow = 100; scaled factors: 1*100=100, 2*200=400 (sum 500)
        // c1 shrinks by 20 -> 80; c2 shrinks by 80 -> 120
        let r1 = tree.get_rect(c1);
        let r2 = tree.get_rect(c2);
        assert!(approx(r1.width, 80.0), "got {}", r1.width);
        assert!(approx(r2.width, 120.0), "got {}", r2.width);
    }

    #[test]
    fn measure_callback_invoked_for_text_leaf() {
        struct FixedTextMeasurer;
        impl Measurer for FixedTextMeasurer {
            fn measure(&mut self, _tag: u64, max_w: f32, mode: u8, _: f32, _: u8) -> WeltSize {
                let single_line_w = 180.0;
                if mode == MEASURE_UNDEFINED || max_w >= single_line_w {
                    WeltSize { width: single_line_w, height: 20.0 }
                } else {
                    let lines = (single_line_w / max_w.max(20.0)).ceil();
                    WeltSize { width: max_w, height: lines * 20.0 }
                }
            }
        }
        let mut tree = WeltLayoutTree::new();
        let mut root_s = WeltStyle::default();
        root_s.flex_direction = FLEX_DIR_COLUMN;
        root_s.width = WeltDimension::px(100.0);
        let root = tree.add_node(0, root_s, false);

        let text_s = WeltStyle::default();
        let text = tree.add_node(42, text_s, true);
        tree.set_children(root, &[text]);

        assert!(tree.compute(root, 100.0, 400.0, &mut FixedTextMeasurer));
        let tr = tree.get_rect(text);
        assert!(approx(tr.width, 100.0), "got w={}", tr.width);
        assert!(approx(tr.height, 40.0), "got h={}", tr.height);
    }

    #[test]
    fn untrusted_nan_and_cycles_do_not_panic() {
        let mut tree = WeltLayoutTree::new();
        let mut bad = WeltStyle::default();
        bad.width = WeltDimension::px(f32::NAN);
        bad.flex_grow = f32::INFINITY;
        bad.flex_shrink = -5.0;
        bad.border = [f32::NAN, -1.0, f32::INFINITY, 2.0];
        let a = tree.add_node(1, bad, false);
        assert!(!tree.set_children(a, &[a])); // self-cycle rejected
        assert!(tree.compute(a, 300.0, 300.0, &mut NoopMeasurer));
        let r = tree.get_rect(a);
        assert!(r.x.is_finite() && r.y.is_finite() && r.width.is_finite() && r.height.is_finite());
    }
}
