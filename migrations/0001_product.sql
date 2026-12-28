-- 产品使用统计与站内反馈：仅汇总计数与短期去重凭据。
-- 不保存问题、牌面、解读正文、会话 ID、长期浏览器 ID、IP、UA 或完整 URL。
-- 应用后不可通过客户端接口读取凭据；只读周报见 scripts/reports/product-weekly.sql。

CREATE TABLE IF NOT EXISTS metric_counts (
  metric_day TEXT NOT NULL,
  name TEXT NOT NULL CHECK (name IN (
    'visit_started',
    'question_opened',
    'visit_confirmed_new_session',
    'visit_completed_new_session',
    'question_confirmed',
    'reading_started',
    'cards_drawn',
    'reading_completed',
    'ai_selected',
    'ai_result_shown',
    'ai_technical_failure',
    'first_completed',
    'first_return_visit',
    'first_return_completed',
    'same_day_extra_completed'
  )),
  day_offset INTEGER NOT NULL DEFAULT 0 CHECK (day_offset BETWEEN 0 AND 30),
  count INTEGER NOT NULL DEFAULT 0 CHECK (count >= 0),
  PRIMARY KEY (metric_day, name, day_offset)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS feedback_counts (
  rating_day TEXT NOT NULL,
  release_version TEXT NOT NULL,
  prompt_version TEXT NOT NULL,
  rating TEXT NOT NULL CHECK (
    rating IN (
      'rating_total',
      'helpful',
      'partly_helpful',
      'not_helpful',
      'reason:new_angle',
      'reason:clarified_thinking',
      'reason:found_omissions',
      'reason:actionable_steps',
      'reason:felt_understood',
      'reason:other',
      'reason:missed_question',
      'reason:too_generic',
      'reason:weak_card_connection',
      'reason:too_long',
      'reason:lacks_actions',
      'reason:felt_uncomfortable'
    )
  ),
  count INTEGER NOT NULL DEFAULT 0 CHECK (count >= 0),
  PRIMARY KEY (rating_day, release_version, prompt_version, rating)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS event_receipts (
  event_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  occurred_day TEXT NOT NULL,
  attribution_day TEXT NOT NULL,
  day_offset INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
) WITHOUT ROWID;

CREATE TRIGGER IF NOT EXISTS event_receipts_reject_conflict
BEFORE INSERT ON event_receipts
WHEN EXISTS (
  SELECT 1 FROM event_receipts
  WHERE event_id = NEW.event_id
    AND (
      name <> NEW.name OR
      occurred_day <> NEW.occurred_day OR
      attribution_day <> NEW.attribution_day OR
      day_offset <> NEW.day_offset
    )
)
BEGIN
  SELECT RAISE(ABORT, 'event_conflict');
END;

CREATE TRIGGER IF NOT EXISTS event_receipts_count
AFTER INSERT ON event_receipts
BEGIN
  INSERT INTO metric_counts (metric_day, name, day_offset, count)
  VALUES (NEW.attribution_day, NEW.name, NEW.day_offset, 1)
  ON CONFLICT(metric_day, name, day_offset)
  DO UPDATE SET count = count + 1;
END;

CREATE TABLE IF NOT EXISTS feedback_receipts (
  feedback_id TEXT PRIMARY KEY,
  rating TEXT NOT NULL CHECK (rating IN ('helpful', 'partly_helpful', 'not_helpful')),
  prompt_version TEXT NOT NULL,
  release_version TEXT NOT NULL,
  rating_day TEXT NOT NULL,
  reasons TEXT,
  reasons_updated_at INTEGER,
  created_at INTEGER NOT NULL
) WITHOUT ROWID;

CREATE TRIGGER IF NOT EXISTS feedback_receipts_reject_conflict
BEFORE INSERT ON feedback_receipts
WHEN EXISTS (
  SELECT 1 FROM feedback_receipts
  WHERE feedback_id = NEW.feedback_id
    AND (
      rating <> NEW.rating OR
      prompt_version <> NEW.prompt_version OR
      release_version <> NEW.release_version OR
      rating_day <> NEW.rating_day
    )
)
BEGIN
  SELECT RAISE(ABORT, 'feedback_conflict');
END;

CREATE TRIGGER IF NOT EXISTS feedback_receipts_count_rating
AFTER INSERT ON feedback_receipts
BEGIN
  INSERT INTO feedback_counts (rating_day, release_version, prompt_version, rating, count)
  VALUES (NEW.rating_day, NEW.release_version, NEW.prompt_version, 'rating_total', 1)
  ON CONFLICT(rating_day, release_version, prompt_version, rating)
  DO UPDATE SET count = count + 1;

  INSERT INTO feedback_counts (rating_day, release_version, prompt_version, rating, count)
  VALUES (NEW.rating_day, NEW.release_version, NEW.prompt_version, NEW.rating, 1)
  ON CONFLICT(rating_day, release_version, prompt_version, rating)
  DO UPDATE SET count = count + 1;
END;

-- 原因只能补充一次；触发器只对新增标签增量计数，不重复放大基础评价数。
CREATE TRIGGER IF NOT EXISTS feedback_receipts_count_reasons
AFTER UPDATE OF reasons ON feedback_receipts
WHEN NEW.reasons IS NOT NULL AND NEW.reasons <> COALESCE(OLD.reasons, '')
BEGIN
  INSERT INTO feedback_counts (rating_day, release_version, prompt_version, rating, count)
  SELECT NEW.rating_day, NEW.release_version, NEW.prompt_version, 'reason:' || reason.value, 1
  FROM json_each(NEW.reasons) AS reason
  WHERE reason.value NOT IN (SELECT value FROM json_each(COALESCE(OLD.reasons, '[]')))
  ON CONFLICT(rating_day, release_version, prompt_version, rating)
  DO UPDATE SET count = count + 1;
END;

CREATE INDEX IF NOT EXISTS event_receipts_created_at ON event_receipts (created_at);
CREATE INDEX IF NOT EXISTS feedback_receipts_created_at ON feedback_receipts (created_at);
