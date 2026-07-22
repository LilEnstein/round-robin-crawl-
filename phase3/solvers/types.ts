/**
 * Hợp đồng chung cho MỌI solver — giống hệt `CaptchaSolver` ở `phase1/pipeline.ts`.
 *
 * Nhờ *structural typing* của TypeScript, class hiện thực interface này CŨNG gán được
 * vào `MstLookupPipeline` của Phase 1 mà không cần import chéo (xem `run.ts`).
 *
 * Bất biến I2: solver CHỈ nhận `Buffer` ảnh (đã lấy đúng 1 lần ở tầng driver) —
 * TUYỆT ĐỐI không tự GET lại `captcha.png` (sẽ dính R1).
 */
export interface CaptchaSolver {
  readonly name: string;
  solve(image: Buffer): Promise<string>;
}

/**
 * Chuẩn hoá output của solver: bỏ khoảng trắng và ký tự lạ, **GIỮ NGUYÊN HOA/THƯỜNG**.
 *
 * ⚠️⚠️ TUYỆT ĐỐI KHÔNG `.toUpperCase()` — captcha của trang thuế **PHÂN BIỆT HOA/THƯỜNG**.
 *
 * BẰNG CHỨNG THẬT (2026-07-21): ảnh hiện `76kpb` / `r5w7b` / `23dy8`, ddddocr đọc ĐÚNG cả 3,
 * nhưng bản cũ ép hoa thành `76KPB`... ⇒ server từ chối `CAPTCHA_WRONG` **dù đã trúng đúng
 * node và chỉ mất 3-4 giây**. Phase 1 (đạt ≥99%) trả `ans.trim()` — giữ nguyên chữ; chính
 * việc ép hoa ở Phase 3 đã phá vỡ điều đó.
 *
 * Vẫn cần lọc ký tự vì captcha so khớp CHÍNH XÁC (exact-string equality): mọi khoảng trắng
 * hay ký tự thừa đều làm sai.
 *
 * ⚠️ `normalize` KHÔNG bóc được "prose" (vd "The answer is X" → "TheanswerisX") vì chữ cái
 * đều hợp lệ. Chặn prose là nhiệm vụ của HỢP ĐỒNG PROMPT ở `AiVisionSolver`.
 */
export const normalize = (s: string): string => s.trim().replace(/[^A-Za-z0-9]/g, '');
