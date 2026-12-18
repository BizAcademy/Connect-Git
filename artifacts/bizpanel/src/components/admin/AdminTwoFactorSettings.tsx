import { useCallback, useEffect, useState } from "react";
import { ShieldCheck, ShieldAlert, Copy, Loader2 } from "lucide-react";
import { authedFetch } from "@/lib/authFetch";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "@/lib/toast";

type Status = {
  available: boolean;
  enabled: boolean;
  enabled_at?: string | null;
  recovery_codes_left?: number;
  key_configured: boolean;
  required?: boolean;
};

type Setup = { secret: string; qr_data_url: string };

async function call(path: string, body?: unknown) {
  const response = await authedFetch(path, body === undefined
    ? { cache: "no-store" }
    : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Opération impossible");
  return data;
}

/**
 * Double authentification du compte admin connecté : activation par QR code,
 * codes de secours à usage unique, désactivation. Après l'activation, la
 * connexion admin demande le code à 6 chiffres de l'application.
 */
export function AdminTwoFactorSettings() {
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState("");
  const [setup, setSetup] = useState<Setup | null>(null);
  const [code, setCode] = useState("");
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [manageMode, setManageMode] = useState<"none" | "disable" | "regenerate">("none");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { setStatus(await call("/api/admin/2fa/status")); setError(""); }
    catch (err) { setError((err as Error).message); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    try { await action(); } catch (err) { toast.error((err as Error).message); } finally { setBusy(false); }
  };

  const startSetup = () => run(async () => {
    setRecoveryCodes(null);
    setSetup(await call("/api/admin/2fa/setup", {}));
    setCode("");
  });

  const confirmSetup = () => run(async () => {
    const data = await call("/api/admin/2fa/enable", { code: code.trim() });
    setSetup(null); setCode(""); setRecoveryCodes(data.recovery_codes);
    toast.success("Double authentification activée.");
    await load();
  });

  const submitManage = () => run(async () => {
    const trimmed = code.trim();
    const body = /^\d{6}$/.test(trimmed) ? { code: trimmed } : { recovery_code: trimmed };
    if (manageMode === "disable") {
      await call("/api/admin/2fa/disable", body);
      toast.success("Double authentification désactivée.");
    } else {
      const data = await call("/api/admin/2fa/recovery-codes", body);
      setRecoveryCodes(data.recovery_codes);
      toast.success("Nouveaux codes de secours créés. Les anciens ne marchent plus.");
    }
    setManageMode("none"); setCode("");
    await load();
  });

  const copyCodes = async () => {
    if (!recoveryCodes) return;
    try { await navigator.clipboard.writeText(recoveryCodes.join("\n")); toast.success("Codes copiés."); }
    catch { toast.error("Copie impossible : recopiez les codes à la main."); }
  };

  if (error) {
    return <section className="rounded-lg border bg-card p-4 space-y-2">
      <h3 className="font-semibold">Double authentification</h3>
      <p className="text-sm text-destructive">{error}</p>
      <Button variant="outline" onClick={load}>Réessayer</Button>
    </section>;
  }
  if (!status) {
    return <section className="rounded-lg border bg-card p-4 flex items-center gap-2 text-sm text-muted-foreground">
      <Loader2 size={16} className="animate-spin" /> Chargement de la double authentification…
    </section>;
  }

  return <section className="rounded-lg border bg-card p-4 space-y-4">
    <div className="flex items-start gap-3">
      {status.enabled
        ? <ShieldCheck className="text-green-600 shrink-0" size={22} />
        : <ShieldAlert className="text-orange-500 shrink-0" size={22} />}
      <div className="space-y-1">
        <h3 className="font-semibold">Double authentification du compte admin</h3>
        <p className="text-sm text-muted-foreground">
          {status.enabled
            ? `Active. La connexion admin demande le code de votre application. Codes de secours restants : ${status.recovery_codes_left ?? 0}.`
            : "Inactive. Avec elle, un mot de passe volé ne suffit plus pour entrer dans le panneau admin."}
        </p>
        {status.required && <p className="text-sm font-medium">Obligatoire pour tous les comptes admin (ADMIN_2FA_REQUIRED=1).</p>}
      </div>
    </div>

    {!status.available && <p className="text-sm text-destructive">Lancez d'abord la migration 017 sur le serveur.</p>}
    {status.available && !status.key_configured && !status.enabled &&
      <p className="text-sm text-destructive">Ajoutez la variable TOTP_ENCRYPTION_KEY (ou SESSION_SECRET) dans les réglages Node.js, puis redémarrez.</p>}

    {recoveryCodes && <div className="rounded-md border border-orange-300 bg-orange-50 p-3 space-y-2">
      <p className="text-sm font-semibold">Vos codes de secours : notez-les maintenant, ils ne seront plus affichés.</p>
      <p className="text-xs text-muted-foreground">Chaque code sert une seule fois, si votre téléphone est perdu ou indisponible. Rangez-les hors de ce téléphone.</p>
      <ul className="grid grid-cols-2 gap-1 font-mono text-sm">{recoveryCodes.map(c => <li key={c}>{c}</li>)}</ul>
      <div className="flex gap-2">
        <Button variant="outline" size="sm" onClick={copyCodes}><Copy size={14} className="mr-1" />Copier</Button>
        <Button size="sm" onClick={() => setRecoveryCodes(null)}>Je les ai notés</Button>
      </div>
    </div>}

    {status.available && !status.enabled && !setup &&
      <Button onClick={startSetup} disabled={busy || !status.key_configured}>
        {busy && <Loader2 size={14} className="mr-1 animate-spin" />}Activer la double authentification
      </Button>}

    {setup && <div className="space-y-3">
      <ol className="list-decimal pl-5 text-sm space-y-1">
        <li>Ouvrez Google Authenticator, Microsoft Authenticator ou une application équivalente sur votre téléphone.</li>
        <li>Ajoutez un compte en scannant ce QR code.</li>
        <li>Entrez le code à 6 chiffres affiché par l'application.</li>
      </ol>
      <img src={setup.qr_data_url} alt="QR code à scanner avec l'application d'authentification" width={200} height={200} className="rounded border bg-white p-1" />
      <p className="text-xs text-muted-foreground">Impossible de scanner ? Saisissez cette clé dans l'application : <span className="font-mono select-all">{setup.secret}</span></p>
      <div className="flex flex-wrap items-center gap-2">
        <Input aria-label="Code à 6 chiffres" value={code} onChange={e => setCode(e.target.value.replace(/[^\d]/g, "").slice(0, 6))}
          inputMode="numeric" autoComplete="one-time-code" placeholder="123456" className="w-32 tracking-widest text-center" />
        <Button onClick={confirmSetup} disabled={busy || code.length !== 6}>Confirmer</Button>
        <Button variant="ghost" onClick={() => { setSetup(null); setCode(""); }} disabled={busy}>Annuler</Button>
      </div>
    </div>}

    {status.enabled && manageMode === "none" && <div className="flex flex-wrap gap-2">
      <Button variant="outline" onClick={() => { setManageMode("regenerate"); setCode(""); }}>Nouveaux codes de secours</Button>
      {!status.required && <Button variant="outline" onClick={() => { setManageMode("disable"); setCode(""); }}>Désactiver</Button>}
    </div>}

    {status.enabled && manageMode !== "none" && <div className="space-y-2">
      <p className="text-sm">{manageMode === "disable"
        ? "Pour désactiver, entrez le code actuel de l'application (ou un code de secours)."
        : "Pour créer de nouveaux codes de secours, entrez le code actuel de l'application (ou un code de secours)."}</p>
      <div className="flex flex-wrap items-center gap-2">
        <Input aria-label="Code de vérification" value={code} onChange={e => setCode(e.target.value.toUpperCase().slice(0, 11))}
          autoComplete="one-time-code" placeholder="123456" className="w-40 tracking-widest text-center" />
        <Button variant={manageMode === "disable" ? "destructive" : "default"} onClick={submitManage} disabled={busy || code.trim().length < 6}>
          {manageMode === "disable" ? "Désactiver" : "Créer les codes"}
        </Button>
        <Button variant="ghost" onClick={() => { setManageMode("none"); setCode(""); }} disabled={busy}>Annuler</Button>
      </div>
    </div>}
  </section>;
}
