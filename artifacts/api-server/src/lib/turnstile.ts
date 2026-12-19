import type { NextFunction, Request, Response } from "express";
import { logger } from "./logger";

/**
 * Sécurité (audit 2026-12) : Cloudflare Turnstile, la case « Vérifiez que vous
 * êtes humain » sur la connexion, l'inscription et « Mot de passe oublié ».
 *
 * Actif seulement quand TURNSTILE_SITE_KEY et TURNSTILE_SECRET_KEY sont tous
 * les deux définis : sans la clé publique, le navigateur ne pourrait pas
 * obtenir de jeton et plus personne ne pourrait se connecter.
 * Chaque jeton ne sert qu'une fois : le navigateur en redemande un après
 * chaque envoi de formulaire.
 */
const VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const DEFAULT_HOSTNAMES = ["buzzbooster.site", "www.buzzbooster.site"];

export function turnstileSiteKey(env: NodeJS.ProcessEnv = process.env): string | null {
  const site = env["TURNSTILE_SITE_KEY"]?.trim();
  const secret = env["TURNSTILE_SECRET_KEY"]?.trim();
  return site && secret ? site : null;
}

export function turnstileHostnames(env: NodeJS.ProcessEnv = process.env): string[] {
  const custom = env["TURNSTILE_HOSTNAMES"]?.split(",").map((host) => host.trim().toLowerCase()).filter(Boolean);
  return custom?.length ? custom : DEFAULT_HOSTNAMES;
}

export type TurnstileResult = { ok: true } | { ok: false; reason: "missing" | "rejected" | "hostname" | "unavailable" };

export async function verifyTurnstile(
  token: unknown,
  remoteIp: string | undefined,
  env: NodeJS.ProcessEnv = process.env,
  fetcher: typeof fetch = fetch,
): Promise<TurnstileResult> {
  if (!turnstileSiteKey(env)) return { ok: true };
  if (typeof token !== "string" || !token || token.length > 2048) return { ok: false, reason: "missing" };
  const body = new URLSearchParams({ secret: env["TURNSTILE_SECRET_KEY"]!.trim(), response: token });
  if (remoteIp) body.set("remoteip", remoteIp);
  try {
    const response = await fetcher(VERIFY_URL, { method: "POST", body, signal: AbortSignal.timeout(8000) });
    const data = (await response.json()) as { success?: boolean; hostname?: string; "error-codes"?: string[] };
    if (data.success !== true) {
      logger.info({ errors: data["error-codes"] }, "turnstile token rejected");
      return { ok: false, reason: "rejected" };
    }
    if (data.hostname && !turnstileHostnames(env).includes(data.hostname.toLowerCase())) {
      logger.warn({ hostname: data.hostname }, "turnstile token issued for another hostname");
      return { ok: false, reason: "hostname" };
    }
    return { ok: true };
  } catch (err) {
    logger.error({ err: (err as Error).name }, "turnstile verification unavailable");
    return { ok: false, reason: "unavailable" };
  }
}

/** Middleware : exige un jeton Turnstile valide dans req.body.turnstile_token. */
export function requireTurnstile(req: Request, res: Response, next: NextFunction): void {
  verifyTurnstile(req.body?.turnstile_token, req.ip).then((result) => {
    if (req.body && typeof req.body === "object") delete req.body.turnstile_token;
    if (result.ok) return next();
    if (result.reason === "unavailable") {
      res.status(503).json({ code: "TURNSTILE_UNAVAILABLE", error: "Vérification anti-robot indisponible. Réessayez dans un instant." });
      return;
    }
    res.status(403).json({ code: "TURNSTILE_FAILED", error: "Vérification anti-robot échouée. Cochez la case puis réessayez." });
  }, next);
}
