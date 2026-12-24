import React from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import LanguageSwitcher from './LanguageSwitcher'

const { toggleLanguage } = vi.hoisted(() => ({
  toggleLanguage: vi.fn(),
}))

vi.mock('../i18n/hooks/useTranslation', () => ({
  useTranslation: () => ({
    currentLanguage: 'en-US',
    getSupportedLanguages: () => [
      { code: 'en', name: 'English', nativeName: 'English', rtl: false },
      { code: 'es', name: 'Spanish', nativeName: 'Español', rtl: false },
    ],
  }),
  useLanguageSwitcher: () => ({ toggleLanguage }),
  useRTL: () => ({ isRTL: false }),
}))

describe('LanguageSwitcher', () => {
  beforeEach(() => toggleLanguage.mockClear())

  it.each([true, false])(
    'identifies the active base language and selects another locale (compact: %s)',
    compact => {
      render(<LanguageSwitcher compact={compact} />)

      fireEvent.click(screen.getByRole('button', {
        name: compact ? /Choose language/ : /Language\s*English/,
      }))

      const englishCode = screen.getByText('EN')
      const spanishCode = screen.getByText('ES')
      const english = englishCode.closest('button')
      const spanish = spanishCode.closest('button')
      expect(english?.getAttribute('aria-pressed')).toBe('true')
      expect(english?.className).toContain('ring-studio-accent')
      expect(spanish?.getAttribute('aria-pressed')).toBe('false')
      expect(english).toBeTruthy()
      expect(spanish).toBeTruthy()

      fireEvent.click(spanish as HTMLButtonElement)
      expect(toggleLanguage).toHaveBeenCalledWith('es')
    },
  )
})
