import { Link, Meta, Title } from '@solidjs/meta';
import type { JSX } from 'solid-js';
import { localeUrl, useLocale, useT } from '~/lib/i18n';

const OG_IMAGE = 'https://takos.jp/brand/og.png';

/**
 * Per-locale document metadata: title, description, Open Graph, Twitter card,
 * canonical, hreflang alternates, and light/dark theme-color.
 */
export default function Seo(): JSX.Element {
  const locale = useLocale();
  const t = useT();
  const isJa = () => locale() === 'ja';

  return (
    <>
      <Title>{t().meta.title}</Title>
      <Meta name='description' content={t().meta.description} />
      <Link rel='canonical' href={localeUrl(locale())} />
      <Link rel='alternate' hreflang='ja' href={localeUrl('ja')} />
      <Link rel='alternate' hreflang='en' href={localeUrl('en')} />
      <Link rel='alternate' hreflang='x-default' href={localeUrl('ja')} />

      <Meta property='og:title' content={t().meta.ogTitle} />
      <Meta property='og:description' content={t().meta.ogDescription} />
      <Meta property='og:url' content={localeUrl(locale())} />
      <Meta property='og:type' content='website' />
      <Meta property='og:site_name' content='Takos' />
      <Meta property='og:locale' content={isJa() ? 'ja_JP' : 'en_US'} />
      <Meta property='og:locale:alternate' content={isJa() ? 'en_US' : 'ja_JP'} />
      <Meta property='og:image' content={OG_IMAGE} />
      <Meta property='og:image:alt' content='Takos' />

      <Meta name='twitter:card' content='summary_large_image' />
      <Meta name='twitter:title' content={t().meta.ogTitle} />
      <Meta name='twitter:description' content={t().meta.ogDescription} />
      <Meta name='twitter:image' content={OG_IMAGE} />

      <Meta name='theme-color' media='(prefers-color-scheme: light)' content='#f8f7f5' />
      <Meta name='theme-color' media='(prefers-color-scheme: dark)' content='#181716' />
    </>
  );
}
