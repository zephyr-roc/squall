# Squall

部署在 EdgeOne Makers 的个人订阅管理平台，使用托管 PostgreSQL 存储。合并上游订阅、静态文件和自定义节点，按策略组分流，生成 Clash / Mihomo 和 sing-box 订阅。

[![使用 EdgeOne Makers 部署](https://cdnstatic.tencentcs.com/edgeone/pages/deploy.svg)](https://edgeone.ai/makers/new?repository-url=https%3A%2F%2Fgithub.com%2Fzephyr-roc%2Fsquall&project-name=squall&integrations=postgres&env=SQUALL_ADMIN_TOKEN%2CSQUALL_DATA_KEY)

本地使用 Node.js 20.12+，执行 `npm ci && npm run dev`，从自动生成的 `.env` 读取管理密钥。
