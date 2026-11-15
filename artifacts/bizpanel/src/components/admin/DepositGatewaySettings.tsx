import { useCallback, useEffect, useState } from "react";
import { authedFetch } from "@/lib/authFetch";
import { Button } from "@/components/ui/button";
import { toast } from "@/lib/toast";

export function DepositGatewaySettings() {
  const [gateway, setGateway] = useState("");
  const [saved, setSaved] = useState("");
  const [configured, setConfigured] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try {
      const response = await authedFetch("/api/admin/deposit-gateway", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Lecture impossible");
      setGateway(data.gateway); setSaved(data.gateway); setConfigured(data.bizconnectpay_configured === true); setError("");
    } catch { setError("Impossible de lire l’agrégateur actif. Réessayez avant de modifier ce réglage."); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  const save = async () => {
    setBusy(true);
    try {
      const response = await authedFetch("/api/admin/deposit-gateway", {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ gateway }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Enregistrement impossible");
      setSaved(data.gateway); toast.success("Agrégateur des nouveaux dépôts enregistré.");
    } catch (err) { toast.error((err as Error).message); }
    finally { setBusy(false); }
  };
  return <section className="rounded-lg border bg-card p-4 space-y-3">
    <h3 className="font-semibold">Agrégateur des dépôts</h3>
    <p className="text-sm text-muted-foreground">Ce réglage s’applique uniquement aux nouveaux dépôts Mobile Money et carte.
      Les dépôts en cours conservent leur agrégateur. Les dépôts crypto et les retraits restent inchangés.</p>
    {error ? <div className="text-sm text-destructive">{error} <Button variant="outline" onClick={load}>Réessayer</Button></div> : <>
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-sm space-y-1">Plateforme active
          <select aria-label="Agrégateur des dépôts" value={gateway} disabled={busy || !saved}
            onChange={e => setGateway(e.target.value)} className="block rounded-md border bg-background px-3 py-2 min-w-52">
            {!gateway && <option value="">Chargement…</option>}
            <option value="afribapay">AfribaPAY</option>
            <option value="bizconnectpay">BizConnectPay</option>
          </select>
        </label>
        <Button onClick={save} disabled={busy || !saved || gateway === saved || (gateway === "bizconnectpay" && !configured)}>
          {busy ? "Enregistrement…" : "Enregistrer l’agrégateur"}
        </Button>
      </div>
      {!configured && <p className="text-xs text-amber-700">BizConnectPay : configurez d’abord les identifiants et le secret webhook sur le serveur.</p>}
    </>}
    <p className="text-xs text-muted-foreground">Webhook BizConnectPay : votre domaine HTTPS suivi de <code>/api/payments/bizconnectpay/webhook</code>.</p>
  </section>;
}
