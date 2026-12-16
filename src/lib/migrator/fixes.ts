import type { AppliedFix, FixCategory, LocalizedText, TargetInfo, TargetStack, UnresolvedItem } from '@/lib/types';
import { uniqueSorted } from './util';

interface FixText {
  security: boolean;
  title: LocalizedText;
  detail: LocalizedText;
}

export const FIX_CATALOG: Record<FixCategory, FixText> = {
  sql: {
    security: true,
    title: { en: 'SQL is parameterised', id: 'SQL diparameterisasi' },
    detail: {
      en: 'Values are sent to the database separately from the SQL text, so user input can no longer change the query.',
      id: 'Nilai dikirim ke basis data terpisah dari teks SQL, sehingga input pengguna tidak lagi dapat mengubah kueri.',
    },
  },
  secret: {
    security: true,
    title: { en: 'Secrets moved to environment variables', id: 'Rahasia dipindahkan ke variabel lingkungan' },
    detail: {
      en: 'Passwords and keys are read from the environment at start-up instead of being stored in the source code.',
      id: 'Kata sandi dan kunci dibaca dari lingkungan saat aplikasi dimulai, bukan disimpan di kode sumber.',
    },
  },
  eval: {
    security: true,
    title: { en: 'eval() replaced by a safe arithmetic parser', id: 'eval() diganti dengan parser aritmetika yang aman' },
    detail: {
      en: 'Text is no longer executed as code; only numbers and + - * / are accepted, anything else is rejected.',
      id: 'Teks tidak lagi dijalankan sebagai kode; hanya angka dan + - * / yang diterima, selain itu ditolak.',
    },
  },
  xss: {
    security: true,
    title: { en: 'Output is HTML-escaped', id: 'Keluaran di-escape sebagai HTML' },
    detail: {
      en: 'Every dynamic value written into a page is escaped, so stored or submitted text cannot run as script.',
      id: 'Setiap nilai dinamis yang ditulis ke halaman di-escape, sehingga teks tersimpan atau terkirim tidak dapat berjalan sebagai skrip.',
    },
  },
  input: {
    security: true,
    title: { en: 'Request input is validated', id: 'Input permintaan divalidasi' },
    detail: {
      en: 'Request fields are read through typed accessors that reject missing or malformed values before they are used.',
      id: 'Field permintaan dibaca melalui aksesor bertipe yang menolak nilai kosong atau tidak valid sebelum digunakan.',
    },
  },
  command: {
    security: true,
    title: { en: 'Shell command replaced by an argument list', id: 'Perintah shell diganti dengan daftar argumen' },
    detail: {
      en: 'The program is started directly with separate arguments, so a file name can no longer inject extra commands.',
      id: 'Program dijalankan langsung dengan argumen terpisah, sehingga nama berkas tidak dapat menyisipkan perintah tambahan.',
    },
  },
  equality: {
    security: false,
    title: { en: 'Strict comparisons', id: 'Perbandingan ketat' },
    detail: {
      en: 'Loose == comparisons became strict ones, removing surprising type conversions such as "0" equalling false.',
      id: 'Perbandingan longgar == menjadi ketat, menghilangkan konversi tipe yang mengejutkan seperti "0" dianggap sama dengan false.',
    },
  },
  division: {
    security: false,
    title: { en: 'Integer division made explicit', id: 'Pembagian bilangan bulat dibuat eksplisit' },
    detail: {
      en: 'Divisions that silently dropped the remainder in the legacy runtime now floor explicitly, so results stay identical.',
      id: 'Pembagian yang diam-diam membuang sisa pada runtime lama kini dibulatkan ke bawah secara eksplisit, sehingga hasil tetap identik.',
    },
  },
  rounding: {
    security: false,
    title: { en: 'Rounding behaviour preserved', id: 'Perilaku pembulatan dipertahankan' },
    detail: {
      en: 'Money is rounded half away from zero exactly as before, instead of the banker\u2019s rounding of the new runtime.',
      id: 'Nilai uang dibulatkan setengah menjauhi nol persis seperti sebelumnya, bukan pembulatan bankir milik runtime baru.',
    },
  },
  logging: {
    security: false,
    title: { en: 'Structured logging', id: 'Logging terstruktur' },
    detail: {
      en: 'Ad-hoc print statements became levelled log calls that can be filtered and shipped to monitoring.',
      id: 'Pernyataan print ad-hoc menjadi panggilan log berlevel yang dapat difilter dan dikirim ke pemantauan.',
    },
  },
  scope: {
    security: false,
    title: { en: 'Global state contained', id: 'State global dibatasi' },
    detail: {
      en: 'Shared mutable variables live in one explicit module state object, and local variables are block-scoped.',
      id: 'Variabel bersama yang dapat berubah berada dalam satu objek state modul yang eksplisit, dan variabel lokal ber-cakupan blok.',
    },
  },
  deprecated: {
    security: false,
    title: { en: 'Removed APIs replaced', id: 'API yang sudah dihapus diganti' },
    detail: {
      en: 'Calls to APIs that no longer exist in supported runtimes were replaced with maintained equivalents.',
      id: 'Panggilan ke API yang sudah tidak ada di runtime yang didukung diganti dengan padanan yang masih dipelihara.',
    },
  },
  types: {
    security: false,
    title: { en: 'Static types added', id: 'Tipe statis ditambahkan' },
    detail: {
      en: 'Parameters, return values and record shapes are typed, so wrong data is caught before the code runs.',
      id: 'Parameter, nilai kembalian, dan bentuk record diberi tipe, sehingga data yang salah tertangkap sebelum kode berjalan.',
    },
  },
  async: {
    security: false,
    title: { en: 'Callbacks flattened to async/await', id: 'Callback diratakan menjadi async/await' },
    detail: {
      en: 'Nested callbacks became sequential async code with one error path, which is easier to read and test.',
      id: 'Callback bersarang menjadi kode async berurutan dengan satu jalur galat, yang lebih mudah dibaca dan diuji.',
    },
  },
};

const ORDER: FixCategory[] = [
  'sql', 'secret', 'eval', 'command', 'xss', 'input', 'equality', 'division', 'rounding', 'scope', 'async', 'deprecated', 'logging', 'types',
];

/** Collects fixes and open items for one file while the passes run. */
export class FixLog {
  private readonly hits = new Map<FixCategory, number[]>();
  private readonly open: UnresolvedItem[] = [];

  constructor(readonly file: string) {}

  add(category: FixCategory, line: number): void {
    this.hits.set(category, [...(this.hits.get(category) ?? []), line]);
  }

  has(category: FixCategory): boolean {
    return this.hits.has(category);
  }

  unresolved(kind: UnresolvedItem['kind'], line: number, detail: string): void {
    if (!this.open.some((u) => u.kind === kind && u.detail === detail && u.line === line)) this.open.push({ kind, line, detail });
  }

  fixes(): AppliedFix[] {
    return ORDER.filter((c) => this.hits.has(c)).map((category) => ({
      id: `${category}:${this.file}`,
      category,
      security: FIX_CATALOG[category].security,
      title: FIX_CATALOG[category].title,
      detail: FIX_CATALOG[category].detail,
      lines: uniqueSorted((this.hits.get(category) ?? []).filter((l) => l > 0)),
    }));
  }

  openItems(): UnresolvedItem[] {
    return [...this.open].sort((a, b) => a.line - b.line);
  }
}

export const TARGETS: TargetInfo[] = [
  {
    id: 'nextjs-prisma',
    label: 'Next.js + TypeScript + Prisma',
    language: 'typescript',
    extension: 'ts',
    description: {
      en: 'Typed server modules with route handlers and parameterised queries through Prisma.',
      id: 'Modul server bertipe dengan route handler dan kueri berparameter melalui Prisma.',
    },
  },
  {
    id: 'react-ts',
    label: 'React + TypeScript',
    language: 'typescript',
    extension: 'ts',
    description: {
      en: 'Typed, framework-neutral modules for a React front end; data access goes through an injectable client.',
      id: 'Modul bertipe yang netral-framework untuk front end React; akses data melalui klien yang dapat disuntikkan.',
    },
  },
  {
    id: 'fastapi-pydantic',
    label: 'FastAPI + Pydantic',
    language: 'python',
    extension: 'py',
    description: {
      en: 'Python 3 modules with Pydantic models, validated calls and parameterised queries.',
      id: 'Modul Python 3 dengan model Pydantic, pemanggilan tervalidasi, dan kueri berparameter.',
    },
  },
];

export function targetInfo(id: TargetStack): TargetInfo {
  return TARGETS.find((t) => t.id === id) ?? TARGETS[0];
}
