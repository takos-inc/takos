import { type Accessor, createContext, createSignal, type JSX, onMount, useContext } from 'solid-js';
import { type Locale, SITE, type Strings } from '~/content/site';

const defaultLocale: Accessor<Locale> = () => 'ja';
const LocaleContext = createContext<Accessor<Locale>>(defaultLocale);

/**
 * Selects the preferred supported locale from browser settings:
 * first matching `ja` or `en` wins; otherwise falls back to `en`.
 */
export function detectBrowserLocale(
  languages?: readonly string[] | null,
  fallbackLanguage?: string | null,
): Locale {
  const list =
    languages && languages.length > 0
      ? languages
      : fallbackLanguage
        ? [fallbackLanguage]
        : [];
  for (const entry of list) {
    const tag = String(entry || '').toLowerCase();
    if (tag === 'ja' || tag.startsWith('ja-')) return 'ja';
    if (tag === 'en' || tag.startsWith('en-')) return 'en';
  }
  return 'en';
}

/**
 * Provides the active locale to the tree.
 * - Static prerender emits `props.locale` (`/` -> ja, `/en/` -> en) so major
 *   copy and CTAs remain readable without JS and hydrate without mismatch.
 * - On `/`, `autoDetect` updates the active locale after mount according to
 *   browser language settings (`ja` / `en`, defaulting to `en`).
 * - Explicit `/en/` leaves `autoDetect` off so English is always preserved.
 */
export function LocaleProvider(props: {
  locale: Locale;
  autoDetect?: boolean;
  children: JSX.Element;
}): JSX.Element {
  const [locale, setLocale] = createSignal<Locale>(props.locale);

  onMount(() => {
    if (!props.autoDetect || typeof navigator === 'undefined') return;
    const detected = detectBrowserLocale(navigator.languages, navigator.language);
    setLocale(detected);
    document.documentElement.setAttribute('lang', detected);
  });

  return <LocaleContext.Provider value={locale}>{props.children}</LocaleContext.Provider>;
}

export function useLocale(): Accessor<Locale> {
  return useContext(LocaleContext);
}

/** Reactive accessor for the active locale's full string dictionary. */
export function useT(): Accessor<Strings> {
  const locale = useLocale();
  return () => SITE[locale()];
}

/** URL path that renders the given locale. */
export function localePath(l: Locale): string {
  return l === 'ja' ? '/' : '/en/';
}

/** Absolute canonical URL for a locale (used for hreflang / og:url). */
export function localeUrl(l: Locale): string {
  return l === 'ja' ? 'https://takos.jp/' : 'https://takos.jp/en/';
}
