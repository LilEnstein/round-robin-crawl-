# ddddocr microservice — Phase 3 · Giai đoạn 1 (mẫu Sidecar).
#
# Chạy:
#   pip install -r requirements.txt
#   uvicorn server:app --host 127.0.0.1 --port 8000
#   # hoặc từ thư mục phase3:  npm run ocr
#
# Nạp model 1 LẦN lúc khởi động (giữ nóng) — KHÔNG new mỗi request (nếu new mỗi lần
# sẽ trả cái giá ~0.5-2s nạp model cho mỗi captcha).
import base64
import io

import ddddocr
from fastapi import Body, FastAPI
from PIL import Image

app = FastAPI(title="mst-captcha-ocr")
ocr = ddddocr.DdddOcr(show_ad=False)  # model ONNX, nạp 1 lần


def flatten_to_white(raw: bytes) -> bytes:
    """Ghép ảnh RGBA (nền TRONG SUỐT) lên nền TRẮNG trước khi OCR.

    ⚠️ ĐÃ KIỂM CHỨNG trên ảnh thật: captcha trang thuế là PNG RGBA nền trong suốt.
    Nếu KHÔNG flatten, ddddocr quy nền trong suốt -> ĐEN và nuốt mất chữ (đọc ra RỖNG).
    Sau khi flatten lên nền trắng, ddddocr đọc đúng (vd 'b7hyd').
    """
    im = Image.open(io.BytesIO(raw))
    if im.mode in ("RGBA", "LA", "P"):
        im = im.convert("RGBA")
        bg = Image.new("RGBA", im.size, (255, 255, 255, 255))
        im = Image.alpha_composite(bg, im)
    out = io.BytesIO()
    im.convert("RGB").save(out, format="PNG")
    return out.getvalue()


@app.get("/health")
def health():
    return {"ok": True}


@app.post("/ocr")
def solve(image_b64: str = Body(..., embed=True)):
    raw = base64.b64decode(image_b64)
    return {"text": ocr.classification(flatten_to_white(raw))}
