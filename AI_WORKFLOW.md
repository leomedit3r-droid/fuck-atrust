# AI Agent 接手工作流（Docker aTrust 隔离 + FlClash TUN 无感分流）

> 本文件面向能够执行本机命令的 AI Agent（如 Claude Code、Codex、OpenCode、Gemini 等）。
> **目标**：在不向宿主机安装深信服 aTrust 的前提下，让浏览器、终端与 SSH 稳定访问内网。

---

## 0. 安全与操作红线（必须先读）

1. **绝不**在宿主机安装官方 aTrust 客户端或虚拟网卡驱动。
2. **绝不**把 VNC（`5901`）、SOCKS5（`1080`）、HTTP（`8888`）绑定到 `0.0.0.0` 或公网，**所有端口映射必须前缀 `127.0.0.1:`**。
3. **绝不**读取、打印、上传任何真实私钥、密码、API Key、订阅链接、用户本地绝对隐私路径。
4. 修改任何用户代理配置（`shared_preferences.json`、`database.sqlite`、`config.yaml`、`profiles/*.yaml`）前，**必须先做同目录备份**。
5. **不要粗暴杀掉用户的 FlClash**：排查死循环或需要临时直连登录 VPN 网关时，优先提示用户在 FlClash 界面里**临时关闭覆写脚本**，避免中断其他正常代理流量。
6. 需要用户扫码、输验证码或手动授权时，**立即把窗口唤到前台并暂停等待用户**，不要尝试绕过认证。
7. 删除旧容器或缓存前先确认无进程占用；本地清理优先移入回收站。

---

## 1. 环境探测（只读，先查再动）

依次采集以下事实，禁止凭猜测行动：

1. **宿主机与 Docker 位置**：
   - 检查 `docker` 是否在 `PATH`；Windows 上若不在，检查 `%LOCALAPPDATA%\Programs\DockerDesktop\resources\bin\docker.exe` 或 `C:\Program Files\Docker\Docker\resources\bin\docker.exe`。
   - **关键陷阱**：如果 AI 运行在独立服务账号下，必须显式设置 `USERPROFILE`、`LOCALAPPDATA`、`APPDATA`、`DOCKER_CONFIG` 为真实桌面用户目录，否则 `docker info` 会拉起一个空的 WSL2 数据盘导致“容器全消失”。
2. **容器与镜像现状**：
   - 执行 `docker ps -a` 和 `docker images`。
   - 若已有容器，用 `docker inspect <name> --format "{{json .HostConfig}}"` 检查：`Devices` 含 `/dev/net/tun`、`CapAdd` 含 `NET_ADMIN`、`ShmSize >= 268435456`、`PortBindings` 含 `127.0.0.1:5901/1080/8888`。
3. **代理客户端现状**：
   - 检查是否运行 FlClash / Mihomo / Clash，以及系统代理（`ProxyEnable`）和 TUN 网卡（`FlClash`）状态。
   - **注意**：如果用户使用 FlClash，配置真相源是 `database.sqlite` + `scripts/*.js` + `shared_preferences.json`，**不是**直接手改 `config.yaml`（重启会被覆写）。
4. **服务端认证方式（可选，只读探测）**：
   - `GET https://<vpn-gateway>/passport/v1/public/authConfig`
   - 若仅需要 `auth/psw` / `auth/cas` / `auth/smsCheckCode` 且 `edrLinkageConfig.enable == 0`，优先建议用户评估开源 [zju-connect](https://github.com/Mythologyli/zju-connect)（免 Docker）。
   - 若必须使用 `auth/dingtalk` 或 `auth/qrcode`（扫码登录），进入第 2 步 Docker 隔离方案。

---

## 2. 部署与修复 Docker 容器（按检查清单逐项闭环）

1. **避开 Windows 保留端口段**：
   - 若 `127.0.0.1:54631` 绑定报权限错误（Hyper-V / WinNAT 占用），改用 `-p 127.0.0.1:15463:54631`。
2. **创建容器**：使用仓库根目录 [`docker-compose.yml`](docker-compose.yml)。
3. **验收 gate A — 检查核心脚本是否卡在裸 `wait`**：
   - 检查容器内 `/usr/local/bin/start.sh` 是否同时包含后台死循环 `watch_tinyproxy_required &` 和裸 `wait`。
   - 若是，覆盖启动入口，把该行 `^wait$` 替换为 `sleep 4` 再 `exec /usr/local/bin/start.sh`。
4. **验收 gate B — 检查镜像目录权限（防 `aTrustCore` 报错与高 CPU）**：
   - 执行：
     ```bash
     docker exec <name> ls -ld /etc /usr /usr/bin /usr/sbin /usr/share /usr/share/sangfor /usr/share/sangfor/aTrust /usr/share/sangfor/aTrust/resources
     ```
   - 若其中任意目录为 `0700`（`drwx------`），立即修复为 `0755`：
     ```bash
     docker exec <name> chmod 755 /etc /usr /usr/bin /usr/sbin /usr/share /usr/local /usr/local/bin /usr/local/lib /usr/share/sangfor /usr/share/sangfor/aTrust /usr/share/sangfor/aTrust/resources
     ```
   - 等待 8 秒后验证：
     - `ps -ef | grep aTrustCore` → 必须看到 `sangfor` 用户运行的 `--plugin plugins/aTrustCore --enable-http --enable-event-center`；
     - `ss -lntp` → 必须同时看到 `1080`、`8888`、`5901`、`54631`。
5. **限制 WSL2 内存膨胀（Windows）**：
   - 写入 `%USERPROFILE%\.wslconfig`（见 [`config/wslconfig.example`](config/wslconfig.example)）。
   - 提醒用户在自己的终端执行 `wsl --shutdown` 生效（AI 在独立服务账号下调用 `wsl --shutdown` 可能无法终止桌面用户的 WSL2 VM）。

---

## 3. 登录引导（需要人工扫码）

1. 在容器内验证 VPN 网关 TLS 可达（**防死循环自检**）：
   ```bash
   docker exec <name> sh -c "timeout 6 openssl s_client -connect <vpn-host>:<port> -servername <vpn-host> </dev/null 2>&1 | head -n 6"
   ```
   - 必须看到 `verify return:1`。若超时，先让用户在 FlClash 里**临时关闭覆写脚本**（无需退出或杀掉 FlClash），并补上第 4 步的 VPN 网关 `DIRECT` 规则！
2. 在容器 `DISPLAY=:1` 启动 Chromium 打开登录页：
   ```bash
   docker exec -d -e DISPLAY=:1 <name> /usr/local/bin/chromium-launcher https://<vpn-host>:<port>
   ```
3. 若宿主机无 VNC 客户端，下载免安装 TightVNC Viewer（`msiexec /a` 提取 `tvnviewer.exe`，不装后台服务），连接 `127.0.0.1::5901` 并弹出窗口。
4. 暂停并请用户扫码。用户确认“扫完”后进入下一步。

---

## 4. 验证隧道与配置 FlClash TUN 分流

1. **验收 gate C — `utun7` 已拿到内网地址和路由**：
   - `docker exec <name> ip addr show utun7` → 必须不再是初始 `2.0.0.1/24`，而是分配到的真实内网 IP（如 `10.x.x.x/24`）。
   - `docker exec <name> ip route show` → 应看到多条 `dev utun7` 内网路由。
2. **获取内网域名对应的 IPv4**：
   - 在容器内执行 `getent ahostsv4 <internal-domain>`，记录真实 `10.x.x.x` 地址。
   - **坑点**：直接通过域名走代理有时会优先命中不可达的 IPv6 或公网解析，导致超时。
3. **验证 SOCKS5 代理链路**：
   - 从宿主机执行：
     ```bash
     curl.exe --ssl-no-revoke -sS -o NUL -w "HTTP=%{http_code} TIME=%{time_total}s\n" \
       --max-time 8 --socks5 127.0.0.1:1080 \
       --resolve <internal-domain>:443:<internal-ipv4> \
       https://<internal-domain>/<path>
     ```
   - 必须返回真实服务端状态码（如 `200` / `302` / `404`）且耗时 `< 1s`。
4. **写入 FlClash 覆写配置（先备份！）**：
   - 复制并按需替换 [`scripts/flclash-override.js`](scripts/flclash-override.js) 中的示例域名与 IP。
   - **顺序铁律（防死循环）**：
     1. `DOMAIN,<vpn-host>,DIRECT` **必须在最前**
     2. `IP-CIDR,<vpn-gateway-ip>/32,DIRECT,no-resolve` **必须在最前**
     3. `DOMAIN-SUFFIX,<internal-suffix>,aTrust-Docker` 在后
     4. `IP-CIDR,<internal-cidr>,aTrust-Docker,no-resolve` 在后
   - 在 `shared_preferences.json` 中：
     - `networkProps.bypassPrivateRoute = false`（并从 `bypassDomain` 移除 `10.*`）
     - `patchClashConfig.tun.route-exclude-address` 中仅移除 `10.0.0.0/8`（保留 `127.0.0.0/8`、`169.254.0.0/16`、`172.16.0.0/12`、`192.168.0.0/16`、`224.0.0.0/4`）
     - `patchClashConfig.hosts` 填入 `<internal-domain>: <internal-ipv4>`，`dns.use-hosts = true`
   - 提醒用户在 FlClash 界面里**重新开启/切换覆写脚本**使其生效（无需杀掉进程）。
5. **验收 gate D — 宿主机裸 `curl` 通过 TUN**：
   ```bash
   curl.exe --ssl-no-revoke -sS -o NUL -w "TUN=%{http_code} IP=%{remote_ip} TIME=%{time_total}s\n" \
     --max-time 6 https://<internal-domain>/<path>
   ```
   - `IP` 必须是内网 `10.x.x.x` 且返回真实 HTTP 状态码。
   - **注意**：ICMP `ping` 在 SOCKS5 模式下超时属于正常现象（SOCKS5 不转发 ICMP），**不要**把 `ping` 超时误判为隧道故障。

---

## 5. 可选：SSH 复用 SOCKS5 隧道

- 使用 [`scripts/socks5-proxycmd.cjs`](scripts/socks5-proxycmd.cjs) 作为 OpenSSH `ProxyCommand`（已修复 SSH banner 与 SOCKS5 响应粘包问题）。
- Windows 上建议用一个不含空格路径的 `.cmd` 包装器调起 `node.exe`。
- 长期运行使用**单条常驻 `ssh -N -L`** + `ServerAliveInterval=15` + `ServerAliveCountMax=3` + 2 秒自动重连循环，**不要**每发一个请求就 `spawn` 一次 `ssh.exe`。

---

## 6. 故障速查决策表

| 现象 | 最可能根因 | 立即动作 |
| --- | --- | --- |
| `Failed to create tun interface!` | 缺 `/dev/net/tun` 或 `NET_ADMIN` | 用完整 `docker-compose.yml` 重建容器 |
| `docker ps -a` 突然变空 | `USERPROFILE`/`LOCALAPPDATA` 指错目录 | 切回真实桌面用户环境变量重启 Docker Desktop |
| 容器 `Up` 但无 `aTrustTray` 进程 | `start.sh` 卡在裸 `wait` | 将裸 `wait` 改为 `sleep 4` |
| 核心服务报错 + 高 CPU | `/etc`/`/usr`/`/usr/share` 权限为 `0700` | 执行第 2.4 步 `chmod 755` |
| `bind 54631` 权限错误 | Windows Hyper-V 保留端口段 | 改为 `127.0.0.1:15463:54631` |
| 登录页无限转圈后超时 | FlClash 把 VPN 网关抓回容器（死循环） | 先**关闭覆写脚本**完成登录（无需杀 FlClash），再将 VPN 网关域名与 IP 置顶设 `DIRECT` |
| `curl` 走 `7890` 通、走 TUN 超时 | FlClash `bypassPrivateRoute` 排除了 `10.0.0.0/8` | 关闭 `bypassPrivateRoute` 并从排除列表移除 `10.0.0.0/8` |
| `ping` 超时但网页秒开 | SOCKS5 不转发 ICMP | 正常现象，改用 HTTP/TCP 探测 |
| SSH 偶发 `kex_exchange_identification` | SOCKS5 `ProxyCommand` 吞掉粘包 banner | 替换为本仓库 `scripts/socks5-proxycmd.cjs` |
| `vmmemWSL` 占满 7–15 GB | 未配置 `.wslconfig` | 写入 `memory=4GB` 并执行 `wsl --shutdown` |

---

## 7. 交接汇报模板

完成后只向用户汇报 4 行事实：
1. 容器状态（名称、端口、`aTrustCore` 是否以 `sangfor` 存活、`utun7` 是否已获内网 IP）。
2. 宿主机裸 `curl` 实测结果（HTTP 状态码、解析 IP、耗时）。
3. 改动的文件与备份路径。
4. 是否仍需人工操作（如扫码、开关 FlClash 覆写脚本或执行 `wsl --shutdown`）。
