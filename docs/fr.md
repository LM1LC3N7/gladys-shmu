# SHMU Slovakia Weather (météo en Slovaquie)

**Pas un système d'alerte** : pour les orages, les crues ou la neige, suivez les
alertes officielles. Intégration non officielle, ni affiliée au SHMU ni
approuvée par lui. Elle n'a **jamais été testée** par une vraie installation
Gladys pour l'instant.

Elle amène dans Gladys les mesures actuelles des stations météo automatiques
que vous choisissez en Slovaquie, d'après les données ouvertes de l'Institut
hydrométéorologique slovaque (SHMÚ). Ni compte, ni clé. Les alertes météo ne
sont pas incluses.

## Source et licence

Source : Institut hydrométéorologique slovaque (SHMÚ),
[opendata.shmu.sk](https://opendata.shmu.sk/README.txt), licence
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Les valeurs sont
choisies, et certaines converties (voir le tableau). Le SHMÚ les publie presque
en temps réel : elles **n'ont pas passé de contrôle de qualité**.

En utilisant ce serveur, vous acceptez que le SHMÚ garde votre adresse IP 30
jours au plus, pour le faire fonctionner et le protéger. C'est l'adresse de
votre Gladys : chaque Gladys lit le serveur elle-même. Le nom SHMÚ est une
marque de son titulaire ; cette intégration non officielle n'est ni affiliée à
lui ni approuvée par lui, et n'utilise aucun logo.

## Configuration

1. **Stations** : des numéros de stations (5 chiffres commençant par 11, comme
   `11816`) ou des noms, séparés par des virgules, 8 au maximum. Un nom doit
   désigner une seule station ; les accents ne comptent pas. Le bouton
   **Chercher des stations** donne les numéros : tapez quelques lettres, ou
   laissez vide pour les 5 stations les plus proches de chacune de vos maisons.
2. **Intervalle de lecture** : 10 minutes par défaut, de 5 à 20. Le SHMÚ publie
   un fichier toutes les 5 minutes.

Enregistrez : les stations apparaissent dans l'onglet **Découverte** une fois le
fichier lu.

La position de vos maisons sert seulement à trouver les stations proches, quand
vous appuyez sur le bouton : elle n'est ni envoyée au SHMÚ, ni écrite dans les
journaux, ni enregistrée.

## Ce que vous obtenez, par station

Seuls les capteurs présents dans une station deviennent des fonctions (environ
la moitié des stations mesurent la pression, un tiers la visibilité et la
terre).

| Fonction                       | Unité   | Ce que c'est                                                                                                                      | Actuelle |
| ------------------------------ | ------- | --------------------------------------------------------------------------------------------------------------------------------- | -------- |
| Temperature                    | °C      | l'air, à 2 m du sol, moyenne d'une minute                                                                                         | 60 min   |
| Ground temperature (5 cm)      | °C      | l'air, à 5 cm du sol                                                                                                              | 60 min   |
| Humidity                       | %       | humidité relative de l'air, 100 au plus                                                                                           | 60 min   |
| Pressure at the station        | hPa     | **non ramenée au niveau de la mer** : environ 720 hPa sur les plus hauts sommets                                                  | 60 min   |
| Wind speed (1 min)             | m/s     | moyenne d'une minute                                                                                                              | 40 min   |
| Wind maximum (5 min)           | m/s     | vitesse la plus haute des 5 dernières minutes du fichier (pas depuis la dernière lecture)                                         | 40 min   |
| Wind direction (1 min)         | °       | d'où vient le vent (0 ou 360 : nord) ; inconnue sans vent                                                                         | 40 min   |
| Precipitation rate (5 min)     | mm/h    | cumuls des 5 dernières minutes, ramenés à l'heure : 0,1 mm en 5 minutes donne 1,2 mm/h. Pas un cumul de la journée                | 40 min   |
| Precipitation detected (5 min) | oui/non | le détecteur a vu de la pluie ou de la neige ces 5 dernières minutes, même trop peu pour être mesurée (voir « Capteurs douteux ») | 40 min   |
| Visibility                     | m       | visibilité (portée optique météorologique) : 20 000 m veut dire « 20 km ou plus » sur certaines stations                          | 40 min   |
| Snow depth                     | cm      | neige au sol (voir « Capteurs douteux »)                                                                                          | 120 min  |
| Soil temperature (5 cm)        | °C      | terre, à 5 cm de profondeur                                                                                                       | 120 min  |
| Soil temperature (10 cm)       | °C      | terre, à 10 cm de profondeur                                                                                                      | 120 min  |
| Soil temperature (20 cm)       | °C      | terre, à 20 cm de profondeur                                                                                                      | 120 min  |
| Soil temperature (50 cm)       | °C      | terre, à 50 cm de profondeur                                                                                                      | 120 min  |
| Soil temperature (100 cm)      | °C      | terre, à 1 m de profondeur                                                                                                        | 120 min  |
| Soil moisture (10 cm)          | %       | humidité de la terre, en volume, à 10 cm de profondeur                                                                            | 120 min  |
| Measured at (Slovak time)      | texte   | l'heure de la valeur actuelle la plus récente, CET ou CEST                                                                        |          |

- Les températures sont des sondes extérieures : Gladys ne les compte pas dans
  la température d'une pièce.
- Une valeur vide, illisible ou hors plage est inconnue, jamais 0. Une humidité
  entre 100 et 105 % (capteur saturé) donne 100. Les valeurs sur 5 minutes
  demandent au moins 3 minutes reçues.
- Une valeur plus vieille que sa limite (« Actuelle ») n'est plus publiée.
  Gladys continue alors d'afficher la dernière : regardez « Measured at » et le
  statut.
- Une nouvelle mesure est une valeur en direct (une scène peut y réagir) quand
  elle a moins de 40 minutes. La première valeur d'une fonction, une valeur en
  retard, ou renvoyée après une reconnexion porte sa date de mesure à la place.

### Capteurs douteux

Le SHMÚ publie les mesures sans contrôle de qualité, et **un capteur en panne peut
donner une valeur fausse pendant des jours**. Deux d'entre eux sont surveillés,
avec les seules mesures de la station. Une valeur douteuse est inconnue : elle
n'est pas publiée, le statut nomme la station, et le bouton **Tester les
stations** dit quel capteur. Gladys continue d'afficher la dernière valeur reçue.

- **Snow depth** (neige) :
  - un saut de plus de 5 cm entre deux mesures (10 cm de plus par heure sans
    lecture, 30 cm au plus) attend que la nouvelle hauteur ait tenu 12 heures et
    un peu varié. De courtes mesures fausses ne remettent pas ces 12 heures à
    zéro, tant qu'elles durent 45 minutes au plus en tout ; un capteur qui
    clignote plus que cela entre deux hauteurs n'est pas cru ;
  - de même pour la première hauteur, si elle dépasse 5 cm : **sur une station
    enneigée, la valeur arrive environ 12 heures après l'ajout**, plus tard si le
    capteur est instable. Pendant les 13 premières heures, le statut et le bouton
    disent « hauteur de neige en cours de vérification », puis « douteux »
    jusqu'à l'arrivée de la valeur ;
  - une baisse de 10 cm au plus (la neige se tasse) n'attend qu'une heure
    environ, sauf si elle passe sous 1 cm : un sol nu attend les 12 heures ;
  - plus de 5 cm de neige sont refusés quand l'air à 5 cm du sol est resté à
    5 °C ou plus pendant 24 heures (l'air à 2 m à 10 °C ou plus, si l'autre n'est
    pas mesuré).
- **Precipitation detected** (précipitations détectées) : inconnu quand le
  détecteur a vu des précipitations à chaque seconde des minutes lues pendant 24
  heures alors que le pluviomètre n'a rien mesuré, jusqu'à ce que le détecteur
  s'interrompe. Avant ces 24 heures, il donne « oui ». Une station sans
  pluviomètre ne peut pas être vérifiée.

**L'intégration ne voit pas toutes les pannes.** Un capteur de neige qui garde une
hauteur fausse en variant un peu, ou qui se trompe de quelques centimètres, passe.
Quelques millimètres sont souvent du bruit (herbe, capteur lui-même), pas de la
neige. Ne fondez jamais une scène sur la hauteur de neige ou le détecteur de
précipitations seuls.

Non inclus, faute d'une unité documentée ou qui existe dans Gladys :
rayonnement solaire, ensoleillement, débit de dose gamma, code du temps
présent, conductivité de la terre, et les humidités de la terre plus profondes
(les deux descriptions publiées par le SHMÚ donnent des profondeurs
différentes).

## Les lectures

Un seul fichier contient toutes les stations (environ 310 Ko) : il est lu une
fois par intervalle, quel que soit le nombre de stations, après la page qui
liste les fichiers du jour. Un fichier déjà lu n'est pas téléchargé de nouveau.
Un redémarrage, une reconnexion, une nouvelle configuration ou les boutons ne
lisent pas plus tôt.

Après un échec, l'essai suivant attend 10 minutes, puis 20, 40… jusqu'à 6
heures, et au moins ce que demande le serveur, dans la limite de ces 6 heures.
Le statut montre une panne après 3 échecs de suite, ou dès qu'aucune valeur
n'est actuelle. Rien n'est publié pendant ce temps, et vos appareils restent.

Une station sans aucune valeur dans le dernier fichier est nommée dans le
statut ; son appareil reste dans Gladys. Supprimez-le vous-même si la station
est fermée.

## Boutons

- **Tester les stations** : les valeurs actuelles de chaque station, et le
  statut avec la raison d'un échec. Lit la source seulement si l'intervalle est
  écoulé.
- **Chercher des stations** : voir plus haut. Il ne fait aucune requête au SHMÚ.
