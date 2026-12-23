-- ==============================================================================
-- NoteVault Database Schema Migration V3.1 (Index Tuning & Full-Text Search)
-- Focus: Partial Indexes, Unaccent GIN Trigram Search & Zero-Knowledge Metadata Shield
-- ==============================================================================

-- 1. HÀM WRAPPER IMMUTABLE CHO UNACCENT
CREATE OR REPLACE FUNCTION immutable_unaccent(text)
RETURNS text AS $$
  SELECT public.unaccent('public.unaccent', $1);
$$ LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT;

-- 2. PARTIAL UNIQUE INDEX CHO TOPICS
ALTER TABLE topics DROP CONSTRAINT IF EXISTS uq_user_topic_name;
DROP INDEX IF EXISTS uq_user_topic_name_active;
CREATE UNIQUE INDEX uq_user_topic_name_active 
ON topics (user_id, name) WHERE is_deleted = FALSE;

-- 3. INDEX CHO DANH SÁCH GHI CHÚ MÀN HÌNH CHÍNH
DROP INDEX IF EXISTS idx_notes_active_list;
CREATE INDEX idx_notes_active_list 
ON notes (user_id, is_pinned DESC, updated_at DESC) 
WHERE is_deleted = FALSE;

-- 4. INDEX PHỤC VỤ DELTA SYNC PHÂN TẬP (CURSOR SEQUENCING)
DROP INDEX IF EXISTS idx_notes_sync;
CREATE INDEX idx_notes_sync ON notes (user_id, sync_seq ASC);

DROP INDEX IF EXISTS idx_topics_sync;
CREATE INDEX idx_topics_sync ON topics (user_id, sync_seq ASC);

-- 5. INDEX GIN TÌM KIẾM THEO THẺ (TAGS ARRAY)
DROP INDEX IF EXISTS idx_notes_tags_gin;
CREATE INDEX idx_notes_tags_gin 
ON notes USING GIN (tags) 
WHERE is_locked = FALSE;

-- 6. INDEX GIN TRI-GRAM BỎ DẤU TIẾNG VIỆT (FULL-TEXT FUZZY SEARCH)
DROP INDEX IF EXISTS idx_notes_title_unaccent_trgm;
CREATE INDEX idx_notes_title_unaccent_trgm 
ON notes USING GIN (immutable_unaccent(title) gin_trgm_ops) 
WHERE is_locked = FALSE;

-- 7. INDEX TRA CỨU LỊCH SỬ REVISIONS VÀ PHIÊN THIẾT BỊ
DROP INDEX IF EXISTS idx_revisions_lookup;
CREATE INDEX idx_revisions_lookup ON note_revisions (note_id, version DESC);

DROP INDEX IF EXISTS idx_device_sessions_lookup;
CREATE INDEX idx_device_sessions_lookup ON device_sessions (device_id, user_id);
