/**
 * Génère le modèle « Reset password » de Supabase Auth depuis le gabarit
 * commun des e-mails SIMEE (functions/inviter-membre/gabarit.ts).
 *
 *   bun SHELLY_GCP_00/supabase/templates/generer.ts
 *
 * Puis recoller reinitialisation.html dans Supabase : Authentication,
 * Emails, Templates, « Reset password » (objet : voir OBJET ci-dessous).
 * {{ .ConfirmationURL }} et {{ .Email }} sont remplacés par Supabase.
 */

import { html } from "../functions/inviter-membre/gabarit.ts";

export const OBJET = "Réinitialisez votre mot de passe SIMEE";

const modele = html({
  apercu: "Choisissez un nouveau mot de passe pour votre compte SIMEE. Lien valable une heure.",
  titre: "Réinitialisez votre mot de passe",
  paragraphes: [
    "Vous avez demandé à réinitialiser le mot de passe du compte SIMEE associé à {{ .Email }}.",
    "Choisissez-en un nouveau avec le bouton ci-dessous.",
  ],
  bouton: "Choisir un nouveau mot de passe",
  lien: "{{ .ConfirmationURL }}",
  rappel: "Ce lien est valable une heure et ne sert qu'une fois.",
  mention: "Vous n'êtes pas à l'origine de cette demande ? Ignorez cet e-mail : votre mot de passe reste inchangé.",
});

await Bun.write(new URL("./reinitialisation.html", import.meta.url), modele);
console.log(`reinitialisation.html écrit. Objet : ${OBJET}`);
