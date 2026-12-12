import type { GlassOptics } from '@/components/liquid-glass/glass-layer'

// Tuned Liquid Glass surface presets using GlassCard's public props only.
// Matches GlassDialog's razor-thin rim, clean frosted edge, and deep dark tint
// so cards refract the page behind them without a thick side halo.
export const GLASS_SURFACE_OPTICS: GlassOptics = {
  borderColor: '#000000',
  borderAlpha: 0.08,
  borderWidth: 0.35,
  outlineColor: '#000000',
  outlineAlpha: 0.06,
  outlineWidth: 0.2,
  frostMix: 0.88,
  frostEdge: 1.15,
  saturation: 1.6,
  refraction: 1.15,
  bendDepth: 0.7,
  bendCurve: 12,
  light: 0,
  dark: {
    tintColor: '#050811',
    tint: 0.56,
    borderColor: '#ffffff',
    borderAlpha: 0.78,
    outlineColor: '#000000',
    outlineAlpha: 0.2,
  },
}

export const GLASS_CARD_PROPS = {
  tint: 0.6,
  blur: 10.5,
  optics: GLASS_SURFACE_OPTICS,
} as const

export const GLASS_POPOVER_PROPS = {
  tint: 0.54,
  blur: 9,
  optics: {
    ...GLASS_SURFACE_OPTICS,
    dark: {
      ...GLASS_SURFACE_OPTICS.dark,
      tint: 0.48,
    },
  },
} as const
