import { For, type JSX } from 'solid-js';
import { useCloudUrls } from '~/lib/cloud';
import { localePath, useLocale, useT } from '~/lib/i18n';

/** Ft5 Statement footer — calm closing line, exact brand mark, quiet links, zero toggles. */
export default function Footer(): JSX.Element {
  const locale = useLocale();
  const t = useT();
  const cloud = useCloudUrls();

  const hrefFor = (link: { href: string; cloud?: boolean }) =>
    link.cloud ? cloud().home : link.href;

  return (
    <footer class='foot-stmt'>
      <div class='container'>
        <p class='foot-stmt-line'>{t().footer.statement}</p>

        <div class='foot-stmt-meta'>
          <div class='footer-brand'>
            <img
              class='footer-mark'
              src='/logo.png'
              alt=''
              width='24'
              height='24'
              decoding='async'
            />
            <a href={localePath(locale())} class='footer-word'>
              Takos
            </a>
            <span class='footer-copy'>{t().footer.copyright}</span>
          </div>

          <nav class='footer-nav' aria-label='Footer'>
            <For each={t().footer.links}>
              {(l) => (
                <a href={hrefFor(l)} rel={l.external ? 'external' : 'noopener'}>
                  {l.label}
                </a>
              )}
            </For>
          </nav>
        </div>
      </div>
    </footer>
  );
}
