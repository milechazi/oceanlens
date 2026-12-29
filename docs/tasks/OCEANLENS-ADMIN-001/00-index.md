# OceanLens 综合运营管理平台 · 任务索引

ADMIN-001 以普通用户管理为主。`39abb6a` 是分叉点，`ec815fd` 是原八提交基线，`f44ff32` 纳入第一批审查。用户运营属于第二批，尚无集成 SHA。两批均未放行。

| 要查的内容 | 入口 |
|---|---|
| 已确认范围、交付顺序、负责人和验收方式 | [01-context-plan.md](01-context-plan.md) |
| 权限继承、历史归属、注销与删除的区别 | [ADR-0001-user-admin-domain.md](../../decisions/ADR-0001-user-admin-domain.md) |
| 交接状态和后续顺序 | [02-handoff.md](02-handoff.md) |
| 分批版本、归档、恢复和待批演练 | [03-architecture-readiness.md](03-architecture-readiness.md) |
| 原有用户风控及报表要求 | [产品需求说明书](../../08-观海识物产品需求说明书-PRD.md#L371-L385) |
| 候选版本的隐私迁移 | [0004_account_privacy_aggregates.sql](../../../db/migrations/0004_account_privacy_aggregates.sql) |

主工作区另存有本地资料 `.plan/ops/OPERATIONS.md`、`docs/汇报信息/三主控与执行岗派发提示词.md`、`docs/汇报信息/archive/39abb6a候选阻塞与执行任务派发单.md` 和 `docs/汇报信息/archive/39abb6a开发主控验收回执.md`。这些资料不随 Git 分发。正式交付以治理主控确认的合并提交为准。
