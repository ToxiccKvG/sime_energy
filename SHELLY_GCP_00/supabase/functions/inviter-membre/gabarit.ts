/**
 * Gabarit des e-mails SIMEE (invitation, réinitialisation du mot de passe).
 *
 * Source unique : la fonction inviter-membre l'utilise pour les e-mails
 * envoyés via Resend, et supabase/templates/generer.ts en tire le modèle
 * « Reset password » de Supabase Auth (à recoller dans le tableau de bord).
 *
 * Contraintes e-mail : tables de mise en page (role="presentation"), styles
 * en ligne, polices système, pas d'ombre ni de dégradé (mal rendus par
 * Outlook et Gmail). Couleurs tirées du logo, contrastes mesurés :
 * #101a44 sur blanc 16,8:1 ; #3d4459 9,7:1 ; #5c6377 6,0:1 sur blanc et
 * 5,4:1 sur le fond #f6f3ee.
 */

export interface Email {
  /** Texte d'aperçu affiché par la messagerie après l'objet */
  apercu: string;
  titre: string;
  /** Paragraphes en texte brut (échappés ici) */
  paragraphes: string[];
  bouton: string;
  lien: string;
  /** Validité du lien, sous le bouton */
  rappel: string;
  /** Pourquoi la personne reçoit l'e-mail, en pied de page */
  mention: string;
}

const LOGO = "https://sime.cer2e.com/email/logo-sime.png";
const POLICE = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

export function esc(t: string): string {
  return t.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
}

// Typographie française : espace insécable avant : ? ! ; (évite « : » seul en début de ligne)
// et apostrophe typographique
function fr(t: string): string {
  return t.replace(/ ([:?!;])/g, "\u00a0$1").replace(/'/g, "\u2019");
}

/** Texte échappé pour le HTML, avec la typographie française */
function t(texte: string): string {
  return esc(fr(texte));
}

export function html(e: Email): string {
  const lien = esc(e.lien);
  const p = (texte: string) =>
    `<p style="margin:0 0 16px;font-family:${POLICE};font-size:16px;line-height:1.6;color:#3d4459;">${t(texte)}</p>`;
  return `<!doctype html>
<html lang="fr" dir="ltr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${t(e.titre)}</title>
<style>
@media (max-width: 480px) { .carte { padding: 32px 24px !important; } }
</style>
</head>
<body style="margin:0;padding:0;background-color:#f6f3ee;-webkit-text-size-adjust:100%;">
<div lang="fr" dir="ltr" style="display:none;max-height:0;overflow:hidden;mso-hide:all;">${t(e.apercu)}</div>
<table role="presentation" lang="fr" dir="ltr" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f6f3ee;">
<tr><td align="center" style="padding:40px 16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:520px;">
<tr><td class="carte" style="background-color:#ffffff;border:1px solid #e7e2d9;border-radius:12px;padding:40px 36px;">
<img src="${LOGO}" width="80" height="59" alt="SIMEE" style="display:block;border:0;outline:none;text-decoration:none;margin:0 0 28px;">
<h1 style="margin:0 0 16px;font-family:${POLICE};font-size:24px;line-height:1.25;font-weight:600;letter-spacing:-0.01em;color:#101a44;">${t(e.titre)}</h1>
${e.paragraphes.map(p).join("\n")}
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:28px 0 24px;">
<tr><td style="border-radius:8px;background-color:#101a44;">
<a href="${lien}" style="display:inline-block;padding:14px 24px;font-family:${POLICE};font-size:16px;line-height:1.2;font-weight:600;color:#ffffff;text-decoration:none;border-radius:8px;">${t(e.bouton)}</a>
</td></tr>
</table>
<p style="margin:0;font-family:${POLICE};font-size:14px;line-height:1.5;color:#5c6377;">${t(e.rappel)}</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:28px 0 20px;">
<tr><td style="border-top:1px solid #ece8e1;font-size:0;line-height:0;">&nbsp;</td></tr>
</table>
<p style="margin:0 0 6px;font-family:${POLICE};font-size:13px;line-height:1.5;color:#5c6377;">${t("Le bouton ne fonctionne pas ? Copiez ce lien dans votre navigateur :")}</p>
<p style="margin:0;font-family:${POLICE};font-size:13px;line-height:1.5;word-break:break-all;"><a href="${lien}" style="color:#101a44;text-decoration:underline;">${lien}</a></p>
</td></tr>
<tr><td style="padding:24px 4px 0;font-family:${POLICE};font-size:12px;line-height:1.6;color:#5c6377;">
<p style="margin:0 0 8px;">${t(e.mention)}</p>
<p style="margin:0;">${t("SIMEE · CER2E, plateforme de management de l'efficacité énergétique")}</p>
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;
}

/** Version texte, envoyée avec le HTML (lisibilité et délivrabilité) */
export function texte(e: Email): string {
  return [e.titre, "", ...e.paragraphes.flatMap((p) => [fr(p), ""]), `${e.bouton}\u00a0: ${e.lien}`, "", fr(e.rappel), "", "—", fr(e.mention), "SIMEE · CER2E"].join("\n");
}
