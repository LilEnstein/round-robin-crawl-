import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseResultTable, toRecords } from '../../phase3/result-parser';
import { SqliteStore } from '../store-sqlite';
import type { MstRecord } from '../../phase3/result-parser';
import type { TargetInput } from '../store';

/** Mọi test chạy trên SQLite `:memory:` — nhanh, không để lại file, KHÔNG chạm mạng. */
const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURE = join(HERE, '..', '..', 'phase3', 'fixtures', 'result-sample.html');

const store = () => new SqliteStore(':memory:');
const input = (key: string, source = 'a.csv'): TargetInput => ({
  lookupKey: key,
  keyType: 'mst',
  source,
});
const rec = (over: Partial<MstRecord> = {}): MstRecord => ({
  stt: '1',
  mst: '0101248141',
  name: 'CÔNG TY A',
  address: 'Hà Nội',
  taxOffice: 'Thuế Hà Nội',
  status: 'NNT đang hoạt động',
  ...over,
});
const countOf = (s: SqliteStore, table: string) =>
  Number((s.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n);
const row = (s: SqliteStore, id: number) =>
  s.db.prepare('SELECT * FROM targets WHERE id=?').get(id) as Record<string, unknown>;

describe('ingest — I7 idempotency', () => {
  it('nạp cùng input hai lần ⇒ không sinh dòng trùng (DoD-1)', async () => {
    const s = store();
    expect(await s.ingest([input('1'), input('2')])).toBe(2);
    expect(await s.ingest([input('1'), input('2')])).toBe(0);
    expect(countOf(s, 'targets')).toBe(2);
  });

  it('nạp lại KHÔNG reset status/attempts của mã đã chạy xong', async () => {
    const s = store();
    await s.ingest([input('1')]);
    const t = await s.claim('w1', 60);
    await s.finish(t!.id, 'done');

    await s.ingest([input('1')]);

    expect(row(s, t!.id).status).toBe('done');
    expect(row(s, t!.id).attempts).toBe(1);
  });

  it('cùng khoá nhưng khác `source` là hai target khác nhau', async () => {
    const s = store();
    expect(await s.ingest([input('1', 'a.csv'), input('1', 'b.csv')])).toBe(2);
  });
});

describe('claim — hàng đợi & lease (§7.6)', () => {
  it('hai lần claim liên tiếp ra hai target KHÁC nhau', async () => {
    const s = store();
    await s.ingest([input('1'), input('2')]);
    const a = await s.claim('w1', 60);
    const b = await s.claim('w2', 60);
    expect(a!.id).not.toBe(b!.id);
    expect(await s.claim('w3', 60)).toBeNull();
  });

  it('claim tăng attempts và trả về giá trị SAU khi tăng', async () => {
    const s = store();
    await s.ingest([input('1')]);
    expect((await s.claim('w1', 60))!.attempts).toBe(1);
    await s.release(1);
    expect((await s.claim('w1', 60))!.attempts).toBe(2);
  });

  it('lease hết hạn ⇒ nhặt lại được target của worker đã chết (DoD-3)', async () => {
    const s = store();
    await s.ingest([input('1')]);
    const a = await s.claim('w-chet', -1); // lease đặt vào QUÁ KHỨ = worker đã chết
    expect(await s.claim('w-song', 60)).toMatchObject({ id: a!.id });
  });

  it('target `done`/`not_found` KHÔNG bao giờ bị claim lại', async () => {
    const s = store();
    await s.ingest([input('1'), input('2')]);
    await s.finish((await s.claim('w', 60))!.id, 'done');
    await s.finish((await s.claim('w', 60))!.id, 'not_found');
    expect(await s.claim('w', 60)).toBeNull();
  });

  it('release trả target về hàng đợi; undoAttempt hoàn lại lần thử đã trừ', async () => {
    const s = store();
    await s.ingest([input('1')]);
    const t = await s.claim('w', 60);
    await s.release(t!.id, { undoAttempt: true });
    expect(row(s, t!.id).status).toBe('pending');
    expect(row(s, t!.id).attempts).toBe(0);
  });

  it('RATE_LIMITED không tính vào attempts, và resumePaused đưa về pending (§7.5)', async () => {
    const s = store();
    await s.ingest([input('1')]);
    const t = await s.claim('w', 60);
    await s.finish(t!.id, 'paused', { undoAttempt: true, error: 'RATE_LIMITED' });
    expect(row(s, t!.id).attempts).toBe(0);

    expect(await s.resumePaused()).toBe(1);
    expect(row(s, t!.id).status).toBe('pending');
  });
});

describe('saveRaw — I9', () => {
  it('cùng attempt_no ⇒ ĐÈ, không phình DB', async () => {
    const s = store();
    await s.ingest([input('1')]);
    await s.saveRaw(1, 1, 'CAPTCHA_WRONG', null, '<html>1</html>');
    await s.saveRaw(1, 1, 'SUCCESS', 200, '<html>2</html>');
    expect(countOf(s, 'raw_responses')).toBe(1);

    const [raw] = await s.successRaws();
    expect(raw.body).toBe('<html>2</html>');
  });

  it('attempt khác nhau ⇒ giữ đủ vết từng lần thử', async () => {
    const s = store();
    await s.ingest([input('1')]);
    await s.saveRaw(1, 1, 'CAPTCHA_WRONG', null, 'a');
    await s.saveRaw(1, 2, 'SUCCESS', null, 'b');
    expect(countOf(s, 'raw_responses')).toBe(2);
    expect(await s.successRaws()).toHaveLength(1); // chỉ SUCCESS mới đem đi reparse
  });
});

describe('upsertTaxpayers — I7', () => {
  it('UPSERT cùng bản ghi hai lần ⇒ 1 dòng, dữ liệu được cập nhật (DoD-2)', async () => {
    const s = store();
    await s.ingest([input('0101248141')]);
    await s.upsertTaxpayers(1, [rec()]);
    await s.upsertTaxpayers(1, [rec({ name: 'TÊN MỚI' })]);

    expect(countOf(s, 'taxpayers')).toBe(1);
    const [r] = await s.exportRows();
    expect(r.name).toBe('TÊN MỚI');
  });

  it('KHÔNG đè target_id — giữ lượt tra ĐẦU TIÊN tìm ra NNT này', async () => {
    const s = store();
    await s.ingest([input('a'), input('b')]);
    await s.upsertTaxpayers(1, [rec()]);
    await s.upsertTaxpayers(2, [rec()]);

    const t = s.db.prepare('SELECT target_id FROM taxpayers').get() as { target_id: number };
    expect(t.target_id).toBe(1);
    expect(countOf(s, 'lookup_hits')).toBe(2); // nhưng vẫn ghi nhận CẢ HAI lượt tra
  });

  it('MST dạng `…-001` vào bảng chi nhánh và nối đúng đơn vị chủ quản', async () => {
    const s = store();
    await s.ingest([input('0108438085')]);
    const records = toRecords(parseResultTable(readFileSync(FIXTURE, 'utf8')));

    expect(await s.upsertTaxpayers(1, records)).toBe(2);
    expect(countOf(s, 'taxpayers')).toBe(1);
    expect(countOf(s, 'taxpayer_branches')).toBe(1);

    const b = s.db
      .prepare('SELECT parent_id, branch_tax_id FROM taxpayer_branches')
      .get() as { parent_id: number; branch_tax_id: string };
    expect(b.branch_tax_id).toBe('0108438085-001');
    // Trang trả chi nhánh TRƯỚC công ty mẹ ⇒ store phải sắp lại thì mới nối được parent_id.
    expect(b.parent_id).toBe(1);
  });

  it('bỏ qua dòng không có MST', async () => {
    const s = store();
    await s.ingest([input('1')]);
    expect(await s.upsertTaxpayers(1, [rec({ mst: '' })])).toBe(0);
  });
});

describe('counts & exportRows', () => {
  it('counts đếm theo status', async () => {
    const s = store();
    await s.ingest([input('1'), input('2')]);
    await s.finish((await s.claim('w', 60))!.id, 'done');
    expect(await s.counts()).toEqual({ done: 1, pending: 1 });
  });

  it('exportRows lọc theo source', async () => {
    const s = store();
    await s.ingest([input('1', 'a.csv'), input('2', 'b.csv')]);
    await s.upsertTaxpayers(1, [rec({ mst: '111' })]);
    await s.upsertTaxpayers(2, [rec({ mst: '222' })]);

    expect(await s.exportRows()).toHaveLength(2);
    expect((await s.exportRows({ source: 'b.csv' })).map((r) => r.taxId)).toEqual(['222']);
  });
});
