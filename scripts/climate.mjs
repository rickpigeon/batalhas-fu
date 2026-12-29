import { BIOMES, MANA_ELEMENTS, num } from "./constants.mjs";

export const MAX_LAYERS = 6;
export const MAX_MANA = 4;

export const WEATHER = {
  chuva: { label: "Chuva", icon: "bfu-ic bfu-ic-cloud-rain", group: "agua" },
  garoa: { label: "Garoa", icon: "bfu-ic bfu-ic-cloud-drizzle", group: "agua" },
  tempestade: { label: "Tempestade", icon: "bfu-ic bfu-ic-cloud-lightning", group: "agua" },
  relampagos: { label: "Relâmpagos", icon: "bfu-ic bfu-ic-zap", group: "agua" },
  granizo: { label: "Granizo", icon: "bfu-ic bfu-ic-cloud-hail", group: "agua" },
  goteiras: { label: "Goteiras", icon: "bfu-ic bfu-ic-droplet", group: "agua" },
  bolhas: { label: "Bolhas", icon: "bfu-ic bfu-ic-circle-dot", group: "agua" },
  neve: { label: "Neve", icon: "bfu-ic bfu-ic-snowflake", group: "frio" },
  nevasca: { label: "Nevasca", icon: "bfu-ic bfu-ic-wind-snow", group: "frio" },
  areia: { label: "Tempestade de areia", icon: "bfu-ic bfu-ic-wind", group: "vento" },
  vento: { label: "Ventania", icon: "bfu-ic bfu-ic-wind", group: "vento" },
  feno: { label: "Feno rolando", icon: "bfu-ic bfu-ic-loader-circle", group: "vento" },
  poeira: { label: "Poeira", icon: "bfu-ic bfu-ic-cloud-fog", group: "vento" },
  cinzas: { label: "Cinzas", icon: "bfu-ic bfu-ic-flame", group: "fogo" },
  brasas: { label: "Brasas", icon: "bfu-ic bfu-ic-flame", group: "fogo" },
  meteoros: { label: "Chuva de meteoros", icon: "bfu-ic bfu-ic-orbit", group: "fogo" },
  folhas: { label: "Folhas", icon: "bfu-ic bfu-ic-leaf", group: "natureza" },
  petalas: { label: "Pétalas", icon: "bfu-ic bfu-ic-flower-tulip", group: "natureza" },
  polen: { label: "Pólen", icon: "bfu-ic bfu-ic-sprout", group: "natureza" },
  sementes: { label: "Dentes-de-leão", icon: "bfu-ic bfu-ic-feather", group: "natureza" },
  vagalumes: { label: "Vaga-lumes", icon: "bfu-ic bfu-ic-bug", group: "natureza" },
  esporos: { label: "Esporos", icon: "bfu-ic bfu-ic-virus", group: "natureza" },
  passaros: { label: "Pássaros", icon: "bfu-ic bfu-ic-bird", group: "natureza" },
  morcegos: { label: "Morcegos", icon: "bfu-ic bfu-ic-ghost", group: "natureza" },
  neblina: { label: "Neblina", icon: "bfu-ic bfu-ic-cloud-fog", group: "ceu" },
  bruma: { label: "Bruma no chão", icon: "bfu-ic bfu-ic-waves", group: "ceu" },
  estrelas: { label: "Estrelas", icon: "bfu-ic bfu-ic-star", group: "ceu" },
  cadentes: { label: "Estrelas cadentes", icon: "bfu-ic bfu-ic-star-half", group: "ceu" },
  aurora: { label: "Aurora", icon: "bfu-ic bfu-ic-rainbow", group: "ceu" },
  raios: { label: "Raios de luz", icon: "bfu-ic bfu-ic-sun", group: "ceu" },
  faiscas: { label: "Brilhos mágicos", icon: "bfu-ic bfu-ic-wand", group: "magia" },
  penas: { label: "Penas", icon: "bfu-ic bfu-ic-feather", group: "magia" }
};

export const WEATHER_GROUPS = {
  agua: "Chuva e água",
  frio: "Frio",
  vento: "Vento e areia",
  fogo: "Fogo e cinzas",
  natureza: "Natureza",
  ceu: "Céu e luz",
  magia: "Magia"
};

export const TINTS = {
  "": { label: "Nenhum" },
  noite: { label: "Noite", color: "rgba(14, 26, 70, .45)" },
  entardecer: { label: "Entardecer", color: "rgba(255, 128, 60, .2)" },
  alvorada: { label: "Alvorada", color: "rgba(255, 190, 215, .16)" },
  tempestade: { label: "Céu de tempestade", color: "rgba(30, 38, 56, .38)" },
  sombrio: { label: "Sombrio", color: "rgba(0, 0, 0, .3)", vignette: "rgba(0, 0, 0, .75)" },
  sangue: { label: "Lua de sangue", color: "rgba(130, 0, 20, .26)", vignette: "rgba(60, 0, 8, .55)" },
  espectral: { label: "Espectral", color: "rgba(60, 255, 170, .12)", vignette: "rgba(0, 40, 30, .5)" },
  sepia: { label: "Sépia", color: "rgba(150, 105, 50, .22)" },
  dourado: { label: "Luz dourada", color: "rgba(255, 205, 110, .16)" },
  gelido: { label: "Gélido", color: "rgba(170, 220, 255, .18)", vignette: "rgba(220, 245, 255, .45)" }
};

export const PRESETS = {
  limpo: { label: "Céu limpo", icon: "bfu-ic bfu-ic-sun", clima: { mana: [], layers: [], tint: "" } },
  chuvoso: { label: "Dia chuvoso", icon: "bfu-ic bfu-ic-cloud-rain", clima: { mana: [], layers: ["chuva", "neblina"], tint: "tempestade" } },
  tempestadeEletrica: { label: "Tempestade elétrica", icon: "bfu-ic bfu-ic-cloud-lightning", clima: { mana: ["bolt"], layers: ["tempestade", "vento"], tint: "tempestade", wind: 0.4 } },
  inverno: { label: "Inverno cruel", icon: "bfu-ic bfu-ic-snowflake", clima: { mana: ["ice"], layers: ["nevasca", "bruma"], tint: "gelido", wind: 0.6 } },
  deserto: { label: "Tormenta no deserto", icon: "bfu-ic bfu-ic-wind", clima: { mana: [], layers: ["areia", "poeira", "feno"], tint: "entardecer", wind: 0.8 } },
  inferno: { label: "Inferno", icon: "bfu-ic bfu-ic-flame", clima: { mana: ["fire"], layers: ["brasas", "cinzas", "meteoros"], tint: "sangue" } },
  bosque: { label: "Bosque encantado", icon: "bfu-ic bfu-ic-tree", clima: { mana: ["light"], layers: ["vagalumes", "petalas", "raios"], tint: "dourado" } },
  pantano: { label: "Pântano venenoso", icon: "bfu-ic bfu-ic-droplets", clima: { mana: ["poison"], layers: ["esporos", "bruma", "neblina"], tint: "espectral" } },
  noite: { label: "Noite estrelada", icon: "bfu-ic bfu-ic-moon", clima: { mana: [], layers: ["estrelas", "cadentes", "vagalumes"], tint: "noite" } },
  trevas: { label: "Domínio das trevas", icon: "bfu-ic bfu-ic-skull", clima: { mana: ["dark"], layers: ["morcegos", "neblina"], tint: "sombrio" } },
  celestial: { label: "Juízo celestial", icon: "bfu-ic bfu-ic-feather", clima: { mana: ["light", "air"], layers: ["penas", "raios", "faiscas"], tint: "alvorada" } },
  abismo: { label: "Fundo do mar", icon: "bfu-ic bfu-ic-waves", clima: { mana: ["ice"], layers: ["bolhas", "raios"], tint: "noite" } }
};

const BIOME_LAYER = { folhas: "folhas", neve: "neve", brasas: "brasas", areia: "areia", vagalumes: "vagalumes", poeira: "poeira", brisa: "vento", polen: "polen" };

export function biomeLayer(biome) {
  return BIOME_LAYER[BIOMES[biome]?.ambient] ?? "poeira";
}

export function normalizeClimate(raw) {
  const o = raw && typeof raw === "object" ? raw : {};
  const list = (v, ok, max) => [...new Set((Array.isArray(v) ? v : []).filter(x => ok(x)))].slice(0, max);
  return {
    mana: list(o.mana, x => MANA_ELEMENTS.includes(x), MAX_MANA),
    layers: list(o.layers, x => Object.prototype.hasOwnProperty.call(WEATHER, x), MAX_LAYERS),
    tint: typeof o.tint === "string" && Object.prototype.hasOwnProperty.call(TINTS, o.tint) ? o.tint : "",
    intensity: num(o.intensity, 1, 0.25, 2),
    wind: num(o.wind, 0, -1, 1)
  };
}

export function startingClimate(setup) {
  const layers = setup.weather === "nenhum" ? [] : setup.weather ? [setup.weather] : [biomeLayer(setup.biome)];
  return normalizeClimate({ mana: setup.mana ? [setup.mana] : [], layers, tint: "", intensity: 1, wind: setup.biome === "deserto" ? 0.6 : 0 });
}

export function climateOf(scene, battleFlags) {
  const raw = scene?.getFlag?.("batalhas-fu", "clima") ?? scene?.flags?.["batalhas-fu"]?.clima;
  if ( raw ) return normalizeClimate(raw);
  const b = battleFlags ?? {};
  return normalizeClimate({ mana: b.mana ? [b.mana] : [], layers: [biomeLayer(b.biome ?? "planicie")] });
}
