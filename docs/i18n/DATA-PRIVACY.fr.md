# Confidentialité des données

> Traduction de l'original anglais (`DATA-PRIVACY.md`) ; la version anglaise fait foi.

Date d'entrée en vigueur : 2026-12-27.

QCR Workbench est conçu pour que **vos données de risque ne puissent pas quitter
votre appareil sans une action de votre part**. Ce document est la déclaration
de confidentialité du site : l'inventaire complet des emplacements où résident
les données et de tous les chemins qu'elles peuvent emprunter.

Il décrit l'application telle qu'elle est hébergée sur qcr-workbench.org. Une
copie hébergée ailleurs fonctionne de la même façon dans votre navigateur, mais
ce que son hébergeur enregistre dépend de cet hébergeur.

## Qui est responsable

QCR Workbench et le site qcr-workbench.org sont exploités par Scott Thomas
Stone, aux États-Unis. Pour toute question ou demande relative à la
confidentialité, écrivez à support@qcr-workbench.org.

## Où résident les données

| Données | Emplacement | Protection |
|---|---|---|
| Projets, scénarios, estimations, traitements, instantanés, journal d'audit | IndexedDB du navigateur | AES-GCM-256, clé dérivée de votre phrase secrète (PBKDF2-SHA-256, 600 000 itérations, sel aléatoire). Les magasins créés avec des versions antérieures utilisent 250 000 itérations et s'ouvrent toujours. |
| Paramètres de l'application, y compris les clés d'API IA et votre langue | Même magasin chiffré (enregistrement `AppSettings`) | Même chiffrement ; jamais dans localStorage ni en clair |
| Registre des magasins (noms d'espaces de travail, indices de phrase secrète facultatifs, dernier magasin ouvert) | localStorage | Non chiffré. Ne contient **aucune** phrase secrète et **aucune** donnée de risque. Toute personne pouvant utiliser ce profil de navigateur peut lire un indice : n'y écrivez donc jamais la phrase secrète elle-même. |
| Thème, minutes de verrouillage automatique, progression du tutoriel, indicateur « accueil affiché », heure de la dernière sauvegarde, interrupteur des outils pour assistant dans le navigateur | localStorage | Non secret |
| Adresse e-mail facultative de l'écran de verrouillage | localStorage | Écrite **uniquement** si vous activez « afficher sur l'écran de verrouillage » ; effacée à la désactivation |
| Dossier de sauvegarde choisi | Une petite base IndexedDB distincte | Non chiffré. Une référence au dossier que vous avez choisi, pour que la sauvegarde suivante aille au même endroit. |
| Les fichiers de l'application elle-même et les fichiers des modèles d'IA sur l'appareil | Cache du navigateur | Non secret. Aucune donnée de risque. Ils permettent à l'application de fonctionner hors ligne. |

La clé de chiffrement dérivée n'existe qu'en mémoire pendant que le coffre est
déverrouillé. Le verrouillage du coffre (manuel ou par verrouillage automatique)
la supprime. **Une phrase secrète oubliée est irrécupérable** — il n'y a ni
réinitialisation, ni e-mail de récupération, ni éditeur pouvant vous aider.
Exportez des sauvegardes.

## Tous les chemins réseau, de manière exhaustive

Deux types de requêtes ont lieu sans clic, et aucune ne transporte quoi que ce
soit sur votre travail : la récupération des fichiers de l'application
elle-même et (dans certains navigateurs) un rapport d'erreur réseau. Tout le
reste ne se produit que lorsque vous le déclenchez.

### À l'ouverture de l'application

- **Les fichiers de l'application.** Votre navigateur télécharge l'application
  depuis le site, en garde une copie pour qu'elle fonctionne hors ligne et
  vérifie, à l'ouverture, si le site propose une version plus récente. Comme
  pour tout site web, l'hébergeur voit votre adresse réseau et le type de votre
  navigateur pendant qu'il répond.
- **Ce que le site hébergé enregistre.** qcr-workbench.org fonctionne chez
  Cloudflare. Le site ne dépose aucun cookie, ne charge ni outil d'analyse ni
  script tiers, et son journal par requête est désactivé : il ne garde donc
  aucune trace de votre visite. Le réseau de Cloudflare traite néanmoins chaque
  requête, comme tout hébergeur doit le faire.
- **Rapports d'erreur réseau.** Si votre navigateur ne parvient pas à joindre
  le site, il peut envoyer à Cloudflare un rapport automatique : l'adresse de
  la page et le type d'échec. Il s'agit d'une fonction de Cloudflare (Network
  Error Logging), et non d'une action de l'application. Cloudflare indique ne
  pas conserver votre adresse et ne pas partager ces rapports.

### Appels IA (facultatif)

L'IA est désactivée tant que vous ne la configurez pas. Lorsque vous cliquez
sur une action IA, l'application envoie une seule invite au seul fournisseur
que vous avez choisi. Elle ne bascule jamais d'elle-même vers un autre
fournisseur.

L'invite contient du texte du scénario et des chiffres déjà calculés : le nom,
la description, l'actif, la menace et l'effet du scénario ; ses hypothèses ;
les résultats calculés (perte attendue, statistiques de simulation, économie
des traitements) ; et les noms de ses traitements. Elle ne contient jamais le
nom du propriétaire du risque, votre phrase secrète, vos clés d'API, votre
journal d'audit ni quoi que ce soit provenant d'autres scénarios.

| Fournisseur choisi | Où va l'invite |
|---|---|
| Sur l'appareil : le modèle WebLLM intégré ou l'IA intégrée de Chrome | Nulle part. Le modèle s'exécute dans votre navigateur. |
| Ollama local | À l'adresse que vous avez saisie, normalement votre propre ordinateur |
| Votre propre clé : Anthropic, OpenAI, Google Gemini, Alibaba Qwen, Cerebras | **Directement de votre navigateur à ce fournisseur**, authentifiée avec votre clé. Le serveur de ce site n'intervient pas. |
| Cloudflare Workers AI (gratuit, sans clé ; site hébergé uniquement) | Au serveur de ce site, qui la transmet au service d'IA de Cloudflare et renvoie la réponse |

**L'option gratuite de Cloudflare est le seul chemin IA qui passe par le
serveur de ce site.** Elle n'est utilisée que si vous la sélectionnez comme
fournisseur actif, jamais automatiquement, et avant sa première utilisation
l'application vous demande de confirmer ce qui suit. Pour chaque requête, le
serveur :

- transmet l'invite au modèle (Llama 3.3 70B de Meta, exécuté par Cloudflare)
  et renvoie la réponse ;
- ne garde aucune copie de l'invite ni de la réponse et n'écrit ni l'une ni
  l'autre dans un journal ;
- ajoute un au compteur quotidien des requêtes, qui se résume à une date et un
  nombre, sans rien sur qui a demandé ni sur ce qui a été demandé ;
- utilise votre adresse réseau pour un compteur qui dure environ une minute,
  afin de limiter les rafales. L'adresse n'est pas conservée.

Cloudflare indique ne pas utiliser ce contenu pour entraîner des modèles d'IA
et ne pas conserver les invites ni les réponses une fois la requête traitée
(voir sa page de confidentialité de Workers AI,
developers.cloudflare.com/workers-ai/platform/privacy). Vous n'avez aucun
accord propre avec Cloudflare pour cette option : **ne l'utilisez donc pas pour
des informations confidentielles, réglementées ou personnelles**. Utilisez pour
cela une option sur l'appareil ou votre propre fournisseur.

L'exploitant du site peut désactiver cette option pour les visiteurs de
l'Espace économique européen, du Royaume-Uni et de la Suisse. Là où elle est
désactivée, l'application le signale, et toutes les autres options continuent
de fonctionner.

### Téléchargements de modèles sur l'appareil (facultatif)

- **Modèle WebLLM intégré** : ses fichiers sont téléchargés une seule fois
  depuis Hugging Face et GitHub, et le navigateur les met en cache.
- **IA intégrée de Chrome** : Chrome télécharge son propre modèle depuis
  Google.

Ce sont des téléchargements vers votre appareil. Rien de vos scénarios n'est
envoyé.

### Assistants IA que vous connectez (facultatif)

Aucun des deux n'est utilisé tant que vous ne le configurez pas ; le guide MCP,
dans l'Aide, explique comment faire.

- **Outils distants** (`/mcp`, site hébergé uniquement) : un assistant que vous
  connectez envoie les nombres que vous lui donnez au serveur de ce site, qui
  calcule et répond. Le serveur ne peut pas lire votre coffre, ne stocke rien
  et n'en journalise rien. Il applique à l'adresse de l'appelant la même limite
  de rafales de courte durée. Ce que l'assistant conserve dépend de
  l'assistant.
- **Outils dans le navigateur** (WebMCP, expérimental) : l'agent IA de votre
  propre navigateur peut exécuter les mêmes calculs dans la page, lister les
  scénarios du projet ouvert (nom, propriétaire et perte attendue) et passer
  d'une étape à l'autre. L'application n'envoie cela nulle part, mais l'agent
  peut transmettre ce qu'il lit à son propre service d'IA.

### Liens sur lesquels vous cliquez

L'Aide et l'écran de verrouillage comportent des liens ordinaires : le FAIR
Institute, GitHub, Ko-fi, ORCID et une adresse e-mail d'assistance. « Signaler
un problème » ouvre, dans votre propre logiciel de messagerie, un brouillon
contenant votre description, la version de l'application, votre langue et le
type de votre navigateur. C'est vous qui l'envoyez.

### Rien d'autre

L'application n'a ni télémétrie, ni outil d'analyse, ni publicité, ni rapport
d'erreurs qui lui soit propre. Les polices de l'interface (Inter, Source Serif
4) sont **hébergées dans le bundle** : la page n'adresse donc aucune requête à
Google Fonts ni à un autre tiers.

## Les données personnelles que ce site traite

Vos données de risque ne figurent pas sur cette liste, car le site ne les
reçoit jamais. Le site ne traite que ceci :

- **Votre adresse réseau et le type de votre navigateur**, pour fournir
  l'application. Le site ne conserve ni l'une ni l'autre.
- **Votre adresse réseau, lorsque vous utilisez l'IA gratuite ou les outils
  distants**, pour limiter les rafales. Elle est comptée pendant environ une
  minute, puis abandonnée.
- **Le texte d'une invite envoyée par l'option gratuite de Cloudflare**, pour
  renvoyer une réponse. Il n'est pas conservé.
- **Un e-mail que vous choisissez d'envoyer à l'adresse d'assistance**, pour
  vous répondre. Il n'est conservé que le temps nécessaire à l'échange.

Selon le règlement général sur la protection des données (RGPD) de l'UE et du
Royaume-Uni, la base juridique de tout cela est l'intérêt légitime de
l'exploitant à fournir un service que vous avez demandé et à le maintenir
disponible (article 6(1)(f)).

Cloudflare, Inc. héberge le site et exécute le modèle de l'IA gratuite, en
tant que sous-traitant, conformément à son addendum de traitement des données.
Personne d'autre ne reçoit ces données. Aucune n'est vendue, partagée à des
fins publicitaires ni utilisée pour établir votre profil, et aucune décision
vous concernant n'est prise par des moyens automatisés.

L'exploitant et Cloudflare se trouvent aux États-Unis. Cloudflare s'appuie sur
le cadre de protection des données UE–États-Unis, avec les clauses
contractuelles types comme solution de repli.

## Vos droits

Selon le RGPD, vous pouvez demander une copie de vos données personnelles,
demander leur rectification ou leur effacement, demander la limitation de leur
utilisation ou vous opposer à leur utilisation. Vous pouvez aussi introduire
une réclamation auprès de l'autorité de protection des données de votre lieu de
résidence. Comme le site ne conserve rien qui vous identifie, il n'y a
normalement rien à remettre, à rectifier ou à effacer, mais toute demande
envoyée à l'adresse ci-dessus reçoit une réponse dans un délai d'un mois.

L'application n'est pas destinée aux enfants de moins de 16 ans et ne demande
l'âge de personne.

## Californie

Le site ne vend pas d'informations personnelles et ne les partage pas à des
fins publicitaires. Par l'application, il ne collecte aucune information
permettant de vous identifier : ni noms, ni adresses e-mail, ni comptes. Il ne
vous suit ni dans le temps ni sur d'autres sites ; un signal « Do Not Track »
ou Global Privacy Control ne change donc rien : il n'y a rien à désactiver.
Aucun tiers ne collecte d'informations sur votre activité par l'intermédiaire
de ce site.

## Sauvegardes et exports

Les sauvegardes et les exports sont des fichiers écrits à l'endroit que vous
choisissez sur votre propre appareil. L'application ne les téléverse nulle
part.

- **Sauvegarde chiffrée** (recommandée) : un fichier JSON chiffré avec une
  phrase secrète de votre choix (même schéma PBKDF2 + AES-GCM). Elle contient
  tout, y compris les clés d'API enregistrées. Peut être stockée n'importe où
  en toute sécurité.
- **Sauvegarde non chiffrée** (sur choix explicite, avec avertissement) : JSON
  en clair de tout le contenu, y compris les clés d'API enregistrées. Proposée
  uniquement comme garde-fou de dernier recours contre une phrase secrète
  oubliée. Traitez-la comme un fichier de mots de passe.
- **Rapport (.md), journal d'audit (.txt/.doc), CSV des scénarios** : en clair
  par nature — c'est précisément l'objet de l'export. Partagez-les de manière
  délibérée.

## Vos responsabilités

- Choisissez une phrase secrète robuste ; elle constitue l'intégralité de la
  frontière de sécurité.
- Si vos scénarios contiennent des informations réglementées, confidentielles
  ou personnelles, utilisez l'IA sur l'appareil ou aucune IA, et gérez les
  exports en conséquence. N'envoyez pas ce type de contenu par l'option
  gratuite de Cloudflare.
- Sur les machines partagées, utilisez le verrouillage automatique
  (Paramètres → Sécurité) et verrouillez le coffre lorsque vous vous absentez.

## Modifications de cette déclaration

La déclaration en vigueur est toujours celle qui est affichée ici et à
l'adresse qcr-workbench.org/privacy. Lorsqu'elle change d'une manière qui
compte, la date d'entrée en vigueur indiquée en haut change, et la
modification est consignée dans l'historique public du projet sur GitHub.

Pour les détails d'ingénierie de sécurité (CSP, paramètres cryptographiques,
cadrage réglementaire), voir `SECURITY.md`.
