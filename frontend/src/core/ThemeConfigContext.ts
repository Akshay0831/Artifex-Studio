import { createContext, useContext } from 'react'

// Theme configuration types
export interface MaterialTheme {
  density: 'compact' | 'normal' | 'comfortable'
  spacing: 'tight' | 'normal' | 'comfortable' | 'spacious' | 'extra-spacious'
  accentColor: 'primary' | 'secondary' | 'accent' | 'success' | 'error' | 'warning'
  borderRadius: 'minimal' | 'normal' | 'rounded' | 'extra-rounded'
  animations: 'none' | 'minimal' | 'standard' | 'enhanced'
}

interface ThemeConfigContextType {
  theme: MaterialTheme
  setTheme: (theme: Partial<MaterialTheme>) => void
  globalSpacingScale: {
    xs: string
    sm: string
    md: string
    lg: string
    xl: string
    xl2: string
    xl3: string
  }
}

// Default theme configuration
export const DEFAULT_THEME: MaterialTheme = {
  density: 'normal',
  spacing: 'normal',
  accentColor: 'primary',
  borderRadius: 'normal',
  animations: 'standard'
}

export const SPACING_MULTIPLIERS: Record<MaterialTheme['spacing'], number> = {
  tight: 0.75,
  normal: 1,
  comfortable: 1.25,
  spacious: 1.5,
  'extra-spacious': 1.75,
}

export const ThemeConfigContext = createContext<ThemeConfigContextType | undefined>(undefined)

function isOption<T extends string>(value: unknown, options: readonly T[]): value is T {
  return typeof value === 'string' && options.some(option => option === value)
}

function pickOption<T extends string>(value: unknown, options: readonly T[], fallback: T): T {
  return isOption(value, options) ? value : fallback
}

export function loadSavedTheme(): MaterialTheme {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem('material-theme') || 'null')
    if (typeof saved !== 'object' || saved === null) return DEFAULT_THEME
    const values = saved as Record<string, unknown>
    return {
      density: pickOption(values.density, ['compact', 'normal', 'comfortable'], DEFAULT_THEME.density),
      spacing: pickOption(values.spacing, ['tight', 'normal', 'comfortable', 'spacious', 'extra-spacious'], DEFAULT_THEME.spacing),
      accentColor: pickOption(values.accentColor, ['primary', 'secondary', 'accent', 'success', 'error', 'warning'], DEFAULT_THEME.accentColor),
      borderRadius: pickOption(values.borderRadius, ['minimal', 'normal', 'rounded', 'extra-rounded'], DEFAULT_THEME.borderRadius),
      animations: pickOption(values.animations, ['none', 'minimal', 'standard', 'enhanced'], DEFAULT_THEME.animations),
    }
  } catch {
    return DEFAULT_THEME
  }
}

const BASE_SPACING_SCALE = {
  xs: 0.25,
  sm: 0.5,
  md: 1,
  lg: 1.5,
  xl: 2,
  xl2: 2.5,
  xl3: 3,
} as const

type SpacingScale = { [Key in keyof typeof BASE_SPACING_SCALE]: string }

function createSpacingScale(multiplier: number): SpacingScale {
  return {
    xs: `${BASE_SPACING_SCALE.xs * multiplier}rem`,
    sm: `${BASE_SPACING_SCALE.sm * multiplier}rem`,
    md: `${BASE_SPACING_SCALE.md * multiplier}rem`,
    lg: `${BASE_SPACING_SCALE.lg * multiplier}rem`,
    xl: `${BASE_SPACING_SCALE.xl * multiplier}rem`,
    xl2: `${BASE_SPACING_SCALE.xl2 * multiplier}rem`,
    xl3: `${BASE_SPACING_SCALE.xl3 * multiplier}rem`,
  }
}

export const SPACING_SCALES: Record<MaterialTheme['spacing'], SpacingScale> = {
  tight: createSpacingScale(SPACING_MULTIPLIERS.tight),
  normal: createSpacingScale(SPACING_MULTIPLIERS.normal),
  comfortable: createSpacingScale(SPACING_MULTIPLIERS.comfortable),
  spacious: createSpacingScale(SPACING_MULTIPLIERS.spacious),
  'extra-spacious': createSpacingScale(SPACING_MULTIPLIERS['extra-spacious']),
}

// Corner radius mappings
export const BORDER_RADIUS = {
  minimal: {
    xs: '2px',
    sm: '4px',
    md: '4px',
    lg: '4px',
    xl: '6px',
    '2xl': '8px',
    '3xl': '10px',
  },
  normal: {
    xs: '4px',
    sm: '6px',
    md: '8px',
    lg: '12px',
    xl: '16px',
    '2xl': '20px',
    '3xl': '24px',
  },
  rounded: {
    xs: '6px',
    sm: '8px',
    md: '12px',
    lg: '16px',
    xl: '20px',
    '2xl': '24px',
    '3xl': '28px',
  },
  'extra-rounded': {
    xs: '8px',
    sm: '12px',
    md: '16px',
    lg: '20px',
    xl: '24px',
    '2xl': '28px',
    '3xl': '32px',
  }
}

export const ACCENT_VARIABLES: Record<MaterialTheme['accentColor'], string> = {
  primary: '--studio-primary',
  secondary: '--studio-secondary',
  accent: '--studio-accent-default',
  success: '--studio-success',
  error: '--studio-error',
  warning: '--studio-warning',
}

export function useThemeConfig() {
  const context = useContext(ThemeConfigContext)
  if (!context) {
    throw new Error('useThemeConfig must be used within a ThemeConfigProvider')
  }
  return context
}

// Custom hooks for specific theme properties
export function useSpacing() {
  const { globalSpacingScale } = useThemeConfig()
  return globalSpacingScale
}

export function useDensity() {
  const { theme } = useThemeConfig()
  return {
    scale: {
      compact: 0.8,
      normal: 1,
      comfortable: 1.2
    }[theme.density],
    className: `density-${theme.density}`
  }
}

export function useAnimations() {
  const { theme } = useThemeConfig()
  const animationClasses = {
    none: '',
    minimal: 'animate-fade-in',
    standard: 'animate-material-in',
    enhanced: 'animate-material-in animate-ripple'
  }
  return animationClasses[theme.animations]
}