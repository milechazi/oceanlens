-- OceanLens 用户运营管理模型
-- 追加于 0004，禁止修改已执行迁移。

CREATE TABLE user_groups (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    description TEXT NOT NULL DEFAULT '',
    chat INTEGER,
    identify INTEGER,
    checkin INTEGER,
    feedback INTEGER,
    chat_daily INTEGER,
    identify_daily INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    CHECK (chat IS NULL OR chat IN (0, 1)),
    CHECK (identify IS NULL OR identify IN (0, 1)),
    CHECK (checkin IS NULL OR checkin IN (0, 1)),
    CHECK (feedback IS NULL OR feedback IN (0, 1)),
    CHECK (chat_daily IS NULL OR chat_daily >= 0),
    CHECK (identify_daily IS NULL OR identify_daily >= 0)
);

CREATE TABLE user_group_members (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE RESTRICT,
    group_id TEXT NOT NULL REFERENCES user_groups(id) ON DELETE RESTRICT,
    assigned_by INTEGER,
    assigned_at INTEGER NOT NULL
);

CREATE TABLE user_tags (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);

CREATE TABLE user_tag_members (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    tag_id TEXT NOT NULL REFERENCES user_tags(id) ON DELETE RESTRICT,
    assigned_by INTEGER,
    assigned_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, tag_id)
);

CREATE TABLE user_policy_overrides (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE RESTRICT,
    chat INTEGER,
    identify INTEGER,
    checkin INTEGER,
    feedback INTEGER,
    chat_daily INTEGER,
    identify_daily INTEGER,
    updated_by INTEGER,
    updated_at INTEGER NOT NULL,
    CHECK (chat IS NULL OR chat IN (0, 1)),
    CHECK (identify IS NULL OR identify IN (0, 1)),
    CHECK (checkin IS NULL OR checkin IN (0, 1)),
    CHECK (feedback IS NULL OR feedback IN (0, 1)),
    CHECK (chat_daily IS NULL OR chat_daily >= 0),
    CHECK (identify_daily IS NULL OR identify_daily >= 0)
);

CREATE TABLE user_account_controls (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE RESTRICT,
    account_state TEXT NOT NULL DEFAULT 'active',
    banned_until INTEGER,
    merged_into TEXT REFERENCES users(id) ON DELETE RESTRICT,
    merged_at INTEGER,
    reason TEXT NOT NULL DEFAULT '',
    updated_by INTEGER,
    updated_at INTEGER NOT NULL,
    CHECK (account_state IN ('active', 'disabled', 'banned', 'merged')),
    CHECK ((account_state = 'merged' AND merged_into IS NOT NULL) OR account_state <> 'merged')
);

CREATE TABLE admin_audit_logs (
    id TEXT PRIMARY KEY,
    admin_id INTEGER NOT NULL REFERENCES admins(id) ON DELETE RESTRICT,
    action TEXT NOT NULL,
    target_user_id TEXT REFERENCES users(id) ON DELETE RESTRICT,
    operation_id TEXT,
    summary_json TEXT NOT NULL DEFAULT '{}',
    created_at INTEGER NOT NULL
);

CREATE TABLE account_operation_jobs (
    id TEXT PRIMARY KEY,
    operation TEXT NOT NULL,
    source_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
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
    CHECK (status IN ('pending', 'cancelled', 'executing', 'completed', 'failed'))
);

CREATE INDEX idx_user_group_members_group ON user_group_members(group_id);
CREATE INDEX idx_user_tag_members_tag ON user_tag_members(tag_id);
CREATE INDEX idx_user_account_controls_state ON user_account_controls(account_state, banned_until);
CREATE INDEX idx_user_account_controls_merged ON user_account_controls(merged_into);
CREATE INDEX idx_admin_audit_logs_target ON admin_audit_logs(target_user_id, created_at DESC);
CREATE INDEX idx_admin_audit_logs_admin ON admin_audit_logs(admin_id, created_at DESC);
CREATE INDEX idx_account_operation_jobs_due ON account_operation_jobs(status, execute_after);
CREATE INDEX idx_account_operation_jobs_source ON account_operation_jobs(source_user_id, created_at DESC);
