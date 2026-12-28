# Gouvernance de l'IA

> Traduction de l'original anglais (`AI-GOVERNANCE.md`) ; la version anglaise fait foi.

QCR Workbench peut, en option, utiliser des modèles d'IA. Selon le cadre du
NIST AI RMF, de l'ISO/IEC 42001 et de l'EU AI Act, cette application est un
**déployeur** de modèles tiers à usage général, et non un fournisseur : elle
n'embarque aucun modèle et n'entraîne rien, et c'est l'utilisateur qui choisit
chaque modèle utilisé. Pour la plupart des fournisseurs, l'utilisateur apporte
aussi les identifiants. La seule exception est l'option gratuite du site
hébergé, pour laquelle l'exploitant du site met à disposition un modèle tiers
sans clé (principe 5).

## Principes (appliqués dans le code, pas seulement par la politique)

1. **L'IA ne fait jamais les calculs.** Chaque résultat quantitatif —
   décomposition FAIR, perte attendue, statistiques Monte Carlo, économie des
   traitements — est calculé de manière déterministe dans `src/lib/qcr/`. Les
   invites IA *intègrent* les chiffres déjà calculés
   (`src/lib/qcr/aiFeatures.js`) et ordonnent au modèle de ne pas inventer ni
   recalculer de nombres. Une panne de l'IA ne change rien à l'analyse.
2. **Un humain dans la boucle pour tout ce qui entre dans le modèle.** Les
   hypothèses de cadrage suggérées par l'IA sont mises en attente dans
   l'interface et n'entrent dans le scénario que lorsque l'utilisateur accepte
   chacune d'elles individuellement. La synthèse IA est un brouillon étiqueté
   joint au rapport ; elle ne modifie jamais les estimations, les résultats ni
   le cadrage du scénario.
3. **Transparence et provenance** (schéma de l'art. 50 de l'EU AI Act). Chaque
   sortie de l'IA est affichée avec un bandeau explicite de divulgation IA ; le
   fournisseur, le modèle et l'horodatage sont apposés sur la synthèse
   enregistrée, affichés dans l'interface, écrits dans le journal d'audit et
   inclus dans le bloc de divulgation du rapport téléchargé.
4. **Détection de l'obsolescence.** La synthèse enregistre un hachage des
   données d'entrée à partir desquelles elle a été rédigée ; si le modèle ou
   les hypothèses changent ensuite, l'interface signale la synthèse comme
   obsolète jusqu'à ce qu'elle soit rédigée à nouveau (et les modifications des
   estimations FAIR l'effacent purement et simplement).
5. **Confidentialité par l'architecture.** Avec la clé de l'utilisateur, les
   appels IA vont directement du navigateur au fournisseur choisi par
   l'utilisateur — pas de proxy, pas d'intermédiaire, pas de couche de
   journalisation. Les options entièrement locales (WebLLM via WebGPU, l'IA
   intégrée de Chrome, un Ollama local) sont des options de premier rang et
   conservent tout le contenu sur l'appareil. Le site hébergé comporte une
   exception, qu'il faut choisir expressément : l'option gratuite et sans clé
   Cloudflare Workers AI envoie l'invite à Cloudflare en passant par le serveur
   du site lui-même. Ce serveur ne garde aucune copie de l'invite ni de la
   réponse et ne journalise ni l'une ni l'autre. L'application demande à
   l'utilisateur de le confirmer avant la première utilisation de l'option, et
   l'exploitant du site peut la désactiver pour les visiteurs d'Europe. Aucune
   invite, vers aucun fournisseur, ne contient le nom du propriétaire du
   risque. Voir `DATA-PRIVACY.md`.
6. **Aucun réacheminement silencieux.** Le fournisseur choisi par l'utilisateur
   est utilisé, ou l'appel échoue ; l'application ne se rabat jamais sur un
   autre, de sorte qu'une invite ne peut pas partir vers un endroit que
   l'utilisateur n'a pas choisi. Sur « Auto », l'application utilise le premier
   fournisseur que l'utilisateur a configuré, et ne choisit jamais l'option
   gratuite de Cloudflare.
7. **Auditabilité.** Chaque génération IA écrit un `AuditEvent` (catégorie
   `ai`) nommant le fournisseur, de sorte qu'un réviseur puisse reconstituer ce
   qui a été assisté par l'IA.

## À quoi sert l'IA

| Fonctionnalité | Données envoyées | Traitement de la sortie |
|---|---|---|
| Brouillon de synthèse exécutive | Texte de cadrage du scénario + chiffres calculés | Enregistré avec provenance + hachage des entrées ; affiché avec divulgation ; ajouté à l'export du rapport sous un titre de divulgation explicite |
| Suggestions d'hypothèses | Texte de cadrage du scénario + hypothèses existantes + scénarios d'exemple similaires récupérés (contenu de référence fourni avec l'application) | Mises en attente ; chaque suggestion requiert une acceptation explicite de l'utilisateur |
| Suggestions de traitements | Texte de cadrage du scénario + chiffres de référence calculés + noms des traitements existants + entrées récupérées du catalogue de contrôles (contenu de référence fourni avec l'application) | Mises en attente ; accepter une suggestion l'ouvre pré-remplie dans le formulaire de traitement pour que l'analyste la révise, l'ajuste et l'enregistre explicitement (consigné dans le journal d'audit) ; l'économie des traitements est toujours recalculée de manière déterministe à partir de ce qui est enregistré |
| Test de connexion (Paramètres) | Une phrase de test fixe ; aucun contenu du scénario | Indique si le fournisseur a répondu ; rien n'est enregistré |

Les invites de suggestion s'appuient sur la récupération de contenu de
référence **fourni avec l'application** (des scénarios d'exemple et un
catalogue de contrôles organisé, avec des plages d'efficacité typiques — des
heuristiques de planification, pas des mesures). La récupération est une
correspondance lexicale déterministe effectuée dans le navigateur : aucun
service de connaissances externe n'est appelé, rien de plus ne quitte
l'appareil, et le texte récupéré n'atteint le modèle qu'à l'intérieur de la
même invite déclenchée par l'utilisateur. Cet ancrage ne change pas les règles
ci-dessus — les nombres proposés restent des brouillons jusqu'à ce qu'un humain
les révise et les enregistre.

## Ce pour quoi l'IA n'est **pas** utilisée

- Estimer ou modifier les cinq facteurs FAIR
- Tout calcul, simulation ou comparaison
- Tout ce qui est automatique ou planifié — chaque appel IA est un clic de
  l'utilisateur

## Assistants IA qui utilisent le Workbench (MCP)

Le Workbench propose aussi ses calculs sous forme d'outils qu'un assistant IA
externe peut appeler : un serveur MCP distant sur le site hébergé, et des
outils WebMCP expérimentaux dans le navigateur. C'est le principe 1 vu de
l'autre côté. L'assistant fournit les données d'entrée et reçoit des chiffres
calculés par les mêmes fonctions déterministes que celles de l'application : il
n'a donc jamais à estimer lui-même un nombre.

- Les outils distants sont de purs calculs. Ils ne peuvent ni lire ni modifier
  quoi que ce soit de ce que l'utilisateur a enregistré.
- Les outils dans le navigateur peuvent aussi lister les scénarios du projet
  ouvert et passer d'une étape à l'autre. Ils ne peuvent ni modifier une
  estimation ni enregistrer quoi que ce soit.
- Aucun des deux n'est utilisé tant que l'utilisateur ne connecte pas un
  assistant ou n'active pas les outils dans le navigateur.

## Risques résiduels acceptés par l'utilisateur

- **Erreur du modèle** : les synthèses peuvent mal caractériser les résultats
  calculés ; le bandeau de divulgation le précise, et les chiffres des tableaux
  du rapport restent la référence. Il en va de même pour ce qu'un assistant
  connecté dit des chiffres renvoyés par les outils.
- **Exposition au fournisseur** : l'utilisation d'un fournisseur cloud envoie
  le texte du scénario à ce fournisseur dans le cadre de l'accord propre de
  l'utilisateur avec celui-ci. L'option gratuite de Cloudflare ne repose sur
  aucun accord de ce type : le texte passe par le serveur du site hébergé
  jusqu'à Cloudflare, sous le compte de l'exploitant du site. Les contenus
  réglementés, confidentiels ou personnels devraient utiliser les options sur
  l'appareil.
- **Service gratuit partagé** : l'option gratuite dispose d'un quota quotidien
  partagé par tous les visiteurs et peut être occupée ou épuisée. Aucune partie
  de l'analyse n'en dépend.
