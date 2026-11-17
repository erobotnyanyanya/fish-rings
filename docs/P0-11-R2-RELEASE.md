# P0-11-R2：修复人设重复注册与普通会话接入

日期：2026-11-17。前版提交：556641c9e4a28fa24490af58f9478598de941f28。插件版本：0.3.2；DSH Desktop：0.2.2-rc.3。

## 摘要

主人实际点击新建会话时遇到 `agent-preset/invalid`，提示 `deployment:persona-prefix` 重复注册。根因是本方安装包把独立测试所需的 DSH 组件全部声明成普通运行依赖，和 Desktop 自带组件混用，导致会话作用域身份分裂。原有简化宿主测试未覆盖这类组合，责任在接头打包与验证范围。

R2 改为与宿主共享组件，补齐会话预设的创建及恢复逻辑。15 项接头回归、独立安装包、ENGCORE 完整 web profile 新建/复用及跨进程恢复均通过。三轮相关记忆数为 2、0、0，人设每轮一份；真实模型与 QQ 调用为零。界面实点另由主人操作并与后台回执交叉核对，不把程序测试记成浏览器验收。

## 修复内容

- `scripts/package-dsh.mjs`：DSH/Cordis 组件移入 peerDependencies；devDependencies 保留独立测试副本。发布包不再用普通 dependencies 抢占宿主组件。
- `integrations/dsh/ordinary.mjs`：新会话按 DSH 当前默认 preset 在 agent scope 中组装；恢复时读取该会话记录的 preset。旧记录没有 preset 时选取当前默认并追加选择事件。无效预设拒绝创建并保留失败绑定，不退回另一份人设掩盖错误。
- `integrations/dsh/client.mjs`、`worker.mjs`：干净的离线子进程接收九个固定代码模块位置，不继承宿主配置或 NODE_OPTIONS。读取权限只覆盖插件和组件代码树；ASAR 虚拟目录显式列出代码后代，不放开用户资料目录。保持网络、工具执行、子进程调用阻断。
- 锁定的直接依赖 Zod 从 4.3.6 对齐到目标 DSH 已使用的 4.6.6，修复安装检查报告的受限集合内存消耗问题；更新后独立安装报告 0 项已知漏洞。没有使用强制批量升级。
- `scripts/dsh-profile-probe.mjs`：只供一次性隔离 profile 的后台集成回归，覆盖四个内置 preset、原生会话创建/复用、实际普通 AgentLoop 输入、重启恢复和旧离线检查。交给主人前移除诊断 patch，避免自动产生后续测试轮次。

底座、共同输入、运行器及旧断言未改；CORE-P0-08-R1 的七个构建文件逐项一致。

## 最小复现与验证

基线成对实验：Desktop 的 scope 配 Desktop 的 SystemPrompt 成功；安装包副本内部配套也成功；两者交叉混用的两个方向都返回与截图相同的重复人设错误。不是实际注册了两张角色卡，而是模块私有的 scope 标识无法互认。

| 验证 | 结果 |
| --- | --- |
| 本地接头回归 | 15/15，包括预设隔离、默认变化后旧会话仍保留原身份、坏预设拒绝、来源失效、暂停、真实调用拦截 |
| 独立 npm 安装包 | 55 个清单文件复算；真实 Connection 内部调用、激活/停用/重新启用、持久恢复；三轮记忆 2/0/0 |
| ENGCORE 完整 web profile | standard/ptc/minimal/cordis 均无 broken；原生新建和复用成功；两轮记忆 2/0，人设各一份 |
| ENGCORE 服务重启后恢复 | 沿用 standard；仅打开不发送；手动驱动第三轮后用户对话三条，当前记忆 0，人设一份 |
| ENGCORE 离线检查子进程 | 两次完整宿主回归都通过，无网络或工具调用 |
| 主人实际点击 | 单独记录，不纳入上述自动通过数字 |

阶段性失败日志也保留：一次测试 profile 的 bundle 未登记、离线子进程找不到宿主共享组件、Node 对 ASAR 虚拟目录的权限识别，以及独立安装尚未结束时提前启动的无效验证。它们不能作为通过证据；最终包在安装完成后重新核验。

## 封存与原始证据

- 插件包：`FISH-RINGS-DSH-P0-11-R2-20261117.tgz`，188654 字节，SHA-256 `b17c11433326b9dcc2139f15c35da41dbdc2d49477f7cf01ec207eb596608804`。
- 包清单 SHA-256：`9fcaf1d30c5debfd44be68ad54c890487a46b1c1663e3da9bc67a1a24e01cc7a`；含 npm-shrinkwrap。pnpm 的实际解析由目标 profile 的锁文件另行留证。
- 旧 R1 源清单原字节备份：`baseline/source-release-P0-11-R1.json`，SHA-256 `0d200b597f8d6f058cabeb694517f2fd98536f7c581db52f24e6c34443224095`。旧 R1/P0-11 包和测试现场继续保留。
- 本机原始证据：`github-first-push/local-evidence/P0-11-R2-20261117/`，包含主人错误截图、scope 成对复现、15 项输出、独立包回执、完整 profile 和恢复回执。仅本地保存。
- ENGCORE 原始现场：`C:/Users/FelixAdmin/Documents/fish-rings-validation/P0-11-R2-20261117/`。`probe-release/` 是最终包完整宿主回归，`probe-resume/` 是跨进程恢复；`probe-attempt*` 是保留的开发期记录。
- R1 的 `ui-20261117T094456Z/r1/` 留在原处；日常 desktop profile 未安装本轮包。

## 仍未声称通过的内容

浏览器工具对原测试地址的已保存权限拒绝没有解除。本轮不换浏览器、地址或调试通道绕过；实际界面步骤由主人操作，后台只读核对时排除自动回归产生的会话/轮次。任意自然语言冲突仍需人工判断，结构去重通过不代表语义理解通过。真实模型、QQ、正式验收仍为 not_run。

主人确认 R2 能新建会话，但随后点击 DSH 的“新会话”或 TST 工作区，在另一会话发送时得到 `ordinary_session_required`。只读核对显示新建的鱼的年轮会话尚无输入，消息发到了未绑定的 DSH 会话。当前入口必须是“鱼的年轮 → 普通对话接入 → 已连接的测试会话 → 去 DSH 聊天”，打开后直接发送，不再次点宿主“新会话”。这是目前需要进一步简化的使用门槛；不能把任意 DSH 新会话写成已经自动接入，也不能为消除错误而自动读取或绑定其他会话。

依赖声明依据：[DSH 官方插件打包说明](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/develop/basic/publish.md)。版本和运行事实来自目标机 0.2.2-rc.3 的安装文件及本轮回执，不将 master 文档当成已安装版本的证据。
