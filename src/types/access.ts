export type AccountRole = "super_admin" | "manager" | "user";
export type AccessGroup = { id: string; name: string; permissions: string[]; presetVersion?: number };
export type PersonalAccess = {
  allow: string[];
  deny: string[];
  groups: string[];
  departmentPermissions?: string[];
};
export type AccessAccount = {
  id: string;
  role: string;
  name: string;
  username: string;
  status: string;
  permissions: string[];
  access?: PersonalAccess;
};
export type AccessState = {
  groups: (AccessGroup & { department?: string })[];
  users: (AccessAccount & { department?: string })[];
  revision: string;
};
export type Choice = "allow" | "deny" | "inherit";
export type AccessEdit =
  | { kind: "personal"; ids: string[]; changes: Record<string, Choice> }
  | { kind: "join" | "leave" | "applyDepartment"; ids: string[]; groupId: string }
  | { kind: "group"; groupId?: string; name: string; permissions: string[]; presetVersion?: number };
export type AccessRow = { module: string; key: string; label: string; parent?: string; sensitive: boolean };
