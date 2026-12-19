# fuck-atrust

把深信服 aTrust 关进 Docker 容器的网络命名空间里运行，**宿主机不装任何闭源客户端、不装驱动、不改系统代理**，配合 FlClash / Mihomo TUN 实现无感内网分流。

> 本仓库只记录容器隔离、网络分流与故障排查的工程实践，不含任何学校域名、真实 IP、账号凭据或闭源二进制包。请将示例中的 `example.edu.cn`、`10.x.x.x`、`203.0.113.10` 替换为你自己的环境。

## 架构总览

```text
Windows 宿主机（零 aTrust 安装）
  浏览器 / 终端 / SSH / OpenCode
          │
          ▼
   FlClash / Mihomo TUN（移除了 10.0.0.0/8 绕过）
          │
          ├─ vpn.example.edu.cn (+ 网关 IP) ──► DIRECT（防死循环！）
          ├─ *.example.edu.cn / 10.x.x.x   ──► aTrust-Docker (socks5://127.0.0.1:1080)
          └─ 其他外网流量                     ──► 原有节点
                                                    │
                                                    ▼
                                        Docker 容器 (atrust)
                                        ├─ danted (1080 SOCKS5) / tinyproxy (8888 HTTP)
                                        ├─ Xtigervnc (5901 VNC, 仅绑 127.0.0.1)
                                        ├─ Chromium + aTrustAgent + aTrustCore
                                        └─ utun7 ──► 内网
```

## 快速开始

### 1. 启动容器

推荐使用仓库里的 [`docker-compose.yml`](docker-compose.yml)，或等价的 `docker run`：

```bash
docker run -d --name atrust \
  --device /dev/net/tun \
  --cap-add NET_ADMIN \
  --sysctl net.ipv4.conf.default.route_localnet=1 \
  --shm-size 256m \
  -e PASSWORD=change_me \
  -e URLWIN=1 \
  -p 127.0.0.1:5901:5901 \
  -p 127.0.0.1:1080:1080 \
  -p 127.0.0.1:8888:8888 \
  -p 127.0.0.1:15463:54631 \
  -v ./.atrust-data:/root \
  hagb/docker-atrust
```

- **为什么所有端口都绑 `127.0.0.1`**：绝不要把 VNC 或 SOCKS5 暴露到局域网/公网。
- **为什么是 `15463:54631`**：Windows Hyper-V / WinNAT 经常把 `54631` 划进系统保留端口段，直接映射会报权限错误。

### 2. 登录（支持网页扫码 / 钉钉扫码 / 手机 aTrust 扫码）

1. 用 VNC 客户端（TigerVNC / RealVNC / TightVNC 免安装提取版）连接 `127.0.0.1:5901`。
2. 在容器桌面打开 Chromium 访问 `https://vpn.example.edu.cn:8443` 扫码登录。
   - **提示**：若尚未配置 VPN 网关 `DIRECT` 规则，**不需要退出或杀掉 FlClash**——直接在 FlClash 界面里**临时关闭该覆写脚本**，扫完码再重新打开即可。
3. 登录成功后可随时关闭 VNC 窗口，容器内的 `utun7` 隧道会继续保持运行。

> **开源替代方案**：如果你的服务端开启了 `auth/psw`（账号密码）、`auth/cas` 或 `auth/smsCheckCode`（短信验证码），且没开强终端检测，也可以直接试试 Go 写的 [zju-connect](https://github.com/Mythologyli/zju-connect)（`-protocol atrust`），连 Docker 都不用开。若仅支持钉钉/手机扫码（`auth/dingtalk` / `auth/qrcode`），则必须走容器内的官方客户端。

### 3. 配置 FlClash / Mihomo 覆写脚本

将 [`scripts/flclash-override.js`](scripts/flclash-override.js) 添加到：
**FlClash → 配置 → 目标订阅右上角 `⋮` → 更多 → 覆写（扩展）→ 覆写模式选「脚本」→ 前往配置脚本 → 添加**。

并在 FlClash 的 `patchClashConfig.hosts`（`shared_preferences.json` 或 UI）确认 `dns.use-hosts: true` 并填入内网域名与 IP 映射；同时关闭 `bypassPrivateRoute` 或确保 `10.0.0.0/8` 不在 `tun.route-exclude-address` 中。

### 4. SSH 直连内网服务器（免改额外路由）

直接复用容器暴露的 `127.0.0.1:1080` SOCKS5 代理即可。配合 [`scripts/socks5-proxycmd.cjs`](scripts/socks5-proxycmd.cjs)：

```bash
ssh -N \
  -L 127.0.0.1:18082:127.0.0.1:18082 \
  -L 127.0.0.1:18083:127.0.0.1:18083 \
  -o ExitOnForwardFailure=yes \
  -o ServerAliveInterval=15 \
  -o ServerAliveCountMax=3 \
  -o TCPKeepAlive=yes \
  -o ProxyCommand="path/to/socks5-proxycmd.cmd %h %p" \
  -p <PORT> root@<INTERNAL_HOST>
```

### 5. 限制 WSL2 内存膨胀

把 [`config/wslconfig.example`](config/wslconfig.example) 复制到 `%USERPROFILE%\.wslconfig`，然后执行 `wsl --shutdown` 即可立刻生效（不用重启电脑）。

---

## 踩坑实录（全部亲手验证过的根因与修复）

### 坑 1：Docker Desktop 默认 Run 拉起的容器永远起不来隧道
- **现象**：日志报 `Failed to create tun interface!`、`RTNETLINK answers: Operation not permitted`、`iptables: Permission denied`。
- **原因**：缺少 `--device /dev/net/tun`、`--cap-add NET_ADMIN`、`--sysctl net.ipv4.conf.default.route_localnet=1`、`--shm-size 256m` 和端口映射。
- **修复**：按上方 `docker-compose.yml` / `docker run` 完整参数创建。

### 坑 2：部分魔改镜像的 `start.sh` 卡死在裸 `wait`
- **现象**：容器显示 `Up`，`tinyproxy` / `Xtigervnc` 都在跑，但 `aTrustTray` 和 `aTrustAgent` 根本没启动。
- **原因**：脚本后台起了无限循环 `watch_tinyproxy_required &`，紧接着写了一条不带参数的 `wait`，导致后面的 `start-sangfor.sh &` 永远执行不到。
- **修复**：将 `start.sh` 中那一行裸 `wait` 改为 `sleep 4` 后再 `exec /usr/local/bin/start.sh`。

### 坑 3：Windows 宿主机无法绑定 `54631`
- **现象**：`listen tcp4 127.0.0.1:54631: bind: An attempt was made to access a socket in a way forbidden by its access permissions.`
- **原因**：Hyper-V / WinNAT 占用了该端口所在的排除端口段。
- **修复**：改为 `-p 127.0.0.1:15463:54631`。

### 坑 4：`The core service was started causing some function...` + CPU 飙高
- **现象**：界面反复报核心服务异常，容器内 `aTrustAgent` 每 5 秒报 `Permission denied`，`54631` 端口起不来。
- **原因**：某些镜像打包时把 `/usr`、`/usr/bin`、`/usr/sbin`、`/usr/share`、`/etc`、`/usr/share/sangfor` 等目录错设成了 `0700`（仅 `root` 可访问），导致降权用户 `sangfor` 既无法执行 `aTrustCore` 也无法读系统配置，同时 `tinyproxy` / `danted` 也读不到 `/etc/resolv.conf` 导致 DNS 失败。
- **修复**：
  ```bash
  docker exec atrust chmod 755 /etc /usr /usr/bin /usr/sbin /usr/share /usr/local /usr/local/bin /usr/local/lib /usr/share/sangfor /usr/share/sangfor/aTrust /usr/share/sangfor/aTrust/resources
  ```
  修复后 `aTrustCore` 立即以 `sangfor` 用户稳定拉起，`127.0.0.1:54631` 正常监听，CPU 瞬间回落。

### 坑 5：内网域名同时解析出 IPv4 内网 IP 和 IPv6 / 公网 IP 导致超时
- **现象**：直接通过域名访问或 `ping` 超时，但直接连解析出的 `10.x.x.x` 内网 IP 秒开。
- **原因**：容器内代理（`tinyproxy` / `danted`）或客户端优先尝试了不可达的 IPv6 或公网地址。
- **修复**：在 FlClash `hosts`（或容器 `/etc/hosts`）里将内网域名固定到对应的 `10.x.x.x` 内网 IPv4。

### 坑 6：FlClash TUN 模式连 `10.x.x.x` 永远超时
- **现象**：走 `127.0.0.1:7890`（系统代理）秒开，但不开系统代理走 TUN 时超时。
- **原因**：FlClash 默认 `bypassPrivateRoute: true`，会把 `10.0.0.0/8` 写进 `tun.route-exclude-address`，导致流量压根没进 TUN。
- **修复**：关闭 `bypassPrivateRoute`，在 `tun.route-exclude-address` 中只移除 `10.0.0.0/8`（保留 `127.0.0.0/8`、`169.254.0.0/16`、`172.16.0.0/12`、`192.168.0.0/16`、`224.0.0.0/4`，不影响局域网和 Docker）。

### 坑 7：重启后登录页面无限转圈（鸡生蛋死循环）
- **现象**：第一次登录正常；配完 FlClash 分流规则后，下次打开 `https://vpn.example.edu.cn:8443` 无限转圈然后连接失败。
- **原因**：`DOMAIN-SUFFIX,example.edu.cn,aTrust-Docker` 把 **VPN 登录网关本身**也抓回了容器 `127.0.0.1:1080`，形成死循环。
- **临时绕过（不断外网）**：**不需要杀掉或退出 FlClash**，直接在 FlClash 界面里**关闭覆写脚本**，扫码登录成功后再重新启用即可。
- **永久修复**：把 VPN 网关域名和 IP 的 `DIRECT` 规则置顶放在 `DOMAIN-SUFFIX` **前面**：
  ```yaml
  - DOMAIN,vpn.example.edu.cn,DIRECT
  - IP-CIDR,203.0.113.10/32,DIRECT,no-resolve
  - DOMAIN-SUFFIX,example.edu.cn,aTrust-Docker
  ```

### 坑 8：Node.js SOCKS5 `ProxyCommand` 偶发 `kex_exchange_identification: Connection closed`
- **现象**：SSH 经 `127.0.0.1:1080` 连接时偶发握手失败。
- **原因**：简易版 `once('data', ...)` 回调里，如果服务端 `SSH-2.0-...` banner 和 SOCKS5 `CONNECT` 响应粘在同一个 TCP 包里到达，会被吞掉导致握手断连。
- **修复**：[`scripts/socks5-proxycmd.cjs`](scripts/socks5-proxycmd.cjs) 精确按 SOCKS5 协议头长度切包，将多余字节立即透传到 `process.stdout`。

### 坑 9：WSL2 `vmmemWSL` 狂吃 7+ GB 内存
- **现象**：容器本身只用几百 MB，但 `vmmemWSL` 长期占满 7–15 GB 物理内存不释放。
- **修复**：使用 [`config/wslconfig.example`](config/wslconfig.example) 设置 `memory=4GB` 与 `autoMemoryReclaim=gradual`，执行 `wsl --shutdown` 即刻生效。

## 关于扫码登录持久化

- 挂载 `-v ./.atrust-data:/root` 可以持久化设备 ID 和配置，减少重配。
- 但根据 [docker-easyconnect#397](https://github.com/docker-easyconnect/docker-easyconnect/issues/397) 与 [#324](https://github.com/docker-easyconnect/docker-easyconnect/issues/324)，**纯扫码登录无法在重启容器后永久免扫码**——服务端会话受心跳与 TTL 控制。最省心的做法是配合 `memory=4GB` 让容器常驻后台、只关 VNC 窗口不关容器，并配置 `PING_ADDR` / `PING_INTERVAL` 保活。

## 致谢与参考

- [docker-easyconnect](https://github.com/docker-easyconnect/docker-easyconnect)
- [zju-connect](https://github.com/Mythologyli/zju-connect)
- [FlClash](https://github.com/chen08209/FlClash)
- [llama.cpp multi-gpu docs](https://github.com/ggml-org/llama.cpp/blob/master/docs/multi-gpu.md)
