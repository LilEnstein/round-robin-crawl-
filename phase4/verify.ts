import './env-init'; // ⬅ PHẢI ĐỨNG ĐẦU
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { toRecords, parseResultTable } from '../phase3/result-parser';
import { main as exportMain } from './export';
import { main as ingestMain } from './ingest';
import { reparse } from './reparse';
import { SqliteStore } from './store-sqlite';

/**
 * NGHIỆM THU KHÔNG CẦN MẠNG — chứng minh DoD-1..5 của PHASE4_PLAN.md §1.
 *
 * Vì sao có file này: `npm test` chạy trên hàng chục test nhỏ, đọc log rất khó thấy "nó có
 * thật sự làm được việc không". File này chạy ĐÚNG code sản xuất (`ingest.ts`, `store-sqlite.ts`,
 * `reparse.ts`, `export.ts` — KHÔNG có test double nào) trên một DB tạm, rồi in ra **con số đo
 * được** cho từng lời hứa. Bạn không phải tin ai, chỉ cần đọc cột "đo được".
 *
 * Nó KHÔNG chứng minh được phần cần mạng (tra cứu thật, 429, resume giữa batch thật) —
 * xem phase4/README.md §"Làm sao biết nó chạy thật" cho hai mức còn lại.
 *
 *   npm run verify
 */

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, 'verify-out');
const DB = join(OUT, 'verify.db');
const INPUT = join(OUT, 'input.csv');
const CSV = join(OUT, 'ket-qua.csv');
const FIXTURE = join(HERE, '..', 'phase3', 'fixtures', 'result-sample.html');

const results: { ok: boolean; name: string; measured: string }[] = [];

const check = (name: string, ok: boolean, measured: string) => {
  results.push({ ok, name, measured });
  console.log(`${ok ? '✅' : '❌'} ${name}\n     đo được: ${measured}`);
};

export async function main(): Promise<void> {
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  process.env.DB_DRIVER = 'sqlite';
  process.env.DB_PATH = DB;

  writeFileSync(
    INPUT,
    'MST,Tên\n0101248141,CÔNG TY A\n0108438085, KALAPA\n0101 248 141\n# ghi chú\n',
    'utf8',
  );
  console.log(`\nDB tạm: ${DB}\nInput tạm: ${INPUT}\n`);

  // ── DoD-1: nạp input hai lần không sinh dòng trùng ────────────────────────────────
  console.log('── DoD-1 — nạp input hai lần ─────────────────────────────');
  await ingestMain(INPUT);
  await ingestMain(INPUT);
  const s1 = new SqliteStore(DB);
  const targets = s1.db.prepare('SELECT lookup_key FROM targets ORDER BY id').all() as {
    lookup_key: string;
  }[];
  check(
    'DoD-1 nạp 2 lần ⇒ vẫn 2 target (dòng lặp trong file cũng bị khử)',
    targets.length === 2,
    `${targets.length} target: ${targets.map((t) => t.lookup_key).join(', ')}`,
  );

  // ── DoD-2: UPSERT — tra lại không nhân bản bản ghi ────────────────────────────────
  console.log('\n── DoD-2 — ghi kết quả hai lần ───────────────────────────');
  const html = readFileSync(FIXTURE, 'utf8');
  const recs = toRecords(parseResultTable(html));
  const t = await s1.claim('verify', 60);
  await s1.saveRaw(t!.id, t!.attempts, 'SUCCESS', 200, html); // I9: lưu HTML thô trước
  await s1.upsertTaxpayers(t!.id, recs);
  await s1.upsertTaxpayers(t!.id, recs); // lần 2: phải KHÔNG thêm dòng
  await s1.finish(t!.id, 'done');

  const n1 = (s1.db.prepare('SELECT COUNT(*) AS n FROM taxpayers').get() as { n: number }).n;
  const nb = (s1.db.prepare('SELECT COUNT(*) AS n FROM taxpayer_branches').get() as { n: number }).n;
  check(
    'DoD-2 UPSERT 2 lần ⇒ không nhân bản (1 NNT + 1 chi nhánh, không phải 2+2)',
    Number(n1) === 1 && Number(nb) === 1,
    `taxpayers=${n1}, taxpayer_branches=${nb}`,
  );

  const link = s1.db
    .prepare('SELECT parent_id, branch_tax_id FROM taxpayer_branches')
    .get() as { parent_id: number; branch_tax_id: string };
  check(
    'Chi nhánh nối đúng đơn vị chủ quản (dù trang trả chi nhánh TRƯỚC công ty mẹ)',
    Number(link.parent_id) === 1,
    `${link.branch_tax_id} → parent_id=${link.parent_id}`,
  );

  // ── DoD-3: resume — lease hết hạn thì nhặt lại được việc của worker đã chết ───────
  console.log('\n── DoD-3 — worker chết giữa chừng ────────────────────────');
  const dead = await s1.claim('worker-se-chet', -1); // lease đặt vào QUÁ KHỨ = đã chết
  const before = s1.db.prepare('SELECT status FROM targets WHERE id=?').get(dead!.id) as {
    status: string;
  };
  const rescued = await s1.claim('worker-moi', 60);
  check(
    'DoD-3 target kẹt `in_progress` được worker mới nhặt lại sau khi hết lease',
    before.status === 'in_progress' && rescued?.id === dead!.id,
    `target #${dead!.id} đang '${before.status}' → worker-moi claim lại được: ${rescued?.id === dead!.id}`,
  );
  await s1.release(rescued!.id, { undoAttempt: true });

  const doneNotReclaimed = await s1.claim('worker-3', 60);
  check(
    'Target `done` KHÔNG bao giờ bị tra lại (không bắn lại lên server)',
    doneNotReclaimed?.id !== t!.id,
    `claim tiếp ra target #${doneNotReclaimed?.id ?? 'null'}, target done là #${t!.id}`,
  );
  await s1.release(doneNotReclaimed!.id, { undoAttempt: true });

  // ── DoD-4: reparse — dựng lại dữ liệu từ HTML đã lưu, 0 request mạng ──────────────
  console.log('\n── DoD-4 — parse lại từ HTML đã lưu ──────────────────────');
  s1.db.prepare('DELETE FROM lookup_hits').run();
  s1.db.prepare('DELETE FROM taxpayer_branches').run();
  s1.db.prepare('DELETE FROM taxpayers').run(); // xoá sạch dữ liệu đã parse
  const wiped = (s1.db.prepare('SELECT COUNT(*) AS n FROM taxpayers').get() as { n: number }).n;
  const { pages, records } = await reparse(s1, false);
  const back = (s1.db.prepare('SELECT COUNT(*) AS n FROM taxpayers').get() as { n: number }).n;
  check(
    'DoD-4 xoá sạch taxpayers rồi reparse ⇒ dựng lại được, KHÔNG gọi mạng',
    Number(wiped) === 0 && Number(back) === 1 && records === 2,
    `trước reparse=${wiped} → sau=${back} (từ ${pages} trang HTML, ${records} bản ghi)`,
  );
  await s1.close();

  // ── DoD-5: export — CSV khớp DB, có BOM cho Excel ────────────────────────────────
  console.log('\n── DoD-5 — xuất CSV ──────────────────────────────────────');
  await exportMain(CSV);
  const csv = readFileSync(CSV, 'utf8');
  const dataLines = csv.trimEnd().split('\r\n').length - 1; // trừ dòng tiêu đề
  check(
    'DoD-5 CSV có BOM UTF-8 (Excel không vỡ tiếng Việt) và số dòng khớp DB',
    csv.startsWith('﻿') && dataLines === Number(back),
    `BOM=${csv.startsWith('﻿')}, dòng dữ liệu=${dataLines}, taxpayers trong DB=${back}`,
  );

  // ── Tổng kết ─────────────────────────────────────────────────────────────────────
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${'─'.repeat(60)}`);
  console.log(`${results.length - failed.length}/${results.length} mục đạt.`);
  console.log(`\nTự kiểm tra lại bằng mắt (không cần tin script này):`);
  console.log(`  DB   : ${DB}`);
  console.log(`  CSV  : ${CSV}`);
  console.log(`  Lệnh : npx tsx -e "import {DatabaseSync} from 'node:sqlite';` +
    ` const d=new DatabaseSync('${DB.replace(/\\/g, '\\\\')}');` +
    ` console.log(d.prepare('SELECT * FROM taxpayers').all())"`);
  console.log(`  (thêm cờ --experimental-sqlite nếu Node < 24)`);

  if (failed.length) {
    console.error(`\n❌ HỎNG: ${failed.map((f) => f.name).join(' | ')}`);
    process.exit(1);
  }
  console.log('\n✅ Toàn bộ phần KHÔNG CẦN MẠNG đã được chứng minh.');
  console.log('   Phần cần mạng (tra thật, 429, resume giữa batch): xem README.md mục "Làm sao biết nó chạy thật".');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error('LỖI:', e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
