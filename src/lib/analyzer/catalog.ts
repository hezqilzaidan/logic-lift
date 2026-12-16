import type { FindingCategory, FindingKind, LocalizedText, Severity } from '@/lib/types';

export interface RuleSpec {
  kind: FindingKind;
  category: FindingCategory;
  severity: Severity;
  autoFixable: boolean;
  title: LocalizedText;
  why: LocalizedText;
  fix: LocalizedText;
}

const sec = 'security' as const;
const debt = 'debt' as const;

/**
 * Every finding the analyzer can raise. `{x}` placeholders are filled per occurrence.
 * `why` is deliberately one plain sentence for a non-technical reader.
 */
export const CATALOG = {
  'SEC-SQLI': {
    kind: sec, category: 'sql-injection', severity: 'critical', autoFixable: true,
    title: { en: 'SQL built from variables ({tables})', id: 'SQL dirangkai dari variabel ({tables})' },
    why: {
      en: 'Anyone who can type into this field can read, change or delete the records in your database.',
      id: 'Siapa pun yang bisa mengetik di kolom ini dapat membaca, mengubah, atau menghapus data di database Anda.',
    },
    fix: {
      en: 'Rewritten as a parameterized query: values travel separately from the SQL text.',
      id: 'Ditulis ulang sebagai query berparameter: nilai dikirim terpisah dari teks SQL.',
    },
  },
  'SEC-XSS': {
    kind: sec, category: 'xss', severity: 'high', autoFixable: true,
    title: { en: 'Unescaped value written into the page', id: 'Nilai tanpa escape ditulis ke halaman' },
    why: {
      en: 'A customer name or note containing script code would run in the browser of every staff member who opens this page.',
      id: 'Nama atau catatan pelanggan yang berisi kode skrip akan berjalan di browser setiap staf yang membuka halaman ini.',
    },
    fix: {
      en: 'Dynamic values are HTML-escaped (or written as plain text) before they reach the page.',
      id: 'Nilai dinamis di-escape sebagai HTML (atau ditulis sebagai teks biasa) sebelum sampai ke halaman.',
    },
  },
  'SEC-SECRET': {
    kind: sec, category: 'secret', severity: 'critical', autoFixable: true,
    title: { en: 'Hardcoded credential in `{name}`', id: 'Kredensial tertanam di `{name}`' },
    why: {
      en: 'Everyone with a copy of the source code, including past contractors and backups, holds a working password to this system.',
      id: 'Setiap orang yang memiliki salinan kode sumber, termasuk mantan kontraktor dan backup, memegang kata sandi aktif untuk sistem ini.',
    },
    fix: {
      en: 'Moved to an environment variable; rotate the old value because it stays in version history.',
      id: 'Dipindahkan ke environment variable; ganti nilai lama karena tetap tersimpan di riwayat versi.',
    },
  },
  'SEC-EVAL': {
    kind: sec, category: 'code-injection', severity: 'critical', autoFixable: true,
    title: { en: 'eval() runs text as code', id: 'eval() menjalankan teks sebagai kode' },
    why: {
      en: 'Whoever controls this text can make the server or browser run any command they like, with your privileges.',
      id: 'Siapa pun yang mengendalikan teks ini dapat membuat server atau browser menjalankan perintah apa saja dengan hak akses Anda.',
    },
    fix: {
      en: 'Replaced with a safe arithmetic evaluator, or removed where no safe equivalent exists.',
      id: 'Diganti dengan evaluator aritmetika yang aman, atau dihapus jika tidak ada padanan yang aman.',
    },
  },
  'SEC-CMD': {
    kind: sec, category: 'command-injection', severity: 'high', autoFixable: true,
    title: { en: 'Shell command built from a variable (`{name}`)', id: 'Perintah shell dirangkai dari variabel (`{name}`)' },
    why: {
      en: 'A crafted file name or argument could run extra commands on the server that processes your data.',
      id: 'Nama file atau argumen yang direkayasa dapat menjalankan perintah tambahan di server yang memproses data Anda.',
    },
    fix: {
      en: 'Replaced with an argument list that is executed without a shell.',
      id: 'Diganti dengan daftar argumen yang dijalankan tanpa shell.',
    },
  },
  'SEC-INPUT': {
    kind: sec, category: 'unvalidated-input', severity: 'medium', autoFixable: true,
    title: { en: 'Request field `{name}` used without validation', id: 'Field request `{name}` dipakai tanpa validasi' },
    why: {
      en: 'Missing or malformed input reaches business logic directly, which causes wrong totals and hard-to-trace errors.',
      id: 'Input yang kosong atau salah format langsung masuk ke logika bisnis sehingga memicu total yang salah dan error yang sulit dilacak.',
    },
    fix: {
      en: 'Read through a typed request object with a required-field check at the top of the handler.',
      id: 'Dibaca melalui objek request bertipe dengan pemeriksaan field wajib di awal handler.',
    },
  },
  'SEC-INPUT-EXT': {
    kind: sec, category: 'unvalidated-input', severity: 'medium', autoFixable: false,
    title: { en: 'External input `{name}` used without validation', id: 'Input eksternal `{name}` dipakai tanpa validasi' },
    why: {
      en: 'Values from the address bar or command line are trusted as-is, so a typo or a crafted link changes how the program behaves.',
      id: 'Nilai dari address bar atau command line dipercaya begitu saja, sehingga salah ketik atau tautan rekayasa mengubah perilaku program.',
    },
    fix: {
      en: 'Needs a manual decision: validate the value where it enters the program.',
      id: 'Perlu keputusan manual: validasi nilai di titik masuknya ke program.',
    },
  },
  'SEC-CRYPTO': {
    kind: sec, category: 'weak-crypto', severity: 'high', autoFixable: false,
    title: { en: 'Weak hash `{name}` used for passwords', id: 'Hash lemah `{name}` dipakai untuk kata sandi' },
    why: {
      en: 'If the user table ever leaks, these passwords can be recovered in minutes with free tools.',
      id: 'Jika tabel pengguna bocor, kata sandi ini bisa dipulihkan dalam hitungan menit dengan alat gratis.',
    },
    fix: {
      en: 'Not auto-fixed: switching to bcrypt/argon2 needs a re-hash strategy for existing users.',
      id: 'Tidak diperbaiki otomatis: beralih ke bcrypt/argon2 membutuhkan strategi hash ulang untuk pengguna lama.',
    },
  },
  'DEBT-COMPLEXITY': {
    kind: debt, category: 'complexity', severity: 'medium', autoFixable: false,
    title: { en: '`{name}` has {n} decision paths', id: '`{name}` memiliki {n} jalur keputusan' },
    why: {
      en: 'Each extra branch is another case nobody tests by hand, so changes here are the most likely to break billing quietly.',
      id: 'Setiap cabang tambahan adalah kasus yang tidak diuji manual, sehingga perubahan di sini paling berisiko merusak perhitungan secara diam-diam.',
    },
    fix: {
      en: 'Logic is preserved as-is and covered by parity tests; split it after the migration is verified.',
      id: 'Logika dipertahankan apa adanya dan dicakup uji paritas; pecah setelah migrasi terverifikasi.',
    },
  },
  'DEBT-NESTING': {
    kind: debt, category: 'nesting', severity: 'medium', autoFixable: false,
    title: { en: '`{name}` is nested {n} levels deep', id: '`{name}` bersarang hingga {n} tingkat' },
    why: {
      en: 'Deeply nested code hides which conditions apply together, so developers misread the rule they are changing.',
      id: 'Kode yang bersarang dalam menyembunyikan kondisi mana yang berlaku bersamaan, sehingga developer salah membaca aturan yang diubah.',
    },
    fix: {
      en: 'Kept structurally identical for parity; flatten with early returns once tests are green.',
      id: 'Struktur dipertahankan demi paritas; ratakan dengan early return setelah uji lulus.',
    },
  },
  'DEBT-CALLBACK': {
    kind: debt, category: 'callback-nesting', severity: 'medium', autoFixable: true,
    title: { en: 'Callbacks nested {n} levels deep', id: 'Callback bersarang hingga {n} tingkat' },
    why: {
      en: 'When one step of this chain fails, later steps are silently skipped and customers see a page that never finishes.',
      id: 'Jika satu langkah dalam rantai ini gagal, langkah berikutnya dilewati diam-diam dan pelanggan melihat halaman yang tidak pernah selesai.',
    },
    fix: {
      en: 'Flattened into sequential async/await steps with explicit error handling.',
      id: 'Diratakan menjadi langkah async/await berurutan dengan penanganan error yang eksplisit.',
    },
  },
  'DEBT-GLOBAL': {
    kind: debt, category: 'global-state', severity: 'medium', autoFixable: true,
    title: { en: 'Shared mutable global `{name}`', id: 'Global bersama yang dapat diubah: `{name}`' },
    why: {
      en: 'Any part of the program can change this value at any time, so bugs appear far away from the code that caused them.',
      id: 'Bagian mana pun dari program bisa mengubah nilai ini kapan saja, sehingga bug muncul jauh dari kode penyebabnya.',
    },
    fix: {
      en: 'Moved into one explicit, exported state object so every read and write is visible.',
      id: 'Dipindahkan ke satu objek state eksplisit yang diekspor sehingga setiap baca dan tulis terlihat.',
    },
  },
  'DEBT-DEAD': {
    kind: debt, category: 'dead-code', severity: 'low', autoFixable: false,
    title: { en: '`{name}` is never called', id: '`{name}` tidak pernah dipanggil' },
    why: {
      en: 'You pay to migrate, test and maintain a rule that the business may have retired years ago.',
      id: 'Anda membayar untuk memigrasikan, menguji, dan memelihara aturan yang mungkin sudah dipensiunkan bisnis bertahun-tahun lalu.',
    },
    fix: {
      en: 'Migrated but flagged: confirm with the business owner, then delete.',
      id: 'Tetap dimigrasikan tetapi ditandai: konfirmasi ke pemilik bisnis, lalu hapus.',
    },
  },
  'DEBT-UNREACHABLE': {
    kind: debt, category: 'dead-code', severity: 'low', autoFixable: false,
    title: { en: 'Code after a return can never run', id: 'Kode setelah return tidak akan pernah berjalan' },
    why: {
      en: 'Readers assume this code does something, which leads to wrong conclusions about how the system behaves.',
      id: 'Pembaca mengira kode ini berfungsi, sehingga menarik kesimpulan yang salah tentang perilaku sistem.',
    },
    fix: {
      en: 'Carried over unchanged and flagged for removal.',
      id: 'Dibawa apa adanya dan ditandai untuk dihapus.',
    },
  },
  'DEBT-DEPRECATED': {
    kind: debt, category: 'deprecated-api', severity: 'medium', autoFixable: true,
    title: { en: 'Deprecated: {name}', id: 'Usang: {name}' },
    why: {
      en: 'This only works on an out-of-support runtime that no longer receives security patches and cannot be upgraded in place.',
      id: 'Ini hanya berjalan di runtime yang sudah tidak didukung, tidak lagi menerima patch keamanan, dan tidak bisa di-upgrade langsung.',
    },
    fix: {
      en: 'Replaced with the supported equivalent of the target stack.',
      id: 'Diganti dengan padanan yang didukung pada stack tujuan.',
    },
  },
  'DEBT-INTDIV': {
    kind: debt, category: 'deprecated-api', severity: 'medium', autoFixable: true,
    title: { en: 'Python 2 integer division decides the result', id: 'Pembagian integer Python 2 menentukan hasil' },
    why: {
      en: 'The calculation silently rounds down today; a naive upgrade would start paying fractions and change every payslip.',
      id: 'Perhitungan ini diam-diam membulatkan ke bawah; upgrade yang naif akan mulai membayar pecahan dan mengubah setiap slip gaji.',
    },
    fix: {
      en: 'Made explicit as floor division so the rounding-down behaviour survives the migration.',
      id: 'Dibuat eksplisit sebagai pembagian floor sehingga perilaku pembulatan ke bawah tetap bertahan setelah migrasi.',
    },
  },
  'DEBT-MIXED': {
    kind: debt, category: 'mixed-concerns', severity: 'medium', autoFixable: false,
    title: { en: 'Page markup, SQL and business logic in one file', id: 'Markup halaman, SQL, dan logika bisnis dalam satu file' },
    why: {
      en: 'A designer changing a label and a developer changing a price rule edit the same file, so each release risks both.',
      id: 'Desainer yang mengubah label dan developer yang mengubah aturan harga mengedit file yang sama, sehingga setiap rilis berisiko pada keduanya.',
    },
    fix: {
      en: 'The handler now returns its output and queries go through one data layer; splitting the view remains a manual step.',
      id: 'Handler kini mengembalikan output dan query melewati satu lapisan data; pemisahan view tetap langkah manual.',
    },
  },
  'DEBT-LONG': {
    kind: debt, category: 'long-function', severity: 'low', autoFixable: false,
    title: { en: '`{name}` is {n} lines long', id: '`{name}` sepanjang {n} baris' },
    why: {
      en: 'Long routines do several jobs at once, which makes every change slower to review and riskier to ship.',
      id: 'Rutin yang panjang mengerjakan beberapa hal sekaligus, sehingga setiap perubahan lebih lambat ditinjau dan lebih berisiko dirilis.',
    },
    fix: {
      en: 'Kept as one unit for parity; extract steps after the migration is verified.',
      id: 'Dipertahankan sebagai satu unit demi paritas; pisahkan langkah-langkahnya setelah migrasi terverifikasi.',
    },
  },
  'DEBT-MAGIC': {
    kind: debt, category: 'magic-number', severity: 'low', autoFixable: false,
    title: { en: 'Unnamed business numbers in `{name}`: {values}', id: 'Angka bisnis tanpa nama di `{name}`: {values}' },
    why: {
      en: 'Nobody can tell from the code whether these numbers are a tax rate, a policy limit or a typo, and the same value may be copied elsewhere.',
      id: 'Tidak ada yang tahu dari kodenya apakah angka ini tarif pajak, batas kebijakan, atau salah ketik, dan nilai yang sama mungkin disalin di tempat lain.',
    },
    fix: {
      en: 'Values are preserved exactly and listed as business rules; name them as constants after review.',
      id: 'Nilai dipertahankan persis dan didaftarkan sebagai aturan bisnis; beri nama sebagai konstanta setelah ditinjau.',
    },
  },
  'DEBT-UNPARSED': {
    kind: debt, category: 'unparsed', severity: 'medium', autoFixable: false,
    title: { en: 'Statement the engine could not interpret', id: 'Pernyataan yang tidak dapat ditafsirkan mesin' },
    why: {
      en: 'This line is outside what the tool can verify, so a person has to migrate and test it by hand.',
      id: 'Baris ini di luar kemampuan verifikasi alat, sehingga seseorang harus memigrasikan dan mengujinya secara manual.',
    },
    fix: {
      en: 'Carried into the output as a clearly marked TODO; nothing is dropped silently.',
      id: 'Dibawa ke output sebagai TODO yang ditandai jelas; tidak ada yang dihapus diam-diam.',
    },
  },
} satisfies Record<string, RuleSpec>;

export type RuleId = keyof typeof CATALOG;

export function fill(text: LocalizedText, vars: Record<string, string | number>): LocalizedText {
  const apply = (s: string) => s.replace(/\{(\w+)\}/g, (_, key: string) => String(vars[key] ?? ''));
  return { en: apply(text.en), id: apply(text.id) };
}
