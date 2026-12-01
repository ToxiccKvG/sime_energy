/**
 * Rapport de la Courbe de charge → classeur Excel.
 *
 * N'écrit que ce que contient le modèle (services/iotRapport.ts) : aucun
 * calcul ici. Les nombres restent des nombres (format d'affichage Excel),
 * pour que le classeur se vérifie et se retravaille sans ressaisie.
 */

import ExcelJS from 'exceljs';
import { triggerDownload } from '@/lib/excel-utils';
import type { RapportCourbe, Tableau } from './iotRapport';
import type { RapportAnalyses, RelevesRapport } from './iotRapportAnalyses';
import type { RapportCapteurs, VueGrandeur } from './iotRapportCapteurs';
import { ajouterGraphiquesNatifs, type GraphiqueExcel } from './iotRapportGraphiquesExcel';

const BLEU = 'FF1E3A8A';
const GRIS = 'FFF1F5F9';
const FORMATS: Record<string, string> = {
  kwh: '#,##0.000',
  nombre: '#,##0',
  pct: '0.0 %',
  date: 'dd/mm/yyyy',
  dateheure: 'dd/mm/yyyy hh:mm',
  decimal: '#,##0.0',
};

function entete(ws: ExcelJS.Worksheet, ligne: number, titres: string[]) {
  const row = ws.getRow(ligne);
  titres.forEach((t, i) => {
    const c = row.getCell(i + 1);
    c.value = t;
    c.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: BLEU } };
    c.alignment = { vertical: 'middle', wrapText: true };
  });
  row.height = 30;
}

function titre(ws: ExcelJS.Worksheet, ligne: number, texte: string, taille = 12) {
  const c = ws.getCell(ligne, 1);
  c.value = texte;
  c.font = { bold: true, size: taille, color: { argb: BLEU } };
}

function note(ws: ExcelJS.Worksheet, ligne: number, texte: string, largeur: number) {
  ws.mergeCells(ligne, 1, ligne, Math.max(1, largeur));
  const c = ws.getCell(ligne, 1);
  c.value = texte;
  c.font = { italic: true, color: { argb: 'FF92400E' } };
  c.alignment = { wrapText: true, vertical: 'top' };
  ws.getRow(ligne).height = 30;
}

/** Écrit un tableau à partir de `ligne` ; renvoie la ligne suivante libre. */
function ecrireTableau(ws: ExcelJS.Worksheet, ligne: number, t: Tableau, filtre = false): number {
  let l = ligne;
  if (t.note) { note(ws, l, t.note, t.colonnes.length); l++; }
  entete(ws, l, t.colonnes.map(c => c.titre));
  const premiere = l;
  l++;
  if (t.lignes.length === 0) {
    ws.getCell(l, 1).value = 'Aucune donnée';
    ws.getCell(l, 1).font = { italic: true, color: { argb: 'FF64748B' } };
    return l + 2;
  }
  for (const valeurs of t.lignes) {
    const row = ws.getRow(l);
    valeurs.forEach((v, i) => {
      const c = row.getCell(i + 1);
      // null = non mesuré : cellule vide, jamais 0
      c.value = v ?? null;
      const f = t.colonnes[i]?.format;
      if (f && FORMATS[f] && v != null) c.numFmt = FORMATS[f];
      if (f === 'texte') c.alignment = { wrapText: true, vertical: 'top' };
    });
    l++;
  }
  if (filtre) ws.autoFilter = { from: { row: premiere, column: 1 }, to: { row: l - 1, column: t.colonnes.length } };
  return l + 1;
}

function largeurs(ws: ExcelJS.Worksheet, l: number[]) {
  l.forEach((w, i) => { ws.getColumn(i + 1).width = w; });
}

function feuilleTableau(wb: ExcelJS.Workbook, nom: string, t: Tableau, l: number[]) {
  const ws = wb.addWorksheet(nom);
  largeurs(ws, l);
  const fin = ecrireTableau(ws, 1, t, true);
  // Figer l'en-tête (une ligne de plus quand une note la précède)
  ws.views = [{ state: 'frozen', ySplit: t.note ? 2 : 1 }];
  return fin;
}

/** Une section titrée dans une feuille ; renvoie où est l'en-tête, pour y lier un graphique. */
function section(ws: ExcelJS.Worksheet, ligne: number, intitule: string, t: Tableau): { ligneEntete: number; fin: number } {
  titre(ws, ligne, intitule);
  const debut = ligne + 1;
  const fin = ecrireTableau(ws, debut, t);
  return { ligneEntete: t.note ? debut + 1 : debut, fin };
}

/** Une entrée du sommaire : un lien vers une section d'un onglet. */
interface EntreeSommaire { libelle: string; feuille: string; ligne: number; role: string }

/**
 * Onglet empilé : plusieurs anciens onglets, chacun devient une section titrée.
 * `seul` = la feuille ne contient qu'une section (rapport capteurs seuls) : on garde
 * alors l'en-tête figé, le filtre et les largeurs propres au tableau.
 */
interface Pile { ws: ExcelJS.Worksheet; l: number; seul: boolean }
/** Donne la pile où écrire une partie (nom = ancien nom d'onglet), et l'inscrit au sommaire. */
type Cible = (nom: string) => Pile;

function largeursSi(p: Pile, l: number[]) { if (p.seul) largeurs(p.ws, l); }

/** Un tableau dans une pile : tableau seul → filtre + en-tête figé, comme une feuille dédiée. */
function tableauPile(p: Pile, t: Tableau, l: number[]): number {
  if (p.seul && p.l === 1) {
    largeurs(p.ws, l);
    p.l = ecrireTableau(p.ws, 1, t, true);
    p.ws.views = [{ state: 'frozen', ySplit: t.note ? 2 : 1 }];
    return t.note ? 2 : 1;
  }
  const ligneEntete = t.note ? p.l + 1 : p.l;
  p.l = ecrireTableau(p.ws, p.l, t);
  return ligneEntete;
}

function sectionPile(p: Pile, intitule: string, t: Tableau) {
  const s = section(p.ws, p.l, intitule, t);
  p.l = s.fin;
  return s.ligneEntete;
}

/** Cible du rapport complet : chaque partie s'empile dans l'onglet de son groupe, sous un bandeau. */
function cibleEmpilee(piles: Record<string, Pile>, groupe: (nom: string) => string, sommaire: EntreeSommaire[], roles: Record<string, string>): Cible {
  return (nom: string) => {
    const p = piles[groupe(nom)];
    if (p.l > 1) p.l += 1;
    const c = p.ws.getCell(p.l, 1);
    c.value = nom.toUpperCase();
    c.font = { bold: true, size: 14, color: { argb: 'FFFFFFFF' } };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: BLEU } };
    p.ws.getRow(p.l).height = 22;
    sommaire.push({ libelle: nom, feuille: p.ws.name, ligne: p.l, role: roles[nom] ?? '' });
    p.l += 2;
    return p;
  };
}

/** Page d'entrée : l'essentiel, où va l'énergie, à retenir, à vérifier ; renvoie la ligne suivante. */
function ecrireLisezMoi(ws: ExcelJS.Worksheet, r: RapportCourbe, a: RapportAnalyses, cap?: RapportCapteurs | null): number {
  titre(ws, 1, r.titre, 15);
  ws.getCell(2, 1).value = r.sousTitre;
  let l = 4;
  const bloc = (texte: string, derniere = 4) => {
    ws.mergeCells(l, 1, l, derniere);
    const c = ws.getCell(l, 1);
    c.value = texte;
    c.alignment = { wrapText: true, vertical: 'top' };
    ws.getRow(l).height = Math.max(18, Math.ceil(texte.length / 125) * 16);
    l++;
  };
  titre(ws, l++, '1. L’essentiel');
  for (const c of a.essentiel) {
    const row = ws.getRow(l++);
    row.getCell(1).value = c.libelle;
    row.getCell(1).font = { bold: true };
    if (c.valeur == null) {
      row.getCell(2).value = 'non mesuré';
      row.getCell(2).font = { italic: true, color: { argb: 'FF92400E' } };
    } else {
      row.getCell(2).value = c.valeur;
      row.getCell(2).numFmt = c.unite === 'W' || c.unite === 'h' ? '#,##0' : '#,##0.0';
    }
    row.getCell(3).value = c.unite;
    row.getCell(4).value = c.precision;
    row.getCell(4).alignment = { wrapText: true, vertical: 'top' };
  }
  l++;
  titre(ws, l++, '2. Où va l’énergie ?');
  const rep = a.repartition.filter(x => x.kwh > 0).sort((x, y) => y.kwh - x.kwh);
  if (rep.length) {
    entete(ws, l++, ['Usage', 'kWh', 'Part']);
    for (const x of rep) {
      const row = ws.getRow(l++);
      row.getCell(1).value = x.libelle;
      row.getCell(2).value = x.kwh;
      row.getCell(2).numFmt = FORMATS.kwh;
      if (x.part != null) { row.getCell(3).value = x.part; row.getCell(3).numFmt = FORMATS.pct; }
    }
  } else {
    bloc('Répartition non disponible sur ce périmètre.');
  }
  l++;
  titre(ws, l++, '3. Ce qu’il faut retenir');
  if (a.aRetenir) {
    ws.getCell(l, 1).value = 'Analyse de l’analyste';
    ws.getCell(l, 1).font = { bold: true };
    l++;
    bloc(a.aRetenir);
  }
  ws.getCell(l, 1).value = 'Constats calculés à partir des mesures';
  ws.getCell(l, 1).font = { bold: true };
  l++;
  for (const p of a.constats) bloc(`• ${p}`);
  if (a.controle) bloc(a.controle.texte);
  l++;
  titre(ws, l++, '4. À vérifier sur site');
  if (a.aVerifier) {
    ws.getCell(l, 1).value = 'Questions de l’analyste';
    ws.getCell(l, 1).font = { bold: true };
    l++;
    bloc(a.aVerifier);
  }
  if (a.aVerifierAuto.length) {
    ws.getCell(l, 1).value = 'Détecté automatiquement : une piste, pas une conclusion';
    ws.getCell(l, 1).font = { bold: true };
    l++;
    for (const p of a.aVerifierAuto) bloc(`• ${p}`);
  } else if (!a.aVerifier) {
    bloc('Rien de signalé automatiquement.');
  }
  l++;
  if (cap) {
    titre(ws, l++, '5. Capteurs');
    bloc(`Sur ce périmètre : ${cap.resume}.`);
    for (const p of cap.constats) bloc(`• ${p}`);
    for (const p of cap.aVerifierAuto) bloc(`• À vérifier : ${p}`);
    l++;
  }
  return l;
}

/** Sommaire : un lien par section, vers sa ligne exacte dans son onglet. */
function ecrireSommaire(ws: ExcelJS.Worksheet, ligne: number, intitule: string, entrees: EntreeSommaire[]) {
  let l = ligne;
  titre(ws, l++, intitule);
  let feuille = '';
  for (const e of entrees) {
    if (e.feuille !== feuille) {
      feuille = e.feuille;
      ws.getCell(l, 1).value = `Onglet « ${feuille} »`;
      ws.getCell(l, 1).font = { bold: true };
      l++;
    }
    const c = ws.getCell(l, 1);
    c.value = { text: `   ${e.libelle}`, hyperlink: `#'${e.feuille.replace(/'/g, "''")}'!A${e.ligne}` };
    c.font = { color: { argb: 'FF1D4ED8' }, underline: true };
    ws.mergeCells(l, 2, l, 4);
    ws.getCell(l, 2).value = e.role;
    l++;
  }
  return l;
}

const lettreColonne = (i: number) => { let n = i + 1, l = ''; while (n > 0) { const m = (n - 1) % 26; l = String.fromCharCode(65 + m) + l; n = Math.floor((n - 1) / 26); } return l; };

type PlacerGraphique = (spec: Omit<GraphiqueExcel, 'deLigne' | 'aLigne'>, hauteur?: number) => void;
const COULEURS_CAPTEURS = ['#f97316', '#2563eb', '#16a34a', '#a855f7', '#0891b2', '#dc2626'];

/** Une carte de chaleur par grandeur, empilées : heures en ordonnée (0 h en bas), dates en bas. */
function cartesCapteurs(cible: Cible, vues: VueGrandeur[]) {
  const avec = vues.filter(v => v.carte);
  if (avec.length === 0) return;
  const p = cible('Cartes capteurs');
  const ws = p.ws;
  if (p.seul) ws.getColumn(1).width = 8;
  avec.forEach((v, numero) => {
    const c = v.carte!;
    titre(ws, p.l++, c.titre);
    const debut = p.l;
    for (let h = 23; h >= 0; h--) {
      const row = ws.getRow(p.l++);
      row.getCell(1).value = `${String(h).padStart(2, '0')} h`;
      row.getCell(1).font = { bold: true };
      c.matrice[h].forEach((val, i) => {
        if (val == null) return;
        row.getCell(i + 2).value = val;
        row.getCell(i + 2).numFmt = '0.0';
      });
    }
    const pas = Math.max(1, Math.ceil(c.jours.length / 31));
    c.jours.forEach((j, i) => {
      if (i % pas !== 0) return;
      const cell = ws.getRow(p.l).getCell(i + 2);
      cell.value = `${j.slice(8, 10)}/${j.slice(5, 7)}`;
      cell.font = { bold: true, size: 8 };
      if (p.seul) ws.getColumn(i + 2).width = 6.5;
    });
    ws.addConditionalFormatting({
      ref: `B${debut}:${lettreColonne(c.jours.length)}${debut + 23}`,
      rules: [{ type: 'colorScale', priority: numero + 1, cfvo: [{ type: 'min' }, { type: 'max' }], color: [{ argb: 'FFFFFFFF' }, { argb: `FF${COULEURS_CAPTEURS[numero % COULEURS_CAPTEURS.length].replace('#', '').toUpperCase()}` }] }],
    });
    p.l += 2;
  });
}

/** Les parties capteurs, identiques dans un rapport mixte et dans un rapport capteurs seuls. */
function partiesCapteurs(cap: RapportCapteurs, placer: PlacerGraphique, cible: Cible) {
  if (cap.grandeurs) tableauPile(cible('Capteurs'), cap.grandeurs, [20, 7, 18, 30, 9, 9, 16, 9, 16, 9, 9, 12, 12]);
  if (cap.vues.length) {
    const pj = cible('Capteurs par jour');
    if (pj.seul) pj.ws.getColumn(1).width = 10;
    for (const v of cap.vues) {
      const unite = v.def.unite || 'valeur';
      const nb = v.parJour.colonnes.length - 1;
      if (pj.seul) for (let i = 0; i < nb; i++) pj.ws.getColumn(i + 2).width = 20;
      const e = sectionPile(pj, v.def.libelle, v.parJour);
      if (v.parJour.lignes.length) {
        const series = v.parJour.colonnes.slice(1, 7).map((_, i) => ({ colonne: lettreColonne(i + 1), couleur: COULEURS_CAPTEURS[i] }));
        placer({
          titre: `${v.def.libelle} par jour`, feuille: pj.ws.name, ligneEntete: e, nbLignes: v.parJour.lignes.length, colonneCategories: 'A',
          barres: v.def.nature === 'cumul' ? series[0] : null, courbes: v.def.nature === 'cumul' ? series.slice(1) : series, uniteAxe: unite,
        }, 18);
      }
    }
    const avecProfil = cap.vues.filter(v => v.profil24);
    if (avecProfil.length) {
      const pp = cible('Profil capteurs');
      if (pp.seul) pp.ws.getColumn(1).width = 10;
      for (const v of avecProfil) {
        const unite = v.def.unite || 'valeur';
        if (pp.seul) for (let i = 0; i < v.profil24!.colonnes.length - 1; i++) pp.ws.getColumn(i + 2).width = 20;
        const e = sectionPile(pp, `${v.def.libelle} : journée type`, v.profil24!);
        placer({
          titre: `${v.def.libelle} : journée type`, feuille: pp.ws.name, ligneEntete: e, nbLignes: 24, colonneCategories: 'A', barres: null, uniteAxe: unite,
          courbes: v.profil24!.colonnes.slice(1, 7).map((_, i) => ({ colonne: lettreColonne(i + 1), couleur: COULEURS_CAPTEURS[i] })),
        }, 18);
      }
    }
    cartesCapteurs(cible, cap.vues);
  }
  if (cap.etats) {
    const pe = cible('États');
    largeursSi(pe, [18, 32, 24, 10, 20, 10, 12, 12]);
    sectionPile(pe, 'Ce que les capteurs ont fait', cap.etats);
    if (cap.etatsParHeure) {
      const nb = cap.etatsParHeure.colonnes.length - 1;
      if (pe.seul) for (let i = 8; i < nb + 1; i++) pe.ws.getColumn(i + 1).width = 14;
      const e = sectionPile(pe, 'Selon l’heure', cap.etatsParHeure);
      placer({
        titre: 'Activité des capteurs d’état selon l’heure', feuille: pe.ws.name, ligneEntete: e, nbLignes: 24, colonneCategories: 'A', barres: null, uniteAxe: 'événements',
        courbes: cap.etatsParHeure.colonnes.slice(1, 7).map((_, i) => ({ colonne: lettreColonne(i + 1), couleur: COULEURS_CAPTEURS[i] })),
      }, 18);
    }
    if (cap.etatsParJour) sectionPile(pe, 'Selon le jour', cap.etatsParJour);
  }
  if (cap.croisements) tableauPile(cible('Croisements'), cap.croisements, [20, 44, 12, 12]);
  tableauPile(cible('Santé des capteurs'), cap.sante, [18, 32, 24, 16, 10, 12, 16, 10, 10, 40]);
}

/** Carte de chaleur : heures en ordonnée (0 h en bas), dates en bas, une seule couleur en dégradé. */
function carteChaleur(p: Pile, a: NonNullable<RapportAnalyses['carte']>, couleur: string) {
  const ws = p.ws;
  titre(ws, p.l, 'kWh de chaque heure, jour par jour (série principale) ; case vide = non mesuré');
  const haut = p.l + 2;
  const n = a.jours.length;
  a.matrice.forEach((_, inv) => {
    const h = 23 - inv;
    const row = ws.getRow(haut + inv);
    row.getCell(1).value = `${String(h).padStart(2, '0')} h`;
    row.getCell(1).font = { bold: true };
    a.matrice[h].forEach((v, i) => {
      if (v == null) return;
      const c = row.getCell(i + 2);
      c.value = v;
      c.numFmt = '0.00';
    });
  });
  const ligneDates = haut + 24;
  const pas = Math.max(1, Math.ceil(n / 31));
  a.jours.forEach((j, i) => {
    if (i % pas !== 0) return;
    const c = ws.getRow(ligneDates).getCell(i + 2);
    c.value = `${j.slice(8, 10)}/${j.slice(5, 7)}`;
    c.font = { bold: true, size: 8 };
    c.alignment = { horizontal: 'center' };
  });
  ws.addConditionalFormatting({
    ref: `B${haut}:${lettreColonne(n)}${haut + 23}`,
    rules: [{ type: 'colorScale', priority: 1, cfvo: [{ type: 'min' }, { type: 'max' }], color: [{ argb: 'FFFFFFFF' }, { argb: `FF${couleur.replace('#', '').toUpperCase()}` }] }],
  });
  p.l = ligneDates + 2;
}


const ONGLETS_CAPTEURS = (cap: RapportCapteurs): [string, string][] => [
  ...(cap.grandeurs ? [['Capteurs', 'Minimum, maximum et moyenne de chaque grandeur, capteur par capteur'] as [string, string]] : []),
  ...(cap.vues.length ? [
    ['Capteurs par jour', 'Chaque grandeur, jour par jour'] as [string, string],
    ...(cap.vues.some(v => v.profil24) ? [['Profil capteurs', 'La journée type de chaque grandeur'] as [string, string]] : []),
    ...(cap.vues.some(v => v.carte) ? [['Cartes capteurs', 'Chaque heure de chaque jour, par grandeur'] as [string, string]] : []),
  ] : []),
  ...(cap.etats ? [['États', 'Ouvertures, détections, appuis et durées, selon l’heure et le jour'] as [string, string]] : []),
  ...(cap.croisements ? [['Croisements', 'Consommation comparée à la température et à l’activité'] as [string, string]] : []),
  ['Santé des capteurs', 'Heures mesurées, pile, signal, capteurs figés ou muets'],
];

interface EnteteCapteurs { titre: string; sousTitre: string; perimetre: [string, string][]; aRetenir: string; aVerifier: string }

/** Rapport sans énergie : uniquement ce qui est chargé, aucune feuille d'énergie vide. */
export async function exporterRapportCapteursExcel(cap: RapportCapteurs, entete: EnteteCapteurs, nomFichier: string): Promise<void> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'SIMEE — module IOT';
  wb.created = new Date();
  const ws = wb.addWorksheet('Lisez-moi');
  largeurs(ws, [44, 16, 12, 72]);
  titre(ws, 1, entete.titre, 15);
  ws.getCell(2, 1).value = entete.sousTitre;
  let l = 4;
  const bloc = (texte: string) => {
    ws.mergeCells(l, 1, l, 4);
    const c = ws.getCell(l, 1);
    c.value = texte;
    c.alignment = { wrapText: true, vertical: 'top' };
    ws.getRow(l).height = Math.max(18, Math.ceil(texte.length / 125) * 16);
    l++;
  };
  titre(ws, l++, '1. Périmètre');
  for (const [k, v] of entete.perimetre) bloc(`${k} : ${v}`);
  bloc(`Sur ce périmètre : ${cap.resume}.`);
  l++;
  titre(ws, l++, '2. Ce qu’il faut retenir');
  if (entete.aRetenir) bloc(entete.aRetenir);
  if (cap.constats.length) for (const p of cap.constats) bloc(`• ${p}`);
  else if (!entete.aRetenir) bloc('Données insuffisantes pour un constat sur cette période.');
  l++;
  titre(ws, l++, '3. À vérifier sur site');
  if (entete.aVerifier) bloc(entete.aVerifier);
  for (const p of cap.aVerifierAuto) bloc(`• ${p}`);
  if (!entete.aVerifier && cap.aVerifierAuto.length === 0) bloc('Rien de signalé automatiquement.');
  l++;
  titre(ws, l++, '4. Quel onglet pour quoi ?');
  for (const [nom, role] of [['Graphiques', 'Tous les graphiques, liés aux feuilles et modifiables dans Excel'] as [string, string], ...ONGLETS_CAPTEURS(cap)]) {
    const c = ws.getCell(l, 1);
    c.value = { text: nom, hyperlink: `#'${nom.replace(/'/g, "''")}'!A1` };
    c.font = { color: { argb: 'FF1D4ED8' }, underline: true };
    ws.mergeCells(l, 2, l, 4);
    ws.getCell(l, 2).value = role;
    l++;
  }
  const wg = wb.addWorksheet('Graphiques');
  wg.getCell(1, 1).value = 'Graphiques liés aux feuilles du classeur : clic droit sur un graphique pour en modifier les couleurs, le type ou les séries.';
  wg.getCell(1, 1).font = { italic: true, color: { argb: 'FF64748B' } };
  const graphiques: GraphiqueExcel[] = [];
  let ancrage = 2;
  // Rapport capteurs seuls : une feuille par partie, comme avant
  const feuilles: Record<string, Pile> = {};
  partiesCapteurs(cap, (spec, hauteur = 20) => {
    graphiques.push({ ...spec, deLigne: ancrage, aLigne: ancrage + hauteur });
    ancrage += hauteur + 2;
  }, nom => (feuilles[nom] ??= { ws: wb.addWorksheet(nom), l: 1, seul: true }));
  const buffer = await wb.xlsx.writeBuffer() as ArrayBuffer;
  triggerDownload(await ajouterGraphiquesNatifs(buffer, 'Graphiques', graphiques) as unknown as ExcelJS.Buffer, nomFichier);
}

type SuiviExcel = (libelle: string, pct: number | null) => void;
// Sans minuterie : le navigateur ralentit fortement les minuteries d'un onglet au second plan
const pause = () => new Promise<void>(r => {
  const canal = new MessageChannel();
  canal.port1.onmessage = () => r();
  canal.port2.postMessage(0);
});

/** Les 5 onglets du rapport complet, et où va chaque ancienne partie. */
const GROUPE: Record<string, string> = {
  'Tranches horaires': 'Analyses', 'Profil horaire-type': 'Analyses', 'Carte de chaleur': 'Analyses',
  'Statistiques': 'Analyses', 'Tableau croisé': 'Analyses',
  'Capteurs': 'Analyses', 'Capteurs par jour': 'Analyses', 'Profil capteurs': 'Analyses', 'Cartes capteurs': 'Analyses',
  'États': 'Analyses', 'Croisements': 'Analyses', 'Santé des capteurs': 'Analyses',
  'Synthèse voies': 'Circuits', 'Bilan énergie': 'Circuits', 'Pics': 'Circuits', 'Cohérence': 'Circuits', 'Comparaison des sites': 'Circuits',
  'Journalier': 'Données', 'Types de jour': 'Données', 'Mensuel': 'Données', 'Horaire': 'Données', 'Détail': 'Données',
  'Synthèse': 'Lisez-moi', 'Qualité': 'Lisez-moi',
};
const ROLES: Record<string, string> = {
  'Synthèse': 'Périmètre, chiffres clés et phrases calculées',
  'Qualité': 'Signalements et jours exclus',
  'Tranches horaires': 'Jour, nuit, soirée, par type de jour',
  'Profil horaire-type': 'La journée type, par type de jour et par circuit',
  'Carte de chaleur': 'Chaque heure de chaque jour',
  'Statistiques': 'Heures classées, distribution, lien avec la température',
  'Tableau croisé': 'Par mois, semaine, jour de semaine, type de jour, appareil, pièce, phases',
  'Synthèse voies': 'Énergie, puissances, talon et tensions de chaque circuit',
  'Bilan énergie': 'Où va l’énergie : circuits seuls, non mesuré, classement',
  'Pics': 'Les minutes les plus fortes et chaque circuit à cet instant',
  'Cohérence': 'Les compteurs concordent-ils entre eux ?',
  'Comparaison des sites': 'L’énergie de chaque site, côte à côte',
  'Journalier': 'Détail jour par jour, avec les heures couvertes',
  'Types de jour': 'Moyennes par type de jour',
  'Mensuel': 'Total par mois',
  'Horaire': 'Détail heure par heure',
  'Détail': 'Une ligne par appareil et par jour',
};

/**
 * Rapport complet : 5 onglets (Lisez-moi, Graphiques, Analyses, Circuits, Données), chaque
 * ancienne feuille devenue une section sous un bandeau, avec un sommaire à liens dans le
 * Lisez-moi. Les relevés bruts, s'ils sont demandés, restent dans 3 onglets à part (trop longs).
 */
export async function exporterRapportExcel(r: RapportCourbe, nomFichier: string, a?: RapportAnalyses | null, releves?: RelevesRapport | null, cap?: RapportCapteurs | null, suivi?: SuiviExcel): Promise<void> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'SIMEE — module IOT';
  wb.created = new Date();

  // Les onglets sont créés d'abord, dans l'ordre d'affichage ; ils se remplissent ensuite.
  const wl = wb.addWorksheet('Lisez-moi');
  largeurs(wl, [44, 16, 12, 72, 12, 14, 40, 60]);
  const wg = wb.addWorksheet('Graphiques');
  wg.getCell(1, 1).value = 'Graphiques liés aux autres onglets : clic droit sur un graphique pour en modifier les couleurs, le type ou les séries.';
  wg.getCell(1, 1).font = { italic: true, color: { argb: 'FF64748B' } };
  const piles: Record<string, Pile> = {};
  if (a) {
    piles.Analyses = { ws: wb.addWorksheet('Analyses'), l: 1, seul: false };
    largeurs(piles.Analyses.ws, [34, ...Array(31).fill(13)]);
    piles.Circuits = { ws: wb.addWorksheet('Circuits'), l: 1, seul: false };
    largeurs(piles.Circuits.ws, [36, 26, 18, 16, 14, 14, 14, 14, 18, 14, 14, 12, 12, 54]);
  }
  piles['Données'] = { ws: wb.addWorksheet('Données'), l: 1, seul: false };
  // Colonnes texte (remarques, causes) plus larges que les colonnes de nombres
  const tablesDonnees = [r.journalier, r.typesJour, r.mensuel, r.detail, ...(a ? [a.horaire] : [])];
  const largeursDonnees = [18, 16, 34, 34, ...Array(12).fill(16)];
  for (const t of tablesDonnees) t.colonnes.forEach((c, i) => { if (c.format === 'texte' && i > 1) largeursDonnees[i] = Math.max(largeursDonnees[i] ?? 16, 40); });
  largeurs(piles['Données'].ws, largeursDonnees);

  const sommaire: EntreeSommaire[] = [];
  const cible = cibleEmpilee(piles, nom => GROUPE[nom] ?? 'Analyses', sommaire, ROLES);

  // ── Graphiques : vrais graphiques Excel, liés aux onglets (modifiables) ──
  const lettre = lettreColonne;
  const colonneDe = (t: Tableau, titre: string) => { const i = t.colonnes.findIndex(c => c.titre === titre); return i < 0 ? null : lettre(i); };
  const g = r.graphiques;
  const graphiques: GraphiqueExcel[] = [];
  const principal = g.couleurTypes;
  const couleurs = [principal, '#d97706', '#16a34a', '#a855f7', '#0891b2', '#dc2626'];
  let ancrage = 46;
  const placer: PlacerGraphique = (spec, hauteur = 20) => {
    graphiques.push({ ...spec, deLigne: ancrage, aLigne: ancrage + hauteur });
    ancrage += hauteur + 2;
  };

  // ── Données : jour par jour, types de jour, mois (les deux premiers graphiques s'y lient) ──
  {
    const pj = cible('Journalier');
    const eJ = tableauPile(pj, r.journalier, []);
    const barreCol = g.journalier.barres ? colonneDe(r.journalier, g.journalier.barres.libelle) : null;
    const courbesCol = g.journalier.courbes
      .map(c => ({ colonne: colonneDe(r.journalier, c.libelle), couleur: c.couleur }))
      .filter((c): c is { colonne: string; couleur: string } => c.colonne != null);
    if (r.journalier.lignes.length && (barreCol || courbesCol.length)) {
      graphiques.push({
        titre: 'Énergie par jour', feuille: pj.ws.name, ligneEntete: eJ, nbLignes: r.journalier.lignes.length,
        colonneCategories: 'A', formatCategories: 'dd/mm',
        barres: barreCol ? { colonne: barreCol, couleur: g.journalier.barres!.couleur } : null,
        courbes: courbesCol,
        pointsClairs: g.journalier.exclus.flatMap((x, i) => (x ? [i] : [])),
        deLigne: 2, aLigne: 24,
      });
    }
    const pt = cible('Types de jour');
    const eT = tableauPile(pt, r.typesJour, []);
    if (r.typesJour.lignes.length) {
      graphiques.push({
        titre: 'Moyenne par type de jour (kWh/j, jours retenus)', feuille: pt.ws.name, ligneEntete: eT,
        nbLignes: r.typesJour.lignes.length, colonneCategories: 'A',
        barres: { colonne: 'B', couleur: g.couleurTypes }, courbes: [], etiquettes: true,
        deLigne: 26, aLigne: 44,
      });
    }
    tableauPile(cible('Mensuel'), r.mensuel, []);
  }
  // Sans graphique journalier, les suivants démarrent en haut de l'onglet Graphiques
  if (graphiques.length === 0) ancrage = 2;

  if (a) {
    // ── Analyses ──
    const pt = cible('Tranches horaires');
    const eTr = sectionPile(pt, 'Jour, nuit, soirée', a.tranches);
    sectionPile(pt, 'Par type de jour', a.tranchesParType);
    if (a.tranches.lignes.length) {
      placer({ titre: 'Énergie de jour et de nuit', feuille: pt.ws.name, ligneEntete: eTr, nbLignes: 2, colonneCategories: 'A', barres: null, courbes: [], camembert: 'B' }, 18);
    }

    const pp = cible('Profil horaire-type');
    const eP = sectionPile(pp, 'Journée type (kWh par heure)', a.profil24);
    if (a.profil24.lignes.length) {
      placer({
        titre: 'Journée type (kWh par heure)', feuille: pp.ws.name, ligneEntete: eP, nbLignes: 24, colonneCategories: 'A', barres: null,
        courbes: ['B', 'C', 'D', 'E'].map((colonne, i) => ({ colonne, couleur: couleurs[i] })),
      });
    }
    if (a.profilCircuits) {
      const pc = a.profilCircuits;
      const eC = sectionPile(pp, 'Puissance moyenne par circuit (W)', pc);
      placer({
        titre: 'Journée type par circuit (W)', feuille: pp.ws.name, ligneEntete: eC, nbLignes: 24, colonneCategories: 'A', barres: null, uniteAxe: 'W',
        courbes: pc.colonnes.slice(1, 7).map((_, i) => ({ colonne: lettre(i + 1), couleur: couleurs[i % couleurs.length] })),
      });
    }
    if (a.carte) carteChaleur(cible('Carte de chaleur'), a.carte, principal);

    const pst = cible('Statistiques');
    const eD = sectionPile(pst, 'Distribution des heures', a.distribution);
    if (a.distribution.lignes.length) placer({ titre: 'Distribution des kWh par heure', feuille: pst.ws.name, ligneEntete: eD, nbLignes: a.distribution.lignes.length, colonneCategories: 'A', barres: { colonne: 'B', couleur: principal }, courbes: [], uniteAxe: 'heures' }, 18);
    if (a.temperature) sectionPile(pst, 'Consommation et température', a.temperature);
    const eM = sectionPile(pst, 'Heures classées (monotone de charge)', a.monotone);
    if (a.monotone.lignes.length) placer({ titre: 'Heures classées de la plus chargée à la moins chargée', feuille: pst.ws.name, ligneEntete: eM, nbLignes: a.monotone.lignes.length, colonneCategories: 'A', barres: null, courbes: [{ colonne: 'C', couleur: principal }] }, 18);

    const px = cible('Tableau croisé');
    const vue = (intitule: string, t: Tableau, colonne: string, titreG: string) => {
      const e = sectionPile(px, intitule, t);
      if (t.lignes.length) placer({ titre: titreG, feuille: px.ws.name, ligneEntete: e, nbLignes: t.lignes.length, colonneCategories: 'A', barres: { colonne, couleur: principal }, courbes: [], etiquettes: t.lignes.length <= 12 }, 18);
    };
    vue('Par mois', a.tcd.mois, 'B', 'kWh par mois');
    vue('Par semaine', a.tcd.semaine, 'B', 'kWh par semaine');
    vue('Par jour de la semaine', a.tcd.jourSemaine, 'E', 'kWh par jour, selon le jour de la semaine');
    vue('Par type de jour', a.tcd.typeJour, 'E', 'kWh par jour, selon le type de jour');
    {
      const e = sectionPile(px, 'Par appareil', a.tcd.appareil);
      if (a.tcd.appareil.lignes.length) placer({ titre: 'kWh par appareil (compteurs de niveaux différents)', feuille: px.ws.name, ligneEntete: e, nbLignes: a.tcd.appareil.lignes.length, colonneCategories: 'A', barres: { colonne: 'D', couleur: principal }, courbes: [] });
    }
    if (a.tcd.piece) vue('Par pièce', a.tcd.piece, 'B', 'kWh par pièce');
    if (a.tcd.phases) {
      const e = sectionPile(px, 'Par phase', a.tcd.phases);
      placer({ titre: 'Répartition des phases A, B, C', feuille: px.ws.name, ligneEntete: e, nbLignes: a.tcd.phases.lignes.length, colonneCategories: 'A', barres: null, courbes: ['B', 'C', 'D'].map((colonne, i) => ({ colonne, couleur: ['#a855f7', '#f59e0b', '#ec4899'][i] })) }, 18);
    }
    if (cap) partiesCapteurs(cap, placer, cible);

    // ── Circuits ──
    tableauPile(cible('Synthèse voies'), a.voies, []);
    const pb = cible('Bilan énergie');
    sectionPile(pb, 'Bilan site par site', a.bilan);
    const eCl = sectionPile(pb, 'Classement des usages', a.classement);
    if (a.classement.lignes.length) {
      placer({ titre: 'Répartition de la consommation', feuille: pb.ws.name, ligneEntete: eCl, nbLignes: a.classement.lignes.length, colonneCategories: 'A', barres: null, courbes: [], camembert: 'B' });
      placer({ titre: 'Usages, du plus gros au plus petit', feuille: pb.ws.name, ligneEntete: eCl, nbLignes: a.classement.lignes.length, colonneCategories: 'A', barres: { colonne: 'B', couleur: principal }, courbes: [], etiquettes: true });
    }
    if (a.pics) tableauPile(cible('Pics'), a.pics, []);
    if (a.coherence) tableauPile(cible('Cohérence'), a.coherence, []);
    if (a.comparaisonSites) {
      const pcs = cible('Comparaison des sites');
      const e = tableauPile(pcs, a.comparaisonSites, []);
      placer({ titre: 'kWh par site', feuille: pcs.ws.name, ligneEntete: e, nbLignes: a.comparaisonSites.lignes.length, colonneCategories: 'A', barres: { colonne: 'C', couleur: principal }, courbes: [], etiquettes: true }, 18);
    }

    // ── Données : l'horaire (long) après le mensuel ──
    const ph = cible('Horaire');
    const eH = tableauPile(ph, a.horaire, []);
    if (a.horaire.lignes.length) {
      placer({
        titre: 'Courbe de charge heure par heure (W)', feuille: ph.ws.name, ligneEntete: eH, nbLignes: a.horaire.lignes.length,
        colonneCategories: 'A', formatCategories: 'dd/mm hh"h"', barres: null, uniteAxe: 'W',
        courbes: [{ colonne: 'C', couleur: principal }, { colonne: 'D', couleur: '#dc2626' }],
      });
    }
  }
  tableauPile(cible('Détail'), r.detail, []);

  // ── Lisez-moi : l'essentiel, le sommaire, puis la synthèse et la qualité ──
  piles['Lisez-moi'] = { ws: wl, l: 1, seul: false };
  let l = 1;
  if (a) {
    l = ecrireLisezMoi(wl, r, a, cap);
  } else {
    titre(wl, 1, r.titre, 15);
    wl.getCell(2, 1).value = r.sousTitre;
    l = 4;
  }
  // Le sommaire précède la synthèse et la qualité : on lui réserve sa place, il s'écrit à la fin
  const avantLisezMoi = [...sommaire];
  const feuillesAutres = new Set(avantLisezMoi.map(e => e.feuille)).size;
  const ligneSommaire = l;
  // titre + entrées (autres onglets, Synthèse, Qualité, Graphiques, relevés) + une ligne par onglet + marge
  const nbReleves = releves ? 3 : 0;
  const hauteurSommaire = 1 + (avantLisezMoi.length + 3 + nbReleves) + (feuillesAutres + 2 + nbReleves) + 1;
  piles['Lisez-moi'].l = ligneSommaire + hauteurSommaire;

  {
    const p = cible('Synthèse');
    const ws = p.ws;
    titre(ws, p.l++, 'Périmètre');
    for (const [k, v] of r.perimetre) {
      ws.getCell(p.l, 1).value = k;
      ws.getCell(p.l, 1).font = { bold: true };
      ws.mergeCells(p.l, 2, p.l, 4);
      ws.getCell(p.l, 2).value = v;
      ws.getCell(p.l, 2).alignment = { wrapText: true, vertical: 'top' };
      p.l++;
    }
    p.l++;
    titre(ws, p.l++, 'Chiffres clés');
    entete(ws, p.l++, ['Indicateur', 'Valeur', 'Unité', 'Précision']);
    for (const c of r.chiffres) {
      const row = ws.getRow(p.l++);
      row.getCell(1).value = c.libelle;
      if (c.valeur == null) {
        row.getCell(2).value = 'non mesuré';
        row.getCell(2).font = { italic: true, color: { argb: 'FF92400E' } };
      } else {
        row.getCell(2).value = c.valeur;
        row.getCell(2).numFmt = '#,##0.0';
      }
      row.getCell(3).value = c.unite;
      row.getCell(4).value = c.precision;
      row.getCell(4).alignment = { wrapText: true, vertical: 'top' };
    }
    p.l++;
    titre(ws, p.l++, 'Synthèse calculée (phrases tirées des chiffres ci-dessus)');
    for (const ph of r.phrases) {
      ws.mergeCells(p.l, 1, p.l, 4);
      const c = ws.getCell(p.l, 1);
      c.value = `• ${ph}`;
      c.alignment = { wrapText: true, vertical: 'top' };
      ws.getRow(p.l).height = Math.max(18, Math.ceil(ph.length / 110) * 16);
      p.l++;
    }
    if (r.commentaire) {
      p.l++;
      titre(ws, p.l++, "Avis de l'analyste");
      ws.mergeCells(p.l, 1, p.l, 4);
      const c = ws.getCell(p.l, 1);
      c.value = r.commentaire.texte;
      c.alignment = { wrapText: true, vertical: 'top' };
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: GRIS } };
      ws.getRow(p.l).height = Math.max(30, Math.ceil(r.commentaire.texte.length / 110) * 16 + 10);
      p.l++;
      ws.getCell(p.l, 1).value = `${r.commentaire.auteur} — ${r.commentaire.date.toLocaleString('fr-FR')}. Interprétation de l'analyste, distincte des chiffres mesurés.`;
      ws.getCell(p.l, 1).font = { italic: true, color: { argb: 'FF64748B' } };
      p.l++;
    }
  }
  {
    const p = cible('Qualité');
    titre(p.ws, p.l++, 'Signalements des règles qualité');
    p.l = ecrireTableau(p.ws, p.l, r.qualite.signalements);
    titre(p.ws, p.l++, 'Jours exclus des statistiques');
    p.l = ecrireTableau(p.ws, p.l, r.qualite.joursExclus);
    for (const [k, v] of r.qualite.listes) {
      p.ws.getCell(p.l, 1).value = k;
      p.ws.getCell(p.l, 1).font = { bold: true };
      p.ws.mergeCells(p.l, 2, p.l, 8);
      p.ws.getCell(p.l, 2).value = v;
      p.ws.getCell(p.l, 2).alignment = { wrapText: true, vertical: 'top' };
      p.l++;
    }
    if (r.qualite.sites) {
      p.l++;
      titre(p.ws, p.l++, 'Bilan par site');
      p.l = ecrireTableau(p.ws, p.l, r.qualite.sites);
    }
  }
  // Sommaire, dans la place réservée : Lisez-moi d'abord, puis les autres onglets dans l'ordre
  const ordre = ['Lisez-moi', 'Analyses', 'Circuits', 'Données'];
  const entrees = [...sommaire].sort((x, y) => ordre.indexOf(x.feuille) - ordre.indexOf(y.feuille) || x.ligne - y.ligne);
  entrees.splice(entrees.findIndex(e => e.feuille !== 'Lisez-moi'), 0,
    { libelle: 'Tous les graphiques, liés aux autres onglets et modifiables dans Excel', feuille: 'Graphiques', ligne: 1, role: '' });
  if (releves) {
    entrees.push(
      { libelle: 'Brut', feuille: 'Brut', ligne: 1, role: 'Les relevés tels que collectés' },
      { libelle: 'Nettoyé', feuille: 'Nettoyé', ligne: 1, role: 'Sans lignes vides ni relectures' },
      { libelle: 'Journal nettoyage', feuille: 'Journal nettoyage', ligne: 1, role: 'Ce qui a été retiré' },
    );
  }
  const finSommaire = ecrireSommaire(wl, ligneSommaire, `${a ? (cap ? 6 : 5) : 1}. Où trouver quoi ?`, entrees);
  if (finSommaire > ligneSommaire + hauteurSommaire) console.warn('[rapport Excel] sommaire plus long que la place réservée');

  if (releves) {
    const nbLignes = releves.brut.length + releves.nettoye.length;
    let ecrites = 0;
    const brut = async (nom: string, lignes: RelevesRapport['brut']) => {
      const ws3 = wb.addWorksheet(nom);
      const colonnes = lignes[0] ? Object.keys(lignes[0]) : [];
      entete(ws3, 1, colonnes);
      colonnes.forEach((_, i) => { ws3.getColumn(i + 1).width = i < 2 ? 22 : 12; });
      // Par paquets : la page reste vivante et la barre avance (70 à 95 %, la lecture ayant pris le début)
      for (let i = 0; i < lignes.length; i++) {
        ws3.addRow(colonnes.map(c => lignes[i][c]));
        ecrites++;
        if (ecrites % 2000 === 0) {
          suivi?.(`Écriture de l'onglet ${nom} : ${ecrites.toLocaleString('fr-FR')} / ${nbLignes.toLocaleString('fr-FR')} lignes`, 70 + (ecrites / nbLignes) * 25);
          await pause();
        }
      }
      ws3.views = [{ state: 'frozen', ySplit: 1 }];
    };
    await brut('Brut', releves.brut);
    await brut('Nettoyé', releves.nettoye);
    feuilleTableau(wb, 'Journal nettoyage', releves.journal, [60, 14]);
  }

  suivi?.('Compression du fichier…', releves ? 96 : null);
  await pause();
  const buffer = await wb.xlsx.writeBuffer() as ArrayBuffer;
  triggerDownload(await ajouterGraphiquesNatifs(buffer, 'Graphiques', graphiques) as unknown as ExcelJS.Buffer, nomFichier);
}
