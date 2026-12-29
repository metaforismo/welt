#ifndef WELT_LAYOUT_H
#define WELT_LAYOUT_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct WeltLayoutTree WeltLayoutTree;

typedef struct WeltSize {
    float width;
    float height;
} WeltSize;

typedef struct WeltRect {
    float x;
    float y;
    float width;
    float height;
} WeltRect;

/* Measure mode: 0 = Undefined, 1 = Definite, 2 = AtMost */
typedef WeltSize (*WeltMeasureFn)(
    uint64_t node_tag,
    float max_width,
    uint8_t width_mode,
    float max_height,
    uint8_t height_mode,
    void *user_data
);

/* Dimension unit: 0 = Auto, 1 = Px, 2 = Percent */
typedef struct WeltDimension {
    uint8_t unit;
    uint8_t _pad[3];
    float value;
} WeltDimension;

typedef struct WeltStyle {
    uint8_t display;         /* 0=Flex, 1=Block, 2=None */
    uint8_t position;        /* 0=Relative, 1=Absolute */
    uint8_t flex_direction;  /* 0=Row, 1=RowReverse, 2=Column, 3=ColumnReverse */
    uint8_t flex_wrap;       /* 0=NoWrap, 1=Wrap, 2=WrapReverse */
    uint8_t justify_content; /* 0=FlexStart, 1=FlexEnd, 2=Center, 3=SpaceBetween, 4=SpaceAround, 5=SpaceEvenly */
    uint8_t align_items;     /* 1=Stretch, 2=FlexStart, 3=FlexEnd, 4=Center, 5=Baseline */
    uint8_t align_self;      /* 0=Auto, 1=Stretch, 2=FlexStart, 3=FlexEnd, 4=Center, 5=Baseline */
    uint8_t align_content;   /* 0=Stretch, 1=FlexStart, 2=FlexEnd, 3=Center, 4=SpaceBetween, 5=SpaceAround, 6=SpaceEvenly */
    uint8_t box_sizing;      /* 0=BorderBox, 1=ContentBox */
    uint8_t overflow;        /* 0=Visible, 1=Hidden, 2=Scroll */
    uint8_t direction;       /* 0=LTR, 1=RTL */
    uint8_t _pad0;
    int32_t order;

    float flex_grow;
    float flex_shrink;
    WeltDimension flex_basis;

    WeltDimension width;
    WeltDimension height;
    WeltDimension min_width;
    WeltDimension min_height;
    WeltDimension max_width;
    WeltDimension max_height;
    float aspect_ratio; /* <= 0 means none */

    WeltDimension margin[4];  /* top, right, bottom, left */
    WeltDimension padding[4]; /* top, right, bottom, left */
    float border[4];          /* top, right, bottom, left */
    WeltDimension inset[4];   /* top, right, bottom, left */

    WeltDimension row_gap;
    WeltDimension column_gap;
} WeltStyle;

WeltLayoutTree *welt_layout_tree_new(void);
void welt_layout_tree_free(WeltLayoutTree *tree);
void welt_layout_tree_clear(WeltLayoutTree *tree);

WeltStyle welt_style_default(void);

uint32_t welt_layout_add_node(
    WeltLayoutTree *tree,
    uint64_t node_tag,
    const WeltStyle *style,
    uint8_t has_measure
);

int32_t welt_layout_set_style(
    WeltLayoutTree *tree,
    uint32_t node_id,
    const WeltStyle *style,
    uint8_t has_measure
);

int32_t welt_layout_set_children(
    WeltLayoutTree *tree,
    uint32_t parent_id,
    const uint32_t *children,
    size_t count
);

int32_t welt_layout_compute(
    WeltLayoutTree *tree,
    uint32_t root_id,
    float avail_width,
    float avail_height,
    WeltMeasureFn measure_fn,
    void *user_data
);

WeltRect welt_layout_get_rect(const WeltLayoutTree *tree, uint32_t node_id);
WeltRect welt_layout_get_abs_rect(const WeltLayoutTree *tree, uint32_t node_id);
WeltSize welt_layout_get_content_size(const WeltLayoutTree *tree, uint32_t node_id);

#ifdef __cplusplus
}
#endif

#endif
