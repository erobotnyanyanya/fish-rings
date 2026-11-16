# 记忆插件界面

模式：Operate。按用户已经给定的深蓝、记忆树、DSH 插件和普通用户使用场景直接实现；不重复发起风格投票。

## Direction contract

THESIS：把记忆树放在操作中心，沿枝条找到经历，再核对右侧原话。目录、关系和原话是不同层次。

OWN-WORLD：海底蓝 #0b1730、面板蓝 #12233e、线条蓝 #314b70、记忆蓝 #91bfff、正文白 #eaf2ff、来源金 #e5c58a。系统中文字体用于操作，标题 26px，正文 15px；不用英文字眉和大数字统计作为首页。

STORY：先选择自己的库或明确标注的示例；展开主题、选中记忆、核对来源；另有整理队列和伙伴设置入口。

FIRST VIEWPORT：顶端紧凑标题和搜索；左侧 190px 主题树；中间可缩放、平移的横向枝状图；右侧 310px 阅读栏。窄屏改为树、列表、详情的自然上下排列。所有信息左对齐。

FORM：seed: none (pinned)。用户指定“letta 那样的树状图和动画”“依附在 dsh 上作为插件用”。保留普通列表备用；默认树视图。签名交互为主题展开后枝条舒展、选中记忆显示来源关系；不做持续漂浮。动画 220ms，减少动态时关闭。

FINISH：unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance

## 本轮实现与核验记录

2026-11-17：源码采用标题 27px（窄屏 25px）、主题列 180px、阅读列 300px；枝条 240ms、详情 180ms。以上是实现收口值，设计 token 以 DESIGN.md 为准，保留前面的初始方向供比较。

功能与 DOM 契约测试已运行，有限代码复核的四项交互修复均 resolved。浏览器 origin 自动批准拒绝，未绕过；视觉 disposition 为 recapture，截图、缩窄窗口和动画体验待 ENGCORE 实机核验，不能宣称视觉 ship。没有使用栅格图片资产。
