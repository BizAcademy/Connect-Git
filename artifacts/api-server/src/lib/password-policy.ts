/**
 * Sécurité (audit 2026-12, OWASP A07) : refuse les mots de passe que les
 * attaquants essaient en premier. La liste reste courte exprès : elle bloque
 * l'évident sans gêner les clients qui choisissent un mot de passe correct.
 */
const COMMON_PASSWORDS = new Set([
  "12345678", "123456789", "1234567890", "0123456789", "87654321", "11111111", "00000000",
  "12341234", "11223344", "123123123", "password", "password1", "password123", "motdepasse",
  "motdepasse1", "azerty123", "azertyuiop", "qwerty123", "qwertyuiop", "iloveyou", "jetaime1",
  "admin123", "administrateur", "bonjour123", "abc12345", "abcd1234", "welcome1", "cameroun",
  "cameroun237", "senegal221", "buzzbooster", "bizconnect",
]);

export function weakPasswordReason(password: string, email?: string): string | null {
  const lower = password.toLowerCase();
  if (COMMON_PASSWORDS.has(lower)) return "Ce mot de passe est trop courant. Choisissez-en un autre.";
  if (/^(.)\1+$/.test(password)) return "Le mot de passe ne doit pas répéter un seul caractère.";
  if ("01234567890123456789".includes(password) || "98765432109876543210".includes(password)) {
    return "Le mot de passe ne doit pas être une suite de chiffres.";
  }
  const local = email?.split("@")[0]?.toLowerCase() ?? "";
  if (local.length >= 4 && lower.includes(local)) {
    return "Le mot de passe ne doit pas contenir votre adresse email.";
  }
  return null;
}
