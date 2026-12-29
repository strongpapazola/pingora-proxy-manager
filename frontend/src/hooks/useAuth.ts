import { createContext, useContext } from "react";
import type { User } from "@/hooks/useUsers";

// 권한 컨텍스트
interface AuthContextType {
  user: User | null | undefined;
  isAdmin: boolean;
  canManageHosts: boolean;
  isLoading: boolean;
}

export const AuthContext = createContext<AuthContextType>({
  user: null,
  isAdmin: false,
  canManageHosts: false,
  isLoading: true,
});

export const useAuth = () => useContext(AuthContext);
