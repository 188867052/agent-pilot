import { useMutation } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { apiRequest } from "../api";
import { useAuth } from "../app-context";
import { Avatar } from "../components/avatar";
import GlobalHeaderCenter from "../components/global-header-center";
import { SiteSwitcher } from "../components/site-switcher";
import UserBadge from "../components/user-badge";
import type { UserDto } from "../lib/types";

const COLORS = ["#2563eb", "#0891b2", "#059669", "#d97706", "#dc2626", "#7c3aed", "#db2777", "#475569"];

export default function AccountPage() {
  const { user, accountEmail, signOut, updateUser } = useAuth();
  const [displayName, setDisplayName] = useState(user?.displayName ?? accountEmail);
  const [avatarColor, setAvatarColor] = useState(user?.avatarColor ?? COLORS[0]);
  const [notice, setNotice] = useState("");

  const save = useMutation({
    mutationFn: () =>
      apiRequest<UserDto>("/auth/me", {
        method: "PATCH",
        body: JSON.stringify({ displayName: displayName.trim(), avatarColor }),
      }),
    onSuccess: (saved) => {
      updateUser?.(saved);
      setDisplayName(saved.displayName);
      setAvatarColor(saved.avatarColor);
      setNotice("账号信息已保存");
    },
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setNotice("");
    if (displayName.trim()) save.mutate();
  };

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="app-header-left">
          <SiteSwitcher />
        </div>
        <GlobalHeaderCenter />
        <UserBadge user={user} accountEmail={accountEmail} onSignOut={signOut} />
      </header>
      <main className="page-shell">
        <div className="account-page">
          <section className="page-heading compact">
            <div>
              <p className="eyebrow">账号</p>
              <h1>我的账号</h1>
              <p className="muted">修改显示名称与头像颜色，邮箱作为统一身份认证账号保持只读。</p>
            </div>
          </section>
          <form className="panel form-stack account-form" onSubmit={submit}>
            <div className="account-profile-preview">
              <Avatar
                user={{ email: user?.email ?? accountEmail, displayName: displayName || "用户", avatarColor }}
                size={56}
                tooltip={null}
              />
              <div>
                <strong>{displayName || "用户"}</strong>
                <p className="muted">{user?.email ?? accountEmail}</p>
              </div>
            </div>
            <label className="field">
              <span>显示名称</span>
              <input
                value={displayName}
                maxLength={50}
                onChange={(event) => setDisplayName(event.target.value)}
                required
              />
            </label>
            <label className="field">
              <span>邮箱</span>
              <input value={user?.email ?? accountEmail} readOnly />
            </label>
            <fieldset className="account-color-field">
              <legend>头像颜色</legend>
              <div className="account-color-options">
                {COLORS.map((color) => (
                  <button
                    key={color}
                    type="button"
                    aria-label={`选择头像颜色 ${color}`}
                    aria-pressed={avatarColor === color}
                    className={avatarColor === color ? "active" : ""}
                    style={{ background: color }}
                    onClick={() => setAvatarColor(color)}
                  />
                ))}
              </div>
            </fieldset>
            {save.isError ? <p className="form-error">{(save.error as Error).message}</p> : null}
            {notice ? (
              <p className="form-success" role="status">
                {notice}
              </p>
            ) : null}
            <div className="form-actions">
              <button className="button primary" type="submit" disabled={save.isPending || !displayName.trim()}>
                {save.isPending ? "保存中…" : "保存"}
              </button>
            </div>
          </form>
        </div>
      </main>
    </div>
  );
}
