// -----------------------------------------------------------------------------
// The user-facing texts: the connection status and the action answers, in
// English and French.
// -----------------------------------------------------------------------------

import { FEATURES } from './constants.js';
import { slovakTime } from './model.js';

/** The attribution CC BY 4.0 asks for: shown wherever the data is shown. */
export const ATTRIBUTION = {
  en: 'Source: Slovak Hydrometeorological Institute (SHMÚ), opendata.shmu.sk, CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/), values selected and converted. Data not quality controlled by SHMÚ.',
  fr: 'Source : Institut hydrométéorologique slovaque (SHMÚ), opendata.shmu.sk, CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/), valeurs choisies et converties. Données non contrôlées par le SHMÚ.',
};

/** Why a read failed, by SourceError kind. */
export function reason(kind) {
  switch (kind) {
    case 'limited':
      return { en: 'too many requests', fr: 'trop de requêtes' };
    case 'server':
      return { en: 'service unavailable', fr: 'service indisponible' };
    case 'refused':
      return { en: 'access refused by SHMU', fr: 'accès refusé par le SHMU' };
    case 'missing':
      return { en: 'no recent file on the server', fr: 'aucun fichier récent sur le serveur' };
    case 'answer':
      return { en: 'unreadable answer', fr: 'réponse illisible' };
    case 'ahead':
      return {
        en: 'measurements dated in the future: check the clock of this Gladys, or SHMU changed the time of its files',
        fr: "mesures datées dans le futur : vérifiez l'horloge de ce Gladys, ou le SHMU a changé l'heure de ses fichiers",
      };
    case 'http':
      return { en: 'unexpected answer', fr: 'réponse inattendue' };
    default:
      return { en: 'network error', fr: 'erreur réseau' };
  }
}

const both = (text) => ({ en: text('en'), fr: text('fr') });

/** 12.345 -> "12.3"; "12,3" in French. */
const numberText = (value, lang) => {
  const text = String(Math.round(value * 10) / 10);
  return lang === 'fr' ? text.replace('.', ',') : text;
};

const SHOWN = new Map([
  [FEATURES.TEMPERATURE, ['', '', '°C']],
  [FEATURES.GROUND_TEMPERATURE, ['ground', 'sol', '°C']],
  [FEATURES.HUMIDITY, ['humidity', 'humidité', '%']],
  [FEATURES.PRESSURE, ['pressure', 'pression', 'hPa']],
  [FEATURES.WIND_SPEED, ['wind', 'vent', 'm/s']],
  [FEATURES.WIND_GUST, ['maximum', 'maximum', 'm/s']],
  [FEATURES.WIND_DIRECTION, ['from', 'de', '°']],
  [FEATURES.RAIN_RATE, ['precipitation', 'précipitations', 'mm/h']],
  [FEATURES.VISIBILITY, ['visibility', 'visibilité', 'm']],
  [FEATURES.SNOW_DEPTH, ['snow', 'neige', 'cm']],
  [FEATURES.SOIL_5, ['soil 5 cm', 'terre 5 cm', '°C']],
  [FEATURES.SOIL_10, ['soil 10 cm', 'terre 10 cm', '°C']],
  [FEATURES.SOIL_20, ['soil 20 cm', 'terre 20 cm', '°C']],
  [FEATURES.SOIL_50, ['soil 50 cm', 'terre 50 cm', '°C']],
  [FEATURES.SOIL_100, ['soil 100 cm', 'terre 100 cm', '°C']],
  [FEATURES.SOIL_MOISTURE_10, ['soil moisture', 'humidité de la terre', '%']],
]);

/** A value for the test button: "wind 3.2 m/s". */
export function valueText(key, value) {
  if (key === FEATURES.RAIN) {
    return value === 1
      ? { en: 'precipitation detected', fr: 'précipitations détectées' }
      : { en: 'no precipitation detected', fr: 'pas de précipitations détectées' };
  }
  const [en, fr, unit] = SHOWN.get(key);
  return both((lang) => `${lang === 'fr' ? fr : en} ${numberText(value, lang)} ${unit}`.trim());
}

/** A sensor that is not believed now, for the test button. */
export function doubtText([key, why]) {
  if (key === FEATURES.RAIN) {
    return {
      en: 'precipitation detector doubtful (not published)',
      fr: 'détecteur de précipitations douteux (non publié)',
    };
  }
  return why === 'checking'
    ? {
        en: 'snow depth being checked, for up to about 12 hours',
        fr: "hauteur de neige en cours de vérification, jusqu'à 12 h environ",
      }
    : {
        en: 'snow sensor doubtful (new depth not published)',
        fr: 'capteur de neige douteux (nouvelle hauteur non publiée)',
      };
}

const stationList = (stations) => stations.map((s) => `- ${s.id}: ${s.name}`).join('\n');

export const T = {
  noStation: {
    en: 'No station chosen: enter station numbers (or names) in the configuration. The "Search stations" button finds them.',
    fr: 'Aucune station choisie : saisissez des numéros (ou des noms) de stations dans la configuration. Le bouton « Chercher des stations » les trouve.',
  },
  ok: ({ stations, interval, fresh }) => ({
    en: `${stations} station(s), ${fresh} with a current value, read every ${interval} min.`,
    fr: `${stations} station(s), dont ${fresh} avec une valeur actuelle, lues toutes les ${interval} min.`,
  }),
  notReadYet: (at) => ({
    en: `Not read yet: first read at ${slovakTime(at)}.`,
    fr: `Pas encore lu : première lecture à ${slovakTime(at)}.`,
  }),
  failed: (r, at) => ({
    en: `The last read failed (${r.en}). Next try at ${slovakTime(at)}.`,
    fr: `La dernière lecture a échoué (${r.fr}). Nouvel essai à ${slovakTime(at)}.`,
  }),
  lastRead: (at) => ({
    en: `Last read: ${slovakTime(at)}.`,
    fr: `Dernière lecture : ${slovakTime(at)}.`,
  }),
  notInFile: (labels) => ({
    en: `No value in the last file (unknown number, silent or closed station): ${labels.join(', ')}.`,
    fr: `Aucune valeur dans le dernier fichier (numéro inconnu, station muette ou fermée) : ${labels.join(', ')}.`,
  }),
  stale: (labels) => ({
    en: `No current value: ${labels.join(', ')}.`,
    fr: `Aucune valeur actuelle : ${labels.join(', ')}.`,
  }),
  checking: (labels) => ({
    en: `Snow depth being checked, for up to about 12 hours: ${labels.join(', ')}.`,
    fr: `Hauteur de neige en cours de vérification, jusqu'à 12 h environ : ${labels.join(', ')}.`,
  }),
  doubtful: (labels) => ({
    en: `Doubtful sensor, not published (the test button names it): ${labels.join(', ')}.`,
    fr: `Capteur douteux, non publié (le bouton de test dit lequel) : ${labels.join(', ')}.`,
  }),
  unresolved: (entries) => ({
    en: `Not found or ambiguous, use the station number: ${entries.join(', ')}.`,
    fr: `Introuvable ou ambigu, utilisez le numéro de la station : ${entries.join(', ')}.`,
  }),
  tooMany: (max) => ({
    en: `Only the first ${max} stations are read.`,
    fr: `Seules les ${max} premières stations sont lues.`,
  }),
  storeUnreadable: {
    en: 'The /data folder cannot be read for now: it is tried again on its own.',
    fr: 'Le dossier /data est illisible pour le moment : il est réessayé tout seul.',
  },
  configFailed: (at) => ({
    en: `The configuration could not be read from Gladys: new try at ${slovakTime(at)}.`,
    fr: `La configuration n'a pas pu être lue depuis Gladys : nouvel essai à ${slovakTime(at)}.`,
  }),

  stationLine: (label, values, at) => ({
    en: `- ${label}: ${values.map((v) => v.en).join(', ')} (${at})`,
    fr: `- ${label} : ${values.map((v) => v.fr).join(', ')} (${at})`,
  }),
  stationOld: (label, at) => ({
    en: `- ${label}: last measured ${slovakTime(at)}, too old: not published`,
    fr: `- ${label} : dernière mesure le ${slovakTime(at)}, trop ancienne : non publiée`,
  }),
  stationAbsent: (label) => ({
    en: `- ${label}: no value in the last file`,
    fr: `- ${label} : aucune valeur dans le dernier fichier`,
  }),
  stationUnread: (label) => ({
    en: `- ${label}: not read yet`,
    fr: `- ${label} : pas encore lue`,
  }),

  noMatch: (query) => ({
    en: `No station matches "${query}".`,
    fr: `Aucune station ne correspond à « ${query} ».`,
  }),
  matches: (stations, more) => ({
    en: `Copy the number into "Stations":\n${stationList(stations)}${more > 0 ? `\n… and ${more} more.` : ''}`,
    fr: `Copiez le numéro dans « Stations » :\n${stationList(stations)}${more > 0 ? `\n… et ${more} de plus.` : ''}`,
  }),
  nearest: (houses) =>
    both((lang) =>
      [
        lang === 'fr' ? 'Copiez le numéro dans « Stations » :' : 'Copy the number into "Stations":',
        ...houses.flatMap(({ name, found }) => [
          lang === 'fr' ? `Près de ${name} :` : `Near ${name}:`,
          ...found.map(
            ({ station, km }) => `- ${station.id}: ${station.name}, ${Math.round(km)} km`,
          ),
        ]),
      ].join('\n'),
    ),
  noHouse: {
    en: 'No house of this Gladys has a position: type a few letters of a station name instead.',
    fr: "Aucune maison de ce Gladys n'a de position : tapez plutôt quelques lettres d'un nom de station.",
  },
  housesFailed: {
    en: 'Gladys did not give the houses: try again, or type a few letters of a station name.',
    fr: "Gladys n'a pas donné les maisons : réessayez, ou tapez quelques lettres d'un nom de station.",
  },
};
