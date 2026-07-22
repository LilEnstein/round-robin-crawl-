#!/usr/bin/env bash
# BƯỚC A (v3) — luồng ĐÚNG đã giải được bài toán node affinity.
# Chạy trong Git Bash:  bash A_happy_path.sh   [MST]  [MAXTRY]
#
# PHÁT HIỆN CỐT LÕI:
#   tracuunnt.gdt.gov.vn có ~4 backend node sau F5, route NGẪU NHIÊN, KHÔNG chia sẻ session.
#   Captcha chỉ tồn tại trong session của node đã PHỤC VỤ ẢNH.
# CÁCH GIẢI:
#   1) GET captcha -> GHIM JSESSIONID của node phục vụ ảnh (node X).
#   2) POST với JSESSIONID CỐ ĐỊNH = X, LẶP tới khi request rơi trúng node X.
#      - Trúng X  = node nhận session ta gửi => KHÔNG có Set-Cookie JSESSIONID mới.
#      - Trượt    = node lạ cấp JSESSIONID mới => thử lại (captcha ở X vẫn nguyên).
#   Người chỉ nhập captcha 1 LẦN; vòng lặp POST tự tìm đúng node.

UA="Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"
PAGE="https://tracuunnt.gdt.gov.vn/tcnnt/mstdn.jsp"
CAP="https://tracuunnt.gdt.gov.vn/tcnnt/captcha.png?uid="
MST="${1:-0101248141}"
MAXTRY="${2:-30}"

get_js() { grep -i "Set-Cookie: JSESSIONID" "$1" | tail -1 | sed -E 's/.*JSESSIONID=([^;]+).*/\1/' | tr -d '\r'; }
get_ts() { grep -i "Set-Cookie: TS0151a243" "$1" | tail -1 | sed -E 's/.*TS0151a243=([^;]+).*/\1/' | tr -d '\r'; }
classify() {
  if   grep -qiE "nh&#7853;p &#273;&#250;ng m|nhập đúng mã xác nhận" "$1"; then echo CAPTCHA_WRONG
  elif grep -qiE "Kh[oô]ng t[iì]m th|kh&#244;ng t&#236;m" "$1"; then echo NOT_FOUND
  else echo SUCCESS; fi
}

rm -f captcha.png resp.html h_*.txt
echo "==================== BƯỚC A (MST=$MST) ===================="

# --- lấy TS (F5 WAF) ban đầu ---
curl -s -D h_page.txt -A "$UA" "$PAGE" -o /dev/null
TS="$(get_ts h_page.txt)"

# --- Tầng 3: GET captcha, GHIM node phục vụ ảnh (không gửi JSESSIONID để chắc chắn nhận cookie mới) ---
curl -s -D h_cap.txt -A "$UA" -e "$PAGE" -H "Cookie: TS0151a243=$TS" "$CAP" -o captcha.png
JS="$(get_js h_cap.txt)"
[ -n "$(get_ts h_cap.txt)" ] && TS="$(get_ts h_cap.txt)"
XNODE="$(echo "$JS" | cut -d: -f2)"
sz=$(wc -c < captcha.png | tr -d ' ')
echo "[T3] captcha.png=$sz bytes | node captcha X = $XNODE"
[ "$sz" -lt 400 ] && echo "⚠️  ảnh <400B, nghi không phải ảnh thật."
if [ -z "$JS" ]; then echo "❌ không ghim được JSESSIONID captcha — chạy lại."; exit 1; fi

explorer.exe captcha.png >/dev/null 2>&1 || start captcha.png >/dev/null 2>&1 || true
read -rp "[Giải] Nhập mã trong ảnh (nhập 1 lần thôi): " CAPTCHA

# --- Tầng 4: POST lặp với JSESSIONID CỐ ĐỊNH = X tới khi trúng node X ---
echo "[T4] POST, ghim JSESSIONID node $XNODE, lặp tối đa $MAXTRY lần..."
RESULT="TIMEOUT"; TRIES=0
for i in $(seq 1 "$MAXTRY"); do
  curl -s -D h_post.txt -A "$UA" -e "$PAGE" \
    -H "Cookie: JSESSIONID=$JS; TS0151a243=$TS" \
    --data-urlencode "mst=$MST" \
    --data-urlencode "fullname=" --data-urlencode "address=" --data-urlencode "cmt=" \
    --data-urlencode "captcha=$CAPTCHA" --data-urlencode "cm=cm" \
    "$PAGE" -o resp.html
  NEW="$(get_js h_post.txt | cut -d: -f2)"
  if [ -z "$NEW" ]; then
    TRIES=$i; RESULT="$(classify resp.html)"
    echo "   POST $i: TRÚNG node X ($XNODE) ✅  -> kết quả: $RESULT"
    break
  else
    echo "   POST $i: rơi node $NEW (trượt), thử lại..."
  fi
done

echo "----------------------------------------------------------"
case "$RESULT" in
  SUCCESS)       echo "✅ SUCCESS sau $TRIES lần POST — captcha ĐÚNG. Mở resp.html xem thông tin NNT.";;
  NOT_FOUND)     echo "⚠️  NOT_FOUND sau $TRIES lần POST — captcha ĐÚNG nhưng MST '$MST' không tồn tại.";;
  CAPTCHA_WRONG) echo "❌ Trúng node X nhưng captcha SAI — bạn đọc nhầm ký tự (hoặc mã hết hạn). Chạy lại, đọc kỹ hơn.";;
  TIMEOUT)       echo "⏱  Hết $MAXTRY lần vẫn chưa trúng node X — tăng MAXTRY: bash A_happy_path.sh $MST 60";;
esac
