# P0-11-R1：恢复测试服务，修复完整宿主接口冲突

日期：2026-11-17。前版提交：01fe756aadd14c5bf3c922982ff392dec2c258e4。插件版本：0.3.1；DSH 0.2.2-rc.3。

## 摘要

用户手动打开原测试地址出现 ERR_CONNECTION_REFUSED。实查本机和 ENGCORE 的 63720 端口都没有监听。此前只排查浏览器工具授权、未先确认服务在运行，是诊断遗漏。工具的 origin 授权拒绝与用户浏览器的连接拒绝是独立现象，不能相互替代解释。

启动完整隔离 DSH 后又发现插件无法激活：旧版占用了 DSH Gateway 已持有的 /api 公共拦截器。修复为两条精确 Fetch 路由，14 项接头回归通过；旧包与失败日志保留。界面点击验收仍独立记录，不能把程序化验证写成 UI 已通过。

## 代码变化

- integrations/dsh/panel-routes.mjs 注册 /api/fish-rings/page 与 /api/fish-rings/invoke，保留宿主 Gateway 的唯一拦截器。现有客户端调用地址不变。
- 身份认证、Host/Origin 和 owner 限制仍由 DSH Connection 负责；精确路由对非 owner 返回 403。使用 DSH 导出的信封 schema 校验消息，再校验目标 endpoint、JSON 类型与 1 MB 输入上限。
- 注册中途失败撤销本插件已注册的路由，不删除占用目标的原处理器；停用清理本插件路由，宿主接口仍可用。
- 新增回归覆盖共享拦截器已存在的环境、合法访问、无权拒绝、错误信封与方法错配、输入超限、部分注册回滚。独立安装包验证也预先占用公共拦截器，避免再次漏掉共存条件。

## 验证与边界

DSH 14/14；底座构建 7/7 哈希不变。独立包重放三轮普通输入，相关记忆数 2、0、0，恢复后对话仍在。没有再次运行与本修复无关的 74 项产品回归；其 P0-11 证据保留，不冒称为 R1 重跑。

ENGCORE 使用新目录下的 fish-rings-p011-r1 profile，明确停用真实模型提供方、模型生成标题和遥测，默认指向本地记录器。完整 web profile 启动日志无前版的插件激活失败；服务仅绑定 127.0.0.1，经既有 SSH 通道映射同一端口供主人访问。既有日常 profile 与 P0-11 profile 未改。

本机测试地址必须有持续运行的服务及 SSH 连接；没有监听就会连接拒绝。启动令牌用于 DSH 正常浏览器认证，随进程变化，只在本机私有启动入口保存，不提交 Git。不会关闭认证、放宽浏览器信任检查或修改防火墙。

自动浏览器工具此前被 origin 权限拒绝；本轮服务修复不等于解除该权限。真实模型、QQ、正式验收与界面实点均不在本报告的通过声明中。

## 封存与保留

- 原 P0-11 源码清单原字节另存 baseline/source-release-P0-11.json；旧源包、0.3.0 插件包与原始现场均保留。
- R1 插件包：FISH-RINGS-DSH-P0-11-R1-20261117.tgz，187691 字节，SHA-256 e986d23316554c0bcd4848eb23926af2595a4ccfc71c97e8bc824805a794209e。
- 包内 55 个受封存文件加清单；清单 SHA-256 88b124fc9bffcf4d57c62e0f7308fb6ff1b6067b8613deaf8a4fc78f29e9cc02。
- 本机证据：github-first-push/local-evidence/P0-11-R1-20261117；远端现场：fish-rings-validation/P0-11-20261117/attempt-2/ui-20261117T094456Z，其中 r1 为修复版新环境。原始日志、资料库、角色卡和启动令牌不进入源码仓库。

接口依据为已安装 0.2.2-rc.3 的 Connection 文档与实现：[官方 Connection 说明](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/connection/README.zh.md)。master 链接用于定位文档，版本事实来自本机/目标机安装记录。
