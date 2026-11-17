# 鱼的年轮：DSH 记忆插件

本版把记忆接入 DSH 普通对话：从侧栏“鱼的年轮 → 普通对话接入”点“新建并打开测试聊天”，插件会准备好测试工作区并打开已连接的会话，直接在打开的聊天框发送，再回来核对每轮实际输入。记录器不调用真实模型、不连接 QQ。记忆树、整理队列和伙伴偏好继续保留。启用插件时启动，停用时清理；普通使用不运行 BAT，不另开网页服务或模型桥端口。

本版增加“心情与主动安排”：从普通会话旁进入，查看本会话状态、依据和待办。默认活泼主动，可暂停、延后、忽略或完成；草稿不会自动发送。模型输出接口已接入认知流程，真实模型效果仍待验证。临时状态不直接改身份，未确认约定不会冒充已约好的事。

心情与自我驱动现为独立模块，接收有来源的目标评估，分别保留短时反应与持续心情，并在已允许的事项中按约定、兴趣、难度和重复程度选题。它不依赖 DSH，也不自行获取网络或模型权限。

本轮统一保持离线：对话与理解页也禁止真实模型发起和旧任务重试。心情支持多种感觉并存、低把握仅记录、只说状态／附依据／不影响回复、可调平复速度与旧记录翻页。本版已接上普通聊天结束后的独立评估、明确绑定的跨会话延续与兴趣成长；评估使用本地预写结果，真实模型质量尚未验证。

先在心情页建立伙伴记录，再在普通会话旁选择“兴趣萌芽／继续探索／暂时放一放”合成演练，回 DSH 发一句话。到“心情与主动安排”看双方原话和评估、采用兴趣；另一段聊天明确绑定同一伙伴后延续新状态。未绑定的聊天仍分别记录，旧记录不自动合并。普通记录器回执不产生情感变化。

0.6.0 新增从兴趣提出的本地小行动：点“开始整理”生成带来源的探索卡，看成果后填写反馈；“需要调整”会提出关联的下一步。失败保留输入，可明确重试，最多三次；已收到的结果恢复时复用。默认先提出、等你执行；主动节奏中可允许自行整理，和聊天草稿共用每日名额与间隔。全部仍为本地模板和记录器，没有联网、真实模型、QQ 或自动发布。

0.6.1 修正 DSH 单次模型接头的系统提示传递：规则、人设与记忆合并为一个完整系统提示，避免后面的片段覆盖前面的内容；同时明确轮后评估的数字与混合情绪格式。产品默认入口仍为离线记录器。单独获准的合成模型试验不能代表普通聊天已全面开放真实模型，或已通过语义质量验收。

0.7.0 增加独立 OneBot 实验接头，固定 `dsh-onebot-qq@0.10.0`。正常安装不会启动它。实验端点由程序自己在本机临时创建，使用合成群聊、私聊和本地记录器，不能填入真实 QQ 地址。各群／私聊使用独立原件库，记忆只由鱼的年轮提供；断线重放记录持久保存，发送结果不确定时保留待核对状态，不自动再发。范围是纯文字与隔离验证，尚未开放真实 QQ、模型、图片、表情或群权限操作。

## 安装与使用

0.8.0 将普通聊天的记忆改为最多四条、每条最多 300 字符的摘录。DSH 原生工具可按本轮引用查正文或原话，每次 1000 字符、每轮合计最多 4000 字符；换话题退出上轮展开内容。记录页可直接“核对原话”，或开启“演练按需读取原话”观察记录器完整工具流程。人设仍由 DSH 单独提供。后台整理可暂停，重试复用已备材料，明确发布后任务显示“已发布为记忆”；普通聊天处理期间暂不新开后台任务。整理仍需人工核对，不能把本地摘录叫作模型反思。

在独立测试 profile 的“插件 → 添加插件”选择本版本地 tgz，安装后启用。先使用“隔离示例库”，发“海边拍照的计划还记得吗？”，再发一条无关的话。记录页应显示第一轮找回记忆，下一轮没有旧记忆残留。普通测试会话固定使用“鱼的年轮 · 本地记录器”；误切真实模型会停止，不会替你调用。不要为这次验证配置密钥或安装 QQ 插件。

本版 0.5.0 针对 DSH Desktop 0.2.2-rc.3，补齐测试会话的工作区归属，保留人设与公共接口共存修复。旧测试会话点“去 DSH 聊天”时也会补齐归属。其他 DSH 会话不会自动接入。界面实点与后台验证分别记录，不能把模块测试当作视觉验收。宿主需 Node 24 与 Git；原件子进程和 SQLite 底座不变。Desktop 的宿主使用 Electron RunAsNode，隔离记录器子进程也保留这个运行模式。

默认数据位置 Windows 为用户目录下 AppData/Local/FishRings，其他平台为 .local/share/fish-rings。本版只验证 Windows。数据与插件安装目录分离。停用、升级插件不删除资料。不会自动接管旧验证目录；迁移旧资料须单独核对，不能暗中搬库。

## 功能边界

- 模糊回忆：分词与近义词表，显示找回依据；相似事件分开，必须核对日期、人物和原话，不宣称通用语义理解。
- 后台整理：仅处理明确选择的原话，准备摘录候选。反思任务准备依据与核对问题，本轮不调用模型得出结论。
- 临时伙伴偏好：由主人选择表达方式和兴趣，到期恢复自然；不从一次情绪推断永久人格。
- 近况关心：可选择准备草稿，始终未发送。没有 QQ、主动投递、联网探索或语音通道。
- 模型输入和费用：同一份 DSH 调用记录、失败恢复和手动发布流程。没有后台自动模型消费。

## 维护者

在源码项目固定 Node 下运行 scripts/package-dsh.mjs，输出到新的 runs/dsh-package-*。只复制显式源码和验证过的运行文件；没有聊天、角色卡、数据库、密钥或原始审计现场。安装器需要准备原生 SQLite 依赖，不要复制另一运行时的 node_modules。

插件 Host 使用 DSH Connection 的两条精确 Fetch 路由 /api/fish-rings/page 与 /api/fish-rings/invoke，保留 DSH Gateway 独占的公共拦截器。Connection 负责认证、Host/Origin 与 owner Peer 检查，插件验证 RPC 信封、路径和体积；Client 注册 sidebar.panellist/main。面板使用无网络权限的隔离 iframe，消息绑定窗口及随机 nonce；用户内容使用 textContent。插件不改 DSH 内置人设、不订阅旧聊天、不增加第二套模型凭据。

客户端导出是调用 `window.__ModuleLoader__.load` 的惰性 CJS factory；React 来自 DSH 的共享模块表。Host 使用注入的 Connection、LLM、AgentRegistry、SessionProjections，不新建第二个宿主。打包后的 DSH/Cordis 组件声明为 peerDependencies，共用宿主实例；独立测试的副本只作 devDependencies，不能放回普通 dependencies。测试会话沿用 DSH 默认 preset，恢复时使用记录里的 preset，不悄悄替换人设。旧离线检查在干净子进程中只接收固定代码模块位置，不继承 NODE_OPTIONS、DSH_HOME 或模型凭据。不会扫描已有聊天或注入第二份角色卡。

普通对话在 `agent/pre-step` 查找已确认记忆，以独立来源消息加入。下一轮通过 Session 的 `surfaceOp: replace` 在自己的固定上下文位置更新记忆；暂停或停用时替换为不含记忆正文的短说明；原始事件不删除，未来请求不再携带旧正文。变更可从日志重建。不会改写其他插件的上下文；发现它们重复携带同一记忆时停下，并保留核对记录。结构检查不等于语义理解：不同措辞之间的矛盾仍需人工看实际输入。

测试会话的普通调用及带相同 initiator 的辅助调用禁止落到真实提供方。其他插件未注明归属的独立后台调用不在本插件的控制范围，因此本轮只在无真实提供方、无 QQ 的隔离 profile 验证。不要把该接头宣称成整个 DSH 的费用防火墙。

维护者验证 Desktop 时使用安装目录里的 `resources/runtime/cli/bin/dsh.cmd`。系统 PATH 的 `dsh` 可能是另一版。隔离验证设置独立 `DSH_HOME` 和 profile；不覆盖用户的 desktop profile。正式修改 desktop profile 按官方流程先退出 Desktop，再使用其内置命令安装；普通用户可在应用的插件页面安装。

接口依据：[打包与安装](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/develop/basic/publish.zh.md)、[插件生命周期](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/develop/framework/index.zh.md)、[DSH 侧栏扩展](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/ui-sidebar/README.zh.md)、[客户端模块](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/subsystems/client-modules.zh.md)、[Connection](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/connection/README.zh.md)、[Desktop 运行时](https://github.com/deepseek-ai/deepseek-harness/blob/master/apps/desktop/README.zh.md#bundled-command-runtime)。不把 master 文档当作目标机实测。
