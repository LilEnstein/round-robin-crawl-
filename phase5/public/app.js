/*
 * Giao diện Phase 5 — bản THẬT của `mst-captcha-ui-demo.html`.
 *
 * Bản demo tự mô phỏng mọi thứ trong trình duyệt. Bản này KHÔNG mô phỏng gì cả:
 *   canvas vẽ captcha  → <img> từ ĐÚNG buffer ảnh solver nhận (I2)
 *   fakeOCR()          → mã thật do solver Phase 3 đọc
 *   buildRows()        → bảng do server parse bằng phase3/result-parser.ts
 *   state.truth + "xem đáp án" + tô xanh/vàng theo đáp án → BỎ (ngoài đời không ai có đáp án)
 *   exportCsv() trong JS → GET /api/export.csv (toCsv() của Phase 3, một nơi duy nhất)
 *
 * Quy tắc: file này chỉ VẼ và GỬI NÚT BẤM. Không parse HTML, không dựng CSV, không suy luận
 * nghiệp vụ — thêm mấy thứ đó vào đây là bắt đầu chép lại Phase 3 lần thứ hai.
 */
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  var state = {
    review: null, attempt: 0, expectedLen: 5, rows: [], ticker: null,
    batchRunning: false, pauseTicker: null, rpm: 20,
  };

  /* ---------- tiện ích ---------- */
  function log(msg, level) {
    var d = document.createElement('div');
    d.className = 'l-' + (level || 'info');
    d.textContent = msg;
    $('log').appendChild(d);
    $('log').scrollTop = $('log').scrollHeight;
  }
  function clearLog() { $('log').innerHTML = ''; }

  function toast(msg, kind) {
    var t = document.createElement('div');
    t.className = 'toast ' + (kind || '');
    t.appendChild(document.createTextNode(msg));
    $('toasts').appendChild(t);
    setTimeout(function () { t.style.opacity = '0'; }, 2600);
    setTimeout(function () { t.remove(); }, 3000);
  }

  /* ---------- dải cấu hình: đúng cấu hình tiến trình đang chạy ---------- */
  fetch('/api/config').then(function (r) { return r.json(); }).then(function (c) {
    state.expectedLen = c.captchaLen;
    state.rpm = c.rpmLimit;
    var proxyOn = !/TẮT/i.test(c.proxy);
    $('cfgstrip').innerHTML =
      chip('Solver', c.solver, true) +
      chip('Proxy', c.proxy.replace(/^Proxy:\s*/, ''), proxyOn) +
      chip('POST-retry', 'maxTries=' + c.maxTries + ' · delayMs=' + c.delayMs) +
      chip('CAPTCHA_LEN', c.captchaLen) +
      chip('Hạn duyệt', c.reviewTtlSec + 's') +
      chip('RPM_LIMIT', c.rpmLimit + '/phút');
    $('solverTag').textContent = c.solver + ' · sửa được';

    // Người duyệt trong vòng lặp + lô lớn = không khả thi: phiên captcha chỉ sống vài chục
    // giây (I1/I2), bỏ lỡ lượt nào là huỷ phiên và bắn thêm request. Nói trước, đừng để
    // người dùng phát hiện sau 200 mã.
    if (c.solver.indexOf('review:always') === 0) {
      showReviewWarn('Lưu ý — Solver đang là ' + c.solver + ': MỌI mã đều dừng chờ bạn bấm nút (mỗi lượt sống ' +
        c.reviewTtlSec + 's, bỏ lỡ là huỷ phiên). Lô lớn nên đặt REVIEW=mismatch hoặc REVIEW=off trong phase3/.env. ' +
        'Đang bật người duyệt nên CONCURRENCY bị ép về 1.');
    } else if (c.solver.indexOf('review:mismatch') === 0) {
      showReviewWarn('Lưu ý — Solver là ' + c.solver + ': chỉ dừng hỏi khi OCR đọc lệch độ dài. ' +
        'Ngồi cạnh máy trong lúc chạy lô, bỏ lỡ lượt duyệt là mã đó phải làm lại.');
    }
  });

  function showReviewWarn(text) {
    $('reviewWarn').textContent = text;
    $('reviewWarn').classList.remove('hidden');
  }

  function chip(k, v, dot) {
    var d = dot === undefined ? '' : '<span class="dot ' + (dot ? 'on' : 'off') + '"></span>';
    return '<span class="chip">' + d + esc(k) + '&nbsp;<b>' + esc(String(v)) + '</b></span>';
  }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* ---------- SSE ---------- */
  var es = new EventSource('/api/events');
  es.onopen = function () {
    $('conn').textContent = 'Đã kết nối';
    $('conn').className = 'conn on';
  };
  es.onerror = function () {
    $('conn').textContent = 'Mất kết nối — bấm nút lúc này KHÔNG tới được server';
    $('conn').className = 'conn off';
  };
  es.onmessage = function (e) {
    var ev = JSON.parse(e.data);
    if (ev.type === 'captcha') showReview(ev);
    else if (ev.type === 'review_closed') closeReview(ev);
    else if (ev.type === 'log') log(ev.msg, ev.level);
    else if (ev.type === 'result') showResult(ev);
    else if (ev.type === 'busy') $('startBtn').disabled = ev.busy;
    else if (ev.type === 'batch_stats') renderStats(ev.counts, ev.total);
    else if (ev.type === 'batch_state') setBatchState(ev.running, ev.pausedUntil);
  };

  /* ---------- bước 2: duyệt ---------- */
  function showReview(ev) {
    state.review = ev;
    state.expectedLen = ev.expectedLen;
    state.attempt++;

    $('capImg').src = 'data:image/png;base64,' + ev.imageBase64;
    $('codeInput').value = ev.guess;
    $('codeInput').maxLength = ev.expectedLen;
    $('attemptLabel').textContent = 'lượt #' + state.attempt;
    $('reviewCard').classList.remove('hidden');
    $('resultCard').classList.add('hidden');
    setButtons(true);
    renderBoxes();
    startClock(ev.expiresAt);

    log('OCR đọc được: "' + ev.guess + '" (' + ev.guess.length + '/' + ev.expectedLen +
        ' ký tự) — chờ bạn bấm nút…', 'warn');
    if (state.attempt === 1) $('reviewCard').scrollIntoView({ behavior: 'smooth', block: 'center' });
    setTimeout(function () { $('codeInput').focus(); $('codeInput').select(); }, 120);
  }

  function closeReview(ev) {
    if (!state.review || ev.reviewId !== state.review.reviewId) return;
    state.review = null;
    stopClock();
    setButtons(false);
    $('reviewCard').classList.add('hidden');
    if (ev.reason === 'expired') {
      log('Hết hạn duyệt — tự bỏ qua, phiên bị huỷ (captcha không sống lâu).', 'err');
      toast('Hết hạn duyệt — phiên bị huỷ', 'warn');
    }
  }

  function setButtons(on) {
    ['submitBtn', 'repairBtn', 'retryBtn'].forEach(function (id) { $(id).disabled = !on; });
  }

  /* Đồng hồ đếm ngược: I1/I2 — phiên captcha KHÔNG sống lâu, người duyệt phải biết còn bao lâu. */
  function startClock(expiresAt) {
    stopClock();
    var tick = function () {
      var left = Math.max(0, Math.round((expiresAt - Date.now()) / 1000));
      $('clock').textContent = left + 's';
      $('clock').className = 'clock' + (left === 0 ? ' dead' : left <= 15 ? ' hot' : '');
    };
    tick();
    state.ticker = setInterval(tick, 250);
  }
  function stopClock() {
    if (state.ticker) clearInterval(state.ticker);
    state.ticker = null;
    $('clock').textContent = '–';
    $('clock').className = 'clock';
  }

  /*
   * Dải ký tự. Demo tô xanh/vàng bằng cách so với ĐÁP ÁN — ngoài đời không có đáp án.
   * Thay bằng thứ thật sự giúp được: đánh dấu ký tự DỄ ĐỌC NHẦM để người soi kỹ chỗ đó.
   */
  var RISKY = '0OoIl1|2Zz|5Ss|8B|6b|9gq|mn|uv|xk|rp'.replace(/\|/g, '');
  function renderBoxes() {
    var val = $('codeInput').value;
    var box = $('cmpBoxes');
    box.innerHTML = '';
    for (var i = 0; i < state.expectedLen; i++) {
      var d = document.createElement('div');
      var ch = val[i];
      if (ch === undefined || ch === '') { d.className = 'cbox empty'; d.textContent = '·'; }
      else { d.className = 'cbox' + (RISKY.indexOf(ch) >= 0 ? ' risky' : ''); d.textContent = ch; }
      box.appendChild(d);
    }
    $('countBadge').textContent = val.length + '/' + state.expectedLen + ' ký tự';
    $('countBadge').className = 'count-badge' + (val.length === state.expectedLen ? ' ok' : '');
  }

  function send(value) {
    if (!state.review) return;
    fetch('/api/review', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ reviewId: state.review.reviewId, value: value }),
    }).then(function (res) {
      if (res.status === 409) {
        // Tab cũ / lượt đã hết hạn: KHÔNG cho mã của ảnh cũ lọt sang captcha mới.
        toast('Lượt này đã cũ — dùng ảnh mới nhất trên màn hình', 'err');
        return;
      }
      log(value ? '[lượt ' + state.attempt + '] gửi mã “' + value + '” …' : 'Bỏ qua — lấy captcha mới…', 'dim');
      setButtons(false);
    });
  }

  /* ---------- bước 3: kết quả ---------- */
  var TONE = { SUCCESS: '', NOT_FOUND: ' warn', CAPTCHA_WRONG: ' err', RATE_LIMITED: ' err', UNKNOWN: ' err' };
  var SAY = {
    SUCCESS: 'Tìm thấy người nộp thuế.',
    NOT_FOUND: 'Không tìm thấy người nộp thuế — cổng thuế trả lời như vậy, không phải lỗi.',
    CAPTCHA_WRONG: 'Mã xác nhận sai — phiên đã huỷ. Bấm “Bắt đầu” để lấy captcha mới.',
    RATE_LIMITED: 'Bị chặn vì gọi quá dày. Chờ vài phút rồi thử lại.',
    UNKNOWN: 'Không nhận dạng được trang trả về — xem result.html đã lưu.',
  };

  function showResult(ev) {
    state.rows = ev.rows || [];
    $('bannerKind').textContent = ev.kind;
    $('bannerSay').textContent = SAY[ev.kind] || '';
    $('bannerMeta').textContent = 'node=' + ev.node + ' · POST tries=' + ev.tries;
    $('resultBanner').className = 'banner' + (TONE[ev.kind] !== undefined ? TONE[ev.kind] : ' err');

    var body = $('resultBody');
    body.innerHTML = '';
    state.rows.forEach(function (r) {
      var tr = document.createElement('tr');
      tr.innerHTML =
        '<td>' + esc(r.stt) + '</td>' +
        '<td class="mst">' + esc(r.mst) + '</td>' +
        '<td>' + esc(r.name) + '</td>' +
        '<td>' + esc(r.address) + '</td>' +
        '<td>' + esc(r.taxOffice) + '</td>' +
        '<td><span class="status-pill">' + esc(r.status) + '</span></td>';
      body.appendChild(tr);
    });

    var has = state.rows.length > 0;
    $('tableWrap').classList.toggle('hidden', !has);
    $('csvBtn').disabled = !has;
    $('resultSub').textContent = has ? state.rows.length + ' dòng · 6 cột' : 'không có dòng dữ liệu';
    $('reviewCard').classList.add('hidden');
    $('resultCard').classList.remove('hidden');
    $('resultCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
    if (ev.kind === 'SUCCESS') toast('Tra cứu thành công', 'ok');
  }

  function downloadCsv() {
    fetch('/api/export.csv').then(function (res) {
      if (!res.ok) { toast('Chưa có dữ liệu để xuất', 'warn'); return null; }
      var name = (res.headers.get('content-disposition') || '').match(/filename="([^"]+)"/);
      return res.blob().then(function (b) { return { blob: b, name: name ? name[1] : 'ket-qua.csv' }; });
    }).then(function (f) {
      if (!f) return;
      var url = URL.createObjectURL(f.blob);
      var a = document.createElement('a');
      a.href = url; a.download = f.name; a.click();
      URL.revokeObjectURL(url);
      log('Đã tải ' + f.name + ' (' + state.rows.length + ' dòng)', 'ok');
      toast('Đã tải ' + f.name, 'ok');
    });
  }

  /* ---------- chạy hàng loạt (Phase 4) ---------- */
  var STATUS = [
    ['pending', 'chờ chạy', ''],
    ['in_progress', 'đang chạy', ''],
    ['done', 'xong', 'done'],
    ['not_found', 'không thấy NNT', 'warn'],
    ['needs_captcha', 'cần người duyệt', 'warn'],
    ['paused', 'nghỉ vì 429', 'warn'],
    ['failed', 'lỗi', 'err'],
    ['skipped_by_robots', 'bỏ theo robots', ''],
  ];

  /* CSDL hỏng/không có ⇒ ẩn hẳn màn hình này thay vì để nút bấm không làm gì. */
  fetch('/api/batch/stats').then(function (r) {
    if (r.status === 503) { log('Không mở được CSDL — phần chạy hàng loạt bị tắt.', 'dim'); return null; }
    return r.json();
  }).then(function (s) {
    if (!s) return;
    $('batchCard').classList.remove('hidden');
    renderStats(s.counts, s.total);
    setBatchState(s.running, s.pausedUntil);
  });

  function renderStats(counts, total) {
    var html = '';
    STATUS.forEach(function (row) {
      var n = counts[row[0]] || 0;
      if (!n && row[0] !== 'pending' && row[0] !== 'done') return; // chỉ hiện ô có số
      html += '<div class="stat ' + row[2] + '"><span class="n">' + n + '</span><span class="k">' + row[1] + '</span></div>';
    });
    html += '<div class="stat total"><span class="n">' + total + '</span><span class="k">tổng</span></div>';
    $('statGrid').innerHTML = html;

    var left = (counts.pending || 0) + (counts.in_progress || 0) + (counts.paused || 0);
    $('batchHint').textContent = left
      ? 'còn ' + left + ' mã · với RPM_LIMIT hiện tại, tối thiểu ~' + Math.ceil(left / (state.rpm || 20)) + ' phút'
      : 'hàng đợi trống';
  }

  function setBatchState(running, pausedUntil) {
    state.batchRunning = running;
    $('runBtn').disabled = running || pausedUntil > Date.now();
    $('stopBtn').disabled = !running;
    if (pausedUntil > Date.now()) startPauseClock(pausedUntil); else stopPauseClock();
  }

  function startPauseClock(until) {
    stopPauseClock();
    $('pauseBar').classList.remove('hidden');
    var tick = function () {
      var left = Math.max(0, Math.round((until - Date.now()) / 1000));
      $('pauseLeft').textContent = left + 's';
      if (left === 0) stopPauseClock();
    };
    tick();
    state.pauseTicker = setInterval(tick, 500);
  }
  function stopPauseClock() {
    if (state.pauseTicker) clearInterval(state.pauseTicker);
    state.pauseTicker = null;
    $('pauseBar').classList.add('hidden');
  }

  function ingestFile(file) {
    if (!file) return;
    file.text().then(function (text) {
      return fetch('/api/ingest', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text: text, filename: file.name, keyType: 'mst' }),
      });
    }).then(function (res) {
      if (res.status === 413) { toast('File quá lớn (>4MB)', 'err'); return null; }
      if (!res.ok) { toast('Không nạp được file', 'err'); return null; }
      return res.json();
    }).then(function (r) {
      if (!r) return;
      $('ingestInfo').textContent =
        file.name + ': ' + r.total + ' dòng hợp lệ · mới ' + r.added + ' · đã có ' + r.existed;
      toast('Đã nạp ' + r.added + ' mã mới', 'ok');
    });
  }

  $('drop').addEventListener('click', function () { $('fileInput').click(); });
  $('fileInput').addEventListener('change', function (e) { ingestFile(e.target.files[0]); });
  ['dragenter', 'dragover'].forEach(function (t) {
    $('drop').addEventListener(t, function (e) { e.preventDefault(); $('drop').classList.add('over'); });
  });
  ['dragleave', 'drop'].forEach(function (t) {
    $('drop').addEventListener(t, function (e) { e.preventDefault(); $('drop').classList.remove('over'); });
  });
  $('drop').addEventListener('drop', function (e) { ingestFile(e.dataTransfer.files[0]); });

  $('runBtn').addEventListener('click', function () {
    fetch('/api/batch/start', { method: 'POST' }).then(function (res) {
      if (res.status === 409) toast('Đang chạy hoặc đang nghỉ vì 429', 'warn');
    });
  });
  $('stopBtn').addEventListener('click', function () {
    $('stopBtn').disabled = true;
    fetch('/api/batch/stop', { method: 'POST' });
    toast('Sẽ dừng sau khi xong mã đang chạy');
  });
  $('batchCsvBtn').addEventListener('click', function () {
    // Bản xuất từ CSDL: KHÔNG gồm dòng chi nhánh (Phase 4 cất riêng ở taxpayer_branches).
    window.location.href = '/api/batch/export.csv';
  });

  /* ---------- sự kiện ---------- */
  $('startBtn').addEventListener('click', function () {
    var mst = ($('mst').value || '').trim();
    clearLog();
    state.attempt = 0;
    fetch('/api/lookup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ mst: mst }),
    }).then(function (res) {
      if (res.status === 400) { toast('MST phải là 10 số (hoặc 10 số-3 số)', 'warn'); log('MST không hợp lệ: ' + mst, 'err'); }
      else if (res.status === 409) { toast('Đang tra dở một mã, chờ xong đã', 'warn'); }
    });
  });
  $('mst').addEventListener('keydown', function (e) { if (e.key === 'Enter') $('startBtn').click(); });

  $('codeInput').addEventListener('input', renderBoxes);
  $('codeInput').addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { e.preventDefault(); submit(); }
  });
  function submit() {
    var v = $('codeInput').value.trim();
    if (v.length !== state.expectedLen) { toast('Chưa đủ ' + state.expectedLen + ' ký tự', 'warn'); $('codeInput').focus(); return; }
    send(v);
  }
  $('submitBtn').addEventListener('click', submit);
  $('repairBtn').addEventListener('click', function () {
    $('codeInput').focus(); $('codeInput').select();
    toast('Sửa mã rồi bấm Đồng ý (hoặc Enter)');
  });
  $('retryBtn').addEventListener('click', function () { send(''); });

  $('csvBtn').addEventListener('click', downloadCsv);
  $('againBtn').addEventListener('click', function () {
    $('resultCard').classList.add('hidden');
    $('mst').focus(); $('mst').select();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });

  setButtons(false);
  renderBoxes();
})();
