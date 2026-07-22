-- Schema SQLite — nguồn chuẩn: ARCHITECTURE.md §7.3
-- Chạy được trực tiếp:  sqlite3 mst.db < schema.sql
-- Mọi bảng dữ liệu có UNIQUE key ⇒ ghi bằng UPSERT ⇒ chạy lại KHÔNG sinh bản ghi trùng (I7).
-- Thời gian: luôn là chuỗi ISO-8601 UTC do nowIso() sinh ra (SQLite không có kiểu ngày giờ thật).

-- Input + trạng thái job (RESUME & chống trùng)
CREATE TABLE IF NOT EXISTS targets (
    id INTEGER PRIMARY KEY,
    lookup_key TEXT NOT NULL, key_type TEXT NOT NULL, source TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
      -- pending | in_progress | done | failed | not_found
      -- | needs_captcha | skipped_by_robots | paused
    attempts INTEGER NOT NULL DEFAULT 0, last_error TEXT,
    worker_id TEXT, leased_until TEXT,           -- claim an toàn khi nhiều worker (§7.6)
    created_at TEXT, updated_at TEXT,
    UNIQUE (lookup_key, key_type, source)        -- idempotent: không nạp trùng input
);Đề xuất CSDL + schema
Khối lượng / nhu cầu	Đề xuất	Lý do
≤ ~300k bản ghi, 1 máy, resume đơn giản	SQLite	0 cấu hình, 1 file, resume/backup dễ
Lớn hơn / nhiều worker / phân tích	PostgreSQL	Concurrency tốt, ON CONFLICT upsert, JSONB, index mạnh
Cần bàn giao phẳng	+ CSV/Excel export từ DB	DB vẫn là nguồn chuẩn
-- Input + trạng thái job (RESUME & chống trùng)
CREATE TABLE targets (
    id INTEGER PRIMARY KEY,
    lookup_key TEXT NOT NULL, key_type TEXT NOT NULL, source TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
      -- pending | in_progress | done | failed | not_found
      -- | needs_captcha | skipped_by_robots | paused
    attempts INTEGER NOT NULL DEFAULT 0, last_error TEXT, updated_at TIMESTAMP,
    UNIQUE (lookup_key, key_type, source)   -- idempotent: không nạp trùng input
);

CREATE TABLE taxpayers (
    id INTEGER PRIMARY KEY, tax_id TEXT NOT NULL, name TEXT, address TEXT,
    tax_department TEXT, status TEXT, updated_at_src TIMESTAMP,
    fetched_at TIMESTAMP, target_id INTEGER REFERENCES targets(id),
    UNIQUE (tax_id)                          -- chống trùng bản ghi
);

CREATE TABLE taxpayer_branches (
    id INTEGER PRIMARY KEY, parent_id INTEGER REFERENCES taxpayers(id),
    branch_tax_id TEXT NOT NULL, name TEXT, address TEXT, status TEXT,
    UNIQUE (branch_tax_id)
);

CREATE TABLE raw_responses (                 -- audit / parse lại khi đổi logic
    id INTEGER PRIMARY KEY, target_id INTEGER REFERENCES targets(id),
    http_status INTEGER, body TEXT, fetched_at TIMESTAMP
);

CREATE TABLE captcha_review (                -- hàng đợi CAPTCHA cho con người (Mức 3)
    id INTEGER PRIMARY KEY, target_id INTEGER REFERENCES targets(id),
    worker_id TEXT, image_path TEXT, session_ref TEXT,
    status TEXT DEFAULT 'waiting',           -- waiting | solved | expired
    created_at TIMESTAMP, solved_text TEXT, solved_at TIMESTAMP
);

CREATE TABLE robots_cache (                  -- cache robots.txt (không tải lại mỗi lần)
    host TEXT PRIMARY KEY, body TEXT, fetched_at TIMESTAMP
);

CREATE INDEX idx_targets_status ON targets(status);
CREATE INDEX idx_captcha_status ON captcha_review(status);
CREATE INDEX idx_taxpayers_taxid ON taxpayers(tax_id);
Correctness: mọi bảng dữ liệu có UNIQUE key + ghi bằng UPSERT (INSERT ... ON CONFLICT DO UPDATE) → chạy lại không sinh bản ghi trùng.

6. Kiến trúc tổng thểĐề xuất CSDL + schema
Khối lượng / nhu cầu	Đề xuất	Lý do
≤ ~300k bản ghi, 1 máy, resume đơn giản	SQLite	0 cấu hình, 1 file, resume/backup dễ
Lớn hơn / nhiều worker / phân tích	PostgreSQL	Concurrency tốt, ON CONFLICT upsert, JSONB, index mạnh
Cần bàn giao phẳng	+ CSV/Excel export từ DB	DB vẫn là nguồn chuẩn
-- Input + trạng thái job (RESUME & chống trùng)
CREATE TABLE targets (
    id INTEGER PRIMARY KEY,
    lookup_key TEXT NOT NULL, key_type TEXT NOT NULL, source TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
      -- pending | in_progress | done | failed | not_found
      -- | needs_captcha | skipped_by_robots | paused
    attempts INTEGER NOT NULL DEFAULT 0, last_error TEXT, updated_at TIMESTAMP,
    UNIQUE (lookup_key, key_type, source)   -- idempotent: không nạp trùng input
);

CREATE TABLE taxpayers (
    id INTEGER PRIMARY KEY, tax_id TEXT NOT NULL, name TEXT, address TEXT,
    tax_department TEXT, status TEXT, updated_at_src TIMESTAMP,
    fetched_at TIMESTAMP, target_id INTEGER REFERENCES targets(id),
    UNIQUE (tax_id)                          -- chống trùng bản ghi
);


CREATE TABLE taxpayer_branches (
    id INTEGER PRIMARY KEY, parent_id INTEGER REFERENCES taxpayers(id),
    branch_tax_id TEXT NOT NULL, name TEXT, address TEXT, status TEXT,
    UNIQUE (branch_tax_id)
);

CREATE TABLE raw_responses (                 -- audit / parse lại khi đổi logic
    id INTEGER PRIMARY KEY, target_id INTEGER REFERENCES targets(id),
    http_status INTEGER, body TEXT, fetched_at TIMESTAMP
);

CREATE TABLE captcha_review (                -- hàng đợi CAPTCHA cho con người (Mức 3)
    id INTEGER PRIMARY KEY, target_id INTEGER REFERENCES targets(id),
    worker_id TEXT, image_path TEXT, session_ref TEXT,
    status TEXT DEFAULT 'waiting',           -- waiting | solved | expired
    created_at TIMESTAMP, solved_text TEXT, solved_at TIMESTAMP
);

CREATE TABLE robots_cache (                  -- cache robots.txt (không tải lại mỗi lần)
    host TEXT PRIMARY KEY, body TEXT, fetched_at TIMESTAMP
);

CREATE INDEX idx_targets_status ON targets(status);
CREATE INDEX idx_captcha_status ON captcha_review(status);
CREATE INDEX idx_taxpayers_taxid ON taxpayers(tax_id);
Correctness: mọi bảng dữ liệu có UNIQUE key + ghi bằng UPSERT (INSERT ... ON CONFLICT DO UPDATE) → chạy lại không sinh bản ghi trùng.

6. Kiến trúc tổng thể

CREATE TABLE IF NOT EXISTS taxpayers (
    id INTEGER PRIMARY KEY, tax_id TEXT NOT NULL, name TEXT, address TEXT,
    tax_department TEXT, status TEXT, updated_at_src TEXT,
    fetched_at TEXT, target_id INTEGER REFERENCES targets(id),  -- lượt tra ĐẦU TIÊN thấy NNT này
    UNIQUE (tax_id)                              -- chống trùng bản ghi
);

-- N-N: một lượt tra ra nhiều NNT (tra theo tên), một NNT trúng nhiều lượt tra.
CREATE TABLE IF NOT EXISTS lookup_hits (
    target_id INTEGER NOT NULL REFERENCES targets(id),
    taxpayer_id INTEGER NOT NULL REFERENCES taxpayers(id),
    row_no INTEGER, seen_at TEXT,
    PRIMARY KEY (target_id, taxpayer_id)
);

CREATE TABLE IF NOT EXISTS taxpayer_branches (
    id INTEGER PRIMARY KEY, parent_id INTEGER REFERENCES taxpayers(id),
    branch_tax_id TEXT NOT NULL, name TEXT, address TEXT, status TEXT,
    fetched_at TEXT,
    UNIQUE (branch_tax_id)
);

CREATE TABLE IF NOT EXISTS raw_responses (       -- audit / parse lại khi đổi logic (I9)
    id INTEGER PRIMARY KEY, target_id INTEGER REFERENCES targets(id),
    attempt_no INTEGER NOT NULL DEFAULT 1,
    http_status INTEGER, result_kind TEXT, body TEXT, fetched_at TEXT,
    UNIQUE (target_id, attempt_no)               -- chạy lại lần thử k ⇒ ĐÈ, không phình DB
);

CREATE TABLE IF NOT EXISTS captcha_review (      -- hàng đợi CAPTCHA cho con người (Mức 3)
    id INTEGER PRIMARY KEY, target_id INTEGER REFERENCES targets(id),
    worker_id TEXT, image_path TEXT, session_ref TEXT,
    status TEXT DEFAULT 'waiting',               -- waiting | solved | expired
    created_at TEXT, solved_text TEXT, solved_at TEXT
);

CREATE TABLE IF NOT EXISTS robots_cache (        -- cache robots.txt (không tải lại mỗi lần)
    host TEXT PRIMARY KEY, body TEXT, fetched_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_targets_status  ON targets(status);
CREATE INDEX IF NOT EXISTS idx_targets_claim   ON targets(status, leased_until);
CREATE INDEX IF NOT EXISTS idx_captcha_status  ON captcha_review(status);
CREATE INDEX IF NOT EXISTS idx_taxpayers_taxid ON taxpayers(tax_id);
CREATE INDEX IF NOT EXISTS idx_raw_kind        ON raw_responses(result_kind);
