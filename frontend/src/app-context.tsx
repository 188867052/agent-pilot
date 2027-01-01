import { createContext, useContext } from "react";
import type { UserDto } from "./lib/types";

export interface AuthState {
  isAuthenticated: boolean;
  accountEmail: string;
  user: UserDto | null;
  /** 正在执行全局登出：期间登录守卫不得抢先跳到 SSO 登录页，否则会中止 /logout 导致会话未撤销。 */
  signingOut?: boolean;
  signIn: (token: string, email: string) => void;
  signOut: () => void;
  /** AP-275：账号资料保存后同步更新顶部头像与菜单上下文。 */
  updateUser?: (user: UserDto) => void;
}

export const AuthContext = createContext<AuthState | null>(null);

export function useAuth(): AuthState {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used within AuthContext.Provider");
  return context;
}
