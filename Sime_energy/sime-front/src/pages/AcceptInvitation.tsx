import { useState, useEffect, type FormEvent } from 'react';
import { useSearchParams, useNavigate, Link } from 'react-router-dom';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/hooks/use-toast';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Loader2, CheckCircle, AlertCircle, KeyRound } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { supabase } from '@/lib/supabase';
import { acceptInvitation, getInvitationByCode } from '@/lib/organization-invitation-service';
import type { InvitationPreview } from '@/lib/organization-invitation-service';
import { AuthLayout } from '@/components/auth/AuthLayout';

export default function AcceptInvitation() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { user, loading: authLoading, signIn, signOut } = useAuth();
  const { toast } = useToast();

  const [loading, setLoading] = useState(true);
  const [accepting, setAccepting] = useState(false);
  const [invitation, setInvitation] = useState<InvitationPreview | null>(null);
  const [organization, setOrganization] = useState<{ id: string; name: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const code = searchParams.get('code');

  // Compte créé par l'invitation (inviter-membre le marque false) : la personne
  // choisit son mot de passe avant de rejoindre l'organisation. Un compte qui a
  // déjà un mot de passe se connecte simplement avec lui.
  const doitChoisirMotDePasse = user?.user_metadata?.mot_de_passe_choisi === false;
  const [motDePasse, setMotDePasse] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [enregistrement, setEnregistrement] = useState(false);

  // Connexion sur place pour un compte existant
  const [emailConnexion, setEmailConnexion] = useState('');
  const [mdpConnexion, setMdpConnexion] = useState('');
  const [erreurConnexion, setErreurConnexion] = useState<string | null>(null);
  const [connexion, setConnexion] = useState(false);

  useEffect(() => {
    const loadInvitation = async () => {
      if (!code) {
        setError('Code d\'invitation manquant');
        setLoading(false);
        return;
      }

      try {
        const inv = await getInvitationByCode(code);
        if (!inv) {
          setError('Code d\'invitation invalide ou expiré');
          setLoading(false);
          return;
        }

        setInvitation(inv);
        setEmailConnexion(inv.invited_email ?? '');
        // Le nom de l'organisation vient de la RPC : le futur membre n'a
        // pas encore le droit de lire la table organizations.
        setOrganization({ id: inv.organization_id, name: inv.organization_name });
      } catch (err) {
        console.error('Error loading invitation:', err);
        setError(err instanceof Error ? err.message : 'Erreur lors du chargement de l\'invitation');
      } finally {
        setLoading(false);
      }
    };

    loadInvitation();
  }, [code]);

  const handleChoisirMotDePasse = async () => {
    if (motDePasse.length < 8) {
      toast({ title: 'Mot de passe trop court', description: 'Au moins 8 caractères.', variant: 'destructive' });
      return;
    }
    if (motDePasse !== confirmation) {
      toast({ title: 'Les deux saisies diffèrent', description: 'Retapez le même mot de passe.', variant: 'destructive' });
      return;
    }
    setEnregistrement(true);
    try {
      const { error: errMdp } = await supabase.auth.updateUser({ password: motDePasse, data: { mot_de_passe_choisi: true } });
      if (errMdp) throw errMdp;
      setMotDePasse('');
      setConfirmation('');
      await handleAcceptInvitation();
    } catch (err) {
      toast({ title: 'Mot de passe non enregistré', description: err instanceof Error ? err.message : 'Erreur inconnue', variant: 'destructive' });
    } finally {
      setEnregistrement(false);
    }
  };

  const seConnecter = async (e: FormEvent) => {
    e.preventDefault();
    setErreurConnexion(null);
    setConnexion(true);
    try {
      await signIn(emailConnexion, mdpConnexion);
      // La session arrive par AuthContext : la page passe d'elle-même à l'acceptation
    } catch (err) {
      const message = err instanceof Error ? err.message : '';
      setErreurConnexion(/invalid login/i.test(message)
        ? 'Mot de passe incorrect. Vérifiez la saisie ou choisissez « Mot de passe oublié ».'
        : message || 'Connexion impossible. Réessayez.');
    } finally {
      setConnexion(false);
    }
  };

  // Après une réinitialisation du mot de passe, ResetPassword ramène ici.
  // shortcut: retenu dans ce navigateur seulement ; ouvert sur un autre appareil, il faut rouvrir le lien.
  const retenirInvitation = () => {
    try { localStorage.setItem('retour_apres_reinitialisation', `/invite?code=${code ?? ''}`); } catch { /* sans gravité */ }
  };

  const handleAcceptInvitation = async () => {
    if (!invitation || !user?.id) {
      toast({
        title: 'Erreur',
        description: 'Informations manquantes',
        variant: 'destructive',
      });
      return;
    }

    setAccepting(true);
    try {
      await acceptInvitation(code!);
      toast({
        title: 'Succès',
        description: `Vous avez rejoint ${organization?.name}!`,
      });
      navigate('/');
    } catch (err) {
      console.error('Error accepting invitation:', err);
      toast({
        title: 'Erreur',
        description: err instanceof Error ? err.message : 'Erreur lors de l\'acceptation de l\'invitation',
        variant: 'destructive',
      });
    } finally {
      setAccepting(false);
    }
  };

  if (loading || authLoading) {
    return (
      <AuthLayout title="Invitation" subtitle="Chargement en cours">
        <div className="flex flex-col items-center gap-3 py-8">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
          <p className="text-slate-300">Chargement de l'invitation...</p>
        </div>
      </AuthLayout>
    );
  }

  if (error) {
    return (
      <AuthLayout title="Invitation" subtitle="Une erreur est survenue">
        <Card className="bg-white/5 border-red-500/30">
          <CardHeader>
            <div className="flex items-center gap-3">
              <AlertCircle className="h-6 w-6 text-red-400" />
              <div>
                <CardTitle className="text-white">Erreur</CardTitle>
                <CardDescription className="text-slate-300">{error}</CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent>
            <Button
              onClick={() => navigate('/')}
              variant="outline"
              className="w-full h-11 border-white/20 text-white hover:bg-white/5"
            >
              Retour à l'accueil
            </Button>
          </CardContent>
        </Card>
      </AuthLayout>
    );
  }

  if (!invitation || !organization) {
    return (
      <AuthLayout title="Invitation" subtitle="Invitation introuvable">
        <Card className="bg-white/5 border-white/10">
          <CardHeader>
            <CardTitle className="text-white">Invitation introuvable</CardTitle>
          </CardHeader>
          <CardContent>
            <Button
              onClick={() => navigate('/')}
              className="w-full h-11 bg-primary text-primary-foreground hover:bg-primary/90"
            >
              Retour
            </Button>
          </CardContent>
        </Card>
      </AuthLayout>
    );
  }

  if (!user) {
    return (
      <AuthLayout title="Invitation" subtitle={`Rejoindre ${organization.name}`}>
        <form onSubmit={seConnecter} className="space-y-4">
          <p className="text-sm text-slate-300">Connectez-vous avec votre compte pour accepter l'invitation.</p>
          <div className="space-y-2">
            <Label htmlFor="invite-email" className="text-slate-300">E-mail</Label>
            <Input id="invite-email" type="email" autoComplete="email" required value={emailConnexion}
              onChange={(e) => setEmailConnexion(e.target.value)} readOnly={!!invitation.invited_email}
              className="h-11 bg-white/5 text-white border-white/10 read-only:text-slate-400" />
          </div>
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label htmlFor="invite-mdp" className="text-slate-300">Mot de passe</Label>
              <Link to={`/forgot-password?email=${encodeURIComponent(emailConnexion)}`} onClick={retenirInvitation}
                className="text-sm font-medium text-primary hover:underline">
                Mot de passe oublié ?
              </Link>
            </div>
            <Input id="invite-mdp" type="password" autoComplete="current-password" required autoFocus
              value={mdpConnexion} onChange={(e) => setMdpConnexion(e.target.value)}
              aria-invalid={!!erreurConnexion} aria-describedby={erreurConnexion ? 'invite-erreur' : undefined}
              className="h-11 bg-white/5 text-white border-white/10" />
            {erreurConnexion && <p id="invite-erreur" className="text-sm text-red-400">{erreurConnexion}</p>}
          </div>
          <Button type="submit" disabled={connexion}
            className="h-11 w-full bg-primary text-primary-foreground hover:bg-primary/90">
            {connexion && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Se connecter
          </Button>
          <p className="text-xs text-center text-slate-400">
            Pas encore de mot de passe ? Votre lien a peut-être expiré : demandez-en un nouveau à la personne qui vous a invité.
          </p>
        </form>
      </AuthLayout>
    );
  }

  // Connecté avec un autre compte : seule l'adresse invitée peut accepter (vérifié aussi par accept_invitation)
  const invite = invitation.invited_email?.toLowerCase();
  if (invite && user.email?.toLowerCase() !== invite) {
    return (
      <AuthLayout title="Invitation" subtitle={`Rejoindre ${organization.name}`}>
        <Card className="bg-white/5 border-amber-500/30">
          <CardHeader>
            <div className="flex items-center gap-3">
              <AlertCircle className="h-6 w-6 shrink-0 text-amber-400" />
              <CardTitle className="text-white">Cette invitation est pour un autre compte</CardTitle>
            </div>
            <CardDescription className="text-slate-300">
              Elle est destinée à {invitation.invited_email}. Vous êtes connecté avec {user.email}.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            <Button onClick={() => signOut()}
              className="w-full h-11 bg-primary text-primary-foreground hover:bg-primary/90">
              Me déconnecter pour utiliser {invitation.invited_email}
            </Button>
            <Button onClick={() => navigate('/')} variant="outline"
              className="w-full h-11 border-white/20 text-white hover:bg-white/5">
              Retour à l'accueil
            </Button>
          </CardContent>
        </Card>
      </AuthLayout>
    );
  }

  if (doitChoisirMotDePasse) {
    return (
      <AuthLayout title="Bienvenue" subtitle={`Rejoindre ${organization.name}`}>
        <Card className="bg-white/5 border-white/10">
          <CardHeader>
            <div className="flex items-center gap-3">
              <KeyRound className="h-6 w-6 text-primary" />
              <CardTitle className="text-white">Choisissez votre mot de passe</CardTitle>
            </div>
            <CardDescription className="text-slate-300">
              Compte : {user.email}. Ce mot de passe vous servira à vous connecter ; personne d'autre ne le connaît.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <Input type="password" placeholder="Mot de passe (8 caractères minimum)" value={motDePasse}
              onChange={(e) => setMotDePasse(e.target.value)} autoComplete="new-password"
              className="h-11 bg-white/5 text-white placeholder:text-slate-500 border-white/10" />
            <Input type="password" placeholder="Confirmez le mot de passe" value={confirmation}
              onChange={(e) => setConfirmation(e.target.value)} autoComplete="new-password"
              onKeyDown={(e) => { if (e.key === 'Enter') handleChoisirMotDePasse(); }}
              className="h-11 bg-white/5 text-white placeholder:text-slate-500 border-white/10" />
            <Button onClick={handleChoisirMotDePasse} disabled={enregistrement || accepting}
              className="w-full h-11 bg-primary text-primary-foreground hover:bg-primary/90">
              {enregistrement || accepting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              Enregistrer et rejoindre {organization.name}
            </Button>
          </CardContent>
        </Card>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout title="Invitation" subtitle="Rejoindre l'organisation">
      <Card className="bg-white/5 border-white/10">
        <CardHeader>
          <div className="flex items-center gap-3 mb-4">
            <CheckCircle className="h-6 w-6 text-green-400" />
            <CardTitle className="text-white">Invitation trouvée !</CardTitle>
          </div>
          <CardDescription className="text-slate-300">
            Vous êtes invité à rejoindre une organisation
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="bg-white/5 p-4 rounded-lg border border-white/10 space-y-2">
            <div>
              <p className="text-xs font-semibold uppercase text-slate-400">Organisation</p>
              <p className="text-lg font-semibold text-white">{organization.name}</p>
            </div>
            {invitation.invited_email && (
              <div>
                <p className="text-xs font-semibold uppercase text-slate-400">Email invité</p>
                <p className="text-sm text-white">{invitation.invited_email}</p>
              </div>
            )}
          </div>

          <div>
            <p className="text-sm text-slate-300 mb-3">
              Vous êtes connecté en tant que :
            </p>
            <p className="font-semibold text-white">{user.email}</p>
          </div>

          <div className="space-y-2">
            <Button
              onClick={handleAcceptInvitation}
              disabled={accepting}
              className="w-full h-11 bg-primary text-primary-foreground hover:bg-primary/90"
            >
              {accepting ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Acceptation en cours...
                </>
              ) : (
                'Accepter l\'invitation'
              )}
            </Button>
            <Button
              onClick={() => navigate('/')}
              disabled={accepting}
              variant="outline"
              className="w-full h-11 border-white/20 text-white hover:bg-white/5"
            >
              Plus tard
            </Button>
          </div>

          <p className="text-xs text-center text-slate-400">
            En acceptant, vous rejoindrez l'organisation et accèderez à ses audits.
          </p>
        </CardContent>
      </Card>
    </AuthLayout>
  );
}
