import { defineConfigWithTheme, type DefaultTheme } from 'vitepress'
import { generateLlmsTxt, llmsDevPlugin, type LlmsLocale } from './llms'
import mygramGrammar from './mygram.tmLanguage.mjs'
import benchmark from '../src/data/benchmark'

const siteUrl = 'https://mygramdb.libraz.net'
const githubUrl = 'https://github.com/libraz/mygram-db'
// Newest released version in the core repo's CHANGELOG. scripts/check-facts.mjs
// compares this against that changelog on every build, so a release cannot
// leave the site pointing at the previous one.
const latestVersion = '1.14.0'

/** Per-locale structured data and social-card copy. Japanese answers mirror /ja/faq. */
type Locale = 'en' | 'ja'

const softwareApplicationJsonLd = (lang: Locale) => ({
  '@context': 'https://schema.org',
  '@type': 'SoftwareApplication',
  name: 'MygramDB',
  applicationCategory: 'DeveloperApplication',
  operatingSystem: 'Linux, macOS',
  inLanguage: lang,
  offers: {
    '@type': 'Offer',
    price: '0',
    priceCurrency: 'USD'
  },
  description: lang === 'ja'
    ? 'MySQL の binlog をリアルタイムに取り込む、インメモリ全文検索エンジン。'
    : 'In-memory full-text search engine with real-time MySQL binlog replication.',
  url: lang === 'ja' ? `${siteUrl}/ja/` : siteUrl,
  downloadUrl: githubUrl,
  softwareVersion: latestVersion,
  author: {
    '@type': 'Person',
    name: 'libraz'
  },
  license: 'https://opensource.org/licenses/MIT',
  keywords: lang === 'ja'
    ? 'MySQL FULLTEXT, 全文検索, インメモリDB, MySQLレプリケーション, N-gram検索, 日本語検索'
    : 'MySQL FULLTEXT, full-text search, in-memory database, MySQL replication, N-gram search, CJK search'
})

const FAQ: Record<Locale, { q: string; a: string }[]> = {
  en: [
    {
      q: 'Why is MySQL FULLTEXT so slow?',
      a: 'MySQL FULLTEXT latency depends on the query, data, buffer pool, and concurrency. MygramDB keeps a separate N-gram search index in memory. The published benchmark used a warm MySQL buffer pool and disabled MygramDB’s query cache.'
    },
    {
      q: 'How does MygramDB sync with MySQL?',
      a: 'MygramDB uses GTID-based binlog replication to follow MySQL changes. Build the initial index with SYNC or enable auto_initial_snapshot. After that, binlog replication keeps the index updated without a separate ETL job.'
    },
    {
      q: 'How much faster is MygramDB than MySQL FULLTEXT?',
      a: `The current reproducible benchmark compares MygramDB and MySQL FULLTEXT on ${benchmark.run.datasetRows.toLocaleString()} Wikipedia articles with MygramDB's query cache disabled. It includes search, COUNT, CJK, result-consistency, and concurrent-throughput results.`
    },
    {
      q: 'Does MygramDB support Japanese/Chinese/Korean text?',
      a: 'MygramDB uses ICU-based Unicode normalization and character N-grams to search Japanese, Chinese, and Korean without a dictionary. N-gram sizes can be configured separately for CJK ideographs and other characters; enable verify_text: all when exact substring verification is required.'
    },
    {
      q: 'What is the difference between MygramDB and a distributed search engine?',
      a: 'MygramDB provides a single server binary with direct MySQL binlog synchronization. Each node holds its index in memory and operates independently; MygramDB does not distribute an index across nodes. Check the comparison page for scope and deployment requirements.'
    }
  ],
  ja: [
    {
      q: 'MySQL FULLTEXT が遅いのはなぜですか？',
      a: 'MySQL FULLTEXT の応答時間はクエリ、データ、バッファプール、同時実行数によって変わります。MygramDB は別の N-gram 検索インデックスをメモリに保持します。公開ベンチマークでは MySQL のバッファプールが温まった状態で、MygramDB のクエリキャッシュを無効にしています。'
    },
    {
      q: 'MygramDB は MySQL とどう同期しますか？',
      a: 'GTID ベースの binlog レプリケーションで MySQL の変更に追従します。初期インデックスは SYNC を実行するか auto_initial_snapshot を有効にして構築します。その後は別の ETL ジョブなしで binlog の変更を反映します。'
    },
    {
      q: 'MygramDB は MySQL FULLTEXT よりどれくらい速いですか？',
      a: `現行の再現可能なベンチマークは、MygramDB のクエリキャッシュを無効にした状態で、Wikipedia 記事 ${benchmark.run.datasetRows.toLocaleString()} 件に対して MySQL FULLTEXT と比較しています。検索・COUNT・日本語検索・結果整合性・並列スループットの結果を公開しています。`
    },
    {
      q: 'MygramDB は日本語に対応していますか？',
      a: 'ICU による Unicode 正規化と文字 N-gram を使い、辞書なしで日本語・中国語・韓国語を検索します。CJK 統合漢字とそれ以外の文字では N-gram の長さを個別に設定できます。部分文字列の一致を検証する場合は verify_text: all を有効にしてください。'
    },
    {
      q: 'MygramDB と分散検索エンジンの違いは何ですか？',
      a: 'MygramDB は単一のサーバーバイナリで提供され、MySQL の binlog と直接同期します。各ノードはインデックスをメモリに保持して独立に動作し、ノード間でインデックスを分散する機能はありません。機能の範囲と構成要件は比較ページを参照してください。'
    }
  ]
}

const faqJsonLd = (lang: Locale) => ({
  '@context': 'https://schema.org',
  '@type': 'FAQPage',
  inLanguage: lang,
  mainEntity: FAQ[lang].map(({ q, a }) => ({
    '@type': 'Question',
    name: q,
    acceptedAnswer: { '@type': 'Answer', text: a }
  }))
})

const SEO: Record<Locale, { title: string; description: string; keywords: string }> = {
  en: {
    title: 'MygramDB - In-memory full-text search with MySQL replication',
    description: `MySQL FULLTEXT too slow? MygramDB is an in-memory full-text search engine that syncs via MySQL replication. Millisecond-scale queries, up to ${benchmark.summary.bestSpeedup}x faster than FULLTEXT.`,
    keywords: 'MySQL FULLTEXT slow, MySQL full-text search slow, MySQL search timeout, MySQL FULLTEXT performance, MySQL search optimization, MySQL N-gram slow, MySQL FULLTEXT concurrent, MySQL FULLTEXT alternative, full-text search engine, in-memory search, MySQL replication, binlog search'
  },
  ja: {
    title: 'MygramDB - MySQL レプリケーションで同期するインメモリ全文検索',
    description: `MySQL FULLTEXT が遅い？MygramDB は MySQL レプリケーションで同期するインメモリ全文検索エンジンです。ミリ秒台のクエリで、FULLTEXT 比 最大 ${benchmark.summary.bestSpeedup} 倍。`,
    keywords: 'MySQL FULLTEXT 遅い, MySQL 全文検索 遅い, MySQL 検索 タイムアウト, MySQL FULLTEXT 性能, MySQL 検索 高速化, MySQL FULLTEXT 代替, 全文検索エンジン, インメモリ検索, MySQLレプリケーション, binlog 検索, 日本語 全文検索'
  }
}

/** `ja/docs/foo.md` -> `/ja/docs/foo`, `index.md` -> `/` */
function routeOf(relativePath: string): string {
  const clean = relativePath.replace(/(^|\/)index\.md$/, '$1').replace(/\.md$/, '')
  return `/${clean}`.replace(/\/{2,}/g, '/')
}

/** Search-result title: the brand suffix is added only when the page title lacks it. scripts/check-seo.mjs mirrors this. */
const pageTitle = (title: string): string => title.includes('MygramDB') ? title : `${title} | MygramDB`

const localeOf = (relativePath: string): Locale => relativePath.startsWith('ja/') ? 'ja' : 'en'

/** The same page in the other language, or null when it has no counterpart. */
function alternateRoute(relativePath: string): string {
  return relativePath.startsWith('ja/')
    ? routeOf(relativePath.slice(3))
    : routeOf(`ja/${relativePath}`)
}

/** Sidebar shared by the top-level pages outside /docs/, keyed once per page route. */
const ABOUT_SIDEBAR: Record<Locale, DefaultTheme.SidebarItem[]> = {
  en: [
    {
      text: 'About',
      items: [
        { text: 'Why MygramDB', link: '/why' },
        { text: 'Benchmarks', link: '/benchmarks' },
        { text: 'Comparison', link: '/comparison' },
        { text: 'FAQ', link: '/faq' }
      ]
    }
  ],
  ja: [
    {
      text: 'MygramDB について',
      items: [
        { text: 'MygramDB とは', link: '/ja/why' },
        { text: 'ベンチマーク', link: '/ja/benchmarks' },
        { text: '比較', link: '/ja/comparison' },
        { text: 'FAQ', link: '/ja/faq' }
      ]
    }
  ]
}

/** Map every page of a sidebar to that same sidebar. */
function sidebarForPages(items: DefaultTheme.SidebarItem[]): DefaultTheme.SidebarMulti {
  const links = items.flatMap((group) => group.items ?? []).map((item) => item.link as string)
  return Object.fromEntries(links.map((link) => [link, items]))
}

/** Prose for the per-locale llms.txt indexes; the page lists come from the nav/sidebar. */
const LLMS_LOCALES: LlmsLocale[] = [
  {
    key: 'root',
    prefix: '',
    title: 'MygramDB',
    summary:
      `In-memory full-text search engine that mirrors MySQL through binlog replication, built for CJK text where MySQL FULLTEXT falls short. Millisecond-scale queries, up to ${benchmark.summary.bestSpeedup}x faster than FULLTEXT.`,
    intro:
      'MygramDB indexes with character N-grams rather than word tokenization, so it needs no\ndictionary and no morphological analyzer. It follows a MySQL primary as a replica,\napplying row events as they arrive, and answers queries over its own wire protocol\nor HTTP. The links below point to the canonical HTML documentation.',
    overviewHeading: 'Key pages',
    homeText: 'MygramDB home',
    alternate: {
      heading: 'Japanese (日本語)',
      items: [
        {
          text: '日本語版インデックス',
          link: '/ja/llms.txt',
          description: 'The same index in Japanese, covering the /ja/ documentation.'
        }
      ]
    }
  },
  {
    key: 'ja',
    prefix: '/ja',
    title: 'MygramDB',
    summary:
      `MySQL の binlog をリアルタイムに取り込むインメモリ全文検索エンジンです。公開ベンチマークでは MySQL FULLTEXT に対して最大 ${benchmark.summary.bestSpeedup} 倍の速度を記録しています。`,
    intro:
      'MygramDB は単語分割ではなく文字 N-gram でインデックスを作るため、辞書も形態素解析器も必要ありません。\nMySQL のレプリカとして行イベントを逐次適用し、独自のワイヤプロトコルまたは HTTP で\nクエリに応答します。以下は日本語ドキュメントへのリンク一覧です。',
    overviewHeading: '主要ページ',
    homeText: 'MygramDB トップ',
    alternate: {
      heading: 'English',
      items: [
        {
          text: 'English index',
          link: '/llms.txt',
          description: '英語ドキュメントを対象とした同じ構成のインデックス。'
        }
      ]
    }
  }
]

/** Default theme config plus the released version the home hero advertises. */
type ThemeConfig = DefaultTheme.Config & { latestVersion?: string }

export default defineConfigWithTheme<ThemeConfig>({
  srcDir: 'src',
  appearance: true,
  title: 'MygramDB',
  description: 'In-memory full-text search engine with MySQL binlog replication. See the published benchmark for measured latency, throughput, and test conditions.',

  // Markdown / Shiki syntax highlighting
  markdown: {
    theme: {
      light: 'github-light',
      dark: 'github-dark'
    },
    // Custom Shiki language for MygramDB's query / wire-protocol syntax.
    // Canonical fence id: ```mygram (alias: ```mygramql).
    languages: [mygramGrammar as any],
    // Allow HTML in markdown to prevent Vue from parsing angle brackets
    html: true
  },



  // Sitemap
  sitemap: {
    hostname: siteUrl
  },

  vite: {
    plugins: [llmsDevPlugin({ siteUrl, locales: LLMS_LOCALES })]
  },

  buildEnd(siteConfig) {
    generateLlmsTxt({
      siteUrl,
      srcDir: siteConfig.srcDir,
      outDir: siteConfig.outDir,
      cleanUrls: siteConfig.cleanUrls,
      site: siteConfig.site,
      locales: LLMS_LOCALES
    })
  },

  // Locale-independent only. Everything that differs per page or per language
  // (canonical, OGP, keywords, JSON-LD) is emitted from transformHead below.
  head: [
    ['link', { rel: 'icon', href: '/favicon.ico', sizes: '32x32' }],
    ['link', { rel: 'icon', type: 'image/svg+xml', href: '/favicon.svg' }],
    ['link', { rel: 'apple-touch-icon', href: '/apple-touch-icon.png' }],
    // Google Fonts — Orbitron (logo wordmark), IBM Plex Sans (body/headings), IBM Plex Mono (metrics/code)
    ['link', { rel: 'preconnect', href: 'https://fonts.googleapis.com' }],
    ['link', { rel: 'preconnect', href: 'https://fonts.gstatic.com', crossorigin: '' }],
    ['link', { rel: 'stylesheet', href: 'https://fonts.googleapis.com/css2?family=Orbitron:wght@700;800&family=IBM+Plex+Mono:wght@400;500;600;700&family=IBM+Plex+Sans:wght@400;500;600;700&display=swap' }],

    // OGP — shared across pages and languages
    ['meta', { property: 'og:site_name', content: 'MygramDB' }],
    ['meta', { property: 'og:type', content: 'website' }],
    ['meta', { property: 'og:image', content: `${siteUrl}/og-image.png` }],
    ['meta', { property: 'og:image:width', content: '1200' }],
    ['meta', { property: 'og:image:height', content: '630' }],
    ['meta', { name: 'twitter:card', content: 'summary_large_image' }],
    ['meta', { name: 'twitter:image', content: `${siteUrl}/og-image.png` }],
  ],

  // A title that already names the brand skips the ` | MygramDB` template.
  transformPageData(pageData) {
    if (pageData.frontmatter.title?.includes('MygramDB')) pageData.titleTemplate = false
  },

  transformHead({ pageData, description }) {
    const lang = localeOf(pageData.relativePath)
    const seo = SEO[lang]
    const url = `${siteUrl}${routeOf(pageData.relativePath)}`
    const altLang: Locale = lang === 'ja' ? 'en' : 'ja'
    const altUrl = `${siteUrl}${alternateRoute(pageData.relativePath)}`
    // Page frontmatter wins; the site-level copy is the fallback for pages without one.
    const title = pageData.frontmatter.title ? pageTitle(pageData.frontmatter.title) : seo.title
    const desc = description || seo.description

    return [
      ['link', { rel: 'canonical', href: url }],
      ['meta', { name: 'keywords', content: seo.keywords }],
      ['meta', { property: 'og:title', content: title }],
      ['meta', { property: 'og:description', content: desc }],
      ['meta', { property: 'og:url', content: url }],
      ['meta', { property: 'og:locale', content: lang }],
      ['meta', { property: 'og:locale:alternate', content: altLang }],
      ['meta', { name: 'twitter:title', content: title }],
      ['meta', { name: 'twitter:description', content: desc }],
      ['link', { rel: 'alternate', hreflang: lang, href: url }],
      ['link', { rel: 'alternate', hreflang: altLang, href: altUrl }],
      ['link', { rel: 'alternate', hreflang: 'x-default', href: `${siteUrl}${routeOf(pageData.relativePath.replace(/^ja\//, ''))}` }],
      ['script', { type: 'application/ld+json' }, JSON.stringify(softwareApplicationJsonLd(lang))],
      ['script', { type: 'application/ld+json' }, JSON.stringify(faqJsonLd(lang))],
    ]
  },

  locales: {
    root: {
      label: 'English',
      lang: 'en',
    },
    ja: {
      label: '日本語',
      lang: 'ja',
      description: 'MySQL FULLTEXT が遅い？MygramDB で桁違いに高速化。インメモリ全文検索エンジン。',
      themeConfig: {
        nav: [
          { text: 'MygramDB とは', link: '/ja/why' },
          { text: 'ドキュメント', link: '/ja/docs/getting-started' },
          { text: 'ベンチマーク', link: '/ja/benchmarks' },
          { text: '比較', link: '/ja/comparison' },
          { text: 'FAQ', link: '/ja/faq' },
          {
            text: `v${latestVersion}`,
            items: [
              { text: 'リリースノート', link: `https://github.com/libraz/mygram-db/blob/main/docs/releases/v${latestVersion}.md` },
              { text: '変更履歴', link: 'https://github.com/libraz/mygram-db/blob/main/CHANGELOG.md' }
            ]
          }
        ],
        sidebar: {
          ...sidebarForPages(ABOUT_SIDEBAR.ja),
          '/ja/docs/': [
            {
              text: '概要',
              items: [
                { text: '仕組み', link: '/ja/docs/how-it-works' },
                { text: 'アーキテクチャ', link: '/ja/docs/architecture' },
                { text: 'binlog デコード', link: '/ja/docs/binlog-decoding' },
                { text: '用語集', link: '/ja/docs/glossary' }
              ]
            },
            {
              text: 'はじめに',
              items: [
                { text: 'クイックスタート', link: '/ja/docs/getting-started' },
                { text: 'インストール', link: '/ja/docs/installation' },
                { text: '設定', link: '/ja/docs/configuration' },
                { text: 'クエリガイド', link: '/ja/docs/queries' }
              ]
            },
            {
              text: 'ガイド',
              items: [
                { text: '運用', link: '/ja/docs/operations' },
                { text: 'レプリケーション', link: '/ja/docs/replication' },
                { text: 'レプリケーション管理', link: '/ja/docs/replication-management' },
                { text: 'スナップショット', link: '/ja/docs/snapshot' },
                { text: 'パフォーマンス', link: '/ja/docs/performance' },
                { text: 'Docker デプロイ', link: '/ja/docs/docker-deployment' },
                { text: '開発', link: '/ja/docs/development' },
                { text: 'Linux テスト', link: '/ja/docs/linux-testing' }
              ]
            },
            {
              text: 'リファレンス',
              items: [
                { text: 'プロトコル', link: '/ja/docs/protocol' },
                { text: '管理コマンド', link: '/ja/docs/admin-commands' },
                { text: 'HTTP API', link: '/ja/docs/http-api' },
                { text: 'クエリ構文', link: '/ja/docs/query-syntax' },
                { text: 'SYNC コマンド', link: '/ja/docs/sync-command' },
                { text: '公式クライアント', link: '/ja/docs/client-libraries' },
                { text: 'C/C++ libmygramclient', link: '/ja/docs/client-library' }
              ]
            },
            {
              text: 'アップグレード',
              items: [
                { text: 'v1.14 へのアップグレード', link: '/ja/docs/upgrade-v1.14' },
                { text: 'v1.13 へのアップグレード', link: '/ja/docs/upgrade-v1.13' },
                { text: 'v1.12 へのアップグレード', link: '/ja/docs/upgrade-v1.12' },
                { text: 'v1.11 へのアップグレード', link: '/ja/docs/upgrade-v1.11' },
                { text: 'v1.10 へのアップグレード', link: '/ja/docs/upgrade-v1.10' },
                { text: 'v1.9 へのアップグレード', link: '/ja/docs/upgrade-v1.9' },
                { text: 'v1.8 へのアップグレード', link: '/ja/docs/upgrade-v1.8' },
                { text: 'v1.7 へのアップグレード', link: '/ja/docs/migration-v1.7' }
              ]
            }
          ]
        }
      }
    }
  },

  themeConfig: {
    latestVersion,
    nav: [
      { text: 'Why', link: '/why' },
      { text: 'Docs', link: '/docs/getting-started' },
      { text: 'Benchmarks', link: '/benchmarks' },
      { text: 'Comparison', link: '/comparison' },
      { text: 'FAQ', link: '/faq' },
      {
        text: `v${latestVersion}`,
        items: [
          { text: 'Release Notes', link: `https://github.com/libraz/mygram-db/blob/main/docs/releases/v${latestVersion}.md` },
          { text: 'Changelog', link: 'https://github.com/libraz/mygram-db/blob/main/CHANGELOG.md' }
        ]
      }
    ],

    sidebar: {
      ...sidebarForPages(ABOUT_SIDEBAR.en),
      '/docs/': [
        {
          text: 'Overview',
          items: [
            { text: 'How it Works', link: '/docs/how-it-works' },
            { text: 'Architecture', link: '/docs/architecture' },
            { text: 'Binlog Decoding', link: '/docs/binlog-decoding' },
            { text: 'Glossary', link: '/docs/glossary' }
          ]
        },
        {
          text: 'Getting Started',
          items: [
            { text: 'Quick Start', link: '/docs/getting-started' },
            { text: 'Installation', link: '/docs/installation' },
            { text: 'Configuration', link: '/docs/configuration' },
            { text: 'Query Guide', link: '/docs/queries' }
          ]
        },
        {
          text: 'Guides',
          items: [
            { text: 'Operations', link: '/docs/operations' },
            { text: 'Replication', link: '/docs/replication' },
            { text: 'Replication Management', link: '/docs/replication-management' },
            { text: 'Snapshot', link: '/docs/snapshot' },
            { text: 'Performance', link: '/docs/performance' },
            { text: 'Docker Deployment', link: '/docs/docker-deployment' },
            { text: 'Development', link: '/docs/development' },
            { text: 'Linux Testing', link: '/docs/linux-testing' }
          ]
        },
        {
          text: 'Reference',
          items: [
            { text: 'Protocol', link: '/docs/protocol' },
            { text: 'Administrative Commands', link: '/docs/admin-commands' },
            { text: 'HTTP API', link: '/docs/http-api' },
            { text: 'Query Syntax', link: '/docs/query-syntax' },
            { text: 'SYNC Command', link: '/docs/sync-command' },
            { text: 'Official Clients', link: '/docs/client-libraries' },
            { text: 'C/C++ libmygramclient', link: '/docs/client-library' }
          ]
        },
        {
          text: 'Upgrading',
          items: [
            { text: 'Upgrade to v1.14', link: '/docs/upgrade-v1.14' },
            { text: 'Upgrade to v1.13', link: '/docs/upgrade-v1.13' },
            { text: 'Upgrade to v1.12', link: '/docs/upgrade-v1.12' },
            { text: 'Upgrade to v1.11', link: '/docs/upgrade-v1.11' },
            { text: 'Upgrade to v1.10', link: '/docs/upgrade-v1.10' },
            { text: 'Upgrade to v1.9', link: '/docs/upgrade-v1.9' },
            { text: 'Upgrade to v1.8', link: '/docs/upgrade-v1.8' },
            { text: 'Upgrade to v1.7', link: '/docs/migration-v1.7' }
          ]
        }
      ]
    },

    // Local search is enabled only from the root themeConfig; the per-locale
    // strings live under options.locales.
    search: {
      provider: 'local',
      options: {
        locales: {
          root: {
            translations: {
              button: { buttonText: 'Search', buttonAriaLabel: 'Search docs' },
              modal: {
                noResultsText: 'No results for',
                resetButtonTitle: 'Reset search',
                footer: {
                  selectText: 'to select',
                  navigateText: 'to navigate',
                  closeText: 'to close'
                }
              }
            }
          },
          ja: {
            translations: {
              button: { buttonText: '検索', buttonAriaLabel: 'ドキュメント内検索' },
              modal: {
                noResultsText: '一致する結果がありません',
                resetButtonTitle: '検索をリセット',
                footer: {
                  selectText: '選択',
                  navigateText: '移動',
                  closeText: '閉じる'
                }
              }
            }
          }
        }
      }
    },

    socialLinks: [
      { icon: 'github', link: 'https://github.com/libraz/mygram-db' }
    ],

    footer: {
      message: 'Released under the <a href="https://github.com/libraz/mygram-db/blob/main/LICENSE" target="_blank" rel="noopener">MIT License</a> · a personal project by <a href="https://libraz.net" target="_blank" rel="noopener">libraz</a>'
    }
  }
})
