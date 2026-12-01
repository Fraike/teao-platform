import { AMBIGUOUS_LOGIN_NAME_MESSAGE, loginUser, getUserById, refreshToken, recoverAdminPassword, changeAdminPassword, identifySelfServiceTarget, completeSelfServiceAuth } from "../services/users.js";
import { jwtAuth, adminAuth } from "../middleware/jwt-auth.js";
import { createRateLimiter } from "../middleware/rate-limit.js";
import { createHash } from "node:crypto";
import { createAuthVerification } from "../services/auth-verification.js";
import { listEmployees } from "../services/employees.js";
import { sendWecomAuthCode } from "../services/wecom-app.ts";
import { organizationStore } from "./organization.ts";

const loginLimiter = createRateLimiter({ windowMs: 5 * 60 * 1000, maxAttempts: 10, keyPrefix: "login" });
const recoveryLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, maxAttempts: 5, keyPrefix: "admin-recovery" });
const sendIpLimiter = createRateLimiter({ maxAttempts: 20, keyPrefix: "auth-code-send-ip" });
const sendIdentityLimiter = createRateLimiter({ maxAttempts: 5, keyPrefix: "auth-code-send-identity" });
const submitIpLimiter = createRateLimiter({ maxAttempts: 60, keyPrefix: "auth-code-submit-ip" });
const submitIdentityLimiter = createRateLimiter({ maxAttempts: 20, keyPrefix: "auth-code-submit-identity" });
const sendMessage = "验证码已发送，请查收企业微信";
const sendFailure = "验证码发送失败，请核对真实姓名或联系管理员";
const invalidCode = "验证码无效或已失效，请重新获取。无法验证时请联系管理员。";
const codePattern = /^\d{6}$/;
const resetTokenPattern = /^[a-f0-9]{64}$/;
const limitedMessage = "操作次数过多，请稍后再试";
const usernamePattern = /^[a-zA-Z0-9_]{2,20}$/;
const validPassword = value => typeof value === "string" && value.length >= 6 && value.length <= 128 &&
  /[a-zA-Z]/.test(value) && /\d/.test(value);

function getIdentity(body) {
  const value = body?.name;
  if (typeof value !== "string" || value.length > 100) return "";
  return value.normalize("NFKC").trim();
}

function identityRateKey(purpose, identity) {
  return { ip: createHash("sha256").update(`${purpose}:${identity}`).digest("hex") };
}

export function registerAuthRoutes(app, {
  employees = () => listEmployees("active", { strict: true }),
  links = () => organizationStore().confirmedLinks(),
  send = sendWecomAuthCode,
  now,
} = {}) {
  const sources = { employees, links };
  const verification = createAuthVerification({
    send, now,
    identify: (purpose, identity) => identifySelfServiceTarget(purpose, identity, sources),
  });

  app.post("/api/auth/verification-code", async (req, res) => {
    const { purpose } = req.body || {};
    if (purpose !== "register" && purpose !== "recover") {
      return res.status(400).json({ error: "验证码用途无效" });
    }
    const identity = getIdentity(req.body);
    if (sendIpLimiter.recordFailure(req)) return res.status(429).json({ error: limitedMessage });
    if (!identity) return res.status(400).json({ error: "请输入真实姓名" });
    if (sendIdentityLimiter.recordFailure(identityRateKey(purpose, identity))) {
      return res.status(429).json({ error: limitedMessage });
    }
    const { status, resendAfterSeconds } = await verification.issue(purpose, identity);
    if (status === "sent") return res.json({ ok: true, message: sendMessage, resendAfterSeconds });
    const retryAt = new Date(Date.now() + resendAfterSeconds * 1000).toISOString();
    if (status === "cooldown") {
      return res.status(429).json({ error: `请在 ${resendAfterSeconds} 秒后重新发送`, retryAt, resendAfterSeconds });
    }
    return res.status(400).json({ error: sendFailure, retryAt, resendAfterSeconds });
  });

  function submitLimited(req, purpose, identity) {
    return submitIpLimiter.recordFailure(req) || submitIdentityLimiter.recordFailure(identityRateKey(purpose, identity));
  }

  app.post("/api/auth/verify-recovery-code", (req, res) => {
    const identity = getIdentity(req.body);
    const { code } = req.body || {};
    if (submitLimited(req, "recover", identity)) return res.status(429).json({ error: limitedMessage });
    if (!identity || typeof code !== "string" || !codePattern.test(code)) {
      return res.status(400).json({ error: "请填写真实姓名和 6 位验证码" });
    }
    try {
      const resetToken = verification.verifyRecovery(identity, code);
      return resetToken ? res.json({ ok: true, resetToken }) : res.status(400).json({ error: invalidCode });
    } catch {
      return res.status(500).json({ error: "身份验证失败，请稍后重试" });
    }
  });

  const complete = purpose => async (req, res) => {
    const identity = getIdentity(req.body);
    const { code, resetToken, username, password, newPassword } = req.body || {};
    const registering = purpose === "register";
    const proof = registering ? code : resetToken;
    const pattern = registering ? codePattern : resetTokenPattern;
    if (submitLimited(req, purpose, identity)) {
      return res.status(429).json({ error: limitedMessage });
    }
    if (!identity || typeof proof !== "string" || !pattern.test(proof)) {
      return res.status(400).json({ error: registering ? "请填写真实姓名和 6 位验证码" : "请先验证身份" });
    }
    if (purpose === "register" && (typeof username !== "string" || !usernamePattern.test(username))) {
      return res.status(400).json({ error: "用户名需为 2-20 位字母、数字或下划线" });
    }
    const nextPassword = purpose === "register" ? password : newPassword;
    if (!validPassword(nextPassword)) return res.status(400).json({ error: "密码需 6-128 位，且包含字母和数字" });
    try {
      const result = await completeSelfServiceAuth({
        purpose, identity, proof, username, password: nextPassword,
      }, sources, registering ? verification.consume : verification.consumeReset);
      if (result.error) return res.status(400).json({ error: result.error, ...(!registering && { code: "RESET_REQUIRED" }) });
      return res.json({ ok: true, message: purpose === "register" ? "注册成功，请登录" : "密码已重置，请使用新密码登录" });
    } catch {
      return res.status(500).json({ error: "操作失败，请稍后重试。仍无法操作时请联系管理员。" });
    }
  };

  app.post("/api/auth/recover-password", complete("recover"));
  app.post("/api/auth/register", complete("register"));

  app.post("/api/auth/login", async (req, res) => {
    const { username, password, rememberLogin } = req.body || {};
    if (typeof username !== "string" || !username.trim() || typeof password !== "string" || !password) {
      return res.status(400).json({ error: "请输入真实姓名或用户名及密码" });
    }
    const result = await loginUser({ username, password, rememberLogin: rememberLogin === true });
    if (result.error) {
      // Only count actual auth failures (not missing fields)
      if (result.error === "用户名或密码错误" || result.error === AMBIGUOUS_LOGIN_NAME_MESSAGE) {
        const limited = loginLimiter.recordFailure(req);
        if (limited) {
          return res.status(429).json({ error: "登录尝试次数过多，请5分钟后再试" });
        }
      }
      return res.status(401).json({ error: result.error });
    }
    loginLimiter.clear(req);
    res.json(result);
  });

  app.post("/api/auth/admin-recover-password", async (req, res) => {
    const { username, recoveryCode, newPassword } = req.body || {};
    const result = await recoverAdminPassword({ username, recoveryCode, newPassword });
    if (result.error) {
      const limited = recoveryLimiter.recordFailure(req);
      if (limited) return res.status(429).json({ error: "尝试次数过多，请15分钟后再试" });
      return res.status(400).json({ error: "管理员恢复信息无效" });
    }
    recoveryLimiter.clear(req);
    res.json({ ok: true });
  });

  app.post("/api/auth/change-password", jwtAuth, adminAuth, async (req, res) => {
    const { currentPassword, newPassword } = req.body || {};
    const result = await changeAdminPassword({
      userId: req.user.id,
      currentPassword,
      newPassword,
      rememberLogin: req.user.rememberLogin === true,
      sessionStartedAt: req.user.sessionStartedAt ?? req.user.iat,
      sessionExpiresAt: req.user.sessionExpiresAt ?? req.user.exp,
    });
    if (result.error) return res.status(400).json({ error: result.error });
    res.json(result);
  });

  app.get("/api/auth/me", jwtAuth, (req, res) => {
    const user = getUserById(req.user.id);
    if (!user) {
      return res.status(404).json({ error: "用户不存在" });
    }
    res.json(user);
  });

  app.post("/api/auth/refresh", async (req, res) => {
    const header = req.headers.authorization;
    if (!header || !header.startsWith("Bearer ")) {
      return res.status(401).json({ error: "未登录" });
    }
    const token = header.slice(7);
    const result = refreshToken(token);
    if (result.error) {
      return res.status(401).json({ error: result.error });
    }
    res.json(result);
  });
}
