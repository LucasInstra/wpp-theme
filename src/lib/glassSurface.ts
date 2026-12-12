import type { GlassOptics } from '@/components/liquid-glass/glass-layer'

// Tuned Liquid Glass surface presets using GlassCard's public props only.
// Lower tint lets WebGL2 refraction & backdrop bleed through; deep blue-black
// dark tint replaces flat #282828 grey; specular light + crisp white rim give
// the signature liquid glass edge.
export const GLASS_SURFACE_OPTICS: GlassOptics = {
  borderColor: '#ffffff',
  borderAlpha: 0.65,
  borderWidth: 0.9,
  outlineColor: '#000000',
  outlineAlpha: 0.08,
  outlineWidth: 0.4,
  frostMix: 0.86,
  frostEdge: 1.25,
  saturation: 1.65,
  refraction: 1.25,
  bendDepth: 0.72,
  bendCurve: 10,
  light: 0.5,
  dark: {
    tintColor: '#070c18',
    tint: 0.52,
    borderColor: '#ffffff',
    borderAlpha: 0.74,
    outlineColor: '#000000',
    outlineAlpha: 0.24,
  },
}

export const GLASS_CARD_PROPS = {
  tint: 0.62,
  blur: 11,
  optics: GLASS_SURFACE_OPTICS,
} as const

export const GLASS_POPOVER_PROPS = {
  tint: 0.54,
  blur: 9,
  optics: {
    ...GLASS_SURFACE_OPTICS,
    dark: {
      ...GLASS_SURFACE_OPTICS.dark,
      tint: 0.46,
    },
  },
} as const
