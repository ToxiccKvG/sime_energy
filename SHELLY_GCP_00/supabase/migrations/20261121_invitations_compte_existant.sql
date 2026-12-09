-- Invitations : compte existant et mot de passe oublié (21/11/2026)
--
-- 1. La page /invite affiche l'organisation et l'e-mail invité AVANT la
--    connexion : la personne voit pour quel compte elle doit se connecter.
--    Le code (12 caractères aléatoires) reste le secret du lien.
grant execute on function public.get_invitation_by_code(text) to anon;

-- 2. La fonction serveur inviter-membre retrouve un compte par son e-mail
--    (déjà membre ? lien de réinitialisation ?). Réservé au service_role.
create or replace function public.user_id_par_email(p_email text)
 returns uuid
 language sql
 stable
 security definer
 set search_path to ''
as $$
  select id from auth.users where lower(email) = lower(p_email) limit 1;
$$;
revoke execute on function public.user_id_par_email(text) from public, anon, authenticated;
grant execute on function public.user_id_par_email(text) to service_role;

-- 3. Seuls les comptes sans mot de passe doivent en choisir un sur /invite
--    (mot_de_passe_choisi = false, posé désormais par inviter-membre). Les
--    comptes créés par invitation avant ce marquage et jamais ouverts le
--    reçoivent ici ; les comptes qui ont déjà un mot de passe ne sont pas touchés.
update auth.users
   set raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb) || '{"mot_de_passe_choisi": false}'::jsonb
 where coalesce(encrypted_password, '') = ''
   and coalesce(raw_user_meta_data ->> 'mot_de_passe_choisi', '') <> 'true';
