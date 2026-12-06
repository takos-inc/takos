import type { JSX } from 'solid-js';
import type { ScreenKind } from '~/content/site';
import { useLocale, useT } from '~/lib/i18n';

/**
 * Renders a real 2x Wave-5 Takos Web UI capture (`1920x1200` WebP) with
 * native `<picture>` switching for device Light / Dark mode and active locale.
 * Zero JavaScript required for theme matching; single hairline frame only.
 */
export default function AppVisual(props: {
  kind: ScreenKind;
  hero?: boolean;
}): JSX.Element {
  const locale = useLocale();
  const t = useT();

  const lightSrc = () => `/screens/${props.kind}-${locale()}-light.webp`;
  const darkSrc = () => `/screens/${props.kind}-${locale()}-dark.webp`;

  return (
    <picture class='screen-picture'>
      <source media='(prefers-color-scheme: dark)' srcset={darkSrc()} type='image/webp' />
      <img
        class='screen-img'
        src={lightSrc()}
        alt={t().visuals[props.kind].alt}
        width={1920}
        height={1200}
        loading={props.hero ? 'eager' : 'lazy'}
        fetchpriority={props.hero ? 'high' : undefined}
        decoding={props.hero ? 'sync' : 'async'}
      />
    </picture>
  );
}
