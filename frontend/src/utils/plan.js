/*
  ============================================================
  FORMATO DEL PLAN
  ------------------------------------------------------------
  Convierte lo que se escriba (o lo que venga del Excel) en:

    [MEGAS] MEGAS [RESIDENCIAL|COMERCIAL] [URBANO|RURAL] - ILIMITADO

  - Megas: el número entre 2 y 900. Si hay varios, se prefiere
    el que va junto a "MEGAS", "MEGA", "MB" o "M".
  - RESIDENCIAL o COMERCIAL: si trae solo una de las dos palabras
    se usa esa; si trae ambas o ninguna, RESIDENCIAL.
  - URBANO o RURAL: si trae solo una se usa esa; si trae ambas
    o ninguna, URBANO.
  - Si no se encuentran las megas, devuelve "" (no es válido).

  Ej: "Plan 4 Megas Rural"  ->  "4 MEGAS RESIDENCIAL RURAL - ILIMITADO"

  Este mismo archivo existe en el backend y en el frontend:
  si se cambia uno, se debe cambiar el otro igual.
  ============================================================
*/

// Mayúsculas y sin tildes, para comparar palabras
const normalizar = (texto) =>
  String(texto ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase();

const contiene = (texto, ...palabras) =>
  palabras.some((p) => new RegExp(`(^|[^A-Z])${p}([^A-Z]|$)`).test(texto));

const elegir = (texto, opcionA, opcionB, porDefecto, variantesA = [], variantesB = []) => {
  const tieneA = contiene(texto, opcionA, ...variantesA);
  const tieneB = contiene(texto, opcionB, ...variantesB);
  if (tieneA && !tieneB) return opcionA;
  if (tieneB && !tieneA) return opcionB;
  return porDefecto;
};

const obtenerMegas = (texto) => {
  const valido = (n) => n >= 2 && n <= 900;

  // Primero el número que va junto a MEGAS / MEGA / MB / M
  for (const m of texto.matchAll(/(\d+)\s*(MEGAS?|MBPS|MB|M)(?![A-Z])/g)) {
    const n = Number(m[1]);
    if (valido(n)) return n;
  }

  // Si no, el primer número suelto entre 2 y 900
  for (const m of texto.matchAll(/(?<!\d)(\d+)(?!\d)/g)) {
    const n = Number(m[1]);
    if (valido(n)) return n;
  }

  return null;
};

export const formatearPlan = (texto) => {
  const t = normalizar(texto);
  const megas = obtenerMegas(t);

  if (!megas) return "";

  const tipo = elegir(t, "RESIDENCIAL", "COMERCIAL", "RESIDENCIAL", ["RECIDENCIAL"]);
  const zona = elegir(t, "URBANO", "RURAL", "URBANO", ["URBANA"], ["RURALES"]);

  return `${megas} MEGAS ${tipo} ${zona} - ILIMITADO`;
};
