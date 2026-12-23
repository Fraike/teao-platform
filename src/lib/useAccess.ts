import { api } from "./api";
import { clearKingdeeCache } from "./kingdeeCache";
import type { User } from "../types/auth";
import { message } from "antd";
import { hasAccess } from "../../server/shared/access.ts";
import { useAuthStore } from "./authStore";

export function useAccess(key: string) {
  return useAuthStore((state) => hasAccess(state.user, key));
}

// Local exports have no business endpoint to recheck a long-lived session.
export async function confirmExportAccess(key: string) {
  try {
    if (hasAccess(await refreshPermissions(), key)) return true;
    message.warning("当前账号没有此导出权限");
  } catch {
    message.error("权限核对失败，请刷新后重试");
  }
  return false;
}

export async function refreshPermissions() {
  const previous = useAuthStore.getState().user;
  if (!previous) return null;
  const latest = await api.get<User>("/api/auth/me", { cache: "no-store" });
  if (useAuthStore.getState().user !== previous || latest.id !== previous.id) return null;
  if (
    latest.role !== previous.role ||
    JSON.stringify(previous.permissions) !== JSON.stringify(latest.permissions)
  ) {
    clearKingdeeCache();
    useAuthStore.setState({ user: latest });
  }
  return latest;
}
