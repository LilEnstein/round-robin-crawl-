-- Schema PostgreSQL — CÙNG mô hình dữ liệu với schema.sql, chỉ khác kiểu (ARCHITECTURE.md §7.3).
-- Chạy được trực tiếp:  psql "$DATABASE_URL" -f schema.pg.sql
-- store-postgres.ts cũng tự chạy file này khi mở kết nối, nên thường không cần gõ tay.
--
-- Khác SQLite ở đúng 3 chỗ: BIGSERIAL thay INTEGER PRIMARY KEY, TIMESTAMPTZ thay TEXT,
-- và claim dùng FOR UPDATE SKIP LOCKED (nằm trong store-postgres.ts, không phải ở đây).

CREATE TABLE IF NOT EXISTS targets (
    id BIGSERIAL PRIMARY KEY,
    lookup_key TEXT NOT NULL, key_type TEXT NOT NULL, source TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    attempts INTEGER NOT NULL DEFAULT 0, last_error TEXT,
    worker_id TEXT, leased_until TIMESTAMPTZ,
    created_at TIMESTAMPTZ, updated_at TIMESTAMPTZ,
    UNIQUE (lookup_key, key_type, source)
);

CREATE TABLE IF NOT EXISTS taxpayers (
    id BIGSERIAL PRIMARY KEY, tax_id TEXT NOT NULL, name TEXT, address TEXT,
    tax_department TEXT, status TEXT, updated_at_src TIMESTAMPTZ,
    fetched_at TIMESTAMPTZ, target_id BIGINT REFERENCES targets(id),
    UNIQUE (tax_id)
);

CREATE TABLE IF NOT EXISTS lookup_hits (
    target_id BIGINT NOT NULL REFERENCES targets(id),
    taxpayer_id BIGINT NOT NULL REFERENCES taxpayers(id),
    row_no INTEGER, seen_at TIMESTAMPTZ,
    PRIMARY KEY (target_id, taxpayer_id)
);

CREATE TABLE IF NOT EXISTS taxpayer_branches (
    id BIGSERIAL PRIMARY KEY, parent_id BIGINT REFERENCES taxpayers(id),
    branch_tax_id TEXT NOT NULL, name TEXT, address TEXT, status TEXT,
    fetched_at TIMESTAMPTZ,
    UNIQUE (branch_tax_id)
);

CREATE TABLE IF NOT EXISTS raw_responses (
    id BIGSERIAL PRIMARY KEY, target_id BIGINT REFERENCES targets(id),
    attempt_no INTEGER NOT NULL DEFAULT 1,
    http_status INTEGER, result_kind TEXT, body TEXT, fetched_at TIMESTAMPTZ,
    UNIQUE (target_id, attempt_no)
);

CREATE TABLE IF NOT EXISTS captcha_review (
    id BIGSERIAL PRIMARY KEY, target_id BIGINT REFERENCES targets(id),
    worker_id TEXT, image_path TEXT, session_ref TEXT,
    status TEXT DEFAULT 'waiting',
    created_at TIMESTAMPTZ, solved_text TEXT, solved_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS robots_cache (
    host TEXT PRIMARY KEY, body TEXT, fetched_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_targets_status  ON targets(status);
CREATE INDEX IF NOT EXISTS idx_targets_claim   ON targets(status, leased_until);
CREATE INDEX IF NOT EXISTS idx_captcha_status  ON captcha_review(status);
CREATE INDEX IF NOT EXISTS idx_taxpayers_taxid ON taxpayers(tax_id);
CREATE INDEX IF NOT EXISTS idx_raw_kind        ON raw_responses(result_kind);
