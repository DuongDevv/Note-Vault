-- ==============================================================================
-- NoteVault Database Schema Migration V3.1 (Triggers, Rules & Integrity Constraints)
-- Focus: Independent Sync Triggers, Revisions Pruning & Zero-Knowledge Enforcement
-- ==============================================================================

-- 1. TRIGGER RIÊNG CHO BẢNG NOTES
CREATE OR REPLACE FUNCTION trg_notes_sync_seq()
RETURNS TRIGGER AS $$
BEGIN
    NEW.sync_seq = nextval('global_sync_seq');
    NEW.updated_at = NOW();
    
    -- Khi chuyển từ Unlocked -> Locked: Xóa sạch revision cũ tránh lộ plaintext trong DB
    IF OLD.is_locked = FALSE AND NEW.is_locked = TRUE THEN
        DELETE FROM note_revisions WHERE note_id = NEW.id;
    END IF;
    
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_notes_sync_update ON notes;
CREATE TRIGGER trg_notes_sync_update
BEFORE UPDATE ON notes
FOR EACH ROW EXECUTE FUNCTION trg_notes_sync_seq();

-- 2. TRIGGER RIÊNG CHO BẢNG TOPICS (TUYỆT ĐỐI KHÔNG ĐỌC CỘT IS_LOCKED)
CREATE OR REPLACE FUNCTION trg_topics_sync_seq()
RETURNS TRIGGER AS $$
BEGIN
    NEW.sync_seq = nextval('global_sync_seq');
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_topics_sync_update ON topics;
CREATE TRIGGER trg_topics_sync_update
BEFORE UPDATE ON topics
FOR EACH ROW EXECUTE FUNCTION trg_topics_sync_seq();

-- 3. STORED PROCEDURE DỌN DẸP REVISIONS (GIỮ TỐI ĐA 20 BẢN GẦN NHẤT)
CREATE OR REPLACE FUNCTION prune_note_revisions(target_note_id UUID)
RETURNS VOID AS $$
BEGIN
    DELETE FROM note_revisions
    WHERE id IN (
        SELECT id FROM note_revisions
        WHERE note_id = target_note_id
        ORDER BY version DESC
        OFFSET 20
    );
END;
$$ LANGUAGE plpgsql;

-- 4. CHECK CONSTRAINT: BẢO VỆ TÍNH NHẤT QUÁN CỦA NOTE KHÓA (ZERO-KNOWLEDGE)
ALTER TABLE notes DROP CONSTRAINT IF EXISTS chk_note_payload_consistency;

ALTER TABLE notes
    ADD CONSTRAINT chk_note_payload_consistency CHECK (
        (is_locked = TRUE  AND content_raw IS NULL AND tags = '{}'::TEXT[] 
         AND content_encrypted IS NOT NULL AND encrypted_key IS NOT NULL 
         AND content_iv IS NOT NULL AND key_iv IS NOT NULL) OR
        (is_locked = FALSE AND content_encrypted IS NULL AND encrypted_key IS NULL 
         AND content_iv IS NULL AND key_iv IS NULL)
    );
