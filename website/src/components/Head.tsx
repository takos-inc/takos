import { createSignal, For, type JSX } from 'solid-js';
import AppVisual from './AppVisual';
import RichText from './RichText';
import type { ScreenKind } from '~/content/site';
import { useCloudUrls } from '~/lib/cloud';
import { useT } from '~/lib/i18n';

/**
 * Asymmetric left-biased Workbench hero + interactive 4-view product stage.
 * Real 2x Wave-5 captures sit inside a single hairline frame with native Light/Dark switching.
 */
export default function Head(): JSX.Element {
  const t = useT();
  const cloud = useCloudUrls();
  const [activeView, setActiveView] = createSignal<ScreenKind>('chat');
  const tabRefs: (HTMLButtonElement | undefined)[] = [];

  const activeTab = () =>
    t().head.tabs.find((tab) => tab.key === activeView()) ?? t().head.tabs[0];

  const handleTabKeyDown = (e: KeyboardEvent, index: number) => {
    const tabs = t().head.tabs;
    let next = index;
    if (e.key === 'ArrowRight') next = (index + 1) % tabs.length;
    else if (e.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = tabs.length - 1;
    else return;

    e.preventDefault();
    setActiveView(tabs[next].key);
    tabRefs[next]?.focus({ preventScroll: true });
  };

  const titleLines = () => t().head.title.split('\n');

  return (
    <section class='hero'>
      <div class='container'>
        <div class='hero-top'>
          <div class='hero-lead'>
            <h1 class='hero-title'>
              <For each={titleLines()}>
                {(line, i) => (
                  <>
                    {i() > 0 && <br />}
                    {line}
                  </>
                )}
              </For>
            </h1>
          </div>

          <div class='hero-side'>
            <p class='hero-desc'>
              <RichText value={t().head.desc} />
            </p>
            <div class='hero-actions'>
              <a class='btn btn-primary' href={cloud().useTakos} rel='noopener'>
                {t().head.useTakos}
              </a>
              <a class='btn btn-secondary' href='https://docs.takos.jp/' rel='noopener'>
                {t().head.docs}
              </a>
              <a class='inline-link' href='https://github.com/takos-inc/takos' rel='noopener'>
                {t().head.github}
                <span aria-hidden='true'> ↗</span>
              </a>
            </div>
          </div>
        </div>

        <div class='workbench'>
          <div class='workbench-bar'>
            <div class='workbench-tabs' role='tablist' aria-label={t().head.tabsLabel}>
              <For each={t().head.tabs}>
                {(tab, i) => {
                  const selected = () => activeView() === tab.key;
                  return (
                    <button
                      ref={(el) => {
                        tabRefs[i()] = el;
                      }}
                      type='button'
                      role='tab'
                      id={`wb-tab-${tab.key}`}
                      aria-selected={selected()}
                      aria-controls='wb-panel'
                      tabIndex={selected() ? 0 : -1}
                      class={`workbench-tab${selected() ? ' is-active' : ''}`}
                      onClick={() => setActiveView(tab.key)}
                      onKeyDown={(e) => handleTabKeyDown(e, i())}
                    >
                      {tab.label}
                    </button>
                  );
                }}
              </For>
            </div>
            <p class='workbench-caption'>{activeTab().caption}</p>
          </div>

          <div
            id='wb-panel'
            role='tabpanel'
            aria-labelledby={`wb-tab-${activeView()}`}
            class='screen-frame screen-frame-hero'
          >
            <AppVisual kind={activeView()} hero={activeView() === 'chat'} />
          </div>
        </div>
      </div>
    </section>
  );
}
