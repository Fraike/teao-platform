export interface User {
  id: string;
  name: string;
  username: string;
  role: "admin" | "user";
  status: "active" | "pending" | "disabled";
  permissions: string[];
  wecomUserid?: string;
  createdAt?: string;
  passwordResetRequest?: { id: string; requestedAt: string };
}

export type AuthVerificationPurpose = "register" | "recover";

export interface PasswordRecoveryRequest {
  name: string;
  resetToken: string;
  newPassword: string;
}

export type AuthSessionMode = "standard" | "remember";

export interface LoginRequest {
  username: string;
  password: string;
  rememberLogin?: boolean;
}

export interface RegisterRequest {
  name: string;
  username: string;
  password: string;
  code: string;
}
