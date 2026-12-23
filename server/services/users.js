import { rosterDepartment } from "./organization.ts";
import { withDepartmentGroups } from "./department-groups.ts";
import { accessState, changeAccess, initializeDepartment } from './access.ts';
import { accountRole, canManageAccount, hasAccess } from '../shared/access.ts';
import { ENGINEERING_CHANGE_PERMISSION } from '../shared/engineering-change-content.ts';
import { STOCK_PERMISSION, INVENTORY_COUNT_PERMISSION } from '../shared/inventory-count-access.ts';
import { SAMPLE_PERMISSIONS } from '../shared/sample-access.ts';
import { planWecomDirectoryImport, suggestWecomBinding, validateWecomBinding, writeWecomDirectory } from './wecom-directory.ts';
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import jwt from "jsonwebtoken";
import { fileURLToPath } from "node:url";
import { createMutex } from "../lib/mutex.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function resolveDataDir() {
  const envDir = process.env.DATA_DIR;
  if (envDir) return envDir;
  // Try production path
  const prodDir = "/var/www/teao-platform/data";
  try {
    if (!fs.existsSync(prodDir)) fs.mkdirSync(prodDir, { recursive: true });
    return prodDir;
  } catch {
    // Fall back to project-relative data directory
    const localDir = path.resolve(__dirname, "../../data");
    if (!fs.existsSync(localDir)) fs.mkdirSync(localDir, { recursive: true });
    console.log(`[auth] using local data dir: ${localDir}`);
    return localDir;
  }
}

const DATA_DIR = resolveDataDir();
const USERS_FILE = path.join(DATA_DIR, "users.json");
const JWT_SECRET = process.env.JWT_SECRET;
const isPlaceholderSecret = !JWT_SECRET || JWT_SECRET.length < 32 || /^(change-me|your[-_ ]?secret|replace-me)/i.test(JWT_SECRET);
if (isPlaceholderSecret && process.env.NODE_ENV !== "development") {
  console.error("[auth] FATAL: JWT_SECRET must be a non-placeholder secret of at least 32 characters");
  console.error("[auth] Set it via: export JWT_SECRET=<random-32-plus-character-secret>");
  process.exit(1);
}
if (isPlaceholderSecret) {
  console.warn("[auth] WARNING: development is using an insecure JWT_SECRET");
}
const SESSION_DURATION_SECONDS = 15 * 24 * 60 * 60;

const DEFAULT_PERMISSIONS = ["business", "production", "tools"];
const ALL_PERMISSIONS = [ENGINEERING_CHANGE_PERMISSION, STOCK_PERMISSION, INVENTORY_COUNT_PERMISSION, "business", "production", "production_import", "production_schedule", "hr", "tools", "admin", "basic_data", "engineering", "engineering_submit", "engineering_publish", "engineering_maintain", "engineering_review", "engineering_retire", "product_drawing_manage", "customer_accounts_view"];

const userMutex = createMutex();

function readUsersUnsafe({ strict = false } = {}) {
  try {
    if (!strict && !fs.existsSync(USERS_FILE)) return [];
    const parsed = JSON.parse(fs.readFileSync(USERS_FILE, "utf-8"));
    if (strict && !Array.isArray(parsed.users)) throw new Error("平台账号文件格式无效");
    const users = parsed.users || [];
    // Keep group definitions and effective user grants in the same atomic file snapshot.
    users.groups = parsed.groups ?? [];
    if (!Array.isArray(users.groups)) throw new Error("权限组格式无效");
    users.groups = withDepartmentGroups(users.groups);

    // migrate: add default permissions to users without them
    let migrated = false;
    for (const u of users) {
      if (!u.permissions) {
        u.permissions = u.role === "admin" ? [...ALL_PERMISSIONS] : [...DEFAULT_PERMISSIONS];
        migrated = true;
      }
      if (typeof u.passwordVersion !== "number") {
        u.passwordVersion = 0;
        migrated = true;
      }
      if (typeof u.wecomUserid !== "string") {
        u.wecomUserid = "";
        migrated = true;
      }
    }
    if (migrated && !strict) writeUsersUnsafe(users);

    return users;
  } catch (error) {
    if (strict) throw error;
    return [];
  }
}

function writeUsersUnsafe(users) {
  const dir = path.dirname(USERS_FILE);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const temp = USERS_FILE + "." + crypto.randomUUID() + ".tmp";
  try {
    fs.writeFileSync(temp, JSON.stringify({ users, groups: users.groups }, null, 2), {flag:'wx', mode:0o600});
    fs.renameSync(temp, USERS_FILE);
  } finally { fs.rmSync(temp, {force:true}); }
}

// Thread-safe wrappers
async function readUsers() {
  return userMutex.run(() => readUsersUnsafe());
}

async function writeUsers(users) {
  return userMutex.run(() => writeUsersUnsafe(users));
}

async function withUsers(fn) {
  return userMutex.run(async () => {
    const users = fs.existsSync(USERS_FILE) ? readUsersUnsafe({strict:true}) : [];
    const result = await fn(users);
    writeUsersUnsafe(users);
    return result;
  });
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, 64, (err, derivedKey) => {
      if (err) reject(err);
      resolve(`${salt}:${derivedKey.toString("hex")}`);
    });
  });
}

function verifyPassword(password, stored) {
  const [salt, hash] = stored.split(":");
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, 64, (err, derivedKey) => {
      if (err) reject(err);
      resolve(derivedKey.toString("hex") === hash);
    });
  });
}

function isValidPassword(password) {
  return typeof password === "string" && password.length >= 6 && /[a-zA-Z]/.test(password) && /\d/.test(password);
}

function isRecoveryCodeValid(input) {
  const configured = process.env.ADMIN_RECOVERY_CODE;
  if (!configured || configured.length < 32 || typeof input !== "string") return false;
  const expected = Buffer.from(configured);
  const received = Buffer.from(input);
  return expected.length === received.length && crypto.timingSafeEqual(expected, received);
}

function issueToken(user, rememberLogin = false, sessionStartedAt = Math.floor(Date.now() / 1000), expiresAt = sessionStartedAt + SESSION_DURATION_SECONDS) {
  return jwt.sign(
    {
      id: user.id,
      username: user.username,
      role: user.role,
      permissions: user.permissions,
      passwordVersion: user.passwordVersion || 0,
      rememberLogin,
      sessionStartedAt,
      sessionExpiresAt: expiresAt,
      exp: expiresAt,
    },
    JWT_SECRET,
  );
}

function generateId() {
  return `u_${Date.now().toString(36)}_${crypto.randomBytes(4).toString("hex")}`;
}

// ---- public API ----

export async function initDefaultAdmin() {
  await userMutex.run(async () => {
    const users = fs.existsSync(USERS_FILE) ? readUsersUnsafe({strict:true}) : [];
    if (users.some((u) => u.role === "admin")) return;

    let initialPassword = "admin123";
    if (process.env.NODE_ENV === "production") {
      initialPassword = process.env.INITIAL_ADMIN_PASSWORD || "";
      if (initialPassword.length < 12 || !/[a-zA-Z]/.test(initialPassword) || !/\d/.test(initialPassword)) {
        throw new Error("生产环境首次启动必须配置至少 12 位且包含字母和数字的 INITIAL_ADMIN_PASSWORD");
      }
    }

    users.push({
      id: generateId(),
      name: "管理员",
      username: "admin",
      passwordHash: await hashPassword(initialPassword),
      role: "admin",
      status: "active",
      permissions: [...ALL_PERMISSIONS],
      wecomUserid: "",
      passwordVersion: 0,
      createdAt: new Date().toISOString(),
    });
    writeUsersUnsafe(users);
    console.log(`[auth] default admin created (${process.env.NODE_ENV === "production" ? "production credentials" : "admin / admin123"})`);
  });
}

export async function registerUser({ name, username, password }) {
  return withUsers(async (users) => {
    if (users.some((u) => u.username === username)) {
      return { error: "用户名已存在" };
    }
    const passwordHash = await hashPassword(password);
    const user = {
      id: generateId(),
      name,
      username,
      passwordHash,
      role: "user",
      status: "pending",
      permissions: ["access_v2"],
      wecomUserid: "",
      createdAt: new Date().toISOString(),
    };
    users.push(user);
    return { ok: true };
  });
}

function normalizeAccountName(value) {
  return typeof value === "string" ? value.normalize("NFKC").trim() : "";
}

function registrationWecomError(users, staff, employee, userId) {
  const error = validateWecomBinding(users, "", userId);
  if (error || !userId) return error;
  if (userId.includes("@")) return "用于接收验证码的企业微信账号不能包含 @";
  const key = userId.toLowerCase();
  if (staff.some(row => row.id !== employee.id && row.status === "active" &&
      normalizeAccountName(row.registrationWecomUserid).toLowerCase() === key)) {
    return "此企业微信账号已录入其他员工档案";
  }
}

function hasEmployeeAccount(users, links, employee) {
  if (!employee) return false;
  const number = normalizeAccountName(employee.employeeNo).toUpperCase();
  const name = normalizeAccountName(employee.name);
  return (number && links.some(link => link.employeeNo === number)) ||
    users.some(user => (name && normalizeAccountName(user.name) === name) ||
      user.selfRegisteredEmployeeId === employee.id || (number && user.selfRegisteredEmployeeNo === number));
}

export function saveEmployeeRegistrationWecom(previous, next, staff, getLinks, commit) {
  return userMutex.run(() => {
    const users = readUsersUnsafe({ strict: true });
    const links = getLinks();
    if (next.status !== "active" || hasEmployeeAccount(users, links, previous) ||
        hasEmployeeAccount(users, links, next)) {
      return { error: "仅可为未注册的在职员工录入企微账号。已有平台账号请由管理员处理", status: 403 };
    }
    const error = registrationWecomError(users, staff, next, next.registrationWecomUserid);
    if (error) return { error };
    commit();
    return {};
  });
}

function resolveSelfServiceTarget(users, purpose, identity, { employees, links }) {
  if (purpose === "recover") {
    const matches = users.filter(row => row.role === "user" && row.status === "active" && normalizeAccountName(row.name) === identity);
    if (matches.length !== 1) return;
    const [user] = matches;
    if (!user.wecomUserid.trim() ||
        validateWecomBinding(users, user.id, user.wecomUserid)) return;
    return {
      user,
      wecomUserid: user.wecomUserid,
      revision: JSON.stringify([user.id, user.wecomUserid, user.passwordVersion || 0]),
    };
  }

  const staff = employees();
  const matches = staff.filter(row => row.status === "active" && normalizeAccountName(row.name) === identity);
  if (matches.length !== 1) return;
  const [employee] = matches;
  const employeeNo = normalizeAccountName(employee.employeeNo).toUpperCase();
  if (employeeNo && staff.some(row => row !== employee && row.status === "active" &&
      normalizeAccountName(row.employeeNo).toUpperCase() === employeeNo)) return;
  const confirmed = links();
  if (hasEmployeeAccount(users, confirmed, employee)) return;
  const manualUserId = normalizeAccountName(employee.registrationWecomUserid);
  const suggestion = manualUserId ? { kind: "matched", userId: manualUserId } :
    suggestWecomBinding({ id: "", name: identity }, users, confirmed);
  if (suggestion.kind !== "matched" || registrationWecomError(users, staff, employee, suggestion.userId)) return;
  return {
    name: employee.name.trim(),
    employeeId: employee.id,
    department: rosterDepartment(employee.department),
    employeeNo,
    wecomUserid: suggestion.userId,
    revision: JSON.stringify([employee.id, employeeNo, suggestion.userId]),
  };
}

export function identifySelfServiceTarget(purpose, identity, sources) {
  const target = resolveSelfServiceTarget(readUsersUnsafe({ strict: true }), purpose, identity, sources);
  return target && { wecomUserid: target.wecomUserid, revision: target.revision };
}

export async function completeSelfServiceAuth({ purpose, identity, proof, username, password }, sources, consume) {
  return userMutex.run(async () => {
    const users = readUsersUnsafe({ strict: true });
    const target = resolveSelfServiceTarget(users, purpose, identity, sources);
    if (!consume(purpose, identity, proof, target)) {
      return { error: purpose === "recover" ? "验证已失效，请重新验证身份" :
        "验证码无效或已失效，请重新获取。无法验证时请联系管理员。" };
    }
    if (purpose === "register" && users.some(user => user.username === username)) {
      return { error: "用户名已存在，请更换用户名后重新获取验证码" };
    }
    const passwordHash = await hashPassword(password);
    const current = resolveSelfServiceTarget(users, purpose, identity, sources);
    if (current?.revision !== target.revision) return { error: "账号资料已变更，请重新获取验证码" };
    if (purpose === "register") {
      users.push({
        id: generateId(), name: target.name, username, passwordHash,
        role: "user", status: "active", permissions: ["access_v2"],
        wecomUserid: target.wecomUserid, passwordVersion: 0, createdAt: new Date().toISOString(),
        selfRegisteredEmployeeId: target.employeeId, selfRegisteredEmployeeNo: target.employeeNo,
      });
      initializeDepartment(users.at(-1), users.groups, current.department);
    } else {
      applyPasswordReset(target.user, passwordHash);
    }
    writeUsersUnsafe(users);
    return { ok: true };
  });
}

export const AMBIGUOUS_LOGIN_NAME_MESSAGE = "存在同名账号，请使用用户名登录";

export async function loginUser({ username, password, rememberLogin = false }) {
  return withUsers(async (users) => {
    let user = users.find(row => row.username === username);
    if (!user) {
      const name = normalizeAccountName(username);
      const matches = name
        ? users.filter(row => row.status === "active" && normalizeAccountName(row.name) === name)
        : [];
      if (matches.length > 1) return { error: AMBIGUOUS_LOGIN_NAME_MESSAGE };
      [user] = matches;
    }
    if (!user) return { error: "用户名或密码错误" };
    if (user.status === "disabled") return { error: "账号已停用，请联系管理员" };
    if (user.status !== "active") return { error: "账号尚未通过审核，请联系管理员" };
    const valid = await verifyPassword(password, user.passwordHash);
    if (!valid) return { error: "用户名或密码错误" };

    const token = issueToken(user, rememberLogin === true);
    return {
      token,
      user: { id: user.id, name: user.name, username: user.username, role: user.role, status: user.status, permissions: user.permissions },
    };
  });
}

/** Resolve current authorization fields using the same read that validates the session. */
export function getTokenSessionUser(token) {
  try {
    const payload = typeof token === "string" ? jwt.verify(token, JWT_SECRET) : token;
    if (!Number.isFinite(sessionDeadline(payload)) || Date.now() / 1000 >= sessionDeadline(payload)) {
      return null;
    }
    const user = readUsersUnsafe().find((item) => item.id === payload.id);
    if (!user || user.status !== "active" || (user.passwordVersion || 0) !== (payload.passwordVersion || 0)) {
      return null;
    }
    // Only authorization fields may replace claims; never copy stored session or private fields.
    return { id: user.id, username: user.username, role: user.role, status: user.status, permissions: user.permissions };
  } catch {
    return null;
  }
}

export function isTokenSessionValid(token) {
  return Boolean(getTokenSessionUser(token));
}

export async function recoverAdminPassword({ username, recoveryCode, newPassword }) {
  if (!isRecoveryCodeValid(recoveryCode)) return { error: "管理员恢复信息无效" };
  if (!isValidPassword(newPassword)) return { error: "密码必须至少6位且包含字母和数字" };
  return withUsers(async (users) => {
    const admins = users.filter((item) => item.role === "admin" && item.status === "active");
    const user = username ? admins.find((item) => item.username === username) : admins.length === 1 ? admins[0] : null;
    if (!user) return { error: "管理员恢复信息无效" };
    user.passwordHash = await hashPassword(newPassword);
    user.passwordVersion = (user.passwordVersion || 0) + 1;
    return { ok: true };
  });
}

export async function changeAdminPassword({ userId, currentPassword, newPassword, rememberLogin = false, sessionStartedAt, sessionExpiresAt }) {
  if (!isValidPassword(newPassword)) return { error: "密码必须至少6位且包含字母和数字" };
  return withUsers(async (users) => {
    const user = users.find((item) => item.id === userId && item.role === "admin" && item.status === "active");
    if (!user || !(await verifyPassword(currentPassword || "", user.passwordHash))) return { error: "当前密码错误" };
    user.passwordHash = await hashPassword(newPassword);
    user.passwordVersion = (user.passwordVersion || 0) + 1;
    return { ok: true, token: issueToken(user, rememberLogin === true, sessionStartedAt, sessionExpiresAt) };
  });
}

export function getUserById(id) {
  const users = readUsersUnsafe(); // read-only, no lock needed
  const user = users.find((u) => u.id === id);
  if (!user) return null;
  return { id: user.id, name: user.name, username: user.username, role: user.role, status: user.status, permissions: user.permissions || DEFAULT_PERMISSIONS, wecomUserid: user.wecomUserid || "" };
}

export function hasProductionImportAccess(id, department) {
  const user = getUserById(id);
  const pages = department ? [department] : ["assembly","injection"];
  return user?.status === "active" && pages.some(page=>hasAccess(user,page) && hasAccess(user,page+"_import"));
}

export function listUsers() {
  return readUsersUnsafe().map(({ passwordHash, passwordResetRequest, ...u }) => ({
    ...u,
    ...(passwordResetRequest ? { passwordResetRequest: { id: passwordResetRequest.id, requestedAt: passwordResetRequest.requestedAt } } : {}),
  }));
}

function standardMaintainerRoster(users) {
  const eligible = users.filter(user => user.role !== 'admin' && user.status === 'active' && user.permissions?.includes('engineering_submit'))
    .sort((a, b) => a.id.localeCompare(b.id));
  const candidates = eligible.map(({ id, name, username }) => ({ id, name, username }));
  const selectedIds = eligible.filter(user => user.permissions.includes('engineering_maintain')).map(user => user.id);
  const revision = crypto.createHash('sha256').update(JSON.stringify([candidates, selectedIds])).digest('hex');
  return { candidates, selectedIds, revision };
}

export function listStandardMaintainers() {
  return standardMaintainerRoster(readUsersUnsafe());
}

export async function setStandardMaintainers(input, actorId) {
  const fail = (status, message) => Object.assign(new Error(message), { status });
  if (!Array.isArray(input?.selectedIds) || input.selectedIds.some(id => typeof id !== 'string')
    || new Set(input.selectedIds).size !== input.selectedIds.length || typeof input.revision !== 'string') {
    throw fail(400, '校对人员参数无效');
  }
  return withUsers(users => {
    if (!users.some(user => user.id === actorId && user.role === 'admin' && user.status === 'active')) throw fail(403, '仅管理员可设置校对人员');
    const current = standardMaintainerRoster(users);
    if (input.revision !== current.revision) throw fail(409, '校对人员或提交权限已变化，请刷新后重试');
    const selected = new Set(input.selectedIds), candidates = new Set(current.candidates.map(user => user.id));
    if ([...selected].some(id => !candidates.has(id))) throw fail(400, '只能选择已激活且具备提交权限的普通用户');
    for (const user of users) {
      if (user.role === 'admin') continue;
      user.permissions = (user.permissions || []).filter(permission => permission !== 'engineering_maintain');
      if (selected.has(user.id)) user.permissions.push('engineering_maintain');
      if (user.access) {
        user.access.allow = user.access.allow.filter(key => key !== 'engineering_maintain');
        if (selected.has(user.id)) user.access.allow.push('engineering_maintain');
      }
    }
    return standardMaintainerRoster(users);
  });
}

export function listPendingRegistrations() {
  return readUsersUnsafe().filter(u => u.role !== "admin" && u.status === "pending")
    .map(u => ({ id: u.id, name: u.name, username: u.username, createdAt: u.createdAt || "" }));
}

const PASSWORD_RECOVERY_VALID_MS = 7 * 24 * 60 * 60 * 1000;

export function listPasswordRecoveryRequests(actor) {
  return readUsersUnsafe().filter(u => u.role !== "admin" && u.status === "active" && u.passwordResetRequest && (!actor || canManageAccount(actor, u)))
    .map(u => ({ id: u.id, name: u.name, username: u.username, requestedAt: u.passwordResetRequest.requestedAt }));
}

export async function requestUserPasswordRecovery({ name, newPassword }) {
  if (typeof name !== "string" || !name.trim() || name.length > 100) return { error: "请输入注册时的真实姓名" };
  if (!isValidPassword(newPassword) || newPassword.length > 128) return { error: "密码需6-128位，且包含字母和数字" };
  return withUsers(async (users) => {
    const matches = users.filter(u => u.role !== "admin" && u.status === "active" && typeof u.name === "string" && u.name.trim() === name.trim());
    if (matches.length > 1) return { error: "存在同名账号，请联系管理员重置密码" };
    if (matches.length !== 1) return { error: "未找到对应的已激活普通账号，请核对真实姓名或联系管理员" };
    const user = matches[0];
    if (user.passwordResetRequest && Date.now() - Date.parse(user.passwordResetRequest.requestedAt) < PASSWORD_RECOVERY_VALID_MS) {
      return { error: "已有找回密码申请待审核，请联系管理员处理" };
    }
    user.passwordResetRequest = {
      id: crypto.randomUUID(), requestedAt: new Date().toISOString(),
      passwordHash: await hashPassword(newPassword), passwordVersion: user.passwordVersion || 0,
    };
    return { ok: true };
  });
}

export async function reviewUserPasswordRecovery(id, { requestId, approve }, actorId) {
  if (typeof approve !== "boolean" || typeof requestId !== "string") return { error: "审核参数错误" };
  return withUsers(async (users) => {
    const actor = users.find(u => u.id === actorId);
    const user = users.find(u => u.id === id && u.role !== "admin" && u.status === "active");
    if (!user || !canManageAccount(actor, user)) return { error: "仅管理员可以审核普通用户申请" };
    const request = user.passwordResetRequest;
    if (!request || request.id !== requestId) return { error: "申请已处理或已变更，请刷新后重试" };
    if (approve && (Date.now() - Date.parse(request.requestedAt) >= PASSWORD_RECOVERY_VALID_MS || !Number.isFinite(Date.parse(request.requestedAt)) || request.passwordVersion !== (user.passwordVersion || 0))) {
      return { error: "申请已过期或账号密码已变更，请重新申请" };
    }
    if (approve) {
      user.passwordHash = request.passwordHash;
      user.passwordVersion = (user.passwordVersion || 0) + 1;
    }
    user.lastPasswordRecoveryReview = { requestId, requestedAt: request.requestedAt, reviewedAt: new Date().toISOString(), reviewedBy: actorId, approved: approve };
    delete user.passwordResetRequest;
    return { ok: true };
  });
}

/** 审核人：激活状态且为 admin 或拥有 engineering_review 权限的用户。 */
export function listReviewers() {
  return readUsersUnsafe()
    .filter((u) => u.status === "active" && (u.role === "admin" || (u.permissions || []).includes("engineering_review")))
    .map((u) => ({ id: u.id, name: u.name, wecomUserid: u.wecomUserid || "" }));
}

/** 按姓名反查用户（审核结果提醒时定位提交人的企微账号）。 */
export function findUserByName(name) {
  const user = readUsersUnsafe().find((u) => u.name === name);
  if (!user) return null;
  return { id: user.id, name: user.name, username: user.username, wecomUserid: user.wecomUserid || "" };
}

export function previewUserWecomImport(members, employees, links) {
  return planWecomDirectoryImport(members, employees, readUsersUnsafe({ strict: true }), links).summary;
}

export async function importUserWecomDirectory(members, getEmployees, getLinks, bindingRevision) {
  return userMutex.run(() => {
    const users = readUsersUnsafe({ strict: true });
    const { changes, summary } = planWecomDirectoryImport(members, getEmployees(), users, getLinks());
    if (bindingRevision !== summary.bindingRevision) {
      throw Object.assign(new Error('补填名单已变化，请重新预览后确认'), { status: 409 });
    }
    if (!changes.length) {
      writeWecomDirectory(members);
      return summary;
    }

    for (const { id, userId } of changes) users.find(user => user.id === id).wecomUserid = userId;
    const temporary = `${USERS_FILE}.${crypto.randomUUID()}.tmp`;
    try {
      fs.writeFileSync(temporary, JSON.stringify({ users, groups: users.groups }, null, 2), { flag: 'wx', mode: 0o600 });
      writeWecomDirectory(members, () => fs.renameSync(temporary, USERS_FILE));
    } finally {
      fs.rmSync(temporary, { force: true });
    }
    return summary;
  });
}

export function getPendingWecomSuggestion(id, links) {
  const users = readUsersUnsafe();
  const user = users.find(row => row.id === id && row.status === 'pending' && row.role !== 'admin');
  return user ? suggestWecomBinding(user, users, links) : { error: '该账号已处理或不存在' };
}

export async function setUserWecomUserid(id, value, employeeUpdate) {
  return userMutex.run(() => {
    const users = readUsersUnsafe({ strict: true });
    const user = users.find(row => row.id === id);
    if (!user) return { error: "用户不存在" };
    if (user.status === "pending") return { error: "请在注册审核时填写企业微信账号" };
    if (employeeUpdate && (!employeeUpdate.isCurrent() || user.status !== "active")) {
      return { error: "员工关联的账号已变化，请刷新后再编辑", status: 409 };
    }
    const error = validateWecomBinding(users, id, value);
    if (error) return { error };
    user.wecomUserid = value.trim();
    const temporary = `${USERS_FILE}.${crypto.randomUUID()}.tmp`;
    let rollback;
    try {
      fs.writeFileSync(temporary, JSON.stringify({ users, groups: users.groups }, null, 2), { flag: "wx", mode: 0o600 });
      rollback = employeeUpdate?.commit();
      fs.renameSync(temporary, USERS_FILE);
    } catch (error) {
      rollback?.();
      throw error;
    } finally {
      fs.rmSync(temporary, { force: true });
    }
    return { ok: true, wecomUserid: user.wecomUserid };
  });
}

function persistDeactivation(users, user, actorId, source) {
  const alreadyDisabled = user.status === "disabled";
  if (!alreadyDisabled) {
    user.status = "disabled";
    user.passwordVersion = (user.passwordVersion || 0) + 1;
    user.deactivation = { by: actorId, at: new Date().toISOString(), source };
    writeUsersUnsafe(users);
  }
  return { ok: true, accountStatus: "disabled", alreadyDisabled };
}

export function setAccountRole(actorId, targetId, { role, expectedRole, confirmSuper }) {
  return userMutex.run(() => {
    const users = readUsersUnsafe({ strict: true });
    const actor = users.find(u => u.id === actorId && u.status === "active");
    const target = users.find(u => u.id === targetId && u.status === "active");
    if (actor?.role !== "admin" || actorId === targetId) return { error: "仅超级管理员可设置其他账号的角色", status: 403 };
    if (!target || accountRole(target) !== expectedRole) return { error: "账号已变化，请刷新后重试", status: 409 };
    if (!["super_admin", "manager", "user"].includes(role) || role === expectedRole) return { error: "请选择新的角色", status: 400 };
    if (role === "super_admin" && confirmSuper !== true) return { error: "请再次确认授予超级管理员权限", status: 400 };

    // Change only the reserved role flags. In particular, do not expand legacy business permissions.
    const business = keys => keys.filter(key => !["access_view", "access_manage", "admin"].includes(key));
    target.role = role === "super_admin" ? "admin" : "user";
    target.permissions = business(target.permissions);
    if (target.access) {
      target.access.allow = business(target.access.allow);
      target.access.deny = business(target.access.deny);
    }
    if (role === "manager") target.permissions.push("access_manage");
    target.passwordVersion = (target.passwordVersion || 0) + 1;
    delete target.passwordResetRequest;
    writeUsersUnsafe(users);
    return { ok: true };
  });
}

export function disableUser(actorId, targetId) {
  return userMutex.run(() => {
    const users = readUsersUnsafe({ strict: true });
    const actor = users.find(row => row.id === actorId);
    if (accountRole(actor) === "user" || actor.status !== "active") return { error: "仅有效管理员可以停用账号", status: 403 };
    if (actorId === targetId) return { error: "不能停用当前登录的管理员账号", status: 403 };
    const target = users.find(row => row.id === targetId);
    if (!target) return { error: "用户不存在", status: 404 };
    if (!canManageAccount(actor, target)) return { error: "不能停用管理员账号", status: 403 };
    if (target.role === "admin" && target.status === "active" &&
      !users.some(row => row.id !== targetId && row.role === "admin" && row.status === "active")) {
      return { error: "不能停用最后一个有效超级管理员", status: 403 };
    }
    return persistDeactivation(users, target, actorId, "manual");
  });
}

export function disableEmployeeAccount(actorId, resolveAccount, recordResignation) {
  return userMutex.run(() => {
    const users = readUsersUnsafe({ strict: true });
    const actor = users.find(row => row.id === actorId && row.status === "active");
    if (!actor || (actor.role !== "admin" && !hasAccess(actor,"employee_resign"))) {
      return { error: "没有办理离职的权限", status: 403 };
    }
    const target = resolveAccount(users);
    if (target && accountRole(target) !== "user" && target.status !== "disabled") {
      return { error: "该员工关联管理员账号，请先由其他超级管理员在用户管理中停用", status: 409 };
    }
    const deactivation = target ? persistDeactivation(users, target, actorId, "resignation") : null;
    try {
      return { ...recordResignation(), accountStatus: deactivation?.accountStatus ?? "not_registered" };
    } catch {
      return { error: target ? "平台账号已停用，离职资料保存失败，请重试确认离职" : "离职资料保存失败，请重试确认离职", status: 500 };
    }
  });
}

export async function approveUser(id, wecomUserid, departments, actorId) {
  return withUsers(async (users) => {
    const idx = users.findIndex((u) => u.id === id);
    if (idx < 0) return { error: "用户不存在" };
    if (actorId !== undefined && !canManageAccount(users.find(u => u.id === actorId), users[idx])) {
      return { error: "不能操作该账号", status: 403 };
    }
    if (users[idx].role === "admin") return { error: "不能审核管理员" };
    if (users[idx].status !== "pending") return { error: "该账号已处理，请刷新后查看" };
    if (wecomUserid !== undefined) {
      const error = validateWecomBinding(users, id, wecomUserid);
      if (error) return { error };
      users[idx].wecomUserid = wecomUserid.trim();
    }
    users[idx].status = "active";
    initializeDepartment(users[idx], users.groups, departments?.(users).get(id));
    return { ok: true };
  });
}

export async function rejectUser(id, actorId) {
  return withUsers(async (users) => {
    const idx = users.findIndex((u) => u.id === id);
    if (idx < 0) return { error: "用户不存在" };
    if (actorId !== undefined && !canManageAccount(users.find(u => u.id === actorId), users[idx])) {
      return { error: "不能操作该账号", status: 403 };
    }
    if (users[idx].role === "admin") return { error: "不能驳回管理员" };
    if (users[idx].status !== "pending") return { error: "只能驳回待审核账号" };
    users.splice(idx, 1);
    return { ok: true };
  });
}

function applyPasswordReset(user, passwordHash) {
  user.passwordHash = passwordHash;
  user.passwordVersion = (user.passwordVersion || 0) + 1;
  delete user.passwordResetRequest;
}

export async function resetUserPassword(id, newPassword, actorId) {
  return withUsers(async (users) => {
    const idx = users.findIndex((u) => u.id === id);
    if (idx < 0) return { error: "用户不存在" };
    if (actorId !== undefined && !canManageAccount(users.find(u => u.id === actorId), users[idx])) {
      return { error: "不能操作该账号", status: 403 };
    }
    if (users[idx].role === "admin") return { error: "不能重置管理员密码" };
    if (users[idx].status !== "active") return { error: "该账号尚未激活，请联系管理员" };
    if (!newPassword) return { error: "请输入新密码" };
    if (newPassword.length < 6) return { error: "密码至少 6 位" };
    if (!/[a-zA-Z]/.test(newPassword) || !/\d/.test(newPassword)) {
      return { error: "密码必须同时包含字母和数字" };
    }
    applyPasswordReset(users[idx], await hashPassword(newPassword));
    return { ok: true, reset: true };
  });
}

export async function setUserPermission(id, permission, enabled) {
  if ((!ALL_PERMISSIONS.includes(permission) && !SAMPLE_PERMISSIONS.includes(permission)) || permission === "admin") return { error: "无效的权限" };
  return withUsers(async (users) => {
    const idx = users.findIndex((u) => u.id === id);
    if (idx < 0) return { error: "用户不存在" };
    if (users[idx].role === "admin") return { error: "不能修改管理员权限" };
    if (users[idx].access) return { error: "请使用新版权限配置" };
    if (!users[idx].permissions) users[idx].permissions = [...DEFAULT_PERMISSIONS];
    if (enabled) {
      if (!users[idx].permissions.includes(permission)) users[idx].permissions.push(permission);
    } else {
      users[idx].permissions = users[idx].permissions.filter((p) => p !== permission);
    }
    return { ok: true, permissions: users[idx].permissions };
  });
}

/** Only active remembered sessions can renew their token. */
function sessionDeadline(payload) {
  const start = payload.sessionStartedAt ?? payload.iat;
  if (!Number.isFinite(start) || (payload.exp !== undefined && !Number.isFinite(payload.exp))) return NaN;
  return Math.min(payload.exp ?? Infinity, start + SESSION_DURATION_SECONDS, payload.sessionExpiresAt ?? Infinity);
}

export function refreshToken(oldToken) {
  try {
    const payload = jwt.verify(oldToken, JWT_SECRET);
    if (payload.rememberLogin !== true) return { error: "登录状态已失效，请重新登录" };
    if (!isTokenSessionValid(payload)) return { error: "登录状态已失效，请重新登录" };
    const user = readUsersUnsafe().find((item) => item.id === payload.id);
    if (!user || user.status !== "active" || (user.passwordVersion || 0) !== (payload.passwordVersion || 0)) {
      return { error: "登录状态已失效，请重新登录" };
    }
    const newToken = issueToken(user, true, payload.sessionStartedAt ?? payload.iat, sessionDeadline(payload));
    return { token: newToken };
  } catch {
    return { error: "登录状态已失效，请重新登录" };
  }
}

export { JWT_SECRET };

export function permissionSnapshot(departments) {
  const users = readUsersUnsafe({strict:true});
  return accessState(users,users.groups,departments?.(users));
}

export function editPermissions(actorId, {edit,revision}, save, departments) {
  return userMutex.run(() => {
    const users = readUsersUnsafe({strict:true});
    let impact;
    try {
      impact = changeAccess(users,users.groups,actorId,edit,revision,departments?.(users));
    } catch (error) {
      return {error:error.message};
    }
    if (save) writeUsersUnsafe(users);
    return {impact};
  });
}
