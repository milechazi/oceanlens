-- 注销账号匿名汇总。仅保存聚合指标，不保存账号、设备、会话、请求号或原始文本。
CREATE TABLE privacy_counts (
    metric TEXT NOT NULL,
    category INTEGER NOT NULL DEFAULT 0,
    bucket TEXT NOT NULL DEFAULT '',
    events INTEGER NOT NULL,
    PRIMARY KEY (metric, category, bucket)
) WITHOUT ROWID;

CREATE TABLE privacy_ai_totals (
    kind TEXT PRIMARY KEY,
    calls INTEGER NOT NULL,
    successes INTEGER NOT NULL,
    errors INTEGER NOT NULL,
    aborted INTEGER NOT NULL,
    fallbacks INTEGER NOT NULL,
    cache_hits INTEGER NOT NULL,
    latency_sum INTEGER NOT NULL,
    latency_count INTEGER NOT NULL,
    first_token_sum INTEGER NOT NULL,
    first_token_count INTEGER NOT NULL,
    prompt_tokens INTEGER NOT NULL,
    completion_tokens INTEGER NOT NULL,
    total_tokens INTEGER NOT NULL,
    reasoning_chars INTEGER NOT NULL,
    reply_chars INTEGER NOT NULL,
    tool_calls INTEGER NOT NULL
) WITHOUT ROWID;

CREATE INDEX idx_feedbacks_user ON feedbacks(user_id);
CREATE INDEX idx_chat_logs_user ON ai_chat_logs(user_id);
CREATE INDEX idx_call_logs_user ON ai_call_logs(user_id);
CREATE INDEX idx_checkins_user ON checkins(user_id);
CREATE INDEX idx_spot_favorites_user ON spot_favorites(user_id);
CREATE INDEX idx_invites_owner ON invite_codes(used_by);
