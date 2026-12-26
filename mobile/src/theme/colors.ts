/**
 * niviGate Daily-App Design Tokens
 * Deep Teal (#0D9488 / #0F766E) + Midnight Slate (#0F172A)
 * Zero yellow — crisp WCAG AA contrast for sunlight campus visibility.
 */
export const Colors = {
  bg: "#F4F7F7",
  surface: "#FFFFFF",
  surfaceAlt: "#EBF2F2",
  border: "#D8E2E2",

  brand: "#0D9488",       // Deep Teal primary accent
  brandDark: "#0F766E",   // WCAG AA button fill for white text
  brandDeep: "#115E59",   // Pressed/hover state
  brandTint: "#F0FDFA",   // Subtle mint card tint
  brandInk: "#FFFFFF",

  slate: "#0F172A",       // Midnight Slate primary ink & headers
  slateSoft: "#1E293B",
  muted: "#475569",
  subtle: "#64748B",

  emerald: "#059669",
  emeraldBg: "#ECFDF5",
  danger: "#DC2626",
  dangerBg: "#FEF2F2",
  warn: "#B45309",
  warnBg: "#FFFBEB",
  blue: "#1D4ED8",
  blueBg: "#EFF6FF",
} as const;

export const Radii = {
  sm: 8,
  md: 12,
  lg: 16,
  pill: 999,
} as const;

export const Spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
} as const;
