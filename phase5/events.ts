import type { MstRecord } from '../phase3/result-parser';
import type { Summary as BatchSummary } from '../phase4/worker';
import type { CloseReason } from './review-hub';

/**
 * Hợp đồng sự kiện SSE — NGUỒN CHUẨN dùng chung giữa `server.ts` và trang web.
 *
 * Nguyên tắc: SSE là **bản sao** để nhìn, không phải nơi chứa dữ liệu. Kết quả thật luôn
 * được ghi (file/CSDL) trước khi phát đi, để người đóng tab giữa chừng không mất gì.
 */
export type LogLevel = 'info' | 'ok' | 'warn' | 'err' | 'dim';

export type ServerEvent =
  /** Có ảnh captcha đang chờ người duyệt. Chưa có byte nào được POST lên cổng thuế. */
  | {
      type: 'captcha';
      reviewId: string;
      imageBase64: string;
      guess: string;
      expectedLen: number;
      openedAt: number;
      expiresAt: number;
    }
  /** Lượt duyệt đã đóng — trang phải khoá nút ngay để không bấm vào lượt đã chết. */
  | { type: 'review_closed'; reviewId: string; reason: CloseReason }
  | { type: 'log'; level: LogLevel; msg: string; t: number }
  /** Bảng đếm theo trạng thái — ảnh chụp từ CSDL, giống `phase4/stats.ts` nhưng liên tục. */
  | { type: 'batch_stats'; counts: Record<string, number>; total: number }
  /** `pausedUntil` > 0 ⇒ cả batch đang nghỉ vì 429; trang phải khoá nút Chạy tới lúc đó. */
  | { type: 'batch_state'; running: boolean; pausedUntil: number; summary: BatchSummary | null }
  /** `rows` đã được server parse bằng `phase3/result-parser.ts` — trang chỉ việc vẽ ra. */
  | { type: 'result'; mst: string; kind: string; node: string | null; tries: number; rows: MstRecord[] }
  /** Đang tra dở hay rảnh — để trang khoá/mở nút "Bắt đầu". */
  | { type: 'busy'; busy: boolean };
