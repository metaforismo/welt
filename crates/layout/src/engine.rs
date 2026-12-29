//! Clean-room W3C CSS Flexible Box Layout Level 1 + Block + Absolute positioning engine.
//!
//! Designed for sub-0.5px parity with Chromium across arbitrary nested flex trees while remaining
//! zero-dependency, panic-free on untrusted input, and directly callable from C/Swift and WASM.

use crate::types::*;
use std::collections::HashMap;

const MAX_NODES: usize = 262_144;
const MAX_DEPTH: usize = 256;
const EPS: f32 = 1e-4;

#[derive(Debug, Clone)]
pub(crate) struct Node {
    pub tag: u64,
    pub style: WeltStyle,
    pub has_measure: bool,
    pub children: Vec<u32>,
    pub rect: WeltRect,
    pub abs_rect: WeltRect,
    pub content_size: WeltSize,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
struct CacheKey {
    node_id: u32,
    known_w: Option<u32>,
    known_h: Option<u32>,
    def_w: bool,
    def_h: bool,
    avail_w: Option<u32>,
    avail_h: Option<u32>,
    sizing_mode: u8, // 0=normal, 1=min_content, 2=max_content, 3=content_min_w, 4=content_min_h, 5=content_max_w, 6=content_max_h
}

#[derive(Debug, Clone, Copy)]
struct BoxEdges {
    pad_t: f32,
    pad_r: f32,
    pad_b: f32,
    pad_l: f32,
    bor_t: f32,
    bor_r: f32,
    bor_b: f32,
    bor_l: f32,
}

impl BoxEdges {
    fn from_style(style: &WeltStyle, cb_width: Option<f32>) -> Self {
        let pad = |d: WeltDimension| d.resolve_or_zero(cb_width).max(0.0);
        Self {
            pad_t: pad(style.padding[0]),
            pad_r: pad(style.padding[1]),
            pad_b: pad(style.padding[2]),
            pad_l: pad(style.padding[3]),
            bor_t: style.border[0].max(0.0),
            bor_r: style.border[1].max(0.0),
            bor_b: style.border[2].max(0.0),
            bor_l: style.border[3].max(0.0),
        }
    }

    #[inline]
    fn pb_h(&self) -> f32 {
        self.pad_l + self.pad_r + self.bor_l + self.bor_r
    }

    #[inline]
    fn pb_v(&self) -> f32 {
        self.pad_t + self.pad_b + self.bor_t + self.bor_b
    }

    #[inline]
    fn start_x(&self) -> f32 {
        self.bor_l + self.pad_l
    }

    #[inline]
    fn start_y(&self) -> f32 {
        self.bor_t + self.pad_t
    }
}

#[derive(Debug, Clone, Copy)]
struct MarginResolved {
    t: f32,
    r: f32,
    b: f32,
    l: f32,
    t_auto: bool,
    r_auto: bool,
    b_auto: bool,
    l_auto: bool,
}

impl MarginResolved {
    fn from_style(style: &WeltStyle, cb_width: Option<f32>) -> Self {
        let mut vals = [0.0f32; 4];
        let mut autos = [false; 4];
        for i in 0..4 {
            if style.margin[i].is_auto() {
                autos[i] = true;
            } else {
                vals[i] = style.margin[i].resolve_or_zero(cb_width);
            }
        }
        Self {
            t: vals[0],
            r: vals[1],
            b: vals[2],
            l: vals[3],
            t_auto: autos[0],
            r_auto: autos[1],
            b_auto: autos[2],
            l_auto: autos[3],
        }
    }
}

pub trait Measurer {
    fn measure(
        &mut self,
        node_tag: u64,
        max_width: f32,
        width_mode: u8,
        max_height: f32,
        height_mode: u8,
    ) -> WeltSize;
}

pub struct NoopMeasurer;
impl Measurer for NoopMeasurer {
    fn measure(&mut self, _: u64, _: f32, _: u8, _: f32, _: u8) -> WeltSize {
        WeltSize::default()
    }
}

pub struct FnMeasurer {
    pub func: WeltMeasureFn,
    pub user_data: *mut core::ffi::c_void,
}

impl Measurer for FnMeasurer {
    fn measure(
        &mut self,
        node_tag: u64,
        max_width: f32,
        width_mode: u8,
        max_height: f32,
        height_mode: u8,
    ) -> WeltSize {
        if let Some(f) = self.func {
            let sz = unsafe { f(node_tag, max_width, width_mode, max_height, height_mode, self.user_data) };
            WeltSize {
                width: if sz.width.is_finite() && sz.width > 0.0 { sz.width } else { 0.0 },
                height: if sz.height.is_finite() && sz.height > 0.0 { sz.height } else { 0.0 },
            }
        } else {
            WeltSize::default()
        }
    }
}

pub struct WeltLayoutTree {
    pub(crate) nodes: Vec<Node>,
}

impl Default for WeltLayoutTree {
    fn default() -> Self {
        Self::new()
    }
}

impl WeltLayoutTree {
    pub fn new() -> Self {
        Self { nodes: Vec::new() }
    }

    pub fn clear(&mut self) {
        self.nodes.clear();
    }

    pub fn add_node(&mut self, tag: u64, style: WeltStyle, has_measure: bool) -> u32 {
        if self.nodes.len() >= MAX_NODES {
            return u32::MAX;
        }
        let id = self.nodes.len() as u32;
        self.nodes.push(Node {
            tag,
            style: style.sanitize(),
            has_measure,
            children: Vec::new(),
            rect: WeltRect::default(),
            abs_rect: WeltRect::default(),
            content_size: WeltSize::default(),
        });
        id
    }

    pub fn set_style(&mut self, node_id: u32, style: WeltStyle, has_measure: bool) -> bool {
        if let Some(n) = self.nodes.get_mut(node_id as usize) {
            n.style = style.sanitize();
            n.has_measure = has_measure;
            true
        } else {
            false
        }
    }

    pub fn set_children(&mut self, parent_id: u32, children: &[u32]) -> bool {
        let count = self.nodes.len();
        if (parent_id as usize) >= count {
            return false;
        }
        for &c in children {
            if (c as usize) >= count || c == parent_id {
                return false;
            }
        }
        self.nodes[parent_id as usize].children.clear();
        self.nodes[parent_id as usize].children.extend_from_slice(children);
        true
    }

    pub fn get_rect(&self, node_id: u32) -> WeltRect {
        self.nodes.get(node_id as usize).map(|n| n.rect).unwrap_or_default()
    }

    pub fn get_abs_rect(&self, node_id: u32) -> WeltRect {
        self.nodes.get(node_id as usize).map(|n| n.abs_rect).unwrap_or_default()
    }

    pub fn get_content_size(&self, node_id: u32) -> WeltSize {
        self.nodes.get(node_id as usize).map(|n| n.content_size).unwrap_or_default()
    }

    pub fn compute<M: Measurer>(
        &mut self,
        root_id: u32,
        avail_width: f32,
        avail_height: f32,
        measurer: &mut M,
    ) -> bool {
        if (root_id as usize) >= self.nodes.len() {
            return false;
        }
        let aw = if avail_width.is_finite() && avail_width >= 0.0 { Some(avail_width) } else { None };
        let ah = if avail_height.is_finite() && avail_height >= 0.0 { Some(avail_height) } else { None };

        for n in &mut self.nodes {
            n.rect = WeltRect::default();
            n.abs_rect = WeltRect::default();
            n.content_size = WeltSize::default();
        }

        let mut cache: HashMap<CacheKey, WeltSize> = HashMap::new();
        let root_style = self.nodes[root_id as usize].style;
        if root_style.display == DISPLAY_NONE {
            return true;
        }
        let edges = BoxEdges::from_style(&root_style, aw);
        let margins = MarginResolved::from_style(&root_style, aw);

        let root_w = resolve_box_dim(root_style.width, aw, root_style.box_sizing, edges.pb_h())
            .or_else(|| aw.map(|w| (w - margins.l - margins.r).max(edges.pb_h())));
        let root_h = resolve_box_dim(root_style.height, ah, root_style.box_sizing, edges.pb_v());

        let (min_w, max_w) = resolve_min_max(root_style.min_width, root_style.max_width, aw, root_style.box_sizing, edges.pb_h());
        let (min_h, max_h) = resolve_min_max(root_style.min_height, root_style.max_height, ah, root_style.box_sizing, edges.pb_v());

        let root_w = root_w.map(|w| clamp_size(w, min_w.max(edges.pb_h()), max_w));
        let root_h = root_h.map(|h| clamp_size(h, min_h.max(edges.pb_v()), max_h));

        let size = self.layout_node(
            root_id,
            root_w,
            root_h,
            root_w.is_some(),
            root_h.is_some(),
            aw,
            ah,
            true,
            0,
            measurer,
            &mut cache,
            0,
        );
        self.nodes[root_id as usize].rect = WeltRect {
            x: margins.l,
            y: margins.t,
            width: size.width,
            height: size.height,
        };
        self.propagate_abs(root_id, 0.0, 0.0, 0);
        true
    }

    fn propagate_abs(&mut self, node_id: u32, parent_x: f32, parent_y: f32, depth: usize) {
        if depth >= MAX_DEPTH {
            return;
        }
        let r = self.nodes[node_id as usize].rect;
        let abs = WeltRect {
            x: parent_x + r.x,
            y: parent_y + r.y,
            width: r.width,
            height: r.height,
        };
        self.nodes[node_id as usize].abs_rect = abs;
        let children = self.nodes[node_id as usize].children.clone();
        for c in children {
            if self.nodes[c as usize].style.display == DISPLAY_NONE {
                continue;
            }
            self.propagate_abs(c, abs.x, abs.y, depth + 1);
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn layout_node<M: Measurer>(
        &mut self,
        node_id: u32,
        known_w: Option<f32>,
        known_h: Option<f32>,
        def_w: bool,
        def_h: bool,
        avail_w: Option<f32>,
        avail_h: Option<f32>,
        perform_layout: bool,
        sizing_mode: u8, // 0=normal, 1=min_content, 2=max_content
        measurer: &mut M,
        cache: &mut HashMap<CacheKey, WeltSize>,
        depth: usize,
    ) -> WeltSize {
        if depth >= MAX_DEPTH {
            return WeltSize::default();
        }
        let style = self.nodes[node_id as usize].style;
        if style.display == DISPLAY_NONE {
            return WeltSize::default();
        }

        if !perform_layout {
            let key = CacheKey {
                node_id,
                known_w: known_w.map(f32_key),
                known_h: known_h.map(f32_key),
                def_w,
                def_h,
                avail_w: avail_w.map(f32_key),
                avail_h: avail_h.map(f32_key),
                sizing_mode,
            };
            if let Some(&cached) = cache.get(&key) {
                return cached;
            }
            let computed = self.compute_node_inner(
                node_id, known_w, known_h, def_w, def_h, avail_w, avail_h, false, sizing_mode, measurer, cache, depth,
            );
            cache.insert(key, computed);
            return computed;
        }

        self.compute_node_inner(
            node_id, known_w, known_h, def_w, def_h, avail_w, avail_h, true, sizing_mode, measurer, cache, depth,
        )
    }

    #[allow(clippy::too_many_arguments)]
    fn compute_node_inner<M: Measurer>(
        &mut self,
        node_id: u32,
        known_w: Option<f32>,
        known_h: Option<f32>,
        def_w: bool,
        def_h: bool,
        avail_w: Option<f32>,
        avail_h: Option<f32>,
        perform_layout: bool,
        sizing_mode: u8,
        measurer: &mut M,
        cache: &mut HashMap<CacheKey, WeltSize>,
        depth: usize,
    ) -> WeltSize {
        let style = self.nodes[node_id as usize].style;
        let has_measure = self.nodes[node_id as usize].has_measure;
        let tag = self.nodes[node_id as usize].tag;
        let edges = BoxEdges::from_style(&style, avail_w);
        let pb_h = edges.pb_h();
        let pb_v = edges.pb_v();

        let ignore_self_w = matches!(sizing_mode, 3 | 5);
        let ignore_self_h = matches!(sizing_mode, 4 | 6 | 7 | 8);
        let eff_mode = match sizing_mode {
            3 | 7 => 1,
            4 | 6 => 0,
            5 | 8 => 2,
            m => m,
        };

        let (raw_min_w, raw_max_w) =
            resolve_min_max(style.min_width, style.max_width, avail_w, style.box_sizing, pb_h);
        let (raw_min_h, raw_max_h) =
            resolve_min_max(style.min_height, style.max_height, avail_h, style.box_sizing, pb_v);
        // Content sizing modes (3/4/5/6) ignore the node's own min-size (so min-width doesn't inflate flex-base),
        // while keeping max-size for content_min (3/4) per CSS Flexbox §4.5 and wrapping.
        let min_w = if ignore_self_w { 0.0 } else { raw_min_w };
        let max_w = if sizing_mode == 5 { f32::INFINITY } else { raw_max_w };
        let min_h = if ignore_self_h { 0.0 } else { raw_min_h };
        let max_h = if sizing_mode == 6 { f32::INFINITY } else { raw_max_h };

        let raw_spec_w = resolve_box_dim(style.width, avail_w, style.box_sizing, pb_h);
        let raw_spec_h = resolve_box_dim(style.height, avail_h, style.box_sizing, pb_v);
        let spec_w = if ignore_self_w { None } else { raw_spec_w };
        let spec_h = if ignore_self_h { None } else { raw_spec_h };
        let wrap_max_w = raw_max_w;
        let wrap_max_h = if ignore_self_h && style.height.unit == UNIT_PX {
            raw_spec_h
                .map(|h| clamp_size(h, raw_min_h.max(pb_v), raw_max_h))
                .unwrap_or(raw_max_h)
        } else {
            raw_max_h
        };

        let mut border_w = known_w.or(spec_w).map(|w| clamp_size(w, min_w.max(pb_h), max_w));
        let mut border_h = known_h.or(spec_h).map(|h| clamp_size(h, min_h.max(pb_v), max_h));

        let mut is_def_w = if known_w.is_some() { def_w } else { spec_w.is_some() };
        let mut is_def_h = if known_h.is_some() { def_h } else { spec_h.is_some() };

        if style.aspect_ratio > 0.0 && !ignore_self_w && !ignore_self_h {
            if let (Some(w), None) = (border_w, border_h) {
                if is_def_w {
                    border_h = Some(clamp_size(
                        apply_aspect_from_w(w, style.aspect_ratio, style.box_sizing, pb_h, pb_v),
                        min_h.max(pb_v),
                        max_h,
                    ));
                    is_def_h = true;
                }
            } else if let (None, Some(h)) = (border_w, border_h) {
                if is_def_h {
                    border_w = Some(clamp_size(
                        apply_aspect_from_h(h, style.aspect_ratio, style.box_sizing, pb_h, pb_v),
                        min_w.max(pb_h),
                        max_w,
                    ));
                    is_def_w = true;
                }
            }
        }

        let children = self.nodes[node_id as usize].children.clone();

        // Leaf node with measure callback
        if has_measure && children.is_empty() {
            if let (Some(w), Some(h)) = (border_w, border_h) {
                if perform_layout {
                    self.nodes[node_id as usize].content_size = WeltSize { width: w, height: h };
                }
                return WeltSize { width: w, height: h };
            }
            let (cw, w_mode) = if let Some(w) = border_w {
                ((w - pb_h).max(0.0), MEASURE_DEFINITE)
            } else if eff_mode == 1 {
                (0.0, MEASURE_AT_MOST)
            } else if eff_mode == 2 {
                (f32::INFINITY, MEASURE_UNDEFINED)
            } else if let Some(aw) = avail_w {
                ((aw - pb_h).max(0.0), MEASURE_AT_MOST)
            } else {
                (f32::INFINITY, MEASURE_UNDEFINED)
            };

            let (ch, h_mode) = if let Some(h) = border_h {
                ((h - pb_v).max(0.0), MEASURE_DEFINITE)
            } else if let Some(ah) = avail_h {
                ((ah - pb_v).max(0.0), MEASURE_AT_MOST)
            } else {
                (f32::INFINITY, MEASURE_UNDEFINED)
            };

            let measured = measurer.measure(tag, cw, w_mode, ch, h_mode);
            let final_w = border_w.unwrap_or_else(|| clamp_size(measured.width + pb_h, min_w.max(pb_h), max_w));
            let final_h = border_h.unwrap_or_else(|| clamp_size(measured.height + pb_v, min_h.max(pb_v), max_h));
            if perform_layout {
                self.nodes[node_id as usize].content_size = WeltSize {
                    width: measured.width + pb_h,
                    height: measured.height + pb_v,
                };
            }
            return WeltSize {
                width: final_w,
                height: final_h,
            };
        }

        if children.is_empty() {
            let mut final_w = border_w.unwrap_or_else(|| clamp_size(pb_h, min_w.max(pb_h), max_w));
            let mut final_h = border_h.unwrap_or_else(|| clamp_size(pb_v, min_h.max(pb_v), max_h));
            if style.aspect_ratio > 0.0 && !is_def_w && !is_def_h {
                let base_w = clamp_size(pb_h, min_w.max(pb_h), max_w);
                let base_h = clamp_size(pb_v, min_h.max(pb_v), max_h);
                let from_w = apply_aspect_from_w(base_w, style.aspect_ratio, style.box_sizing, pb_h, pb_v);
                let from_h = apply_aspect_from_h(base_h, style.aspect_ratio, style.box_sizing, pb_h, pb_v);
                if border_h.is_none() && from_w > final_h {
                    final_h = clamp_size(from_w, min_h.max(pb_v), max_h);
                } else if border_w.is_none() && from_h > final_w {
                    final_w = clamp_size(from_h, min_w.max(pb_h), max_w);
                }
            }
            if perform_layout {
                self.nodes[node_id as usize].content_size = WeltSize { width: final_w, height: final_h };
            }
            return WeltSize {
                width: final_w,
                height: final_h,
            };
        }

        let size = if style.display == DISPLAY_BLOCK {
            self.layout_block(
                node_id, &style, &edges, border_w, border_h, is_def_w, is_def_h,
                min_w, max_w, min_h, max_h, &children, perform_layout, eff_mode, measurer, cache, depth,
            )
        } else {
            self.layout_flex(
                node_id, &style, &edges, border_w, border_h, is_def_w, is_def_h,
                min_w, max_w, min_h, max_h, wrap_max_w, wrap_max_h, &children, perform_layout, eff_mode, measurer, cache, depth,
            )
        };

        if perform_layout {
            self.layout_absolute_children(node_id, &style, &edges, size, &children, measurer, cache, depth);
        }

        size
    }

    #[allow(clippy::too_many_arguments)]
    fn layout_block<M: Measurer>(
        &mut self,
        node_id: u32,
        style: &WeltStyle,
        edges: &BoxEdges,
        border_w: Option<f32>,
        border_h: Option<f32>,
        is_def_w: bool,
        is_def_h: bool,
        min_w: f32,
        max_w: f32,
        min_h: f32,
        max_h: f32,
        children: &[u32],
        perform_layout: bool,
        sizing_mode: u8,
        measurer: &mut M,
        cache: &mut HashMap<CacheKey, WeltSize>,
        depth: usize,
    ) -> WeltSize {
        let pb_h = edges.pb_h();
        let pb_v = edges.pb_v();
        let inner_w = if is_def_w { border_w.map(|w| (w - pb_h).max(0.0)) } else { None };
        let inner_h = if is_def_h { border_h.map(|h| (h - pb_v).max(0.0)) } else { None };
        let layout_iw = border_w.map(|w| (w - pb_h).max(0.0));

        let mut cursor_y = 0.0f32;
        let mut max_child_w = 0.0f32;

        for &cid in children {
            let cs = self.nodes[cid as usize].style;
            if cs.display == DISPLAY_NONE || cs.position == POSITION_ABSOLUTE {
                continue;
            }
            let cm = MarginResolved::from_style(&cs, inner_w);
            let ce = BoxEdges::from_style(&cs, inner_w);
            let (cmin_w, cmax_w) = resolve_min_max(cs.min_width, cs.max_width, inner_w, cs.box_sizing, ce.pb_h());
            let specified_w = resolve_box_dim(cs.width, inner_w, cs.box_sizing, ce.pb_h());

            let child_known_w = if let Some(sw) = specified_w {
                Some(clamp_size(sw, cmin_w.max(ce.pb_h()), cmax_w))
            } else if sizing_mode == 0 {
                layout_iw.map(|iw| clamp_size((iw - cm.l - cm.r).max(ce.pb_h()), cmin_w.max(ce.pb_h()), cmax_w))
            } else {
                None
            };
            let child_def_w = specified_w.is_some() || (child_known_w.is_some() && is_def_w);

            let child_sz = self.layout_node(
                cid, child_known_w, None, child_def_w, false, inner_w, inner_h, perform_layout, sizing_mode, measurer, cache, depth + 1,
            );

            let child_outer_w = child_sz.width + cm.l + cm.r;
            if child_outer_w > max_child_w {
                max_child_w = child_outer_w;
            }

            if perform_layout {
                let container_iw = layout_iw.unwrap_or(max_child_w);
                let mut x = edges.start_x() + cm.l;
                let free_x = container_iw - child_sz.width - cm.l - cm.r;
                if free_x > 0.0 {
                    if cm.l_auto && cm.r_auto {
                        x = edges.start_x() + free_x * 0.5;
                    } else if cm.l_auto {
                        x = edges.start_x() + free_x;
                    } else if style.direction == DIR_RTL && !cm.r_auto {
                        x = edges.start_x() + container_iw - cm.r - child_sz.width;
                    }
                }
                let y = edges.start_y() + cursor_y + cm.t;
                let (rx, ry) = relative_offset(&cs, inner_w, inner_h);
                self.nodes[cid as usize].rect = WeltRect {
                    x: x + rx,
                    y: y + ry,
                    width: child_sz.width,
                    height: child_sz.height,
                };
            }

            cursor_y += cm.t + child_sz.height + cm.b;
        }

        let final_w = border_w.unwrap_or_else(|| clamp_size(max_child_w + pb_h, min_w.max(pb_h), max_w));
        let final_h = border_h.unwrap_or_else(|| clamp_size(cursor_y + pb_v, min_h.max(pb_v), max_h));
        if perform_layout {
            self.nodes[node_id as usize].content_size = WeltSize {
                width: (max_child_w + pb_h).max(final_w),
                height: (cursor_y + pb_v).max(final_h),
            };
        }
        WeltSize {
            width: final_w,
            height: final_h,
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn layout_flex<M: Measurer>(
        &mut self,
        node_id: u32,
        style: &WeltStyle,
        edges: &BoxEdges,
        border_w: Option<f32>,
        border_h: Option<f32>,
        is_def_w: bool,
        is_def_h: bool,
        min_w: f32,
        max_w: f32,
        min_h: f32,
        max_h: f32,
        wrap_max_w: f32,
        wrap_max_h: f32,
        children: &[u32],
        perform_layout: bool,
        sizing_mode: u8,
        measurer: &mut M,
        cache: &mut HashMap<CacheKey, WeltSize>,
        depth: usize,
    ) -> WeltSize {
        let is_row = style.is_row();
        let is_rev = style.is_reverse();
        let is_rtl = style.direction == DIR_RTL;
        let is_wrap = style.flex_wrap != FLEX_WRAP_NOWRAP;
        let is_wrap_rev = style.flex_wrap == FLEX_WRAP_WRAP_REVERSE;

        let pb_h = edges.pb_h();
        let pb_v = edges.pb_v();
        let pb_main = if is_row { pb_h } else { pb_v };
        let pb_cross = if is_row { pb_v } else { pb_h };

        // Definite inner dimensions (used for resolving child percentages):
        // Inline width is definite once resolved during layout; block height is only definite if is_def_h.
        let def_inner_w = if is_def_w || (perform_layout && border_w.is_some()) {
            border_w.map(|w| (w - pb_h).max(0.0))
        } else {
            None
        };
        let def_inner_h = if is_def_h { border_h.map(|h| (h - pb_v).max(0.0)) } else { None };
        let def_inner_main = if is_row { def_inner_w } else { def_inner_h };
        let def_inner_cross = if is_row { def_inner_h } else { def_inner_w };

        let box_inner_w = border_w.map(|w| (w - pb_h).max(0.0));
        let box_inner_h = border_h.map(|h| (h - pb_v).max(0.0));
        let box_inner_main = if is_row { box_inner_w } else { box_inner_h };
        let box_inner_cross = if is_row { box_inner_h } else { box_inner_w };

        let (min_main_c, max_main_c) = if is_row { (min_w, max_w) } else { (min_h, max_h) };
        let (min_cross_c, max_cross_c) = if is_row { (min_h, max_h) } else { (min_w, max_w) };

        let max_inner_main = if max_main_c.is_finite() {
            Some((max_main_c - pb_main).max(0.0))
        } else {
            None
        };
        let wrap_max_main_c = if is_row { wrap_max_w } else { wrap_max_h };
        let wrap_max_inner_main = if wrap_max_main_c.is_finite() {
            Some((wrap_max_main_c - pb_main).max(0.0))
        } else {
            None
        };
        let min_inner_main = (min_main_c - pb_main).max(0.0);

        let col_gap = style.column_gap.resolve_or_zero(def_inner_w).max(0.0);
        let row_gap = style.row_gap.resolve_or_zero(def_inner_h).max(0.0);
        let main_gap = if is_row { col_gap } else { row_gap };
        let cross_gap = if is_row { row_gap } else { col_gap };

        let mut in_flow: Vec<(i32, usize, u32)> = Vec::new();
        for (idx, &cid) in children.iter().enumerate() {
            let cs = self.nodes[cid as usize].style;
            if cs.display == DISPLAY_NONE || cs.position == POSITION_ABSOLUTE {
                continue;
            }
            in_flow.push((cs.order, idx, cid));
        }
        in_flow.sort_by_key(|&(ord, idx, _)| (ord, idx));

        if in_flow.is_empty() {
            let final_w = border_w.unwrap_or_else(|| clamp_size(pb_h, min_w.max(pb_h), max_w));
            let final_h = border_h.unwrap_or_else(|| clamp_size(pb_v, min_h.max(pb_v), max_h));
            if perform_layout {
                self.nodes[node_id as usize].content_size = WeltSize { width: final_w, height: final_h };
            }
            return WeltSize { width: final_w, height: final_h };
        }

        // Intrinsic min-content (sizing_mode == 1) and max-content (sizing_mode == 2) horizontal pass for row flex containers
        // Matches W3C CSS Flexbox §9.9.1 / Chromium Blink ComputeMinMaxSizes exactly.
        if !perform_layout && (sizing_mode == 1 || sizing_mode == 2) && border_w.is_none() && is_row {
            let is_max = sizing_mode == 2;
            let mut main_acc = 0.0f32;
            let mut max_min_item = 0.0f32;
            let mut max_cross_acc = 0.0f32;
            let mut count = 0usize;
            for &(_, _, cid) in &in_flow {
                let cs = self.nodes[cid as usize].style;
                let ce = BoxEdges::from_style(&cs, def_inner_w);
                let cm = MarginResolved::from_style(&cs, def_inner_w);
                let (c_min_w, c_max_w) = resolve_min_max(cs.min_width, cs.max_width, def_inner_w, cs.box_sizing, ce.pb_h());
                let (c_min_h, c_max_h) = resolve_min_max(cs.min_height, cs.max_height, def_inner_h, cs.box_sizing, ce.pb_v());
                let spec_w = resolve_box_dim(cs.width, def_inner_w, cs.box_sizing, ce.pb_h());
                let spec_h = resolve_box_dim(cs.height, def_inner_h, cs.box_sizing, ce.pb_v())
                    .map(|v| clamp_size(v, c_min_h.max(ce.pb_v()), c_max_h));
                let align_c = cs.effective_align_self(style.align_items);
                let eff_h = spec_h.or_else(|| {
                    if !is_wrap && align_c == ALIGN_STRETCH && cs.height.is_auto() && !cm.t_auto && !cm.b_auto {
                        def_inner_h.map(|ih| clamp_size((ih - cm.t - cm.b).max(ce.pb_v()), c_min_h.max(ce.pb_v()), c_max_h))
                    } else {
                        None
                    }
                });
                let basis_w = resolve_box_dim(cs.flex_basis, def_inner_w, cs.box_sizing, ce.pb_h());

                let mut contrib = if let Some(sw) = spec_w {
                    clamp_size(sw, c_min_w.max(ce.pb_h()), c_max_w)
                } else {
                    let sub_mode = if is_max { 2 } else { 1 };
                    let sz = self.layout_node(cid, None, eff_h, false, eff_h.is_some(), def_inner_w, def_inner_h, false, sub_mode, measurer, cache, depth + 1).width;
                    clamp_size(sz, c_min_w.max(ce.pb_h()), c_max_w)
                };

                if is_wrap && is_max {
                    let min_contrib = if let Some(sw) = spec_w {
                        clamp_size(sw, c_min_w.max(ce.pb_h()), c_max_w)
                    } else {
                        let sz1 = self.layout_node(cid, None, eff_h, false, eff_h.is_some(), def_inner_w, def_inner_h, false, 1, measurer, cache, depth + 1).width;
                        clamp_size(sz1, c_min_w.max(ce.pb_h()), c_max_w)
                    };
                    let outer_min = min_contrib + cm.l + cm.r;
                    if outer_min > max_min_item {
                        max_min_item = outer_min;
                    }
                }

                if let Some(bw) = basis_w {
                    let eff_min_w = if !cs.min_width.is_auto() {
                        c_min_w.max(ce.pb_h())
                    } else if cs.overflow != OVERFLOW_VISIBLE {
                        ce.pb_h()
                    } else {
                        let mut auto_min = self
                            .layout_node(cid, None, eff_h, false, eff_h.is_some(), def_inner_w, def_inner_h, false, 3, measurer, cache, depth + 1)
                            .width;
                        if cs.aspect_ratio > 0.0 {
                            if let Some(sh) = eff_h {
                                auto_min = auto_min.max(apply_aspect_from_h(sh, cs.aspect_ratio, cs.box_sizing, ce.pb_h(), ce.pb_v()));
                            }
                        }
                        if let Some(sw) = spec_w {
                            auto_min = auto_min.min(sw);
                        }
                        clamp_size(auto_min, ce.pb_h(), c_max_w)
                    };
                    let clamped_b = clamp_size(bw, eff_min_w, c_max_w);
                    if !is_wrap || is_max {
                        if cs.flex_grow == 0.0 {
                            contrib = contrib.min(clamped_b);
                        }
                        if cs.flex_shrink == 0.0 {
                            contrib = contrib.max(clamped_b);
                        }
                    }
                }

                let outer_w = contrib + cm.l + cm.r;
                if is_wrap && !is_max {
                    if outer_w > main_acc { main_acc = outer_w; }
                } else {
                    main_acc += outer_w;
                }
                let item_h = spec_h.unwrap_or(ce.pb_v()) + cm.t + cm.b;
                if item_h > max_cross_acc { max_cross_acc = item_h; }
                count += 1;
            }
            if (!is_wrap || is_max) && count > 1 {
                main_acc += main_gap * (count - 1) as f32;
            }
            if is_wrap && is_max && max_min_item > main_acc {
                main_acc = max_min_item;
            }
            let fw = clamp_size(main_acc + pb_h, min_w.max(pb_h), max_w);
            let fh = border_h.unwrap_or_else(|| clamp_size(max_cross_acc + pb_v, min_h.max(pb_v), max_h));
            return WeltSize { width: fw, height: fh };
        }

        // Intrinsic min-content (always max of children) / max-content (single-column) horizontal pass for column containers
        if !perform_layout
            && (sizing_mode == 1 || sizing_mode == 2)
            && border_w.is_none()
            && !is_row
            && (sizing_mode == 1 || !is_wrap || (!is_def_h && !wrap_max_h.is_finite()))
        {
            let mut max_cross_acc = 0.0f32;
            for &(_, _, cid) in &in_flow {
                let cs = self.nodes[cid as usize].style;
                let ce = BoxEdges::from_style(&cs, def_inner_w);
                let cm = MarginResolved::from_style(&cs, def_inner_w);
                let (c_min_w, c_max_w) = resolve_min_max(cs.min_width, cs.max_width, def_inner_w, cs.box_sizing, ce.pb_h());
                let (c_min_h, c_max_h) = resolve_min_max(cs.min_height, cs.max_height, def_inner_h, cs.box_sizing, ce.pb_v());
                let spec_w = resolve_box_dim(cs.width, def_inner_w, cs.box_sizing, ce.pb_h());
                let spec_h = resolve_box_dim(cs.height, def_inner_h, cs.box_sizing, ce.pb_v())
                    .map(|v| clamp_size(v, c_min_h.max(ce.pb_v()), c_max_h));
                let item_w = if let Some(sw) = spec_w {
                    clamp_size(sw, c_min_w.max(ce.pb_h()), c_max_w)
                } else if cs.aspect_ratio > 0.0 && spec_h.is_some() {
                    let sh = spec_h.unwrap_or(0.0);
                    clamp_size(apply_aspect_from_h(sh, cs.aspect_ratio, cs.box_sizing, ce.pb_h(), ce.pb_v()), c_min_w.max(ce.pb_h()), c_max_w)
                } else {
                    let sub_w = self.layout_node(cid, None, spec_h, false, spec_h.is_some(), def_inner_w, def_inner_h, false, sizing_mode, measurer, cache, depth + 1).width;
                    clamp_size(sub_w, c_min_w.max(ce.pb_h()), c_max_w)
                };
                let outer_w = item_w + cm.l + cm.r;
                if outer_w > max_cross_acc { max_cross_acc = outer_w; }
            }
            let fw = clamp_size(max_cross_acc + pb_h, min_w.max(pb_h), max_w);
            let fh = border_h.unwrap_or_else(|| clamp_size(pb_v, min_h.max(pb_v), max_h));
            return WeltSize { width: fw, height: fh };
        }

        // Step 1: Flex base size & hypothetical main size (§9.2)
        struct FlexItem {
            id: u32,
            style: WeltStyle,
            edges: BoxEdges,
            margin: MarginResolved,
            flex_base: f32,
            inner_flex_base: f32,
            hyp_main: f32,
            outer_hyp_main: f32,
            min_main: f32,
            max_main: f32,
            min_cross: f32,
            max_cross: f32,
            target_main: f32,
            used_cross: f32,
            frozen: bool,
            violation: f32,
            cross_needs_measure: bool,
            cross_can_stretch: bool,
            cross_definite: bool,
            main_definite: bool,
            lazy_auto_min: bool,
            definite_cross_val: Option<f32>,
            spec_main_val: Option<f32>,
        }

        let mut items: Vec<FlexItem> = Vec::with_capacity(in_flow.len());

        for &(_, _, cid) in &in_flow {
            let cs = self.nodes[cid as usize].style;
            let ce = BoxEdges::from_style(&cs, def_inner_w);
            let cm = MarginResolved::from_style(&cs, def_inner_w);

            let c_pb_main = if is_row { ce.pb_h() } else { ce.pb_v() };
            let c_pb_cross = if is_row { ce.pb_v() } else { ce.pb_h() };

            let (c_min_w, c_max_w) = resolve_min_max(cs.min_width, cs.max_width, def_inner_w, cs.box_sizing, ce.pb_h());
            let (c_min_h, c_max_h) = resolve_min_max(cs.min_height, cs.max_height, def_inner_h, cs.box_sizing, ce.pb_v());

            let (spec_min_main_dim, spec_max_main) = if is_row { (cs.min_width, c_max_w) } else { (cs.min_height, c_max_h) };
            let (spec_min_main_val, spec_min_cross, spec_max_cross) = if is_row {
                (c_min_w, c_min_h.max(ce.pb_v()), c_max_h)
            } else {
                (c_min_h, c_min_w.max(ce.pb_h()), c_max_w)
            };

            let main_dim = if is_row { cs.width } else { cs.height };
            let cross_dim = if is_row { cs.height } else { cs.width };

            let spec_main = resolve_box_dim(main_dim, def_inner_main, cs.box_sizing, c_pb_main);
            let spec_cross = resolve_box_dim(cross_dim, def_inner_cross, cs.box_sizing, c_pb_cross)
                .map(|v| clamp_size(v, spec_min_cross, spec_max_cross));

            let cross_margin_sum = if is_row { cm.t + cm.b } else { cm.l + cm.r };
            let cross_margin_auto = if is_row { cm.t_auto || cm.b_auto } else { cm.l_auto || cm.r_auto };
            let align = cs.effective_align_self(style.align_items);

            // Definite cross size (§9.8 bullet 1): explicit definite cross size, OR stretched in a single-line definite-cross container
            let single_line_effective = !is_wrap;
            let definite_cross = spec_cross.or_else(|| {
                if single_line_effective && align == ALIGN_STRETCH && cross_dim.is_auto() && !cross_margin_auto {
                    def_inner_cross.map(|ic| clamp_size((ic - cross_margin_sum).max(c_pb_cross), spec_min_cross, spec_max_cross))
                } else {
                    None
                }
            });

            // Helper for fit-content inline width of an unstretched auto-width column flex item
            let mut cached_fit_cross: Option<Option<f32>> = None;
            let mut resolve_measure_cross = |this: &mut Self, cache: &mut HashMap<CacheKey, WeltSize>, measurer: &mut M| -> Option<f32> {
                if let Some(dc) = definite_cross {
                    return Some(dc);
                }
                if !is_row && cs.aspect_ratio == 0.0 {
                    if let Some(cached) = cached_fit_cross {
                        return cached;
                    }
                    let res = def_inner_w.map(|iw| {
                        let avail = (iw - cm.l - cm.r).max(0.0);
                        let min_c = this.layout_node(
                            cid, None, None, false, false, def_inner_w, None, false, 7, measurer, cache, depth + 1,
                        ).width;
                        let max_c = this.layout_node(
                            cid, None, None, false, false, def_inner_w, None, false, 8, measurer, cache, depth + 1,
                        ).width;
                        clamp_size(min_c.max(max_c.min(avail)), spec_min_cross, spec_max_cross)
                    });
                    cached_fit_cross = Some(res);
                    return res;
                }
                None
            };

            // Determine flex base size (§9.2.3)
            let basis_resolved = resolve_box_dim(cs.flex_basis, def_inner_main, cs.box_sizing, c_pb_main);
            let mut computed_mode6_main: Option<f32> = None;
            let flex_base = if let Some(b) = basis_resolved {
                b
            } else if cs.flex_basis.is_auto() && spec_main.is_some() {
                // Only fall back to width/height when flex-basis is `auto` (NOT when flex-basis is an unresolvable %)
                spec_main.unwrap_or(c_pb_main)
            } else if cs.aspect_ratio > 0.0 && definite_cross.is_some() {
                let dc = definite_cross.unwrap_or(0.0);
                if is_row {
                    apply_aspect_from_h(dc, cs.aspect_ratio, cs.box_sizing, ce.pb_h(), ce.pb_v())
                } else {
                    apply_aspect_from_w(dc, cs.aspect_ratio, cs.box_sizing, ce.pb_h(), ce.pb_v())
                }
            } else {
                // Content-based flex base size (ignoring item's own main size property when flex-basis was unresolvable %)
                let measure_cross = resolve_measure_cross(self, cache, measurer);
                let (kw, kh, dw, dh) = if is_row {
                    (None, measure_cross, false, measure_cross.is_some())
                } else {
                    (measure_cross, None, measure_cross.is_some(), false)
                };
                let child_mode = if is_row { 5 } else { 6 }; // content_max_w / content_max_h (ignores item's own width/height)
                let measured = self.layout_node(
                    cid, kw, kh, dw, dh, def_inner_w, def_inner_h, false, child_mode, measurer, cache, depth + 1,
                );
                let m = if is_row { measured.width } else { measured.height };
                if !is_row {
                    computed_mode6_main = Some(m);
                }
                m
            };

            let flex_base = flex_base.max(c_pb_main);
            let inner_flex_base = (flex_base - c_pb_main).max(0.0);

            // Automatic minimum main size (§4.5): content_size_suggestion ignores item's own main width/height.
            // Defer computing auto min-main when `spec_main <= flex_base` and `aspect_ratio == 0`: since
            // `auto_min <= spec_main <= flex_base`, `hyp_main` is unaffected and `min_main` is only needed
            // if Step 3 actually shrinks this item.
            let mut lazy_auto_min = false;
            let resolved_min_main = if !spec_min_main_dim.is_auto() {
                spec_min_main_val.max(c_pb_main)
            } else if cs.overflow != OVERFLOW_VISIBLE {
                c_pb_main
            } else if cs.aspect_ratio == 0.0 && spec_main.map_or(false, |sm| flex_base >= sm - EPS) {
                lazy_auto_min = true;
                c_pb_main
            } else {
                let content_sugg = if let Some(m6) = computed_mode6_main {
                    let is_leaf = self.nodes[cid as usize].children.is_empty();
                    if !is_row && cs.max_height.is_auto() && (is_leaf || cs.height.unit != UNIT_PX) {
                        m6
                    } else {
                        let measure_cross = resolve_measure_cross(self, cache, measurer);
                        let (kw, kh, dw, dh) = (measure_cross, None, measure_cross.is_some(), false);
                        self.layout_node(
                            cid, kw, kh, dw, dh, def_inner_w, def_inner_h, false, 4, measurer, cache, depth + 1,
                        ).height
                    }
                } else {
                    let measure_cross = resolve_measure_cross(self, cache, measurer);
                    let (kw, kh, dw, dh) = if is_row {
                        (None, measure_cross, false, measure_cross.is_some())
                    } else {
                        (measure_cross, None, measure_cross.is_some(), false)
                    };
                    let content_min_mode = if is_row { 3 } else { 4 }; // content_min_w / content_min_h
                    let min_content_sz = self.layout_node(
                        cid, kw, kh, dw, dh, def_inner_w, def_inner_h, false, content_min_mode, measurer, cache, depth + 1,
                    );
                    if is_row { min_content_sz.width } else { min_content_sz.height }
                };
                let mut auto_min = content_sugg;
                if cs.aspect_ratio > 0.0 {
                    if let Some(dc) = definite_cross {
                        let transferred = if is_row {
                            apply_aspect_from_h(dc, cs.aspect_ratio, cs.box_sizing, ce.pb_h(), ce.pb_v())
                        } else {
                            apply_aspect_from_w(dc, cs.aspect_ratio, cs.box_sizing, ce.pb_h(), ce.pb_v())
                        };
                        auto_min = auto_min.max(transferred);
                    } else if !is_row && !perform_layout && (sizing_mode == 1 || sizing_mode == 2) {
                        if let Some(sm) = spec_main {
                            let clamped_sm = clamp_size(sm, c_pb_main, spec_max_main);
                            let intr_w = clamp_size(
                                apply_aspect_from_h(clamped_sm, cs.aspect_ratio, cs.box_sizing, ce.pb_h(), ce.pb_v()),
                                spec_min_cross,
                                spec_max_cross,
                            );
                            let transferred = apply_aspect_from_w(intr_w, cs.aspect_ratio, cs.box_sizing, ce.pb_h(), ce.pb_v());
                            auto_min = auto_min.max(transferred);
                        }
                    }
                }
                if let Some(sm) = spec_main {
                    auto_min = auto_min.min(sm);
                }
                clamp_size(auto_min, c_pb_main, spec_max_main)
            };

            let hyp_main = clamp_size(flex_base, resolved_min_main, spec_max_main);
            let main_margins = if is_row { cm.l + cm.r } else { cm.t + cm.b };

            items.push(FlexItem {
                id: cid,
                style: cs,
                edges: ce,
                margin: cm,
                flex_base,
                inner_flex_base,
                hyp_main,
                outer_hyp_main: hyp_main + main_margins,
                min_main: resolved_min_main,
                max_main: spec_max_main,
                min_cross: spec_min_cross,
                max_cross: spec_max_cross,
                target_main: hyp_main,
                used_cross: spec_cross.unwrap_or(0.0),
                frozen: false,
                violation: 0.0,
                cross_needs_measure: spec_cross.is_none(),
                cross_can_stretch: cross_dim.is_auto(),
                cross_definite: definite_cross.is_some(),
                main_definite: is_row || def_inner_main.is_some() || basis_resolved.is_some() || (cs.flex_basis.is_auto() && spec_main.is_some()),
                lazy_auto_min,
                definite_cross_val: definite_cross,
                spec_main_val: spec_main,
            });
        }

        // Step 2: Collect items into flex lines (§9.3)
        let wrap_limit = box_inner_main.or(wrap_max_inner_main);
        struct FlexLine {
            start: usize,
            end: usize,
            cross_size: f32,
            main_size: f32,
        }
        let mut lines: Vec<FlexLine> = Vec::new();
        if !is_wrap || wrap_limit.is_none() || (sizing_mode == 2 && is_row) {
            lines.push(FlexLine {
                start: 0,
                end: items.len(),
                cross_size: 0.0,
                main_size: 0.0,
            });
        } else {
            let limit = wrap_limit.unwrap_or(f32::INFINITY);
            let mut line_start = 0usize;
            let mut line_main = 0.0f32;
            for i in 0..items.len() {
                let item_outer = items[i].outer_hyp_main;
                let add = if i == line_start { item_outer } else { main_gap + item_outer };
                if i > line_start && line_main + add > limit + EPS {
                    lines.push(FlexLine {
                        start: line_start,
                        end: i,
                        cross_size: 0.0,
                        main_size: line_main,
                    });
                    line_start = i;
                    line_main = item_outer;
                } else {
                    line_main += add;
                }
            }
            lines.push(FlexLine {
                start: line_start,
                end: items.len(),
                cross_size: 0.0,
                main_size: line_main,
            });
        }

        // Determine container inner main size for flex resolution
        let resolved_container_inner_main = if let Some(im) = box_inner_main {
            Some(im)
        } else {
            let mut max_line_hyp = 0.0f32;
            for line in &lines {
                let count = line.end - line.start;
                let gaps = if count > 1 { main_gap * (count - 1) as f32 } else { 0.0 };
                let sum: f32 = items[line.start..line.end].iter().map(|it| it.outer_hyp_main).sum();
                if sum + gaps > max_line_hyp {
                    max_line_hyp = sum + gaps;
                }
            }
            let clamped = clamp_size(max_line_hyp, min_inner_main, max_inner_main.unwrap_or(f32::INFINITY));
            if (clamped - max_line_hyp).abs() > EPS {
                Some(clamped)
            } else {
                None
            }
        };

        // Step 3: Resolve flexible lengths (§9.7)
        let mut max_resolved_line_main = 0.0f32;
        for line in &mut lines {
            let count = line.end - line.start;
            let gaps = if count > 1 { main_gap * (count - 1) as f32 } else { 0.0 };
            let slice = &mut items[line.start..line.end];

            if let Some(avail_main) = resolved_container_inner_main {
                let sum_outer_hyp: f32 = slice.iter().map(|it| it.outer_hyp_main).sum::<f32>() + gaps;
                let using_grow = sum_outer_hyp <= avail_main + EPS;

                // Materialize deferred automatic minimum main size ONLY for items that will actually shrink
                if !using_grow {
                    for it in slice.iter_mut() {
                        if it.lazy_auto_min && it.style.flex_shrink > 0.0 {
                            it.lazy_auto_min = false;
                            let c_pb_main = if is_row { it.edges.pb_h() } else { it.edges.pb_v() };
                            let measure_cross = if let Some(dc) = it.definite_cross_val {
                                Some(dc)
                            } else if !is_row {
                                def_inner_w.map(|iw| {
                                    let avail = (iw - it.margin.l - it.margin.r).max(0.0);
                                    let min_c = self.layout_node(
                                        it.id, None, None, false, false, def_inner_w, None, false, 7, measurer, cache, depth + 1,
                                    ).width;
                                    let max_c = self.layout_node(
                                        it.id, None, None, false, false, def_inner_w, None, false, 8, measurer, cache, depth + 1,
                                    ).width;
                                    clamp_size(min_c.max(max_c.min(avail)), it.min_cross, it.max_cross)
                                })
                            } else {
                                None
                            };
                            let (kw, kh, dw, dh) = if is_row {
                                (None, measure_cross, false, measure_cross.is_some())
                            } else {
                                (measure_cross, None, measure_cross.is_some(), false)
                            };
                            let content_min_mode = if is_row { 3 } else { 4 };
                            let min_sz = self.layout_node(
                                it.id, kw, kh, dw, dh, def_inner_w, def_inner_h, false, content_min_mode, measurer, cache, depth + 1,
                            );
                            let mut auto_min = if is_row { min_sz.width } else { min_sz.height };
                            if let Some(sm) = it.spec_main_val {
                                auto_min = auto_min.min(sm);
                            }
                            it.min_main = clamp_size(auto_min, c_pb_main, it.max_main);
                        }
                    }
                }

                for it in slice.iter_mut() {
                    let factor = if using_grow { it.style.flex_grow } else { it.style.flex_shrink };
                    if factor <= 0.0
                        || (using_grow && it.flex_base > it.hyp_main + EPS)
                        || (!using_grow && it.flex_base < it.hyp_main - EPS)
                    {
                        it.frozen = true;
                        it.target_main = it.hyp_main;
                    } else {
                        it.frozen = false;
                        it.target_main = it.flex_base;
                    }
                }

                let main_margin_of = |it: &FlexItem| if is_row { it.margin.l + it.margin.r } else { it.margin.t + it.margin.b };

                let initial_used: f32 = slice
                    .iter()
                    .map(|it| main_margin_of(it) + if it.frozen { it.target_main } else { it.flex_base })
                    .sum();
                let initial_free = avail_main - gaps - initial_used;

                for _ in 0..(count + 2) {
                    let mut unfrozen_count = 0usize;
                    let mut sum_factors = 0.0f32;
                    let mut used = 0.0f32;
                    for it in slice.iter() {
                        used += main_margin_of(it);
                        if it.frozen {
                            used += it.target_main;
                        } else {
                            unfrozen_count += 1;
                            used += it.flex_base;
                            sum_factors += if using_grow { it.style.flex_grow } else { it.style.flex_shrink };
                        }
                    }
                    if unfrozen_count == 0 {
                        break;
                    }

                    let mut rem_free = avail_main - gaps - used;
                    if sum_factors < 1.0 {
                        let scaled = initial_free * sum_factors;
                        if scaled.abs() < rem_free.abs() {
                            rem_free = scaled;
                        }
                    }

                    if using_grow {
                        if rem_free > 0.0 && sum_factors > 0.0 {
                            for it in slice.iter_mut() {
                                if !it.frozen {
                                    it.target_main = it.flex_base + rem_free * (it.style.flex_grow / sum_factors);
                                }
                            }
                        } else {
                            for it in slice.iter_mut() {
                                if !it.frozen {
                                    it.target_main = it.flex_base;
                                }
                            }
                        }
                    } else {
                        let sum_scaled_shrink: f32 = slice
                            .iter()
                            .filter(|it| !it.frozen)
                            .map(|it| it.style.flex_shrink * it.inner_flex_base)
                            .sum();
                        if rem_free < 0.0 && sum_scaled_shrink > 0.0 {
                            for it in slice.iter_mut() {
                                if !it.frozen {
                                    let ratio = (it.style.flex_shrink * it.inner_flex_base) / sum_scaled_shrink;
                                    it.target_main = it.flex_base + rem_free * ratio;
                                }
                            }
                        } else {
                            for it in slice.iter_mut() {
                                if !it.frozen {
                                    it.target_main = it.flex_base;
                                }
                            }
                        }
                    }

                    let mut total_violation = 0.0f32;
                    for it in slice.iter_mut() {
                        if !it.frozen {
                            let unclamped = it.target_main;
                            let clamped = clamp_size(unclamped, it.min_main, it.max_main);
                            it.target_main = clamped;
                            it.violation = clamped - unclamped;
                            total_violation += it.violation;
                        } else {
                            it.violation = 0.0;
                        }
                    }

                    if total_violation.abs() < EPS {
                        for it in slice.iter_mut() {
                            it.frozen = true;
                        }
                        break;
                    } else if total_violation > 0.0 {
                        for it in slice.iter_mut() {
                            if !it.frozen && it.violation > 0.0 {
                                it.frozen = true;
                            }
                        }
                    } else {
                        for it in slice.iter_mut() {
                            if !it.frozen && it.violation < 0.0 {
                                it.frozen = true;
                            }
                        }
                    }
                }
            } else {
                for it in slice.iter_mut() {
                    it.target_main = it.hyp_main;
                    it.frozen = true;
                }
            }

            let line_used_main: f32 = slice
                .iter()
                .map(|it| {
                    let mm = if is_row { it.margin.l + it.margin.r } else { it.margin.t + it.margin.b };
                    it.target_main + mm
                })
                .sum::<f32>()
                + gaps;
            line.main_size = line_used_main;
            if line_used_main > max_resolved_line_main {
                max_resolved_line_main = line_used_main;
            }
        }

        let final_inner_main = box_inner_main.unwrap_or_else(|| {
            clamp_size(max_resolved_line_main, min_inner_main, max_inner_main.unwrap_or(f32::INFINITY))
        });

        // Step 4: Determine hypothetical cross size of each item (§9.4)
        // Skip items whose cross size will be unconditionally overwritten by single-line stretch
        // when the container's cross size is already definite.
        let single_definite_cross = lines.len() == 1 && !is_wrap && box_inner_cross.is_some();
        for it in &mut items {
            if it.cross_needs_measure {
                if single_definite_cross {
                    let align = it.style.effective_align_self(style.align_items);
                    let cross_auto_margin = if is_row { it.margin.t_auto || it.margin.b_auto } else { it.margin.l_auto || it.margin.r_auto };
                    if align == ALIGN_STRETCH && it.cross_can_stretch && !cross_auto_margin {
                        continue;
                    }
                }
                let c_pb_h = it.edges.pb_h();
                let c_pb_v = it.edges.pb_v();
                let intrinsic_col_aspect_h = if !is_row && it.style.aspect_ratio > 0.0 && !perform_layout && (sizing_mode == 1 || sizing_mode == 2) {
                    resolve_box_dim(it.style.height, def_inner_h, it.style.box_sizing, c_pb_v)
                        .map(|v| clamp_size(v, it.min_main, it.max_main))
                } else {
                    None
                };
                let use_aspect = it.style.aspect_ratio > 0.0
                    && (is_row || perform_layout || (sizing_mode != 1 && sizing_mode != 2) || intrinsic_col_aspect_h.is_some());
                let measured_cross = if use_aspect {
                    if is_row {
                        apply_aspect_from_w(it.target_main, it.style.aspect_ratio, it.style.box_sizing, c_pb_h, c_pb_v)
                    } else {
                        let ref_h = intrinsic_col_aspect_h.unwrap_or(it.target_main);
                        apply_aspect_from_h(ref_h, it.style.aspect_ratio, it.style.box_sizing, c_pb_h, c_pb_v)
                    }
                } else {
                    // Item's main size is now definite (§9.8 bullet 1)
                    if is_row {
                        let sz = self.layout_node(
                            it.id, Some(it.target_main), None, true, false,
                            Some(final_inner_main), def_inner_h, false, 0, measurer, cache, depth + 1,
                        );
                        sz.height
                    } else if let Some(iw) = def_inner_w {
                        // Fit-content width for auto-width items in column flex containers (CSS Sizing 3 / Flexbox §9.4)
                        let (pass_h, child_dh) = if !perform_layout && (sizing_mode == 1 || sizing_mode == 2) {
                            let sh = resolve_box_dim(it.style.height, def_inner_h, it.style.box_sizing, c_pb_v)
                                .map(|v| clamp_size(v, it.min_main, it.max_main));
                            (sh, sh.is_some())
                        } else {
                            (Some(it.target_main), it.main_definite)
                        };
                        let avail = (iw - it.margin.l - it.margin.r).max(0.0);
                        let min_c = self.layout_node(
                            it.id, None, pass_h, false, child_dh,
                            def_inner_w, def_inner_h, false, 1, measurer, cache, depth + 1,
                        ).width;
                        let max_c = self.layout_node(
                            it.id, None, pass_h, false, child_dh,
                            def_inner_w, def_inner_h, false, 2, measurer, cache, depth + 1,
                        ).width;
                        min_c.max(max_c.min(avail))
                    } else {
                        let (pass_h, child_dh) = if !perform_layout && (sizing_mode == 1 || sizing_mode == 2) {
                            let sh = resolve_box_dim(it.style.height, def_inner_h, it.style.box_sizing, c_pb_v)
                                .map(|v| clamp_size(v, it.min_main, it.max_main));
                            (sh, sh.is_some())
                        } else {
                            (Some(it.target_main), it.main_definite)
                        };
                        self.layout_node(
                            it.id, None, pass_h, false, child_dh,
                            None, def_inner_h, false, 2, measurer, cache, depth + 1,
                        ).width
                    }
                };
                it.used_cross = clamp_size(measured_cross, it.min_cross, it.max_cross);
            }
        }

        // Compute cross size of each flex line
        let mut total_lines_cross = 0.0f32;
        if lines.len() == 1 && !is_wrap && box_inner_cross.is_some() {
            let ic = box_inner_cross.unwrap_or(0.0);
            lines[0].cross_size = ic;
            total_lines_cross = ic;
        } else {
            for line in &mut lines {
                let mut max_outer_cross = 0.0f32;
                for it in &items[line.start..line.end] {
                    let cm = if is_row { it.margin.t + it.margin.b } else { it.margin.l + it.margin.r };
                    let oc = it.used_cross + cm;
                    if oc > max_outer_cross {
                        max_outer_cross = oc;
                    }
                }
                line.cross_size = max_outer_cross;
                total_lines_cross += max_outer_cross;
            }
            if lines.len() > 1 {
                total_lines_cross += cross_gap * (lines.len() - 1) as f32;
            }
            if lines.len() == 1 && !is_wrap {
                let min_ic = (min_cross_c - pb_cross).max(0.0);
                let max_ic = if max_cross_c.is_finite() { (max_cross_c - pb_cross).max(0.0) } else { f32::INFINITY };
                lines[0].cross_size = clamp_size(lines[0].cross_size, min_ic, max_ic);
                total_lines_cross = lines[0].cross_size;
            }
        }

        let final_inner_cross = box_inner_cross.unwrap_or_else(|| {
            let min_ic = (min_cross_c - pb_cross).max(0.0);
            let max_ic = if max_cross_c.is_finite() { (max_cross_c - pb_cross).max(0.0) } else { f32::INFINITY };
            clamp_size(total_lines_cross, min_ic, max_ic)
        });

        // Handle align-content: stretch across multi-line flex containers
        if is_wrap && style.align_content == ALIGN_CONTENT_STRETCH && !lines.is_empty() {
            let extra = final_inner_cross - total_lines_cross;
            if extra > 0.0 {
                let add = extra / lines.len() as f32;
                for line in &mut lines {
                    line.cross_size += add;
                }
                total_lines_cross = final_inner_cross;
            }
        }

        // Apply align-self: stretch to items with auto cross size
        for line in &lines {
            for it in &mut items[line.start..line.end] {
                let align = it.style.effective_align_self(style.align_items);
                let cross_auto_margin = if is_row { it.margin.t_auto || it.margin.b_auto } else { it.margin.l_auto || it.margin.r_auto };
                if align == ALIGN_STRETCH && it.cross_can_stretch && !cross_auto_margin {
                    let cm = if is_row { it.margin.t + it.margin.b } else { it.margin.l + it.margin.r };
                    let c_pb_cross = if is_row { it.edges.pb_v() } else { it.edges.pb_h() };
                    it.used_cross = clamp_size((line.cross_size - cm).max(c_pb_cross), it.min_cross, it.max_cross);
                    it.cross_definite = true;
                } else if !is_row
                    && it.cross_needs_measure
                    && it.style.aspect_ratio == 0.0
                    && def_inner_w.map_or(false, |iw| line.cross_size > iw + EPS)
                {
                    let avail = (line.cross_size - it.margin.l - it.margin.r).max(0.0);
                    let c_pb_v = it.edges.pb_v();
                    let child_dh = if !perform_layout && (sizing_mode == 1 || sizing_mode == 2) {
                        resolve_box_dim(it.style.height, def_inner_h, it.style.box_sizing, c_pb_v).is_some()
                    } else {
                        it.main_definite
                    };
                    let min_c = self.layout_node(
                        it.id, None, Some(it.target_main), false, child_dh,
                        Some(line.cross_size), Some(final_inner_main), false, 1, measurer, cache, depth + 1,
                    ).width;
                    let max_c = self.layout_node(
                        it.id, None, Some(it.target_main), false, child_dh,
                        Some(line.cross_size), Some(final_inner_main), false, 2, measurer, cache, depth + 1,
                    ).width;
                    it.used_cross = clamp_size(min_c.max(max_c.min(avail)), it.min_cross, it.max_cross);
                }
            }
        }

        let final_w = border_w.unwrap_or_else(|| {
            let raw = if is_row { final_inner_main + pb_h } else { final_inner_cross + pb_h };
            clamp_size(raw, min_w.max(pb_h), max_w)
        });
        let final_h = border_h.unwrap_or_else(|| {
            let raw = if is_row { final_inner_cross + pb_v } else { final_inner_main + pb_v };
            clamp_size(raw, min_h.max(pb_v), max_h)
        });

        if !perform_layout {
            return WeltSize { width: final_w, height: final_h };
        }

        let place_iw = (final_w - pb_h).max(0.0);
        let place_ih = (final_h - pb_v).max(0.0);
        let place_main = if is_row { place_iw } else { place_ih };
        let place_cross = if is_row { place_ih } else { place_iw };

        let cross_reversed = if is_row { is_wrap_rev } else { is_wrap_rev ^ is_rtl };
        let main_reversed = if is_row { is_rev ^ is_rtl } else { is_rev };

        let cross_free = place_cross - total_lines_cross;
        let cross_want_phys_end = !is_row && is_rtl;
        let (mut cross_cursor, line_between_extra) =
            distribute_alignment_content(style.align_content, cross_free, lines.len(), cross_reversed, cross_want_phys_end);

        let mut max_content_x = place_iw + pb_h;
        let mut max_content_y = place_ih + pb_v;

        for (line_idx, line) in lines.iter().enumerate() {
            let line_cross_pos = if cross_reversed {
                place_cross - cross_cursor - line.cross_size
            } else {
                cross_cursor
            };

            let count = line.end - line.start;
            let gaps = if count > 1 { main_gap * (count - 1) as f32 } else { 0.0 };
            let used_items_main: f32 = items[line.start..line.end]
                .iter()
                .map(|it| {
                    let mm = if is_row { it.margin.l + it.margin.r } else { it.margin.t + it.margin.b };
                    it.target_main + mm
                })
                .sum();
            let mut free_main = place_main - gaps - used_items_main;

            let auto_margin_count: usize = items[line.start..line.end]
                .iter()
                .map(|it| {
                    let (a1, a2) = if is_row { (it.margin.l_auto, it.margin.r_auto) } else { (it.margin.t_auto, it.margin.b_auto) };
                    usize::from(a1) + usize::from(a2)
                })
                .sum();

            let used_auto_margins = auto_margin_count > 0 && free_main > 0.0;
            let auto_margin_each = if used_auto_margins {
                let each = free_main / auto_margin_count as f32;
                free_main = 0.0;
                each
            } else {
                0.0
            };

            let main_want_phys_end = is_row && is_rtl;
            let (mut main_cursor, item_between_extra) = if used_auto_margins {
                (0.0, 0.0)
            } else {
                distribute_justify(style.justify_content, free_main, count, main_reversed, main_want_phys_end)
            };

            for (item_idx, it) in items[line.start..line.end].iter().enumerate() {
                let (m_start, m_end, m_start_auto, m_end_auto) = if is_row {
                    if main_reversed {
                        (it.margin.r, it.margin.l, it.margin.r_auto, it.margin.l_auto)
                    } else {
                        (it.margin.l, it.margin.r, it.margin.l_auto, it.margin.r_auto)
                    }
                } else if main_reversed {
                    (it.margin.b, it.margin.t, it.margin.b_auto, it.margin.t_auto)
                } else {
                    (it.margin.t, it.margin.b, it.margin.t_auto, it.margin.b_auto)
                };

                let eff_m_start = if m_start_auto { auto_margin_each } else { m_start };
                let eff_m_end = if m_end_auto { auto_margin_each } else { m_end };

                let item_main_start = main_cursor + eff_m_start;
                let item_main_pos = if main_reversed {
                    place_main - item_main_start - it.target_main
                } else {
                    item_main_start
                };

                let (cm_start, cm_end, cm_start_auto, cm_end_auto) = if is_row {
                    if cross_reversed {
                        (it.margin.b, it.margin.t, it.margin.b_auto, it.margin.t_auto)
                    } else {
                        (it.margin.t, it.margin.b, it.margin.t_auto, it.margin.b_auto)
                    }
                } else if cross_reversed {
                    (it.margin.r, it.margin.l, it.margin.r_auto, it.margin.l_auto)
                } else {
                    (it.margin.l, it.margin.r, it.margin.l_auto, it.margin.r_auto)
                };

                let item_cross_free = line.cross_size - it.used_cross - cm_start - cm_end;
                let cross_offset_in_line = if cm_start_auto && cm_end_auto {
                    if item_cross_free > 0.0 { item_cross_free * 0.5 } else { 0.0 }
                } else if cm_start_auto {
                    item_cross_free.max(0.0)
                } else if cm_end_auto {
                    cm_start
                } else {
                    let align = it.style.effective_align_self(style.align_items);
                    match align {
                        ALIGN_FLEX_END => cm_start + item_cross_free,
                        ALIGN_CENTER => cm_start + item_cross_free * 0.5,
                        _ => cm_start,
                    }
                };

                let item_cross_pos = if cross_reversed {
                    line_cross_pos + line.cross_size - cross_offset_in_line - it.used_cross
                } else {
                    line_cross_pos + cross_offset_in_line
                };

                let (final_item_w, final_item_h, item_def_w, item_def_h) = if is_row {
                    (it.target_main, it.used_cross, true, it.cross_definite)
                } else {
                    (it.used_cross, it.target_main, true, it.main_definite)
                };

                self.layout_node(
                    it.id,
                    Some(final_item_w),
                    Some(final_item_h),
                    item_def_w,
                    item_def_h,
                    def_inner_w.or(Some(place_iw)),
                    def_inner_h,
                    true,
                    0,
                    measurer,
                    cache,
                    depth + 1,
                );

                let (raw_x, raw_y) = if is_row {
                    (edges.start_x() + item_main_pos, edges.start_y() + item_cross_pos)
                } else {
                    (edges.start_x() + item_cross_pos, edges.start_y() + item_main_pos)
                };
                let (rx, ry) = relative_offset(&it.style, def_inner_w, def_inner_h);
                let rect = WeltRect {
                    x: raw_x + rx,
                    y: raw_y + ry,
                    width: final_item_w,
                    height: final_item_h,
                };
                self.nodes[it.id as usize].rect = rect;

                let child_end_x = rect.x + rect.width + it.margin.r + edges.pad_r + edges.bor_r;
                let child_end_y = rect.y + rect.height + it.margin.b + edges.pad_b + edges.bor_b;
                if child_end_x > max_content_x {
                    max_content_x = child_end_x;
                }
                if child_end_y > max_content_y {
                    max_content_y = child_end_y;
                }

                main_cursor += eff_m_start + it.target_main + eff_m_end;
                if item_idx + 1 < count {
                    main_cursor += main_gap + item_between_extra;
                }
            }

            cross_cursor += line.cross_size;
            if line_idx + 1 < lines.len() {
                cross_cursor += cross_gap + line_between_extra;
            }
        }

        self.nodes[node_id as usize].content_size = WeltSize {
            width: max_content_x,
            height: max_content_y,
        };

        WeltSize {
            width: final_w,
            height: final_h,
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn layout_absolute_children<M: Measurer>(
        &mut self,
        _node_id: u32,
        parent_style: &WeltStyle,
        parent_edges: &BoxEdges,
        parent_size: WeltSize,
        children: &[u32],
        measurer: &mut M,
        cache: &mut HashMap<CacheKey, WeltSize>,
        depth: usize,
    ) {
        let cb_w = (parent_size.width - parent_edges.bor_l - parent_edges.bor_r).max(0.0);
        let cb_h = (parent_size.height - parent_edges.bor_t - parent_edges.bor_b).max(0.0);

        for &cid in children {
            let cs = self.nodes[cid as usize].style;
            if cs.display == DISPLAY_NONE || cs.position != POSITION_ABSOLUTE {
                continue;
            }
            let ce = BoxEdges::from_style(&cs, Some(cb_w));
            let cm = MarginResolved::from_style(&cs, Some(cb_w));
            let (cmin_w, cmax_w) = resolve_min_max(cs.min_width, cs.max_width, Some(cb_w), cs.box_sizing, ce.pb_h());
            let (cmin_h, cmax_h) = resolve_min_max(cs.min_height, cs.max_height, Some(cb_h), cs.box_sizing, ce.pb_v());

            let top = cs.inset[0].resolve(Some(cb_h));
            let right = cs.inset[1].resolve(Some(cb_w));
            let bottom = cs.inset[2].resolve(Some(cb_h));
            let left = cs.inset[3].resolve(Some(cb_w));

            let mut w = resolve_box_dim(cs.width, Some(cb_w), cs.box_sizing, ce.pb_h());
            let mut h = resolve_box_dim(cs.height, Some(cb_h), cs.box_sizing, ce.pb_v());

            let abs_align_self = cs.align_self;
            let abs_block_stretches = abs_align_self == ALIGN_AUTO || abs_align_self == ALIGN_STRETCH;

            if w.is_none() {
                if let (Some(l), Some(r)) = (left, right) {
                    w = Some((cb_w - l - r - cm.l - cm.r).max(ce.pb_h()));
                }
            }
            if h.is_none() && abs_block_stretches {
                if let (Some(t), Some(b)) = (top, bottom) {
                    h = Some((cb_h - t - b - cm.t - cm.b).max(ce.pb_v()));
                }
            }

            w = w.map(|v| clamp_size(v, cmin_w.max(ce.pb_h()), cmax_w));
            h = h.map(|v| clamp_size(v, cmin_h.max(ce.pb_v()), cmax_h));

            if cs.aspect_ratio > 0.0 {
                if let (Some(wv), None) = (w, h) {
                    h = Some(clamp_size(apply_aspect_from_w(wv, cs.aspect_ratio, cs.box_sizing, ce.pb_h(), ce.pb_v()), cmin_h.max(ce.pb_v()), cmax_h));
                } else if let (None, Some(hv)) = (w, h) {
                    w = Some(clamp_size(apply_aspect_from_h(hv, cs.aspect_ratio, cs.box_sizing, ce.pb_h(), ce.pb_v()), cmin_w.max(ce.pb_h()), cmax_w));
                }
            }

            if w.is_none() {
                let avail_abs_w = (cb_w - left.unwrap_or(0.0) - right.unwrap_or(0.0) - cm.l - cm.r).max(0.0);
                let min_c = self.layout_node(
                    cid, None, h, false, h.is_some(), Some(cb_w), Some(cb_h), false, 1, measurer, cache, depth + 1,
                ).width;
                let max_c = self.layout_node(
                    cid, None, h, false, h.is_some(), Some(cb_w), Some(cb_h), false, 2, measurer, cache, depth + 1,
                ).width;
                w = Some(clamp_size(min_c.max(max_c.min(avail_abs_w)), cmin_w.max(ce.pb_h()), cmax_w));
            }

            let measured = self.layout_node(
                cid, w, h, true, h.is_some(), Some(cb_w), Some(cb_h), true, 0, measurer, cache, depth + 1,
            );
            let final_w = w.unwrap_or_else(|| clamp_size(measured.width, cmin_w.max(ce.pb_h()), cmax_w));
            let final_h = h.unwrap_or_else(|| clamp_size(measured.height, cmin_h.max(ce.pb_v()), cmax_h));

            if h.is_none() {
                self.layout_node(
                    cid, Some(final_w), Some(final_h), true, false, Some(cb_w), Some(cb_h), true, 0, measurer, cache, depth + 1,
                );
            }

            let x = match (left, right) {
                (Some(l), Some(r)) => {
                    let free = cb_w - l - r - final_w - cm.l - cm.r;
                    if cm.l_auto && cm.r_auto && free > 0.0 {
                        parent_edges.bor_l + l + free * 0.5
                    } else if cm.l_auto {
                        parent_edges.bor_l + l + free.max(0.0)
                    } else if !cm.r_auto && parent_style.direction == DIR_RTL {
                        parent_edges.bor_l + l + cm.l + free
                    } else {
                        parent_edges.bor_l + l + cm.l
                    }
                }
                (Some(l), None) => parent_edges.bor_l + l + cm.l,
                (None, Some(r)) => parent_edges.bor_l + cb_w - r - cm.r - final_w,
                (None, None) => {
                    let inner_w = (parent_size.width - parent_edges.pb_h()).max(0.0);
                    let p_wrap_rev = parent_style.flex_wrap == FLEX_WRAP_WRAP_REVERSE;
                    let p_rtl = parent_style.direction == DIR_RTL;
                    let align_x = if parent_style.is_row() {
                        static_justify_offset(parent_style.justify_content, inner_w - final_w - cm.l - cm.r, parent_style.is_reverse() ^ p_rtl)
                    } else {
                        static_align_offset(cs.effective_align_self(parent_style.align_items), inner_w - final_w - cm.l - cm.r, p_wrap_rev ^ p_rtl)
                    };
                    parent_edges.start_x() + cm.l + align_x
                }
            };

            let y = match (top, bottom) {
                (Some(t), Some(b)) => {
                    let free = cb_h - t - b - final_h - cm.t - cm.b;
                    if cm.t_auto && cm.b_auto && free > 0.0 {
                        parent_edges.bor_t + t + free * 0.5
                    } else if cm.t_auto {
                        parent_edges.bor_t + t + free.max(0.0)
                    } else if !cm.b_auto {
                        let off = static_align_offset(abs_align_self, free, false);
                        let use_safe_clamp = free < 0.0
                            && abs_align_self != ALIGN_AUTO
                            && (abs_align_self != ALIGN_STRETCH || parent_style.overflow == OVERFLOW_VISIBLE);
                        if use_safe_clamp {
                            let max_y = (cb_h - final_h - cm.t - cm.b).max(0.0);
                            parent_edges.bor_t + (t + off).min(max_y).max(0.0) + cm.t
                        } else {
                            parent_edges.bor_t + t + cm.t + off
                        }
                    } else {
                        parent_edges.bor_t + t + cm.t
                    }
                }
                (Some(t), None) => parent_edges.bor_t + t + cm.t,
                (None, Some(b)) => parent_edges.bor_t + cb_h - b - cm.b - final_h,
                (None, None) => {
                    let inner_h = (parent_size.height - parent_edges.pb_v()).max(0.0);
                    let p_wrap_rev = parent_style.flex_wrap == FLEX_WRAP_WRAP_REVERSE;
                    let align_y = if parent_style.is_row() {
                        static_align_offset(cs.effective_align_self(parent_style.align_items), inner_h - final_h - cm.t - cm.b, p_wrap_rev)
                    } else {
                        static_justify_offset(parent_style.justify_content, inner_h - final_h - cm.t - cm.b, parent_style.is_reverse())
                    };
                    parent_edges.start_y() + cm.t + align_y
                }
            };

            self.nodes[cid as usize].rect = WeltRect {
                x,
                y,
                width: final_w,
                height: final_h,
            };
        }
    }
}

#[inline]
fn f32_key(v: f32) -> u32 {
    if v == 0.0 { 0 } else { v.to_bits() }
}

#[inline]
fn clamp_size(v: f32, min_v: f32, max_v: f32) -> f32 {
    let clamped_max = if max_v.is_finite() { v.min(max_v) } else { v };
    clamped_max.max(min_v)
}

#[inline]
fn resolve_box_dim(dim: WeltDimension, basis: Option<f32>, box_sizing: u8, pb: f32) -> Option<f32> {
    let raw = dim.resolve(basis)?;
    let clamped = raw.max(0.0);
    if box_sizing == BOX_SIZING_CONTENT_BOX {
        Some(clamped + pb)
    } else {
        Some(clamped.max(pb))
    }
}

#[inline]
fn resolve_min_max(
    min_dim: WeltDimension,
    max_dim: WeltDimension,
    basis: Option<f32>,
    box_sizing: u8,
    pb: f32,
) -> (f32, f32) {
    let min_v = resolve_box_dim(min_dim, basis, box_sizing, pb).unwrap_or(0.0);
    let max_v = resolve_box_dim(max_dim, basis, box_sizing, pb).unwrap_or(f32::INFINITY);
    (min_v, max_v)
}

#[inline]
fn apply_aspect_from_w(border_w: f32, ratio: f32, box_sizing: u8, pb_h: f32, pb_v: f32) -> f32 {
    if box_sizing == BOX_SIZING_BORDER_BOX {
        (border_w / ratio).max(pb_v)
    } else {
        ((border_w - pb_h).max(0.0) / ratio) + pb_v
    }
}

#[inline]
fn apply_aspect_from_h(border_h: f32, ratio: f32, box_sizing: u8, pb_h: f32, pb_v: f32) -> f32 {
    if box_sizing == BOX_SIZING_BORDER_BOX {
        (border_h * ratio).max(pb_h)
    } else {
        ((border_h - pb_v).max(0.0) * ratio) + pb_h
    }
}

#[inline]
fn relative_offset(style: &WeltStyle, cb_w: Option<f32>, cb_h: Option<f32>) -> (f32, f32) {
    if style.position != POSITION_RELATIVE {
        return (0.0, 0.0);
    }
    let dx = if let Some(l) = style.inset[3].resolve(cb_w) {
        l
    } else if let Some(r) = style.inset[1].resolve(cb_w) {
        -r
    } else {
        0.0
    };
    let dy = if let Some(t) = style.inset[0].resolve(cb_h) {
        t
    } else if let Some(b) = style.inset[2].resolve(cb_h) {
        -b
    } else {
        0.0
    };
    (dx, dy)
}

#[inline]
fn distribute_justify(justify: u8, free: f32, count: usize, reversed: bool, want_phys_end: bool) -> (f32, f32) {
    match justify {
        JUSTIFY_FLEX_END => (free, 0.0),
        JUSTIFY_CENTER => (free * 0.5, 0.0),
        JUSTIFY_SPACE_BETWEEN => {
            if count > 1 && free > 0.0 {
                (0.0, free / (count - 1) as f32)
            } else {
                (0.0, 0.0)
            }
        }
        JUSTIFY_SPACE_AROUND => {
            if count > 0 && free > 0.0 {
                let step = free / count as f32;
                (step * 0.5, step)
            } else if free < 0.0 {
                (if want_phys_end ^ reversed { free } else { 0.0 }, 0.0)
            } else {
                (free * 0.5, 0.0)
            }
        }
        JUSTIFY_SPACE_EVENLY => {
            if count > 0 && free > 0.0 {
                let step = free / (count + 1) as f32;
                (step, step)
            } else if free < 0.0 {
                (if want_phys_end ^ reversed { free } else { 0.0 }, 0.0)
            } else {
                (free * 0.5, 0.0)
            }
        }
        _ => (0.0, 0.0),
    }
}

#[inline]
fn distribute_alignment_content(align_content: u8, free: f32, count: usize, reversed: bool, want_phys_end: bool) -> (f32, f32) {
    match align_content {
        ALIGN_CONTENT_FLEX_END => (free, 0.0),
        ALIGN_CONTENT_CENTER => (free * 0.5, 0.0),
        ALIGN_CONTENT_SPACE_BETWEEN => {
            if count > 1 && free > 0.0 {
                (0.0, free / (count - 1) as f32)
            } else {
                (0.0, 0.0)
            }
        }
        ALIGN_CONTENT_SPACE_AROUND => {
            if count > 0 && free > 0.0 {
                let step = free / count as f32;
                (step * 0.5, step)
            } else if free < 0.0 {
                (if want_phys_end ^ reversed { free } else { 0.0 }, 0.0)
            } else {
                (free * 0.5, 0.0)
            }
        }
        ALIGN_CONTENT_SPACE_EVENLY => {
            if count > 0 && free > 0.0 {
                let step = free / (count + 1) as f32;
                (step, step)
            } else if free < 0.0 {
                (if want_phys_end ^ reversed { free } else { 0.0 }, 0.0)
            } else {
                (free * 0.5, 0.0)
            }
        }
        _ => (0.0, 0.0),
    }
}

#[inline]
fn static_justify_offset(justify: u8, free: f32, reversed: bool) -> f32 {
    let base = match justify {
        JUSTIFY_FLEX_END => free,
        JUSTIFY_CENTER | JUSTIFY_SPACE_AROUND | JUSTIFY_SPACE_EVENLY => free * 0.5,
        _ => 0.0,
    };
    if reversed { free - base } else { base }
}

#[inline]
fn static_align_offset(align: u8, free: f32, reversed: bool) -> f32 {
    let base = match align {
        ALIGN_FLEX_END => free,
        ALIGN_CENTER => free * 0.5,
        _ => 0.0,
    };
    if reversed { free - base } else { base }
}
