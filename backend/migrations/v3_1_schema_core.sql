-- ==============================================================================
-- NoteVault Database Schema Migration V3.1 (Core DDL)
-- Focus: Zero-Knowledge Architecture, Dual-Wrapped VMK, Delta Sync, OCC & Revisions
-- ==============================================================================

-- 1. KÍCH HOẠT EXTENSIONS & SEQUENCE TOÀN CỤC
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pg_trgm";
CREATE EXTENSION IF NOT EXISTS "unaccent";

-- Sequence toàn cục: Cấp phát số thứ tự tăng dần duy nhất phục vụ Delta Sync hợp nhất
CREATE SEQUENCE IF NOT EXISTS global_sync_seq START WITH 1 INCREMENT BY 1;

-- 2. BẢNG USERS: LOẠI BỎ HASH PIN, THÊM CẤU HÌNH ZERO-KNOWLEDGE & DUAL-WRAP VMK
ALTER TABLE users 
    DROP COLUMN IF EXISTS private_pin_hash,
    DROP COLUMN IF EXISTS pin_salt,
    ADD COLUMN IF NOT EXISTS kdf_salt VARCHAR(64) NULL,
    ADD COLUMN IF NOT EXISTS kdf_params JSONB NULL,
    ADD COLUMN IF NOT EXISTS encrypted_vault_key TEXT NULL,
    ADD COLUMN IF NOT EXISTS vault_key_iv VARCHAR(32) NULL,
    ADD COLUMN IF NOT EXISTS recovery_salt VARCHAR(64) NULL,
    ADD COLUMN IF NOT EXISTS recovery_encrypted_vault_key TEXT NULL,
    ADD COLUMN IF NOT EXISTS recovery_vault_iv VARCHAR(32) NULL,
    ADD COLUMN IF NOT EXISTS vault_version INT DEFAULT 0 NOT NULL;

-- 3. BẢNG VAULT_KEY_HISTORY: LƯU VẾT XOAY KHÓA CHỐNG RANSOMWARE
CREATE TABLE IF NOT EXISTS vault_key_history (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    vault_version INT NOT NULL,
    encrypted_vault_key TEXT NOT NULL,
    vault_key_iv VARCHAR(32) NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

-- 4. BẢNG TOPICS: BỔ SUNG ĐỒNG BỘ VÀ XÓA MỀM
ALTER TABLE topics 
    ADD COLUMN IF NOT EXISTS color VARCHAR(20) DEFAULT '#6B7280',
    ADD COLUMN IF NOT EXISTS sort_order INT DEFAULT 0 NOT NULL,
    ADD COLUMN IF NOT EXISTS is_deleted BOOLEAN DEFAULT FALSE NOT NULL,
    ADD COLUMN IF NOT EXISTS sync_seq BIGINT DEFAULT nextval('global_sync_seq') NOT NULL;

-- 5. BẢNG NOTES: BẢO VỆ CONCURRENCY (OCC), DELTA SYNC & ZERO-KNOWLEDGE PAYLOAD
ALTER TABLE notes 
    ADD COLUMN IF NOT EXISTS content_raw TEXT NULL,
    ADD COLUMN IF NOT EXISTS content_encrypted TEXT NULL,
    ADD COLUMN IF NOT EXISTS content_iv VARCHAR(32) NULL,
    ADD COLUMN IF NOT EXISTS key_iv VARCHAR(32) NULL,
    ADD COLUMN IF NOT EXISTS is_archived BOOLEAN DEFAULT FALSE NOT NULL,
    ADD COLUMN IF NOT EXISTS is_deleted BOOLEAN DEFAULT FALSE NOT NULL,
    ADD COLUMN IF NOT EXISTS version INT DEFAULT 1 NOT NULL,
    ADD COLUMN IF NOT EXISTS sync_seq BIGINT DEFAULT nextval('global_sync_seq') NOT NULL,
    ADD COLUMN IF NOT EXISTS last_revision_at TIMESTAMPTZ NULL,
    ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ NULL;

-- 6. BẢNG NOTE_REVISIONS: LỊCH SỬ PHIÊN BẢN (CHỨA ĐỦ THÔNG SỐ ĐỂ GIẢI MÃ NOTE KHÓA)
CREATE TABLE IF NOT EXISTS note_revisions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    note_id UUID NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
    version INT NOT NULL,
    title TEXT NOT NULL,
    content_raw TEXT NULL,
    content_encrypted TEXT NULL,
    content_iv VARCHAR(32) NULL,
    encrypted_key TEXT NULL,
    key_iv VARCHAR(32) NULL,
    is_locked BOOLEAN DEFAULT FALSE NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

-- 7. BẢNG DEVICE_SESSIONS: DUY TRÌ PHIÊN ĐĂNG NHẬP 1 NĂM CHO THIẾT BỊ ANDROID / ARCH
CREATE TABLE IF NOT EXISTS device_sessions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    device_id VARCHAR(128) NOT NULL,
    device_name VARCHAR(100) NULL,
    refresh_token_hash VARCHAR(255) NOT NULL,
    last_active_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
    CONSTRAINT uq_user_device UNIQUE (user_id, device_id)
);
