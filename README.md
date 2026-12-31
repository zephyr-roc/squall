<div align="center">
  <img src="web/wind.svg" alt="" width="64" height="64">
  <h1>Squall</h1>
  <p>把多个来源的节点和自己的分流规则，组合成一条长期可用的订阅链接。</p>

[![Check Squall](https://github.com/zephyr-roc/squall/actions/workflows/check.yml/badge.svg)](https://github.com/zephyr-roc/squall/actions/workflows/check.yml)
[![MIT](https://img.shields.io/badge/license-MIT-08786c)](LICENSE)

[![使用 EdgeOne Makers 部署](https://cdnstatic.tencentcs.com/edgeone/pages/deploy.svg)](https://edgeone.ai/makers/new?repository-url=https%3A%2F%2Fgithub.com%2Fzephyr-roc%2Fsquall&project-name=squall&integrations=postgres&env=SQUALL_ADMIN_TOKEN%2CSQUALL_DATA_KEY&env-link=https%3A%2F%2Fgithub.com%2Fzephyr-roc%2Fsquall%23edgeone)

</div>

Squall 是单管理员、自托管的订阅管理工具。网页与云函数部署在同一个 EdgeOne Makers 项目。云函数负责拉取、转换和发布，数据保存在 EdgeOne 托管 PostgreSQL 中。转换过程不调用第三方订阅转换服务。

- **源与方案分开管理**。一个上游可以供多个方案使用。每个方案只导出所选的节点。
- **跨来源选节点**。手选、全选或按名称包含和排除关键词。组内支持手动选择与自动测速。
- **按用途分流**。可以把来源 A 的香港节点和来源 B 的东京节点放进同一个组，再把视频规则指向它。还可以单独导入某个来源中的原策略规则。
- **一个方案，多种格式**。可预览和下载，也可在客户端定期更新。保存修改后链接保持不变，随时可暂停或重置。

<a id="edgeone"></a>
## 部署到 EdgeOne Makers

### 1. 生成两把独立密钥

在本机终端运行下面的命令。两行结果分别填入 EdgeOne 的同名服务端环境变量，填写时只复制等号右边的值。

```sh
printf 'SQUALL_ADMIN_TOKEN=%s\n' "$(openssl rand -hex 32)"
printf 'SQUALL_DATA_KEY=%s\n' "$(openssl rand -hex 32)"
```

| 变量 | 用途 |
| --- | --- |
| `SQUALL_ADMIN_TOKEN` | 登录管理页，至少 32 个字符。更换后原登录会话失效。 |
| `SQUALL_DATA_KEY` | 64 位十六进制，独立于登录密钥。**请离线备份**，直接更换或遗失会使旧记录无法解密。 |
| `SQUALL_ALLOWED_HOSTS` | 可选，逗号分隔的上游域名白名单，精确匹配。若设置，重定向经过的域名也要填入。 |
| `MY_PG_URL`、`MY_PG_SECRET_KEY` | 由 EdgeOne 绑定数据库后注入。使用默认前缀 `MY_PG`，不要写成前端公开变量。 |

### 2. 导入仓库并绑定 PostgreSQL

用顶部部署按钮从模板创建项目，或在 Makers 中直接导入自己的 GitHub 仓库以跟踪后续提交。已有本仓库的维护者建议直接导入 `zephyr-roc/squall`，生产分支选 `main`。

| 设置项 | 值 |
| --- | --- |
| 根目录 | 仓库根目录 |
| 框架 | Other / 无框架 |
| 安装命令 | `npm ci` |
| 构建命令 | `npm run build` |
| 静态输出目录 | `dist` |
| 云函数 | 仓库根目录下的 `cloud-functions`，由平台识别 |
| 数据库 | 新建或绑定 PostgreSQL，前缀 `MY_PG` |

若数据库服务尚未开通，先在工作空间的「存储 → PostgreSQL」申请。只上传 `dist` 会缺少后端。建议使用独立数据库，不要把生产密钥提供给未经审查的预览分支。

### 3. 初始化并验证

生产部署会按 [edgeone.json](edgeone.json) 中的 `integrations.postgres.migrations` 执行 [001_squall.sql](db/migrations/001_squall.sql)。预览部署跳过自动迁移。如果先建项目后绑定数据库，绑定后重新部署。

如果控制台未执行迁移，进入数据库「SQL 编辑器」，完整运行上述 SQL，确认 `squall_entries`、`squall_read`、`squall_write` 已创建。脚本可重复运行。EdgeOne CLI 1.7.16 附带的 JSON Schema 尚未列出 `integrations`。若本地工具因此拒绝配置，可在本地副本中移除这个字段并手动运行 SQL。Git 导入路径保留该字段。

用 HTTPS 打开项目，输入 `SQUALL_ADMIN_TOKEN`。检查管理页可以新增来源，刷新后数据依然存在。自定义缓存规则请绕过 `/api/*` 和 `/sub/*`，不要缓存含令牌的响应。若启用站点访问保护，客户端需要能直接请求 `/sub/*`。

[EdgeOne PostgreSQL 快速开始](https://pages.edgeone.ai/document/postgresql-quick-start) · [一键部署与数据库迁移](https://pages.edgeone.ai/zh/document/deploy-button) · [数据库权限](https://pages.edgeone.ai/document/postgresql-permissions-and-security) · [Node.js 云函数](https://pages.edgeone.ai/zh/document/node-functions)

## 试做一个双来源方案

以下文件只包含虚构节点，用于验证导入、分流与导出。连接测试需要换成自己的可用节点。

1. 在「订阅源」添加 [asia.yaml](examples/asia.yaml) 和 [america.json](examples/america.json)。可以下载后上传，也可以把以下两个地址分别作为上游。

   ```text
   https://raw.githubusercontent.com/zephyr-roc/squall/main/examples/asia.yaml
   https://raw.githubusercontent.com/zephyr-roc/squall/main/examples/america.json
   ```

2. 在「订阅方案」新建方案。将首组命名为 `影音`，在「选择节点」选择亚洲来源的全部节点，包含关键词填 `香港,东京`，模式选自动测速。再添加 `办公` 组，手选美洲来源的西雅图节点。
3. 在「分流规则 → 导入规则」选择亚洲来源，点「读取来源规则」。原策略选择 `视频`，目标选择 `影音`。也可以直接把规则框改为下面的内容。默认策略选 `DIRECT`。

   ```text
   DOMAIN,ads.example.org,REJECT
   DOMAIN-SUFFIX,video.example.org,影音
   DOMAIN-SUFFIX,work.example.org,办公
   IP-CIDR,192.168.0.0/16,DIRECT,no-resolve
   ```

4. 通过「预览」切换 Clash / Mihomo 与 sing-box，检查组、节点和命中顺序。保存后在「订阅链接」复制指定格式的地址，添加到客户端。

自建节点可在「节点库 → 自定义节点」粘贴多行 URI、一个节点对象或一段配置。手动选择按来源、名称、协议匹配。同名同协议的重复项按出现顺序区分，重排或更名后请复核。导出时相同参数的节点合并，同名不同参数自动加后缀。只要有策略组为空就拒绝生成，避免流量意外改走直连。

## 兼容范围

| 配置 | 支持内容 |
| --- | --- |
| 导入 | Clash / Mihomo YAML 的 `proxies`、sing-box JSON 的 `outbounds`、节点数组或对象、逐行 URI、Base64 |
| 协议 | Shadowsocks、VMess、VLESS（含 Reality）、Trojan、Hysteria2、TUIC v5、HTTP、SOCKS5 |
| 传输 | 常用 TCP、WebSocket 路径与 Host、gRPC、TLS、SNI、ALPN、uTLS 指纹等公共字段 |
| 策略 | 手选和自动测速，名称包含或排除，逗号分隔，不区分大小写 |
| 规则 | `DOMAIN`、`DOMAIN-SUFFIX`、`DOMAIN-KEYWORD`、`IP-CIDR`、`IP-CIDR6`、`DST-PORT`、`SRC-PORT`、`PROCESS-NAME`、`NETWORK` |
| 规则导入 | 域名或 CIDR 列表、Clash `rules` / `payload`、sing-box `route.rules` 中可转换的单条件规则。可按原策略摘取，或整体重定向到新组。 |

导入来源默认只提取节点。规则通过导入操作复制为可编辑快照，上游变化不会改写手工规则。规则按行从上到下匹配，目标可以是组名、`DIRECT` 或 `REJECT`。最后一条由默认策略生成。`no-resolve` 仅在 Clash 输出保留。

Squall 会重新生成配置。上游 DNS、TUN、监听器、控制器和任意扩展字段不直接透传。两个完整输出均提供本机 7890 混合代理端口。平台不展开远程 `proxy-providers`、`rule-providers`、MRS、SRS 或 GeoSite 数据库，不执行脚本。含插件、链式代理、端口跳跃等配置的节点可能跳过。请查看导入提示并预览结果，尤其是有额外 TLS 或传输参数的来源。

### 订阅输出

订阅路径为 `/sub/<token>?format=clash`。不指定格式时根据客户端 User-Agent 识别 sing-box，其他默认使用 Mihomo。使用专属格式的链接最可靠。

| format | 内容 |
| --- | --- |
| `clash` / `mihomo` | Mihomo YAML，含策略组和规则。旧版 Clash 不支持部分新协议。 |
| `singbox` / `sing-box` | sing-box JSON，含分流、选择器和本机混合入站 |
| `provider` | 只有 `proxies` 的 YAML，可用于已有 Mihomo 配置 |
| `uri` / `base64` | 仅节点，HTTP 与 SOCKS5 请选择完整配置或 Provider |

每个方案的不同格式共用令牌。**持有订阅链接即可读取方案内的节点凭据**，不要公开粘贴链接、导出文件、截图或请求日志。暂停可以恢复，重置会永久停用旧链接。令牌撤销不能收回已下载的副本，必要时更换节点凭据。

### 刷新与数据

- 请求订阅时按来源检查缓存，默认 360 分钟，支持 5 分钟至 7 天，也可手动更新。无后台定时任务。自动刷新失败时使用上次有效结果，5 分钟后再试，响应头 `X-Squall-Stale: true` 表示使用了旧数据。超过「缓存时间与 24 小时中的较大值，再加 24 小时」后停止返回失效缓存。
- 仅允许公网 HTTPS 上游。每次跳转都检查主机名和实际连接地址，最多 3 次重定向，超时 8 秒。单个来源最多 2 MiB、3000 项，单个方案最多 16 个来源、24 个组、4000 个去重节点和 5000 条规则。平台自身请求及响应配额也会影响实际容量。
- PostgreSQL 按来源和方案分别保存加密记录。应用用 AES-256-GCM 加密正文，另存索引、令牌摘要、引用和版本号。数据库通过服务端 SDK 访问。管理会话用 HttpOnly Cookie，12 小时有效。
- 仅使用受信任的来源。上游能看到云函数的请求，订阅路径可能出现在托管平台访问日志中。建议配置上游域名白名单，并限制管理接口的访问频率。

## 本地开发

使用 Node.js 20.12+ 和 npm。首次启动自动生成 `.env`，本地通过 PGlite 执行同一份 PostgreSQL 迁移，数据写入 `.local/`。本地启动不访问生产数据库。

```sh
git clone https://github.com/zephyr-roc/squall.git
cd squall
npm ci
npm run dev
```

浏览器访问 `http://127.0.0.1:8788`，使用 `.env` 中的 `SQUALL_ADMIN_TOKEN` 登录。请勿提交 `.env` 和 `.local/`。

```sh
npm test
npm run build
```

测试覆盖格式往返、路由转换、来源隔离、缓存、密钥、数据库权限、并发写入与链接生命周期。SDK 测试将 HTTPS 接口替换成本地 PostgreSQL 返回值。[GitHub Actions](.github/workflows/check.yml) 另用公开假数据验证 HTTPS 拉取，并调用 Mihomo 1.19.34 和 sing-box 1.13.12 的配置检查命令。配置检查不验证实际代理连通性。

## 许可

[MIT](LICENSE)
