import type { JSX } from 'solid-js';
import { localePath, useLocale } from '~/lib/i18n';

interface Props {
  size?: number;
  class?: string;
}

/** Wordmark = exact takos.jp pixel mark + "Takos" text. */
export default function Wordmark(props: Props): JSX.Element {
  const locale = useLocale();
  const size = () => props.size ?? 24;
  return (
    <a href={localePath(locale())} class={`wordmark ${props.class ?? ''}`} aria-label='Takos home'>
      <img
        class='wordmark-mark'
        src='/logo.png'
        alt=''
        width={size()}
        height={size()}
        decoding='async'
      />
      <span class='wordmark-text'>Takos</span>
    </a>
  );
}
