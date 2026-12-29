//! Core C-compatible style, dimension, and geometry types for the Welt layout engine.

pub const DISPLAY_FLEX: u8 = 0;
pub const DISPLAY_BLOCK: u8 = 1;
pub const DISPLAY_NONE: u8 = 2;

pub const POSITION_RELATIVE: u8 = 0;
pub const POSITION_ABSOLUTE: u8 = 1;

pub const FLEX_DIR_ROW: u8 = 0;
pub const FLEX_DIR_ROW_REVERSE: u8 = 1;
pub const FLEX_DIR_COLUMN: u8 = 2;
pub const FLEX_DIR_COLUMN_REVERSE: u8 = 3;

pub const FLEX_WRAP_NOWRAP: u8 = 0;
pub const FLEX_WRAP_WRAP: u8 = 1;
pub const FLEX_WRAP_WRAP_REVERSE: u8 = 2;

pub const JUSTIFY_FLEX_START: u8 = 0;
pub const JUSTIFY_FLEX_END: u8 = 1;
pub const JUSTIFY_CENTER: u8 = 2;
pub const JUSTIFY_SPACE_BETWEEN: u8 = 3;
pub const JUSTIFY_SPACE_AROUND: u8 = 4;
pub const JUSTIFY_SPACE_EVENLY: u8 = 5;

pub const ALIGN_AUTO: u8 = 0;
pub const ALIGN_STRETCH: u8 = 1;
pub const ALIGN_FLEX_START: u8 = 2;
pub const ALIGN_FLEX_END: u8 = 3;
pub const ALIGN_CENTER: u8 = 4;
pub const ALIGN_BASELINE: u8 = 5;

pub const ALIGN_CONTENT_STRETCH: u8 = 0;
pub const ALIGN_CONTENT_FLEX_START: u8 = 1;
pub const ALIGN_CONTENT_FLEX_END: u8 = 2;
pub const ALIGN_CONTENT_CENTER: u8 = 3;
pub const ALIGN_CONTENT_SPACE_BETWEEN: u8 = 4;
pub const ALIGN_CONTENT_SPACE_AROUND: u8 = 5;
pub const ALIGN_CONTENT_SPACE_EVENLY: u8 = 6;

pub const BOX_SIZING_BORDER_BOX: u8 = 0;
pub const BOX_SIZING_CONTENT_BOX: u8 = 1;

pub const OVERFLOW_VISIBLE: u8 = 0;
pub const OVERFLOW_HIDDEN: u8 = 1;
pub const OVERFLOW_SCROLL: u8 = 2;

pub const DIR_LTR: u8 = 0;
pub const DIR_RTL: u8 = 1;

pub const UNIT_AUTO: u8 = 0;
pub const UNIT_PX: u8 = 1;
pub const UNIT_PERCENT: u8 = 2;

pub const MEASURE_UNDEFINED: u8 = 0;
pub const MEASURE_DEFINITE: u8 = 1;
pub const MEASURE_AT_MOST: u8 = 2;

#[repr(C)]
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct WeltSize {
    pub width: f32,
    pub height: f32,
}

#[repr(C)]
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct WeltRect {
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
}

#[repr(C)]
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct WeltDimension {
    pub unit: u8,
    pub _pad: [u8; 3],
    pub value: f32,
}

impl Default for WeltDimension {
    fn default() -> Self {
        Self::auto()
    }
}

impl WeltDimension {
    pub const fn auto() -> Self {
        Self {
            unit: UNIT_AUTO,
            _pad: [0; 3],
            value: 0.0,
        }
    }

    pub const fn px(value: f32) -> Self {
        Self {
            unit: UNIT_PX,
            _pad: [0; 3],
            value,
        }
    }

    pub const fn percent(value: f32) -> Self {
        Self {
            unit: UNIT_PERCENT,
            _pad: [0; 3],
            value,
        }
    }

    #[inline]
    pub fn is_auto(self) -> bool {
        self.unit == UNIT_AUTO || !self.value.is_finite()
    }

    #[inline]
    pub fn resolve(self, basis: Option<f32>) -> Option<f32> {
        if !self.value.is_finite() {
            return None;
        }
        match self.unit {
            UNIT_PX => Some(self.value),
            UNIT_PERCENT => basis.map(|b| b * self.value / 100.0),
            _ => None,
        }
    }

    #[inline]
    pub fn resolve_or_zero(self, basis: Option<f32>) -> f32 {
        self.resolve(basis).unwrap_or(0.0)
    }
}

#[repr(C)]
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct WeltStyle {
    pub display: u8,
    pub position: u8,
    pub flex_direction: u8,
    pub flex_wrap: u8,
    pub justify_content: u8,
    pub align_items: u8,
    pub align_self: u8,
    pub align_content: u8,
    pub box_sizing: u8,
    pub overflow: u8,
    pub direction: u8,
    pub _pad0: u8,
    pub order: i32,

    pub flex_grow: f32,
    pub flex_shrink: f32,
    pub flex_basis: WeltDimension,

    pub width: WeltDimension,
    pub height: WeltDimension,
    pub min_width: WeltDimension,
    pub min_height: WeltDimension,
    pub max_width: WeltDimension,
    pub max_height: WeltDimension,
    pub aspect_ratio: f32,

    pub margin: [WeltDimension; 4],
    pub padding: [WeltDimension; 4],
    pub border: [f32; 4],
    pub inset: [WeltDimension; 4],

    pub row_gap: WeltDimension,
    pub column_gap: WeltDimension,
}

impl Default for WeltStyle {
    fn default() -> Self {
        Self {
            display: DISPLAY_FLEX,
            position: POSITION_RELATIVE,
            flex_direction: FLEX_DIR_ROW,
            flex_wrap: FLEX_WRAP_NOWRAP,
            justify_content: JUSTIFY_FLEX_START,
            align_items: ALIGN_STRETCH,
            align_self: ALIGN_AUTO,
            align_content: ALIGN_CONTENT_STRETCH,
            box_sizing: BOX_SIZING_BORDER_BOX,
            overflow: OVERFLOW_VISIBLE,
            direction: DIR_LTR,
            _pad0: 0,
            order: 0,
            flex_grow: 0.0,
            flex_shrink: 1.0,
            flex_basis: WeltDimension::auto(),
            width: WeltDimension::auto(),
            height: WeltDimension::auto(),
            min_width: WeltDimension::auto(),
            min_height: WeltDimension::auto(),
            max_width: WeltDimension::auto(),
            max_height: WeltDimension::auto(),
            aspect_ratio: 0.0,
            margin: [WeltDimension::px(0.0); 4],
            padding: [WeltDimension::px(0.0); 4],
            border: [0.0; 4],
            inset: [WeltDimension::auto(); 4],
            row_gap: WeltDimension::px(0.0),
            column_gap: WeltDimension::px(0.0),
        }
    }
}

impl WeltStyle {
    pub fn sanitize(mut self) -> Self {
        if !self.flex_grow.is_finite() || self.flex_grow < 0.0 {
            self.flex_grow = 0.0;
        }
        if !self.flex_shrink.is_finite() || self.flex_shrink < 0.0 {
            self.flex_shrink = 0.0;
        }
        if !self.aspect_ratio.is_finite() || self.aspect_ratio <= 0.0 {
            self.aspect_ratio = 0.0;
        }
        for b in &mut self.border {
            if !b.is_finite() || *b < 0.0 {
                *b = 0.0;
            }
        }
        self
    }

    #[inline]
    pub fn is_row(&self) -> bool {
        matches!(self.flex_direction, FLEX_DIR_ROW | FLEX_DIR_ROW_REVERSE)
    }

    #[inline]
    pub fn is_reverse(&self) -> bool {
        matches!(self.flex_direction, FLEX_DIR_ROW_REVERSE | FLEX_DIR_COLUMN_REVERSE)
    }

    #[inline]
    pub fn effective_align_self(&self, parent_align_items: u8) -> u8 {
        if self.align_self == ALIGN_AUTO {
            if parent_align_items == ALIGN_AUTO {
                ALIGN_STRETCH
            } else {
                parent_align_items
            }
        } else {
            self.align_self
        }
    }
}

pub type WeltMeasureFn = Option<
    unsafe extern "C" fn(
        node_tag: u64,
        max_width: f32,
        width_mode: u8,
        max_height: f32,
        height_mode: u8,
        user_data: *mut core::ffi::c_void,
    ) -> WeltSize,
>;
