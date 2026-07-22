/**
 * TẦNG PROXY DÙNG CHUNG — bất biến I5, xuyên suốt mọi phase.
 *
 * Hợp đồng (một nguồn sự thật duy nhất): biến môi trường `PROXY_URL`, nhiều proxy
 * ngăn cách bằng dấu phẩy. Ví dụ:
 *     PROXY_URL="http://user:pass@host:8080,http://host2:8080"
 * Để trống ⇒ đi thẳng từ IP máy bạn.
 *
 * Vì sao phải là tầng riêng, kể cả khi bạn KHÔNG bật proxy?
 *  - **Nhất quán kỹ thuật:** cùng một hợp đồng cấu hình cho MỌI driver — `got` (Phase 1 &
 *    Giai đoạn 1) và Playwright (Giai đoạn 2) — thay vì mỗi nơi tự chế một kiểu.
 *  - **Quan sát được:** mọi lượt chạy đều IN RA trạng thái proxy, nên khi đọc log/nghiệm thu
 *    ta luôn biết chắc lượt đó đi thẳng hay qua proxy (đúng tinh thần "đo, đừng đoán").
 *  - **Bất biến I5 — DÍNH THEO PHIÊN:** một phiên (GET trang → GET captcha → mọi POST) phải
 *    đi qua ĐÚNG MỘT proxy. Đổi proxy giữa chừng = đổi IP giữa chừng ⇒ mất session/node
 *    đang ghim (tự tay tái tạo lỗi R2/R3).
 *
 * ⚠️ PHÂN VAI RÕ RÀNG: module này *quyết định & mô tả* proxy (parse + che thông tin nhạy cảm
 * + báo cáo). Việc *áp dụng* proxy vào request do tầng driver làm:
 *   - Giai đoạn 1: `phase1/pipeline.ts` — `HttpsProxyAgent` gắn vào client `got`, sticky 1
 *     proxy cho cả lượt `lookup()`.
 *   - Giai đoạn 2: Playwright — tuỳ chọn `proxy` khi `browser.newContext()`.
 *
 * ⚠️ TRÁCH NHIỆM: chỉ dùng proxy bạn ĐƯỢC PHÉP dùng. Proxy KHÔNG phải công cụ để né
 * rate-limit (429) mà cổng nhà nước vừa áp — gặp 429 thì cách đúng là CHỜ và chạy thưa
 * (xem ARCHITECTURE.md §0 và §6.5 của PHASE3_PLAN.md).
 */

export interface ProxyPlan {
  /** Có proxy nào được cấu hình không. */
  readonly enabled: boolean;
  /** Danh sách proxy đã parse (thứ tự giữ nguyên). */
  readonly urls: readonly string[];
  /** Bản đã che user:pass — DÙNG CÁI NÀY để log, không log `urls`. */
  readonly masked: readonly string[];
}

/** Tách `PROXY_URL` thành danh sách, bỏ khoảng trắng thừa và phần tử rỗng. */
export function parseProxies(raw: string | undefined = process.env.PROXY_URL): string[] {
  return (raw ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Che thông tin đăng nhập trước khi in log: `http://user:pass@host` → `http://***@host`.
 * Giữ ĐÚNG hành vi của `phase1/pipeline.ts` để log hai phase đọc giống hệt nhau.
 */
export function maskProxy(url: string): string {
  return url.replace(/\/\/[^@]*@/, '//***@');
}

/** Gom lại thành "kế hoạch proxy" cho một lượt chạy. */
export function resolveProxyPlan(raw: string | undefined = process.env.PROXY_URL): ProxyPlan {
  const urls = parseProxies(raw);
  return { enabled: urls.length > 0, urls, masked: urls.map(maskProxy) };
}

/** Một dòng mô tả để IN RA MỌI LƯỢT CHẠY (kể cả khi tắt proxy). */
export function describeProxy(plan: ProxyPlan = resolveProxyPlan()): string {
  return plan.enabled
    ? `Proxy: BẬT (${plan.urls.length}) → ${plan.masked.join(', ')} [sticky 1 proxy/phiên — I5]`
    : 'Proxy: TẮT — đi thẳng từ IP máy bạn (set PROXY_URL để bật)';
}
