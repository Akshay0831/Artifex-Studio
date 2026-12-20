import i18n from 'i18next';
import LanguageDetector from 'i18next-browser-languagedetector';
import { initReactI18next } from 'react-i18next';
import ar from './locales/ar.json';
import de from './locales/de.json';
import en from './locales/en.json';
import es from './locales/es.json';
import fr from './locales/fr.json';
import he from './locales/he.json';
import hi from './locales/hi.json';
import ja from './locales/ja.json';
import ko from './locales/ko.json';
import pt from './locales/pt.json';
import ru from './locales/ru.json';
import zh from './locales/zh.json';
import type { StudioExtension } from '../core/extensions/registry';

// Define supported languages
const supportedLanguagesList = [
  { code: 'en', name: 'English', nativeName: 'English', rtl: false },
  { code: 'es', name: 'Spanish', nativeName: 'Español', rtl: false },
  { code: 'fr', name: 'French', nativeName: 'Français', rtl: false },
  { code: 'de', name: 'German', nativeName: 'Deutsch', rtl: false },
  { code: 'pt', name: 'Portuguese', nativeName: 'Português', rtl: false },
  { code: 'zh', name: 'Chinese', nativeName: '中文', rtl: false },
  { code: 'ja', name: 'Japanese', nativeName: '日本語', rtl: false },
  { code: 'ko', name: 'Korean', nativeName: '한국어', rtl: false },
  { code: 'ru', name: 'Russian', nativeName: 'Русский', rtl: false },
  { code: 'ar', name: 'Arabic', nativeName: 'العربية', rtl: true },
  { code: 'he', name: 'Hebrew', nativeName: 'עברית', rtl: true },
  { code: 'hi', name: 'Hindi', nativeName: 'हिन्दी', rtl: false }
] as const;

// Default language
const DEFAULT_LANGUAGE = 'en';

type SupportedLanguageCode = (typeof supportedLanguagesList)[number]['code'];
type PartialLocale<T> = T extends string
  ? string
  : { [Key in keyof T]?: PartialLocale<T[Key]> };

const resources = {
  ar: { translation: ar },
  de: { translation: de },
  en: { translation: en },
  es: { translation: es },
  fr: { translation: fr },
  he: { translation: he },
  hi: { translation: hi },
  ja: { translation: ja },
  ko: { translation: ko },
  pt: { translation: pt },
  ru: { translation: ru },
  zh: { translation: zh },
} satisfies Record<SupportedLanguageCode, { translation: PartialLocale<typeof en> }>;

i18n
  .use(LanguageDetector)
  .use(initReactI18next)
  .init({
    fallbackLng: DEFAULT_LANGUAGE,
    supportedLngs: supportedLanguagesList.map(language => language.code),
    load: 'languageOnly',
    resources,
    
    // Debug mode (disable in production)
    debug: process.env.NODE_ENV === 'development',
    
    // Options for language detection
    detection: {
      order: ['localStorage', 'navigator', 'htmlTag'],
      caches: ['localStorage'],
      lookupLocalStorage: 'studio-language'
    },
    
    // Key separator
    keySeparator: '.',
    
    // Interpolation
    interpolation: {
      escapeValue: false // React already escapes by default
    }
  });

export default i18n;

export { DEFAULT_LANGUAGE, supportedLanguagesList as supportedLanguages };

export function registerExtensionTranslations(extensions: readonly StudioExtension[]) {
  const languageCodes: ReadonlySet<string> = new Set(
    supportedLanguagesList.map(language => language.code),
  );

  for (const extension of extensions) {
    const localization = extension.localization;
    if (!localization) continue;

    for (const [language, resource] of Object.entries(localization.resources)) {
      if (!languageCodes.has(language)) {
        throw new Error(`Extension '${extension.id}' provides unsupported locale '${language}'.`);
      }
      i18n.addResourceBundle(language, localization.namespace, resource, true, true);
    }
  }
}