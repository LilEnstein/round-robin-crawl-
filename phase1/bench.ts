import { appendFileSync } from 'node:fs';
import { HumanInLoopSolver, MstLookupPipeline, type ResultKind } from './pipeline';

/**
 * Đo trung bình số POST cần thử để trúng node — thay bảng ghi tay của PHASE1_RUNBOOK.md §9.
 * Người vẫn tự nhập từng captcha qua HumanInLoopSolver (giữ đúng tinh thần REVIEW GATE); script
 * chỉ tổng hợp số liệu và ghi log để so sánh trước/sau khi bật keepAlive (ARCHITECTURE.md §2.3).
 *
 *   npx tsx bench.ts 0101248141        # N=15 lượt mặc định, không proxy
 *   PROXY_URL=... npx tsx bench.ts 0101248141 15   # lặp lại qua proxy để so sánh
 */
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

type Row = { i: number; node: string | null; tries: number; kind: ResultKind; proxyUsed: boolean; ts: number };

const median = (nums: number[]): number => {
    const s = [...nums].sort((a, b) => a - b);
    const mid = Math.floor(s.length / 2);
    return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};

const avg = (xs: number[]): number => xs.reduce((a, b) => a + b, 0) / xs.length;

function printSummary(rows: Row[], requested: number): void {
    if (!rows.length) {
        console.log('\nKhông có lượt nào hoàn tất.');
        return;
    }
    const tries = rows.map((r) => r.tries);
    const withProxy = rows.filter((r) => r.proxyUsed);
    const noProxy = rows.filter((r) => !r.proxyUsed);
    const ok = rows.filter((r) => r.kind === 'SUCCESS' || r.kind === 'NOT_FOUND').length;

    console.log(`\n### Tổng hợp (${rows.length}/${requested} lượt hoàn tất)\n`);
    console.log('| Chỉ số | Giá trị |');
    console.log('|---|---|');
    console.log(`| Trung bình POST/lượt (tất cả) | ${avg(tries).toFixed(2)} |`);
    if (withProxy.length) {
        console.log(
            `| Trung bình POST/lượt (qua proxy, n=${withProxy.length}) | ${avg(withProxy.map((r) => r.tries)).toFixed(2)} |`,
        );
    }
    if (noProxy.length) {
        console.log(
            `| Trung bình POST/lượt (trực tiếp, n=${noProxy.length}) | ${avg(noProxy.map((r) => r.tries)).toFixed(2)} |`,
        );
    }
    console.log(`| Min / Median / Max | ${Math.min(...tries)} / ${median(tries)} / ${Math.max(...tries)} |`);
    console.log(`| Tỉ lệ thành công (SUCCESS+NOT_FOUND) | ${ok}/${rows.length} (${((ok / rows.length) * 100).toFixed(1)}%) |`);

    const byNode = new Map<string, number>();
    for (const r of rows) {
        const key = r.node ?? '(null)';
        byNode.set(key, (byNode.get(key) ?? 0) + 1);
    }
    console.log('\n| Node | Số lượt trúng |');
    console.log('|---|---|');
    for (const [node, count] of [...byNode.entries()].sort(([a], [b]) => a.localeCompare(b))) {
        console.log(`| ${node} | ${count} |`);
    }

    console.log('\nSo với giả thuyết ARCHITECTURE.md §2.3: trung bình tiến gần 1 ⇒ keepAlive có hiệu quả;');
    console.log('vẫn ~4 dù đã bật keepAlive ⇒ F5 nhiều khả năng có OneConnect, giữ nguyên vòng lặp retry.');
}

async function main(): Promise<void> {
    const mst = process.argv[2] ?? '0101248141';
    const n = Number(process.argv[3] ?? '15');
    const maxTries = Number(process.env.MAX_TRIES ?? '20');
    const delayMs = Number(process.env.DELAY_MS ?? '500');
    const interRunDelayMs = Number(process.env.INTER_RUN_DELAY_MS ?? '2000');

    console.log(`Đo trung bình POST cần thử · MST=${mst} · N=${n} lượt · maxTries=${maxTries} delayMs=${delayMs}`);
    console.log('Bạn vẫn tự nhập từng captcha như bình thường — script chỉ tổng hợp số liệu.\n');

    const rows: Row[] = [];
    for (let i = 1; i <= n; i++) {
        if (i > 1) await sleep(interRunDelayMs); // nhẹ tay giữa các phiên (ARCHITECTURE.md §0)
        const pipeline = new MstLookupPipeline(new HumanInLoopSolver(), maxTries, delayMs);
        const r = await pipeline.lookup({ mst });
        const row: Row = { i, node: r.node, tries: r.tries, kind: r.kind, proxyUsed: r.proxyUsed, ts: Date.now() };
        rows.push(row);
        appendFileSync('bench-log.jsonl', `${JSON.stringify(row)}\n`);
        console.log(`   [${i}/${n}] KIND=${r.kind} | node=${r.node} | POST tries=${r.tries} | proxy=${r.proxyUsed}`);
        if (r.kind === 'RATE_LIMITED') {
            console.log('⏸  Bị F5 WAF chặn (Too Many Requests) — DỪNG vòng lặp ngay, chờ vài phút rồi chạy lại.');
            break;
        }
    }

    printSummary(rows, n);
}

main().catch((e) => {
    console.error('LỖI:', e instanceof Error ? e.message : e);
    process.exit(1);
});
