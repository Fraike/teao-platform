import { createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";

const validMs = 5 * 60 * 1000;
const resendMs = 60 * 1000;

export function createAuthVerification({ now = Date.now, send, identify }) {
  const entries = new Map();
  const secret = randomBytes(32);
  const digest = (key, code) => createHmac("sha256", secret).update(key).update("\0").update(code).digest();

  function consume(purpose, identity, code, target) {
    const key = `${purpose}:${identity}`;
    const entry = entries.get(key);
    if (!entry?.ready || now() >= entry.expiresAt || entry.attempts >= 5) return false;
    if (!target || target.revision !== entry.target.revision) {
      entry.ready = false;
      return false;
    }
    if (!timingSafeEqual(entry.hash, digest(key, code))) {
      entry.attempts++;
      return false;
    }
    entry.ready = false;
    return true;
  }

  return {
    consume,

    verifyRecovery(identity, code) {
      const target = identify("recover", identity);
      if (!consume("recover", identity, code, target)) return;
      const key = `recover:${identity}`;
      const entry = entries.get(key);
      const token = randomBytes(32).toString("hex");
      entry.resetHash = digest(key, token);
      entry.expiresAt = now() + validMs;
      return token;
    },

    consumeReset(purpose, identity, token, target) {
      const key = `${purpose}:${identity}`;
      const entry = entries.get(key);
      if (!entry?.resetHash || now() >= entry.expiresAt) return false;
      if (!timingSafeEqual(entry.resetHash, digest(key, token))) return false;
      delete entry.resetHash;
      return target?.revision === entry.target.revision;
    },

    async issue(purpose, identity) {
      const at = now();
      for (const [key, entry] of entries) {
        if (entry.expiresAt <= at) entries.delete(key);
      }
      const key = `${purpose}:${identity}`;
      const previous = entries.get(key);
      if (previous && at < previous.resendAt) {
        return { status: "cooldown", resendAfterSeconds: Math.ceil((previous.resendAt - at) / 1000) };
      }
      const entry = { expiresAt: at + validMs, resendAt: at + resendMs, attempts: 0, ready: false };
      entries.set(key, entry);
      try {
        const target = identify(purpose, identity);
        if (!target) return { status: "failed", resendAfterSeconds: resendMs / 1000 };
        let code;
        do {
          code = String(randomInt(1_000_000)).padStart(6, "0");
          entry.hash = digest(key, code);
        } while (previous?.hash && timingSafeEqual(previous.hash, entry.hash));
        const action = purpose === "register" ? "注册" : "重置密码";
        await send(target.wecomUserid, `TEAO 平台${action}验证码：${code}。5 分钟内有效，请勿转发。`, {
          shouldSend: () => entries.get(key) === entry && now() < entry.expiresAt,
        });
        const sentAt = now();
        if (entries.get(key) !== entry || sentAt >= entry.expiresAt) {
          return { status: "failed", resendAfterSeconds: 0 };
        }
        entry.target = target;
        entry.ready = true;
        entry.resendAt = sentAt + resendMs;
        entry.expiresAt = sentAt + validMs;
        return { status: "sent", resendAfterSeconds: resendMs / 1000 };
      } catch {
        return { status: "failed", resendAfterSeconds: Math.max(0, Math.ceil((entry.resendAt - now()) / 1000)) };
      }
    },
  };
}
