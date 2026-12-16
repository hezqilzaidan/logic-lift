import type { Locale } from '@/lib/types';

export interface LandingCopy {
  nav: {
    architecture: string;
    workflow: string;
    liveDiff: string;
    guarantees: string;
    samples: string;
    github: string;
    launch: string;
    menu: string;
    closeMenu: string;
    language: string;
    themeToDark: string;
    themeToLight: string;
    primaryNav: string;
  };
  hero: {
    headlineLine1: string;
    headlineLead: string;
    headlineAccent: string;
    subtitle: string;
    ctaPrimary: string;
    seeHow: string;
    preview: {
      sqlBadge: string;
      safeBadge: string;
    };
    terminal: {
      windowTitle: string;
      replay: string;
      replayShort: string;
      telemetry: {
        scopeLabel: string;
        scopeValue: string;
        securityLabel: string;
        securityValue: string;
        businessLabel: string;
        businessValue: string;
        parityLabel: string;
        parityValue: string;
        ready: string;
        target: string;
      };
    };
  };
  sections: {
    architecture: string;
    workflow: string;
    liveDiff: string;
    samples: string;
    guarantees: string;
    faq: string;
  };
  marquee: {
    label: string;
    items: Array<{ text: string; tone: 'safe' | 'info' | 'warning' | 'critical' }>;
  };
  workflow: {
    title: string;
    subtitle: string;
    steps: Array<{ number: string; title: string; body: string }>;
    diagram: {
      ruleBadge: string;
      sqliBadge: string;
      highRisk: string;
      sharedState: string;
      casesMatch: string;
      phaseOne: string;
      phaseTwo: string;
      phaseThree: string;
      blueprint: string;
    };
  };
  flow: {
    title: string;
    subtitle: string;
    hubLabel: string;
    autoCycle: string;
    pauseCycle: string;
    replay: string;
    openMap: string;
    nodes: {
      index: { subtitle: string; sink: string; finding: string };
      db: { subtitle: string; sink: string; finding: string };
      discount: { subtitle: string; sink: string; finding: string };
      auth: { subtitle: string; sink: string; finding: string };
    };
    inspect: {
      sourcePath: string;
      sinkLabel: string;
      findingLabel: string;
      migrate: string;
    };
  };
  live: {
    title: string;
    subtitle: string;
    tabs: Array<{ id: 'security' | 'rules' | 'parity'; label: string }>;
    legacyLabel: string;
    modernLabel: string;
    tryInStudio: string;
    tablistLabel: string;
    parityColCase: string;
    parityColLegacy: string;
    parityColModern: string;
    parityColStatus: string;
    match: string;
    verified: string;
    extractedLabel: string;
  };
  samples: {
    title: string;
    subtitle: string;
    open: string;
    filesLabel: (count: number) => string;
    cards: Array<{ id: string; title: string; stack: string; files: number; risks: string[] }>;
    metrics: Array<{ value: string; label: string }>;
    trustTitle: string;
    trust: Array<{ title: string; body: string }>;
  };
  faq: {
    title: string;
    titleAccent: string;
    github: string;
    cardTitle: string;
    cardStatus: string;
    launch: string;
    map: string;
    items: Array<{ q: string; a: string }>;
  };
  footer: {
    ctaLine1: string;
    ctaLine2: string;
    ctaPrimary: string;
    ctaSecondary: string;
    description: string;
    note: string;
    product: string;
    studio: string;
    resources: string;
    productLinks: Array<{ label: string; href: string }>;
    studioLinks: Array<{ label: string; href: string }>;
    resourcesLinks: Array<{ label: string; href: string; external: boolean }>;
    copyright: string;
    tagline: string;
  };
}

const en: LandingCopy = {
  nav: {
    architecture: 'Architecture',
    workflow: 'Workflow',
    liveDiff: 'Live Diff',
    guarantees: 'Guarantees',
    samples: 'Samples',
    github: 'GitHub',
    launch: 'Launch Studio',
    menu: 'Open menu',
    closeMenu: 'Close menu',
    language: 'Interface language',
    themeToDark: 'Switch to dark mode',
    themeToLight: 'Switch to light mode',
    primaryNav: 'Primary',
  },
  hero: {
    headlineLine1: 'Audit legacy code.',
    headlineLead: 'Migrate with ',
    headlineAccent: 'verified parity.',
    subtitle:
      'Map dependencies, extract hidden business rules, and verify modern TypeScript output before touching production.',
    ctaPrimary: 'Launch Studio',
    seeHow: 'See how it works',
    preview: {
      sqlBadge: 'SQL Injection · Critical',
      safeBadge: 'Parameterized query',
    },
    terminal: {
      windowTitle: 'pos-cashier-php — logiclift audit',
      replay: 'Replay terminal demo',
      replayShort: 'Replay',
      telemetry: {
        scopeLabel: 'Scope',
        scopeValue: '5 files · 14 functions',
        securityLabel: 'Security',
        securityValue: '4 Critical SQLi',
        businessLabel: 'Business Logic',
        businessValue: '4 rules extracted',
        parityLabel: 'Parity Check',
        parityValue: '12 / 12 passed',
        ready: 'Ready',
        target: 'Target: Next.js + Prisma',
      },
    },
  },
  sections: {
    architecture: 'Architecture',
    workflow: 'Workflow',
    liveDiff: 'Live Diff',
    samples: 'Sample Codebases',
    guarantees: 'Guarantees',
    faq: 'FAQ',
  },
  marquee: {
    label: 'Engineering capabilities',
    items: [
      { text: 'PHP 5 Procedural → Next.js + Prisma', tone: 'safe' },
      { text: 'jQuery Spaghetti → React + TypeScript', tone: 'info' },
      { text: 'Python 2 Batch → FastAPI + Pydantic', tone: 'warning' },
      { text: 'SQL Injection → Parameterized Queries', tone: 'critical' },
      { text: '12/12 Behavioral Parity Verified', tone: 'safe' },
      { text: 'Zero Cloud Exfiltration', tone: 'info' },
      { text: 'Strangler-Fig Migration Roadmap', tone: 'warning' },
    ],
  },
  workflow: {
    title: 'From first read to a verified migration plan.',
    subtitle:
      'Four deterministic stages. Every step is inspectable, traceable to source lines, and driven by static analysis rather than guesswork.',
    steps: [
      {
        number: '01',
        title: 'Explore & Audit',
        body: 'Inline security detection and plain-language business rule extraction inside the source viewer.',
      },
      {
        number: '02',
        title: 'Dependency & Risk Map',
        body: 'A visual coupling graph that highlights high-risk modules, shared state, database tables, and security sinks.',
      },
      {
        number: '03',
        title: 'Side-by-Side Migration & Parity',
        body: 'A modernized diff viewer with applied fixes and automated input/output equivalence tests.',
      },
      {
        number: '04',
        title: 'Readiness Report',
        body: 'A Strangler-Fig migration roadmap, risk breakdown, and exportable technical blueprint.',
      },
    ],
    diagram: {
      ruleBadge: 'RULE',
      sqliBadge: 'SQLi',
      highRisk: 'High risk',
      sharedState: 'shared state',
      casesMatch: 'cases match',
      phaseOne: 'Phase 1 · Low risk',
      phaseTwo: 'Phase 2 · Medium risk',
      phaseThree: 'Phase 3 · Entry points',
      blueprint: 'blueprint.md',
    },
  },
  flow: {
    title: 'POS Cashier System — Dependency Relay',
    subtitle: 'Select a module to trace its path and send a verification pulse.',
    hubLabel: 'pos-cashier-php',
    autoCycle: 'Auto-cycle',
    pauseCycle: 'Pause',
    replay: 'Replay',
    openMap: 'Open full interactive map',
    nodes: {
      index: {
        subtitle: 'Critical SQLi · cashiers DB sink',
        sink: 'cashiers DB — SQL sink',
        finding:
          'Login input is concatenated straight into a cashiers-table query — a confirmed SQL-injection sink.',
      },
      db: {
        subtitle: 'Shared query layer · members & orders',
        sink: 'members / orders DB',
        finding:
          'One shared query helper powers auth, checkout and reports — every caller inherits its risk surface.',
      },
      discount: {
        subtitle: '4 hidden pricing & promo rules',
        sink: 'checkout.php — totals & discount caps',
        finding:
          'Four pricing rules were extracted from nested conditionals into a plain-language contract.',
      },
      auth: {
        subtitle: 'Parameterized Next.js · 12/12 parity',
        sink: 'Next.js route — bound query',
        finding:
          'Rebuilt with a parameterized query and hashed passwords — 12/12 generated parity cases pass.',
      },
    },
    inspect: {
      sourcePath: 'Source Path',
      sinkLabel: 'Target / Sink',
      findingLabel: 'Audit Finding',
      migrate: 'Inspect & migrate in Studio',
    },
  },
  live: {
    title: 'Inspect the exact diff before touching production.',
    subtitle:
      'Real transformations from the built-in sample projects. Switch between a security fix, an extracted business rule, and an equivalence check.',
    tabs: [
      { id: 'security', label: 'Security Fix (SQLi → Parameterized)' },
      { id: 'rules', label: 'Hidden Business Rule Extraction' },
      { id: 'parity', label: 'Equivalence Parity Check' },
    ],
    legacyLabel: 'Legacy',
    modernLabel: 'LogicLift output',
    tryInStudio: 'Try this interactively in Studio',
    tablistLabel: 'Proof examples',
    parityColCase: 'Case',
    parityColLegacy: 'Legacy output',
    parityColModern: 'Modern output',
    parityColStatus: 'Status',
    match: 'MATCH',
    verified: '12/12 cases matched · 0 mismatches',
    extractedLabel: 'Extracted rule summary',
  },
  samples: {
    title: 'Three legacy codebases, ready to audit.',
    subtitle:
      'Open any project in the Studio to inspect the source, map dependencies, run migration, and verify parity in your browser.',
    open: 'Open in Studio',
    filesLabel: (count) => `${count} files`,
    cards: [
      {
        id: 'pos-php5',
        title: 'POS Cashier — PHP 5',
        stack: 'PHP 5 Procedural',
        files: 5,
        risks: ['SQL injection in queries', 'MD5 password hashing', 'Hardcoded DB credentials'],
      },
      {
        id: 'portal-jquery',
        title: 'Order Portal — jQuery',
        stack: 'jQuery Spaghetti',
        files: 4,
        risks: ['Code injection via eval()', 'DOM XSS via .html()', 'Global window state'],
      },
      {
        id: 'payroll-py2',
        title: 'Payroll Engine — Python 2',
        stack: 'Python 2 Legacy',
        files: 4,
        risks: ['eval() on HR expressions', 'Python 2 syntax & division', 'Legacy MySQLdb driver'],
      },
    ],
    metrics: [
      { value: '3', label: 'Built-in legacy repositories' },
      { value: '100%', label: 'Deterministic local parity' },
      { value: '0', label: 'Required cloud API keys' },
    ],
    trustTitle: 'Engineered for deterministic, auditable migrations.',
    trust: [
      {
        title: 'Deterministic & Auditable',
        body: 'Every finding links to an exact file and line number. The same input produces the same result, every run.',
      },
      {
        title: 'Local-First & Zero Data Leakage',
        body: 'Static analysis and parity checks run inside your browser. No external API keys or mandatory cloud uploads.',
      },
      {
        title: 'Strangler-Fig Ready',
        body: 'Prioritizes low-risk modules first and defers critical entry points, so delivery moves incrementally instead of a risky big-bang rewrite.',
      },
    ],
  },
  faq: {
    title: 'Have questions?',
    titleAccent: 'Here are the answers.',
    github: 'Inspect the repository on GitHub',
    cardTitle: 'LogicLift Studio',
    cardStatus: 'Runs locally · 3 sample repos ready',
    launch: 'Launch Studio',
    map: 'Dependency Map',
    items: [
      {
        q: 'Does LogicLift send my legacy source code to external servers?',
        a: 'No. All static analysis, dependency graph mapping, and deterministic migration transforms execute locally in your workspace with zero mandatory cloud uploads or telemetry.',
      },
      {
        q: 'Do I need an external AI API key to run LogicLift?',
        a: 'No API key is required. All built-in audits, security scans, and behavioral parity checks run deterministically out of the box. You can optionally attach your own provider key in Studio Settings.',
      },
      {
        q: 'Which legacy languages and modern target stacks are supported?',
        a: 'Built-in fixtures and parsers cover PHP 5 procedural, classic jQuery, and Python 2, migrating cleanly toward Next.js + TypeScript + Prisma, React + TypeScript, or FastAPI + Pydantic.',
      },
      {
        q: 'Can I analyze my own legacy files instead of the sample projects?',
        a: 'Yes. Open /explore, switch to the Custom Workspace, and upload .php, .js, .py, or .ts files—or paste legacy snippets directly. Custom workspaces persist locally in your browser.',
      },
      {
        q: 'How does LogicLift prove the migrated code behaves identically?',
        a: 'For every extracted business rule (discounts, tax brackets, thresholds), the Migration Studio generates realistic input-to-output equivalence cases comparing legacy execution against modernized code and reports exact parity.',
      },
      {
        q: 'Does it modify my production repository automatically?',
        a: 'Never. LogicLift runs in non-destructive audit mode so your team can review side-by-side diffs, verify parity tests, and export a Strangler-Fig migration blueprint or .zip bundle before merging anything.',
      },
      {
        q: 'Is LogicLift ready to deploy on Vercel without a database?',
        a: 'Yes. LogicLift is built on pure Next.js App Router and TypeScript with zero native binaries or SQLite dependencies, so connecting the GitHub repository deploys cleanly to Vercel.',
      },
    ],
  },
  footer: {
    ctaLine1: 'Audit your legacy stack.',
    ctaLine2: 'Ship modern code with proof.',
    ctaPrimary: 'Launch Studio',
    ctaSecondary: 'Open Dependency Map',
    description:
      'Local-first legacy archaeology studio: analyze, map, migrate, and verify undocumented PHP, jQuery, and Python systems with deterministic behavioral parity.',
    note: 'Local-first · Deterministic engine · Zero telemetry',
    product: 'PRODUCT',
    studio: 'STUDIO',
    resources: 'RESOURCES',
    productLinks: [
      { label: 'Architecture', href: '#architecture' },
      { label: 'Workflow', href: '#workflow' },
      { label: 'Live Diff', href: '#live-diff' },
      { label: 'Sample Projects', href: '#samples' },
      { label: 'FAQ', href: '#faq' },
    ],
    studioLinks: [
      { label: 'Explore Code', href: '/explore' },
      { label: 'Dependency Map', href: '/map' },
      { label: 'Migration Studio', href: '/migrate' },
      { label: 'Readiness Report', href: '/report' },
    ],
    resourcesLinks: [
      { label: 'GitHub Repository', href: 'https://github.com/hezqilzaidan/logic-lift', external: true },
      { label: 'Guided Tour', href: '/explore', external: false },
      { label: 'Deploy on Vercel', href: 'https://vercel.com/docs', external: true },
    ],
    copyright: '© 2026 LogicLift',
    tagline: 'Built for deterministic modernization',
  },
};

const id: LandingCopy = {
  nav: {
    architecture: 'Arsitektur',
    workflow: 'Alur Kerja',
    liveDiff: 'Diff Langsung',
    guarantees: 'Jaminan',
    samples: 'Contoh',
    github: 'GitHub',
    launch: 'Buka Studio',
    menu: 'Buka menu',
    closeMenu: 'Tutup menu',
    language: 'Bahasa antarmuka',
    themeToDark: 'Beralih ke mode gelap',
    themeToLight: 'Beralih ke mode terang',
    primaryNav: 'Navigasi utama',
  },
  hero: {
    headlineLine1: 'Audit kode legacy.',
    headlineLead: 'Migrasikan dengan ',
    headlineAccent: 'paritas terverifikasi.',
    subtitle:
      'Petakan dependensi, ekstrak aturan bisnis tersembunyi, dan verifikasi output TypeScript modern sebelum menyentuh produksi.',
    ctaPrimary: 'Buka Studio',
    seeHow: 'Lihat cara kerjanya',
    preview: {
      sqlBadge: 'SQL Injection · Kritis',
      safeBadge: 'Kueri berparameter',
    },
    terminal: {
      windowTitle: 'pos-cashier-php — audit logiclift',
      replay: 'Putar ulang demo terminal',
      replayShort: 'Putar Ulang',
      telemetry: {
        scopeLabel: 'Ruang Lingkup',
        scopeValue: '5 file · 14 fungsi',
        securityLabel: 'Keamanan',
        securityValue: '4 SQLi Kritis',
        businessLabel: 'Aturan Bisnis',
        businessValue: '4 aturan diekstrak',
        parityLabel: 'Cek Paritas',
        parityValue: '12 / 12 lulus',
        ready: 'Siap',
        target: 'Target: Next.js + Prisma',
      },
    },
  },
  sections: {
    architecture: 'Arsitektur',
    workflow: 'Alur Kerja',
    liveDiff: 'Diff Langsung',
    samples: 'Contoh Codebase',
    guarantees: 'Jaminan',
    faq: 'FAQ',
  },
  marquee: {
    label: 'Kapabilitas engineering',
    items: [
      { text: 'PHP 5 Prosedural → Next.js + Prisma', tone: 'safe' },
      { text: 'jQuery Spaghetti → React + TypeScript', tone: 'info' },
      { text: 'Python 2 Batch → FastAPI + Pydantic', tone: 'warning' },
      { text: 'SQL Injection → Kueri Berparameter', tone: 'critical' },
      { text: '12/12 Paritas Perilaku Terverifikasi', tone: 'safe' },
      { text: 'Nol Eksfiltrasi Cloud', tone: 'info' },
      { text: 'Peta Jalan Migrasi Strangler-Fig', tone: 'warning' },
    ],
  },
  workflow: {
    title: 'Dari pembacaan pertama hingga rencana migrasi terverifikasi.',
    subtitle:
      'Empat tahap deterministik. Setiap langkah dapat diperiksa, tertaut ke baris sumber, dan digerakkan oleh analisis statis, bukan tebakan.',
    steps: [
      {
        number: '01',
        title: 'Jelajahi & Audit',
        body: 'Deteksi keamanan inline dan ekstraksi aturan bisnis dalam bahasa sederhana langsung di penampil kode.',
      },
      {
        number: '02',
        title: 'Peta Dependensi & Risiko',
        body: 'Grafik keterkaitan visual yang menyoroti modul berisiko tinggi, state bersama, tabel database, dan titik rawan keamanan.',
      },
      {
        number: '03',
        title: 'Migrasi Berdampingan & Paritas',
        body: 'Penampil diff modern dengan perbaikan yang diterapkan dan uji kesetaraan input/output otomatis.',
      },
      {
        number: '04',
        title: 'Laporan Kesiapan',
        body: 'Peta jalan migrasi Strangler-Fig, rincian risiko, dan cetak biru teknis yang dapat diekspor.',
      },
    ],
    diagram: {
      ruleBadge: 'ATURAN',
      sqliBadge: 'SQLi',
      highRisk: 'Risiko tinggi',
      sharedState: 'state bersama',
      casesMatch: 'kasus cocok',
      phaseOne: 'Fase 1 · Risiko rendah',
      phaseTwo: 'Fase 2 · Risiko sedang',
      phaseThree: 'Fase 3 · Titik masuk',
      blueprint: 'blueprint.md',
    },
  },
  flow: {
    title: 'POS Cashier System — Relay Dependensi',
    subtitle: 'Pilih modul untuk menelusuri jalurnya dan mengirim pulsa verifikasi.',
    hubLabel: 'pos-cashier-php',
    autoCycle: 'Siklus otomatis',
    pauseCycle: 'Jeda',
    replay: 'Pulsa ulang',
    openMap: 'Buka peta interaktif lengkap',
    nodes: {
      index: {
        subtitle: 'SQLi Kritis · sink DB cashiers',
        sink: 'DB cashiers — sink SQL',
        finding:
          'Input login dirangkai langsung ke query tabel cashiers — sink injeksi SQL terkonfirmasi.',
      },
      db: {
        subtitle: 'Lapisan query bersama · members & orders',
        sink: 'DB members / orders',
        finding:
          'Satu helper query bersama dipakai auth, checkout, dan laporan — tiap pemanggil mewarisi permukaan risikonya.',
      },
      discount: {
        subtitle: '4 aturan harga & promo tersembunyi',
        sink: 'checkout.php — total & batas diskon',
        finding:
          'Empat aturan harga diekstrak dari kondisional bertingkat menjadi kontrak berbahasa lugas.',
      },
      auth: {
        subtitle: 'Next.js berparameter · 12/12 paritas',
        sink: 'Rute Next.js — query terikat',
        finding:
          'Dibangun ulang dengan query berparameter dan hash password — 12/12 kasus paritas lolos.',
      },
    },
    inspect: {
      sourcePath: 'Jalur Sumber',
      sinkLabel: 'Target / Sink',
      findingLabel: 'Temuan Audit',
      migrate: 'Periksa & migrasikan di Studio',
    },
  },
  live: {
    title: 'Periksa diff persisnya sebelum menyentuh produksi.',
    subtitle:
      'Transformasi nyata dari proyek contoh bawaan. Beralihlah antara perbaikan keamanan, aturan bisnis yang diekstrak, dan pemeriksaan kesetaraan.',
    tabs: [
      { id: 'security', label: 'Perbaikan Keamanan (SQLi → Berparameter)' },
      { id: 'rules', label: 'Ekstraksi Aturan Bisnis Tersembunyi' },
      { id: 'parity', label: 'Pemeriksaan Paritas Kesetaraan' },
    ],
    legacyLabel: 'Legacy',
    modernLabel: 'Keluaran LogicLift',
    tryInStudio: 'Coba langsung di Studio',
    tablistLabel: 'Contoh bukti',
    parityColCase: 'Kasus',
    parityColLegacy: 'Keluaran legacy',
    parityColModern: 'Keluaran modern',
    parityColStatus: 'Status',
    match: 'COCOK',
    verified: '12/12 kasus cocok · 0 berbeda',
    extractedLabel: 'Ringkasan aturan yang diekstrak',
  },
  samples: {
    title: 'Tiga codebase legacy, siap diaudit.',
    subtitle:
      'Buka proyek mana pun di Studio untuk memeriksa sumber, memetakan dependensi, menjalankan migrasi, dan memverifikasi paritas di browser Anda.',
    open: 'Buka di Studio',
    filesLabel: (count) => `${count} file`,
    cards: [
      {
        id: 'pos-php5',
        title: 'POS Cashier — PHP 5',
        stack: 'PHP 5 Prosedural',
        files: 5,
        risks: ['SQL injection di kueri', 'Hash kata sandi MD5', 'Kredensial DB hardcoded'],
      },
      {
        id: 'portal-jquery',
        title: 'Order Portal — jQuery',
        stack: 'jQuery Spaghetti',
        files: 4,
        risks: ['Code injection lewat eval()', 'DOM XSS lewat .html()', 'State global window'],
      },
      {
        id: 'payroll-py2',
        title: 'Payroll Engine — Python 2',
        stack: 'Python 2 Legacy',
        files: 4,
        risks: ['eval() pada ekspresi HR', 'Sintaks & pembagian Python 2', 'Driver MySQLdb legacy'],
      },
    ],
    metrics: [
      { value: '3', label: 'Repositori legacy bawaan' },
      { value: '100%', label: 'Paritas lokal deterministik' },
      { value: '0', label: 'Kunci API cloud yang diperlukan' },
    ],
    trustTitle: 'Dirancang untuk migrasi yang deterministik dan dapat diaudit.',
    trust: [
      {
        title: 'Deterministik & Dapat Diaudit',
        body: 'Setiap temuan tertaut ke file dan nomor baris yang tepat. Input yang sama menghasilkan hasil yang sama di setiap eksekusi.',
      },
      {
        title: 'Lokal & Tanpa Kebocoran Data',
        body: 'Analisis statis dan uji paritas berjalan di browser Anda. Tanpa kunci API eksternal atau unggahan cloud wajib.',
      },
      {
        title: 'Siap Strangler-Fig',
        body: 'Memprioritaskan modul berisiko rendah lebih dulu dan menunda titik masuk kritis, sehingga migrasi berjalan bertahap alih-alih penulisan ulang total yang berisiko.',
      },
    ],
  },
  faq: {
    title: 'Ada pertanyaan?',
    titleAccent: 'Ini jawabannya.',
    github: 'Periksa repositori di GitHub',
    cardTitle: 'LogicLift Studio',
    cardStatus: 'Berjalan lokal · 3 repo contoh siap',
    launch: 'Buka Studio',
    map: 'Peta Dependensi',
    items: [
      {
        q: 'Apakah LogicLift mengirim kode sumber legacy saya ke server eksternal?',
        a: 'Tidak. Semua analisis statis, pemetaan grafik dependensi, dan transformasi migrasi deterministik berjalan secara lokal di workspace Anda tanpa unggahan cloud atau telemetri wajib.',
      },
      {
        q: 'Apakah saya memerlukan kunci API AI eksternal untuk menjalankan LogicLift?',
        a: 'Tidak diperlukan kunci API. Semua audit bawaan, pemindaian keamanan, dan pemeriksaan paritas perilaku berjalan deterministik tanpa konfigurasi tambahan. Anda dapat menyambungkan kunci penyedia sendiri secara opsional di Pengaturan Studio.',
      },
      {
        q: 'Bahasa legacy dan stack target modern apa saja yang didukung?',
        a: 'Fixture dan parser bawaan mencakup PHP 5 prosedural, jQuery klasik, dan Python 2, bermigrasi dengan rapi menuju Next.js + TypeScript + Prisma, React + TypeScript, atau FastAPI + Pydantic.',
      },
      {
        q: 'Bisakah saya menganalisis file legacy saya sendiri alih-alih proyek contoh?',
        a: 'Bisa. Buka /explore, pindah ke Custom Workspace, dan unggah file .php, .js, .py, atau .ts—atau tempel cuplikan legacy langsung. Workspace kustom tersimpan secara lokal di browser Anda.',
      },
      {
        q: 'Bagaimana LogicLift membuktikan kode hasil migrasi berperilaku identik?',
        a: 'Untuk setiap aturan bisnis yang diekstrak (diskon, bracket pajak, ambang batas), Migration Studio menghasilkan kasus ekuivalensi input-ke-output yang realistis, membandingkan eksekusi legacy dengan kode termodernisasi, dan melaporkan paritas yang tepat.',
      },
      {
        q: 'Apakah LogicLift mengubah repositori produksi saya secara otomatis?',
        a: 'Tidak pernah. LogicLift berjalan dalam mode audit non-destruktif sehingga tim Anda dapat meninjau diff berdampingan, memverifikasi uji paritas, dan mengekspor blueprint migrasi Strangler-Fig atau bundel .zip sebelum menggabungkan apa pun.',
      },
      {
        q: 'Apakah LogicLift siap di-deploy ke Vercel tanpa database?',
        a: 'Ya. LogicLift dibangun murni di atas Next.js App Router dan TypeScript tanpa binari native atau dependensi SQLite, sehingga menghubungkan repositori GitHub langsung ter-deploy dengan bersih ke Vercel.',
      },
    ],
  },
  footer: {
    ctaLine1: 'Audit stack legacy Anda.',
    ctaLine2: 'Kirim kode modern dengan bukti.',
    ctaPrimary: 'Buka Studio',
    ctaSecondary: 'Buka Peta Dependensi',
    description:
      'Studio arkeologi legacy local-first: analisis, pemetaan, migrasi, dan verifikasi sistem PHP, jQuery, dan Python yang tidak terdokumentasi dengan paritas perilaku deterministik.',
    note: 'Local-first · Mesin deterministik · Tanpa telemetri',
    product: 'PRODUK',
    studio: 'STUDIO',
    resources: 'SUMBER DAYA',
    productLinks: [
      { label: 'Arsitektur', href: '#architecture' },
      { label: 'Alur Kerja', href: '#workflow' },
      { label: 'Diff Langsung', href: '#live-diff' },
      { label: 'Proyek Contoh', href: '#samples' },
      { label: 'FAQ', href: '#faq' },
    ],
    studioLinks: [
      { label: 'Jelajahi Kode', href: '/explore' },
      { label: 'Peta Dependensi', href: '/map' },
      { label: 'Studio Migrasi', href: '/migrate' },
      { label: 'Laporan Kesiapan', href: '/report' },
    ],
    resourcesLinks: [
      { label: 'Repositori GitHub', href: 'https://github.com/hezqilzaidan/logic-lift', external: true },
      { label: 'Tur Terpandu', href: '/explore', external: false },
      { label: 'Deploy di Vercel', href: 'https://vercel.com/docs', external: true },
    ],
    copyright: '© 2026 LogicLift',
    tagline: 'Dibangun untuk modernisasi deterministik',
  },
};

export const LANDING_COPY: Record<Locale, LandingCopy> = { en, id };
