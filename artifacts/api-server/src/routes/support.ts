import { Router, type IRouter } from "express";
import { logger } from "../lib/logger";
import { requireUser, requireAdmin, type AuthedRequest } from "../lib/auth";
import { getMysqlPool } from "../lib/mysql";
import type { RowDataPacket } from "mysql2/promise";
import {
  readThread,
  appendMessage,
  listThreads,
  saveImageDataUrl,
  uploadPath,
  isOwnedBy,
  markSeen,
  countUnreadForUser,
  SupportError,
} from "../lib/support";
import { promises as fs } from "node:fs";
import path from "node:path";

const router: IRouter = Router();

// Sécurité (audit 2026-12, F2) : une erreur imprévue n'envoie jamais son
// message technique au navigateur ; le détail reste dans les logs.
const INTERNAL_ERROR = "Erreur interne. Réessayez plus tard.";

// In-memory rate limiter for POST /support/messages
// Allows at most RATE_LIMIT_MAX messages per user within RATE_LIMIT_WINDOW_MS
const RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000; // 1 hour
const RATE_LIMIT_MAX = 30; // messages per window per user

interface RateEntry { count: number; windowStart: number }
const rateLimitMap = new Map<string, RateEntry>();

function checkRateLimit(userId: string): boolean {
  const now = Date.now();
  const entry = rateLimitMap.get(userId);
  if (!entry || now - entry.windowStart >= RATE_LIMIT_WINDOW_MS) {
    rateLimitMap.set(userId, { count: 1, windowStart: now });
    return true;
  }
  if (entry.count >= RATE_LIMIT_MAX) return false;
  entry.count += 1;
  return true;
}

// User: get my conversation
router.get("/support/messages", requireUser, async (req: AuthedRequest, res) => {
  try {
    const msgs = await readThread(req.userId!);
    res.json({ messages: msgs, ttl_days: 7 });
  } catch (err) {
    logger.error({ err }, "support read error");
    res.status(500).json({ error: INTERNAL_ERROR });
  }
});

// User: count unread admin messages (for sidebar badge)
router.get("/support/unread", requireUser, async (req: AuthedRequest, res) => {
  try {
    const count = await countUnreadForUser(req.userId!);
    res.json({ count });
  } catch (err) {
    logger.error({ err }, "support unread error");
    res.status(500).json({ error: INTERNAL_ERROR });
  }
});

// User: mark conversation as read
router.post("/support/mark-read", requireUser, async (req: AuthedRequest, res) => {
  try {
    await markSeen(req.userId!, "user");
    res.json({ ok: true });
  } catch (err) {
    logger.error({ err }, "support mark-read error");
    res.status(500).json({ error: INTERNAL_ERROR });
  }
});

// User: send a message (with optional inline image)
router.post("/support/messages", requireUser, async (req: AuthedRequest, res) => {
  try {
    if (!checkRateLimit(req.userId!)) {
      return res.status(429).json({ error: "Trop de messages. Réessayez dans une heure." });
    }
    const text: string = String(req.body?.text || "").slice(0, 4000).trim();
    const imageDataUrl: string | undefined = req.body?.image;
    if (!text && !imageDataUrl) {
      return res.status(400).json({ error: "Message vide" });
    }
    let image_filename: string | undefined;
    if (imageDataUrl) {
      image_filename = await saveImageDataUrl(req.userId!, imageDataUrl);
    }
    const msg = await appendMessage(req.userId!, {
      sender: "user",
      sender_user_id: req.userId!,
      text,
      ...(image_filename ? { image_filename } : {}),
    });
    return res.json({ message: msg });
  } catch (err) {
    logger.error({ err }, "support send error");
    const status = err instanceof SupportError ? err.statusCode : 500;
    return res.status(status).json({ error: status === 500 ? INTERNAL_ERROR : (err as Error).message });
  }
});

// User or Admin: serve image (admin can fetch any; user only their own)
router.get("/support/uploads/:filename", requireUser, async (req: AuthedRequest, res) => {
  const fname = String(req.params["filename"] || "");
  const fp = uploadPath(fname);
  if (!fp) return res.status(400).end();

  // If not owned by the user, check admin
  if (!(await isOwnedBy(fname, req.userId!))) {
    // Admin check inline (mirrors requireAdmin)
    try {
      const [roles] = await getMysqlPool().execute<(RowDataPacket & { role: string })[]>(
        "SELECT role FROM user_roles WHERE user_id = ? AND role = 'admin' LIMIT 1",
        [String(req.userId)],
      );
      if (!roles[0]) return res.status(403).end();
    } catch {
      return res.status(403).end();
    }
  }

  // Files are application-managed and ownership is checked above.
  try {
    await fs.access(fp);
    const ext = path.extname(fp).slice(1).toLowerCase();
    const ct = ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : ext === "gif" ? "image/gif" : "image/jpeg";
    res.setHeader("Content-Type", ct);
    res.setHeader("Cache-Control", "private, max-age=3600");
    return res.sendFile(fp);
  } catch {
    return res.status(404).end();
  }
});

// Admin: list all threads
router.get("/admin/support/threads", requireUser, requireAdmin, async (_req, res) => {
  try {
    res.json({ threads: await listThreads() });
  } catch (err) {
    logger.error({ err }, "support threads error");
    res.status(500).json({ error: INTERNAL_ERROR });
  }
});

// Admin: mark a thread as read
router.post("/admin/support/mark-read", requireUser, requireAdmin, async (req, res) => {
  try {
    const userId = String(req.body?.user_id || "");
    if (!userId) return res.status(400).json({ error: "user_id requis" });
    await markSeen(userId, "admin");
    return res.json({ ok: true });
  } catch (err) {
    logger.error({ err }, "support admin mark-read error");
    return res.status(500).json({ error: INTERNAL_ERROR });
  }
});

// Admin: get a specific user's thread
router.get("/admin/support/messages", requireUser, requireAdmin, async (req, res) => {
  try {
    const userId = String(req.query["user_id"] || "");
    if (!userId) return res.status(400).json({ error: "user_id requis" });
    const msgs = await readThread(userId);
    return res.json({ messages: msgs, ttl_days: 7 });
  } catch (err) {
    logger.error({ err }, "support admin read error");
    return res.status(500).json({ error: INTERNAL_ERROR });
  }
});

// Admin: reply to a user
router.post("/admin/support/reply", requireUser, requireAdmin, async (req: AuthedRequest, res) => {
  try {
    const userId = String(req.body?.user_id || "");
    const text: string = String(req.body?.text || "").slice(0, 4000).trim();
    const imageDataUrl: string | undefined = req.body?.image;
    if (!userId) return res.status(400).json({ error: "user_id requis" });
    if (!text && !imageDataUrl) return res.status(400).json({ error: "Réponse vide" });

    let image_filename: string | undefined;
    if (imageDataUrl) {
      image_filename = await saveImageDataUrl(userId, imageDataUrl);
    }
    const msg = await appendMessage(userId, {
      sender: "admin",
      sender_user_id: req.userId!,
      text,
      ...(image_filename ? { image_filename } : {}),
    });
    return res.json({ message: msg });
  } catch (err) {
    logger.error({ err }, "support reply error");
    const status = err instanceof SupportError ? err.statusCode : 500;
    return res.status(status).json({ error: status === 500 ? INTERNAL_ERROR : (err as Error).message });
  }
});

export default router;
