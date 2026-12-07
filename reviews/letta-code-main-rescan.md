# letta-code main 再扫

摘要：2026-12-07 读的是 `letta-ai/letta-code` main `56f1f0d643a364b7c9bb3be2cb1383ea59cccc58`。整理进度、已提交记忆、doctor 与 dream 分开，这几条底座还在。鱼的年轮继续按一轮聊天计数，并且确认后才发布。不移植 Letta 的模型 doctor，也不移植 `letta dream <目录>`。

## 读到的位置

仓库默认分支是 main。这次列表里最新提交是 `56f1f0d`，说明是 `fix(telemetry): omit prompt args from startup_command (#6207)`。往前第四个提交把版本号写成 0.34.93。2026-11-18 的笔记钉在 `69a7a1518420eaff46a7a3f39f1c6cb6890f52fd`，那次笔记仍留在 `docs/LETTA-MEMORY-PROMPT-20261118.md`。

读过的文件：

- `src/cli/helpers/reflection-transcript.ts`：`countAssistantRows` 只数 `kind === "assistant"`。状态格式是 `v3_assistant_steps`。成功结束时，`finalizeAutoReflectionPayload` 才改 `reflected_through_message_id`。`success` 为假时只把原状态写回去。
- `src/agent/memory-worktree.ts`：`reflectionIntegrationConsumesTranscript` 只在 `merged` 或 `no_changes` 时为真。`reflectionIntegrationShouldRecompile` 只在 `merged` 时为真。
- `src/cli/helpers/reflection-launcher.ts`：完成是否算成功，取决于子任务成功并且上面那个消费判断为真。失败、父库有未提交改动、合并冲突、改动没提交干净，完成消息都写着以后再试。
- `src/backend/local/system-prompt-compilation.ts`：`getCommittedMemfsRevision` 执行 `git rev-parse --verify --quiet HEAD`，正文用 `git show <修订>:<路径>`。
- `src/cli/helpers/doctor-command.ts`：`buildDoctorMessage` 要求当前对话用 Skill `context-doctor` 调查，调查用的是普通工具和这段对话。
- `src/websocket/listener/commands/memory.ts`：`handleListMemoryCommand` 扫描记忆目录里的 Markdown 和图片。`include_references` 为真时，从正文里抽出文件之间的链接。
- `src/cli/subcommands/dream.ts`：`letta dream <目录>` 展开成新建 agent 的无头运行，带 `--memfs` 和 `--yolo`。`--budget-usd` 把花费上限写进环境和提示。

没有读取 Letta 的私有聊天，也没有调用它的模型。

## 和设计文档的出入

Letta 写功能时按它自己的架构走。`docs/MEMORY-MANAGEMENT.md` 的命令表是鱼的年轮早期的快捷入口说明，不能当成 Letta 源码的规格，也不能反过来要求源码改回那张表。

| 入口 | 设计文档那张表 | Letta 源码 main `56f1f0d` |
| --- | --- | --- |
| `/dream` | 打开和 `/sleep` 相同的本地整理流程 | `letta dream <目录>`：新建 agent，可带美元预算，从旧轨迹写记忆 |
| `/sleep` | 选原话、出候选、核对后发布 | 源码里对应的是 reflection，不是一条同名 sleep。合并成功会写入记忆库 |
| `/reflect` | 按原话做人工理解，没有自动反思 | 自动子任务。按 assistant 行计数。`merged` 或 `no_changes` 才把进度往前推 |
| `/doctor` | 完整性、来源、可选召回回放。不做模型语义深检查 | 当前对话加载 `context-doctor`，用模型和普通工具调查 |
| `/sleeptime` | 打开页面时提醒积压。自动模型调度未接入 | reflection 用步数阈值触发，设置里是 `min_turn_count` |
| `/recompile` | 重建并校验目录，写明不等于 Letta 的 agent 重编译 | 只有记忆合并成功才重编译系统提示。`no_changes` 不重编译 |

同页后文已经写过：Letta 把 reflect、sleeptime、compact、memfs、recompile 分成不同职责，dreaming 依赖模型工作器，本项目不声称命令兼容。表里「dream 等于 sleep」和这段后文、也和 Letta 源码，都不在同一层。

鱼的年轮后来落地的口径在总表 E，不在那张旧表。`/sleep` 只出候选，确认才发布。`/dream` 是试想页。`/doctor` 只报告。计数是完成的一轮聊天。这三处靠近鱼的年轮自己的规则。doctor 不做模型深查，这一点靠近设计文档，离开了 Letta 的 `context-doctor`。

## 和本分支怎么对

本分支的整理在 `claude-code/product/memory-tree/organize-enhancement.mjs`。

- 一轮是交给 `note()` 的主人原话加完成回复。Letta 数的是 assistant 行。两边都不用工具行或推理行当进度。
- 「无变更」调用 `commitSettlement`，进度过这批，不发布。这对应 Letta 的 `no_changes`：消费这段记录，但不重新编译记忆。
- 「失败待重试」只保存批次，不推进 `settled`。这对应 Letta 里消费判断为假、进度不前移。
- 「待预览」停住，`confirm()` 才 `publish`。Letta 在 reflection 合并成功时会把记忆写进库。这一步本分支不照搬。
- `sleep()` 返回 `writes:false`。`/dream` 不调用整理。`/doctor` 只做来源和三层核对，不加载 `context-doctor`。

## 这次不搬的东西

Letta 现在还有显式合并策略、云端 reflection 进度、一次最多五段记录的自动选择，以及带美元预算的 dream。这些都不是本分支已经落地的整理。真实 QQ、账单金额、登录站、视频动作和独立客户端，也不因为这次扫到 Letta 就写成完成。
