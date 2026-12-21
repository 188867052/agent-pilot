import { createContext, useContext } from "react";
import type { UserDto } from "./lib/types";

export interface AuthState {
  isAuthenticated: boolean;
  accountEmail: string;
  user: UserDto | null;
  signIn: (token: string, email: string) => void;
  signOut: () => void;
}

export const AuthContext = createContext<AuthState>(null);

export function useAuth(): AuthState {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used within AuthContext.Provider");
  return context;
}
