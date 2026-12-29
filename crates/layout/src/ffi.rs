//! C ABI exports for native hosts (Swift/iOS/macOS) and WASM exports for the simulator & tests.

use crate::engine::{FnMeasurer, WeltLayoutTree};
#[cfg(target_arch = "wasm32")]
use crate::engine::Measurer;
use crate::types::*;
use core::ffi::c_void;

#[no_mangle]
pub extern "C" fn welt_layout_tree_new() -> *mut WeltLayoutTree {
    Box::into_raw(Box::new(WeltLayoutTree::new()))
}

#[no_mangle]
pub unsafe extern "C" fn welt_layout_tree_free(tree: *mut WeltLayoutTree) {
    if !tree.is_null() {
        drop(Box::from_raw(tree));
    }
}

#[no_mangle]
pub unsafe extern "C" fn welt_layout_tree_clear(tree: *mut WeltLayoutTree) {
    if let Some(t) = tree.as_mut() {
        t.clear();
    }
}

#[no_mangle]
pub extern "C" fn welt_style_default() -> WeltStyle {
    WeltStyle::default()
}

#[no_mangle]
pub unsafe extern "C" fn welt_layout_add_node(
    tree: *mut WeltLayoutTree,
    node_tag: u64,
    style: *const WeltStyle,
    has_measure: u8,
) -> u32 {
    let Some(t) = tree.as_mut() else {
        return u32::MAX;
    };
    let s = if style.is_null() {
        WeltStyle::default()
    } else {
        *style
    };
    t.add_node(node_tag, s, has_measure != 0)
}

#[no_mangle]
pub unsafe extern "C" fn welt_layout_set_style(
    tree: *mut WeltLayoutTree,
    node_id: u32,
    style: *const WeltStyle,
    has_measure: u8,
) -> i32 {
    let Some(t) = tree.as_mut() else {
        return -1;
    };
    if style.is_null() {
        return -1;
    }
    if t.set_style(node_id, *style, has_measure != 0) {
        0
    } else {
        -1
    }
}

#[no_mangle]
pub unsafe extern "C" fn welt_layout_set_children(
    tree: *mut WeltLayoutTree,
    parent_id: u32,
    children: *const u32,
    count: usize,
) -> i32 {
    let Some(t) = tree.as_mut() else {
        return -1;
    };
    let slice = if count == 0 {
        &[]
    } else if children.is_null() {
        return -1;
    } else {
        core::slice::from_raw_parts(children, count)
    };
    if t.set_children(parent_id, slice) {
        0
    } else {
        -1
    }
}

#[no_mangle]
pub unsafe extern "C" fn welt_layout_compute(
    tree: *mut WeltLayoutTree,
    root_id: u32,
    avail_width: f32,
    avail_height: f32,
    measure_fn: WeltMeasureFn,
    user_data: *mut c_void,
) -> i32 {
    let Some(t) = tree.as_mut() else {
        return -1;
    };
    let mut measurer = FnMeasurer {
        func: measure_fn,
        user_data,
    };
    if t.compute(root_id, avail_width, avail_height, &mut measurer) {
        0
    } else {
        -1
    }
}

#[no_mangle]
pub unsafe extern "C" fn welt_layout_get_rect(tree: *const WeltLayoutTree, node_id: u32) -> WeltRect {
    match tree.as_ref() {
        Some(t) => t.get_rect(node_id),
        None => WeltRect::default(),
    }
}

#[no_mangle]
pub unsafe extern "C" fn welt_layout_get_abs_rect(
    tree: *const WeltLayoutTree,
    node_id: u32,
) -> WeltRect {
    match tree.as_ref() {
        Some(t) => t.get_abs_rect(node_id),
        None => WeltRect::default(),
    }
}

#[no_mangle]
pub unsafe extern "C" fn welt_layout_get_content_size(
    tree: *const WeltLayoutTree,
    node_id: u32,
) -> WeltSize {
    match tree.as_ref() {
        Some(t) => t.get_content_size(node_id),
        None => WeltSize::default(),
    }
}

// --- WASM-friendly flat ABI (avoids struct-by-value ABI differences in JS WebAssembly) ---

#[cfg(target_arch = "wasm32")]
#[link(wasm_import_module = "env")]
extern "C" {
    fn welt_measure_leaf(
        node_tag_lo: u32,
        node_tag_hi: u32,
        max_width: f32,
        width_mode: u32,
        max_height: f32,
        height_mode: u32,
        out_ptr: *mut f32,
    );
}

#[cfg(target_arch = "wasm32")]
struct WasmMeasurer;

#[cfg(target_arch = "wasm32")]
impl Measurer for WasmMeasurer {
    fn measure(
        &mut self,
        node_tag: u64,
        max_width: f32,
        width_mode: u8,
        max_height: f32,
        height_mode: u8,
    ) -> WeltSize {
        let mut out = [0.0f32; 2];
        unsafe {
            welt_measure_leaf(
                (node_tag & 0xffff_ffff) as u32,
                (node_tag >> 32) as u32,
                max_width,
                width_mode as u32,
                max_height,
                height_mode as u32,
                out.as_mut_ptr(),
            );
        }
        WeltSize {
            width: if out[0].is_finite() && out[0] > 0.0 { out[0] } else { 0.0 },
            height: if out[1].is_finite() && out[1] > 0.0 { out[1] } else { 0.0 },
        }
    }
}

#[no_mangle]
pub extern "C" fn welt_alloc(len: usize) -> *mut u8 {
    if len == 0 {
        return core::ptr::null_mut();
    }
    let mut v: Vec<u8> = Vec::with_capacity(len);
    let ptr = v.as_mut_ptr();
    core::mem::forget(v);
    ptr
}

#[no_mangle]
pub unsafe extern "C" fn welt_free(ptr: *mut u8, len: usize) {
    if !ptr.is_null() && len > 0 {
        let _ = Vec::from_raw_parts(ptr, 0, len);
    }
}

#[no_mangle]
pub extern "C" fn welt_style_byte_size() -> usize {
    core::mem::size_of::<WeltStyle>()
}

#[no_mangle]
pub unsafe extern "C" fn welt_write_default_style(out: *mut WeltStyle) {
    if !out.is_null() {
        *out = WeltStyle::default();
    }
}

#[no_mangle]
pub unsafe extern "C" fn welt_layout_read_rect(
    tree: *const WeltLayoutTree,
    node_id: u32,
    out_xywh: *mut f32,
) {
    if out_xywh.is_null() {
        return;
    }
    let r = welt_layout_get_rect(tree, node_id);
    *out_xywh = r.x;
    *out_xywh.add(1) = r.y;
    *out_xywh.add(2) = r.width;
    *out_xywh.add(3) = r.height;
}

#[no_mangle]
pub unsafe extern "C" fn welt_layout_read_abs_rect(
    tree: *const WeltLayoutTree,
    node_id: u32,
    out_xywh: *mut f32,
) {
    if out_xywh.is_null() {
        return;
    }
    let r = welt_layout_get_abs_rect(tree, node_id);
    *out_xywh = r.x;
    *out_xywh.add(1) = r.y;
    *out_xywh.add(2) = r.width;
    *out_xywh.add(3) = r.height;
}

#[no_mangle]
pub unsafe extern "C" fn welt_layout_read_content_size(
    tree: *const WeltLayoutTree,
    node_id: u32,
    out_wh: *mut f32,
) {
    if out_wh.is_null() {
        return;
    }
    let s = welt_layout_get_content_size(tree, node_id);
    *out_wh = s.width;
    *out_wh.add(1) = s.height;
}

#[cfg(target_arch = "wasm32")]
#[no_mangle]
pub unsafe extern "C" fn welt_layout_compute_wasm(
    tree: *mut WeltLayoutTree,
    root_id: u32,
    avail_width: f32,
    avail_height: f32,
) -> i32 {
    let Some(t) = tree.as_mut() else {
        return -1;
    };
    let mut m = WasmMeasurer;
    if t.compute(root_id, avail_width, avail_height, &mut m) {
        0
    } else {
        -1
    }
}
