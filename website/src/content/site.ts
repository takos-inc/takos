/**
 * Bilingual content dictionary for takos.jp.
 *
 * Grounded directly in takos/README.md and docs/architecture/index.md:
 * - Plain, concrete Japanese & English for real users.
 * - Zero marketing clichés, zero invented metrics, zero outdated ActivityPub claims.
 * - Matches the real Wave-5 Takos Web UI (Chat, Files, MCP Connections, Memory).
 */

export type Locale = 'ja' | 'en';
export const LOCALES: readonly Locale[] = ['ja', 'en'];

export interface Seg {
  readonly t: string;
  readonly code?: boolean;
  readonly em?: boolean;
}
export type Rich = readonly Seg[];

export type ScreenKind = 'chat' | 'files' | 'connections' | 'memory';

export interface WorkbenchTab {
  readonly key: ScreenKind;
  readonly label: string;
  readonly caption: string;
}

export interface WalkthroughChapter {
  readonly id: string;
  readonly key: ScreenKind;
  readonly title: string;
  readonly body: string;
  readonly specs: readonly {
    readonly label: string;
    readonly value: string;
  }[];
}

export interface SpecRow {
  readonly label: string;
  readonly body: string;
  readonly anchor: string;
}

export interface InstallMode {
  readonly kind: 'use' | 'local' | 'self';
  readonly title: string;
  readonly detail: string;
  readonly body: string;
}

export interface Strings {
  readonly htmlLang: string;
  readonly meta: {
    readonly title: string;
    readonly description: string;
    readonly ogTitle: string;
    readonly ogDescription: string;
  };
  readonly nav: {
    readonly workspace: string;
    readonly connections: string;
    readonly install: string;
    readonly docs: string;
    readonly openMenu: string;
  };
  readonly head: {
    readonly title: string;
    readonly desc: Rich;
    readonly useTakos: string;
    readonly docs: string;
    readonly github: string;
    readonly tabsLabel: string;
    readonly tabs: readonly WorkbenchTab[];
  };
  readonly walkthrough: readonly WalkthroughChapter[];
  readonly ownership: {
    readonly title: string;
    readonly lede: string;
    readonly rows: readonly SpecRow[];
  };
  readonly install: {
    readonly title: string;
    readonly lede: Rich;
    readonly primaryCta: string;
    readonly secondaryCta: string;
    readonly showCommands: string;
    readonly copy: string;
    readonly copied: string;
    readonly modes: readonly InstallMode[];
  };
  readonly visuals: Record<ScreenKind, { readonly alt: string }>;
  readonly footer: {
    readonly statement: string;
    readonly copyright: string;
    readonly links: readonly {
      readonly label: string;
      readonly href: string;
      readonly external?: boolean;
      readonly cloud?: boolean;
    }[];
  };
}

const ja: Strings = {
  htmlLang: 'ja',
  meta: {
    title: 'Takos — 会話で終わらない、AI ワークスペース',
    description:
      'チャットからエージェントがツールを実行し、仕様書やコードをワークスペースのファイル・メモリへ残せるオープンソースの作業環境。',
    ogTitle: 'Takos',
    ogDescription:
      'チャットからエージェントがツールを実行し、仕様書やコードをワークスペースのファイル・メモリへ残せるオープンソースの作業環境。',
  },
  nav: {
    workspace: '機能',
    connections: '接続',
    install: '始める',
    docs: 'ドキュメント',
    openMenu: 'メニューを開く',
  },
  head: {
    title: '会話で終わらない、\nAI ワークスペース。',
    desc: [
      {
        t: 'チャットで頼むと、エージェントがツールを実行して仕様書やコードをファイルへ残します。メモリや外部 MCP 接続もプロジェクトごとに管理できます。',
      },
    ],
    useTakos: '使ってみる',
    docs: 'ドキュメント',
    github: 'GitHub',
    tabsLabel: 'ワークスペースの画面を切り替え',
    tabs: [
      {
        key: 'chat',
        label: 'チャット',
        caption: 'ツール実行と保存先が、スレッドにそのまま残ります。',
      },
      {
        key: 'files',
        label: 'ファイル',
        caption: '生成した文書や設定は、ストレージからそのまま開けます。',
      },
      {
        key: 'connections',
        label: 'MCP 接続',
        caption: '必要な MCP サーバーだけを後から接続できます。',
      },
      {
        key: 'memory',
        label: 'メモリ',
        caption: '規約や設計判断を記録し、次のスレッドへ引き継ぎます。',
      },
    ],
  },
  walkthrough: [
    {
      id: 'workspace',
      key: 'files',
      title: '成果物は、チャットの\n外へちゃんと残る。',
      body: 'エージェントがまとめた仕様書やリリースノートは、タイムラインに流れて消えません。ワークスペースのストレージに実ファイルとして保存され、フォルダ整理やブラウザ上の編集をそのまま続けられます。',
      specs: [
        { label: '保存形式', value: 'フォルダ階層 + 実ファイル' },
        { label: '編集機能', value: 'ブラウザエディタ・一括移動・リネーム' },
      ],
    },
    {
      id: 'connections',
      key: 'connections',
      title: '最初から詰め込まない。\n使う道具だけつなぐ。',
      body: '新しいワークスペースは基本ツールだけの軽い構成で始まります。Git URL からアプリを追加したり外部 MCP サーバーを接続したりすると、エージェントが実行時にツールを見つけて使います。認証前に送信先ドメインを確認でき、書き込みツールは都度承認にできます。',
      specs: [
        { label: '標準ツール', value: 'メモリ・添付・成果物・URL 取得' },
        { label: '拡張経路', value: 'Git URL アプリ・MCP Registry / 直結' },
      ],
    },
    {
      id: 'memory',
      key: 'memory',
      title: '前提や手順を、\n毎回説明し直さない。',
      body: 'チームの手順、セキュリティ方針、過去の設計判断をワークスペースのメモリに分類して残せます。新しいスレッドを立ち上げても、エージェントが必要な記録を引いて同じルールで作業します。',
      specs: [
        { label: '記憶の分類', value: '手順・知識・エピソード' },
        { label: 'フォローアップ', value: '時刻・条件リマインダー' },
      ],
    },
  ],
  ownership: {
    title: '自分の場所で、持ち続ける。',
    lede: '会話もファイルもツール設定も、特定の環境に閉じ込めません。',
    rows: [
      {
        label: 'ワークスペース単位の分離',
        body: '会話・ファイル・メモリ・MCP 接続・リポジトリをプロジェクトごとに分離。個人メモと本番運用の文脈が混ざりません。',
        anchor: 'Workspace / Storage',
      },
      {
        label: '実行時のツール発見と制御',
        body: 'アプリや外部 MCP のツールをワークスペースへ動的追加。外部へのデータ送信先と書き込み承認ポリシーを明示的に管理します。',
        anchor: 'Core + Apps + MCP',
      },
      {
        label: '非同期実行と完了通知',
        body: '時間のかかる調査やドキュメント作成を任せても、処理の完了やエラーを通知で受け取り、そのまま会話へ戻れます。',
        anchor: 'Background Runs',
      },
      {
        label: '全レイヤーを AGPL-3.0 で公開',
        body: 'ブラウザ UI、API Worker、エージェント実行コンテナ、Cloudflare 向け OpenTofu モジュールまですべてソースを公開しています。',
        anchor: 'AGPL-3.0 · OpenTofu',
      },
    ],
  },
  install: {
    title: 'Takos を始める',
    lede: [
      { t: '管理ツールの ' },
      { t: 'Takosumi', code: true },
      { t: ' から構成を確認して導入するか、手元の Docker・Cloudflare で直接動かせます。' },
    ],
    primaryCta: '使ってみる',
    secondaryCta: 'Takosumi で導入',
    showCommands: 'OpenTofu でセルフホストする手順を表示',
    copy: 'コピー',
    copied: 'コピー済み',
    modes: [
      {
        kind: 'use',
        title: 'Takosumi から導入',
        detail: 'app.takosumi.com',
        body: 'リリース内容と作成されるリソースを確認してから、ワークスペースへ追加できます。',
      },
      {
        kind: 'local',
        title: 'ローカルで試す',
        detail: 'bun run local:up',
        body: 'Bun と Docker があれば、手元のマシンで UI・API・実行環境を一式起動できます。',
      },
      {
        kind: 'self',
        title: '自分のクラウドへ直接構築',
        detail: 'deploy/opentofu/cloudflare',
        body: 'リリースタグを固定した OpenTofu モジュールで、Cloudflare へ直接デプロイします。',
      },
    ],
  },
  visuals: {
    chat: {
      alt: 'Takos のチャット画面: v0.14 リリースノート作成の依頼に対し、エージェントが 3 件のツールを実行してファイルを保存し回答している',
    },
    files: {
      alt: 'Takos のストレージ画面: docs フォルダに release-notes-v0.14.md や api-contract.yaml などの成果物が並んでいる',
    },
    connections: {
      alt: 'Takos の接続画面: github・linear・analytics-readonly の MCP サーバーと送信先ドメイン、検索バーが表示されている',
    },
    memory: {
      alt: 'Takos のメモリ画面: 手順・知識・エピソードに分類されたリリース規約や設計判断のカードが並んでいる',
    },
  },
  footer: {
    statement: '使い捨てのチャットから、積み上がる仕事場へ。',
    copyright: '© Takos contributors · AGPL-3.0',
    links: [
      { label: 'ドキュメント', href: 'https://docs.takos.jp/', external: true },
      { label: 'GitHub', href: 'https://github.com/takos-inc/takos', external: true },
      { label: 'Takosumi', href: 'https://takosumi.com/', external: true },
      { label: 'Cloud', href: '#cloud', cloud: true },
    ],
  },
};

const en: Strings = {
  htmlLang: 'en',
  meta: {
    title: 'Takos — An AI workspace where work stays',
    description:
      'An open-source AI workspace where agents run tools and save real deliverables to your files, memory, and connected apps.',
    ogTitle: 'Takos',
    ogDescription:
      'An open-source AI workspace where agents run tools and save real deliverables to your files, memory, and connected apps.',
  },
  nav: {
    workspace: 'Workspace',
    connections: 'Connections',
    install: 'Start',
    docs: 'Docs',
    openMenu: 'Open menu',
  },
  head: {
    title: 'An AI workspace\nwhere work stays.',
    desc: [
      {
        t: 'Ask in chat and agents run tools, draft docs, and save outputs to workspace files. Memory, apps, and MCP connections stay organized per project.',
      },
    ],
    useTakos: 'Start now',
    docs: 'Docs',
    github: 'GitHub',
    tabsLabel: 'Switch workspace view',
    tabs: [
      {
        key: 'chat',
        label: 'Chat',
        caption: 'Tool runs and saved paths stay visible inside the thread.',
      },
      {
        key: 'files',
        label: 'Files',
        caption: 'Docs and configs written by agents live in workspace storage.',
      },
      {
        key: 'connections',
        label: 'MCP',
        caption: 'Connect external MCP servers on demand with domain disclosure.',
      },
      {
        key: 'memory',
        label: 'Memory',
        caption: 'Save release rules and decisions once for every new thread.',
      },
    ],
  },
  walkthrough: [
    {
      id: 'workspace',
      key: 'files',
      title: 'Deliverables live in real files, not buried in chat.',
      body: 'Specs, release notes, and config drafts do not get lost in scrollback. Agents write directly into Workspace Files, where you organize folders and edit documents right in the browser.',
      specs: [
        { label: 'Storage', value: 'Folders + durable workspace files' },
        { label: 'Editing', value: 'Built-in editor, bulk move & rename' },
      ],
    },
    {
      id: 'connections',
      key: 'connections',
      title: 'Starts lean. Plug in only the tools you use.',
      body: 'Every workspace begins with core essentials only. Install apps from a Git URL or connect external MCP servers and their tools join your agent at runtime — with visible destination hosts and per-invocation approval for mutating calls.',
      specs: [
        { label: 'Built-in', value: 'Memory, attachments, artifacts, URL fetch' },
        { label: 'Extensions', value: 'Git URL apps & external MCP servers' },
      ],
    },
    {
      id: 'memory',
      key: 'memory',
      title: 'Stop repeating conventions in every new thread.',
      body: 'Record procedures, security rules, and past decisions in workspace memory. Whenever you open a fresh conversation, the agent pulls the relevant context and works by your rules.',
      specs: [
        { label: 'Structure', value: 'Procedural, semantic & episodic memory' },
        { label: 'Follow-up', value: 'Time & condition reminders' },
      ],
    },
  ],
  ownership: {
    title: 'Built to stay under your control.',
    lede: 'Conversations, files, and integrations stay portable — never locked into a closed host.',
    rows: [
      {
        label: 'Project-level isolation',
        body: 'Threads, files, memory, repositories, and MCP connections stay cleanly separated per workspace.',
        anchor: 'Workspace / Storage',
      },
      {
        label: 'Runtime tool discovery',
        body: 'Dynamically load tools from installed apps and external MCP endpoints while enforcing explicit approval policies.',
        anchor: 'Core + Apps + MCP',
      },
      {
        label: 'Background runs & alerts',
        body: 'Delegate longer research or drafting tasks and receive completion or failure notifications without babysitting a tab.',
        anchor: 'Background Runs',
      },
      {
        label: 'Open source end to end',
        body: 'The web UI, API worker, agent runtime container, and Cloudflare OpenTofu module are all published under AGPL-3.0.',
        anchor: 'AGPL-3.0 · OpenTofu',
      },
    ],
  },
  install: {
    title: 'Run Takos your way',
    lede: [
      { t: 'Review and install via ' },
      { t: 'Takosumi', code: true },
      { t: ', launch locally with Docker, or self-host directly in your own Cloudflare account.' },
    ],
    primaryCta: 'Start now',
    secondaryCta: 'Install via Takosumi',
    showCommands: 'Show self-host OpenTofu commands',
    copy: 'Copy',
    copied: 'Copied',
    modes: [
      {
        kind: 'use',
        title: 'Install with Takosumi',
        detail: 'app.takosumi.com',
        body: 'Inspect the exact release and planned resources before adding Takos to your workspace.',
      },
      {
        kind: 'local',
        title: 'Try locally',
        detail: 'bun run local:up',
        body: 'With Bun and Docker installed, spin up the full UI, API, and agent stack on your machine.',
      },
      {
        kind: 'self',
        title: 'Self-host with OpenTofu',
        detail: 'deploy/opentofu/cloudflare',
        body: 'Pin an immutable release tag and apply the included OpenTofu module to your Cloudflare account.',
      },
    ],
  },
  visuals: {
    chat: {
      alt: 'Actual Takos Chat view: the agent executes 3 tools, saves release-notes-v0.14.md, and replies with breaking changes and OpenTofu commands',
    },
    files: {
      alt: 'Actual Takos Files view: docs directory containing release-notes-v0.14.md, api-contract.yaml, and project folders',
    },
    connections: {
      alt: 'Actual Takos Connections view: connected github, linear, and analytics-readonly MCP servers with destination host disclosures',
    },
    memory: {
      alt: 'Actual Takos Memory view: workspace procedures, security rules, and architectural decisions organized by type',
    },
  },
  footer: {
    statement: 'Move from throwaway chats to a workspace that lasts.',
    copyright: '© Takos contributors · AGPL-3.0',
    links: [
      { label: 'Docs', href: 'https://docs.takos.jp/', external: true },
      { label: 'GitHub', href: 'https://github.com/takos-inc/takos', external: true },
      { label: 'Takosumi', href: 'https://takosumi.com/', external: true },
      { label: 'Cloud', href: '#cloud', cloud: true },
    ],
  },
};

export const SITE: Record<Locale, Strings> = { ja, en };
