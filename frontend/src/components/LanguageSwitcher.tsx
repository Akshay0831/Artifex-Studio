import React, { useState } from 'react';
import { useTranslation, useLanguageSwitcher, useRTL } from '../i18n/hooks/useTranslation';
import { ChevronDown, Globe } from 'lucide-react';
import { Button } from './ui/Button';

interface LanguageSwitcherProps {
  className?: string;
  showLabel?: boolean;
  compact?: boolean;
}

const LanguageSwitcher: React.FC<LanguageSwitcherProps> = ({ 
  className = '', 
  showLabel = true, 
  compact = false 
}) => {
  const { currentLanguage, getSupportedLanguages } = useTranslation();
  const supportedLanguages = getSupportedLanguages();
  const { toggleLanguage } = useLanguageSwitcher();
  const { isRTL } = useRTL();
  const [isOpen, setIsOpen] = useState(false);

  const currentLangInfo = supportedLanguages.find((lang: any) => lang.code === currentLanguage) || supportedLanguages[0];

  const handleLanguageChange = (languageCode: string) => {
    toggleLanguage(languageCode);
    setIsOpen(false);
  };

  const getLanguageIndicator = (languageCode: string): string => {
    const flagMap: Record<string, string> = {
      es: '🇪🇸',
      fr: '🇫🇷',
      de: '🇩🇪',
      pt: '🇵🇹',
      zh: '🇨🇳',
      ja: '🇯🇵',
      ko: '🇰🇷',
      ru: '🇷🇺',
      ar: '🇸🇦',
      he: '🇮🇱',
      hi: '🇮🇳'
    };
    return languageCode === 'en' ? 'EN' : flagMap[languageCode] || '🌐';
  };

  if (compact) {
    return (
      <div className={`relative ${className}`}>
        <Button
          variant="ghost"
          size="icon"
          onClick={() => setIsOpen(!isOpen)}
          aria-label={`Choose language; current language ${currentLangInfo.name}`}
          title={`${currentLangInfo.name} (${currentLangInfo.nativeName})`}
          className="text-studio-text-dim hover:bg-studio-hover hover:text-studio-text"
          style={{ width: 36, height: 36, padding: 0, gap: 4 }}
        >
          <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center text-sm leading-none" aria-hidden="true">
            {getLanguageIndicator(currentLanguage)}
          </span>
          <ChevronDown className={`h-3 w-3 shrink-0 transition-transform ${isOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
        </Button>
        
        {isOpen && (
          <div className={`absolute z-50 mt-2 max-h-[calc(100vh-16rem)] w-52 overflow-y-auto overscroll-contain rounded-lg border border-studio-border bg-studio-panel text-studio-text shadow-lg ${
            isRTL ? 'right-0' : 'left-0'
          }`}>
            {supportedLanguages.map((lang) => (
              <button
                key={lang.code}
                onClick={() => handleLanguageChange(lang.code)}
                aria-pressed={currentLanguage === lang.code}
                className={`flex w-full items-center gap-3 px-3 py-2 text-start transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-studio-accent ${
                  currentLanguage === lang.code
                    ? 'bg-studio-panel-selected font-medium text-studio-text'
                    : 'text-studio-text hover:bg-studio-hover'
                }`}
              >
                <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center text-sm leading-none" aria-hidden="true">
                  {getLanguageIndicator(lang.code)}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="font-medium">{lang.name}</div>
                  <div className="text-sm text-studio-text-dim">{lang.nativeName}</div>
                </div>
                <span className="rounded border border-studio-border bg-studio-header px-1.5 py-0.5 text-[10px] font-semibold leading-none text-studio-text-dim">
                  {lang.code.toUpperCase()}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className={`relative ${className}`}>
      <Button
        variant="outline"
        onClick={() => setIsOpen(!isOpen)}
        className="flex items-center gap-2"
      >
        <Globe className="h-4 w-4" />
        {showLabel && <span>Language</span>}
        <span className="text-sm font-medium">
          {currentLangInfo.nativeName}
        </span>
        <ChevronDown className={`h-4 w-4 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
      </Button>
      
      {isOpen && (
        <div className={`absolute z-50 mt-2 w-64 overflow-hidden rounded-lg border border-studio-border bg-studio-panel text-studio-text shadow-lg ${
          isRTL ? 'right-0' : 'left-0'
        }`}>
          <div className="border-b border-studio-border bg-studio-header p-3">
            <h3 className="text-sm font-medium text-studio-text">Choose Language</h3>
            <p className="text-xs text-studio-text-dim">Select your preferred language</p>
          </div>
          
          <div className="max-h-60 overflow-y-auto">
            {supportedLanguages.map((lang: any) => (
              <button
                key={lang.code}
                onClick={() => handleLanguageChange(lang.code)}
                aria-pressed={currentLanguage === lang.code}
                className={`flex w-full items-center gap-3 px-4 py-3 text-start transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-studio-accent ${
                  currentLanguage === lang.code
                    ? 'bg-studio-panel-selected font-medium text-studio-text'
                    : 'text-studio-text hover:bg-studio-hover'
                }`}
              >
                <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center text-sm leading-none" aria-hidden="true">
                  {getLanguageIndicator(lang.code)}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="font-medium">{lang.name}</div>
                  <div className="text-sm text-studio-text-dim">{lang.nativeName}</div>
                  {lang.rtl && (
                    <div className="text-xs text-studio-accent">RTL Layout</div>
                  )}
                </div>
                <span className="rounded border border-studio-border bg-studio-header px-1.5 py-0.5 text-[10px] font-semibold leading-none text-studio-text-dim">
                  {lang.code.toUpperCase()}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

export default LanguageSwitcher;