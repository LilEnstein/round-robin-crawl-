import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DdddocrSolver, AiVisionSolver, HybridSolver, normalize, type CaptchaSolver } from './solvers';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIX = join(HERE, 'fixtures');

type Labels = Record<string, string>;

function loadLabels(): Labels {
  const p = join(FIX, 'labels.json');
  if (!existsSync(p)) {
    console.error(`Chưa có ${p}. Xem fixtures/README.md để tạo tập ảnh có nhãn.`);
    return {};
  }
  return JSON.parse(readFileSync(p, 'utf8')) as Labels;
}

function pickSolver(name: string): CaptchaSolver {
  if (name === 'claude') return new AiVisionSolver();
  if (name === 'hybrid') return new HybridSolver([new DdddocrSolver(), new AiVisionSolver()]);
  return new DdddocrSolver();
}

/**
 * Benchmark ĐỘ CHÍNH XÁC toàn-chuỗi + độ trễ của solver trên tập ảnh có nhãn
 * (thu ở Phase 1). Đây là chỗ DUY NHẤT test offline không đụng server thật.
 *
 *   SOLVER=ddddocr npx tsx bench.ts
 */
export async function bench(solverName = process.env.SOLVER ?? 'ddddocr'): Promise<void> {
  const labels = loadLabels();
  const files = Object.keys(labels);
  if (files.length === 0) {
    console.log('Không có ảnh để benchmark. Hãy tạo fixtures/labels.json (xem fixtures/README.md).');
    return;
  }

  const solver = pickSolver(solverName);
  let correct = 0;
  const lats: number[] = [];

  for (const f of files) {
    const img = readFileSync(join(FIX, f));
    const expected = normalize(labels[f]);
    const t0 = performance.now();
    let out = '';
    try {
      out = await solver.solve(img);
    } catch (e) {
      out = `<lỗi: ${e instanceof Error ? e.message : String(e)}>`;
    }
    lats.push(performance.now() - t0);
    const ok = out === expected;
    if (ok) correct++;
    console.log(`${ok ? '✅' : '❌'} ${f}: đọc="${out}" nhãn="${expected}"`);
  }

  lats.sort((a, b) => a - b);
  const pct = (q: number) => lats[Math.min(lats.length - 1, Math.floor(q * lats.length))];
  const acc = ((100 * correct) / files.length).toFixed(1);
  console.log(
    `\nSolver=${solver.name} | accuracy=${correct}/${files.length} (${acc}%) | ` +
      `p50=${pct(0.5).toFixed(0)}ms p95=${pct(0.95).toFixed(0)}ms`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  bench(process.argv[2]).catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
