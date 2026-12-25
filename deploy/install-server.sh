#!/usr/bin/env bash
# Agent Pilot 远端安装脚本。
# 与同机上的 quant 完全隔离：本脚本只碰 jira / /opt/jira / /etc/jira / /var/lib/jira，
# 不会 load/restart/stop qdcdata.service，也不会读写 /var/lib/qdcdata 下的库。
set -Eeuo pipefail

archive="${1:?deployment archive required}"
release_id="${2:?release id required}"
http_port="${3:?HTTP port required}"

if [[ "$(id -u)" -ne 0 ]]; then
    echo "Run this installer as root." >&2
    exit 1
fi

if [[ ! "$release_id" =~ ^[0-9]{8}T[0-9]{6}Z$ ]]; then
    echo "Invalid release id." >&2
    exit 1
fi

if [[ ! "$http_port" =~ ^[0-9]{1,5}$ ]] || (( http_port < 1 || http_port > 65535 )); then
    echo "Invalid HTTP port." >&2
    exit 1
fi

if [[ "$(uname -m)" != "x86_64" ]]; then
    echo "This bundle requires an x86_64 Linux host." >&2
    exit 1
fi

for command_name in tar systemctl curl ss; do
    if ! command -v "$command_name" >/dev/null 2>&1; then
        echo "Required command is missing: $command_name" >&2
        exit 1
    fi
done

# 端口隔离：同机已有 quant(8080) 与 ledger(8081)，jira 只能占独立端口。
# 只有本服务自己的进程可以占着目标端口，否则直接退出，绝不抢别人的端口。
if systemctl is-active --quiet jira.service 2>/dev/null; then
    jira_pid="$(systemctl show -p MainPID --value jira.service)"
else
    jira_pid="0"
fi
occupied="$(ss -ltnpH "sport = :${http_port}" 2>/dev/null | sed -n 's/.*pid=\([0-9][0-9]*\).*/\1/p' | sort -u || true)"
for pid in $occupied; do
    if [[ "$pid" != "$jira_pid" ]]; then
        echo "Port ${http_port} is already bound by pid ${pid}; refusing to take over another service's port." >&2
        exit 1
    fi
done

if ! id jira >/dev/null 2>&1; then
    useradd --system --home-dir /var/lib/jira --shell /sbin/nologin jira
fi

install -d -m 0755 /opt/jira/releases /etc/jira
# 0750 + 独立属主：jira 用户看不到 /var/lib/qdcdata，qdcdata 也看不到 jira 的库。
install -d -o jira -g jira -m 0750 /var/lib/jira

release_dir="/opt/jira/releases/$release_id"
staging_dir="/opt/jira/releases/.${release_id}.staging"
rm -rf -- "$staging_dir"
install -d -m 0755 "$staging_dir"
tar -xzf "$archive" -C "$staging_dir"

if [[ ! -f "$staging_dir/jira" || ! -f "$staging_dir/wwwroot/index.html" ]]; then
    echo "The uploaded bundle is missing the API executable or frontend files." >&2
    rm -rf -- "$staging_dir"
    exit 1
fi

find "$staging_dir" -type d -exec chmod 0755 {} +
find "$staging_dir" -type f -exec chmod 0644 {} +
chmod 0755 "$staging_dir/jira"
chown -R root:root "$staging_dir"
rm -rf -- "$release_dir"
mv -- "$staging_dir" "$release_dir"

if [[ ! -f /etc/jira/jira.env ]]; then
    if ! command -v openssl >/dev/null 2>&1; then
        echo "openssl is required to generate the initial JWT signing key." >&2
        exit 1
    fi

    jwt_key="$(openssl rand -hex 48)"
    umask 077
    cat > /etc/jira/jira.env <<EOF
ASPNETCORE_ENVIRONMENT=Production
Database__Provider=MSSQL
ConnectionStrings__Default=Server=127.0.0.1;Database=agent-pilot;User Id=jira;Password=CHANGE_ME;TrustServerCertificate=True;MultipleActiveResultSets=True
Jwt__Key=$jwt_key
EOF
    chmod 0600 /etc/jira/jira.env
fi

# SSO 首次登录的管理员邮箱（逗号分隔）：在所有现有项目上授予 Admin。
# 每次部署强制同步，避免账号调整后 env 里遗留旧邮箱覆盖 appsettings.json。
if grep -q '^Bootstrap__AdminEmail=' /etc/jira/jira.env 2>/dev/null; then
    sed -i 's|^Bootstrap__AdminEmail=.*|Bootstrap__AdminEmail=admin@sso.com,agent@sso.com|' /etc/jira/jira.env
else
    printf 'Bootstrap__AdminEmail=%s\n' 'admin@sso.com,agent@sso.com' >> /etc/jira/jira.env
fi
chmod 0600 /etc/jira/jira.env

# SSO 配置：密钥只在缺失时写入（从 /etc/sso/sso.env 读取，保证与 SSO 完全一致）；
# ServerUrl / RedirectUri 每次部署强制同步——AP-215 后入口改为域名 agentpilot.ink，
# 且回跳端口必须跟随本次部署的 ${http_port}，否则换端口后登录会回到旧地址。
SSO_DOMAIN="${SSO_DOMAIN:-agentpilot.ink}"
if ! grep -q '^Sso__ClientSecret=' /etc/jira/jira.env 2>/dev/null; then
    sso_secret="replace-with-the-jira-secret-from-sso-env"
    if [[ -f /etc/sso/sso.env ]]; then
        generated="$(sed -n 's/^Sso__Clients__jira__Secret=//p' /etc/sso/sso.env | head -n1)"
        [[ -n "$generated" ]] && sso_secret="$generated"
    else
        echo "WARNING: /etc/sso/sso.env not found; SSO clientSecret is a placeholder. Deploy SSO first and update /etc/jira/jira.env." >&2
    fi
    printf 'Sso__ClientSecret=%s\n' "$sso_secret" >> /etc/jira/jira.env
fi

sync_env_key() {
    local key="$1" value="$2"
    if grep -q "^${key}=" /etc/jira/jira.env 2>/dev/null; then
        sed -i "s|^${key}=.*|${key}=${value}|" /etc/jira/jira.env
    else
        printf '%s=%s\n' "$key" "$value" >> /etc/jira/jira.env
    fi
}
sync_env_key "Sso__Enabled" "true"
sync_env_key "Sso__ServerUrl" "http://${SSO_DOMAIN}:8083"
sync_env_key "Sso__ClientId" "jira"
sync_env_key "Sso__RedirectUri" "http://${SSO_DOMAIN}:${http_port}/api/auth/sso/callback"
chmod 0600 /etc/jira/jira.env

install -m 0644 /tmp/jira.service /etc/systemd/system/jira.service
install -d -m 0755 /etc/systemd/system/jira.service.d
cat > /etc/systemd/system/jira.service.d/listen.conf <<EOF
[Service]
Environment=ASPNETCORE_URLS=http://0.0.0.0:$http_port
EOF

ln -sfn "$release_dir" /opt/jira/current.next
mv -Tf /opt/jira/current.next /opt/jira/current

if systemctl is-active --quiet firewalld; then
    firewall-cmd --permanent "--add-port=${http_port}/tcp"
    firewall-cmd --reload
fi

systemctl daemon-reload
systemctl enable jira.service
systemctl restart jira.service

ready=0
for _ in $(seq 1 30); do
    if curl --fail --silent "http://127.0.0.1:${http_port}/api/health" >/dev/null; then
        ready=1
        break
    fi
    sleep 1
done

if [[ "$ready" -ne 1 ]]; then
    systemctl --no-pager --full status jira.service || true
    journalctl -u jira.service -n 60 --no-pager || true
    exit 1
fi

# 自动清理旧 release：保留最近 5 个（KEEP_RELEASES 可覆盖），当前运行版本永不删除。
# 自包含发布每个版本约 110MB，避免历史版本把根分区撑满。
KEEP_RELEASES="${KEEP_RELEASES:-5}"
current_release="$(basename "$(readlink -f /opt/jira/current)")"
mapfile -t all_releases < <(find /opt/jira/releases -maxdepth 1 -mindepth 1 -type d \
    -name '20??????T??????Z' -printf '%f\n' | sort)
removed=0
for (( i = 0; i < ${#all_releases[@]} - KEEP_RELEASES; i++ )); do
    old="${all_releases[$i]}"
    [[ "$old" == "$current_release" ]] && continue
    rm -rf -- "/opt/jira/releases/$old"
    removed=$((removed + 1))
done
# 清理残留 staging 目录。
find /opt/jira/releases -maxdepth 1 -mindepth 1 -type d -name '.*.staging' -exec rm -rf -- {} + 2>/dev/null || true
# 清理远端上传的历史归档包（每次部署一个，约 50MB），安装完成后即无用。
find /tmp -maxdepth 1 -type f -name 'jira-20??????T??????Z.tar.gz' -mmin +5 -delete 2>/dev/null || true
rm -f -- "$archive" 2>/dev/null || true
if (( removed > 0 )); then
    echo "Pruned $removed old release(s), kept the latest $KEEP_RELEASES."
fi

echo "Deployment ready: http://$(hostname -I | awk '{print $1}'):${http_port}"
echo "API health: http://127.0.0.1:${http_port}/api/health"
echo "MSSQL connection: see ConnectionStrings__Default in /etc/jira/jira.env"
