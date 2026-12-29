/*
  ============================================================
  REVISIONES POR SECTOR (clientes de la plataforma)
  ============================================================
  Cada cliente tiene su propia tarea de Revisión. Las revisiones
  abiertas del mismo sector (tres primeras partes de la IP, ej:
  172.21.12.x) se muestran juntas en Tareas y en la ruta del
  técnico, y se asignan al mismo técnico como una sola parada.
  Las tareas del Excel (sin clienteId) no entran aquí.
  (Misma lógica que backend/src/utils/sectorRevision.js)
  ============================================================
*/

export const sectorDeIp = (ip) => {
  const partes = String(ip || "").trim().split(".");
  return partes.length === 4 && partes.every((p) => /^\d{1,3}$/.test(p)) ? partes.slice(0, 3).join(".") : "";
};

export const esRevisionPlataforma = (t) =>
  t?.accion === "Revision" && Boolean(t?.clienteId) && ["Pendiente", "Pospuesto"].includes(t?.estado);

// Junta las revisiones del mismo sector donde aparece la primera de ellas
export const agruparPorSector = (lista) => {
  const resultado = [];
  const usados = new Set();

  for (const tarea of lista) {
    const id = String(tarea._id);
    if (usados.has(id)) continue;

    const sector = esRevisionPlataforma(tarea) ? sectorDeIp(tarea.ip) : "";
    if (!sector) {
      resultado.push(tarea);
      usados.add(id);
      continue;
    }

    for (const otra of lista) {
      const otraId = String(otra._id);
      if (!usados.has(otraId) && esRevisionPlataforma(otra) && sectorDeIp(otra.ip) === sector) {
        resultado.push(otra);
        usados.add(otraId);
      }
    }
  }

  return resultado;
};

/*
  Paradas de la ruta de un técnico: cada tarea es una parada, salvo las
  revisiones del mismo sector, que juntas son una sola. La lista debe
  venir ordenada por ordenTecnico. Devuelve [[tarea, ...], ...].
*/
export const paradasDe = (lista) => {
  const paradas = [];
  let sectorAnterior = "";

  for (const tarea of agruparPorSector(lista)) {
    const sector = esRevisionPlataforma(tarea) ? sectorDeIp(tarea.ip) : "";
    if (sector && sector === sectorAnterior) paradas[paradas.length - 1].push(tarea);
    else paradas.push([tarea]);
    sectorAnterior = sector;
  }

  return paradas;
};
