// FlClash / Mihomo 覆写脚本 — Docker aTrust (127.0.0.1:1080) 分流与防死循环
// 使用前请替换下面的示例域名、VPN 网关 IP 与内网 hosts。
function main(config) {
  config.proxies = config.proxies || [];
  if (!config.proxies.some(function (p) { return p && p.name === "aTrust-Docker"; })) {
    config.proxies.unshift({
      name: "aTrust-Docker",
      type: "socks5",
      server: "127.0.0.1",
      port: 1080,
      udp: true,
    });
  }

  // 固定内网域名到 IPv4，防止代理/容器优先命中不可达的 IPv6 或公网解析
  config.hosts = config.hosts || {};
  config.hosts["internal-app.example.edu.cn"] = "10.0.0.10";
  config.hosts["internal-llm.example.edu.cn"] = "10.0.0.20";

  config.dns = config.dns || {};
  config.dns["use-hosts"] = true;
  config.dns["fake-ip-filter"] = config.dns["fake-ip-filter"] || [];
  if (config.dns["fake-ip-filter"].indexOf("+.example.edu.cn") === -1) {
    config.dns["fake-ip-filter"].unshift("+.example.edu.cn");
  }

  // 允许 10.0.0.0/8 进入 TUN（保留其余私有网段排除，不影响局域网与 Docker）
  config.tun = config.tun || {};
  var excl = config.tun["route-exclude-address"] || [];
  config.tun["route-exclude-address"] = excl.filter(function (c) { return c !== "10.0.0.0/8"; });

  var extraRules = [
    // 关键：VPN 网关本身必须 DIRECT，否则会形成死循环转圈！
    "DOMAIN,vpn.example.edu.cn,DIRECT",
    "IP-CIDR,203.0.113.10/32,DIRECT,no-resolve",

    // 内网域名与网段统一走 Docker aTrust
    "DOMAIN-SUFFIX,example.edu.cn,aTrust-Docker",
    "IP-CIDR,10.0.0.0/16,aTrust-Docker,no-resolve",
    "IP-CIDR,10.100.0.0/17,aTrust-Docker,no-resolve",
  ];

  config.rules = config.rules || [];
  var existing = {};
  for (var i = 0; i < config.rules.length; i++) existing[config.rules[i]] = true;
  config.rules = extraRules.filter(function (r) { return !existing[r]; }).concat(config.rules);

  return config;
}
