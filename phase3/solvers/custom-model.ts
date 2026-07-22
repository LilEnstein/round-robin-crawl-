import type { CaptchaSolver } from './types';

/**
 * KHUNG cho tương lai — model TỰ HUẤN LUYỆN (ONNX). Chưa hiện thực ở Giai đoạn 1.
 *
 * Đã mở sẵn qua interface (nguyên tắc Open/Closed): sau này chỉ cần điền phần TODO
 * (nạp model ONNX tự train qua onnxruntime-node → tiền xử lý → CTC greedy decode →
 * normalize) mà KHÔNG phải sửa pipeline hay các tầng khác.
 */
export class CustomModelSolver implements CaptchaSolver {
  readonly name = 'custom-onnx';

  async solve(_image: Buffer): Promise<string> {
    throw new Error(
      'CustomModelSolver: TODO — gắn model tự huấn luyện (dddd_trainer/ONNX) khi có',
    );
  }
}
