import { For, type JSX } from 'solid-js';
import { useT } from '~/lib/i18n';

/** F3 Tabular spec sheet inside a warm surface band — zero icon cards, pure typographic hierarchy. */
export default function Data(): JSX.Element {
  const t = useT();

  return (
    <section id='ownership' class='ownership-band' aria-labelledby='ownership-title'>
      <div class='container'>
        <header class='band-head'>
          <h2 id='ownership-title' class='band-title'>
            {t().ownership.title}
          </h2>
          <p class='band-lede'>{t().ownership.lede}</p>
        </header>

        <dl class='spec-sheet'>
          <For each={t().ownership.rows}>
            {(row) => (
              <div class='spec-row'>
                <dt class='spec-label'>{row.label}</dt>
                <dd class='spec-body'>{row.body}</dd>
                <dd class='spec-anchor'>{row.anchor}</dd>
              </div>
            )}
          </For>
        </dl>
      </div>
    </section>
  );
}
