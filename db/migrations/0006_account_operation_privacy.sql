-- 注销兼容：保留管理员审计与作业事实，解除已注销账号的直接关联。
-- 目标注销后来源仍处于 merged，保留只读历史并禁止恢复归属。
CREATE TABLE controls_v6 (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE RESTRICT,
    account_state TEXT NOT NULL DEFAULT 'active',
    banned_until INTEGER,
    merged_into TEXT REFERENCES users(id) ON DELETE RESTRICT,
    merged_at INTEGER,
    reason TEXT NOT NULL DEFAULT '',
    updated_by INTEGER,
    updated_at INTEGER NOT NULL,
    merge_target_deleted INTEGER NOT NULL DEFAULT 0 CHECK (merge_target_deleted IN (0,1)),
    CHECK (account_state IN ('active','disabled','banned','merged')),
    CHECK (CASE WHEN merge_target_deleted = 1
        THEN account_state = 'merged' AND merged_into IS NULL
        ELSE account_state <> 'merged' OR merged_into IS NOT NULL END)
);
INSERT INTO controls_v6 (user_id, account_state, banned_until, merged_into, merged_at, reason, updated_by, updated_at)
SELECT user_id, account_state, banned_until, merged_into, merged_at, reason, updated_by, updated_at
FROM user_account_controls;
DROP TABLE user_account_controls;
ALTER TABLE controls_v6 RENAME TO user_account_controls;
CREATE INDEX idx_user_account_controls_state ON user_account_controls(account_state, banned_until);
CREATE INDEX idx_user_account_controls_merged ON user_account_controls(merged_into);

ALTER TABLE account_operation_jobs RENAME TO account_operation_jobs_v5;
CREATE TABLE account_operation_jobs (
    id TEXT PRIMARY KEY,
    operation TEXT NOT NULL,
    source_user_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
    target_user_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
    choices_json TEXT NOT NULL,
    preview_json TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    execute_after INTEGER NOT NULL,
    created_by INTEGER NOT NULL REFERENCES admins(id) ON DELETE RESTRICT,
    created_at INTEGER NOT NULL,
    cancelled_at INTEGER,
    executed_at INTEGER,
    CHECK (operation IN ('merge', 'delete')),
    CHECK (status IN ('pending', 'cancelled', 'executing', 'completed', 'failed')),
    CHECK (source_user_id IS NOT NULL OR (target_user_id IS NULL AND status IN ('cancelled','completed')))
);
INSERT INTO account_operation_jobs (
    id, operation, source_user_id, target_user_id, choices_json, preview_json,
    status, execute_after, created_by, created_at, cancelled_at, executed_at
)
SELECT id, operation, source_user_id, target_user_id, choices_json, preview_json,
       status, execute_after, created_by, created_at, cancelled_at, executed_at
FROM account_operation_jobs_v5;
DROP TABLE account_operation_jobs_v5;

CREATE INDEX idx_account_operation_jobs_due ON account_operation_jobs(status, execute_after);
CREATE INDEX idx_account_operation_jobs_source ON account_operation_jobs(source_user_id, created_at DESC);
CREATE INDEX idx_account_operation_jobs_target ON account_operation_jobs(target_user_id);
CREATE INDEX idx_admin_audit_logs_operation ON admin_audit_logs(operation_id);

-- 已脱敏的作业只能作为历史凭据，拒绝迟到的执行结果和重新绑定。
CREATE TRIGGER protect_detached_job BEFORE UPDATE ON account_operation_jobs
WHEN OLD.source_user_id IS NULL
BEGIN
    SELECT RAISE(ABORT, 'detached operation');
END;

-- 旧版只删除了用户、物种收藏和识别历史。仅回收由服务端生成的孤立账号标识。
CREATE TEMP TABLE orphan_accounts (uid TEXT PRIMARY KEY) WITHOUT ROWID;
INSERT INTO orphan_accounts
WITH owners(uid) AS (
    SELECT user_id FROM favorites UNION SELECT user_id FROM recognitions
    UNION SELECT user_id FROM feedbacks UNION SELECT user_id FROM ai_chat_logs
    UNION SELECT user_id FROM ai_call_logs UNION SELECT used_by FROM invite_codes
    UNION SELECT user_id FROM checkins UNION SELECT user_id FROM spot_favorites
    UNION SELECT substr(actor_key, 3) FROM checkins WHERE actor_key GLOB 'u:*'
    UNION SELECT substr(actor_key, 3) FROM spot_favorites WHERE actor_key GLOB 'u:*'
)
SELECT uid FROM owners
WHERE (uid GLOB 'u_seed_?*' OR (
    uid GLOB 'u_????????-????-4???-[89ab]???-????????????'
    AND substr(uid, 3) NOT GLOB '*[^0-9a-f-]*'
    AND length(replace(uid, '-', '')) = 34
)) AND NOT EXISTS (SELECT 1 FROM users WHERE id = uid);

CREATE TEMP VIEW orphan_checkins AS
SELECT id, spot_id, distance_m FROM checkins
WHERE (user_id IN orphan_accounts AND actor_key IN ('', 'u:' || user_id))
   OR (user_id = '' AND actor_key IN (SELECT 'u:' || uid FROM orphan_accounts));

INSERT INTO privacy_counts(metric, category, bucket, events)
SELECT 'checkin', spot_id,
       CASE WHEN distance_m < 100 THEN '0-99' WHEN distance_m < 500 THEN '100-499' ELSE '500+' END,
       count(*) FROM orphan_checkins GROUP BY 2, 3
ON CONFLICT DO UPDATE SET events = events + excluded.events;

INSERT INTO privacy_counts(metric, category, events)
SELECT 'recognition', coalesce(s.id, 0), count(*) FROM recognitions r
LEFT JOIN species s ON s.id = r.species_id WHERE r.user_id IN orphan_accounts GROUP BY 2
ON CONFLICT DO UPDATE SET events = events + excluded.events;

INSERT INTO privacy_counts(metric, bucket, events)
SELECT 'feedback',
       CASE WHEN type IN ('bug','suggestion','data') THEN type ELSE 'other' END || '/' ||
       CASE WHEN status IN ('pending','replied','resolved') THEN status ELSE 'unknown' END,
       count(*) FROM feedbacks WHERE user_id IN orphan_accounts GROUP BY 2
ON CONFLICT DO UPDATE SET events = events + excluded.events;

INSERT INTO privacy_counts(metric, bucket, events)
SELECT 'chat', CASE WHEN is_bad = 1 THEN 'bad' ELSE 'normal' END, count(*)
FROM ai_chat_logs WHERE user_id IN orphan_accounts GROUP BY 2
ON CONFLICT DO UPDATE SET events = events + excluded.events;

INSERT INTO privacy_counts(metric, events)
SELECT 'chat_error', count(*) FROM ai_chat_logs
WHERE user_id IN orphan_accounts AND trim(error_msg) <> '' HAVING count(*) > 0
ON CONFLICT DO UPDATE SET events = events + excluded.events;

INSERT INTO privacy_ai_totals
SELECT CASE WHEN kind IN ('chat_http','chat_ws','identify','tts','provider_test') THEN kind ELSE 'other' END,
       count(*), sum(status IN ('ok','fallback_ok','cache_hit')), sum(status = 'error'),
       sum(status = 'aborted'), sum(fallback_used = 1), sum(cache_hit = 1),
       sum(max(latency_ms, 0)), sum(latency_ms > 0), sum(max(first_token_ms, 0)), sum(first_token_ms > 0),
       sum(prompt_tokens), sum(completion_tokens), sum(total_tokens), sum(reasoning_chars),
       sum(CASE WHEN kind IN ('chat_http','chat_ws','provider_test') THEN reply_chars ELSE 0 END),
       sum(tool_call_count)
FROM ai_call_logs WHERE user_id IN orphan_accounts GROUP BY 1
ON CONFLICT DO UPDATE SET
    calls = calls + excluded.calls, successes = successes + excluded.successes,
    errors = errors + excluded.errors, aborted = aborted + excluded.aborted,
    fallbacks = fallbacks + excluded.fallbacks, cache_hits = cache_hits + excluded.cache_hits,
    latency_sum = latency_sum + excluded.latency_sum, latency_count = latency_count + excluded.latency_count,
    first_token_sum = first_token_sum + excluded.first_token_sum,
    first_token_count = first_token_count + excluded.first_token_count,
    prompt_tokens = prompt_tokens + excluded.prompt_tokens,
    completion_tokens = completion_tokens + excluded.completion_tokens,
    total_tokens = total_tokens + excluded.total_tokens, reasoning_chars = reasoning_chars + excluded.reasoning_chars,
    reply_chars = reply_chars + excluded.reply_chars, tool_calls = tool_calls + excluded.tool_calls;

DELETE FROM favorites WHERE user_id IN orphan_accounts;
DELETE FROM recognitions WHERE user_id IN orphan_accounts;
DELETE FROM feedbacks WHERE user_id IN orphan_accounts;
DELETE FROM ai_chat_logs WHERE user_id IN orphan_accounts;
DELETE FROM ai_call_logs WHERE user_id IN orphan_accounts;
DELETE FROM checkins WHERE id IN (SELECT id FROM orphan_checkins);
DELETE FROM spot_favorites
WHERE (user_id IN orphan_accounts AND actor_key IN ('', 'u:' || user_id))
   OR (user_id = '' AND actor_key IN (SELECT 'u:' || uid FROM orphan_accounts));
UPDATE invite_codes SET used_by = '', used_at = NULL WHERE used_by IN orphan_accounts;
DROP VIEW orphan_checkins;
DROP TABLE orphan_accounts;
