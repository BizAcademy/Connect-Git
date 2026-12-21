import { useEffect, useState, useRef, useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import { getAuthHeaders, authedFetch } from "@/lib/authFetch";
import { invalidateSiteContentCache } from "@/hooks/useSiteContent";
import { toast } from "@/lib/toast";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { LogoLoader } from "@/components/ui/LogoLoader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AdminSabitoSettings } from "@/components/admin/AdminSabitoSettings";
import { DepositGatewaySettings } from "@/components/admin/DepositGatewaySettings";
import { AdminTwoFactorSettings } from "@/components/admin/AdminTwoFactorSettings";
import {
  Users, ShoppingCart, CreditCard, Settings, Layers, Mail,
  FileText, LogOut, Shield, Edit2, Save, X, ToggleLeft, ToggleRight, Megaphone,
  Plus, Trash2, RefreshCw, Image, Type, Link, CheckCircle2, Search, RotateCcw, ChevronDown, Loader2,
} from "lucide-react";
import {
  fetchAdminSmmPricing,
  updateAdminSmmPricing,
  resetAdminSmmPricing,
  rescaleAdminSmmPricing,
  fetchAdminSmmBalance,
  fetchAdminEarnings,
  backfillAdminEarnings,
  fetchAdminProviders,
  updateAdminProvider,
  providerAdminName,
  type SmmService,
  type SmmProviderBalance,
  type AdminEarnings,
  type AdminProviderConfig,
} from "@/lib/smm";
import { syncOrdersStatus } from "@/lib/orderSync";
import { adminForceOrderRefund } from "@/lib/smm";
import { formatPaymentMethod } from "@/lib/paymentMethod";
import { InvoiceModal, type InvoiceData } from "@/components/dashboard/InvoiceModal";
import AdminAfribapay from "@/components/AdminAfribapay";
import { Wallet, AlertTriangle, TrendingUp, Calendar, CalendarDays, CalendarRange, CalendarSearch, ArrowDownCircle, ArrowUpCircle, Receipt, Headphones, Send, Image as ImageIcon, LayoutDashboard, Gift, Filter, Ticket as TicketIcon, XCircle } from "lucide-react";
import { Textarea } from "@/components/ui/textarea";
import {
  fetchAdminTickets,
  fetchAdminTicketsUnread,
  adminRespondTicket,
  adminCloseTicket,
  adminCancelOrder,
  type Ticket as SupportTicket,
  type TicketActionType,
} from "@/lib/tickets";
import {
  fetchAdminDeposits,
  adminSetDepositStatus,
  adminCreditBonus,
  type AdminDeposit,
  type AdminDepositsResponse,
} from "@/lib/deposits";
import {
  fetchAdminThreads,
  fetchAdminThread,
  sendAdminReply,
  fileToCompressedDataUrl,
  markAdminRead,
  type SupportMessage,
  type ThreadSummary,
} from "@/lib/support";
import { SupportImage } from "@/components/SupportImage";
import { EmailAvailabilityTicker } from "@/components/EmailAvailabilityBanner";
import {
  ADMIN_EMAIL_BANNER_QUERY_KEY,
  EMAIL_BANNER_QUERY_KEY,
  fetchAdminEmailBanner,
  saveAdminEmailBanner,
  type EmailBannerSettings,
} from "@/lib/emailBanner";
import {
  AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip as RechartsTooltip,
  ResponsiveContainer, Legend,
} from "recharts";

const fmt = (n: number) => `${Math.round(n).toLocaleString()} FCFA`;

type AdvertisementForm = {
  active: boolean;
  title: string;
  segments: Array<{ text: string; color: string }>;
  media: string;
  mediaType: "" | "image" | "video";
  contactLabel: string;
  contactUrl: string;
};

const EMPTY_ADVERTISEMENT: AdvertisementForm = {
  active: false, title: "", segments: [{ text: "", color: "#374151" }],
  media: "", mediaType: "", contactLabel: "", contactUrl: "",
};

const AdminAdvertisement = () => {
  const [form, setForm] = useState<AdvertisementForm>(EMPTY_ADVERTISEMENT);
  const [selectedMedia, setSelectedMedia] = useState<File | null>(null);
  const [mediaPreview, setMediaPreview] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    adminApiFetch("/api/admin/advertisement")
      .then(({ advertisement }) => setForm({
        ...EMPTY_ADVERTISEMENT, ...advertisement,
        segments: advertisement?.segments?.length ? advertisement.segments : EMPTY_ADVERTISEMENT.segments,
      }))
      .catch(err => toast.error(err.message))
      .finally(() => setLoading(false));
  }, []);

  const save = async () => {
    setSaving(true);
    try {
      let media = form.media;
      let mediaType = form.mediaType;
      if (selectedMedia) {
        const upload = new FormData();
        upload.append("media", selectedMedia);
        const uploaded = await adminApiFetch("/api/admin/advertisement/media", { method: "POST", body: upload });
        media = uploaded.media;
        mediaType = uploaded.mediaType;
      }
      const result = await adminApiFetch("/api/admin/advertisement", {
        method: "PUT",
        body: JSON.stringify({ ...form, media, mediaType }),
      });
      setForm({ ...form, ...result.advertisement, segments: result.advertisement.segments.length ? result.advertisement.segments : [{ text: "", color: "#374151" }] });
      setSelectedMedia(null);
      if (mediaPreview) URL.revokeObjectURL(mediaPreview);
      setMediaPreview("");
      toast.success(form.active ? "Annonce publiée" : "Annonce enregistrée et désactivée");
    } catch (err) { toast.error((err as Error).message); }
    finally { setSaving(false); }
  };

  const chooseMedia = (file?: File) => {
    if (!file) return;
    if (mediaPreview) URL.revokeObjectURL(mediaPreview);
    setSelectedMedia(file);
    setMediaPreview(URL.createObjectURL(file));
    setForm(current => ({ ...current, mediaType: file.type.startsWith("video/") ? "video" : "image" }));
  };

  if (loading) return <LogoLoader />;
  return (
    <Card>
      <CardHeader><CardTitle className="flex items-center gap-2"><Megaphone size={18} />Annonce du dashboard</CardTitle></CardHeader>
      <CardContent className="space-y-5">
        <div className="flex items-center justify-between rounded-xl border p-4">
          <div><p className="font-semibold">Publication</p><p className="text-xs text-muted-foreground">Affiche l'annonce à chaque ouverture du dashboard.</p></div>
          <button type="button" onClick={() => setForm({ ...form, active: !form.active })}>
            {form.active ? <ToggleRight size={36} className="text-green-600" /> : <ToggleLeft size={36} className="text-muted-foreground" />}
          </button>
        </div>
        <div><Label>Titre en gras (facultatif)</Label><Input className="mt-1" maxLength={255} value={form.title} onChange={e => setForm({ ...form, title: e.target.value })} placeholder="Promotion exceptionnelle" /></div>
        <div className="space-y-2">
          <div className="flex items-center justify-between"><Label>Texte coloré (facultatif)</Label><Button type="button" size="sm" variant="outline" onClick={() => setForm({ ...form, segments: [...form.segments, { text: "", color: "#f97316" }] })} disabled={form.segments.length >= 20}><Plus size={14} className="mr-1" />Portion</Button></div>
          {form.segments.map((segment, index) => (
            <div key={index} className="flex items-start gap-2">
              <input type="color" value={segment.color} onChange={e => setForm({ ...form, segments: form.segments.map((s, i) => i === index ? { ...s, color: e.target.value } : s) })} className="mt-1 h-10 w-12 rounded border p-1" aria-label={`Couleur de la portion ${index + 1}`} />
              <Textarea value={segment.text} maxLength={1000} onChange={e => setForm({ ...form, segments: form.segments.map((s, i) => i === index ? { ...s, text: e.target.value } : s) })} placeholder={`Portion de texte ${index + 1}`} className="min-h-10" />
              <Button type="button" size="icon" variant="ghost" onClick={() => setForm({ ...form, segments: form.segments.filter((_, i) => i !== index) })} aria-label="Supprimer la portion"><Trash2 size={15} /></Button>
            </div>
          ))}
        </div>
        <div className="space-y-2">
          <Label>Image ou vidéo (facultative, 30 Mo maximum)</Label>
          <Input type="file" accept="image/png,image/jpeg,image/webp,video/mp4,video/webm,video/quicktime" onChange={e => chooseMedia(e.target.files?.[0])} />
          {(mediaPreview || form.media) && (
            <div className="relative">
              {form.mediaType === "video"
                ? <video src={mediaPreview || form.media} controls className="max-h-80 w-full rounded-xl border bg-black object-contain" />
                : <img src={mediaPreview || form.media} alt="Aperçu" className="max-h-64 w-full rounded-xl border object-contain" />}
              <Button type="button" size="sm" variant="destructive" className="absolute right-2 top-2" onClick={() => {
                if (mediaPreview) URL.revokeObjectURL(mediaPreview);
                setSelectedMedia(null);
                setMediaPreview("");
                setForm({ ...form, media: "", mediaType: "" });
              }}>Retirer</Button>
            </div>
          )}
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div><Label>Texte du contact (facultatif)</Label><Input className="mt-1" maxLength={120} value={form.contactLabel} onChange={e => setForm({ ...form, contactLabel: e.target.value })} placeholder="Nous contacter sur WhatsApp" /></div>
          <div><Label>Lien / téléphone du contact (facultatif)</Label><Input className="mt-1" maxLength={500} value={form.contactUrl} onChange={e => setForm({ ...form, contactUrl: e.target.value })} placeholder="https://… ou +237…" /></div>
        </div>
        <Button onClick={save} disabled={saving}>{saving ? <Loader2 size={15} className="mr-2 animate-spin" /> : <Save size={15} className="mr-2" />}{form.active ? "Enregistrer et publier" : "Enregistrer"}</Button>
        <p className="text-xs text-muted-foreground">Le bouton de fermeture reste verrouillé pendant 5 secondes. Le texte est rendu sans HTML afin d'empêcher toute injection XSS.</p>
      </CardContent>
    </Card>
  );
};

const AdminEmailBanner = () => {
  const queryClient = useQueryClient();
  const bannerQuery = useQuery({
    queryKey: ADMIN_EMAIL_BANNER_QUERY_KEY,
    queryFn: fetchAdminEmailBanner,
    retry: false,
  });
  const [form, setForm] = useState<EmailBannerSettings>({ active: true, message: "" });

  useEffect(() => {
    if (bannerQuery.data) setForm(bannerQuery.data);
  }, [bannerQuery.data]);

  const saveMutation = useMutation({
    mutationFn: saveAdminEmailBanner,
    onSuccess: async settings => {
      setForm(settings);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ADMIN_EMAIL_BANNER_QUERY_KEY }),
        queryClient.invalidateQueries({ queryKey: EMAIL_BANNER_QUERY_KEY }),
      ]);
      toast.success(settings.active ? "Bannière e-mail publiée" : "Bannière e-mail désactivée");
    },
    onError: error => toast.error(error.message),
  });

  if (bannerQuery.isLoading) return <LogoLoader />;
  if (bannerQuery.isError) {
    return (
      <Card>
        <CardContent className="flex items-center justify-between gap-4 py-5">
          <p className="text-sm text-destructive">Impossible de charger les paramètres de la bannière.</p>
          <Button variant="outline" onClick={() => void bannerQuery.refetch()}>Réessayer</Button>
        </CardContent>
      </Card>
    );
  }

  const previewText = form.message.trim() || "Votre message défilera ici.";
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><Mail size={18} />Bannière d’information e-mail</CardTitle>
      </CardHeader>
      <CardContent className="space-y-5">
        <p className="text-sm text-muted-foreground">
          Cette bannière défile au-dessus du site sans recouvrir les pages. Elle indique les actions qui déclenchent l’envoi d’un e-mail.
        </p>
        <div className="flex items-center justify-between gap-4 rounded-xl border p-4">
          <div>
            <p className="font-semibold">Publication</p>
            <p className="text-xs text-muted-foreground">Désactivez-la ou réactivez-la sans perdre le texte enregistré.</p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={form.active}
            aria-label={form.active ? "Désactiver la bannière e-mail" : "Activer la bannière e-mail"}
            data-testid="switch-email-banner"
            onClick={() => setForm(current => ({ ...current, active: !current.active }))}
          >
            {form.active
              ? <ToggleRight size={36} className="text-green-600" />
              : <ToggleLeft size={36} className="text-muted-foreground" />}
          </button>
        </div>
        <div className="space-y-2">
          <Label htmlFor="email-banner-message">Contenu de la bannière</Label>
          <Textarea
            id="email-banner-message"
            data-testid="input-email-banner-message"
            value={form.message}
            maxLength={500}
            rows={5}
            onChange={event => setForm(current => ({ ...current, message: event.target.value }))}
            placeholder="Indiquez après quelles actions les utilisateurs recevront un e-mail."
          />
          <p className="text-xs text-muted-foreground">{form.message.length}/500 caractères</p>
        </div>
        <div className="space-y-2">
          <Label>Aperçu</Label>
          <EmailAvailabilityTicker message={previewText} preview />
        </div>
        <Button
          onClick={() => saveMutation.mutate({ ...form, message: form.message.trim() })}
          disabled={saveMutation.isPending || (form.active && !form.message.trim())}
        >
          {saveMutation.isPending
            ? <Loader2 size={15} className="mr-2 animate-spin" />
            : <Save size={15} className="mr-2" />}
          {form.active ? "Enregistrer et publier" : "Enregistrer"}
        </Button>
        <p className="text-xs text-muted-foreground">
          Le texte reste en place si la bannière est désactivée. Les autres visiteurs verront les changements au plus tard après une minute.
        </p>
      </CardContent>
    </Card>
  );
};

const COUNTRY_CURRENCY_MAP: Record<string, { currency: string; symbol: string }> = {
  BJ: { currency: "XOF", symbol: "XOF" },
  BF: { currency: "XOF", symbol: "XOF" },
  CI: { currency: "XOF", symbol: "XOF" },
  GW: { currency: "XOF", symbol: "XOF" },
  ML: { currency: "XOF", symbol: "XOF" },
  NE: { currency: "XOF", symbol: "XOF" },
  SN: { currency: "XOF", symbol: "XOF" },
  TG: { currency: "XOF", symbol: "XOF" },
  CM: { currency: "XAF", symbol: "XAF" },
  CF: { currency: "XAF", symbol: "XAF" },
  TD: { currency: "XAF", symbol: "XAF" },
  CG: { currency: "XAF", symbol: "XAF" },
  GQ: { currency: "XAF", symbol: "XAF" },
  GA: { currency: "XAF", symbol: "XAF" },
  CD: { currency: "CDF", symbol: "CDF" },
  GN: { currency: "GNF", symbol: "GNF" },
  GM: { currency: "GMD", symbol: "GMD" },
};

const KNOWN_COUNTRIES: { code: string; name: string }[] = [
  { code: "BJ", name: "Bénin" },
  { code: "BF", name: "Burkina Faso" },
  { code: "CM", name: "Cameroun" },
  { code: "CF", name: "Centrafrique" },
  { code: "TD", name: "Tchad" },
  { code: "CG", name: "Congo-Brazzaville" },
  { code: "CD", name: "Congo RDC" },
  { code: "CI", name: "Côte d'Ivoire" },
  { code: "GQ", name: "Guinée Équatoriale" },
  { code: "GA", name: "Gabon" },
  { code: "GM", name: "Gambie" },
  { code: "GN", name: "Guinée Conakry" },
  { code: "GW", name: "Guinée-Bissau" },
  { code: "ML", name: "Mali" },
  { code: "NE", name: "Niger" },
  { code: "SN", name: "Sénégal" },
  { code: "TG", name: "Togo" },
];

function getCurrencyInfo(country: string | null | undefined): { currency: string; symbol: string } | null {
  if (!country) return null;
  return COUNTRY_CURRENCY_MAP[country.toUpperCase()] ?? null;
}

/** Default conversion rates (fallback only — admin-configurable rates take precedence). */
const DEFAULT_FCFA_PER_UNIT: Record<string, number> = { CDF: 0.27, GNF: 0.0625, GMD: 6.6667 };

/**
 * Converts an internal FCFA balance to the user's local currency amount.
 * The balance is always stored in FCFA internally (= XAF = XOF 1:1 in CFA zones).
 * For non-CFA currencies (CDF, GNF, GMD) we divide by the fcfaPerUnit rate.
 */
function fromFcfaAdmin(fcfaAmount: number, country: string | null | undefined): number {
  if (!country) return fcfaAmount;
  const info = COUNTRY_CURRENCY_MAP[country.toUpperCase()];
  if (!info) return fcfaAmount;
  const rate = DEFAULT_FCFA_PER_UNIT[info.currency] ?? 1;
  if (rate === 1) return fcfaAmount;
  return Math.round(fcfaAmount / rate);
}

/** Returns true when the currency is NOT XOF or XAF (i.e. conversion to XAF is meaningful). */
function isNonCfaCurrency(currency: string): boolean {
  return currency !== "XOF" && currency !== "XAF";
}

/**
 * Format a deposit amount with its real currency.
 * For CFA currencies (XOF/XAF) the amount is already in FCFA so we display it directly.
 * For non-CFA currencies we show "X [cur] → Y FCFA" using the admin-configured rate
 * (rateOverrides) when available, falling back to the default hardcoded rate.
 * @param rateOverrides - map of country code → fcfaPerUnit from /api/admin/currencies
 */
function fmtDepositAmount(
  amount: number,
  currency: string | null | undefined,
  country: string | null | undefined,
  rateOverrides?: Record<string, number>,
): string {
  const cur = (currency || (country ? COUNTRY_CURRENCY_MAP[country?.toUpperCase() ?? ""]?.currency : null) || "").toUpperCase();
  if (cur === "USD") return `${amount.toFixed(2)} USD`;
  if (cur === "XOF" || cur === "XAF") return `${Math.round(amount).toLocaleString("fr-FR")} ${cur}`;
  if (!cur) return fmt(amount);
  const upper = country?.toUpperCase() ?? "";
  const fcfaPerUnit = (rateOverrides && upper && rateOverrides[upper] !== undefined)
    ? rateOverrides[upper]
    : DEFAULT_FCFA_PER_UNIT[cur] ?? null;
  if (fcfaPerUnit === null) return `${Math.round(amount).toLocaleString()} ${cur}`;
  const fcfa = Math.round(amount * fcfaPerUnit);
  return `${Math.round(amount).toLocaleString("fr-FR")} ${cur} → ${fcfa.toLocaleString("fr-FR")} FCFA`;
}

/**
 * Format a transaction amount with the correct local currency label.
 * - Deposits: use fmtDepositAmount (handles CDF/GNF/GMD conversions).
 * - Orders / refunds: amounts are stored in FCFA internally.
 *   - XAF zone → show "X XAF", XOF zone → show "X XOF" (1:1 with FCFA).
 *   - Non-CFA zones (CDF, GNF, GMD) → keep "X FCFA" to avoid confusion.
 */
function fmtTxAmount(
  amount: number,
  type: TxRow["type"],
  country?: string | null,
  currency?: string | null,
  rateOverrides?: Record<string, number>,
): string {
  if (currency === "USD") return `${amount.toFixed(2)} USD`;
  if (type === "deposit") {
    return fmtDepositAmount(amount, currency, country, rateOverrides);
  }
  const cur = getCurrencyInfo(country);
  if (cur && (cur.currency === "XAF" || cur.currency === "XOF")) {
    return `${Math.round(amount).toLocaleString()} ${cur.currency}`;
  }
  return fmt(amount);
}

const fmtTime = (iso: string) => {
  const d = new Date(iso);
  const today = new Date();
  return d.toDateString() === today.toDateString()
    ? d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })
    : d.toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
};

const AdminSupport = () => {
  const [threads, setThreads] = useState<ThreadSummary[]>([]);
  const [userMap, setUserMap] = useState<Record<string, { username?: string; email?: string }>>({});
  const [selected, setSelected] = useState<string | null>(null);
  const [messages, setMessages] = useState<SupportMessage[]>([]);
  const [loadingT, setLoadingT] = useState(true);
  const [loadingM, setLoadingM] = useState(false);
  const [text, setText] = useState("");
  const [imageData, setImageData] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  const loadThreads = async () => {
    setLoadingT(true);
    try {
      const t = await fetchAdminThreads();
      setThreads(t);
      // Thread summaries deliberately contain no profile fields. Resolve the
      // label from the authenticated admin users endpoint instead.
      const usersResponse = await authedFetch("/api/admin/users?limit=2000");
      if (usersResponse.ok) {
        const json = await usersResponse.json() as { users?: any[] };
        const map: Record<string, { username?: string; email?: string }> = {};
        for (const p of json.users || []) map[p.user_id] = { username: p.username, email: p.email };
        setUserMap(map);
      }
      // ⚠️ Forme fonctionnelle obligatoire : `loadThreads` est appelé via
      // setInterval qui capture une closure périmée de `selected`. Sans le
      // `prev =>`, le polling resélectionne en boucle la 1ère conversation
      // et fait dérailler les clics + envois de message.
      if (t.length) setSelected((prev) => prev ?? t[0]!.user_id);
    } catch (e: any) {
      toast.error(e.message || "Erreur");
    } finally {
      setLoadingT(false);
    }
  };

  const loadMessages = async (uid: string, silent = false) => {
    if (!silent) setLoadingM(true);
    try {
      const r = await fetchAdminThread(uid);
      setMessages(r.messages);
    } catch (e: any) {
      if (!silent) toast.error(e.message || "Erreur");
    } finally {
      if (!silent) setLoadingM(false);
    }
  };

  useEffect(() => {
    loadThreads();
    const id = setInterval(loadThreads, 15000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!selected) return;
    loadMessages(selected);
    // Mark as read whenever admin opens this thread
    markAdminRead(selected).then(() => loadThreads()).catch(() => {});
    const id = setInterval(() => loadMessages(selected, true), 8000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length]);

  const onPickFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    if (!f.type.startsWith("image/")) { toast.error("Seules les images sont acceptées"); return; }
    try {
      setImageData(await fileToCompressedDataUrl(f));
    } catch (err: any) {
      toast.error(err.message || "Image invalide");
    } finally {
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const onSend = async () => {
    if (!selected || (!text.trim() && !imageData)) return;
    setSending(true);
    try {
      const msg = await sendAdminReply(selected, text.trim(), imageData || undefined);
      setMessages((prev) => [...prev, msg]);
      setText("");
      setImageData(null);
      loadThreads();
    } catch (e: any) {
      toast.error(e.message || "Erreur");
    } finally {
      setSending(false);
    }
  };

  const userLabel = (uid: string) => {
    const u = userMap[uid];
    return u?.username || u?.email || uid.slice(0, 8);
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <p className="text-sm text-muted-foreground flex items-center gap-2">
          <Headphones size={15} /> {threads.length} conversation(s) — messages éphémères (7 jours)
        </p>
        <Button variant="outline" size="sm" onClick={loadThreads} disabled={loadingT}>
          <RefreshCw size={13} className={`mr-1 ${loadingT ? "animate-spin" : ""}`} /> Actualiser
        </Button>
      </div>

      <div className="grid grid-cols-[112px_1fr] sm:grid-cols-[180px_1fr] md:grid-cols-[260px_1fr] gap-2 md:gap-3 h-[75vh]">
        {/* Threads list */}
        <Card className="overflow-hidden flex flex-col">
          <div className="p-2 border-b text-[10px] sm:text-xs font-semibold uppercase text-muted-foreground bg-muted/40 truncate">
            Conversations
          </div>
          <div className="overflow-y-auto flex-1">
            {loadingT && threads.length === 0 ? (
              <div className="flex justify-center py-6"><Loader2 className="animate-spin opacity-50" size={20} /></div>
            ) : threads.length === 0 ? (
              <p className="text-xs text-muted-foreground text-center p-4">Aucun message pour le moment.</p>
            ) : threads.map((t) => (
              <button
                key={t.user_id}
                onClick={() => setSelected(t.user_id)}
                className={`w-full text-left p-2 sm:p-3 border-b hover:bg-muted/40 transition-colors ${
                  selected === t.user_id ? "bg-primary/5 border-l-2 border-l-primary" : ""
                }`}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <p className="text-xs sm:text-sm font-medium truncate">{userLabel(t.user_id)}</p>
                  {t.unread_for_admin > 0 && (
                    <span className="bg-red-500 text-white text-[10px] font-bold rounded-full px-1.5 py-0.5 min-w-[18px] text-center shrink-0">
                      {t.unread_for_admin}
                    </span>
                  )}
                </div>
                <p className="hidden sm:block text-xs text-muted-foreground truncate mt-0.5">
                  {t.last_message.sender === "admin" ? "Vous: " : ""}
                  {t.last_message.image_filename && !t.last_message.text ? "📷 Image" : t.last_message.text}
                </p>
                <p className="text-[10px] text-muted-foreground mt-0.5 truncate">{fmtTime(t.last_message.ts)}</p>
              </button>
            ))}
          </div>
        </Card>

        {/* Conversation */}
        <Card className="flex flex-col overflow-hidden">
          {!selected ? (
            <div className="flex-1 flex items-center justify-center text-sm text-muted-foreground">
              Sélectionnez une conversation
            </div>
          ) : (
            <>
              <div className="p-2 sm:p-3 border-b bg-muted/30 flex items-center justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <p className="text-xs sm:text-sm font-semibold truncate">{userLabel(selected)}</p>
                  <p className="text-[10px] sm:text-[11px] text-muted-foreground truncate">{userMap[selected]?.email || selected}</p>
                </div>
              </div>
              <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-muted/10">
                {loadingM ? (
                  <div className="flex justify-center py-6"><Loader2 className="animate-spin opacity-50" size={20} /></div>
                ) : messages.length === 0 ? (
                  <p className="text-center text-sm text-muted-foreground py-6">Conversation vide.</p>
                ) : messages.map((m) => {
                  const mine = m.sender === "admin"; // admin perspective
                  return (
                    <div key={m.id} className={`flex ${mine ? "justify-end" : "justify-start"}`}>
                      <div className={`max-w-[78%] rounded-2xl px-3.5 py-2 ${
                        mine ? "bg-primary text-primary-foreground rounded-br-sm" : "bg-card border rounded-bl-sm"
                      }`}>
                        {!mine && (
                          <p className="text-[10px] font-semibold uppercase tracking-wide mb-0.5 text-muted-foreground">
                            {userLabel(selected)}
                          </p>
                        )}
                        {m.image_filename && (
                          <div className="mb-1.5 -mx-1"><SupportImage filename={m.image_filename} /></div>
                        )}
                        {m.text && <p className="text-sm whitespace-pre-wrap break-words">{m.text}</p>}
                        <p className={`text-[10px] mt-1 ${mine ? "text-primary-foreground/70" : "text-muted-foreground"}`}>
                          {fmtTime(m.ts)}
                        </p>
                      </div>
                    </div>
                  );
                })}
                <div ref={bottomRef} />
              </div>
              <div className="p-3 border-t bg-card">
                {imageData && (
                  <div className="mb-2 relative inline-block">
                    <img src={imageData} alt="aperçu" className="h-20 rounded border" />
                    <button
                      onClick={() => setImageData(null)}
                      className="absolute -top-2 -right-2 bg-red-600 text-white rounded-full p-0.5"
                    >
                      <X size={12} />
                    </button>
                  </div>
                )}
                <div className="flex items-end gap-2">
                  <input ref={fileRef} type="file" accept="image/*" hidden onChange={onPickFile} />
                  <Button type="button" variant="outline" size="icon" onClick={() => fileRef.current?.click()} disabled={sending}>
                    <ImageIcon size={16} />
                  </Button>
                  <textarea
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); onSend(); }
                    }}
                    placeholder="Répondre…"
                    rows={1}
                    className="flex-1 resize-none rounded-md border px-3 py-2 text-sm bg-background focus:outline-none focus:ring-2 focus:ring-primary/40 max-h-32"
                  />
                  <Button onClick={onSend} disabled={sending || (!text.trim() && !imageData)}>
                    {sending ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}
                  </Button>
                </div>
              </div>
            </>
          )}
        </Card>
      </div>
    </div>
  );
};

type TxRow = {
  id: string;
  type: "order" | "deposit" | "refund" | "adjustment" | "commission";
  created_at: string;
  amount: number;
  status: string; // raw
  status_label: string;
  status_color: string;
  user_label: string;
  user_email?: string;
  detail: string;
  reference?: string | null;
  // Underlying records for the invoice modal + force-refund button
  raw?: any;
  external_order_id?: string | null;
  refunded_at?: string | null;
  user_id?: string;
  provider?: number | null;
  country?: string | null;
  currency?: string | null;
  payment_provider?: string | null;
  payment_method?: string | null;
  charge_amount?: number | null;
  provider_fee_total?: number | null;
};

// Minimal shape for order updates from API payloads.
interface OrderRowRT {
  id: string;
  user_id?: string;
  status?: string;
  refunded_at?: string | null;
  external_order_id?: string | null;
  provider?: number | null;
  [key: string]: unknown;
}
function asOrderRowRT(value: unknown): OrderRowRT | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  return typeof v["id"] === "string" ? (v as OrderRowRT) : null;
}

const orderStatusMap: Record<string, { label: string; color: string }> = {
  completed: { label: "Terminé", color: "bg-green-100 text-green-700" },
  processing: { label: "En cours", color: "bg-blue-100 text-blue-700" },
  pending: { label: "En attente", color: "bg-yellow-100 text-yellow-700" },
  cancelled: { label: "Annulé", color: "bg-red-100 text-red-700" },
  rejected: { label: "Rejeté", color: "bg-red-100 text-red-700" },
  partial: { label: "Partiel", color: "bg-orange-100 text-orange-700" },
  reconciliation_required: { label: "Réconciliation requise", color: "bg-amber-100 text-amber-800" },
};
const paymentStatusMap: Record<string, { label: string; color: string }> = {
  completed: { label: "Validé", color: "bg-green-100 text-green-700" },
  pending: { label: "En attente", color: "bg-yellow-100 text-yellow-700" },
  rejected: { label: "Rejeté", color: "bg-red-100 text-red-700" },
  failed: { label: "Échoué", color: "bg-red-100 text-red-700" },
  irregular: { label: "Écart de montant", color: "bg-orange-100 text-orange-700" },
  expired: { label: "Expiré", color: "bg-gray-100 text-gray-700" },
};

// Statuts de commande considérés comme définitifs : inutile de resolliciter le
// fournisseur pour ceux-là lors d'un rafraîchissement du journal admin.
const FINAL_TX_STATUSES = new Set(["completed", "canceled", "cancelled", "refunded", "rejected", "failed"]);

// Compare deux listes de lignes sur quelques champs clés. Sert à éviter de
// remplacer l'état (et donc de re-rendre tout le tableau + perdre la position
// de défilement) quand un sondage périodique ne rapporte aucun changement.
function sameRowsSnapshot(a: any[], b: any[], fields: string[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    for (const f of fields) if (a[i]?.[f] !== b[i]?.[f]) return false;
  }
  return true;
}

const AdminTransactions = () => {
  const [rows, setRows] = useState<TxRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [period, setPeriod] = useState<"today" | "month" | "total" | "custom">("month");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [type, setType] = useState<"all" | "order" | "deposit" | "crypto_deposit" | "mobile_deposit" | "refund" | "adjustment" | "commission">("all");
  const [status, setStatus] = useState<"all" | "completed" | "pending" | "rejected" | "processing" | "failed" | "irregular" | "expired">("all");
  const [search, setSearch] = useState("");
  const [invoice, setInvoice] = useState<InvoiceData | null>(null);
  const [refunding, setRefunding] = useState<string | null>(null);
  const refreshInFlightRef = useRef(false);

  // Validation manuelle d'un dépôt crypto (crédite le solde USD) depuis le journal.
  const [cryptoTarget, setCryptoTarget] = useState<TxRow | null>(null);
  const [cryptoCode, setCryptoCode] = useState("");
  const [cryptoAmount, setCryptoAmount] = useState("");
  const [cryptoBusy, setCryptoBusy] = useState(false);
  const isCryptoDeposit = (r: TxRow) => r.type === "deposit" && (r.payment_provider === "izipay" || r.payment_method === "crypto");
  const canActCrypto = (r: TxRow) => isCryptoDeposit(r) && ["pending", "irregular", "expired"].includes(r.status);
  const paymentIdOf = (r: TxRow) => String(r.id).replace(/^p-/, "");
  // Écart de montant : champ vide pour forcer la saisie du montant réellement reçu.
  useEffect(() => {
    if (!cryptoTarget) { setCryptoAmount(""); return; }
    setCryptoAmount(cryptoTarget.status === "irregular" ? "" : String(Number(cryptoTarget.amount)));
  }, [cryptoTarget]);
  const cryptoAmountValue = Number(cryptoAmount.replace(",", "."));
  const cryptoAmountOk = !!cryptoTarget && cryptoAmount.trim() !== "" && Number.isFinite(cryptoAmountValue)
    && cryptoAmountValue > 0 && cryptoAmountValue <= Number(cryptoTarget.amount) + 1e-9;

  const confirmCryptoCredit = async () => {
    if (!cryptoTarget || !cryptoCode.trim() || !cryptoAmountOk) return;
    setCryptoBusy(true);
    try {
      const res = await adminApiFetch(`/api/admin/deposits/${paymentIdOf(cryptoTarget)}/crypto-credit`, {
        method: "POST",
        headers: { "X-Admin-Action-Code": cryptoCode.trim() },
        body: JSON.stringify({ amount_usd: cryptoAmountValue }),
      });
      toast.success(res.already_credited
        ? "Ce dépôt était déjà crédité"
        : `Solde USD crédité : ${Number(res.amount_usd ?? cryptoAmountValue).toLocaleString("fr-FR", { minimumFractionDigits: 2 })} USD`);
      setCryptoTarget(null); setCryptoCode("");
      load();
    } catch (err: any) {
      toast.error(err?.message || "Erreur lors du crédit USD");
    } finally {
      setCryptoBusy(false);
    }
  };
  const rejectCryptoTx = async (r: TxRow) => {
    if (!window.confirm("Marquer ce dépôt crypto comme rejeté ?")) return;
    try {
      await adminApiFetch(`/api/admin/deposits/${paymentIdOf(r)}/crypto-reject`, { method: "POST", body: JSON.stringify({ status: "rejected" }) });
      toast.success("Dépôt crypto rejeté");
      load();
    } catch (err: any) {
      toast.error(err?.message || "Erreur lors du rejet");
    }
  };

  const load = async (silent = false) => {
    if (refreshInFlightRef.current) return;
    refreshInFlightRef.current = true;
    if (!silent) setLoading(true);
    try {
      // Source the unified journal from the server (service-role, RLS-bypass).
      const headers = await getAuthHeaders();
      const r = await authedFetch("/api/admin/transactions?limit=1000", {
        headers,
      });
      if (!r.ok) {
        console.error("admin/transactions fetch failed", r.status);
        if (!silent) setRows([]);
        return;
      }
      const json = (await r.json()) as { rows: any[] };
      const serverRows: TxRow[] = (json.rows || []).map((row) => {
        const isOrder = row.kind === "order";
        const isRefund = row.kind === "refund";
        const m = isOrder
          ? orderStatusMap[row.status] || { label: row.status, color: "bg-gray-100 text-gray-700" }
          : isRefund
          ? { label: "Remboursé", color: "bg-purple-100 text-purple-700" }
          : paymentStatusMap[row.status] || { label: row.status, color: "bg-gray-100 text-gray-700" };
        return {
          id: row.id,
          type: row.kind,
          created_at: row.created_at,
          amount: Number(row.amount),
          status: row.status,
          status_label: m.label,
          status_color: m.color,
          user_label: row.user_label,
          user_email: row.user_email,
          detail: row.kind === "deposit"
            ? row.payment_provider === "izipay" || row.payment_method === "crypto"
              ? "Dépôt crypto"
              : row.payment_provider === "afribapay" || row.payment_method === "afribapay"
                ? "Dépôt Mobile Money"
                : formatPaymentMethod(row.payment_method) === "—" ? "Dépôt" : `Dépôt ${formatPaymentMethod(row.payment_method)}`
            : row.detail,
          reference: row.reference,
          raw: row,
          external_order_id: row.external_order_id || null,
          refunded_at: row.refunded_at || null,
          user_id: row.user_id,
          provider: typeof row.provider === "number" ? row.provider : null,
          country: row.country || null,
          currency: row.currency || null,
          payment_provider: row.payment_provider || null,
          payment_method: row.payment_method || null,
          charge_amount: row.charge_amount == null ? null : Number(row.charge_amount),
          provider_fee_total: row.provider_fee_total == null ? null : Number(row.provider_fee_total),
        };
      });

      // Synchronisation fournisseur UNIQUEMENT lors d'un chargement explicite
      // (ouverture de l'onglet, bouton Actualiser), jamais sur le sondage
      // périodique : sinon on interroge le fournisseur pour chaque commande non
      // finale à chaque tick, ce qui alourdissait fortement la page. Le sondage
      // se contente de relire le journal en base (rapide).
      let updated = serverRows;
      if (!silent) {
        const ordersForSync = serverRows
          .filter((r) => r.type === "order" && r.external_order_id && !FINAL_TX_STATUSES.has((r.status || "").toLowerCase()))
          .map((r) => ({ id: r.id, status: r.status, external_order_id: r.external_order_id, provider: r.provider }));
        if (ordersForSync.length) {
          const synced = await syncOrdersStatus(ordersForSync, { admin: true });
          const statusByRowId = new Map(synced.map((s) => [s.id, s.status]));
          updated = serverRows.map((r) => {
            if (r.type !== "order") return r;
            const ns = statusByRowId.get(r.id);
            if (!ns || ns === r.status) return r;
            const m = orderStatusMap[ns] || { label: ns, color: "bg-gray-100 text-gray-700" };
            return { ...r, status: ns, status_label: m.label, status_color: m.color };
          });
        }
      }

      // N'écrase l'état que si quelque chose a réellement changé : évite de
      // re-rendre tout le tableau et de faire sauter le défilement à chaque sondage.
      setRows((prev) => sameRowsSnapshot(prev, updated, ["id", "status", "amount", "refunded_at"]) ? prev : updated);
    } catch (err) {
      if (!silent) {
        setRows([]);
        toast.error(`Impossible de charger les transactions : ${(err as Error).message}`);
      }
    } finally {
      if (!silent) setLoading(false);
      refreshInFlightRef.current = false;
    }
  };

  useEffect(() => {
    load();
    const id = setInterval(() => load(true), 30000);
    return () => clearInterval(id);
  }, []);

  const now = new Date();
  const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1).getTime();

  // Custom range boundaries
  const customFrom = dateFrom ? new Date(dateFrom).getTime() : 0;
  const customTo = dateTo ? new Date(dateTo + "T23:59:59").getTime() : Infinity;

  const filtered = rows.filter((r) => {
    const t = new Date(r.created_at).getTime();
    if (period === "today" && t < startOfDay) return false;
    if (period === "month" && t < startOfMonth) return false;
    if (period === "custom") {
      if (dateFrom && t < customFrom) return false;
      if (dateTo && t > customTo) return false;
    }
    if (type === "crypto_deposit" && !(r.type === "deposit" && (r.payment_provider === "izipay" || r.payment_method === "crypto"))) return false;
    if (type === "mobile_deposit" && !(r.type === "deposit" && (r.payment_provider === "afribapay" || r.payment_method === "afribapay"))) return false;
    if (type !== "all" && type !== "crypto_deposit" && type !== "mobile_deposit" && r.type !== type) return false;
    if (status !== "all" && r.status !== status) return false;
    if (search) {
      const s = search.toLowerCase();
      if (
        !r.user_label.toLowerCase().includes(s) &&
        !r.detail.toLowerCase().includes(s) &&
        !(r.reference || "").toLowerCase().includes(s)
      ) return false;
    }
    return true;
  });

  // Stats over the filtered set
  const totalOrders = filtered.filter((r) => r.type === "order");
  const totalDeposits = filtered.filter((r) => r.type === "deposit");
  const sumOrders = totalOrders.reduce((s, r) => s + r.amount, 0);
  const depositsByCurrency = Object.entries(totalDeposits.filter(r => r.status === "completed").reduce<Record<string, number>>((totals, r) => {
    const currency = r.currency || "XAF";
    totals[currency] = (totals[currency] || 0) + r.amount;
    return totals;
  }, {})).sort(([a], [b]) => a.localeCompare(b));
  const afribapayByCurrency = Object.entries(
    totalDeposits
      .filter((r) => r.status === "completed" && (r.payment_provider === "afribapay" || r.payment_method === "afribapay"))
      .reduce<Record<string, { count: number; knownCount: number; unknownCount: number; gross: number; fees: number; net: number }>>((totals, r) => {
        const currency = r.currency || "XAF";
        const entry = totals[currency] || (totals[currency] = { count: 0, knownCount: 0, unknownCount: 0, gross: 0, fees: 0, net: 0 });
        entry.count += 1;
        if (r.charge_amount == null || r.provider_fee_total == null) {
          entry.unknownCount += 1;
          return totals;
        }
        entry.knownCount += 1;
        entry.gross += r.charge_amount;
        entry.fees += r.provider_fee_total;
        entry.net += r.charge_amount - r.provider_fee_total;
        return totals;
      }, {}),
  ).sort(([a], [b]) => a.localeCompare(b));
  const formatCurrencyAmount = (amount: number, currency: string) =>
    amount.toLocaleString("fr-FR", { minimumFractionDigits: currency === "USD" ? 2 : 0, maximumFractionDigits: 2 });

  return (
    <div className="space-y-4">
      {/* Stats */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div className="rounded-lg border bg-card p-3">
          <p className="text-[11px] text-muted-foreground uppercase">Transactions</p>
          <p className="text-xl font-bold mt-1">{filtered.length.toLocaleString()}</p>
        </div>
        <div className="rounded-lg border bg-card p-3">
          <p className="text-[11px] text-muted-foreground uppercase">Commandes</p>
          <p className="text-xl font-bold mt-1">{totalOrders.length.toLocaleString()}</p>
          <p className="text-[11px] text-muted-foreground">{sumOrders.toLocaleString()} FCFA</p>
        </div>
        <div className="rounded-lg border bg-card p-3">
          <p className="text-[11px] text-muted-foreground uppercase">Dépôts</p>
          <p className="text-xl font-bold mt-1">{totalDeposits.length.toLocaleString()}</p>
          {depositsByCurrency.length ? depositsByCurrency.map(([currency, amount]) => (
            <p key={currency} className="text-[11px] text-muted-foreground">
              {amount.toLocaleString("fr-FR", { minimumFractionDigits: currency === "USD" ? 2 : 0, maximumFractionDigits: 2 })} {currency} validés
            </p>
          )) : <p className="text-[11px] text-muted-foreground">Aucun dépôt validé</p>}
        </div>
        <div className="rounded-lg border bg-card p-3">
          <p className="text-[11px] text-muted-foreground uppercase">En attente</p>
          <p className="text-xl font-bold mt-1 text-yellow-600">
            {filtered.filter((r) => r.status === "pending" || r.status === "processing").length}
          </p>
        </div>
      </div>

      <section className="rounded-lg border bg-card p-4 space-y-3">
        <div>
          <h3 className="text-sm font-semibold">AfribaPAY — dépôts réussis nets de frais</h3>
          <p className="text-xs text-muted-foreground mt-1">
            Net encaissé = montant facturé par AfribaPAY moins les frais et taxes réels renvoyés par son API.
          </p>
        </div>
        {afribapayByCurrency.length ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
            {afribapayByCurrency.map(([currency, stats]) => (
              <div key={currency} className="rounded-md border p-3">
                <p className="text-xs text-muted-foreground uppercase">{currency}</p>
                <p className="text-sm font-semibold mt-1">{stats.count.toLocaleString()} dépôts validés</p>
                <p className="text-xs mt-2">
                  Net calculé sur {stats.knownCount.toLocaleString()} :{" "}
                  <span className="font-semibold">{formatCurrencyAmount(stats.net, currency)} {currency}</span>
                </p>
                <p className="text-[11px] text-muted-foreground mt-1">
                  Frais AfribaPAY : {formatCurrencyAmount(stats.fees, currency)} {currency}
                  {" · "}Montant facturé : {formatCurrencyAmount(stats.gross, currency)} {currency}
                </p>
                {stats.unknownCount > 0 && (
                  <p className="text-[11px] text-amber-700 dark:text-amber-400 mt-1">
                    Frais ou montant fournisseur inconnus pour {stats.unknownCount} dépôt(s) ; exclus du net.
                  </p>
                )}
              </div>
            ))}
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">Aucun dépôt AfribaPAY validé sur cette période.</p>
        )}
      </section>

      {/* Period filter */}
      <div className="flex gap-1.5 flex-wrap items-center">
        {[
          { key: "today", label: "Aujourd'hui", icon: Calendar },
          { key: "month", label: "Mois en cours", icon: CalendarDays },
          { key: "total", label: "Total", icon: CalendarRange },
          { key: "custom", label: "Période…", icon: CalendarSearch },
        ].map((p) => (
          <button
            key={p.key}
            onClick={() => setPeriod(p.key as any)}
            className={`px-3 py-1.5 rounded-md text-xs flex items-center gap-1.5 border ${
              period === p.key ? "bg-primary text-primary-foreground border-primary" : "bg-background hover:bg-muted"
            }`}
          >
            <p.icon size={13} />
            {p.label}
          </button>
        ))}

        {/* Custom date range pickers — shown only when "Période…" is active */}
        {period === "custom" && (
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-xs text-muted-foreground">Du</span>
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="text-xs border rounded-md px-2 py-1.5 bg-background"
            />
            <span className="text-xs text-muted-foreground">au</span>
            <input
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="text-xs border rounded-md px-2 py-1.5 bg-background"
            />
            {(dateFrom || dateTo) && (
              <button
                onClick={() => { setDateFrom(""); setDateTo(""); }}
                className="text-xs text-muted-foreground hover:text-destructive px-1"
                title="Effacer les dates"
              >
                ✕
              </button>
            )}
          </div>
        )}
      </div>

      {/* Type + status + search */}
      <div className="flex gap-2 flex-wrap items-center">
        <div className="flex gap-1">
          {[
            { key: "all", label: "Tous", icon: Receipt },
            { key: "order", label: "Commandes", icon: ArrowUpCircle },
            { key: "deposit", label: "Dépôts", icon: ArrowDownCircle },
            { key: "crypto_deposit", label: "Dépôts crypto · USD", icon: ArrowDownCircle },
            { key: "mobile_deposit", label: "Dépôts Mobile Money", icon: ArrowDownCircle },
            { key: "refund", label: "Remboursements", icon: RotateCcw },
            { key: "adjustment", label: "Ajustements", icon: Wallet },
            { key: "commission", label: "Commissions", icon: Gift },
          ].map((t) => (
            <button
              key={t.key}
              onClick={() => setType(t.key as any)}
              className={`px-2.5 py-1.5 rounded-md text-xs flex items-center gap-1.5 border ${
                type === t.key ? "bg-secondary border-secondary text-secondary-foreground" : "bg-background hover:bg-muted"
              }`}
            >
              <t.icon size={13} />
              {t.label}
            </button>
          ))}
        </div>
        <select
          value={status}
          onChange={(e) => setStatus(e.target.value as any)}
          className="text-xs border rounded-md px-2 py-1.5 bg-background"
        >
          <option value="all">Tous statuts</option>
          <option value="completed">Validé / Terminé</option>
          <option value="processing">En cours</option>
          <option value="pending">En attente</option>
          <option value="rejected">Rejeté</option>
          <option value="failed">Échoué</option>
          <option value="irregular">Écart de montant</option>
          <option value="expired">Expiré</option>
        </select>
        <div className="relative flex-1 min-w-[160px]">
          <Search size={13} className="absolute left-2 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Rechercher utilisateur, service, référence…"
            className="w-full pl-7 pr-2 py-1.5 text-xs border rounded-md bg-background"
          />
        </div>
        <Button variant="outline" size="sm" onClick={() => void load(true)} disabled={loading}>
          <RefreshCw size={13} className={`mr-1 ${loading ? "animate-spin" : ""}`} />
          Actualiser
        </Button>
      </div>

      {/* Table */}
      {loading && rows.length === 0 ? (
        <LogoLoader />
      ) : filtered.length === 0 ? (
        <p className="text-center text-sm text-muted-foreground py-8">Aucune transaction pour ces filtres.</p>
      ) : (
        <div className="border rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-muted/60">
                <tr className="text-left">
                  <th className="px-3 py-2 font-medium">Date</th>
                  <th className="px-3 py-2 font-medium">Type</th>
                  <th className="px-3 py-2 font-medium">Utilisateur</th>
                  <th className="px-3 py-2 font-medium">Détail</th>
                  <th className="px-3 py-2 font-medium text-right">Montant</th>
                  <th className="px-3 py-2 font-medium text-right">Solde avant</th>
                  <th className="px-3 py-2 font-medium text-right">Solde après</th>
                  <th className="px-3 py-2 font-medium">Statut</th>
                  <th className="px-3 py-2 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filtered.slice(0, 300).map((r) => {
                  const sign = r.type === "order" ? "−" : (r.type === "adjustment" && r.amount < 0) ? "−" : "+";
                  const colorClass =
                    r.type === "order" ? "text-red-600" :
                    r.type === "refund" ? "text-purple-600" :
                    r.type === "commission" ? "text-emerald-600" :
                    r.type === "adjustment" ? (r.amount < 0 ? "text-red-600" : "text-blue-600") : "text-green-600";
                  // Force refund is shown when an order is in a final unsuccessful
                   // status, or has been retained in the reconciliation queue.
                   // Queue rows intentionally have no external id but can still
                   // be explicitly refunded by their local primary key.
                  const canForceRefund =
                    r.type === "order" &&
                    !r.refunded_at &&
                     ["canceled","cancelled","failed","refunded","reconciliation_required"].includes((r.status || "").toLowerCase());
                  return (
                  <tr key={r.id} className="border-t hover:bg-muted/30">
                    <td className="px-3 py-2 whitespace-nowrap text-muted-foreground">
                      {new Date(r.created_at).toLocaleString("fr-FR", {
                        day: "2-digit", month: "2-digit", year: "2-digit",
                        hour: "2-digit", minute: "2-digit",
                      })}
                    </td>
                    <td className="px-3 py-2">
                      {r.type === "order" ? (
                        <span className="inline-flex items-center gap-1 text-red-600">
                          <ArrowUpCircle size={12} /> Commande
                        </span>
                      ) : r.type === "refund" ? (
                        <span className="inline-flex items-center gap-1 text-purple-600">
                          <RotateCcw size={12} /> Remboursement
                        </span>
                      ) : r.type === "adjustment" ? (
                        <span className="inline-flex items-center gap-1 text-blue-600">
                          <Wallet size={12} /> Ajustement administrateur
                        </span>
                      ) : r.type === "commission" ? (
                        <span className="inline-flex items-center gap-1 text-emerald-600">
                          <Gift size={12} /> Commission parrainage
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-green-600">
                           <ArrowDownCircle size={12} /> {r.detail.startsWith("Dépôt") ? r.detail : "Dépôt"}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2 truncate max-w-[140px]" title={r.user_email || ""}>{r.user_label}</td>
                    <td className="px-3 py-2 truncate max-w-[260px]">
                      {r.detail}
                      {r.reference && <span className="text-muted-foreground"> · {r.reference}</span>}
                      {r.type === "order" && r.refunded_at && (
                        <div className="mt-0.5 inline-flex items-center gap-1 text-[10px] font-medium text-purple-700 bg-purple-50 border border-purple-200 rounded px-1.5 py-0.5 ml-2">
                          <RotateCcw size={10} />
                          Annulée → Remboursée le{" "}
                          {new Date(r.refunded_at).toLocaleString("fr-FR", {
                            day: "2-digit", month: "2-digit", year: "2-digit",
                            hour: "2-digit", minute: "2-digit",
                          })}
                        </div>
                      )}
                      {r.type === "refund" && r.reference && (
                        <div className="mt-0.5 text-[10px] text-purple-700">
                          ↳ liée à la commande {r.reference}
                        </div>
                      )}
                    </td>
                    <td className={`px-3 py-2 text-right font-semibold whitespace-nowrap ${colorClass}`}>
                      {sign}{fmtTxAmount(Math.abs(r.amount), r.type, r.country, r.currency)}
                    </td>
                    <td className="px-3 py-2 text-right whitespace-nowrap text-muted-foreground">
                      {r.raw?.balance_before != null ? `${Number(r.raw.balance_before).toLocaleString("fr-FR")} XAF` : "—"}
                    </td>
                    <td className="px-3 py-2 text-right whitespace-nowrap text-muted-foreground">
                      {r.raw?.balance_after != null ? `${Number(r.raw.balance_after).toLocaleString("fr-FR")} XAF` : "—"}
                    </td>
                    <td className="px-3 py-2">
                      <span className={`px-2 py-0.5 rounded-full font-medium ${r.status_color}`}>
                        {r.status_label}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        <button
                          onClick={() => setInvoice(buildAdminInvoice(r))}
                          className="text-primary hover:underline inline-flex items-center gap-1"
                          title="Voir facture imprimable"
                        >
                          <FileText size={12} /> Facture
                        </button>
                        {canActCrypto(r) && (
                          <>
                            <button
                              onClick={() => setCryptoTarget(r)}
                              className="text-green-700 hover:underline font-medium"
                              title="Valider et créditer le solde USD"
                            >
                              Valider
                            </button>
                            <button
                              onClick={() => rejectCryptoTx(r)}
                              className="text-red-600 hover:underline"
                              title="Rejeter ce dépôt crypto"
                            >
                              Rejeter
                            </button>
                          </>
                        )}
                        {canForceRefund && (
                          <button
                            onClick={async () => {
                              const localOrderId = String(r.raw?.local_order_id || r.id.replace(/^o-/, ""));
                              const reference = r.external_order_id || `locale ${localOrderId}`;
                              if (!window.confirm(`Forcer le remboursement de ${fmtTxAmount(r.amount, r.type, r.country, r.currency)} pour la commande #${reference} ?`)) return;
                              setRefunding(r.id);
                              try {
                                const res = await adminForceOrderRefund(localOrderId);
                                if (res.error) {
                                  toast.error(res.error);
                                } else if (res.refunded) {
                                  toast.success(`Remboursement de ${fmtTxAmount(res.refunded_amount || 0, "refund", r.country, r.currency)} crédité.`);
                                } else {
                                  toast.info("Statut synchronisé. Aucun remboursement nécessaire (déjà remboursé ou statut non éligible).");
                                }
                                await load();
                              } catch (e: any) {
                                toast.error(e?.message || "Erreur");
                              } finally {
                                setRefunding(null);
                              }
                            }}
                            disabled={refunding === r.id}
                            className="text-purple-700 hover:underline inline-flex items-center gap-1 disabled:opacity-50"
                            title="Forcer le remboursement"
                          >
                            <RotateCcw size={12} className={refunding === r.id ? "animate-spin" : ""} />
                            Rembourser
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {filtered.length > 300 && (
            <p className="text-[11px] text-muted-foreground text-center py-2 border-t bg-muted/30">
              Affichage des 300 plus récentes sur {filtered.length.toLocaleString()}.
            </p>
          )}
        </div>
      )}

      {invoice && <InvoiceModal data={invoice} onClose={() => setInvoice(null)} />}

      {/* Validation manuelle d'un dépôt crypto → crédit du solde USD */}
      <Dialog open={!!cryptoTarget} onOpenChange={(o) => { if (!o) { setCryptoTarget(null); setCryptoCode(""); } }}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Créditer le solde USD</DialogTitle>
            <DialogDescription>
              Validation manuelle d'un dépôt crypto, sans attendre la confirmation du service de paiement. Ne le faites que si vous avez vérifié vous-même que le dépôt est bien arrivé.
            </DialogDescription>
          </DialogHeader>
          {cryptoTarget && (
            <div className="space-y-3">
              <div className="rounded-lg bg-muted p-3 text-sm">
                <p className="font-bold">{Number(cryptoTarget.amount).toLocaleString("fr-FR", { minimumFractionDigits: 2 })} USD</p>
                <p className="text-xs text-muted-foreground">{cryptoTarget.user_label}{cryptoTarget.status === "expired" ? " · dépôt expiré" : cryptoTarget.status === "irregular" ? " · écart de montant" : ""}</p>
                {cryptoTarget.reference && <p className="text-xs text-muted-foreground">Réf: {cryptoTarget.reference}</p>}
              </div>
              <div className="space-y-2">
                <Label className="text-xs">Montant à créditer (USD)</Label>
                <Input
                  type="number" inputMode="decimal" min={0.01} step="0.01" max={Number(cryptoTarget.amount)}
                  value={cryptoAmount}
                  onChange={e => setCryptoAmount(e.target.value)}
                  placeholder={cryptoTarget.status === "irregular" ? "Montant réellement reçu" : ""}
                  className="h-9"
                />
                {cryptoTarget.status === "irregular" ? (
                  <p className="text-xs text-amber-700">Écart de montant : le client n'a pas payé le montant demandé. Saisissez le montant réellement reçu (visible dans votre tableau de bord IziChange Pay), au maximum {Number(cryptoTarget.amount).toLocaleString("fr-FR", { minimumFractionDigits: 2 })} USD.</p>
                ) : (
                  <p className="text-xs text-muted-foreground">Pré-rempli avec le montant demandé. Réduisez-le si vous avez reçu moins.</p>
                )}
                {cryptoAmount.trim() !== "" && !cryptoAmountOk && (
                  <p className="text-xs text-red-600">Montant invalide : entre 0,01 et {Number(cryptoTarget.amount).toLocaleString("fr-FR", { minimumFractionDigits: 2 })} USD.</p>
                )}
              </div>
              <div className="space-y-2">
                <Label className="text-xs">Code de confirmation</Label>
                <Input
                  type="password"
                  value={cryptoCode}
                  onChange={e => setCryptoCode(e.target.value)}
                  placeholder="••••••"
                  autoComplete="off"
                  className="h-9"
                  onKeyDown={(e) => { if (e.key === "Enter" && cryptoCode.trim() && cryptoAmountOk && !cryptoBusy) confirmCryptoCredit(); }}
                />
                <p className="text-xs text-muted-foreground">Le montant est crédité instantanément sur le solde USD du client.</p>
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="ghost" size="sm" onClick={() => { setCryptoTarget(null); setCryptoCode(""); }}>Annuler</Button>
            <Button size="sm" onClick={confirmCryptoCredit} disabled={cryptoBusy || !cryptoCode.trim() || !cryptoAmountOk}>
              {cryptoBusy ? "Crédit…" : "Créditer le solde USD"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

function shortAdminId(id: string) { return id.replace(/-/g, "").slice(0, 8).toUpperCase(); }

function buildAdminInvoice(r: TxRow): InvoiceData {
  const customer = { name: r.user_label, email: r.user_email };
  if (r.type === "deposit") {
    const p = r.raw;
    return {
      number: `BP-DEP-${shortAdminId(p.id)}`,
      date: p.created_at,
      type: "deposit",
      customer,
      amount: Number(p.amount),
      status: r.status_label,
      details: [
        { label: "Méthode", value: formatPaymentMethod(p.payment_method) },
        { label: "Référence", value: p.reference || "—" },
        { label: "Utilisateur", value: r.user_label },
      ],
      currencyLabel: r.currency || "XAF",
    };
  }
  if (r.type === "commission") {
    // Les lignes commission sont dérivées de la table referrals : pas de
    // « raw » sous-jacent, la facture se construit depuis la ligne elle-même.
    return {
      number: `BP-COM-${String(r.reference || "").replace("PAR-", "") || shortAdminId(String(r.id))}`,
      date: r.created_at,
      type: "commission",
      customer,
      amount: Number(r.amount),
      status: "Créditée",
      details: [
        { label: "Nature", value: r.detail },
        { label: "Référence", value: r.reference || "—" },
        { label: "Utilisateur", value: r.user_label },
      ],
      note: "Commission du programme d'affiliation, créditée automatiquement sur le solde de l'utilisateur.",
    };
  }
  if (r.type === "refund") {
    const o = r.raw;
    const orderId = String(o.local_order_id || o.id).replace(/^r-/, "");
    return {
      number: `BP-REM-${shortAdminId(orderId)}`,
      date: o.refunded_at,
      type: "refund",
      customer,
      amount: Number(o.refunded_amount),
      status: "Crédité",
      details: [
        { label: "Commande d'origine", value: `BP-CMD-${shortAdminId(orderId)}` },
        { label: "Service", value: `${o.service_category || ""} · ${o.service_name || ""}`.replace(/^ · /, "") },
        { label: "ID fournisseur", value: o.external_order_id ? `#${o.external_order_id}` : "—" },
        { label: "Utilisateur", value: r.user_label },
        { label: "Motif", value: "Annulation/échec confirmé(e) chez le fournisseur" },
      ],
      note: "Montant recrédité automatiquement sur le solde de l'utilisateur.",
    };
  }
  const o = r.raw;
  return {
    number: `BP-CMD-${shortAdminId(o.id)}`,
    date: o.created_at,
    type: "order",
    customer,
    amount: Number(o.price),
    status: r.status_label,
    details: [
      { label: "Service", value: `${o.service_category || ""} · ${o.service_name || ""}`.replace(/^ · /, "") },
      { label: "Lien cible", value: o.link || "—" },
      { label: "Quantité", value: Number(o.quantity || 0).toLocaleString("fr-FR") },
      { label: "ID fournisseur", value: o.external_order_id ? `#${o.external_order_id}` : "—" },
      { label: "Utilisateur", value: r.user_label },
    ],
    note: o.refunded_at
      ? `Commande remboursée le ${new Date(o.refunded_at).toLocaleString("fr-FR")} pour ${Number(o.refunded_amount || 0).toLocaleString("fr-FR")} FCFA.`
      : undefined,
  };
}

type JournalRange = "30" | "90" | "365" | "all" | "custom";

const AdminEarningsSection = () => {
  const [data, setData] = useState<AdminEarnings | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [period, setPeriod] = useState<"today" | "month" | "year">("month");
  const [range, setRange] = useState<JournalRange>("30");
  const [customFrom, setCustomFrom] = useState<string>("");
  const [customTo, setCustomTo] = useState<string>("");

  const load = async (silent = false) => {
    if (!silent) setLoading(true);
    setError(null);
    try {
      const query =
        range === "all"
          ? { all: true as const }
          : range === "custom"
            ? customFrom
              ? { from: customFrom, to: customTo || undefined }
              : { days: 30 }
            : { days: Number(range) };
      setData(await fetchAdminEarnings(query));
    } catch (e: any) {
      if (!silent) setError(e.message || "Erreur");
    } finally {
      if (!silent) setLoading(false);
    }
  };

  const handleBackfill = async () => {
    const confirmed = window.confirm(
      "Importer les commandes existantes dans les statistiques ?\n\n" +
      "• Le chiffre d'affaires et le nombre de commandes seront restaurés.\n" +
      "• Le gain est estimé pour les commandes anciennes à partir de la marge\n" +
      "  par défaut (USD × 700 utilisateur vs USD × 600 fournisseur, ≈ 14,29 %).\n" +
      "• Les commandes déjà présentes avec un gain à 0 seront recalculées.\n" +
      "• Les nouvelles commandes calculent le gain exactement.\n\n" +
      "Cette opération est sûre — elle peut être relancée sans créer de doublons.",
    );
    if (!confirmed) return;

    setSyncing(true);
    try {
      const r = await backfillAdminEarnings();
      const parts: string[] = [];
      if (r.inserted > 0) parts.push(`${r.inserted} commande(s) ajoutée(s)`);
      if (typeof r.recomputed === "number" && r.recomputed > 0) {
        parts.push(`${r.recomputed} gain(s) recalculé(s)`);
      }
      if (parts.length > 0) {
        toast.success(`${parts.join(" · ")} — ${r.total_orders_scanned} commande(s) analysée(s).`);
      } else {
        toast.info(`Aucune nouvelle synchronisation nécessaire (${r.total_orders_scanned} commande(s) analysée(s)).`);
      }
      await load();
    } catch (e: any) {
      toast.error(e.message || "Échec de la synchronisation");
    } finally {
      setSyncing(false);
    }
  };

  useEffect(() => {
    load();
    // Polling de secours toutes les 30 s (réduit depuis 2 min)
    const id = setInterval(() => load(true), 30_000);

    return () => {
      clearInterval(id);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    // Custom-range dates are applied explicitly via the "Appliquer" button,
    // not on every keystroke — so they are not in the dep array.
  }, [range]);

  const cur = data?.summary[period];
  const proj = data?.projections;

  const chartData = (data?.series || []).map((p) => ({
    date: new Date(p.date + "T00:00:00").toLocaleDateString("fr-FR", { day: "numeric", month: "short" }),
    gain: p.gain,
  }));

  // Daily journal: most recent first (the API already returns ascending order
  // and pre-fills empty days inside the requested window).
  const journal = useMemo(() => {
    const rows = (data?.series || []).slice().reverse();
    return rows.map((r) => {
      const margin = r.revenue > 0 ? Math.round((r.gain / r.revenue) * 100) : 0;
      return { ...r, margin };
    });
  }, [data]);

  const journalTotal = data?.window?.total ?? journal.reduce(
    (acc, r) => ({
      gain: acc.gain + r.gain,
      revenue: acc.revenue + r.revenue,
      orders: acc.orders + r.count,
    }),
    { gain: 0, revenue: 0, orders: 0 },
  );

  const handleExportCsv = () => {
    if (!journal.length) {
      toast.info("Aucune donnée à exporter pour la période choisie.");
      return;
    }
    const header = ["Date", "Commandes", "Chiffre d'affaires (FCFA)", "Gain (FCFA)", "Marge (%)"];
    const lines = journal.map((r) =>
      [r.date, r.count, r.revenue, r.gain, r.margin].join(","),
    );
    lines.unshift(header.join(","));
    lines.push(["TOTAL", journalTotal.orders, journalTotal.revenue, journalTotal.gain,
      journalTotal.revenue > 0 ? Math.round((journalTotal.gain / journalTotal.revenue) * 100) : 0,
    ].join(","));
    const csv = "\uFEFF" + lines.join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const win = data?.window;
    const tag = win ? `${win.from}_${win.to}` : new Date().toISOString().slice(0, 10);
    a.href = url;
    a.download = `gains-admin_${tag}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    toast.success(`${journal.length} jour(s) exporté(s).`);
  };

  const fmtDay = (iso: string) => {
    const d = new Date(iso + "T00:00:00");
    return d.toLocaleDateString("fr-FR", { weekday: "short", day: "2-digit", month: "short", year: "numeric" });
  };

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <CardTitle className="text-base flex items-center gap-2">
            <TrendingUp size={18} className="text-primary" />
            Mes gains administrateur
          </CardTitle>
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={handleBackfill}
              disabled={syncing || loading}
              title="Importer les commandes existantes dans les statistiques"
            >
              <RefreshCw size={14} className={`mr-1.5 ${syncing ? "animate-spin" : ""}`} />
              {syncing ? "Synchronisation…" : "Synchroniser"}
            </Button>
            <Button size="sm" variant="outline" onClick={() => load()} disabled={loading}>
              <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
            </Button>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-5">
        {error && (
          <div className="rounded-md border border-red-200 bg-red-50 p-3 flex items-center justify-between gap-3">
            <p className="text-sm text-red-700">Erreur : {error}</p>
            <Button size="sm" variant="outline" onClick={() => load()} disabled={loading}>
              Réessayer
            </Button>
          </div>
        )}
        {!data && !error && (
          <p className="text-sm text-muted-foreground">Chargement…</p>
        )}
        {data && (
          <>
            {/* Period selector */}
            <div className="flex gap-1.5 flex-wrap">
              {[
                { key: "today", label: "Aujourd'hui", icon: Calendar },
                { key: "month", label: "Mois en cours", icon: CalendarDays },
                { key: "year", label: "Année en cours", icon: CalendarRange },
              ].map((p) => (
                <button
                  key={p.key}
                  onClick={() => setPeriod(p.key as any)}
                  className={`px-3 py-1.5 rounded-md text-xs flex items-center gap-1.5 border ${
                    period === p.key
                      ? "bg-primary text-primary-foreground border-primary"
                      : "bg-background hover:bg-muted"
                  }`}
                >
                  <p.icon size={13} />
                  {p.label}
                </button>
              ))}
            </div>

            {/* Current period stats */}
            <div className="grid grid-cols-3 gap-3">
              <div className="rounded-lg border bg-green-50/50 border-green-200 p-3">
                <p className="text-[11px] text-muted-foreground uppercase tracking-wide">Gains</p>
                <p className="text-xl font-bold text-green-700 mt-1">{fmt(cur?.gain || 0)}</p>
              </div>
              <div className="rounded-lg border bg-blue-50/50 border-blue-200 p-3">
                <p className="text-[11px] text-muted-foreground uppercase tracking-wide">Chiffre d'affaires</p>
                <p className="text-xl font-bold text-blue-700 mt-1">{fmt(cur?.revenue || 0)}</p>
              </div>
              <div className="rounded-lg border bg-purple-50/50 border-purple-200 p-3">
                <p className="text-[11px] text-muted-foreground uppercase tracking-wide">Commandes</p>
                <p className="text-xl font-bold text-purple-700 mt-1">{(cur?.orders || 0).toLocaleString()}</p>
              </div>
            </div>

            {/* Projections */}
            <div>
              <p className="text-xs font-medium text-muted-foreground mb-2">
                Projections (basées sur la moyenne des 30 derniers jours : {fmt(proj?.daily_avg_30d || 0)} / jour)
              </p>
              <div className="grid grid-cols-3 gap-3">
                <div className="rounded-lg border p-3">
                  <p className="text-[11px] text-muted-foreground">Trimestrielle (90j)</p>
                  <p className="text-lg font-bold mt-0.5">{fmt(proj?.quarterly || 0)}</p>
                </div>
                <div className="rounded-lg border p-3">
                  <p className="text-[11px] text-muted-foreground">Semestrielle (182j)</p>
                  <p className="text-lg font-bold mt-0.5">{fmt(proj?.semi_annual || 0)}</p>
                </div>
                <div className="rounded-lg border border-primary/30 bg-primary/5 p-3">
                  <p className="text-[11px] text-muted-foreground">Annuelle (365j)</p>
                  <p className="text-lg font-bold text-primary mt-0.5">{fmt(proj?.annual || 0)}</p>
                </div>
              </div>
              <p className="text-[11px] text-muted-foreground mt-2">
                Total cumulé depuis le lancement : <span className="font-semibold text-foreground">{fmt(data.summary.total.gain)}</span>
                {" · "}{data.summary.total.orders.toLocaleString()} commandes
              </p>
            </div>

            {/* Chart */}
            <div>
              <p className="text-sm font-semibold mb-3">Évolution des Revenus</p>
              <div className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={chartData} margin={{ top: 5, right: 20, left: 5, bottom: 25 }}>
                    <defs>
                      <linearGradient id="gainGradient" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#3b82f6" stopOpacity={0.4} />
                        <stop offset="95%" stopColor="#3b82f6" stopOpacity={0.05} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
                    <XAxis
                      dataKey="date"
                      tick={{ fontSize: 11 }}
                      angle={-35}
                      textAnchor="end"
                      height={60}
                    />
                    <YAxis
                      tick={{ fontSize: 11 }}
                      tickFormatter={(v) => `${v.toLocaleString()} F`}
                      width={80}
                    />
                    <RechartsTooltip
                      formatter={(v: number) => [`${v.toLocaleString()} FCFA`, "Gains"]}
                      labelStyle={{ color: "#111" }}
                      contentStyle={{ borderRadius: 8, fontSize: 12 }}
                    />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    <Area
                      type="monotone"
                      dataKey="gain"
                      name="Revenus Administrateur (FCFA)"
                      stroke="#3b82f6"
                      strokeWidth={2.5}
                      fill="url(#gainGradient)"
                      dot={{ r: 3, fill: "#3b82f6" }}
                      activeDot={{ r: 5 }}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* Daily journal — explicit list of every day in the window */}
            <div>
              <div className="flex items-center justify-between flex-wrap gap-2 mb-3">
                <p className="text-sm font-semibold">Journal quotidien des gains</p>
                <Button size="sm" variant="outline" onClick={handleExportCsv} disabled={loading || journal.length === 0}>
                  Exporter CSV
                </Button>
              </div>

              {/* Window selector */}
              <div className="flex flex-wrap gap-1.5 mb-3">
                {[
                  { key: "30", label: "30 jours" },
                  { key: "90", label: "90 jours" },
                  { key: "365", label: "365 jours" },
                  { key: "all", label: "Tout l'historique" },
                  { key: "custom", label: "Plage personnalisée" },
                ].map((opt) => (
                  <button
                    key={opt.key}
                    onClick={() => setRange(opt.key as JournalRange)}
                    className={`px-3 py-1.5 rounded-md text-xs border ${
                      range === opt.key
                        ? "bg-primary text-primary-foreground border-primary"
                        : "bg-background hover:bg-muted"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              {range === "custom" && (
                <div className="flex flex-wrap items-end gap-2 mb-3">
                  <div>
                    <Label className="text-[11px] text-muted-foreground">Du</Label>
                    <Input
                      type="date"
                      value={customFrom}
                      onChange={(e) => setCustomFrom(e.target.value)}
                      className="h-8 text-xs"
                    />
                  </div>
                  <div>
                    <Label className="text-[11px] text-muted-foreground">Au (optionnel)</Label>
                    <Input
                      type="date"
                      value={customTo}
                      onChange={(e) => setCustomTo(e.target.value)}
                      className="h-8 text-xs"
                    />
                  </div>
                  <Button size="sm" variant="outline" onClick={() => load()} disabled={loading || !customFrom}>
                    Appliquer
                  </Button>
                </div>
              )}

              {data.window && (
                <p className="text-[11px] text-muted-foreground mb-2">
                  Période affichée : <span className="font-medium text-foreground">{fmtDay(data.window.from)}</span>
                  {" → "}
                  <span className="font-medium text-foreground">{fmtDay(data.window.to)}</span>
                  {" · "}
                  {data.window.days} jour{data.window.days > 1 ? "s" : ""}
                </p>
              )}

              <div className="rounded-lg border overflow-hidden">
                <div className="max-h-[420px] overflow-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-muted/50 sticky top-0">
                      <tr className="text-left">
                        <th className="px-3 py-2 font-medium">Date</th>
                        <th className="px-3 py-2 font-medium text-right">Commandes</th>
                        <th className="px-3 py-2 font-medium text-right">Chiffre d'affaires</th>
                        <th className="px-3 py-2 font-medium text-right">Gain</th>
                        <th className="px-3 py-2 font-medium text-right">Marge</th>
                      </tr>
                    </thead>
                    <tbody>
                      {journal.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="px-3 py-6 text-center text-muted-foreground">
                            Aucun jour dans la période choisie.
                          </td>
                        </tr>
                      ) : (
                        journal.map((r) => {
                          const isEmpty = r.count === 0;
                          return (
                            <tr key={r.date} className={`border-t ${isEmpty ? "text-muted-foreground" : ""}`}>
                              <td className="px-3 py-1.5 whitespace-nowrap">{fmtDay(r.date)}</td>
                              <td className="px-3 py-1.5 text-right tabular-nums">{r.count.toLocaleString()}</td>
                              <td className="px-3 py-1.5 text-right tabular-nums">{fmt(r.revenue)}</td>
                              <td className={`px-3 py-1.5 text-right tabular-nums ${!isEmpty ? "font-semibold text-green-700" : ""}`}>{fmt(r.gain)}</td>
                              <td className="px-3 py-1.5 text-right tabular-nums">{isEmpty ? "—" : `${r.margin}%`}</td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                    <tfoot className="bg-muted/40 sticky bottom-0">
                      <tr className="border-t font-semibold">
                        <td className="px-3 py-2">Total de la période</td>
                        <td className="px-3 py-2 text-right tabular-nums">{journalTotal.orders.toLocaleString()}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{fmt(journalTotal.revenue)}</td>
                        <td className="px-3 py-2 text-right tabular-nums text-green-700">{fmt(journalTotal.gain)}</td>
                        <td className="px-3 py-2 text-right tabular-nums">
                          {journalTotal.revenue > 0 ? `${Math.round((journalTotal.gain / journalTotal.revenue) * 100)}%` : "—"}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
};

const SmmProviderBalanceCard = ({ providerId = 1 }: { providerId?: number }) => {
  const [bal, setBal] = useState<SmmProviderBalance | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      setBal(await fetchAdminSmmBalance(providerId));
    } catch (e: any) {
      setError(e.message || "Erreur");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    const id = setInterval(load, 60_000);
    return () => clearInterval(id);
  }, [providerId]);

  const usd = bal?.balance_usd ?? 0;
  const fcfa = bal?.balance_fcfa_equiv ?? 0;
  const isLow = usd < 5;
  const isEmpty = usd <= 0;

  return (
    <Card className={isEmpty ? "border-red-500 bg-red-50/50" : isLow ? "border-amber-500 bg-amber-50/50" : "border-green-500/40 bg-green-50/30"}>
      <CardContent className="p-4">
        <div className="flex items-center gap-3 flex-wrap">
          <div className={`h-10 w-10 rounded-full flex items-center justify-center ${isEmpty ? "bg-red-100 text-red-600" : isLow ? "bg-amber-100 text-amber-600" : "bg-green-100 text-green-600"}`}>
            <Wallet size={20} />
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-xs text-muted-foreground">Solde — {providerAdminName(providerId)}</p>
            {loading && !bal ? (
              <p className="text-sm text-muted-foreground">Chargement…</p>
            ) : error ? (
              <p className="text-sm text-red-600">Erreur : {error}</p>
            ) : (
              <div className="flex items-baseline gap-2 flex-wrap">
                <span className={`text-2xl font-bold ${isEmpty ? "text-red-600" : isLow ? "text-amber-600" : "text-green-700"}`}>
                  ${usd.toFixed(2)}
                </span>
                <span className="text-xs text-muted-foreground">≈ {fcfa.toLocaleString()} FCFA</span>
              </div>
            )}
          </div>
          <Button size="sm" variant="outline" onClick={() => load()} disabled={loading}>
            <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
          </Button>
        </div>
        {(isEmpty || isLow) && !loading && !error && (
          <div className={`mt-3 text-xs flex items-start gap-2 p-2 rounded ${isEmpty ? "bg-red-100 text-red-700" : "bg-amber-100 text-amber-700"}`}>
            <AlertTriangle size={14} className="shrink-0 mt-0.5" />
            <span>
              {isEmpty
                ? "Solde épuisé ! Toutes les commandes utilisateurs seront refusées et remboursées automatiquement. Recharge ton compte SMM Panel rapidement."
                : "Solde faible. Pense à recharger ton compte SMM Panel pour éviter le refus de commandes."}
            </span>
          </div>
        )}
      </CardContent>
    </Card>
  );
};

// ---------------------------------------------------------------------------
// Dashboard: horizontal row showing the balance of every CONFIGURED provider,
// in the admin-defined display_order. Re-fetches on tab focus and on the
// "providers:reordered" custom event so changing the order in the Services
// tab is reflected here without a manual reload.
// ---------------------------------------------------------------------------
const AdminProvidersBalanceRow = () => {
  const [providers, setProviders] = useState<AdminProviderConfig[]>([]);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    try {
      const list = await fetchAdminProviders();
      const visible = list
        .filter((p) => p.configured)
        .sort(
          (a, b) =>
            (a.display_order || a.provider_id) - (b.display_order || b.provider_id),
        );
      setProviders(visible);
    } catch {
      // Silently fall back to provider 1 if the API call fails — never
      // hide the dashboard because of a transient config-fetch error.
      setProviders([
        {
          provider_id: 1,
          display_order: 1,
          enabled: true,
          header_title: "",
          header_text: "",
          configured: true,
        },
      ]);
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    load();
    const onReorder = () => load();
    window.addEventListener("providers:reordered", onReorder);
    return () => window.removeEventListener("providers:reordered", onReorder);
  }, []);

  if (loading) {
    return (
      <div className="flex justify-center py-4">
        <Loader2 className="animate-spin text-primary" size={20} />
      </div>
    );
  }
  if (providers.length === 0) {
    return (
      <Card className="border-amber-300 bg-amber-50/50">
        <CardContent className="p-4 text-sm text-amber-800">
          Aucun fournisseur SMM n'est configuré (clés API manquantes).
        </CardContent>
      </Card>
    );
  }
  // 1 → full row, 2 → two columns, 3+ → three columns.
  const cols =
    providers.length >= 3 ? "lg:grid-cols-3" : providers.length === 2 ? "lg:grid-cols-2" : "";
  return (
    <div className={`grid grid-cols-1 sm:grid-cols-2 ${cols} gap-3`}>
      {providers.map((p) => (
        <SmmProviderBalanceCard key={p.provider_id} providerId={p.provider_id} />
      ))}
    </div>
  );
};

type AdminUserRow = {
  user_id: string;
  username: string | null;
  email: string | null;
  phone: string | null;
  whatsapp: string | null;
  country: string | null;
  balance: number;
  balance_usd?: number;
  is_active: boolean;
  created_at: string;
  affiliate_earnings?: number;
  role?: "admin" | "user";
  is_main_admin?: boolean;
};

async function adminApiFetch(path: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers || {});
  if (init.body && !(init.body instanceof FormData) && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  // authedFetch injects the auth header, refreshes the JWT proactively, and
  // owns the terminal "session expirée" UX (toast + signOut + redirect).
  const r = await authedFetch(path, { ...init, headers });
  const text = await r.text();
  let body: any = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = { error: text }; }
  if (!r.ok) throw new Error(body?.error || `HTTP ${r.status}`);
  return body;
}

// ---------------------------------------------------------------------------
// Transactions d'un utilisateur (vue admin) — filtre par type et par période
// ---------------------------------------------------------------------------
const UserTransactionsDialog = ({ user, onClose }: { user: AdminUserRow; onClose: () => void }) => {
  const [rows, setRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [type, setType] = useState<"all" | "deposit" | "order" | "refund" | "adjustment" | "commission">("all");
  const [period, setPeriod] = useState<"total" | "today" | "month" | "custom">("total");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [search, setSearch] = useState("");

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const data = await adminApiFetch(`/api/admin/transactions?user_id=${user.user_id}&limit=1000`);
        if (!cancelled) setRows(data.rows || []);
      } catch (err) {
        if (!cancelled) toast.error((err as Error).message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [user.user_id]);

  const now = new Date();
  const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
  const customFrom = dateFrom ? new Date(dateFrom).getTime() : 0;
  const customTo = dateTo ? new Date(dateTo + "T23:59:59").getTime() : Infinity;

  const filtered = rows.filter((r) => {
    const t = new Date(r.created_at).getTime();
    if (period === "today" && t < startOfDay) return false;
    if (period === "month" && t < startOfMonth) return false;
    if (period === "custom") {
      if (dateFrom && t < customFrom) return false;
      if (dateTo && t > customTo) return false;
    }
    if (type !== "all" && r.kind !== type) return false;
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      const haystack = [r.detail, r.reference, r.external_order_id, r.status].filter(Boolean).join(" ").toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });

  const kindLabel = (k: string, amount: number) =>
    k === "order" ? (
      <span className="inline-flex items-center gap-1 text-red-600"><ArrowUpCircle size={12} /> Commande</span>
    ) : k === "refund" ? (
      <span className="inline-flex items-center gap-1 text-purple-600"><RotateCcw size={12} /> Remboursement</span>
    ) : k === "adjustment" ? (
      <span className={`inline-flex items-center gap-1 ${amount < 0 ? "text-red-600" : "text-blue-600"}`}><Wallet size={12} /> Ajustement administrateur</span>
    ) : k === "commission" ? (
      <span className="inline-flex items-center gap-1 text-emerald-600"><Gift size={12} /> Commission parrainage</span>
    ) : (
      <span className="inline-flex items-center gap-1 text-green-600"><ArrowDownCircle size={12} /> Dépôt</span>
    );

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Transactions — {user.username || user.email || user.user_id.slice(0, 8)}</DialogTitle>
          <DialogDescription>
            Solde actuel : <strong>{Number(user.balance).toLocaleString("fr-FR")} XAF</strong>
          </DialogDescription>
        </DialogHeader>

        {/* Filtres période */}
        <div className="flex gap-1.5 flex-wrap items-center">
          {[
            { key: "total", label: "Total" },
            { key: "today", label: "Aujourd'hui" },
            { key: "month", label: "Mois en cours" },
            { key: "custom", label: "Période…" },
          ].map((p) => (
            <button
              key={p.key}
              onClick={() => setPeriod(p.key as any)}
              className={`px-3 py-1.5 rounded-md text-xs border ${
                period === p.key ? "bg-primary text-primary-foreground border-primary" : "bg-background hover:bg-muted"
              }`}
            >
              {p.label}
            </button>
          ))}
          {period === "custom" && (
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-xs text-muted-foreground">Du</span>
              <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="text-xs border rounded-md px-2 py-1.5 bg-background" />
              <span className="text-xs text-muted-foreground">au</span>
              <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="text-xs border rounded-md px-2 py-1.5 bg-background" />
            </div>
          )}
        </div>

        {/* Filtres type */}
        <div className="flex gap-1 flex-wrap">
          {[
            { key: "all", label: "Tous" },
            { key: "deposit", label: "Dépôts" },
            { key: "order", label: "Commandes" },
            { key: "refund", label: "Remboursements" },
            { key: "adjustment", label: "Ajustements" },
            { key: "commission", label: "Commissions" },
          ].map((t) => (
            <button
              key={t.key}
              onClick={() => setType(t.key as any)}
              className={`px-2.5 py-1.5 rounded-md text-xs border ${
                type === t.key ? "bg-secondary border-secondary text-secondary-foreground" : "bg-background hover:bg-muted"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* Barre de recherche */}
        <div className="relative">
          <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none" />
          <input
            type="text"
            placeholder="Rechercher par détail, N° commande, référence…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full pl-8 pr-3 py-1.5 text-xs border rounded-md bg-background focus:outline-none focus:ring-1 focus:ring-primary"
          />
          {search && (
            <button onClick={() => setSearch("")} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground">
              <X size={12} />
            </button>
          )}
        </div>

        {loading ? (
          <LogoLoader />
        ) : filtered.length === 0 ? (
          <p className="text-center text-sm text-muted-foreground py-8">Aucune transaction pour ces filtres.</p>
        ) : (
          <div className="border rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-muted/60">
                  <tr className="text-left">
                    <th className="px-3 py-2 font-medium whitespace-nowrap">Date</th>
                    <th className="px-3 py-2 font-medium whitespace-nowrap">Type</th>
                    <th className="px-3 py-2 font-medium whitespace-nowrap">N° / Réf.</th>
                    <th className="px-3 py-2 font-medium">Détail</th>
                    <th className="px-3 py-2 font-medium text-right whitespace-nowrap">Montant</th>
                    <th className="px-3 py-2 font-medium text-right whitespace-nowrap">Solde avant</th>
                    <th className="px-3 py-2 font-medium text-right whitespace-nowrap">Solde après</th>
                    <th className="px-3 py-2 font-medium whitespace-nowrap">Statut</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((r) => {
                    const isOrder = r.kind === "order";
                    const m = isOrder
                      ? orderStatusMap[r.status] || { label: r.status, color: "bg-gray-100 text-gray-700" }
                      : r.kind === "refund"
                      ? { label: "Remboursé", color: "bg-purple-100 text-purple-700" }
                      : paymentStatusMap[r.status] || { label: r.status, color: "bg-gray-100 text-gray-700" };
                    const sign = isOrder || Number(r.amount) < 0 ? "−" : "+";
                    const colorClass =
                      isOrder ? "text-red-600" :
                      r.kind === "refund" ? "text-purple-600" :
                      r.kind === "commission" ? "text-emerald-600" :
                      r.kind === "adjustment" ? (Number(r.amount) < 0 ? "text-red-600" : "text-blue-600") : "text-green-600";
                    return (
                      <tr key={r.id} className="border-t hover:bg-muted/30">
                        <td className="px-3 py-2 whitespace-nowrap text-muted-foreground">
                          {new Date(r.created_at).toLocaleString("fr-FR", {
                            day: "2-digit", month: "2-digit", year: "2-digit",
                            hour: "2-digit", minute: "2-digit",
                          })}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap">{kindLabel(r.kind, Number(r.amount))}</td>
                        <td className="px-3 py-2 whitespace-nowrap font-mono text-xs text-muted-foreground">
                          {r.reference || "—"}
                        </td>
                        <td className="px-3 py-2 truncate max-w-[200px]">
                          {r.detail}
                        </td>
                        <td className={`px-3 py-2 text-right font-semibold whitespace-nowrap ${colorClass}`}>
                          {sign}{r.kind === "deposit" && r.currency ? `${Math.abs(Number(r.amount)).toLocaleString("fr-FR")} ${r.currency}` : fmtTxAmount(Math.abs(Number(r.amount)), r.kind, r.country, r.currency)}
                        </td>
                        <td className="px-3 py-2 text-right whitespace-nowrap text-muted-foreground">
                          {r.balance_before != null ? `${Number(r.balance_before).toLocaleString("fr-FR")} XAF` : "—"}
                        </td>
                        <td className="px-3 py-2 text-right whitespace-nowrap text-muted-foreground">
                          {r.balance_after != null ? `${Number(r.balance_after).toLocaleString("fr-FR")} XAF` : "—"}
                        </td>
                        <td className="px-3 py-2">
                          <span className={`px-2 py-0.5 rounded-full font-medium ${m.color}`}>{m.label}</span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
};

const AdminUsers = () => {
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [editing, setEditing] = useState<AdminUserRow | null>(null);
  const [form, setForm] = useState<Partial<AdminUserRow>>({});
  const [saving, setSaving] = useState(false);
  const [pwOpen, setPwOpen] = useState(false);
  const [pw, setPw] = useState("");
  const [pwSaving, setPwSaving] = useState(false);

  const [minBalanceFilter, setMinBalanceFilter] = useState(false);
  const [countryFilter, setCountryFilter] = useState("");
  const [roleFilter, setRoleFilter] = useState<"" | "admin" | "user">("");
  const [isMainAdmin, setIsMainAdmin] = useState(false);
  const [txUser, setTxUser] = useState<AdminUserRow | null>(null);

  // Confirmation par code avant toute action sensible sur un utilisateur.
  // `codePrompt.run(code)` exécute l'action une fois le code saisi.
  const [codePrompt, setCodePrompt] = useState<null | { label: string; run: (code: string) => Promise<void> }>(null);
  const [codeInput, setCodeInput] = useState("");
  const [codeBusy, setCodeBusy] = useState(false);

  const confirmCode = async () => {
    if (!codePrompt || !codeInput.trim()) return;
    setCodeBusy(true);
    try {
      await codePrompt.run(codeInput.trim());
      setCodePrompt(null);
      setCodeInput("");
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setCodeBusy(false);
    }
  };

  const [totals, setTotals] = useState<{ total_balance: number; user_count: number; updated_at: number } | null>(null);
  const totalsSeqRef = useRef(0);
  const totalsMountedRef = useRef(true);

  const loadTotals = async () => {
    const seq = ++totalsSeqRef.current;
    try {
      const data = await adminApiFetch(`/api/admin/users/total-balance`);
      if (!totalsMountedRef.current || seq !== totalsSeqRef.current) return;
      setTotals({
        total_balance: Number(data.total_balance) || 0,
        user_count: Number(data.user_count) || 0,
        updated_at: Date.now(),
      });
    } catch {
      /* silent */
    }
  };

  const load = async (q = search) => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (q) params.set("search", q);
      params.set("limit", "2000");
      const data = await adminApiFetch(`/api/admin/users?${params.toString()}`);
      setUsers(data.users || []);
      setIsMainAdmin(!!data.requester_is_main_admin);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  // Filtres client-side (appliqués après chargement complet)
  const displayedUsers = users.filter(u => {
    if (roleFilter && (u.role || "user") !== roleFilter) return false;
    if (countryFilter && u.country?.toUpperCase() !== countryFilter) return false;
    if (minBalanceFilter) {
      const localAmt = fromFcfaAdmin(Number(u.balance), u.country);
      if (localAmt < 10) return false;
    }
    return true;
  });

  // Liste des pays présents dans la base (pour le sélecteur)
  const presentCountries = Array.from(new Set(users.map(u => u.country?.toUpperCase()).filter(Boolean) as string[]))
    .sort((a, b) => {
      const na = KNOWN_COUNTRIES.find(c => c.code === a)?.name ?? a;
      const nb = KNOWN_COUNTRIES.find(c => c.code === b)?.name ?? b;
      return na.localeCompare(nb, "fr");
    });

  useEffect(() => { load(""); loadTotals(); }, []);

  useEffect(() => {
    const interval = window.setInterval(loadTotals, 15_000);
    return () => {
      totalsMountedRef.current = false;
      window.clearInterval(interval);
    };
  }, []);

  const onSearch = (e: React.FormEvent) => {
    e.preventDefault();
    setSearch(searchInput.trim());
    load(searchInput.trim());
  };

  const openEdit = (u: AdminUserRow) => {
    setEditing(u);
    setForm({
      username: u.username || "",
      email: u.email || "",
      phone: u.phone || "",
      whatsapp: u.whatsapp || "",
      country: u.country || "",
      balance: u.balance,
      balance_usd: u.balance_usd ?? 0,
      is_active: u.is_active,
    });
  };

  const save = async (code: string) => {
    if (!editing) return;
    setSaving(true);
    try {
      const result = await adminApiFetch(`/api/admin/users/${editing.user_id}`, {
        method: "PATCH",
        headers: { "X-Admin-Action-Code": code },
        body: JSON.stringify(form),
      });
      setUsers(previous => previous.map(user =>
        user.user_id === editing.user_id ? { ...user, ...form, email: result.email } : user
      ));
      toast.success(result.verificationRequired
        ? "Nouvel e-mail enregistré. Un code de confirmation a été envoyé à cette adresse."
        : "Utilisateur mis à jour");
      setEditing(null);
      load();
    } finally {
      setSaving(false);
    }
  };

  const resetPassword = async (code: string) => {
    if (!editing) return;
    setPwSaving(true);
    try {
      await adminApiFetch(`/api/admin/users/${editing.user_id}/password`, {
        method: "POST",
        headers: { "X-Admin-Action-Code": code },
        body: JSON.stringify({ password: pw }),
      });
      toast.success("Mot de passe modifié");
      setPw("");
      setPwOpen(false);
    } finally {
      setPwSaving(false);
    }
  };

  const toggleActive = async (u: AdminUserRow, code: string) => {
    await adminApiFetch(`/api/admin/users/${u.user_id}`, {
      method: "PATCH",
      headers: { "X-Admin-Action-Code": code },
      body: JSON.stringify({ is_active: !u.is_active }),
    });
    toast.success(u.is_active ? "Compte désactivé" : "Compte activé");
    load();
  };

  return (
    <div className="space-y-4">
      <Card className="bg-blue-600 text-white border-blue-600">
        <CardContent className="p-5 flex items-center gap-4 flex-wrap">
          <div className="w-12 h-12 rounded-full bg-white/20 flex items-center justify-center shrink-0">
            <Wallet size={22} />
          </div>
          <div className="flex-1 min-w-[180px]">
            <p className="text-xs opacity-80 uppercase tracking-wide">Solde total des utilisateurs</p>
            <p className="text-3xl font-bold">
              {totals ? totals.total_balance.toLocaleString("fr-FR") : "…"} XAF
            </p>
            <p className="text-xs opacity-80 mt-0.5">
              {totals ? `${totals.user_count.toLocaleString("fr-FR")} compte(s)` : "Chargement…"}
              {totals && (
                <span className="ml-2">· mis à jour {new Date(totals.updated_at).toLocaleTimeString("fr-FR")}</span>
              )}
            </p>
          </div>
          <Button variant="secondary" size="sm" onClick={() => loadTotals()}
            className="bg-white/20 hover:bg-white/30 text-white border-white/30">
            <RefreshCw size={14} className="mr-1" /> Rafraîchir
          </Button>
        </CardContent>
      </Card>
      <form onSubmit={onSearch} className="flex gap-2">
        <div className="relative flex-1">
          <Search size={14} className="absolute left-2 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder="Rechercher (nom, email, téléphone)…"
            value={searchInput}
            onChange={e => setSearchInput(e.target.value)}
            className="pl-7 h-9"
          />
        </div>
        <Button type="submit" size="sm" variant="outline">Rechercher</Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => { setSearchInput(""); setSearch(""); load(""); }}>
          <RefreshCw size={14} />
        </Button>
      </form>

      {/* Filtres */}
      <div className="flex flex-wrap gap-2 items-center">
        {/* Filtre pays */}
        <select
          value={countryFilter}
          onChange={e => setCountryFilter(e.target.value)}
          className="h-8 text-xs rounded-md border border-input bg-background px-2 pr-6 text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
        >
          <option value="">🌍 Tous les pays</option>
          {presentCountries.map(code => {
            const name = KNOWN_COUNTRIES.find(c => c.code === code)?.name ?? code;
            return <option key={code} value={code}>{name} ({code})</option>;
          })}
        </select>

        {/* Filtre rôle (les autres admins ne voient jamais l'admin principal — filtré côté serveur) */}
        <select
          value={roleFilter}
          onChange={e => setRoleFilter(e.target.value as "" | "admin" | "user")}
          className="h-8 text-xs rounded-md border border-input bg-background px-2 pr-6 text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
        >
          <option value="">👥 Tous les rôles</option>
          <option value="user">Utilisateurs</option>
          <option value="admin">Administrateurs</option>
        </select>

        {/* Filtre solde ≥ 10 */}
        <button
          type="button"
          onClick={() => setMinBalanceFilter(v => !v)}
          className={`h-8 text-xs px-3 rounded-md border transition-colors ${
            minBalanceFilter
              ? "bg-primary text-primary-foreground border-primary"
              : "bg-background text-foreground border-input hover:bg-muted"
          }`}
        >
          {minBalanceFilter ? "✓ " : ""}Solde ≥ 10
        </button>

        {(countryFilter || minBalanceFilter || roleFilter) && (
          <button
            type="button"
            onClick={() => { setCountryFilter(""); setMinBalanceFilter(false); setRoleFilter(""); }}
            className="h-8 text-xs px-2 rounded-md text-muted-foreground hover:text-foreground"
          >
            Réinitialiser
          </button>
        )}
      </div>

      <p className="text-sm text-muted-foreground">
        {displayedUsers.length} utilisateur(s)
        {users.length !== displayedUsers.length && ` sur ${users.length}`}
        {search ? ` · recherche : "${search}"` : ""}
        {countryFilter ? ` · ${KNOWN_COUNTRIES.find(c => c.code === countryFilter)?.name ?? countryFilter}` : ""}
        {minBalanceFilter ? " · solde ≥ 10" : ""}
      </p>
      {loading ? (
        <LogoLoader />
      ) : (
        <div className="space-y-3">
          {displayedUsers.map(u => (
            <Card key={u.user_id}>
              <CardContent className="p-4">
                <div className="flex items-center gap-3 flex-wrap">
                  <div className="flex-1 min-w-0 cursor-pointer" onClick={() => setTxUser(u)} title="Voir les transactions de cet utilisateur">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="font-medium text-sm">{u.username || "(sans nom)"}</p>
                      {u.role === "admin" && (
                        <span className={`text-xs px-1.5 py-0.5 rounded-full ${u.is_main_admin ? "bg-purple-100 text-purple-700 border border-purple-300" : "bg-indigo-100 text-indigo-700"}`}>
                          {u.is_main_admin ? "Admin principal" : "Admin"}
                        </span>
                      )}
                      <span className={`text-xs px-1.5 py-0.5 rounded-full ${u.is_active ? "bg-green-100 text-green-700" : "bg-red-100 text-red-700"}`}>
                        {u.is_active ? "Actif" : "Inactif"}
                      </span>
                      {u.created_at && (
                        <span className="text-xs text-muted-foreground">
                          Inscrit le {new Date(u.created_at).toLocaleDateString("fr-FR", { day: "2-digit", month: "short", year: "numeric" })}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-muted-foreground truncate">{u.email || "—"}</p>
                    {u.phone && (
                      <p className="text-xs text-muted-foreground truncate">{u.phone}</p>
                    )}
                    <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                      {u.country ? (
                        <span className="inline-flex items-center gap-1 text-xs px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200">
                          🌍 {u.country.toUpperCase()}
                          {(() => { const n = KNOWN_COUNTRIES.find(c => c.code === u.country?.toUpperCase()); return n ? ` · ${n.name}` : ""; })()}
                        </span>
                      ) : (
                        <span className="text-xs text-muted-foreground italic">Pays inconnu</span>
                      )}
                      {u.country && getCurrencyInfo(u.country) && (
                        <span className="inline-flex items-center text-xs px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-200">
                          {getCurrencyInfo(u.country)!.currency}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    {(() => {
                      const currInfo = getCurrencyInfo(u.country);
                      const currency = currInfo?.currency ?? "XAF";
                      const localAmt = fromFcfaAdmin(Number(u.balance), u.country);
                      const xafAmt = Number(u.balance);
                      const nonCfa = isNonCfaCurrency(currency);
                      return (
                        <>
                          <p className="text-sm font-bold text-primary whitespace-nowrap">
                            {localAmt.toLocaleString("fr-FR")} {currency}
                          </p>
                          {nonCfa && (
                            <p className="text-xs text-muted-foreground whitespace-nowrap">
                              ≈ {xafAmt.toLocaleString("fr-FR")} XAF
                            </p>
                          )}
                        </>
                      );
                    })()}
                  </div>
                  <div className="flex gap-1">
                    <Button size="sm" variant="outline" className="h-8 px-2" onClick={() => setTxUser(u)} title="Transactions">
                      <Receipt size={13} className="mr-1" />Transactions
                    </Button>
                    <Button size="sm" variant="outline" className="h-8 px-2" onClick={() => openEdit(u)}>
                      <Edit2 size={13} className="mr-1" />Modifier
                    </Button>
                    <Button
                      size="sm" variant="outline" className="h-8 px-2"
                      onClick={() => setCodePrompt({
                        label: u.is_active ? `Désactiver le compte de ${u.username || u.email || "cet utilisateur"}` : `Activer le compte de ${u.username || u.email || "cet utilisateur"}`,
                        run: (code) => toggleActive(u, code),
                      })}
                      title={u.is_active ? "Désactiver" : "Activer"}
                    >
                      {u.is_active ? <ToggleRight size={14} className="text-green-600" /> : <ToggleLeft size={14} className="text-red-500" />}
                    </Button>
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
          {displayedUsers.length === 0 && (
            <p className="text-center text-sm text-muted-foreground py-6">
              {users.length > 0 ? "Aucun utilisateur ne correspond aux filtres sélectionnés" : "Aucun utilisateur"}
            </p>
          )}
        </div>
      )}

      {/* Edit dialog */}
      <Dialog open={!!editing} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Modifier l'utilisateur</DialogTitle>
            <DialogDescription>
              {editing?.email || editing?.username || ""}
            </DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="sm:col-span-2">
              <Label className="text-xs">Nom d'utilisateur</Label>
              <Input value={form.username ?? ""} onChange={e => setForm({ ...form, username: e.target.value })} className="h-10 mt-1" />
            </div>
            <div className="sm:col-span-2">
              <Label className="text-xs">Email</Label>
              <Input type="email" data-testid="input-admin-user-email" value={form.email ?? ""} onChange={e => setForm({ ...form, email: e.target.value })} className="h-10 mt-1" />
              <p className="text-xs text-muted-foreground mt-1">Un changement d’adresse coupe les sessions en cours et envoie un nouveau code à confirmer à la nouvelle adresse.</p>
            </div>
            <div>
              <Label className="text-xs">Téléphone</Label>
              <Input value={form.phone ?? ""} onChange={e => setForm({ ...form, phone: e.target.value })} className="h-10 mt-1" />
            </div>
            <div>
              <Label className="text-xs">WhatsApp</Label>
              <Input value={form.whatsapp ?? ""} onChange={e => setForm({ ...form, whatsapp: e.target.value })} className="h-10 mt-1" />
            </div>
            <div>
              <Label className="text-xs">Pays</Label>
              <select
                value={form.country ?? ""}
                onChange={e => setForm({ ...form, country: e.target.value })}
                className="mt-1 h-10 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm focus:outline-none focus:ring-1 focus:ring-ring"
              >
                <option value="">— Non renseigné —</option>
                {KNOWN_COUNTRIES.map(c => (
                  <option key={c.code} value={c.code}>
                    {c.code} — {c.name} {COUNTRY_CURRENCY_MAP[c.code] ? `(${COUNTRY_CURRENCY_MAP[c.code].currency})` : ""}
                  </option>
                ))}
              </select>
              {form.country && getCurrencyInfo(form.country) && (
                <p className="text-xs text-amber-700 mt-1">
                  Devise : <strong>{getCurrencyInfo(form.country)!.currency}</strong> ({getCurrencyInfo(form.country)!.symbol})
                </p>
              )}
            </div>
            <div>
              <Label className="text-xs">Solde (FCFA)</Label>
              <Input type="number" min={0} value={form.balance ?? 0} onChange={e => setForm({ ...form, balance: Number(e.target.value) })} className="h-10 mt-1" />
            </div>
            <div>
              <Label className="text-xs">Solde (USD)</Label>
              <Input type="number" min={0} step="0.01" value={form.balance_usd ?? 0} onChange={e => setForm({ ...form, balance_usd: Number(e.target.value) })} className="h-10 mt-1" />
              <p className="text-[11px] text-muted-foreground mt-1">Solde crypto/USD, séparé du solde FCFA.</p>
            </div>
            <div className="sm:col-span-2 flex items-center gap-2 pt-1">
              <input
                id="is_active"
                type="checkbox"
                checked={!!form.is_active}
                onChange={e => setForm({ ...form, is_active: e.target.checked })}
                className="h-4 w-4"
              />
              <Label htmlFor="is_active" className="text-sm cursor-pointer">Compte actif</Label>
            </div>
          </div>
          <DialogFooter className="flex-col sm:flex-row gap-2 sm:gap-2">
            <Button variant="outline" size="sm" onClick={() => { setPw(""); setPwOpen(true); }} className="sm:mr-auto">
              Réinitialiser le mot de passe
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setEditing(null)}>Annuler</Button>
            <Button
              size="sm"
              onClick={() => setCodePrompt({ label: "Enregistrer les modifications de l'utilisateur", run: save })}
              disabled={saving}
            >
              {saving ? "Enregistrement…" : "Enregistrer"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Password reset dialog */}
      <Dialog open={pwOpen} onOpenChange={(o) => { setPwOpen(o); if (!o) setPw(""); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Réinitialiser le mot de passe</DialogTitle>
            <DialogDescription>
              Saisissez le nouveau mot de passe (min. 8 caractères). Transmettez-le à l'utilisateur de manière sécurisée.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label className="text-xs">Nouveau mot de passe</Label>
            <Input
              type="password"
              value={pw}
              onChange={e => setPw(e.target.value)}
              placeholder="••••••••"
              autoComplete="new-password"
              className="h-9"
            />
            <p className="text-xs text-muted-foreground">{pw.length} caractère(s)</p>
          </div>
          <DialogFooter>
            <Button variant="ghost" size="sm" onClick={() => setPwOpen(false)}>Annuler</Button>
            <Button
              size="sm"
              onClick={() => setCodePrompt({ label: "Réinitialiser le mot de passe de l'utilisateur", run: resetPassword })}
              disabled={pwSaving || pw.length < 8}
            >
              {pwSaving ? "Modification…" : "Modifier le mot de passe"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Confirmation par code avant action sensible */}
      <Dialog open={!!codePrompt} onOpenChange={(o) => { if (!o) { setCodePrompt(null); setCodeInput(""); } }}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Code de confirmation requis</DialogTitle>
            <DialogDescription>{codePrompt?.label}</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label className="text-xs">Code de confirmation</Label>
            <Input
              type="password"
              value={codeInput}
              onChange={e => setCodeInput(e.target.value)}
              placeholder="••••••"
              autoComplete="off"
              className="h-9"
              onKeyDown={(e) => { if (e.key === "Enter" && codeInput.trim() && !codeBusy) confirmCode(); }}
            />
            <p className="text-xs text-muted-foreground">
              Ce code est défini par l'administrateur principal et vérifié côté serveur.
            </p>
          </div>
          <DialogFooter>
            <Button variant="ghost" size="sm" onClick={() => { setCodePrompt(null); setCodeInput(""); }}>Annuler</Button>
            <Button size="sm" onClick={confirmCode} disabled={codeBusy || !codeInput.trim()}>
              {codeBusy ? "Vérification…" : "Confirmer"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Transactions de l'utilisateur */}
      {txUser && <UserTransactionsDialog user={txUser} onClose={() => setTxUser(null)} />}
    </div>
  );
};

const STATUSES = ["pending", "processing", "completed", "partial", "canceled", "refunded", "failed"];
const STATUS_LABELS: Record<string, string> = {
  pending: "En attente", processing: "En cours", completed: "Terminé",
  partial: "Partiel", canceled: "Annulé", cancelled: "Annulé",
  refunded: "Remboursé", failed: "Échoué",
};
const STATUS_STYLES: Record<string, string> = {
  pending: "bg-yellow-100 text-yellow-800 border-yellow-300",
  processing: "bg-blue-100 text-blue-800 border-blue-300",
  completed: "bg-green-100 text-green-800 border-green-300",
  partial: "bg-orange-100 text-orange-800 border-orange-300",
  canceled: "bg-gray-100 text-gray-800 border-gray-300",
  cancelled: "bg-gray-100 text-gray-800 border-gray-300",
  refunded: "bg-purple-100 text-purple-800 border-purple-300",
  failed: "bg-red-100 text-red-800 border-red-300",
};

const AdminOrders = () => {
  const [orders, setOrders] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [period, setPeriod] = useState<"all" | "today" | "month" | "year">("all");
  const [statusF, setStatusF] = useState<string>("all");
  const [q, setQ] = useState("");
  const [usernames, setUsernames] = useState<Record<string, string>>({});
  const refreshInFlightRef = useRef(false);

  const load = async (silent = false) => {
    if (refreshInFlightRef.current) return;
    refreshInFlightRef.current = true;
    if (!silent) setLoading(true);
    try {
      const journal = await adminApiFetch("/api/admin/transactions?limit=1000&type=order");
      const list: any[] = (journal.rows || []).map((row: any) => ({
        ...row,
        id: String(row.id).replace(/^o-/, ""),
        price: row.amount,
        external_order_id: row.reference || row.order_number || null,
        order_number: String(row.order_number || row.reference || row.local_order_id || ""),
        service_name: row.detail,
      }));
      setOrders((prev) => sameRowsSnapshot(prev, list, ["id", "status", "price"]) ? prev : list);

      const map: Record<string, string> = {};
      for (const order of list) map[order.user_id] = order.user_label || order.user_email || String(order.user_id).slice(0, 8);
      setUsernames(map);
    } catch (err) {
      if (!silent) {
        setOrders([]);
        setUsernames({});
        toast.error(`Impossible de charger toutes les commandes : ${(err as Error).message}`);
      }
    } finally {
      if (!silent) setLoading(false);
      refreshInFlightRef.current = false;
    }
  };

  useEffect(() => { load(); }, []);

  useEffect(() => {
    const id = window.setInterval(() => { void load(true); }, 30_000);
    return () => window.clearInterval(id);
  }, []);

  const REFUND_STATUSES = new Set(["canceled", "cancelled", "failed", "refunded"]);

  const updateStatus = async (id: string, status: string) => {
    const shouldRefund = REFUND_STATUSES.has(status.toLowerCase());

    // The server only exposes safe provider synchronization/refund actions;
    // arbitrary status edits are not accepted by the cookie API.
    if (!shouldRefund) {
      toast.error("La modification manuelle de statut n'est pas disponible.");
      return;
    }

    if (shouldRefund) {
      try {
        const result = await adminForceOrderRefund(id);
        if (result.refunded && result.refunded_amount) {
          toast.success(`Statut mis à jour · Remboursement de ${result.refunded_amount.toLocaleString()} FCFA crédité à l'utilisateur.`);
        } else if (result.error) {
          toast.warning(`Statut mis à jour, mais remboursement échoué : ${result.error}`);
        } else {
          toast.success("Statut mis à jour (commande déjà remboursée ou montant nul).");
        }
      } catch {
        toast.warning("Statut mis à jour, mais erreur lors du remboursement. Vérifiez manuellement.");
      }
    } else {
      toast.success("Statut mis à jour");
    }
  };

  const filtered = useMemo(() => {
    const now = new Date();
    const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
    const startOfYear = new Date(now.getFullYear(), 0, 1).getTime();
    const ql = q.trim().toLowerCase();

    return orders.filter((o) => {
      const t = new Date(o.created_at).getTime();
      if (period === "today" && t < startOfDay) return false;
      if (period === "month" && t < startOfMonth) return false;
      if (period === "year" && t < startOfYear) return false;
      if (statusF !== "all") {
        const s = (o.status || "").toLowerCase();
        const norm = s === "cancelled" ? "canceled" : s;
        if (norm !== statusF) return false;
      }
      if (ql) {
        const hay = `${o.id} ${o.order_number || ""} ${o.external_order_id || ""} ${o.service_name || ""} ${o.link || ""} ${usernames[o.user_id] || ""}`.toLowerCase();
        if (!hay.includes(ql)) return false;
      }
      return true;
    });
  }, [orders, period, statusF, q, usernames]);

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: orders.length };
    for (const o of orders) {
      const s = (o.status || "").toLowerCase();
      const norm = s === "cancelled" ? "canceled" : s;
      c[norm] = (c[norm] || 0) + 1;
    }
    return c;
  }, [orders]);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <p className="text-sm text-muted-foreground">
          {filtered.length} sur {orders.length} commande{orders.length > 1 ? "s" : ""}
        </p>
        <Button variant="outline" size="sm" onClick={() => void load(true)}><RefreshCw size={14} className="mr-1" />Actualiser</Button>
      </div>

      <Card>
        <CardContent className="p-3 space-y-3">
          <div className="flex flex-wrap gap-2">
            {([
              ["all", "Toutes les périodes"],
              ["today", "Aujourd'hui"],
              ["month", "Ce mois"],
              ["year", "Cette année"],
            ] as const).map(([k, label]) => (
              <button
                key={k}
                onClick={() => setPeriod(k)}
                className={`px-3 py-1.5 rounded-md text-xs border ${
                  period === k ? "bg-primary text-primary-foreground border-primary" : "bg-background text-muted-foreground border-border hover:bg-muted"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap gap-2">
            {(["all", ...STATUSES] as string[]).map((k) => (
              <button
                key={k}
                onClick={() => setStatusF(k)}
                className={`px-3 py-1.5 rounded-md text-xs border inline-flex items-center gap-1.5 ${
                  statusF === k ? "bg-primary text-primary-foreground border-primary" : "bg-background text-muted-foreground border-border hover:bg-muted"
                }`}
              >
                {k === "all" ? "Tous" : STATUS_LABELS[k] || k}
                <span className={`text-[10px] px-1.5 rounded ${statusF === k ? "bg-white/20" : "bg-muted"}`}>
                  {counts[k] ?? 0}
                </span>
              </button>
            ))}
          </div>

          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Rechercher par ID, lien, service, utilisateur..."
            className="w-full h-9 px-3 text-sm rounded-md border bg-background"
          />
        </CardContent>
      </Card>

      {loading && orders.length === 0 ? (
        <LogoLoader />
      ) : filtered.length === 0 ? (
        <p className="text-center text-sm text-muted-foreground py-8">Aucune commande pour ces filtres.</p>
      ) : (
        <div className="space-y-3">
          {filtered.map(o => {
            const s = (o.status || "").toLowerCase();
            return (
              <Card key={o.id}>
                <CardContent className="p-4">
                  <div className="flex items-start gap-3 flex-wrap">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="font-medium text-sm">{o.service_name}</p>
                        <span className={`text-[11px] px-2 py-0.5 rounded-full border ${STATUS_STYLES[s] || "bg-gray-100 text-gray-800 border-gray-300"}`}>
                          {STATUS_LABELS[s] || o.status}
                        </span>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {o.service_category} · {Number(o.quantity).toLocaleString()} unités · {Number(o.price).toLocaleString()} FCFA
                      </p>
                      <p className="text-xs text-muted-foreground truncate">🔗 <a href={o.link} target="_blank" rel="noreferrer" className="text-primary hover:underline">{o.link}</a></p>
                      <div className="flex gap-3 mt-1 flex-wrap text-[11px] text-muted-foreground">
                        <span>👤 {usernames[o.user_id] || o.user_id?.slice(0, 8) || "—"}</span>
                        <span>📅 {new Date(o.created_at).toLocaleDateString("fr-FR")} {new Date(o.created_at).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}</span>
                        {o.order_number && <span className="font-mono">N° commande #{o.order_number}</span>}
                      </div>
                    </div>
                    <select
                      value={s === "cancelled" ? "canceled" : s}
                      onChange={e => updateStatus(o.id, e.target.value)}
                      className="text-xs border rounded px-2 py-1 bg-background"
                    >
                      {STATUSES.map(st => <option key={st} value={st}>{STATUS_LABELS[st]}</option>)}
                    </select>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
};

const AdminPayments = () => {
  const [payments, setPayments] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    setLoading(true);
    try {
      const data = await adminApiFetch("/api/admin/deposits?limit=100");
      setPayments((data.deposits || []).map((payment: any) => ({
        ...payment,
        profiles: { username: payment.user_username, email: payment.user_email },
      })));
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const validate = async (payment: any) => {
    if (payment.status === "completed") { toast.error("Déjà validé"); return; }
    try {
      await adminApiFetch(`/api/admin/deposits/${payment.id}/status`, {
        method: "POST",
        body: JSON.stringify({ status: "completed" }),
      });
      toast.success(`Dépôt validé : ${Number(payment.amount).toLocaleString("fr-FR")} ${payment.currency || "XAF"}`);
      load();
    } catch (err: any) {
      toast.error(err?.message || "Erreur lors de la validation");
    }
  };

  const reject = async (id: string) => {
    try {
      await adminApiFetch(`/api/admin/deposits/${id}/status`, {
        method: "POST",
        body: JSON.stringify({ status: "rejected" }),
      });
      toast.success("Paiement rejeté");
      load();
    } catch (err: any) {
      toast.error(err?.message || "Erreur lors du rejet");
    }
  };

  // Un dépôt crypto (izipay) crédite le solde USD, séparé du solde FCFA.
  const isCrypto = (p: any) => p.provider === "izipay" || p.currency === "USD" || p.method === "crypto";
  const canAct = (p: any) => (isCrypto(p) ? ["pending", "irregular"].includes(p.status) : p.status === "pending");

  // Validation manuelle d'un dépôt crypto : demande le code d'action admin.
  const [cryptoTarget, setCryptoTarget] = useState<any | null>(null);
  const [actionCode, setActionCode] = useState("");
  const [cryptoAmount, setCryptoAmount] = useState("");
  const [cryptoBusy, setCryptoBusy] = useState(false);
  // Écart de montant : champ vide pour forcer la saisie du montant réellement reçu.
  useEffect(() => {
    if (!cryptoTarget) { setCryptoAmount(""); return; }
    setCryptoAmount(cryptoTarget.status === "irregular" ? "" : String(Number(cryptoTarget.amount)));
  }, [cryptoTarget]);
  const cryptoAmountValue = Number(cryptoAmount.replace(",", "."));
  const cryptoAmountOk = !!cryptoTarget && cryptoAmount.trim() !== "" && Number.isFinite(cryptoAmountValue)
    && cryptoAmountValue > 0 && cryptoAmountValue <= Number(cryptoTarget.amount) + 1e-9;

  const confirmCryptoCredit = async () => {
    if (!cryptoTarget || !actionCode.trim() || !cryptoAmountOk) return;
    setCryptoBusy(true);
    try {
      const r = await adminApiFetch(`/api/admin/deposits/${cryptoTarget.id}/crypto-credit`, {
        method: "POST",
        headers: { "X-Admin-Action-Code": actionCode.trim() },
        body: JSON.stringify({ amount_usd: cryptoAmountValue }),
      });
      toast.success(r.already_credited
        ? "Ce dépôt était déjà crédité"
        : `Solde USD crédité : ${Number(r.amount_usd ?? cryptoAmountValue).toLocaleString("fr-FR", { minimumFractionDigits: 2 })} USD`);
      setCryptoTarget(null); setActionCode("");
      load();
    } catch (err: any) {
      toast.error(err?.message || "Erreur lors du crédit USD");
    } finally {
      setCryptoBusy(false);
    }
  };

  const rejectCrypto = async (id: string) => {
    try {
      await adminApiFetch(`/api/admin/deposits/${id}/crypto-reject`, {
        method: "POST",
        body: JSON.stringify({ status: "rejected" }),
      });
      toast.success("Dépôt crypto rejeté");
      load();
    } catch (err: any) {
      toast.error(err?.message || "Erreur lors du rejet");
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <p className="text-sm text-muted-foreground">{payments.length} paiement(s)</p>
        <Button variant="outline" size="sm" onClick={load}><RefreshCw size={14} className="mr-1" />Actualiser</Button>
      </div>
      {loading ? <LogoLoader /> : (
        <div className="space-y-3">
          {payments.map(p => (
            <Card key={p.id}>
              <CardContent className="p-4 flex items-center gap-3 flex-wrap">
                <div className="flex-1 min-w-0">
                  <p className="font-bold text-sm">
                    {Number(p.amount).toLocaleString("fr-FR", { minimumFractionDigits: p.currency === "USD" ? 2 : 0 })} {p.currency || "XAF"}
                    {isCrypto(p) && <span className="ml-1 text-[10px] font-medium text-violet-600">crypto · solde USD</span>}
                  </p>
                  <p className="text-xs text-muted-foreground">{(p.profiles as any)?.username} · {formatPaymentMethod(p.method)}</p>
                  <p className="text-xs text-muted-foreground">{new Date(p.created_at).toLocaleDateString("fr-FR")}</p>
                  {p.reference && <p className="text-xs text-muted-foreground">Réf: {p.reference}</p>}
                </div>
                <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${p.status === "completed" ? "bg-green-100 text-green-700" : ["rejected", "failed"].includes(p.status) ? "bg-red-100 text-red-700" : p.status === "irregular" ? "bg-orange-100 text-orange-700" : "bg-yellow-100 text-yellow-700"}`}>
                  {p.status === "completed" ? "Validé" : p.status === "rejected" ? "Rejeté" : p.status === "failed" ? "Échec" : p.status === "irregular" ? "Irrégulier" : "En attente"}
                </span>
                {canAct(p) && (
                  <div className="flex gap-1">
                    <Button size="sm" className="h-7 px-2 text-xs" onClick={() => isCrypto(p) ? setCryptoTarget(p) : validate(p)}>Valider</Button>
                    <Button size="sm" variant="destructive" className="h-7 px-2 text-xs" onClick={() => isCrypto(p) ? rejectCrypto(p.id) : reject(p.id)}>Rejeter</Button>
                  </div>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {/* Validation manuelle d'un dépôt crypto → crédit du solde USD */}
      <Dialog open={!!cryptoTarget} onOpenChange={(o) => { if (!o) { setCryptoTarget(null); setActionCode(""); } }}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Créditer le solde USD</DialogTitle>
            <DialogDescription>
              Validation manuelle d'un dépôt crypto, sans attendre la confirmation du service de paiement. Ne le faites que si vous avez vérifié vous-même que le dépôt est bien arrivé.
            </DialogDescription>
          </DialogHeader>
          {cryptoTarget && (
            <div className="space-y-3">
              <div className="rounded-lg bg-muted p-3 text-sm">
                <p className="font-bold">{Number(cryptoTarget.amount).toLocaleString("fr-FR", { minimumFractionDigits: 2 })} USD</p>
                <p className="text-xs text-muted-foreground">{(cryptoTarget.profiles as any)?.username}{cryptoTarget.status === "expired" ? " · dépôt expiré" : cryptoTarget.status === "irregular" ? " · écart de montant" : ""}</p>
                {cryptoTarget.reference && <p className="text-xs text-muted-foreground">Réf: {cryptoTarget.reference}</p>}
              </div>
              <div className="space-y-2">
                <Label className="text-xs">Montant à créditer (USD)</Label>
                <Input
                  type="number" inputMode="decimal" min={0.01} step="0.01" max={Number(cryptoTarget.amount)}
                  value={cryptoAmount}
                  onChange={e => setCryptoAmount(e.target.value)}
                  placeholder={cryptoTarget.status === "irregular" ? "Montant réellement reçu" : ""}
                  className="h-9"
                />
                {cryptoTarget.status === "irregular" ? (
                  <p className="text-xs text-amber-700">Écart de montant : le client n'a pas payé le montant demandé. Saisissez le montant réellement reçu (visible dans votre tableau de bord IziChange Pay), au maximum {Number(cryptoTarget.amount).toLocaleString("fr-FR", { minimumFractionDigits: 2 })} USD.</p>
                ) : (
                  <p className="text-xs text-muted-foreground">Pré-rempli avec le montant demandé. Réduisez-le si vous avez reçu moins.</p>
                )}
                {cryptoAmount.trim() !== "" && !cryptoAmountOk && (
                  <p className="text-xs text-red-600">Montant invalide : entre 0,01 et {Number(cryptoTarget.amount).toLocaleString("fr-FR", { minimumFractionDigits: 2 })} USD.</p>
                )}
              </div>
              <div className="space-y-2">
                <Label className="text-xs">Code de confirmation</Label>
                <Input
                  type="password"
                  value={actionCode}
                  onChange={e => setActionCode(e.target.value)}
                  placeholder="••••••"
                  autoComplete="off"
                  className="h-9"
                  onKeyDown={(e) => { if (e.key === "Enter" && actionCode.trim() && cryptoAmountOk && !cryptoBusy) confirmCryptoCredit(); }}
                />
                <p className="text-xs text-muted-foreground">Le montant est crédité instantanément sur le solde USD du client.</p>
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="ghost" size="sm" onClick={() => { setCryptoTarget(null); setActionCode(""); }}>Annuler</Button>
            <Button size="sm" onClick={confirmCryptoCredit} disabled={cryptoBusy || !actionCode.trim() || !cryptoAmountOk}>
              {cryptoBusy ? "Crédit…" : "Créditer le solde USD"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

// --- SMM Panel pricing editor (admin) ----------------------------------------
const PLATFORM_FILTERS = [
  { key: "all", label: "Tous" },
  { key: "instagram", label: "Instagram", match: /instagram/i },
  { key: "tiktok", label: "TikTok", match: /tiktok|tik tok/i },
  { key: "youtube", label: "YouTube", match: /youtube|yt /i },
  { key: "facebook", label: "Facebook", match: /facebook|fb /i },
  { key: "telegram", label: "Telegram", match: /telegram/i },
  { key: "whatsapp", label: "WhatsApp", match: /whatsapp/i },
  { key: "spotify", label: "Spotify", match: /spotify/i },
  { key: "twitter", label: "Twitter/X", match: /twitter|^x | x$/i },
];

const PAGE_SIZE = 50;

// ---------------------------------------------------------------------------
// Provider config (display order, enabled flag, header texts) editor.
// Each row corresponds to one of the three SMM providers.
// ---------------------------------------------------------------------------
const AdminProvidersConfig = ({ onChanged }: { onChanged?: () => void }) => {
  const [rows, setRows] = useState<AdminProviderConfig[]>([]);
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState<number | null>(null);
  const [drafts, setDrafts] = useState<Record<number, Partial<AdminProviderConfig>>>({});

  const load = async () => {
    setLoading(true);
    try {
      const list = await fetchAdminProviders();
      // Sort by display_order so the admin sees rows in the same order they
      // appear to users on the picker.
      setRows(
        list.sort(
          (a, b) =>
            (a.display_order || a.provider_id) - (b.display_order || b.provider_id),
        ),
      );
      setDrafts({});
    } catch (e: any) {
      toast.error(e.message || "Erreur chargement fournisseurs");
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { load(); }, []);

  const setDraft = (id: number, patch: Partial<AdminProviderConfig>) => {
    setDrafts((d) => ({ ...d, [id]: { ...d[id], ...patch } }));
  };

  const save = async (row: AdminProviderConfig) => {
    const draft = drafts[row.provider_id] || {};
    if (Object.keys(draft).length === 0) return;
    setSavingId(row.provider_id);
    try {
      await updateAdminProvider(row.provider_id, {
        display_order: draft.display_order,
        enabled: draft.enabled,
        header_title: draft.header_title,
        header_text: draft.header_text,
      });
      toast.success(`${providerAdminName(row.provider_id)} mis à jour`);
      await load();
      onChanged?.();
      // Notify the dashboard balance row so it re-fetches and re-orders
      // its 3 cards without requiring a tab switch / page reload.
      window.dispatchEvent(new CustomEvent("providers:reordered"));
    } catch (e: any) {
      toast.error(e.message || "Erreur");
    } finally {
      setSavingId(null);
    }
  };

  const v = <K extends keyof AdminProviderConfig>(row: AdminProviderConfig, key: K): AdminProviderConfig[K] => {
    const d = drafts[row.provider_id];
    return (d && d[key] !== undefined ? d[key] : row[key]) as AdminProviderConfig[K];
  };

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">Fournisseurs SMM</CardTitle>
        <p className="text-xs text-muted-foreground">
          Active/désactive un fournisseur, change son ordre d'affichage et personnalise son titre + texte
          d'introduction (vu par tes utilisateurs sur la page « Choisissez votre fournisseur »).
        </p>
      </CardHeader>
      <CardContent className="space-y-3">
        {loading ? (
          <div className="flex justify-center py-6">
            <Loader2 className="animate-spin text-primary" size={20} />
          </div>
        ) : (
          rows.map((row) => {
            const dirty = !!drafts[row.provider_id] && Object.keys(drafts[row.provider_id]!).length > 0;
            return (
              <div key={row.provider_id} className="border rounded-lg p-3 space-y-2 bg-background">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm font-semibold">{providerAdminName(row.provider_id)}</span>
                  <span className="text-[10px] font-mono bg-muted px-1.5 py-0.5 rounded text-muted-foreground">#{row.provider_id}</span>
                  {row.configured ? (
                    <span className="text-[10px] bg-green-100 text-green-700 px-1.5 py-0.5 rounded-full">
                      Clés API en place
                    </span>
                  ) : (
                    <span className="text-[10px] bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded-full">
                      Clés API manquantes — désactivé
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => setDraft(row.provider_id, { enabled: !v(row, "enabled") })}
                    disabled={!row.configured}
                    className={`ml-auto text-xs flex items-center gap-1 px-2 py-1 rounded border ${
                      v(row, "enabled")
                        ? "bg-green-50 border-green-300 text-green-700"
                        : "bg-muted border-border text-muted-foreground"
                    } ${!row.configured ? "opacity-50 cursor-not-allowed" : ""}`}
                  >
                    {v(row, "enabled") ? <ToggleRight size={14} /> : <ToggleLeft size={14} />}
                    {v(row, "enabled") ? "Activé" : "Désactivé"}
                  </button>
                </div>

                <div className="grid sm:grid-cols-[120px_1fr] gap-2 items-center">
                  <Label className="text-xs">Ordre d'affichage</Label>
                  <select
                    className="h-8 text-sm border rounded-md px-2 bg-background"
                    value={String(v(row, "display_order") ?? row.provider_id)}
                    onChange={(e) => setDraft(row.provider_id, { display_order: Number(e.target.value) })}
                  >
                    <option value="1">1 (premier)</option>
                    <option value="2">2</option>
                    <option value="3">3</option>
                    <option value="4">4</option>
                    <option value="5">5 (dernier)</option>
                  </select>
                </div>
                <p className="text-[11px] text-muted-foreground -mt-1">
                  Choisir un emplacement déjà pris échangera automatiquement les deux fournisseurs.
                </p>

                <div className="grid sm:grid-cols-[120px_1fr] gap-2 items-center">
                  <Label className="text-xs">Titre header</Label>
                  <Input
                    className="h-8"
                    value={String(v(row, "header_title") ?? "")}
                    onChange={(e) => setDraft(row.provider_id, { header_title: e.target.value })}
                    placeholder={providerAdminName(row.provider_id)}
                  />
                </div>

                <div className="grid sm:grid-cols-[120px_1fr] gap-2 items-start">
                  <Label className="text-xs pt-2">Texte header</Label>
                  <textarea
                    rows={2}
                    className="w-full text-sm border rounded-md px-2 py-1.5 bg-background"
                    value={String(v(row, "header_text") ?? "")}
                    onChange={(e) => setDraft(row.provider_id, { header_text: e.target.value })}
                    placeholder="Phrase courte affichée sous le titre"
                  />
                </div>

                <div className="flex justify-end">
                  <Button
                    size="sm"
                    onClick={() => save(row)}
                    disabled={!dirty || savingId === row.provider_id}
                  >
                    <Save size={13} className="mr-1" />
                    Enregistrer
                  </Button>
                </div>
              </div>
            );
          })
        )}
      </CardContent>
    </Card>
  );
};

const AdminServicesTab = () => {
  const [providerId, setProviderId] = useState<1 | 3 | 4 | 5>(1);
  const [bump, setBump] = useState(0);
  return (
    <div className="space-y-4">
      <AdminProvidersConfig onChanged={() => setBump((n) => n + 1)} />

      <div className="flex flex-wrap gap-2">
        {[1, 3, 4, 5].map((id) => (
          <button
            key={id}
            onClick={() => setProviderId(id as 1 | 3 | 4 | 5)}
            className={`px-3 py-1.5 rounded-md text-sm border ${
              providerId === id
                ? "bg-primary text-primary-foreground border-primary"
                : "bg-background hover:bg-muted"
            }`}
          >
            {providerAdminName(id)}
          </button>
        ))}
      </div>

      <AdminServices key={`${providerId}-${bump}`} providerId={providerId} />
    </div>
  );
};

const AdminServices = ({ providerId = 1 }: { providerId?: number }) => {
  const [services, setServices] = useState<SmmService[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [platform, setPlatform] = useState("all");
  const [showCustomOnly, setShowCustomOnly] = useState(false);
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<number | null>(null);
  const [priceInput, setPriceInput] = useState("");
  const [savingId, setSavingId] = useState<number | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      const data = await fetchAdminSmmPricing(providerId);
      setServices(data);
    } catch (e: any) {
      toast.error(e.message || "Erreur de chargement");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, [providerId]);
  useEffect(() => { setPage(1); }, [search, platform, showCustomOnly, providerId]);

  const filtered = services.filter((s) => {
    if (showCustomOnly && !s.price_is_custom) return false;
    if (platform !== "all") {
      const def = PLATFORM_FILTERS.find((p) => p.key === platform);
      if (def?.match && !def.match.test(`${s.category} ${s.name}`)) return false;
    }
    if (search.trim()) {
      const q = search.toLowerCase();
      if (!s.name.toLowerCase().includes(q) && !s.category.toLowerCase().includes(q) && String(s.service) !== q) {
        return false;
      }
    }
    return true;
  });

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const pageSlice = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const startEdit = (s: SmmService) => {
    setEditing(s.service);
    setPriceInput(String(s.price_fcfa));
  };

  const savePrice = async (s: SmmService) => {
    const p = Number(priceInput);
    if (!Number.isFinite(p) || p < 0) { toast.error("Prix invalide"); return; }
    setSavingId(s.service);
    try {
      await updateAdminSmmPricing(s.service, { price_fcfa: Math.round(p) }, providerId);
      setServices((prev) => prev.map((x) => x.service === s.service ? { ...x, price_fcfa: Math.round(p), price_is_custom: true } : x));
      setEditing(null);
      toast.success("Prix mis à jour");
    } catch (e: any) {
      toast.error(e.message || "Erreur");
    } finally {
      setSavingId(null);
    }
  };

  const toggleHidden = async (s: SmmService) => {
    setSavingId(s.service);
    try {
      await updateAdminSmmPricing(s.service, { hidden: !s.hidden, price_fcfa: s.price_fcfa }, providerId);
      setServices((prev) => prev.map((x) => x.service === s.service ? { ...x, hidden: !s.hidden } : x));
    } catch (e: any) {
      toast.error(e.message || "Erreur");
    } finally {
      setSavingId(null);
    }
  };

  const toggleFeatured = async (s: SmmService) => {
    setSavingId(s.service);
    try {
      await updateAdminSmmPricing(s.service, { featured: !s.featured, price_fcfa: s.price_fcfa }, providerId);
      setServices((prev) => prev.map((x) => x.service === s.service ? { ...x, featured: !s.featured } : x));
      toast.success(s.featured ? "Retiré des services rapides" : "Mis en avant comme service rapide");
    } catch (e: any) {
      toast.error(e.message || "Erreur");
    } finally {
      setSavingId(null);
    }
  };

  const resetPrice = async (s: SmmService) => {
    if (!confirm(`Réinitialiser le prix de "${s.name.slice(0, 60)}" au prix par défaut ?`)) return;
    setSavingId(s.service);
    try {
      await resetAdminSmmPricing(s.service, providerId);
      await load();
      toast.success("Prix réinitialisé");
    } catch (e: any) {
      toast.error(e.message || "Erreur");
    } finally {
      setSavingId(null);
    }
  };

  return (
    <div className="space-y-4">
      <SmmProviderBalanceCard providerId={providerId} />

      <div className="flex flex-wrap items-center gap-2 justify-between">
        <div>
          <p className="text-sm font-medium">{services.length.toLocaleString()} services — {providerAdminName(providerId)}</p>
          <p className="text-xs text-muted-foreground">{services.filter((s) => s.price_is_custom).length} avec prix personnalisé</p>
        </div>
        <div className="flex items-center gap-2">
          {providerId === 4 && (
            <Button
              variant="outline"
              size="sm"
              onClick={async () => {
                const customCount = services.filter((s) => s.price_is_custom).length;
                if (customCount === 0) {
                  toast.info("Aucun prix personnalisé à réajuster");
                  return;
                }
                if (!confirm(
                  `Réajuster les ${customCount} prix personnalisés Peakerr en les multipliant par 1000/700 ≈ 1.4286 ?\n\n` +
                  `Exemple : un prix custom de 700 FCFA deviendra 1000 FCFA.\n\n` +
                  `Cette action est irréversible (il faudrait diviser par 1.4286 pour revenir).`,
                )) return;
                try {
                  const r = await rescaleAdminSmmPricing(4, 1000 / 700);
                  toast.success(`${r.updated} prix Peakerr réajustés`);
                  await load();
                } catch (e: any) {
                  toast.error(e.message || "Erreur lors du réajustement");
                }
              }}
              disabled={loading}
              className="text-xs border-amber-300 text-amber-700 hover:bg-amber-50"
            >
              ×1000/700 prix custom
            </Button>
          )}
          <Button variant="outline" size="sm" onClick={() => load()} disabled={loading}>
            <RefreshCw size={14} className={`mr-1 ${loading ? "animate-spin" : ""}`} />Actualiser
          </Button>
        </div>
      </div>

      {/* Filters */}
      <Card>
        <CardContent className="p-3 space-y-3">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" size={16} />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Rechercher un service (nom, catégorie ou ID)…"
              className="pl-9"
            />
          </div>
          <div className="flex flex-wrap gap-1.5">
            {PLATFORM_FILTERS.map((p) => (
              <button
                key={p.key}
                onClick={() => setPlatform(p.key)}
                className={`px-2.5 py-1 rounded-md text-xs border ${
                  platform === p.key ? "bg-primary text-primary-foreground border-primary" : "bg-background hover:bg-muted"
                }`}
              >
                {p.label}
              </button>
            ))}
            <button
              onClick={() => setShowCustomOnly((v) => !v)}
              className={`px-2.5 py-1 rounded-md text-xs border ml-2 ${
                showCustomOnly ? "bg-amber-500 text-white border-amber-500" : "bg-background hover:bg-muted"
              }`}
            >
              ⭐ Prix personnalisés
            </button>
          </div>
        </CardContent>
      </Card>

      {loading ? (
        <LogoLoader />
      ) : (
        <>
          <p className="text-xs text-muted-foreground">
            {filtered.length.toLocaleString()} résultat(s) — page {page}/{totalPages}
          </p>
          <div className="space-y-2">
            {pageSlice.map((s) => (
              <Card key={s.service} className={s.hidden ? "opacity-60 border-dashed" : ""}>
                <CardContent className="p-3">
                  <div className="flex items-start gap-3 flex-wrap">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-[10px] font-mono bg-muted px-1.5 py-0.5 rounded">#{s.service}</span>
                        <span className="text-[10px] bg-muted px-1.5 py-0.5 rounded-full">{s.category}</span>
                        {s.price_is_custom && (
                          <span className="text-[10px] bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded-full">⭐ Personnalisé</span>
                        )}
                        {s.featured && (
                          <span className="text-[10px] bg-amber-100 text-amber-700 px-1.5 py-0.5 rounded-full">⚡ Rapide</span>
                        )}
                        {s.hidden && (
                          <span className="text-[10px] bg-red-100 text-red-700 px-1.5 py-0.5 rounded-full">Masqué</span>
                        )}
                      </div>
                      <p className="font-medium text-sm mt-1 leading-snug">{s.name}</p>
                      <p className="text-[11px] text-muted-foreground mt-0.5">
                        Min {Number(s.min).toLocaleString()} · Max {Number(s.max).toLocaleString()} · Coût fournisseur ${Number(s.rate).toFixed(4)} / 1k
                      </p>
                    </div>

                    <div className="flex items-center gap-2">
                      {editing === s.service ? (
                        <>
                          <div className="flex items-center gap-1">
                            <Input
                              type="number"
                              min={0}
                              value={priceInput}
                              onChange={(e) => setPriceInput(e.target.value)}
                              className="h-8 w-24"
                              autoFocus
                            />
                            <span className="text-xs text-muted-foreground whitespace-nowrap">F/1k</span>
                          </div>
                          <Button size="sm" className="h-8 px-2" onClick={() => savePrice(s)} disabled={savingId === s.service}>
                            <Save size={13} />
                          </Button>
                          <Button size="sm" variant="ghost" className="h-8 px-2" onClick={() => setEditing(null)}>
                            <X size={13} />
                          </Button>
                        </>
                      ) : (
                        <>
                          <div className="text-right">
                            <p className="text-sm font-bold text-primary whitespace-nowrap">
                              {s.price_fcfa.toLocaleString()} FCFA
                            </p>
                            <p className="text-[10px] text-muted-foreground">par 1 000</p>
                          </div>
                          <Button size="sm" variant="outline" className="h-8 px-2" onClick={() => startEdit(s)} title="Modifier le prix">
                            <Edit2 size={13} />
                          </Button>
                          {s.price_is_custom && (
                            <Button size="sm" variant="outline" className="h-8 px-2" onClick={() => resetPrice(s)} title="Réinitialiser au prix par défaut">
                              <RotateCcw size={13} />
                            </Button>
                          )}
                          <Button
                            size="sm"
                            variant="outline"
                            className={`h-8 px-2 ${s.featured ? "border-amber-400 bg-amber-50" : ""}`}
                            onClick={() => toggleFeatured(s)}
                            disabled={savingId === s.service}
                            title={s.featured ? "Retirer de \"Rapide\"" : "Marquer comme service rapide"}
                          >
                            <span className="text-[12px]">{s.featured ? "⚡" : "○"}</span>
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-8 px-2"
                            onClick={() => toggleHidden(s)}
                            disabled={savingId === s.service}
                            title={s.hidden ? "Afficher" : "Masquer"}
                          >
                            {s.hidden ? <ToggleLeft size={14} className="text-red-500" /> : <ToggleRight size={14} className="text-green-600" />}
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))}
            {pageSlice.length === 0 && (
              <p className="text-center text-sm text-muted-foreground py-8">Aucun service ne correspond aux filtres.</p>
            )}
          </div>

          {totalPages > 1 && (
            <div className="flex justify-center items-center gap-2 pt-2">
              <Button size="sm" variant="outline" onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page === 1}>
                ← Précédent
              </Button>
              <span className="text-xs text-muted-foreground">{page} / {totalPages}</span>
              <Button size="sm" variant="outline" onClick={() => setPage((p) => Math.min(totalPages, p + 1))} disabled={page === totalPages}>
                Suivant →
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
};

const SECTION_LABELS: Record<string, string> = {
  hero: "🖼️ Section Hero (page d'accueil)",
  services: "📱 Section Services",
  "fonctionnalités": "⚡ Fonctionnalités",
  tarifs: "💰 Tarifs",
  footer: "🦶 Pied de page",
  navigation: "🧭 Navigation",
  auth_login: "🔐 Page de connexion",
  auth_signup: "📝 Page d'inscription",
};

const AdminContent = () => {
  const [content, setContent] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [urlErrors, setUrlErrors] = useState<Record<string, boolean>>({});
  const [uploading, setUploading] = useState<string | null>(null);

  const uploadImage = async (item: any, file: File) => {
    if (!file.type.startsWith("image/")) {
      toast.error("Le fichier doit être une image.");
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      toast.error("Image trop lourde (5 Mo max).");
      return;
    }
    setUploading(item.id);
    try {
      throw new Error("L'import d'images n'est pas encore fourni par l'API MySQL. Utilisez une URL d'image.");
    } catch (e: any) {
      toast.error(e?.message || "Échec du téléversement");
    } finally {
      setUploading(null);
    }
  };

  const load = async () => {
    setLoading(true);
    try {
      const data = await adminApiFetch("/api/admin/site-content");
      setContent(data.content || []);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const update = (id: string, value: string) => {
    setContent(content.map(c => c.id === id ? { ...c, value } : c));
    setUrlErrors(prev => ({ ...prev, [id]: false }));
  };

  const save = async (item: any) => {
    setSaving(item.id);
    try {
      await adminApiFetch(`/api/admin/site-content/${encodeURIComponent(item.key)}`, {
        method: "PUT",
        body: JSON.stringify({ section: item.section, label: item.label, value: item.value, type: item.type }),
      });
      invalidateSiteContentCache();
      setSaved(item.id);
      setTimeout(() => setSaved(null), 2000);
      toast.success(`✅ "${item.label}" mis à jour`);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setSaving(null);
    }
  };

  const grouped = content.reduce((acc: any, c) => {
    if (!acc[c.section]) acc[c.section] = [];
    acc[c.section].push(c);
    return acc;
  }, {});

  const imageCount = content.filter(c => c.type === "image").length;
  const textCount = content.filter(c => c.type === "text").length;

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-4 flex-wrap">
        <div className="flex items-center gap-2 text-sm text-muted-foreground bg-muted px-3 py-1.5 rounded-full">
          <Image size={14} /> {imageCount} image(s)
        </div>
        <div className="flex items-center gap-2 text-sm text-muted-foreground bg-muted px-3 py-1.5 rounded-full">
          <Type size={14} /> {textCount} texte(s)
        </div>
        <p className="text-xs text-muted-foreground">Collez une URL d'image pour remplacer les visuels du site.</p>
      </div>

      {loading ? (
        <LogoLoader />
      ) : (
        Object.entries(grouped).map(([section, items]: [string, any]) => (
          <Card key={section}>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-semibold">
                {SECTION_LABELS[section] || section}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-5">
              {items.map((item: any) => (
                <div key={item.id} className="space-y-2">
                  <div className="flex items-center gap-2">
                    {item.type === "image"
                      ? <Image size={13} className="text-accent" />
                      : <Type size={13} className="text-muted-foreground" />
                    }
                    <Label className="text-xs font-medium">{item.label}</Label>
                    <span className={`text-xs px-1.5 py-0.5 rounded-full ${item.type === "image" ? "bg-accent/10 text-accent" : "bg-muted text-muted-foreground"}`}>
                      {item.type === "image" ? "Image" : "Texte"}
                    </span>
                  </div>

                  {item.type === "image" && (
                    <div className="flex gap-3 items-start">
                      <div className="shrink-0 w-24 h-16 rounded-lg border border-border bg-muted overflow-hidden flex items-center justify-center">
                        {item.value && !urlErrors[item.id] ? (
                          <img
                            src={item.value}
                            alt={item.label}
                            className="w-full h-full object-cover"
                            onError={() => setUrlErrors(prev => ({ ...prev, [item.id]: true }))}
                          />
                        ) : (
                          <div className="text-center text-muted-foreground">
                            <Image size={20} className="mx-auto mb-1 opacity-40" />
                            <p className="text-xs opacity-60">{urlErrors[item.id] ? "URL invalide" : "Aucune image"}</p>
                          </div>
                        )}
                      </div>
                      <div className="flex-1 space-y-2">
                        {/* Bouton upload — méthode principale */}
                        <div>
                          <input
                            type="file"
                            accept="image/*"
                            id={`file-${item.id}`}
                            className="hidden"
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              if (f) uploadImage(item, f);
                              e.target.value = "";
                            }}
                          />
                          <label
                            htmlFor={`file-${item.id}`}
                            className={`inline-flex items-center gap-2 px-3 h-9 rounded-md bg-primary text-primary-foreground text-sm font-medium cursor-pointer hover:opacity-90 transition ${uploading === item.id ? "opacity-60 cursor-wait" : ""}`}
                          >
                            {uploading === item.id ? (
                              <><RefreshCw size={13} className="animate-spin" /> Téléversement…</>
                            ) : (
                              <><Image size={13} /> Téléverser une image</>
                            )}
                          </label>
                          <p className="text-[11px] text-muted-foreground mt-1">
                            JPG / PNG / WebP — 5 Mo max. Utilisez une URL tant que l'API d'import n'est pas disponible.
                          </p>
                        </div>

                        {/* Champ URL — méthode avancée (optionnelle) */}
                        <details className="text-xs">
                          <summary className="cursor-pointer text-muted-foreground hover:text-foreground transition">
                            Ou utiliser une URL externe
                          </summary>
                          <div className="flex gap-2 mt-2">
                            <Input
                              value={item.value}
                              onChange={e => update(item.id, e.target.value)}
                              placeholder="https://exemple.com/image.jpg"
                              className={`h-9 text-sm ${urlErrors[item.id] ? "border-red-400" : ""}`}
                            />
                            <Button
                              size="sm"
                              className="h-9 px-3 shrink-0"
                              onClick={() => save(item)}
                              disabled={saving === item.id}
                            >
                              {saved === item.id
                                ? <CheckCircle2 size={14} className="text-green-300" />
                                : saving === item.id
                                ? <RefreshCw size={13} className="animate-spin" />
                                : <Save size={13} />
                              }
                            </Button>
                          </div>
                        </details>
                      </div>
                    </div>
                  )}

                  {item.type === "text" && (
                    <div className="flex gap-2">
                      <Input
                        value={item.value}
                        onChange={e => update(item.id, e.target.value)}
                        className="flex-1 h-9 text-sm"
                      />
                      <Button
                        size="sm"
                        className="h-9 px-3 shrink-0"
                        onClick={() => save(item)}
                        disabled={saving === item.id}
                      >
                        {saved === item.id
                          ? <CheckCircle2 size={14} className="text-green-300" />
                          : saving === item.id
                          ? <RefreshCw size={13} className="animate-spin" />
                          : <Save size={13} />
                        }
                      </Button>
                    </div>
                  )}
                </div>
              ))}
            </CardContent>
          </Card>
        ))
      )}
    </div>
  );
};

// =====================================================================
// ADMIN — Section "Devises" : taux de conversion configurables
// =====================================================================

interface CurrencyRate {
  country: string;
  name: string;
  currency: string;
  symbol: string;
  fcfaPerUnit: number;
  default: number;
}

// Currencies displayed in USD rate editor (code → display label)
const USD_RATE_CURRENCIES: { code: string; label: string }[] = [
  { code: "XAF", label: "XAF (Cameroun, Tchad…)" },
  { code: "XOF", label: "XOF (Sénégal, CI, Mali…)" },
  { code: "CDF", label: "CDF (Congo RDC)" },
  { code: "GMD", label: "GMD (Gambie)" },
  { code: "GNF", label: "GNF (Guinée Conakry)" },
];

type UsdRateMap = Record<"default" | "peakerr", Record<string, number>>;

const DEFAULT_USD_RATES: UsdRateMap = {
  default:  { XAF: 900,  XOF: 1000, GMD: 73, CDF: 8100, GNF: 7300 },
  peakerr:  { XAF: 1000, XOF: 1111, GMD: 80, CDF: 9000, GNF: 9000 },
};

const AdminCurrencies = () => {
  // --- non-CFA deposit rates (CDF, GNF, GMD) ---
  const [rates, setRates] = useState<CurrencyRate[]>([]);
  const [loading, setLoading] = useState(true);
  const [editValues, setEditValues] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  // --- USD→local service pricing rates ---
  const [usdRates, setUsdRates] = useState<UsdRateMap>(DEFAULT_USD_RATES);
  const [usdDefaults, setUsdDefaults] = useState<UsdRateMap>(DEFAULT_USD_RATES);
  const [usdEdit, setUsdEdit] = useState<Record<string, Record<string, string>>>({
    default: Object.fromEntries(Object.entries(DEFAULT_USD_RATES.default).map(([k, v]) => [k, String(v)])),
    peakerr: Object.fromEntries(Object.entries(DEFAULT_USD_RATES.peakerr).map(([k, v]) => [k, String(v)])),
  });
  const [usdLoading, setUsdLoading] = useState(true);
  const [usdSaving, setUsdSaving] = useState(false);
  const [usdSaved, setUsdSaved] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const data = await authedFetch("/api/admin/currencies");
      const json = await data.json();
      const rs: CurrencyRate[] = json.rates ?? [];
      setRates(rs);
      const vals: Record<string, string> = {};
      for (const r of rs) vals[r.country] = String(r.fcfaPerUnit);
      setEditValues(vals);
    } catch {
      toast.error("Impossible de charger les taux");
    } finally {
      setLoading(false);
    }
  };

  const loadUsd = async () => {
    setUsdLoading(true);
    try {
      const data = await authedFetch("/api/admin/usd-rates");
      const json = await data.json();
      const r: UsdRateMap = json.rates ?? DEFAULT_USD_RATES;
      const d: UsdRateMap = json.defaults ?? DEFAULT_USD_RATES;
      setUsdRates(r);
      setUsdDefaults(d);
      setUsdEdit({
        default: Object.fromEntries(Object.entries(r.default).map(([k, v]) => [k, String(v)])),
        peakerr: Object.fromEntries(Object.entries(r.peakerr).map(([k, v]) => [k, String(v)])),
      });
    } catch {
      toast.error("Impossible de charger les taux USD");
    } finally {
      setUsdLoading(false);
    }
  };

  useEffect(() => { load(); loadUsd(); }, []);

  const save = async (country: string) => {
    const raw = editValues[country] ?? "";
    const val = parseFloat(raw.replace(",", "."));
    if (!Number.isFinite(val) || val <= 0) {
      toast.error("Taux invalide — entrez un nombre positif");
      return;
    }
    setSaving(country);
    try {
      const r = await authedFetch("/api/admin/currencies", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ country, fcfaPerUnit: val }),
      });
      if (!r.ok) {
        const j = await r.json().catch(() => ({}));
        toast.error(j.error ?? "Sauvegarde impossible");
        return;
      }
      setRates(prev => prev.map(rt => rt.country === country ? { ...rt, fcfaPerUnit: val } : rt));
      setSaved(country);
      setTimeout(() => setSaved(null), 2000);
      toast.success(`Taux ${country} mis à jour`);
    } catch {
      toast.error("Erreur réseau");
    } finally {
      setSaving(null);
    }
  };

  const reset = async (country: string, defaultRate: number) => {
    setSaving(country);
    try {
      const r = await authedFetch(`/api/admin/currencies/${country}`, { method: "DELETE" });
      if (!r.ok) {
        const j = await r.json().catch(() => ({}));
        toast.error(j.error ?? "Réinitialisation impossible");
        return;
      }
      setRates(prev => prev.map(rt => rt.country === country ? { ...rt, fcfaPerUnit: defaultRate } : rt));
      setEditValues(prev => ({ ...prev, [country]: String(defaultRate) }));
      setSaved(country);
      setTimeout(() => setSaved(null), 2000);
      toast.success(`Taux ${country} réinitialisé`);
    } catch {
      toast.error("Erreur réseau");
    } finally {
      setSaving(null);
    }
  };

  const saveUsd = async () => {
    const newRates: UsdRateMap = { default: {}, peakerr: {} };
    for (const group of ["default", "peakerr"] as const) {
      for (const { code } of USD_RATE_CURRENCIES) {
        const raw = usdEdit[group]?.[code] ?? "";
        const val = parseFloat(raw.replace(",", "."));
        if (!Number.isFinite(val) || val <= 0) {
          toast.error(`Taux invalide pour ${code} (${group}) — entrez un nombre positif`);
          return;
        }
        newRates[group][code] = val;
      }
    }
    setUsdSaving(true);
    try {
      const r = await authedFetch("/api/admin/usd-rates", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rates: newRates }),
      });
      if (!r.ok) {
        const j = await r.json().catch(() => ({}));
        toast.error(j.error ?? "Sauvegarde impossible");
        return;
      }
      setUsdRates(newRates);
      setUsdSaved(true);
      setTimeout(() => setUsdSaved(false), 2500);
      toast.success("Tarifs des services mis à jour — visibles immédiatement pour les utilisateurs");
    } catch {
      toast.error("Erreur réseau");
    } finally {
      setUsdSaving(false);
    }
  };

  const resetUsd = async () => {
    setUsdSaving(true);
    try {
      const r = await authedFetch("/api/admin/usd-rates", { method: "DELETE" });
      if (!r.ok) {
        toast.error("Réinitialisation impossible");
        return;
      }
      setUsdRates(DEFAULT_USD_RATES);
      setUsdEdit({
        default: Object.fromEntries(Object.entries(DEFAULT_USD_RATES.default).map(([k, v]) => [k, String(v)])),
        peakerr: Object.fromEntries(Object.entries(DEFAULT_USD_RATES.peakerr).map(([k, v]) => [k, String(v)])),
      });
      toast.success("Taux USD remis aux valeurs par défaut");
    } catch {
      toast.error("Erreur réseau");
    } finally {
      setUsdSaving(false);
    }
  };

  const isModified = (r: CurrencyRate) => {
    const v = parseFloat((editValues[r.country] ?? "").replace(",", "."));
    return Number.isFinite(v) && Math.abs(v - r.fcfaPerUnit) > 1e-9;
  };

  const isCustom = (r: CurrencyRate) => Math.abs(r.fcfaPerUnit - r.default) > 1e-9;

  const isUsdModified = () => {
    for (const group of ["default", "peakerr"] as const) {
      for (const { code } of USD_RATE_CURRENCIES) {
        const current = usdRates[group]?.[code] ?? 0;
        const edited = parseFloat((usdEdit[group]?.[code] ?? "").replace(",", "."));
        if (Number.isFinite(edited) && Math.abs(edited - current) > 0.001) return true;
      }
    }
    return false;
  };

  const isUsdCustom = () => {
    for (const group of ["default", "peakerr"] as const) {
      for (const { code } of USD_RATE_CURRENCIES) {
        const def = usdDefaults[group]?.[code] ?? 0;
        const cur = usdRates[group]?.[code] ?? 0;
        if (Math.abs(cur - def) > 0.001) return true;
      }
    }
    return false;
  };

  return (
    <div className="space-y-4 max-w-2xl">

      {/* ── Tarifs services : 1 USD = X devise ── */}
      <Card>
        <CardHeader>
          <CardTitle className="text-sm flex items-center gap-2">
            Tarifs des services SMM (1 USD = X devise)
            <Button size="sm" variant="ghost" onClick={loadUsd} className="h-7 px-2 ml-auto">
              <RefreshCw size={13} className={usdLoading ? "animate-spin" : ""} />
            </Button>
          </CardTitle>
          <p className="text-xs text-muted-foreground">
            Ces taux définissent le prix affiché aux utilisateurs pour chaque service SMM.
            Une modification est <strong>instantanément visible</strong> sur la page de commande, sans redéploiement.
          </p>
        </CardHeader>
        <CardContent>
          {usdLoading ? <LogoLoader /> : (
            <div className="space-y-5">
              {(["default", "peakerr"] as const).map(group => (
                <div key={group} className="border rounded-lg p-4 space-y-3">
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-sm">
                      {group === "default" ? "Fournisseurs standard (P1, P3, P5)" : "Peakerr (P4)"}
                    </span>
                    {isUsdCustom() && (
                      <span className="inline-flex items-center rounded-full bg-amber-100 text-amber-700 text-[10px] font-medium px-1.5 py-0.5">
                        Personnalisé
                      </span>
                    )}
                  </div>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                    {USD_RATE_CURRENCIES.map(({ code, label }) => (
                      <div key={code}>
                        <Label className="text-xs text-muted-foreground">{label}</Label>
                        <div className="flex items-center gap-1 mt-1">
                          <Input
                            type="number"
                            min="1"
                            step="1"
                            value={usdEdit[group]?.[code] ?? ""}
                            onChange={e => setUsdEdit(prev => ({
                              ...prev,
                              [group]: { ...prev[group], [code]: e.target.value },
                            }))}
                            className="h-8 text-sm"
                            placeholder={String(usdDefaults[group]?.[code] ?? "")}
                          />
                          <span className="text-[10px] text-muted-foreground whitespace-nowrap">{code}</span>
                        </div>
                        <p className="text-[10px] text-muted-foreground mt-0.5">
                          Défaut : {usdDefaults[group]?.[code]}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              ))}

              <div className="flex gap-2 pt-1">
                <Button
                  size="sm"
                  onClick={saveUsd}
                  disabled={usdSaving || !isUsdModified()}
                  className="flex items-center gap-1.5"
                >
                  {usdSaved ? (
                    <><CheckCircle2 size={13} className="text-green-300" /> Sauvegardé</>
                  ) : usdSaving ? (
                    <><RefreshCw size={13} className="animate-spin" /> Sauvegarde…</>
                  ) : (
                    <><Save size={13} /> Sauvegarder les tarifs</>
                  )}
                </Button>
                {isUsdCustom() && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={resetUsd}
                    disabled={usdSaving}
                    className="flex items-center gap-1.5"
                  >
                    <RotateCcw size={13} /> Réinitialiser aux défauts
                  </Button>
                )}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* ── Taux dépôt : 1 devise non-CFA = X FCFA ── */}
      <Card>
        <CardHeader>
          <CardTitle className="text-sm flex items-center gap-2">
            Taux de conversion dépôts (non-CFA)
            <Button size="sm" variant="ghost" onClick={load} className="h-7 px-2 ml-auto">
              <RefreshCw size={13} />
            </Button>
          </CardTitle>
          <p className="text-xs text-muted-foreground">
            Taux de change pour convertir les dépôts reçus en devises hors zone CFA (CDF, GNF, GMD) en FCFA avant de créditer le compte.
          </p>
        </CardHeader>
        <CardContent>
          {loading ? (
            <LogoLoader />
          ) : (
            <div className="space-y-4">
              {rates.map(r => (
                <div key={r.country} className="border rounded-lg p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <span className="font-medium text-sm">{r.name}</span>
                      <span className="ml-2 text-xs text-muted-foreground">{r.currency}</span>
                      {isCustom(r) && (
                        <span className="ml-2 inline-flex items-center rounded-full bg-amber-100 text-amber-700 text-[10px] font-medium px-1.5 py-0.5">
                          Personnalisé
                        </span>
                      )}
                    </div>
                    <span className="text-xs text-muted-foreground">Défaut : {r.default}</span>
                  </div>
                  <div className="text-xs text-muted-foreground">
                    1 {r.symbol} = <strong>{r.fcfaPerUnit}</strong> FCFA&nbsp;
                    (équivalent : 1 FCFA = {r.fcfaPerUnit > 0 ? (1 / r.fcfaPerUnit).toFixed(4) : "—"} {r.symbol})
                  </div>
                  <div className="flex gap-2 items-center">
                    <div className="flex-1">
                      <Label className="text-xs">Nouveau taux (1 {r.symbol} = X FCFA)</Label>
                      <Input
                        type="number"
                        min="0.000001"
                        step="0.0001"
                        value={editValues[r.country] ?? ""}
                        onChange={e => setEditValues(prev => ({ ...prev, [r.country]: e.target.value }))}
                        className="mt-1 h-8 text-sm"
                        placeholder={String(r.default)}
                      />
                    </div>
                    <div className="flex gap-1 self-end">
                      <Button
                        size="sm"
                        className="h-8 px-3"
                        onClick={() => save(r.country)}
                        disabled={saving === r.country || !isModified(r)}
                      >
                        {saved === r.country ? (
                          <CheckCircle2 size={13} className="text-green-300" />
                        ) : saving === r.country ? (
                          <RefreshCw size={13} className="animate-spin" />
                        ) : (
                          <Save size={13} />
                        )}
                      </Button>
                      {isCustom(r) && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-8 px-2"
                          title="Remettre le taux par défaut"
                          onClick={() => reset(r.country, r.default)}
                          disabled={saving === r.country}
                        >
                          <RotateCcw size={13} />
                        </Button>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <div className="rounded-md bg-muted px-4 py-3 text-xs text-muted-foreground space-y-1">
        <p className="font-medium text-foreground">Comment fonctionnent ces taux</p>
        <p><strong>Tarifs services</strong> : multipliés par le taux USD du fournisseur pour calculer le prix affiché à l'utilisateur. Un taux plus élevé = prix plus élevé affiché.</p>
        <p><strong>Taux dépôts</strong> : le solde est toujours stocké en FCFA. Un dépôt en CDF/GNF/GMD est converti en FCFA selon ce taux avant d'être crédité.</p>
      </div>
    </div>
  );
};

// =====================================================================
// ADMIN — Section "Logos opérateurs" : gérer les logos des moyens de paiement
// =====================================================================

interface OperatorLogoItem {
  code: string;
  name: string;
  countries: string[];
  logo_url: string | null;
}

const BRAND_BG: Record<string, string> = {
  mtn: "#FFCB00", orange: "#FF6600", wave: "#1DC8D0",
  moov: "#0066CC", airtel: "#E4002B", free: "#0033AA", tmoney: "#7B1FA2",
};
function getBrandBg(code: string): string {
  const c = code.toLowerCase();
  for (const [brand, bg] of Object.entries(BRAND_BG)) {
    if (c.includes(brand)) return bg;
  }
  return "#475569";
}

const AdminOperatorLogos = () => {
  const [operators, setOperators] = useState<OperatorLogoItem[]>([]);
  const [loading, setLoading] = useState(true);
  // localPreview: object URL created from the selected File (before upload)
  const [localPreviews, setLocalPreviews] = useState<Record<string, string>>({});
  const [selectedFiles, setSelectedFiles] = useState<Record<string, File>>({});
  const [uploading, setUploading] = useState<Record<string, boolean>>({});
  const [deleting, setDeleting] = useState<Record<string, boolean>>({});
  const fileInputRefs = useRef<Record<string, HTMLInputElement | null>>({});

  const load = async (force = false) => {
    setLoading(true);
    try {
      const r = await authedFetch(`/api/admin/operator-logos${force ? "?refresh=1" : ""}`);
      const d = await r.json();
      if (r.ok && d.operators) {
        setOperators(d.operators as OperatorLogoItem[]);
      } else {
        toast.error(d.error || "Impossible de charger les logos");
      }
    } catch {
      toast.error("Erreur réseau");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(); }, []);

  // Clean up object URLs on unmount to avoid memory leaks
  useEffect(() => {
    const urls = Object.values(localPreviews);
    return () => { urls.forEach(u => URL.revokeObjectURL(u)); };
  }, [localPreviews]);

  const handleFileChange = (code: string, file: File | null) => {
    if (!file) return;
    // Revoke previous object URL for this operator
    if (localPreviews[code]) URL.revokeObjectURL(localPreviews[code]);
    const objectUrl = URL.createObjectURL(file);
    setLocalPreviews(p => ({ ...p, [code]: objectUrl }));
    setSelectedFiles(f => ({ ...f, [code]: file }));
  };

  const uploadLogo = async (code: string) => {
    const file = selectedFiles[code];
    if (!file) { toast.error("Sélectionnez d'abord une image"); return; }
    setUploading(u => ({ ...u, [code]: true }));
    try {
      const formData = new FormData();
      formData.append("logo", file);
      const r = await authedFetch(`/api/admin/operator-logos/${encodeURIComponent(code)}/upload`, {
        method: "POST",
        body: formData,
      });
      const d = await r.json();
      if (r.ok && d.logo_url) {
        setOperators(ops => ops.map(op => op.code === code ? { ...op, logo_url: d.logo_url } : op));
        // Keep local preview pointing at the new remote URL
        if (localPreviews[code]) URL.revokeObjectURL(localPreviews[code]);
        setLocalPreviews(p => { const n = { ...p }; delete n[code]; return n; });
        setSelectedFiles(f => { const n = { ...f }; delete n[code]; return n; });
        toast.success(`Logo ${code} enregistré — visible dans ≤ 30 s`);
      } else {
        toast.error(d.error || "Erreur lors de l'upload");
      }
    } catch {
      toast.error("Erreur réseau");
    } finally {
      setUploading(u => ({ ...u, [code]: false }));
    }
  };

  const deleteLogo = async (code: string) => {
    setDeleting(d => ({ ...d, [code]: true }));
    try {
      const r = await authedFetch(`/api/admin/operator-logos/${encodeURIComponent(code)}`, {
        method: "DELETE",
      });
      const d = await r.json();
      if (r.ok) {
        setOperators(ops => ops.map(op => op.code === code ? { ...op, logo_url: null } : op));
        if (localPreviews[code]) URL.revokeObjectURL(localPreviews[code]);
        setLocalPreviews(p => { const n = { ...p }; delete n[code]; return n; });
        setSelectedFiles(f => { const n = { ...f }; delete n[code]; return n; });
        toast.success(`Logo ${code} supprimé — logo par défaut restauré`);
      } else {
        toast.error(d.error || "Erreur lors de la suppression");
      }
    } catch {
      toast.error("Erreur réseau");
    } finally {
      setDeleting(d => ({ ...d, [code]: false }));
    }
  };

  return (
    <div className="space-y-4 max-w-2xl">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="font-semibold text-sm">Logos des moyens de paiement</h3>
          <p className="text-xs text-muted-foreground mt-0.5">
            Téléchargez une image depuis votre appareil pour chaque opérateur.
            Les changements sont visibles par les utilisateurs dans moins de 30 secondes.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void load(true)} disabled={loading}>
          <RefreshCw size={13} className={loading ? "animate-spin mr-1" : "mr-1"} />
          Rafraîchir
        </Button>
      </div>

      {loading ? (
        <div className="flex justify-center py-12"><LogoLoader /></div>
      ) : operators.length === 0 ? (
        <div className="rounded-lg border p-6 text-center text-sm text-muted-foreground">
          <p>Aucun opérateur disponible (vérifiez la configuration AfribaPay).</p>
        </div>
      ) : (
        <div className="space-y-3">
          {operators.map((op) => {
            const localPreview = localPreviews[op.code];
            const savedUrl = op.logo_url;
            const displayUrl = localPreview || savedUrl || "";
            const hasFile = Boolean(selectedFiles[op.code]);

            return (
              <Card key={op.code}>
                <CardContent className="p-4">
                  <div className="flex items-center gap-4">
                    {/* Logo preview — 64×64 square */}
                    <button
                      type="button"
                      title="Cliquer pour choisir une image"
                      onClick={() => fileInputRefs.current[op.code]?.click()}
                      className="shrink-0 rounded-xl border-2 border-dashed border-border hover:border-primary transition-colors overflow-hidden flex items-center justify-center cursor-pointer relative group"
                      style={{ width: 64, height: 64, background: displayUrl ? "#f8fafc" : getBrandBg(op.code) }}
                    >
                      {displayUrl ? (
                        <img
                          src={displayUrl}
                          alt={op.name}
                          className="w-full h-full object-contain"
                          onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = "none"; }}
                        />
                      ) : (
                        <span className="text-white font-bold text-xs text-center px-1 leading-tight">
                          {op.name.slice(0, 6)}
                        </span>
                      )}
                      <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center rounded-xl">
                        <Image size={18} className="text-white" />
                      </div>
                    </button>

                    {/* Hidden file input */}
                    <input
                      type="file"
                      accept="image/png,image/jpeg"
                      className="hidden"
                      ref={el => { fileInputRefs.current[op.code] = el; }}
                      onChange={(e) => handleFileChange(op.code, e.target.files?.[0] ?? null)}
                    />

                    {/* Info + actions */}
                    <div className="flex-1 min-w-0 space-y-2">
                      <div>
                        <p className="font-semibold text-sm">{op.name}</p>
                        <p className="text-xs text-muted-foreground truncate">
                          {op.code} · {op.countries.slice(0, 3).join(", ")}
                          {op.countries.length > 3 ? ` +${op.countries.length - 3}` : ""}
                        </p>
                        {hasFile && (
                          <p className="text-xs text-amber-600 font-medium mt-0.5 flex items-center gap-1">
                            <Image size={11} /> {selectedFiles[op.code]?.name} — prêt à enregistrer
                          </p>
                        )}
                        {!hasFile && savedUrl && (
                          <p className="text-xs text-green-600 font-medium mt-0.5 flex items-center gap-1">
                            <CheckCircle2 size={11} /> Logo personnalisé actif
                          </p>
                        )}
                      </div>

                      <div className="flex gap-2 flex-wrap">
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-8 px-3 text-xs"
                          onClick={() => fileInputRefs.current[op.code]?.click()}
                        >
                          <Image size={12} className="mr-1" />
                          {savedUrl ? "Changer" : "Choisir une image"}
                        </Button>
                        {hasFile && (
                          <Button
                            size="sm"
                            className="h-8 px-3 text-xs"
                            onClick={() => uploadLogo(op.code)}
                            disabled={uploading[op.code]}
                          >
                            {uploading[op.code]
                              ? <Loader2 size={12} className="animate-spin mr-1" />
                              : <Save size={12} className="mr-1" />}
                            Enregistrer
                          </Button>
                        )}
                        {savedUrl && !hasFile && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-8 px-3 text-xs text-destructive hover:text-destructive"
                            onClick={() => deleteLogo(op.code)}
                            disabled={deleting[op.code]}
                          >
                            {deleting[op.code]
                              ? <Loader2 size={12} className="animate-spin" />
                              : <Trash2 size={12} />}
                          </Button>
                        )}
                      </div>
                    </div>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      <div className="rounded-lg bg-blue-50 dark:bg-blue-900/20 border border-blue-200 p-3 text-xs text-blue-800 dark:text-blue-200 space-y-1">
        <p className="font-semibold">Formats acceptés</p>
        <p>PNG ou JPG — taille maximale 2 Mo.
          Recommandé : fond transparent, dimensions minimales 128×128 px.
          Cliquez directement sur la case du logo ou sur « Choisir une image » pour parcourir vos fichiers.</p>
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------
// AdminLandingLogos — gestion des 6 logos affichés dans le slider de la
// page d'accueil (HeroSection). Réutilise l'endpoint upload existant
// `/api/admin/operator-logos/:code/upload` avec des codes "brand_*" qui ne
// rentrent pas en conflit avec les codes opérateurs par pays.
// ---------------------------------------------------------------------------
const LANDING_BRAND_LIST: { code: string; label: string }[] = [
  { code: "brand_orange", label: "Orange" },
  { code: "brand_mtn",    label: "MTN" },
  { code: "brand_wave",   label: "Wave" },
  { code: "brand_moov",   label: "Moov" },
  { code: "brand_airtel", label: "Airtel" },
  { code: "brand_mpesa",  label: "M-Pesa" },
];

const AdminLandingLogos = () => {
  const [logos, setLogos] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [previews, setPreviews] = useState<Record<string, string>>({});
  const [files, setFiles] = useState<Record<string, File>>({});
  const [uploading, setUploading] = useState<Record<string, boolean>>({});
  const [deleting, setDeleting] = useState<Record<string, boolean>>({});
  const inputRefs = useRef<Record<string, HTMLInputElement | null>>({});

  const load = async () => {
    setLoading(true);
    try {
      const r = await fetch("/api/payments/operator-logos", { cache: "no-store" });
      const d = await r.json();
      setLogos(d.logos || {});
    } catch {
      toast.error("Erreur réseau");
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { void load(); }, []);

  useEffect(() => {
    const urls = Object.values(previews);
    return () => { urls.forEach((u) => URL.revokeObjectURL(u)); };
  }, [previews]);

  const onFile = (code: string, f: File | null) => {
    if (!f) return;
    if (previews[code]) URL.revokeObjectURL(previews[code]);
    setPreviews((p) => ({ ...p, [code]: URL.createObjectURL(f) }));
    setFiles((s) => ({ ...s, [code]: f }));
  };

  const upload = async (code: string) => {
    const f = files[code];
    if (!f) { toast.error("Sélectionnez d'abord une image"); return; }
    setUploading((u) => ({ ...u, [code]: true }));
    try {
      const fd = new FormData();
      fd.append("logo", f);
      const r = await authedFetch(`/api/admin/operator-logos/${encodeURIComponent(code)}/upload`, {
        method: "POST",
        body: fd,
      });
      const d = await r.json();
      if (r.ok && d.logo_url) {
        setLogos((l) => ({ ...l, [code]: d.logo_url }));
        if (previews[code]) URL.revokeObjectURL(previews[code]);
        setPreviews((p) => { const n = { ...p }; delete n[code]; return n; });
        setFiles((s) => { const n = { ...s }; delete n[code]; return n; });
        toast.success(`Logo ${code} enregistré — visible sur l'accueil en ≤ 30 s`);
      } else {
        toast.error(d.error || "Erreur lors de l'upload");
      }
    } catch {
      toast.error("Erreur réseau");
    } finally {
      setUploading((u) => ({ ...u, [code]: false }));
    }
  };

  const remove = async (code: string) => {
    setDeleting((d) => ({ ...d, [code]: true }));
    try {
      const r = await authedFetch(`/api/admin/operator-logos/${encodeURIComponent(code)}`, {
        method: "DELETE",
      });
      const d = await r.json();
      if (r.ok) {
        setLogos((l) => { const n = { ...l }; delete n[code]; return n; });
        toast.success(`Logo ${code} supprimé`);
      } else {
        toast.error(d.error || "Erreur lors de la suppression");
      }
    } catch {
      toast.error("Erreur réseau");
    } finally {
      setDeleting((d) => ({ ...d, [code]: false }));
    }
  };

  return (
    <div className="space-y-4 max-w-2xl border-t pt-6 mt-6">
      <div>
        <h3 className="font-semibold text-sm">Logos page d'accueil (slider)</h3>
        <p className="text-xs text-muted-foreground mt-0.5">
          Ces 6 logos défilent sur la page d'accueil sous le bouton « Créer mon compte ».
          Indépendants des logos opérateurs par pays ci-dessus.
        </p>
      </div>

      {loading ? (
        <div className="flex justify-center py-8"><LogoLoader /></div>
      ) : (
        <div className="space-y-3">
          {LANDING_BRAND_LIST.map((b) => {
            const localPreview = previews[b.code];
            const savedUrl = logos[b.code];
            const displayUrl = localPreview || savedUrl || "";
            const hasFile = Boolean(files[b.code]);
            return (
              <Card key={b.code}>
                <CardContent className="p-3 flex items-center gap-3">
                  <input
                    ref={(el) => { inputRefs.current[b.code] = el; }}
                    type="file"
                    accept="image/png,image/jpeg"
                    className="hidden"
                    onChange={(e) => onFile(b.code, e.target.files?.[0] ?? null)}
                  />
                  <button
                    type="button"
                    onClick={() => inputRefs.current[b.code]?.click()}
                    className="w-14 h-14 rounded-lg bg-slate-50 border flex items-center justify-center shrink-0 hover:bg-slate-100"
                    title="Cliquez pour choisir une image"
                  >
                    {displayUrl ? (
                      <img src={displayUrl} alt={b.label} className="max-w-full max-h-full object-contain" />
                    ) : (
                      <ImageIcon size={20} className="text-muted-foreground" />
                    )}
                  </button>
                  <div className="flex-1 min-w-0">
                    <p className="font-semibold text-sm">{b.label}</p>
                    <p className="text-[10px] text-muted-foreground font-mono">{b.code}</p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-8 px-3 text-xs"
                      onClick={() => inputRefs.current[b.code]?.click()}
                    >
                      <Image size={12} className="mr-1" />
                      {savedUrl ? "Changer" : "Choisir"}
                    </Button>
                    {hasFile && (
                      <Button
                        size="sm"
                        className="h-8 px-3 text-xs"
                        onClick={() => upload(b.code)}
                        disabled={uploading[b.code]}
                      >
                        {uploading[b.code]
                          ? <Loader2 size={12} className="animate-spin mr-1" />
                          : <Save size={12} className="mr-1" />}
                        Enregistrer
                      </Button>
                    )}
                    {savedUrl && !hasFile && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8 px-3 text-xs text-destructive hover:text-destructive"
                        onClick={() => remove(b.code)}
                        disabled={deleting[b.code]}
                      >
                        {deleting[b.code]
                          ? <Loader2 size={12} className="animate-spin" />
                          : <Trash2 size={12} />}
                      </Button>
                    )}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
};

const AdminSettings = () => {
  const [settings, setSettings] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    // Generic settings (including secrets) intentionally have no browser API.
    setSettings([]);
    setLoading(false);
  }, []);

  const update = (key: string, value: string) => {
    setSettings(settings.map(s => s.key === key ? { ...s, value } : s));
  };

  const saveAll = async () => {
    setSaving(true);
    setSaving(false);
    toast.error("Ces paramètres ne peuvent pas être modifiés depuis le navigateur.");
  };

  const LABELS: Record<string, string> = {
    smm_api_url: "URL API SMM",
    smm_api_key: "Clé API SMM",
  };

  return (
    <div className="space-y-4 max-w-xl">
      <AdminTwoFactorSettings />
      <AdminSabitoSettings />
      {loading ? <LogoLoader /> : (
        <>
          <Card>
            <CardHeader><CardTitle className="text-sm">API SMM</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              {settings.filter(s => s.key.startsWith("smm")).map(s => (
                <div key={s.key}>
                  <Label className="text-xs">{LABELS[s.key] || s.key}</Label>
                  <Input value={s.value} onChange={e => update(s.key, e.target.value)} className="mt-1 h-8 text-sm" />
                </div>
              ))}
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle className="text-sm">Mobile Money</CardTitle></CardHeader>
            <CardContent>
              <div className="rounded-md bg-muted px-4 py-3 text-sm text-muted-foreground space-y-1">
                <p className="font-medium text-foreground">Gestion via variables d'environnement</p>
                <p>Les identifiants du prestataire de paiement (<code>AFRIBAPAY_API_USER</code>, <code>AFRIBAPAY_API_KEY</code>, <code>AFRIBAPAY_MERCHANT_KEY</code>) sont configurés en tant que secrets serveur et ne sont pas stockés dans la base de données. La signature du webhook utilise <code>AFRIBAPAY_API_KEY</code> (HMAC-SHA256). La Guinée et la R.D.C. sont exclues de la liste des pays.</p>
              </div>
            </CardContent>
          </Card>
          <Button onClick={saveAll} disabled={saving} className="w-full">
            {saving ? "Enregistrement..." : "Enregistrer tous les paramètres"}
          </Button>
        </>
      )}
    </div>
  );
};

// =====================================================================
// ADMIN — Section "Bonus" : liste filtrée des dépôts + bonus
// =====================================================================

const bonusStatusMap: Record<string, { label: string; color: string }> = {
  credited: { label: "Crédité", color: "bg-green-100 text-green-700" },
  pending: { label: "À créditer", color: "bg-amber-100 text-amber-700" },
  not_eligible: { label: "Non éligible", color: "bg-gray-100 text-gray-600" },
};

type StatusValue = "completed" | "failed" | "rejected" | "pending";
const STATUS_LABEL: Record<StatusValue, string> = {
  completed: "Validé (créditer)",
  pending: "En attente",
  rejected: "Rejeté",
  failed: "Échoué",
};

const AdminBonus = () => {
  const [data, setData] = useState<AdminDepositsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rateOverrides, setRateOverrides] = useState<Record<string, number>>({});

  // Filtres combinables
  const [statusF, setStatusF] = useState<"all" | StatusValue>("all");
  const [bonusF, setBonusF] = useState<"all" | "credited" | "pending" | "not_eligible">("all");
  const [period, setPeriod] = useState<"today" | "7d" | "30d" | "all">("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [search, setSearch] = useState("");
  const [minAmount, setMinAmount] = useState("");
  const [minUserDeposits, setMinUserDeposits] = useState("");

  // Confirmation pour TOUT changement de statut
  const [pendingChange, setPendingChange] = useState<
    | { id: string; nextStatus: StatusValue; current: AdminDeposit }
    | null
  >(null);
  // Confirmation pour crédit bonus manuel
  const [pendingBonus, setPendingBonus] = useState<AdminDeposit | null>(null);

  useEffect(() => {
    authedFetch("/api/admin/currencies")
      .then(r => r.json())
      .then((json: { rates?: Array<{ country: string; fcfaPerUnit: number }> }) => {
        const map: Record<string, number> = {};
        for (const r of json.rates ?? []) map[r.country.toUpperCase()] = r.fcfaPerUnit;
        setRateOverrides(map);
      })
      .catch(() => { /* silent — falls back to defaults */ });
  }, []);

  const load = async () => {
    setLoading(true);
    try {
      const r = await fetchAdminDeposits({
        status: statusF,
        bonus_status: bonusF,
        period,
        from: from || undefined,
        to: to || undefined,
        search: search || undefined,
        min_amount: minAmount ? Number(minAmount) : undefined,
        min_user_deposits: minUserDeposits ? Number(minUserDeposits) : undefined,
        limit: 500,
      });
      setData(r);
    } catch (e: any) {
      toast.error(e.message || "Erreur de chargement");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); /* eslint-disable-next-line */ }, []);
  // Recharger quand on change la période rapide (cohérent avec un comportement de "chip")
  useEffect(() => { load(); /* eslint-disable-next-line */ }, [period]);

  const applyStatusChange = async () => {
    if (!pendingChange) return;
    const { id, nextStatus } = pendingChange;
    setBusyId(id);
    try {
      const r = await adminSetDepositStatus(id, nextStatus);
      if (r.already_credited) {
        toast.info("Ce dépôt était déjà crédité.");
      } else if (nextStatus === "completed") {
        const bonusMsg = r.bonus_credited ? ` (+${r.bonus_credited} FCFA bonus)` : "";
        toast.success(`Dépôt validé${bonusMsg}.`);
      } else {
        toast.success(`Statut changé en « ${STATUS_LABEL[nextStatus]} ».`);
      }
      load();
    } catch (e: any) {
      toast.error(e.message || "Échec du changement de statut");
    } finally {
      setBusyId(null);
      setPendingChange(null);
    }
  };

  const applyCreditBonus = async () => {
    if (!pendingBonus) return;
    const id = pendingBonus.id;
    setBusyId(id);
    try {
      const r = await adminCreditBonus(id);
      if (r.already_credited) toast.info("Bonus déjà crédité.");
      else toast.success(`Bonus de ${r.bonus_credited} FCFA crédité.`);
      load();
    } catch (e: any) {
      toast.error(e.message || "Échec du crédit du bonus");
    } finally {
      setBusyId(null);
      setPendingBonus(null);
    }
  };

  const resetFilters = () => {
    setStatusF("all"); setBonusF("all"); setPeriod("all");
    setFrom(""); setTo(""); setSearch(""); setMinAmount(""); setMinUserDeposits("");
  };

  const c = data?.counters;
  const rule = data?.bonus_rule;

  return (
    <div className="space-y-4">
      <DepositGatewaySettings />
      {/* Bandeau règle */}
      <div className="rounded-lg border-2 border-amber-300 bg-amber-50 p-3 text-sm flex items-start gap-3">
        <Gift size={20} className="text-amber-600 mt-0.5" />
        <div>
          <p className="font-bold">
            Règle : tout dépôt ≥ {(rule?.threshold_fcfa ?? 5000).toLocaleString()} FCFA confirmé
            crédite un bonus de +{(rule?.bonus_fcfa ?? 200).toLocaleString()} FCFA automatiquement.
          </p>
          <p className="text-amber-800/90 text-xs mt-0.5">
            Le bonus est appliqué une seule fois par dépôt (idempotent). Vous pouvez forcer le crédit du bonus pour les dépôts éligibles non encore récompensés.
          </p>
        </div>
      </div>

      {/* Compteurs */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <div className="rounded-lg border bg-card p-3">
          <p className="text-[11px] text-muted-foreground uppercase">Dépôts (filtre)</p>
          <p className="text-xl font-bold mt-1">{(c?.total ?? 0).toLocaleString()}</p>
          <p className="text-[11px] text-muted-foreground">{(c?.total_amount_fcfa ?? 0).toLocaleString()} FCFA</p>
        </div>
        <div className="rounded-lg border bg-card p-3">
          <p className="text-[11px] text-muted-foreground uppercase">Bonus crédités (FCFA)</p>
          <p className="text-xl font-bold mt-1 text-green-600">{(c?.bonus_credited_fcfa ?? 0).toLocaleString()}</p>
          <p className="text-[11px] text-muted-foreground">{(c?.bonus_credited ?? 0).toLocaleString()} dépôt(s)</p>
        </div>
        <div className="rounded-lg border bg-card p-3">
          <p className="text-[11px] text-muted-foreground uppercase">Bonus en attente</p>
          <p className="text-xl font-bold mt-1 text-amber-600">{(c?.bonus_pending ?? 0).toLocaleString()}</p>
        </div>
        <div className="rounded-lg border bg-card p-3">
          <p className="text-[11px] text-muted-foreground uppercase">Éligibles (≥ seuil)</p>
          <p className="text-xl font-bold mt-1">{(c?.bonus_eligible ?? 0).toLocaleString()}</p>
        </div>
        <div className="rounded-lg border bg-card p-3">
          <p className="text-[11px] text-muted-foreground uppercase">Période</p>
          <p className="text-xl font-bold mt-1 capitalize">
            {period === "all" ? "Tous" : period === "today" ? "Aujourd'hui" : period === "7d" ? "7 jours" : "30 jours"}
          </p>
        </div>
      </div>

      {/* Filtres */}
      <Card>
        <CardContent className="p-3 space-y-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-muted-foreground uppercase">
            <Filter size={13} /> Filtres combinables
          </div>

          {/* Période rapide */}
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs text-muted-foreground">Période :</span>
            {(["today", "7d", "30d", "all"] as const).map((p) => (
              <Button
                key={p}
                type="button"
                size="sm"
                variant={period === p ? "default" : "outline"}
                className="h-7 px-2 text-xs"
                onClick={() => setPeriod(p)}
              >
                {p === "today" ? "Aujourd'hui" : p === "7d" ? "7 jours" : p === "30d" ? "30 jours" : "Tous"}
              </Button>
            ))}
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
            <div>
              <Label className="text-xs">Statut paiement</Label>
              <select className="mt-1 w-full text-sm border rounded-md px-2 py-1.5 bg-background" value={statusF} onChange={(e) => setStatusF(e.target.value as any)}>
                <option value="all">Tous</option>
                <option value="completed">Validé</option>
                <option value="pending">En attente</option>
                <option value="rejected">Rejeté</option>
                <option value="failed">Échoué</option>
              </select>
            </div>
            <div>
              <Label className="text-xs">Statut bonus</Label>
              <select className="mt-1 w-full text-sm border rounded-md px-2 py-1.5 bg-background" value={bonusF} onChange={(e) => setBonusF(e.target.value as any)}>
                <option value="all">Tous</option>
                <option value="credited">Crédité</option>
                <option value="pending">À créditer</option>
                <option value="not_eligible">Non éligible</option>
              </select>
            </div>
            <div>
              <Label className="text-xs">Du</Label>
              <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="h-9" />
            </div>
            <div>
              <Label className="text-xs">Au</Label>
              <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="h-9" />
            </div>
            <div>
              <Label className="text-xs">Montant min.</Label>
              <Input type="number" placeholder="ex: 5000" value={minAmount} onChange={(e) => setMinAmount(e.target.value)} className="h-9" />
            </div>
            <div>
              <Label className="text-xs">Dépôts par utilisateur ≥</Label>
              <Input type="number" placeholder="ex: 2" value={minUserDeposits} onChange={(e) => setMinUserDeposits(e.target.value)} className="h-9" />
            </div>
            <div className="md:col-span-2">
              <Label className="text-xs">Recherche (username, email, référence)</Label>
              <Input placeholder="ex: john / john@... / REF-..." value={search} onChange={(e) => setSearch(e.target.value)} className="h-9" />
            </div>
          </div>
          <div className="flex gap-2">
            <Button size="sm" onClick={() => load()} disabled={loading}>
              <Search size={13} className="mr-1" /> Appliquer
            </Button>
            <Button size="sm" variant="outline" onClick={() => { resetFilters(); setTimeout(load, 0); }}>
              <RotateCcw size={13} className="mr-1" /> Réinitialiser
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Liste */}
      <Card>
        <CardContent className="p-0 overflow-x-auto">
          {loading ? (
            <div className="flex justify-center py-10"><Loader2 className="animate-spin opacity-50" /></div>
          ) : !data || data.deposits.length === 0 ? (
            <p className="text-center text-sm text-muted-foreground py-10">Aucun dépôt trouvé pour ces filtres.</p>
          ) : (
            <table className="w-full text-sm">
              <thead className="bg-muted/40 text-xs uppercase">
                <tr>
                  <th className="text-left p-2">Date</th>
                  <th className="text-left p-2">Utilisateur</th>
                  <th className="text-right p-2">Montant</th>
                  <th className="text-center p-2">Statut</th>
                  <th className="text-center p-2">Bonus</th>
                  <th className="text-left p-2">Crédité le</th>
                  <th className="text-left p-2">Référence</th>
                  <th className="text-right p-2">Actions</th>
                </tr>
              </thead>
              <tbody>
                {data.deposits.map((d) => {
                  const eligible = Number(d.amount) >= (data.bonus_rule?.threshold_fcfa ?? 5000);
                  const bs = d.bonus_status || (eligible ? "pending" : "not_eligible");
                  const bm = bonusStatusMap[bs] || { label: bs, color: "bg-gray-100" };
                  const ps = paymentStatusMap[d.status] || { label: d.status, color: "bg-gray-100" };
                  const canRecreditBonus = d.status === "completed" && eligible && bs !== "credited";
                  return (
                    <tr key={d.id} className="border-t hover:bg-muted/20">
                      <td className="p-2 whitespace-nowrap text-xs">{fmtTime(d.created_at)}</td>
                      <td className="p-2 text-xs">
                        <div className="font-medium">{d.user_username || "—"}</div>
                        <div className="text-[11px] text-muted-foreground">{d.user_email || d.user_id.slice(0, 8) + "…"}</div>
                        {d.country && (
                          <div className="flex items-center gap-1 mt-0.5">
                            <span className="text-[11px] px-1 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200">
                              {d.country.toUpperCase()}
                            </span>
                            {d.currency && (
                              <span className="text-[11px] px-1 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-200">
                                {d.currency.toUpperCase()}
                              </span>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="p-2 text-right font-semibold whitespace-nowrap">{fmtDepositAmount(Number(d.amount), d.currency, d.country, rateOverrides)}</td>
                      <td className="p-2 text-center">
                        <span className={`inline-block px-2 py-0.5 rounded text-[11px] ${ps.color}`}>{ps.label}</span>
                      </td>
                      <td className="p-2 text-center">
                        <span className={`inline-block px-2 py-0.5 rounded text-[11px] ${bm.color}`}>
                          {bm.label}{d.bonus_amount ? ` (+${d.bonus_amount})` : ""}
                        </span>
                      </td>
                      <td className="p-2 text-xs text-muted-foreground whitespace-nowrap">
                        {d.bonus_credited_at ? fmtTime(d.bonus_credited_at) : "—"}
                      </td>
                      <td className="p-2 text-xs text-muted-foreground truncate max-w-[140px]">{d.reference || "—"}</td>
                      <td className="p-2 text-right">
                        <div className="flex gap-1 justify-end items-center flex-wrap">
                          {/* Sélecteur générique de statut (avec confirmation) */}
                          <div className="relative inline-flex">
                            <select
                              className="text-xs border rounded-md pl-2 pr-7 py-1 bg-background appearance-none"
                              disabled={busyId === d.id}
                              value={d.status}
                              onChange={(e) => {
                                const next = e.target.value as StatusValue;
                                if (next === d.status) return;
                                setPendingChange({ id: d.id, nextStatus: next, current: d });
                              }}
                              title="Changer le statut"
                            >
                              {(Object.keys(STATUS_LABEL) as StatusValue[]).map((s) => (
                                <option key={s} value={s}>{STATUS_LABEL[s]}</option>
                              ))}
                            </select>
                            <ChevronDown size={12} className="pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2 opacity-60" />
                          </div>
                          {canRecreditBonus && (
                            <Button
                              size="sm"
                              variant="outline"
                              className="border-amber-400 text-amber-700 h-7 px-2"
                              disabled={busyId === d.id}
                              onClick={() => setPendingBonus(d)}
                              title="Créditer le bonus manuellement"
                            >
                              <Gift size={12} className="mr-1" /> Bonus
                            </Button>
                          )}
                          {busyId === d.id && <Loader2 size={12} className="animate-spin opacity-60 ml-1" />}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>

      {/* Confirmation: changement de statut */}
      <AlertDialog open={!!pendingChange} onOpenChange={(o) => !o && setPendingChange(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Confirmer le changement de statut</AlertDialogTitle>
            <AlertDialogDescription>
              {pendingChange && (
                <>
                  Le dépôt de{" "}
                  <strong>{fmt(Number(pendingChange.current.amount))}</strong> de{" "}
                  <strong>
                    {pendingChange.current.user_username
                      || pendingChange.current.user_email
                      || pendingChange.current.user_id.slice(0, 8) + "…"}
                  </strong>{" "}
                  va passer de <em>« {STATUS_LABEL[pendingChange.current.status as StatusValue] || pendingChange.current.status} »</em>{" "}
                  à <strong>« {STATUS_LABEL[pendingChange.nextStatus]} »</strong>.
                  {pendingChange.nextStatus === "completed" && (
                    <span className="block mt-2 text-amber-700">
                      Le solde de l'utilisateur sera crédité (l'opération est idempotente — un dépôt déjà crédité ne sera pas re-crédité).
                      {Number(pendingChange.current.amount) >= (data?.bonus_rule?.threshold_fcfa ?? 5000) &&
                        ` Un bonus de +${(data?.bonus_rule?.bonus_fcfa ?? 200).toLocaleString()} FCFA sera ajouté automatiquement.`}
                    </span>
                  )}
                  {(pendingChange.nextStatus === "rejected" || pendingChange.nextStatus === "failed") &&
                    pendingChange.current.credited_at && (
                      <span className="block mt-2 text-red-600">
                        Attention : ce dépôt a déjà été crédité. Le changement de statut sera refusé pour préserver l'intégrité du solde — un remboursement manuel est nécessaire.
                      </span>
                    )}
                </>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Annuler</AlertDialogCancel>
            <AlertDialogAction onClick={applyStatusChange}>Confirmer</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Confirmation: crédit bonus manuel */}
      <AlertDialog open={!!pendingBonus} onOpenChange={(o) => !o && setPendingBonus(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Créditer le bonus manuellement ?</AlertDialogTitle>
            <AlertDialogDescription>
              {pendingBonus && (
                <>
                  Un bonus de <strong>+{(data?.bonus_rule?.bonus_fcfa ?? 200).toLocaleString()} FCFA</strong> sera crédité au solde de{" "}
                  <strong>
                    {pendingBonus.user_username
                      || pendingBonus.user_email
                      || pendingBonus.user_id.slice(0, 8) + "…"}
                  </strong>{" "}
                  pour le dépôt de <strong>{fmt(Number(pendingBonus.amount))}</strong>.
                  L'opération est idempotente (un seul crédit possible).
                </>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Annuler</AlertDialogCancel>
            <AlertDialogAction onClick={applyCreditBonus}>Créditer</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};

// =============================================================================
// AdminTickets — incoming cancellation / refund / intervention requests sent
// from the user's "Annuler" form on each order. Each ticket carries the
// underlying order metadata so the admin can act on it (cancel at the SMM
// provider + instant refund) directly from the detail panel.
// =============================================================================

const TICKET_ACTION_LABELS: Record<TicketActionType, string> = {
  cancel: "Annulation",
  refund: "Remboursement",
  speed_up: "Accélération",
  other: "Autre",
};

const TICKET_STATUS_STYLES: Record<string, string> = {
  open: "bg-yellow-100 text-yellow-800 border-yellow-300",
  in_progress: "bg-blue-100 text-blue-800 border-blue-300",
  resolved: "bg-green-100 text-green-800 border-green-300",
  closed: "bg-gray-100 text-gray-700 border-gray-300",
};

const TICKET_STATUS_LABELS: Record<string, string> = {
  open: "Ouvert",
  in_progress: "En cours",
  resolved: "Résolu",
  closed: "Fermé",
};

function ticketOrderNumber(ticket: SupportTicket): string | null {
  return ticket.order_number || ticket.order_external_id || ticket.order_local_id || null;
}

function TicketStatusBadge({ status }: { status: string }) {
  return (
    <span
      className={`inline-flex items-center text-[10px] font-medium px-1.5 py-0.5 rounded-full border ${
        TICKET_STATUS_STYLES[status] || "bg-gray-100 text-gray-700 border-gray-300"
      }`}
    >
      {TICKET_STATUS_LABELS[status] || status}
    </span>
  );
}

const AdminTickets = ({ onChanged }: { onChanged?: () => void }) => {
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [response, setResponse] = useState("");
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState<"open" | "all">("open");
  const [search, setSearch] = useState("");
  const [orderStatusMap, setOrderStatusMap] = useState<Record<string, string>>({});
  const [usernames, setUsernames] = useState<Record<string, string>>({});

  // Order statuses that make a ticket irrelevant — the action has already been handled.
  const TERMINAL_ORDER_STATUSES = new Set(["completed", "cancelled", "partial", "refunded"]);

  const resolveUsernames = async (list: SupportTicket[]) => {
    const ids = Array.from(new Set(list.map((t) => t.user_id).filter(Boolean)));
    if (!ids.length) return;
    const response = await adminApiFetch("/api/admin/users?limit=2000");
    const data = response.users?.filter((profile: any) => ids.includes(profile.user_id)) || [];
    if (data.length) {
      const map: Record<string, string> = {};
      for (const p of data) {
        map[p.user_id] = p.username || p.email || p.user_id.slice(0, 8) + "…";
      }
      setUsernames((prev) => ({ ...prev, ...map }));
    }
  };

  /**
   * Fetch the status of every order referenced by the ticket list so we can
   * exclude tickets whose order is already in a terminal state (completed,
   * cancelled, partial, refunded).
   * Uses two lookup strategies:
   *   • `local:` keyed by order_local_id (internal UUID) — preferred
   *   • `ext:`   keyed by order_external_id — fallback when local id absent
   */
  const resolveOrderStatuses = async (list: SupportTicket[]) => {
    const localIds = [
      ...new Set(list.map((t) => t.order_local_id).filter((id): id is string => !!id)),
    ];
    const extIds = [
      ...new Set(
        list
          .filter((t) => !t.order_local_id)
          .map((t) => t.order_external_id)
          .filter((id): id is string => !!id),
      ),
    ];

    const map: Record<string, string> = {};

    try {
      const journal = await adminApiFetch("/api/admin/transactions?limit=1000&type=order");
      for (const row of journal.rows || []) {
        const localId = String(row.id || "").replace(/^o-/, "");
        if (localIds.includes(localId)) map[`local:${localId}`] = row.status;
        const externalId = String(row.reference || "").replace(/^#/, "");
        if (externalId && extIds.includes(externalId)) map[`ext:${externalId}`] = row.status;
      }
    } catch {
      /* non-fatal — worst case tickets remain visible */
    }

    setOrderStatusMap(map);
  };

  const refresh = async () => {
    try {
      const list = await fetchAdminTickets();
      setTickets(list);
      void resolveUsernames(list);
      void resolveOrderStatuses(list);
      onChanged?.();
    } catch (err: any) {
      toast.error(err?.message || "Échec du chargement des tickets");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    refresh();
    const id = setInterval(refresh, 15000);

    return () => {
      clearInterval(id);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const filteredTickets = useMemo(() => {
    let list =
      filter === "open"
        ? tickets.filter((t) => t.status === "open" || t.status === "in_progress")
        : tickets;

    // Hide tickets whose linked order has already been handled (terminal status).
    list = list.filter((t) => {
      const key = t.order_local_id
        ? `local:${t.order_local_id}`
        : t.order_external_id
        ? `ext:${t.order_external_id}`
        : null;
      const orderStatus = key ? orderStatusMap[key] : null;
      return !orderStatus || !TERMINAL_ORDER_STATUSES.has(orderStatus);
    });

    // Search by ticket short-code or order external ID.
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      list = list.filter(
        (t) =>
          t.short_code.toLowerCase().includes(q) ||
          (t.order_external_id || "").toLowerCase().includes(q),
      );
    }

    return list;
  }, [tickets, filter, search, orderStatusMap]); // eslint-disable-line react-hooks/exhaustive-deps

  const active = useMemo(
    () => tickets.find((t) => t.id === activeId) || null,
    [tickets, activeId],
  );

  // Reset the response field whenever the active ticket changes
  useEffect(() => {
    setResponse(active?.admin_response || "");
  }, [activeId]); // eslint-disable-line react-hooks/exhaustive-deps

  const onRespond = async (resolve: boolean) => {
    if (!active) return;
    if (!response.trim() && !resolve) {
      toast.error("Réponse vide");
      return;
    }
    setBusy(true);
    try {
      await adminRespondTicket(active.id, response.trim(), resolve);
      toast.success(resolve ? "Ticket fermé — l'utilisateur voit la réponse" : "Réponse envoyée à l'utilisateur");
      await refresh();
    } catch (err: any) {
      toast.error(err?.message || "Échec");
    } finally {
      setBusy(false);
    }
  };

  const onClose = async () => {
    if (!active) return;
    if (!window.confirm("Fermer définitivement ce ticket ?")) return;
    setBusy(true);
    try {
      await adminCloseTicket(active.id);
      toast.success("Ticket fermé");
      await refresh();
    } catch (err: any) {
      toast.error(err?.message || "Échec");
    } finally {
      setBusy(false);
    }
  };

  const onCancelOrder = async () => {
    if (!active || !active.order_external_id || !active.provider_id) {
      toast.error("Impossible d'annuler : commande ou fournisseur manquant");
      return;
    }
    const confirmMsg =
      "Annuler la commande chez le fournisseur ET rembourser instantanément l'utilisateur ?\n\n" +
      "Cette action est irréversible.";
    if (!window.confirm(confirmMsg)) return;
    setBusy(true);
    try {
      const r = await adminCancelOrder(active.order_external_id, active.provider_id);
      if (r.refunded) {
        toast.success(
          `Remboursé : +${(r.refunded_amount || 0).toLocaleString("fr-FR")} FCFA crédités à l'utilisateur`,
        );
      } else {
        toast.success("Commande mise à jour (déjà remboursée précédemment)");
      }
      if (!r.provider_cancel.ok) {
        toast.warning(
          `Le fournisseur a refusé l'annulation : ${r.provider_cancel.error || "erreur inconnue"}. Le remboursement a été effectué quand même.`,
        );
      }
      // Close the ticket as resolved with a system note
      const note =
        (response ? response + "\n\n" : "") +
        `[Système] Commande annulée chez le fournisseur et utilisateur remboursé${
          r.refunded_amount ? ` de ${r.refunded_amount.toLocaleString("fr-FR")} FCFA` : ""
        }.${r.provider_cancel.ok ? "" : ` Note fournisseur : ${r.provider_cancel.error}`}`;
      await adminRespondTicket(active.id, note, true);
      await refresh();
    } catch (err: any) {
      toast.error(err?.message || "Échec");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid grid-cols-[120px_1fr] sm:grid-cols-[200px_1fr] md:grid-cols-[320px_1fr] gap-2 md:gap-4 h-[75vh]">
      {/* Left: list */}
      <Card className="flex flex-col overflow-hidden">
        <div className="p-1.5 sm:p-2 border-b space-y-1.5">
          <div className="flex flex-wrap gap-1">
            {(["open", "all"] as const).map((k) => (
              <button
                key={k}
                onClick={() => setFilter(k)}
                className={`flex-1 px-2 py-1 rounded text-xs font-medium transition-colors ${
                  filter === k
                    ? "bg-primary text-primary-foreground"
                    : "bg-muted text-muted-foreground hover:bg-muted/70"
                }`}
              >
                {k === "open" ? "À traiter" : "Tous"}
                <span className="ml-1.5 text-[10px] opacity-70">
                  {k === "open"
                    ? tickets.filter((t) => t.status === "open" || t.status === "in_progress").length
                    : tickets.length}
                </span>
              </button>
            ))}
            <Button variant="ghost" size="sm" className="h-7 px-2" onClick={refresh}>
              <RefreshCw size={12} />
            </Button>
          </div>
          {/* Search by ticket code or order number */}
          <div className="relative">
            <Search size={11} className="absolute left-2 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="N° ticket ou commande…"
              className="w-full pl-6 pr-2 py-1 text-[11px] rounded border bg-background focus:outline-none focus:ring-1 focus:ring-primary placeholder:text-muted-foreground"
            />
          </div>
        </div>
        <div className="flex-1 overflow-y-auto">
          {loading ? (
            <div className="flex justify-center py-8"><Loader2 className="animate-spin" size={18} /></div>
          ) : filteredTickets.length === 0 ? (
            <p className="text-xs text-muted-foreground p-4 text-center">Aucun ticket</p>
          ) : (
            filteredTickets.map((t) => (
              <button
                key={t.id}
                onClick={() => setActiveId(t.id)}
                className={`w-full text-left p-2 sm:p-3 border-b hover:bg-muted/50 transition-colors ${
                  activeId === t.id ? "bg-muted" : ""
                }`}
              >
                <div className="flex items-center justify-between gap-1.5 mb-1 flex-wrap">
                  <span className="font-mono text-[10px] sm:text-[11px] font-bold text-primary truncate">{t.short_code}</span>
                  <TicketStatusBadge status={t.status} />
                </div>
                <div className="text-[10px] sm:text-[11px] font-medium text-foreground truncate">
                  {TICKET_ACTION_LABELS[t.action_type]}
                  {ticketOrderNumber(t) && (
                    <span className="hidden sm:inline text-muted-foreground ml-1">
                      · Commande #{ticketOrderNumber(t)}
                    </span>
                  )}
                </div>
                <div className="hidden sm:block text-[10px] text-muted-foreground truncate">
                  {t.service_name || "—"}
                </div>
                <div className="text-[9px] sm:text-[10px] text-muted-foreground mt-1 truncate">
                  {new Date(t.ts).toLocaleDateString("fr-FR")}
                  <span className="hidden sm:inline">{" "}{new Date(t.ts).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}</span>
                </div>
              </button>
            ))
          )}
        </div>
      </Card>

      {/* Right: detail */}
      <Card className="flex flex-col overflow-hidden">
        {!active ? (
          <div className="flex-1 flex items-center justify-center text-sm text-muted-foreground">
            Sélectionnez un ticket à gauche
          </div>
        ) : (
          <div className="flex flex-col h-full">
            <div className="p-4 border-b space-y-2">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-sm font-bold text-primary">{active.short_code}</span>
                  <TicketStatusBadge status={active.status} />
                  <span className="text-[11px] text-muted-foreground">
                    {TICKET_ACTION_LABELS[active.action_type]}
                  </span>
                </div>
                <span className="text-[11px] text-muted-foreground">
                  {new Date(active.ts).toLocaleString("fr-FR")}
                </span>
              </div>
              <div className="text-[11px] text-muted-foreground space-y-0.5">
                <div>
                  <strong className="text-foreground">Utilisateur :</strong>{" "}
                  <span>
                    {usernames[active.user_id]
                      ? <><strong className="text-foreground">{usernames[active.user_id]}</strong></>
                      : <span className="font-mono">{active.user_id.slice(0, 8)}…</span>}
                  </span>
                </div>
                {ticketOrderNumber(active) && (
                  <div>
                    <strong className="text-foreground">Commande :</strong>{" "}
                    <span className="font-mono">#{ticketOrderNumber(active)}</span>
                    {active.provider_id != null && (
                      <span className="ml-2">
                        <strong className="text-foreground">Fournisseur :</strong> #{active.provider_id}
                      </span>
                    )}
                  </div>
                )}
                {active.service_name && (
                  <div>
                    <strong className="text-foreground">Service :</strong> {active.service_name}
                  </div>
                )}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-muted/20">
              <div className="bg-white border rounded-md p-3">
                <div className="text-[10px] text-muted-foreground mb-1 uppercase tracking-wide">
                  Message du client
                </div>
                <p className="text-sm whitespace-pre-wrap">{active.message}</p>
              </div>
              {active.admin_response && (
                <div className="bg-blue-50 border border-blue-200 rounded-md p-3">
                  <div className="text-[10px] text-blue-900 mb-1 uppercase tracking-wide font-medium">
                    Réponse admin
                  </div>
                  <p className="text-sm whitespace-pre-wrap">{active.admin_response}</p>
                </div>
              )}
              {active.cancel_executed && (
                <div className="bg-emerald-50 border border-emerald-200 rounded-md p-3 text-xs text-emerald-900">
                  Annulation exécutée le{" "}
                  {active.cancel_executed_at
                    ? new Date(active.cancel_executed_at).toLocaleString("fr-FR")
                    : ""}
                  {active.refunded_amount_fcfa != null && (
                    <> — remboursé : {active.refunded_amount_fcfa.toLocaleString("fr-FR")} FCFA</>
                  )}
                </div>
              )}
            </div>

            <div className="p-3 border-t space-y-2">
              <Textarea
                value={response}
                onChange={(e) => setResponse(e.target.value)}
                rows={3}
                placeholder="Votre réponse à l'utilisateur..."
                disabled={busy || active.status === "closed"}
              />
              <div className="flex flex-wrap gap-2 justify-end">
                {active.order_external_id && active.provider_id != null && active.status !== "closed" && (
                  <Button
                    variant="destructive"
                    size="sm"
                    disabled={busy}
                    onClick={onCancelOrder}
                  >
                    {busy ? <Loader2 className="animate-spin mr-1" size={14} /> : <XCircle size={14} className="mr-1" />}
                    Annuler chez le fournisseur + rembourser
                  </Button>
                )}
                {active.status !== "closed" && (
                  <>
                    <Button variant="outline" size="sm" disabled={busy} onClick={() => onRespond(false)}>
                      <Send size={14} className="mr-1" /> Envoyer la réponse
                    </Button>
                    <Button variant="default" size="sm" disabled={busy} onClick={() => onRespond(true)}>
                      <CheckCircle2 size={14} className="mr-1" /> Résolu &amp; Fermer
                    </Button>
                  </>
                )}
              </div>
            </div>
          </div>
        )}
      </Card>
    </div>
  );
};

export default function Admin() {
  const { user, loading, signOut } = useAuth();
  const navigate = useNavigate();
  const [isAdmin, setIsAdmin] = useState(false);
  const [checking, setChecking] = useState(true);
  const [supportUnread, setSupportUnread] = useState(0);
  const [ticketsUnread, setTicketsUnread] = useState(0);

  useEffect(() => {
    if (loading) return;
    if (!user) { navigate("/auth"); return; }

    authedFetch("/api/auth/me")
      .then(async (response) => {
        if (!response.ok) throw new Error("Accès refusé");
        const data = await response.json();
        if (!data.user?.isAdmin) throw new Error("Accès refusé");
        setIsAdmin(true);
      })
      .catch(() => { navigate("/dashboard"); toast.error("Accès refusé"); })
      .finally(() => setChecking(false));
  }, [user, loading]);

  // Poll total unread support messages for the tab badge
  useEffect(() => {
    if (!isAdmin) return;
    let cancelled = false;
    const refresh = () =>
      fetchAdminThreads()
        .then((threads) => {
          if (cancelled) return;
          const total = threads.reduce((s, t) => s + (t.unread_for_admin || 0), 0);
          setSupportUnread(total);
        })
        .catch(() => {});
    refresh();
    const id = setInterval(refresh, 15000);
    return () => { cancelled = true; clearInterval(id); };
  }, [isAdmin]);

  // Poll open ticket count for the Tickets tab badge + Realtime instant update
  useEffect(() => {
    if (!isAdmin) return;
    let cancelled = false;
    const refresh = () =>
      fetchAdminTicketsUnread()
        .then((n) => { if (!cancelled) setTicketsUnread(n); })
        .catch(() => {});
    refresh();
    const id = setInterval(refresh, 15000);

    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [isAdmin]);

  if (loading || checking) {
    return <LogoLoader fullPage />;
  }

  if (!isAdmin) return null;

  return (
    <div className="min-h-screen bg-background admin-compact">
      <header className="bg-card border-b border-border px-6 py-4 flex items-center justify-between sticky top-0 z-30">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-lg bg-primary/10 flex items-center justify-center">
            <Shield size={16} className="text-primary" />
          </div>
          <div>
            <p className="font-heading font-bold text-sm">
              <span className="text-primary">BUZZ</span> <span className="text-accent">BOOSTER</span>
              <span className="ml-2 text-xs bg-primary text-primary-foreground px-1.5 py-0.5 rounded">ADMIN</span>
            </p>
            <p className="text-xs text-muted-foreground">Panneau d'administration</p>
          </div>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={() => navigate("/dashboard")}>Tableau de bord</Button>
          <Button variant="ghost" size="sm" onClick={signOut}><LogOut size={14} /></Button>
        </div>
      </header>

      <div className="w-full p-4 md:p-6 space-y-6">
        <Tabs defaultValue="dashboard">
          <TabsList className="grid grid-cols-3 md:grid-cols-12 mb-6 h-auto gap-1">
            <TabsTrigger value="dashboard" className="flex flex-col gap-1 py-2 text-xs"><LayoutDashboard size={15} />Tableau de bord</TabsTrigger>
            <TabsTrigger value="users" className="flex flex-col gap-1 py-2 text-xs"><Users size={15} />Utilisateurs</TabsTrigger>
            <TabsTrigger value="orders" className="flex flex-col gap-1 py-2 text-xs"><ShoppingCart size={15} />Commandes</TabsTrigger>
            <TabsTrigger value="payments" className="flex flex-col gap-1 py-2 text-xs"><CreditCard size={15} />Paiements</TabsTrigger>
            <TabsTrigger value="bonus" className="flex flex-col gap-1 py-2 text-xs"><Gift size={15} />Bonus</TabsTrigger>
            <TabsTrigger value="transactions" className="flex flex-col gap-1 py-2 text-xs"><Receipt size={15} />Transactions</TabsTrigger>
            <TabsTrigger value="afribapay" className="flex flex-col gap-1 py-2 text-xs"><Wallet size={15} />AfribaPAY</TabsTrigger>
            <TabsTrigger value="support" className="flex flex-col gap-1 py-2 text-xs relative">
              <Headphones size={15} />Support
              {supportUnread > 0 && (
                <span className="absolute top-1 right-1 bg-red-500 text-white text-[10px] font-bold rounded-full min-w-[18px] h-[18px] px-1 inline-flex items-center justify-center">
                  {supportUnread}
                </span>
              )}
            </TabsTrigger>
            <TabsTrigger value="tickets" className="flex flex-col gap-1 py-2 text-xs relative">
              <TicketIcon size={15} />Tickets
              {ticketsUnread > 0 && (
                <span className="absolute top-1 right-1 bg-red-500 text-white text-[10px] font-bold rounded-full min-w-[18px] h-[18px] px-1 inline-flex items-center justify-center">
                  {ticketsUnread}
                </span>
              )}
            </TabsTrigger>
            <TabsTrigger value="services" className="flex flex-col gap-1 py-2 text-xs"><Layers size={15} />Tarifs</TabsTrigger>
            <TabsTrigger value="content" className="flex flex-col gap-1 py-2 text-xs"><FileText size={15} />Contenu</TabsTrigger>
            <TabsTrigger value="advertisement" className="flex flex-col gap-1 py-2 text-xs"><Megaphone size={15} />Publicité</TabsTrigger>
            <TabsTrigger value="email-banner" className="flex flex-col gap-1 py-2 text-xs"><Mail size={15} />Bannière e-mail</TabsTrigger>
            <TabsTrigger value="currencies" className="flex flex-col gap-1 py-2 text-xs"><Wallet size={15} />Devises</TabsTrigger>
            <TabsTrigger value="logos" className="flex flex-col gap-1 py-2 text-xs"><Image size={15} />Logos</TabsTrigger>
            <TabsTrigger value="settings" className="flex flex-col gap-1 py-2 text-xs"><Settings size={15} />Paramètres</TabsTrigger>
          </TabsList>

          <TabsContent value="dashboard" className="space-y-6">
            <AdminProvidersBalanceRow />
            <AdminEarningsSection />
          </TabsContent>
          <TabsContent value="users"><AdminUsers /></TabsContent>
          <TabsContent value="orders"><AdminOrders /></TabsContent>
          <TabsContent value="payments"><AdminPayments /></TabsContent>
          <TabsContent value="bonus"><AdminBonus /></TabsContent>
          <TabsContent value="transactions"><AdminTransactions /></TabsContent>
          <TabsContent value="afribapay"><AdminAfribapay /></TabsContent>
          <TabsContent value="support"><AdminSupport /></TabsContent>
          <TabsContent value="tickets"><AdminTickets onChanged={() => fetchAdminTicketsUnread().then(setTicketsUnread).catch(() => {})} /></TabsContent>
          <TabsContent value="services"><AdminServicesTab /></TabsContent>
          <TabsContent value="content"><AdminContent /></TabsContent>
          <TabsContent value="advertisement"><AdminAdvertisement /></TabsContent>
          <TabsContent value="email-banner"><AdminEmailBanner /></TabsContent>
          <TabsContent value="currencies"><AdminCurrencies /></TabsContent>
          <TabsContent value="logos">
            <AdminOperatorLogos />
            <AdminLandingLogos />
          </TabsContent>
          <TabsContent value="settings"><AdminSettings /></TabsContent>
        </Tabs>
      </div>
    </div>
  );
}
