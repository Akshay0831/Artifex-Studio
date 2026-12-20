import React from 'react'
import { SPACING_SCALES, useThemeConfig, type MaterialTheme } from '../core/ThemeConfigContext'
import { useTheme, type ThemeMode } from '../core/ThemeContext'
import { MaterialButton } from './common/MaterialButton'

export const ThemeCustomizationPanel: React.FC = () => {
  const { theme, setTheme } = useThemeConfig()
  const { theme: themeMode, setTheme: setThemeMode } = useTheme()

  const spacingOptions: { key: MaterialTheme['spacing']; label: string; description: string }[] = [
    { key: 'tight', label: 'Tight', description: 'Maximum space efficiency' },
    { key: 'normal', label: 'Normal', description: 'Balanced spacing' },
    { key: 'comfortable', label: 'Comfortable', description: 'Extra breathing room' },
    { key: 'spacious', label: 'Spacious', description: 'Lots of space' },
    { key: 'extra-spacious', label: 'Extra Spacious', description: 'Maximum spacing' }
  ]

  const densityOptions: { key: MaterialTheme['density']; label: string; description: string }[] = [
    { key: 'compact', label: 'Compact', description: 'More content, less space' },
    { key: 'normal', label: 'Normal', description: 'Balanced density' },
    { key: 'comfortable', label: 'Comfortable', description: 'More relaxed spacing' }
  ]

  const borderRadiusOptions: { key: MaterialTheme['borderRadius']; label: string; description: string }[] = [
    { key: 'minimal', label: 'Minimal', description: 'Sharp corners' },
    { key: 'normal', label: 'Normal', description: 'Standard rounding' },
    { key: 'rounded', label: 'Rounded', description: 'Softer corners' },
    { key: 'extra-rounded', label: 'Extra Rounded', description: 'Very soft corners' }
  ]

  const animationOptions: { key: MaterialTheme['animations']; label: string; description: string }[] = [
    { key: 'none', label: 'None', description: 'No animations' },
    { key: 'minimal', label: 'Minimal', description: 'Subtle animations' },
    { key: 'standard', label: 'Standard', description: 'Balanced animations' },
    { key: 'enhanced', label: 'Enhanced', description: 'Rich animations' }
  ]

  const accentColors: { key: MaterialTheme['accentColor']; name: string; color: string }[] = [
    { key: 'primary', name: 'Indigo', color: 'bg-indigo-500' },
    { key: 'secondary', name: 'Violet', color: 'bg-violet-500' },
    { key: 'accent', name: 'Blue', color: 'bg-blue-500' },
    { key: 'success', name: 'Green', color: 'bg-green-500' },
    { key: 'error', name: 'Red', color: 'bg-red-500' },
    { key: 'warning', name: 'Yellow', color: 'bg-yellow-500' }
  ]

  const themeModes: { key: ThemeMode; label: string; icon: string; description: string }[] = [
    { key: 'light', label: 'Light', icon: '☀️', description: 'Use the light color palette' },
    { key: 'dark', label: 'Dark', icon: '🌙', description: 'Use the dark color palette' },
    { key: 'auto', label: 'Auto', icon: '🌗', description: 'Follow your system color preference' }
  ]

  return (
    <div className="w-full min-w-0 space-y-5">
        {/* Theme Mode */}
        <section className="space-y-3">
          <h4 className="text-sm font-medium text-studio-text">Theme Mode</h4>
          <div className="flex flex-wrap gap-2">
            {themeModes.map((mode) => (
              <MaterialButton
                key={mode.key}
                title={mode.description}
                variant={themeMode === mode.key ? 'primary' : 'ghost'}
                size="sm"
                onClick={() => setThemeMode(mode.key)}
                className="flex items-center gap-2"
              >
                <span>{mode.icon}</span>
                {mode.label}
              </MaterialButton>
            ))}
          </div>
        </section>

        {/* Spacing Scale */}
        <section className="space-y-3">
          <h4 className="text-sm font-medium text-studio-text">Spacing Scale</h4>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {spacingOptions.map(option => {
              const scale = SPACING_SCALES[option.key]
              return (
                <MaterialButton
                  key={option.key}
                  title={option.description}
                  variant={theme.spacing === option.key ? 'primary' : 'outline'}
                  size="sm"
                  onClick={() => setTheme({ spacing: option.key })}
                  className="h-auto w-full p-3 text-left"
                >
                  <div className="w-full whitespace-normal text-left">
                    <div className="font-medium">{option.label}</div>
                    <div className="mt-1 text-xs text-studio-text-dim">{option.description}</div>
                    <div className="mt-2 grid grid-cols-[auto_1fr] items-center gap-x-2 gap-y-1">
                      <span className="text-[9px] text-studio-text-dim">SM</span>
                      <div className="flex items-center" style={{ gap: scale.sm }}>
                        <span className="h-2 w-2 rounded-sm bg-studio-accent" />
                        <span className="h-2 w-2 rounded-sm bg-studio-accent" />
                        <span className="h-2 w-2 rounded-sm bg-studio-accent" />
                      </div>
                      <span className="text-[9px] text-studio-text-dim">MD</span>
                      <div className="flex items-center" style={{ gap: scale.md }}>
                        <span className="h-2 w-2 rounded-sm bg-studio-accent" />
                        <span className="h-2 w-2 rounded-sm bg-studio-accent" />
                        <span className="h-2 w-2 rounded-sm bg-studio-accent" />
                      </div>
                    </div>
                  </div>
                </MaterialButton>
              )
            })}
          </div>
        </section>

        {/* Density */}
        <section className="space-y-3">
          <h4 className="text-sm font-medium text-studio-text">Component Density</h4>
          <div className="flex flex-wrap gap-2">
            {densityOptions.map((density) => (
              <MaterialButton
                key={density.key}
                title={density.description}
                variant={theme.density === density.key ? 'primary' : 'outline'}
                size="sm"
                onClick={() => setTheme({ density: density.key })}
              >
                {density.label}
              </MaterialButton>
            ))}
          </div>
        </section>

        {/* Border Radius */}
        <section className="space-y-3">
          <h4 className="text-sm font-medium text-studio-text">Corner Style</h4>
          <div className="flex gap-2 flex-wrap">
            {borderRadiusOptions.map((radius) => (
              <MaterialButton
                key={radius.key}
                title={radius.description}
                variant={theme.borderRadius === radius.key ? 'primary' : 'outline'}
                size="sm"
                onClick={() => setTheme({ borderRadius: radius.key })}
              >
                {radius.label}
              </MaterialButton>
            ))}
          </div>
        </section>

        {/* Accent Color */}
        <section className="space-y-3">
          <h4 className="text-sm font-medium text-studio-text">Accent Color</h4>
          <div className="flex gap-2 flex-wrap">
            {accentColors.map((color) => (
              <button
                key={color.key}
                type="button"
                title={color.name}
                aria-label={`Select ${color.name} accent color`}
                aria-pressed={theme.accentColor === color.key}
                onClick={() => setTheme({ accentColor: color.key })}
                className={`flex h-9 w-9 items-center justify-center rounded-full border border-studio-border bg-studio-panel transition-transform hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-studio-accent focus-visible:ring-offset-2 focus-visible:ring-offset-studio-panel ${
                  theme.accentColor === color.key ? 'ring-2 ring-studio-accent ring-offset-2 ring-offset-studio-panel' : ''
                }`}
              >
                <span className={`h-5 w-5 rounded-full ${color.color}`} aria-hidden="true" />
              </button>
            ))}
          </div>
        </section>

        {/* Animations */}
        <section className="space-y-3">
          <h4 className="text-sm font-medium text-studio-text">Animation Level</h4>
          <div className="flex gap-2 flex-wrap">
            {animationOptions.map((animation) => (
              <MaterialButton
                key={animation.key}
                title={animation.description}
                variant={theme.animations === animation.key ? 'primary' : 'outline'}
                size="sm"
                onClick={() => setTheme({ animations: animation.key })}
              >
                {animation.label}
              </MaterialButton>
            ))}
          </div>
        </section>
      <div className="flex items-center justify-between border-t border-studio-border pt-4">
        <MaterialButton
          variant="secondary"
          onClick={() => {
            setThemeMode('dark')
            setTheme({
              density: 'normal',
              spacing: 'normal',
              accentColor: 'primary',
              borderRadius: 'normal',
              animations: 'standard'
            })
          }}
        >
          Reset to Defaults
        </MaterialButton>
      </div>
    </div>
  )
}