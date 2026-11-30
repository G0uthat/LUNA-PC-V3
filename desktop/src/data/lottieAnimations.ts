/**
 * Bundled offline-safe Lottie (Bodymovin v5.9.0) animations for Luma.
 * Uses pure vector JSON payloads so Electron .exe and offline PWA sessions
 * never depend on external CDN fetches.
 */

export type LumaLottiePreset = 'library_loading' | 'translation_filter';

export interface LottieJsonPayload {
  v: string;
  fr: number;
  ip: number;
  op: number;
  w: number;
  h: number;
  nm: string;
  ddd: number;
  assets: unknown[];
  layers: unknown[];
  markers?: unknown[];
}

const EASE_IN_OUT_1D = {
  i: { x: [0.42], y: [1] },
  o: { x: [0.58], y: [0] },
};

const EASE_IN_OUT_2D = {
  i: { x: [0.42, 0.42], y: [1, 1] },
  o: { x: [0.58, 0.58], y: [0, 0] },
};

const EASE_IN_OUT_3D = {
  i: { x: [0.42, 0.42, 0.42], y: [1, 1, 1] },
  o: { x: [0.58, 0.58, 0.58], y: [0, 0, 0] },
};

/**
 * Library loading animation:
 * Three overlapping reading folios rising smoothly in sequence above a
 * sweeping cobalt sync bar.
 */
export const LIBRARY_LOADING_LOTTIE: LottieJsonPayload = {
  v: '5.9.0',
  fr: 60,
  ip: 0,
  op: 120,
  w: 160,
  h: 160,
  nm: 'luma_library_loading',
  ddd: 0,
  assets: [],
  markers: [],
  layers: [
    // Soft circular ambient plate
    {
      ddd: 0,
      ind: 1,
      ty: 4,
      nm: 'ambient_plate',
      sr: 1,
      ks: {
        o: { a: 0, k: 18 },
        r: { a: 0, k: 0 },
        p: { a: 0, k: [80, 80, 0] },
        a: { a: 0, k: [0, 0, 0] },
        s: {
          a: 1,
          k: [
            { ...EASE_IN_OUT_3D, t: 0, s: [96, 96, 100] },
            { ...EASE_IN_OUT_3D, t: 60, s: [104, 104, 100] },
            { t: 120, s: [96, 96, 100] },
          ],
        },
      },
      ao: 0,
      shapes: [
        {
          ty: 'gr',
          nm: 'plate_group',
          it: [
            {
              ty: 'el',
              d: 1,
              s: { a: 0, k: [118, 118] },
              p: { a: 0, k: [0, 0] },
              nm: 'plate_ellipse',
            },
            {
              ty: 'fl',
              c: { a: 0, k: [0.169, 0.392, 0.961, 1] },
              o: { a: 0, k: 100 },
              r: 1,
              nm: 'plate_fill',
            },
            {
              ty: 'tr',
              p: { a: 0, k: [0, 0] },
              a: { a: 0, k: [0, 0] },
              s: { a: 0, k: [100, 100] },
              r: { a: 0, k: 0 },
              o: { a: 0, k: 100 },
              sk: { a: 0, k: 0 },
              sa: { a: 0, k: 0 },
              nm: 'Transform',
            },
          ],
        },
      ],
      ip: 0,
      op: 120,
      st: 0,
      bm: 0,
    },
    // Back folio (left)
    {
      ddd: 0,
      ind: 2,
      ty: 4,
      nm: 'folio_back',
      sr: 1,
      ks: {
        o: {
          a: 1,
          k: [
            { ...EASE_IN_OUT_1D, t: 0, s: [65] },
            { ...EASE_IN_OUT_1D, t: 45, s: [95] },
            { t: 120, s: [65] },
          ],
        },
        r: {
          a: 1,
          k: [
            { ...EASE_IN_OUT_1D, t: 0, s: [-10] },
            { ...EASE_IN_OUT_1D, t: 60, s: [-4] },
            { t: 120, s: [-10] },
          ],
        },
        p: {
          a: 1,
          k: [
            { ...EASE_IN_OUT_3D, t: 0, s: [58, 78, 0] },
            { ...EASE_IN_OUT_3D, t: 60, s: [56, 68, 0] },
            { t: 120, s: [58, 78, 0] },
          ],
        },
        a: { a: 0, k: [0, 0, 0] },
        s: { a: 0, k: [100, 100, 100] },
      },
      ao: 0,
      shapes: [
        {
          ty: 'gr',
          nm: 'folio_back_group',
          it: [
            {
              ty: 'rc',
              d: 1,
              s: { a: 0, k: [40, 56] },
              p: { a: 0, k: [0, 0] },
              r: { a: 0, k: 7 },
              nm: 'rect_back',
            },
            {
              ty: 'fl',
              c: { a: 0, k: [0.58, 0.639, 0.722, 1] },
              o: { a: 0, k: 80 },
              r: 1,
              nm: 'fill_back',
            },
            {
              ty: 'tr',
              p: { a: 0, k: [0, 0] },
              a: { a: 0, k: [0, 0] },
              s: { a: 0, k: [100, 100] },
              r: { a: 0, k: 0 },
              o: { a: 0, k: 100 },
              sk: { a: 0, k: 0 },
              sa: { a: 0, k: 0 },
              nm: 'Transform',
            },
          ],
        },
      ],
      ip: 0,
      op: 120,
      st: 0,
      bm: 0,
    },
    // Middle folio (right)
    {
      ddd: 0,
      ind: 3,
      ty: 4,
      nm: 'folio_right',
      sr: 1,
      ks: {
        o: {
          a: 1,
          k: [
            { ...EASE_IN_OUT_1D, t: 0, s: [75] },
            { ...EASE_IN_OUT_1D, t: 60, s: [100] },
            { t: 120, s: [75] },
          ],
        },
        r: {
          a: 1,
          k: [
            { ...EASE_IN_OUT_1D, t: 0, s: [10] },
            { ...EASE_IN_OUT_1D, t: 60, s: [4] },
            { t: 120, s: [10] },
          ],
        },
        p: {
          a: 1,
          k: [
            { ...EASE_IN_OUT_3D, t: 0, s: [102, 78, 0] },
            { ...EASE_IN_OUT_3D, t: 60, s: [104, 66, 0] },
            { t: 120, s: [102, 78, 0] },
          ],
        },
        a: { a: 0, k: [0, 0, 0] },
        s: { a: 0, k: [100, 100, 100] },
      },
      ao: 0,
      shapes: [
        {
          ty: 'gr',
          nm: 'folio_right_group',
          it: [
            {
              ty: 'rc',
              d: 1,
              s: { a: 0, k: [40, 56] },
              p: { a: 0, k: [0, 0] },
              r: { a: 0, k: 7 },
              nm: 'rect_right',
            },
            {
              ty: 'fl',
              c: { a: 0, k: [0.369, 0.545, 1, 1] },
              o: { a: 0, k: 90 },
              r: 1,
              nm: 'fill_right',
            },
            {
              ty: 'tr',
              p: { a: 0, k: [0, 0] },
              a: { a: 0, k: [0, 0] },
              s: { a: 0, k: [100, 100] },
              r: { a: 0, k: 0 },
              o: { a: 0, k: 100 },
              sk: { a: 0, k: 0 },
              sa: { a: 0, k: 0 },
              nm: 'Transform',
            },
          ],
        },
      ],
      ip: 0,
      op: 120,
      st: 0,
      bm: 0,
    },
    // Center primary folio with crisp page lines
    {
      ddd: 0,
      ind: 4,
      ty: 4,
      nm: 'folio_center',
      sr: 1,
      ks: {
        o: { a: 0, k: 100 },
        r: { a: 0, k: 0 },
        p: {
          a: 1,
          k: [
            { ...EASE_IN_OUT_3D, t: 0, s: [80, 74, 0] },
            { ...EASE_IN_OUT_3D, t: 60, s: [80, 62, 0] },
            { t: 120, s: [80, 74, 0] },
          ],
        },
        a: { a: 0, k: [0, 0, 0] },
        s: {
          a: 1,
          k: [
            { ...EASE_IN_OUT_3D, t: 0, s: [100, 100, 100] },
            { ...EASE_IN_OUT_3D, t: 60, s: [106, 106, 100] },
            { t: 120, s: [100, 100, 100] },
          ],
        },
      },
      ao: 0,
      shapes: [
        {
          ty: 'gr',
          nm: 'folio_center_card',
          it: [
            {
              ty: 'rc',
              d: 1,
              s: { a: 0, k: [48, 64] },
              p: { a: 0, k: [0, 0] },
              r: { a: 0, k: 9 },
              nm: 'rect_center',
            },
            {
              ty: 'fl',
              c: { a: 0, k: [0.169, 0.392, 0.961, 1] },
              o: { a: 0, k: 100 },
              r: 1,
              nm: 'fill_center',
            },
            {
              ty: 'st',
              c: { a: 0, k: [1, 1, 1, 1] },
              o: { a: 0, k: 35 },
              w: { a: 0, k: 2 },
              lc: 2,
              lj: 2,
              nm: 'stroke_center',
            },
            {
              ty: 'tr',
              p: { a: 0, k: [0, 0] },
              a: { a: 0, k: [0, 0] },
              s: { a: 0, k: [100, 100] },
              r: { a: 0, k: 0 },
              o: { a: 0, k: 100 },
              sk: { a: 0, k: 0 },
              sa: { a: 0, k: 0 },
              nm: 'Transform',
            },
          ],
        },
        {
          ty: 'gr',
          nm: 'folio_lines',
          it: [
            {
              ty: 'rc',
              d: 1,
              s: { a: 0, k: [26, 4] },
              p: { a: 0, k: [0, -12] },
              r: { a: 0, k: 2 },
              nm: 'line_1',
            },
            {
              ty: 'rc',
              d: 1,
              s: { a: 0, k: [20, 4] },
              p: { a: 0, k: [-3, -2] },
              r: { a: 0, k: 2 },
              nm: 'line_2',
            },
            {
              ty: 'rc',
              d: 1,
              s: { a: 0, k: [24, 4] },
              p: { a: 0, k: [-1, 8] },
              r: { a: 0, k: 2 },
              nm: 'line_3',
            },
            {
              ty: 'fl',
              c: { a: 0, k: [1, 1, 1, 1] },
              o: { a: 0, k: 92 },
              r: 1,
              nm: 'lines_fill',
            },
            {
              ty: 'tr',
              p: { a: 0, k: [0, 0] },
              a: { a: 0, k: [0, 0] },
              s: { a: 0, k: [100, 100] },
              r: { a: 0, k: 0 },
              o: { a: 0, k: 100 },
              sk: { a: 0, k: 0 },
              sa: { a: 0, k: 0 },
              nm: 'Transform',
            },
          ],
        },
      ],
      ip: 0,
      op: 120,
      st: 0,
      bm: 0,
    },
    // Sweeping sync progress track
    {
      ddd: 0,
      ind: 5,
      ty: 4,
      nm: 'sync_track',
      sr: 1,
      ks: {
        o: { a: 0, k: 100 },
        r: { a: 0, k: 0 },
        p: { a: 0, k: [80, 124, 0] },
        a: { a: 0, k: [0, 0, 0] },
        s: { a: 0, k: [100, 100, 100] },
      },
      ao: 0,
      shapes: [
        {
          ty: 'gr',
          nm: 'track_bg',
          it: [
            {
              ty: 'rc',
              d: 1,
              s: { a: 0, k: [76, 6] },
              p: { a: 0, k: [0, 0] },
              r: { a: 0, k: 3 },
              nm: 'track_rect',
            },
            {
              ty: 'fl',
              c: { a: 0, k: [0.58, 0.639, 0.722, 1] },
              o: { a: 0, k: 28 },
              r: 1,
              nm: 'track_bg_fill',
            },
            {
              ty: 'tr',
              p: { a: 0, k: [0, 0] },
              a: { a: 0, k: [0, 0] },
              s: { a: 0, k: [100, 100] },
              r: { a: 0, k: 0 },
              o: { a: 0, k: 100 },
              sk: { a: 0, k: 0 },
              sa: { a: 0, k: 0 },
              nm: 'Transform',
            },
          ],
        },
        {
          ty: 'gr',
          nm: 'track_runner',
          it: [
            {
              ty: 'rc',
              d: 1,
              s: { a: 0, k: [30, 6] },
              p: {
                a: 1,
                k: [
                  { ...EASE_IN_OUT_2D, t: 0, s: [-22, 0] },
                  { ...EASE_IN_OUT_2D, t: 60, s: [22, 0] },
                  { t: 120, s: [-22, 0] },
                ],
              },
              r: { a: 0, k: 3 },
              nm: 'runner_rect',
            },
            {
              ty: 'fl',
              c: { a: 0, k: [0.169, 0.392, 0.961, 1] },
              o: { a: 0, k: 100 },
              r: 1,
              nm: 'runner_fill',
            },
            {
              ty: 'tr',
              p: { a: 0, k: [0, 0] },
              a: { a: 0, k: [0, 0] },
              s: { a: 0, k: [100, 100] },
              r: { a: 0, k: 0 },
              o: { a: 0, k: 100 },
              sk: { a: 0, k: 0 },
              sa: { a: 0, k: 0 },
              nm: 'Transform',
            },
          ],
        },
      ],
      ip: 0,
      op: 120,
      st: 0,
      bm: 0,
    },
  ],
};

/**
 * Translation filter application animation:
 * Source language tile & translated target tile smoothly exchanging positions
 * with an active cobalt filter scan ring.
 */
export const TRANSLATION_FILTER_LOTTIE: LottieJsonPayload = {
  v: '5.9.0',
  fr: 60,
  ip: 0,
  op: 120,
  w: 160,
  h: 160,
  nm: 'luma_translation_filter',
  ddd: 0,
  assets: [],
  markers: [],
  layers: [
    // Filter scan halo
    {
      ddd: 0,
      ind: 1,
      ty: 4,
      nm: 'filter_halo',
      sr: 1,
      ks: {
        o: {
          a: 1,
          k: [
            { ...EASE_IN_OUT_1D, t: 0, s: [18] },
            { ...EASE_IN_OUT_1D, t: 60, s: [34] },
            { t: 120, s: [18] },
          ],
        },
        r: {
          a: 1,
          k: [
            { ...EASE_IN_OUT_1D, t: 0, s: [0] },
            { t: 120, s: [180] },
          ],
        },
        p: { a: 0, k: [80, 80, 0] },
        a: { a: 0, k: [0, 0, 0] },
        s: { a: 0, k: [100, 100, 100] },
      },
      ao: 0,
      shapes: [
        {
          ty: 'gr',
          nm: 'halo_ring',
          it: [
            {
              ty: 'el',
              d: 1,
              s: { a: 0, k: [112, 112] },
              p: { a: 0, k: [0, 0] },
              nm: 'halo_circle',
            },
            {
              ty: 'st',
              c: { a: 0, k: [0.169, 0.392, 0.961, 1] },
              o: { a: 0, k: 100 },
              w: { a: 0, k: 3 },
              lc: 2,
              lj: 2,
              d: [
                { n: 'd', nm: 'dash', v: { a: 0, k: 16 } },
                { n: 'g', nm: 'gap', v: { a: 0, k: 10 } },
              ],
              nm: 'halo_stroke',
            },
            {
              ty: 'tr',
              p: { a: 0, k: [0, 0] },
              a: { a: 0, k: [0, 0] },
              s: { a: 0, k: [100, 100] },
              r: { a: 0, k: 0 },
              o: { a: 0, k: 100 },
              sk: { a: 0, k: 0 },
              sa: { a: 0, k: 0 },
              nm: 'Transform',
            },
          ],
        },
      ],
      ip: 0,
      op: 120,
      st: 0,
      bm: 0,
    },
    // Original text tile (slate) sliding right & back
    {
      ddd: 0,
      ind: 2,
      ty: 4,
      nm: 'source_tile',
      sr: 1,
      ks: {
        o: {
          a: 1,
          k: [
            { ...EASE_IN_OUT_1D, t: 0, s: [82] },
            { ...EASE_IN_OUT_1D, t: 60, s: [100] },
            { t: 120, s: [82] },
          ],
        },
        r: { a: 0, k: 0 },
        p: {
          a: 1,
          k: [
            { ...EASE_IN_OUT_3D, t: 0, s: [62, 66, 0] },
            { ...EASE_IN_OUT_3D, t: 60, s: [94, 66, 0] },
            { t: 120, s: [62, 66, 0] },
          ],
        },
        a: { a: 0, k: [0, 0, 0] },
        s: {
          a: 1,
          k: [
            { ...EASE_IN_OUT_3D, t: 0, s: [96, 96, 100] },
            { ...EASE_IN_OUT_3D, t: 60, s: [90, 90, 100] },
            { t: 120, s: [96, 96, 100] },
          ],
        },
      },
      ao: 0,
      shapes: [
        {
          ty: 'gr',
          nm: 'source_tile_card',
          it: [
            {
              ty: 'rc',
              d: 1,
              s: { a: 0, k: [52, 44] },
              p: { a: 0, k: [0, 0] },
              r: { a: 0, k: 10 },
              nm: 'source_rect',
            },
            {
              ty: 'fl',
              c: { a: 0, k: [0.58, 0.639, 0.722, 1] },
              o: { a: 0, k: 90 },
              r: 1,
              nm: 'source_fill',
            },
            {
              ty: 'tr',
              p: { a: 0, k: [0, 0] },
              a: { a: 0, k: [0, 0] },
              s: { a: 0, k: [100, 100] },
              r: { a: 0, k: 0 },
              o: { a: 0, k: 100 },
              sk: { a: 0, k: 0 },
              sa: { a: 0, k: 0 },
              nm: 'Transform',
            },
          ],
        },
        {
          ty: 'gr',
          nm: 'source_glyph_lines',
          it: [
            {
              ty: 'rc',
              d: 1,
              s: { a: 0, k: [26, 4] },
              p: { a: 0, k: [0, -6] },
              r: { a: 0, k: 2 },
              nm: 's_line1',
            },
            {
              ty: 'rc',
              d: 1,
              s: { a: 0, k: [18, 4] },
              p: { a: 0, k: [-4, 5] },
              r: { a: 0, k: 2 },
              nm: 's_line2',
            },
            {
              ty: 'fl',
              c: { a: 0, k: [1, 1, 1, 1] },
              o: { a: 0, k: 95 },
              r: 1,
              nm: 's_lines_fill',
            },
            {
              ty: 'tr',
              p: { a: 0, k: [0, 0] },
              a: { a: 0, k: [0, 0] },
              s: { a: 0, k: [100, 100] },
              r: { a: 0, k: 0 },
              o: { a: 0, k: 100 },
              sk: { a: 0, k: 0 },
              sa: { a: 0, k: 0 },
              nm: 'Transform',
            },
          ],
        },
      ],
      ip: 0,
      op: 120,
      st: 0,
      bm: 0,
    },
    // Translated target tile (cobalt) sliding left & highlighting
    {
      ddd: 0,
      ind: 3,
      ty: 4,
      nm: 'target_tile',
      sr: 1,
      ks: {
        o: { a: 0, k: 100 },
        r: { a: 0, k: 0 },
        p: {
          a: 1,
          k: [
            { ...EASE_IN_OUT_3D, t: 0, s: [98, 94, 0] },
            { ...EASE_IN_OUT_3D, t: 60, s: [66, 94, 0] },
            { t: 120, s: [98, 94, 0] },
          ],
        },
        a: { a: 0, k: [0, 0, 0] },
        s: {
          a: 1,
          k: [
            { ...EASE_IN_OUT_3D, t: 0, s: [100, 100, 100] },
            { ...EASE_IN_OUT_3D, t: 60, s: [108, 108, 100] },
            { t: 120, s: [100, 100, 100] },
          ],
        },
      },
      ao: 0,
      shapes: [
        {
          ty: 'gr',
          nm: 'target_tile_card',
          it: [
            {
              ty: 'rc',
              d: 1,
              s: { a: 0, k: [54, 46] },
              p: { a: 0, k: [0, 0] },
              r: { a: 0, k: 10 },
              nm: 'target_rect',
            },
            {
              ty: 'fl',
              c: { a: 0, k: [0.169, 0.392, 0.961, 1] },
              o: { a: 0, k: 100 },
              r: 1,
              nm: 'target_fill',
            },
            {
              ty: 'st',
              c: { a: 0, k: [1, 1, 1, 1] },
              o: { a: 0, k: 45 },
              w: { a: 0, k: 2 },
              lc: 2,
              lj: 2,
              nm: 'target_stroke',
            },
            {
              ty: 'tr',
              p: { a: 0, k: [0, 0] },
              a: { a: 0, k: [0, 0] },
              s: { a: 0, k: [100, 100] },
              r: { a: 0, k: 0 },
              o: { a: 0, k: 100 },
              sk: { a: 0, k: 0 },
              sa: { a: 0, k: 0 },
              nm: 'Transform',
            },
          ],
        },
        {
          ty: 'gr',
          nm: 'target_glyph_lines',
          it: [
            {
              ty: 'rc',
              d: 1,
              s: { a: 0, k: [28, 4] },
              p: { a: 0, k: [0, -7] },
              r: { a: 0, k: 2 },
              nm: 't_line1',
            },
            {
              ty: 'rc',
              d: 1,
              s: { a: 0, k: [22, 4] },
              p: { a: 0, k: [-3, 4] },
              r: { a: 0, k: 2 },
              nm: 't_line2',
            },
            {
              ty: 'fl',
              c: { a: 0, k: [1, 1, 1, 1] },
              o: { a: 0, k: 96 },
              r: 1,
              nm: 't_lines_fill',
            },
            {
              ty: 'tr',
              p: { a: 0, k: [0, 0] },
              a: { a: 0, k: [0, 0] },
              s: { a: 0, k: [100, 100] },
              r: { a: 0, k: 0 },
              o: { a: 0, k: 100 },
              sk: { a: 0, k: 0 },
              sa: { a: 0, k: 0 },
              nm: 'Transform',
            },
          ],
        },
      ],
      ip: 0,
      op: 120,
      st: 0,
      bm: 0,
    },
    // Active emerald indicator dot pulsing gently along the swap trajectory
    {
      ddd: 0,
      ind: 4,
      ty: 4,
      nm: 'filter_badge_dot',
      sr: 1,
      ks: {
        o: { a: 0, k: 100 },
        r: { a: 0, k: 0 },
        p: {
          a: 1,
          k: [
            { ...EASE_IN_OUT_3D, t: 0, s: [118, 46, 0] },
            { ...EASE_IN_OUT_3D, t: 60, s: [42, 114, 0] },
            { t: 120, s: [118, 46, 0] },
          ],
        },
        a: { a: 0, k: [0, 0, 0] },
        s: {
          a: 1,
          k: [
            { ...EASE_IN_OUT_3D, t: 0, s: [100, 100, 100] },
            { ...EASE_IN_OUT_3D, t: 60, s: [120, 120, 100] },
            { t: 120, s: [100, 100, 100] },
          ],
        },
      },
      ao: 0,
      shapes: [
        {
          ty: 'gr',
          nm: 'dot_group',
          it: [
            {
              ty: 'el',
              d: 1,
              s: { a: 0, k: [12, 12] },
              p: { a: 0, k: [0, 0] },
              nm: 'dot_el',
            },
            {
              ty: 'fl',
              c: { a: 0, k: [0.145, 0.478, 0.369, 1] },
              o: { a: 0, k: 100 },
              r: 1,
              nm: 'dot_fill',
            },
            {
              ty: 'tr',
              p: { a: 0, k: [0, 0] },
              a: { a: 0, k: [0, 0] },
              s: { a: 0, k: [100, 100] },
              r: { a: 0, k: 0 },
              o: { a: 0, k: 100 },
              sk: { a: 0, k: 0 },
              sa: { a: 0, k: 0 },
              nm: 'Transform',
            },
          ],
        },
      ],
      ip: 0,
      op: 120,
      st: 0,
      bm: 0,
    },
  ],
};

export const LOTTIE_PRESETS: Record<LumaLottiePreset, LottieJsonPayload> = {
  library_loading: LIBRARY_LOADING_LOTTIE,
  translation_filter: TRANSLATION_FILTER_LOTTIE,
};
