import type { RoutePlace } from "./routing";

/**
 * Small offline gazetteer for frequent Spanish localities.
 * Used only when the live geocoder is unavailable, so the route planner
 * remains usable (P0.1 fallback). Coordinates are city-level approximations.
 */
const FALLBACK_PLACES: Array<Omit<RoutePlace, "source">> = [
  { id: "fallback:madrid", name: "Madrid", detail: "Comunidad de Madrid, España", lat: 40.4168, lon: -3.7038, kind: "locality" },
  { id: "fallback:barcelona", name: "Barcelona", detail: "Cataluña, España", lat: 41.3874, lon: 2.1686, kind: "locality" },
  { id: "fallback:valencia", name: "Valencia", detail: "Comunitat Valenciana, España", lat: 39.4699, lon: -0.3763, kind: "locality" },
  { id: "fallback:sevilla", name: "Sevilla", detail: "Andalucía, España", lat: 37.3891, lon: -5.9845, kind: "locality" },
  { id: "fallback:zaragoza", name: "Zaragoza", detail: "Aragón, España", lat: 41.6488, lon: -0.8891, kind: "locality" },
  { id: "fallback:malaga", name: "Málaga", detail: "Andalucía, España", lat: 36.7213, lon: -4.4214, kind: "locality" },
  { id: "fallback:murcia", name: "Murcia", detail: "Región de Murcia, España", lat: 37.9922, lon: -1.1307, kind: "locality" },
  { id: "fallback:palma", name: "Palma", detail: "Illes Balears, España", lat: 39.5696, lon: 2.6502, kind: "locality" },
  { id: "fallback:bilbao", name: "Bilbao", detail: "País Vasco, España", lat: 43.2630, lon: -2.9350, kind: "locality" },
  { id: "fallback:alicante", name: "Alicante", detail: "Comunitat Valenciana, España", lat: 38.3452, lon: -0.4810, kind: "locality" },
  { id: "fallback:cordoba", name: "Córdoba", detail: "Andalucía, España", lat: 37.8882, lon: -4.7794, kind: "locality" },
  { id: "fallback:valladolid", name: "Valladolid", detail: "Castilla y León, España", lat: 41.6523, lon: -4.7245, kind: "locality" },
  { id: "fallback:vigo", name: "Vigo", detail: "Galicia, España", lat: 42.2406, lon: -8.7207, kind: "locality" },
  { id: "fallback:gijon", name: "Gijón", detail: "Asturias, España", lat: 43.5322, lon: -5.6611, kind: "locality" },
  { id: "fallback:a-coruna", name: "A Coruña", detail: "Galicia, España", lat: 43.3623, lon: -8.4115, kind: "locality" },
  { id: "fallback:granada", name: "Granada", detail: "Andalucía, España", lat: 37.1773, lon: -3.5986, kind: "locality" },
  { id: "fallback:oviedo", name: "Oviedo", detail: "Asturias, España", lat: 43.3614, lon: -5.8593, kind: "locality" },
  { id: "fallback:santander", name: "Santander", detail: "Cantabria, España", lat: 43.4623, lon: -3.8100, kind: "locality" },
  { id: "fallback:toledo", name: "Toledo", detail: "Castilla-La Mancha, España", lat: 39.8628, lon: -4.0273, kind: "locality" },
  { id: "fallback:burgos", name: "Burgos", detail: "Castilla y León, España", lat: 42.3439, lon: -3.6969, kind: "locality" },
  { id: "fallback:salamanca", name: "Salamanca", detail: "Castilla y León, España", lat: 40.9701, lon: -5.6635, kind: "locality" },
  { id: "fallback:leon", name: "León", detail: "Castilla y León, España", lat: 42.5987, lon: -5.5671, kind: "locality" },
  { id: "fallback:albacete", name: "Albacete", detail: "Castilla-La Mancha, España", lat: 38.9943, lon: -1.8585, kind: "locality" },
  { id: "fallback:badajoz", name: "Badajoz", detail: "Extremadura, España", lat: 38.8794, lon: -6.9707, kind: "locality" },
  { id: "fallback:caceres", name: "Cáceres", detail: "Extremadura, España", lat: 39.4753, lon: -6.3724, kind: "locality" },
  { id: "fallback:logrono", name: "Logroño", detail: "La Rioja, España", lat: 42.4627, lon: -2.4450, kind: "locality" },
  { id: "fallback:pamplona", name: "Pamplona", detail: "Navarra, España", lat: 42.8125, lon: -1.6458, kind: "locality" },
  { id: "fallback:san-sebastian", name: "San Sebastián", detail: "País Vasco, España", lat: 43.3183, lon: -1.9812, kind: "locality" },
  { id: "fallback:vitoria", name: "Vitoria-Gasteiz", detail: "País Vasco, España", lat: 42.8467, lon: -2.6716, kind: "locality" },
  { id: "fallback:tarragona", name: "Tarragona", detail: "Cataluña, España", lat: 41.1189, lon: 1.2445, kind: "locality" },
  { id: "fallback:girona", name: "Girona", detail: "Cataluña, España", lat: 41.9794, lon: 2.8214, kind: "locality" },
  { id: "fallback:lleida", name: "Lleida", detail: "Cataluña, España", lat: 41.6176, lon: 0.6200, kind: "locality" },
  { id: "fallback:castellon", name: "Castellón de la Plana", detail: "Comunitat Valenciana, España", lat: 39.9864, lon: -0.0513, kind: "locality" },
  { id: "fallback:almeria", name: "Almería", detail: "Andalucía, España", lat: 36.8340, lon: -2.4637, kind: "locality" },
  { id: "fallback:cadiz", name: "Cádiz", detail: "Andalucía, España", lat: 36.5271, lon: -6.2886, kind: "locality" },
  { id: "fallback:huelva", name: "Huelva", detail: "Andalucía, España", lat: 37.2614, lon: -6.9447, kind: "locality" },
  { id: "fallback:jaen", name: "Jaén", detail: "Andalucía, España", lat: 37.7796, lon: -3.7849, kind: "locality" },
  { id: "fallback:cuenca", name: "Cuenca", detail: "Castilla-La Mancha, España", lat: 40.0704, lon: -2.1374, kind: "locality" },
  { id: "fallback:guadalajara", name: "Guadalajara", detail: "Castilla-La Mancha, España", lat: 40.6325, lon: -3.1602, kind: "locality" },
  { id: "fallback:ciudad-real", name: "Ciudad Real", detail: "Castilla-La Mancha, España", lat: 38.9848, lon: -3.9274, kind: "locality" },
  { id: "fallback:segovia", name: "Segovia", detail: "Castilla y León, España", lat: 40.9429, lon: -4.1088, kind: "locality" },
  { id: "fallback:avila", name: "Ávila", detail: "Castilla y León, España", lat: 40.6565, lon: -4.6812, kind: "locality" },
  { id: "fallback:soria", name: "Soria", detail: "Castilla y León, España", lat: 41.7636, lon: -2.4790, kind: "locality" },
  { id: "fallback:zamora", name: "Zamora", detail: "Castilla y León, España", lat: 41.5035, lon: -5.7468, kind: "locality" },
  { id: "fallback:palencia", name: "Palencia", detail: "Castilla y León, España", lat: 42.0096, lon: -4.5288, kind: "locality" },
  { id: "fallback:huesca", name: "Huesca", detail: "Aragón, España", lat: 42.1362, lon: -0.4087, kind: "locality" },
  { id: "fallback:teruel", name: "Teruel", detail: "Aragón, España", lat: 40.3457, lon: -1.1064, kind: "locality" },
  { id: "fallback:ourense", name: "Ourense", detail: "Galicia, España", lat: 42.3400, lon: -7.8646, kind: "locality" },
  { id: "fallback:lugo", name: "Lugo", detail: "Galicia, España", lat: 43.0097, lon: -7.5567, kind: "locality" },
  { id: "fallback:pontevedra", name: "Pontevedra", detail: "Galicia, España", lat: 42.4310, lon: -8.6446, kind: "locality" },
  { id: "fallback:santiago", name: "Santiago de Compostela", detail: "Galicia, España", lat: 42.8782, lon: -8.5448, kind: "locality" },
  { id: "fallback:merida", name: "Mérida", detail: "Extremadura, España", lat: 38.9160, lon: -6.3437, kind: "locality" },
  { id: "fallback:ceuta", name: "Ceuta", detail: "Ceuta, España", lat: 35.8894, lon: -5.3213, kind: "locality" },
  { id: "fallback:melilla", name: "Melilla", detail: "Melilla, España", lat: 35.2923, lon: -2.9381, kind: "locality" },
  { id: "fallback:las-palmas", name: "Las Palmas de Gran Canaria", detail: "Canarias, España", lat: 28.1235, lon: -15.4363, kind: "locality" },
  { id: "fallback:santa-cruz-tenerife", name: "Santa Cruz de Tenerife", detail: "Canarias, España", lat: 28.4636, lon: -16.2518, kind: "locality" },
];

const SOURCE = { name: "Listado local (offline)", kind: "fallback" as const };

function normalize(s: string): string {
  return s
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .trim();
}

export function searchFallbackPlaces(query: string, limit = 5): RoutePlace[] {
  const q = normalize(query);
  if (q.length < 2) return [];
  const scored = FALLBACK_PLACES.map((p) => {
    const name = normalize(p.name);
    const detail = normalize(p.detail);
    let score = 0;
    if (name === q) score = 100;
    else if (name.startsWith(q)) score = 80;
    else if (name.includes(q)) score = 60;
    else if (detail.includes(q)) score = 20;
    return { p, score };
  }).filter((x) => x.score > 0);
  scored.sort((a, b) => b.score - a.score || a.p.name.localeCompare(b.p.name, "es"));
  return scored.slice(0, limit).map(({ p }) => ({ ...p, source: SOURCE }));
}
