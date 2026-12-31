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
- **独立托管规则集**。支持远程同步、本地上传和粘贴。MRS、SRS、Clash YAML、sing-box JSON 与常见客户端列表可按条件互转。规则集可以独立发布，也能绑定多个方案。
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

如果控制台未执行迁移，进入数据库「SQL 编辑器」，完整运行上述 SQL，确认 `squall_entries`、`squall_schedule`、`squall_read`、`squall_write` 已创建。脚本可重复运行。EdgeOne CLI 1.7.16 附带的 JSON Schema 尚未列出 `integrations`。若本地工具因此拒绝配置，可在本地副本中移除这个字段并手动运行 SQL。Git 导入路径保留该字段。

**从 0.1 升级** 时保留当前数据库与两把密钥，更新到 `main` 后进行一次生产部署。SQL 会保留原有记录，并为规则集新增索引与加密摘要。检查数据库迁移日志和「定时任务」中的 `squall-rules`。无需重建节点和订阅链接。

用 HTTPS 打开项目，输入 `SQUALL_ADMIN_TOKEN`。检查管理页可以新增来源，刷新后数据依然存在。自定义缓存规则请绕过 `/api/*`、`/sub/*` 和 `/rules/*`，不要缓存含令牌的响应。若启用站点访问保护，客户端需要能直接请求 `/sub/*` 及其引用的 `/rules/*`。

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

## 托管与转换规则集

1. 在「规则集」添加远程 HTTPS 地址，或选择「文件或文本」上传。可以用 [video.list](examples/video.list) 试跑，把名称设为 `视频站点`。远程地址可用 `https://raw.githubusercontent.com/zephyr-roc/squall/main/examples/video.list`。
2. 点击「转换与链接」，选择格式和版本。下载文件得到当前快照，复制链接可以让客户端跟随上游更新。单独使用规则集时无需添加节点。
3. 打开「订阅方案 → 分流规则」，选择刚创建的规则集和目标组，点击「引用规则集」。也可手写 `RULE-SET,视频站点,影音`，再调整位置并保存。同一规则集可以在另一个方案指向不同策略。
4. 在「订阅链接」选择 sing-box 的实际版本，或使用自动识别。Mihomo 完整配置会自动生成 `rule-providers`，纯域名和纯 IP 使用 MRS，混合条件使用 classical YAML。sing-box 完整配置会在 `route.rule_set` 中引用对应版本的 SRS。

### 独立链接

路径形如 `/rules/<token>?format=srs&sb=1.12`。这是规则集自己的令牌。链接权限覆盖同一规则集的**全部导出格式和内容**，选择子集只影响当前输出。暂停或重置规则集后，已下载配置中的旧地址会失效。恢复或重置后请重新拉取关联方案。删除前先移除各方案中的引用。

| `format` | 输出 | 使用范围 |
| --- | --- | --- |
| `mrs` | Mihomo / Stash MRS | 纯 `domain` 或 `ipcidr`，支持 IPv4、IPv6 |
| `mrs-domain` / `mrs-ipcidr` | 一个 MRS 子集 | 只包含能表示为该类别的条件。混合列表若需保留全部条件，选 classical 或 SRS |
| `clash` / `classical` | Clash YAML `payload` | 根据内容选类别，或强制 classical |
| `text` | Clash classical 文本 | 每行一条条件 |
| `srs` / `singbox` | sing-box 二进制 / 源 JSON | 由 `sb` 选择版本 |
| `stash` / `stash-text` | Stash YAML / 精简文本 | 文本用于纯域名或纯 IP。混合 YAML 支持常用域名、地址和端口 |
| `surge` / `loon` | 外部规则列表 | 精确域名、域名后缀、关键词、IPv4/IPv6、源与目标端口及闭区间 |
| `qx` | Quantumult X Filter | `host`、`host-suffix`、`host-keyword`、`ip-cidr`、`ip6-cidr`。可用 `policy` 指定目标策略 |

导入会识别文件内容。支持两种二进制格式、Clash `payload`、sing-box 源规则集、域名与 CIDR 列表和上述客户端常用的单策略规则列表。完整订阅中的节点和内联规则仍从「订阅源」「导入规则」分别处理。外部文件需要直接提供规则集的 URL。

- 规则集托管匹配条件。含多个策略的列表请先按策略拆分。原策略与 `no-resolve` 不会自动移植到其他客户端。Quantumult X 可以复用识别出的单一策略，也可手动指定。
- 保留 `+.example.org`、`.example.org`、`*.example.org` 之间的边界差异。重叠的地址段在二进制格式内会合并，条目数可能改变。仅可等价表示的通配符能转成 MRS。
- 遇到 AND、反选或无法等价展开的组合条件，保留为 sing-box 专用规则，不拆成多个独立匹配项。无法转换的目标会报错。SRS 中的 AdGuard 内部匹配器可再导出 SRS，不提供源 JSON。未知字段与损坏文件会拒绝导入。
- 仅提供 Stash、Surge、Loon、Quantumult X 的规则集互转，不生成这些客户端的专用完整配置。不同客户端的正则语法和规则实现可能有差异，使用前请检查输出。

### sing-box 版本选择

完整订阅可用 `/sub/<token>?format=singbox&sb=1.10`。独立 SRS 和源 JSON 也接受 `sb`。留空或选 `auto` 时，从 `sing-box/1.x.y` 一类的 User-Agent 识别。无法识别时默认 1.13，遇到更新的主线 1.x 版本按 1.15 生成。客户端包装器可能隐藏内核版本，建议固定 `sb`。完整订阅中的 SRS 链接会固定到同一目标版本。

| sing-box | 规则集 | 兼容处理 | CI 样本 |
| --- | --- | --- | --- |
| 1.8 / 1.9 | v1 | 旧域名树，1.8 额外拆分精确域名和带点后缀。拒绝动作使用 block 出站 | 1.8.14、1.9.7 |
| 1.10 | v2 | 新域名树，支持进程路径正则 | 1.10.7 |
| 1.11 / 1.12 | v3 | 网络类型、计费和受限网络。1.11 起使用路由动作，1.12 起使用新 DNS 结构 | 1.11.15、1.12.12 |
| 1.13 | v4 | 增加接口地址条件 | 1.13.12 |
| 1.14 / 1.15 测试版 | v5 | 增加包名正则，远程下载切换到 `http_clients` | 1.14.0、1.15.0-beta.6 |

按实际字段判断最低版本。例如，只含域名的 v5 可以重新编码为 v1，带 `package_name_regex` 的规则不能降为 v4。对于没有内核来源标记的 v1 源 JSON，按现代域名边界理解 `domain_suffix`。若要保留 1.8 原始的无边界后缀语义，请上传该版本编译出的 SRS。

[sing-box 规则集](https://sing-box.sagernet.org/configuration/rule-set/) · [源格式](https://sing-box.sagernet.org/configuration/rule-set/source-format/) · [Mihomo](https://wiki.metacubex.one/config/rule-providers/) · [Stash](https://stash.wiki/rules/rule-set) · [Surge](https://manual.nssurge.com/rules/ruleset.html) · [Loon](https://nsloon.app/docs/Rule/)

## 兼容范围

| 配置 | 支持内容 |
| --- | --- |
| 导入 | Clash / Mihomo YAML 的 `proxies`、sing-box JSON 的 `outbounds`、节点数组或对象、逐行 URI、Base64 |
| 协议 | Shadowsocks、VMess、VLESS（含 Reality）、Trojan、Hysteria2、TUIC v5、HTTP、SOCKS5 |
| 传输 | 常用 TCP、WebSocket 路径与 Host、gRPC、TLS、SNI、ALPN、uTLS 指纹等公共字段 |
| 策略 | 手选和自动测速，名称包含或排除，逗号分隔，不区分大小写 |
| 规则 | `DOMAIN`、`DOMAIN-SUFFIX`、`DOMAIN-KEYWORD`、`IP-CIDR`、`IP-CIDR6`、`DST-PORT`、`SRC-PORT`、`PROCESS-NAME`、`NETWORK`、`RULE-SET` |
| 规则导入 | 域名或 CIDR 列表、Clash `rules` / `payload`、sing-box `route.rules` 中可转换的单条件规则。可按原策略摘取，或整体重定向到新组。 |

导入来源默认只提取节点。规则通过导入操作复制为可编辑快照，上游变化不会改写手工规则。规则按行从上到下匹配，目标可以是组名、`DIRECT` 或 `REJECT`。最后一条由默认策略生成。`no-resolve` 仅在 Clash 输出保留。

Squall 会重新生成配置。上游 DNS、TUN、监听器、控制器和任意扩展字段不直接透传。两个完整输出均提供本机 7890 混合代理端口。平台不递归抓取完整配置内嵌的 `proxy-providers`、`rule-providers` 或 GeoSite 数据库，不执行脚本。含插件、链式代理、端口跳跃等配置的节点可能跳过。请查看导入提示并预览结果，尤其是有额外 TLS 或传输参数的来源。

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

- 请求订阅时按来源检查缓存，默认 360 分钟，支持 5 分钟至 7 天，也可手动更新。节点来源仅按需刷新。自动刷新失败时使用上次有效结果，5 分钟后再试，响应头 `X-Squall-Stale: true` 表示使用了旧数据。超过「缓存时间与 24 小时中的较大值，再加 24 小时」后停止返回失效缓存。
- 规则集默认 1440 分钟到期，可设为 5 分钟至 7 天。[EdgeOne 定时任务](https://pages.edgeone.ai/zh/document/edgeone-json) 每天北京时间 03:15 检查一次。客户端请求规则集时也会检查是否到期。设置 5 分钟表示缓存有效期，不会每 5 分钟在后台运行。可点「立即同步」跳过缓存。本地开发可用 `curl -X POST http://127.0.0.1:8788/api/sync` 触发检查。该入口仅处理已启用、已到期的远程规则集，数据库每 15 分钟只放行一次，响应不含数据。
- 上游下载或解析失败、规则类别变化、最低格式升高时，自动同步保留上次有效版本，沿用上述重试和过期策略。若有意更换类别，请编辑后重新保存并刷新关联方案。单个规则集原始文件最多 4 MiB，展开后的条件最多 35 万项且 JSON 不超过 8 MiB，输出最多 8 MiB。每个方案最多引用 32 个规则集。
- 仅允许公网 HTTPS 上游。每次跳转都检查主机名和实际连接地址，最多 3 次重定向，超时 8 秒。单个来源最多 2 MiB、3000 项，单个方案最多 16 个来源、24 个组、4000 个去重节点和 5000 条规则。平台自身请求及响应配额也会影响实际容量。
- PostgreSQL 按来源、规则集和方案分别保存加密记录。应用用 AES-256-GCM 加密正文，另存索引、令牌摘要、引用和版本号。数据库通过服务端 SDK 访问。管理会话用 HttpOnly Cookie，12 小时有效。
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

测试覆盖格式往返、路由转换、来源隔离、缓存、密钥、数据库权限、并发写入与链接生命周期。SDK 测试将 HTTPS 接口替换成本地 PostgreSQL 返回值。[GitHub Actions](.github/workflows/check.yml) 另用公开假数据验证 HTTPS 拉取，并使用 Mihomo 1.19.34 和上表中的八个 sing-box 版本检查配置，与官方内核双向交换 MRS / SRS。1.8 对比解压后的二进制内容，1.9 及以上另用 `rule-set match` 检查域名命中与排除，1.11 及以上再做反编译验证。其他客户端仅测试规则格式往返。配置检查不验证实际代理连通性。

## 许可

[MIT](LICENSE)
