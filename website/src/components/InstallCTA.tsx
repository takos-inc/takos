import { createSignal, For, type JSX, onCleanup } from 'solid-js';
import CodeBlock from './CodeBlock';
import RichText from './RichText';
import { useCloudUrls } from '~/lib/cloud';
import { useT } from '~/lib/i18n';
import { TAKOS_INSTALL_REF } from '~/lib/takos-release.generated';

const OPENTOFU_COMMANDS = [
  'git clone https://github.com/takos-inc/takos.git',
  'cd takos',
  'git fetch --tags origin',
  `git checkout --detach ${TAKOS_INSTALL_REF}`,
  `git rev-parse --verify ${TAKOS_INSTALL_REF}`,
  'bun install --frozen-lockfile',
  'bun run build:opentofu-worker-artifact',
  'install -d -m 700 "$HOME/.config/takos"',
  'cp deploy/opentofu/cloudflare/opentofu.tfvars.example "$HOME/.config/takos/takos.tfvars"',
  'chmod 600 "$HOME/.config/takos/takos.tfvars"',
  '# edit external tfvars before planning',
  'tofu -chdir=deploy/opentofu/cloudflare init -input=false',
  'tofu -chdir=deploy/opentofu/cloudflare plan -input=false -var-file="$HOME/.config/takos/takos.tfvars" -out="$HOME/.config/takos/takos.tfplan"',
  'tofu show "$HOME/.config/takos/takos.tfplan"',
  'tofu -chdir=deploy/opentofu/cloudflare apply "$HOME/.config/takos/takos.tfplan"',
].join('\n');

/** Asymmetric Start/Deploy section with hairline deployment modes and copyable OpenTofu commands. */
export default function InstallCTA(): JSX.Element {
  const t = useT();
  const cloud = useCloudUrls();
  const [copied, setCopied] = createSignal(false);
  let timer: ReturnType<typeof setTimeout> | undefined;

  onCleanup(() => {
    if (timer !== undefined) clearTimeout(timer);
  });

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(OPENTOFU_COMMANDS);
      setCopied(true);
      if (timer !== undefined) clearTimeout(timer);
      timer = setTimeout(() => setCopied(false), 2200);
    } catch {
      /* clipboard permission unavailable */
    }
  };

  return (
    <section id='install' class='install-band' aria-labelledby='install-title'>
      <div class='container'>
        <div class='install-grid'>
          <div class='install-intro'>
            <h2 id='install-title' class='band-title'>
              {t().install.title}
            </h2>
            <p class='install-lede'>
              <RichText value={t().install.lede} />
            </p>
            <div class='install-actions'>
              <a class='btn btn-primary' href={cloud().useTakos} rel='noopener'>
                {t().install.primaryCta}
              </a>
              <a class='btn btn-secondary' href={cloud().install} rel='noopener'>
                {t().install.secondaryCta}
              </a>
            </div>
          </div>

          <dl class='install-modes'>
            <For each={t().install.modes}>
              {(mode) => (
                <div class='install-mode-row'>
                  <div class='install-mode-head'>
                    <dt>{mode.title}</dt>
                    <span class='install-mode-code'>{mode.detail}</span>
                  </div>
                  <dd>{mode.body}</dd>
                </div>
              )}
            </For>
          </dl>
        </div>

        <details class='install-disclosure'>
          <summary>{t().install.showCommands}</summary>
          <div class='install-code-wrap'>
            <div class='install-code-bar'>
              <span class='install-code-label'>deploy/opentofu/cloudflare · {TAKOS_INSTALL_REF}</span>
              <button
                type='button'
                class='copy-btn'
                data-state={copied() ? 'copied' : undefined}
                onClick={handleCopy}
              >
                {copied() ? `✓ ${t().install.copied}` : t().install.copy}
              </button>
            </div>
            <CodeBlock terminal>
              <span class='k'>$</span> git clone https://github.com/takos-inc/takos.git{'\n'}
              <span class='k'>$</span> cd takos{'\n'}
              <span class='k'>$</span> git fetch --tags origin{'\n'}
              <span class='k'>$</span> git checkout --detach {TAKOS_INSTALL_REF}{'\n'}
              <span class='k'>$</span> git rev-parse --verify {TAKOS_INSTALL_REF}{'\n'}
              <span class='k'>$</span> bun install --frozen-lockfile{'\n'}
              <span class='k'>$</span> bun run build:opentofu-worker-artifact{'\n'}
              <span class='k'>$</span> install -d -m 700 "$HOME/.config/takos"{'\n'}
              <span class='k'>$</span> cp deploy/opentofu/cloudflare/opentofu.tfvars.example "$HOME/.config/takos/takos.tfvars"{'\n'}
              <span class='k'>$</span> chmod 600 "$HOME/.config/takos/takos.tfvars"{'\n'}
              <span class='k'>$</span> <span class='c'># edit external tfvars before planning</span>{'\n'}
              <span class='k'>$</span> tofu -chdir=deploy/opentofu/cloudflare init -input=false{'\n'}
              <span class='k'>$</span> tofu -chdir=deploy/opentofu/cloudflare plan -input=false \{'\n'}
              {'    '}-var-file="$HOME/.config/takos/takos.tfvars" \{'\n'}
              {'    '}-out="$HOME/.config/takos/takos.tfplan"{'\n'}
              <span class='k'>$</span> tofu show "$HOME/.config/takos/takos.tfplan"{'\n'}
              <span class='k'>$</span> tofu -chdir=deploy/opentofu/cloudflare apply "$HOME/.config/takos/takos.tfplan"
            </CodeBlock>
          </div>
        </details>
      </div>
    </section>
  );
}
