import { supabase } from '@/lib/supabase';

export interface OrganizationInvitation {
  id: string;
  organization_id: string;
  code: string;
  inviter_id: string;
  invited_email?: string;
  created_at: string;
  expires_at?: string;
  accepted_at?: string;
  accepted_by_user_id?: string;
  status: 'pending' | 'accepted' | 'expired' | 'revoked';
  role?: 'member' | 'admin';
}

// Lecture d'une invitation par son code — via RPC SECURITY DEFINER :
// la table n'est plus lisible par code (sinon n'importe qui pouvait
// lister toutes les invitations). La RPC renvoie aussi le nom de
// l'organisation, que le futur membre n'a pas encore le droit de lire.
export interface InvitationPreview {
  id: string;
  organization_id: string;
  organization_name: string;
  invited_email: string | null;
  expires_at: string | null;
  status: string;
}

export async function getInvitationByCode(code: string): Promise<InvitationPreview | null> {
  const { data, error } = await supabase.rpc('get_invitation_by_code', { p_code: code });
  if (error) throw error;
  return (data as InvitationPreview[] | null)?.[0] ?? null;
}

// Acceptation — via RPC : c'est la base qui vérifie le code, l'expiration
// et l'e-mail invité, puis crée l'adhésion (les utilisateurs n'ont plus le
// droit d'insérer eux-mêmes dans organization_users).
export async function acceptInvitation(invitationCode: string): Promise<{ organization_id: string }> {
  const { data, error } = await supabase.rpc('accept_invitation', { p_code: invitationCode });
  if (error) throw error;
  return { organization_id: data as string };
}

// Get invitations for an organization
export async function getOrganizationInvitations(organizationId: string): Promise<OrganizationInvitation[]> {
  const { data, error } = await supabase
    .from('organization_invitations')
    .select('*')
    .eq('organization_id', organizationId)
    .order('created_at', { ascending: false });

  if (error) throw error;
  return data || [];
}

// Annuler une invitation — seulement si elle est encore en attente : une
// invitation déjà acceptée garde son statut (test du 22/10 : la liste de
// l'admin, pas encore rafraîchie, permettait d'« annuler » une invitation
// déjà utilisée). Retirer un membre est une autre action.
export async function revokeInvitation(invitationId: string): Promise<void> {
  const { error } = await supabase
    .from('organization_invitations')
    .update({ status: 'revoked' })
    .eq('id', invitationId)
    .eq('status', 'pending');

  if (error) throw error;
}

// ── Invitation par la plateforme (accès sur invitation seulement, 21/10/2026) ──
// La fonction serveur `inviter-membre` vérifie que l'appelant est admin,
// enregistre l'invitation et renvoie le lien personnel à transmettre :
// lien de création de compte (choix du mot de passe) si la personne n'a pas
// encore de compte, lien /invite?code=… sinon.
type InvitationCreee =
  | { deja_membre?: false; lien: string; compte_existant: boolean; email_envoye?: boolean; code: string; expires_at: string; role: 'member' | 'admin' }
  | { deja_membre: true };

async function appelerInviterMembre(body: Record<string, string>): Promise<Record<string, unknown>> {
  const { data, error } = await supabase.functions.invoke('inviter-membre', {
    body: { ...body, origin: window.location.origin },
  });
  if (error) {
    // Réponse de la fonction (message d'erreur, ou 409 « déjà membre »), s'il y en a une
    const ctx = (error as { context?: Response }).context;
    const detail = ctx ? await ctx.json().catch(() => undefined) : undefined;
    if (detail?.deja_membre) return detail;
    throw new Error(detail?.error ?? error.message);
  }
  if (data?.error) throw new Error(data.error);
  return data;
}

export async function inviterMembre(
  organizationId: string,
  email: string,
  role: 'member' | 'admin',
): Promise<InvitationCreee> {
  return (await appelerInviterMembre({ organization_id: organizationId, email, role })) as InvitationCreee;
}

/** Lien de réinitialisation du mot de passe d'un membre ; envoyé aussi par e-mail quand Resend est configuré. */
export async function lienReinitialisation(organizationId: string, email: string): Promise<{ lien: string; email_envoye: boolean }> {
  const data = await appelerInviterMembre({ organization_id: organizationId, email, action: 'reinitialiser' });
  return { lien: data.lien as string, email_envoye: data.email_envoye === true };
}

/** Rôle de l'utilisateur connecté dans l'organisation (null s'il n'en est pas membre). */
export async function getMonRole(organizationId: string, userId: string): Promise<'member' | 'admin' | null> {
  const { data, error } = await supabase
    .from('organization_users')
    .select('role')
    .eq('organization_id', organizationId)
    .eq('user_id', userId)
    .maybeSingle();
  if (error) throw error;
  return (data?.role as 'member' | 'admin' | undefined) ?? null;
}
