import { For, type JSX } from 'solid-js';
import AppVisual from './AppVisual';
import { useT } from '~/lib/i18n';

/**
 * Alternating asymmetric Workbench walkthrough showing full-size real Wave-5 captures
 * for Files, MCP Connections, and Workspace Memory.
 */
export default function Stations(): JSX.Element {
  const t = useT();

  return (
    <section class='walkthrough' aria-label={t().nav.workspace}>
      <div class='container'>
        <For each={t().walkthrough}>
          {(chapter, i) => (
            <article
              id={chapter.id}
              class={`chapter${i() % 2 === 1 ? ' chapter-reverse' : ''}`}
              aria-labelledby={`chapter-title-${chapter.id}`}
            >
              <div class='chapter-copy'>
                <h2 id={`chapter-title-${chapter.id}`} class='chapter-title'>
                  <For each={chapter.title.split('\n')}>
                    {(line, idx) => (
                      <>
                        {idx() > 0 && <br />}
                        {line}
                      </>
                    )}
                  </For>
                </h2>
                <p class='chapter-body'>{chapter.body}</p>
                <dl class='chapter-specs'>
                  <For each={chapter.specs}>
                    {(spec) => (
                      <div class='chapter-spec-row'>
                        <dt>{spec.label}</dt>
                        <dd>{spec.value}</dd>
                      </div>
                    )}
                  </For>
                </dl>
              </div>

              <figure class='screen-frame chapter-visual'>
                <AppVisual kind={chapter.key} />
              </figure>
            </article>
          )}
        </For>
      </div>
    </section>
  );
}
