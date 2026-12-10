import { For, type JSX } from 'solid-js';
import Wordmark from './brand/Wordmark';
import { useCloudUrls } from '~/lib/cloud';
import { useT } from '~/lib/i18n';

/** N5 Floating pill navigation — content-sized, detached from viewport top, zero theme/locale toggles. */
export default function Nav(): JSX.Element {
  const t = useT();
  const cloud = useCloudUrls();

  const links = () => [
    { href: '#workspace', label: t().nav.workspace, external: false },
    { href: '#connections', label: t().nav.connections, external: false },
    { href: '#install', label: t().nav.install, external: false },
    { href: 'https://docs.takos.jp/', label: t().nav.docs, external: true },
  ];

  return (
    <header class='nav-wrap'>
      <div class='nav-pill'>
        <Wordmark size={22} />

        <nav class='nav-links' aria-label='Primary'>
          <For each={links()}>
            {(l) => (
              <a href={l.href} rel={l.external ? 'noopener' : undefined}>
                {l.label}
              </a>
            )}
          </For>
        </nav>

        <div class='nav-actions'>
          <a class='nav-cta' href={cloud().useTakos} rel='noopener'>
            {t().head.useTakos}
          </a>

          <details class='nav-menu'>
            <summary class='nav-menu-btn' aria-label={t().nav.openMenu}>
              <svg
                width='16'
                height='16'
                viewBox='0 0 24 24'
                fill='none'
                stroke='currentColor'
                stroke-width='2'
                stroke-linecap='round'
                aria-hidden='true'
              >
                <path d='M4 7h16M4 12h16M4 17h16' />
              </svg>
            </summary>
            <nav class='nav-menu-panel' aria-label='Mobile'>
              <For each={links()}>
                {(l) => (
                  <a href={l.href} rel={l.external ? 'noopener' : undefined}>
                    {l.label}
                  </a>
                )}
              </For>
              <a href='https://github.com/takos-inc/takos' rel='noopener'>
                GitHub
              </a>
            </nav>
          </details>
        </div>
      </div>
    </header>
  );
}
