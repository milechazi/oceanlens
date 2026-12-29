-- v4.1 智能体可观测性只读字段升级：
-- 1) ai_chat_logs 新增 req_id，便于管理后台一键复制全链路排障标识；
-- 2) ai_call_logs 新增 tool_call_count 与 tool_trace_json，供管理后台「AI 智能体监控」自动聚合真实工具调用次数。

ALTER TABLE ai_chat_logs ADD COLUMN req_id TEXT NOT NULL DEFAULT '';
ALTER TABLE ai_call_logs ADD COLUMN tool_call_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE ai_call_logs ADD COLUMN tool_trace_json TEXT NOT NULL DEFAULT '[]';

CREATE INDEX IF NOT EXISTS idx_ai_chat_logs_req_id ON ai_chat_logs(req_id);
