/*
  ============================================================
  CATÁLOGO DE RED
  ------------------------------------------------------------
  Única fuente de las listas desplegables del servicio:

    Municipio → Core (los que tienen nodos en ese municipio)
              → Nodo (todos los nodos de ese Core)
              → Zona (forzada: cada nodo tiene una sola zona)

  Un Core puede tener nodos en varios municipios.
  Para agregar o cambiar un nodo se edita solo esta lista.

  Formato de cada fila: [Municipio, Core, Nodo, Zona]
  ============================================================
*/

export const RED = [
  ["ANTIOQUIA", "Stafe_Core1", "VIRGENCITA/NODO1", "Llano de Bolivar"],
  ["ANTIOQUIA", "Stafe_Core1", "PESCADOR/NODO2", "Llano de Bolivar"],
  ["ANTIOQUIA", "Stafe_Core1", "CANCHALLANO/NODO3", "Llano de Bolivar"],
  ["ANTIOQUIA", "Stafe_Core1", "JUANTALLO/NODO4", "Llano de Bolivar"],
  ["ANTIOQUIA", "Stafe_Core1", "COLEGURRE/NODO5", "Llano de Bolivar"],
  ["ANTIOQUIA", "Stafe_Core1", "MARIANGEL/NODO6", "Llano de Bolivar"],
  ["ANTIOQUIA", "Stafe_Core1", "CHORRITO/NODO7", "La variante"],
  ["ANTIOQUIA", "Stafe_Core1", "TORRELLANO/NODO8", "Llano de Bolivar"],
  ["ANTIOQUIA", "Stafe_Core1", "MIRAFLORESBAJA/NODO9", "Llano de Bolivar"],
  ["ANTIOQUIA", "Stafe_Core1", "ESCUELAMUSICA/NODO10", "Centro Histórico"],
  ["ANTIOQUIA", "Stafe_Core1", "TAMARINDO/NODO11", "Centro Histórico"],
  ["ANTIOQUIA", "Stafe_Core1", "MIRADOR/NODO12", "Mirador Del Cauca"],
  ["ANTIOQUIA", "Stafe_Core2", "SANANTONIO/NODO1", "Llano de Bolivar"],
  ["ANTIOQUIA", "Stafe_Core2", "GALLINAZO/NODO2", "Santa Lucia"],
  ["ANTIOQUIA", "Stafe_Core2", "PIOJOS/NODO3", "Santa Lucia"],
  ["ANTIOQUIA", "Stafe_Core2", "PARQUEPRINCIPAL/NODO4", "Centro Histórico"],
  ["ANTIOQUIA", "Stafe_Core2", "LOSGATOS/NODO5", "Llano de Bolivar"],
  ["ANTIOQUIA", "Stafe_Core2", "CORANTIOQUIA/NODO6", "Centro Histórico"],
  ["ANTIOQUIA", "Stafe_Core2", "ROBINSON/NODO7", "Centro Histórico"],
  ["ANTIOQUIA", "Stafe_Core2", "BARRANCALDIA/NODO8", "La Barranca"],
  ["ANTIOQUIA", "Stafe_Core2", "BARRANCAROSSI/NODO9", "La Barranca"],
  ["ANTIOQUIA", "Stafe_Core2", "CANCHABUGA/NODO10", "Buga"],
  ["ANTIOQUIA", "Stafe_Core2", "CITADELA/NODO12", "Buga"],
  ["ANTIOQUIA", "Stafe_Core2", "PALENQUE16-2/NODO13", "Buga"],
  ["ANTIOQUIA", "Stafe_Core3", "LANOVENA/NODO2", "Centro Histórico"],
  ["ANTIOQUIA", "Stafe_Core3", "PALENQUELA14/NODO3", "Buga"],
  ["ANTIOQUIA", "Stafe_Core3", "ARA/NODO4", "La variante"],
  ["ANTIOQUIA", "Stafe_Core3", "BUGALA16/NODO5", "Buga"],
  ["ANTIOQUIA", "Stafe_Core3", "BUGALA18/NODO6", "Buga"],
  ["ANTIOQUIA", "Stafe_Core3", "SANJUDAS/NODO7", "San Judas"],
  ["ANTIOQUIA", "Stafe_Core3", "HOSPITAL/NODO8", "Jesus"],
  ["ANTIOQUIA", "Stafe_Core3", "IGLESIAJESUS/NODO9", "Jesus"],
  ["ANTIOQUIA", "Stafe_Core3", "MAQUEABAJA/NODO10", "Maquea"],
  ["ANTIOQUIA", "Stafe_Core3", "MADRELAURA/NODO11", "Maquea"],
  ["ANTIOQUIA", "Stafe_Core3", "CLINICAZAPATO/NODO12", "Maquea"],
  ["ANTIOQUIA", "Stafe_Core4", "CLIENTES-TEMP", "Llano de Bolivar"],
  ["ANTIOQUIA", "Core_Zonas", "401-FTTX-INTERNET-PON1", "Antioquia"],
  ["ANTIOQUIA", "Core_Zonas", "413-FTTX-INTERNET-PON7", "Paso Real"],
  ["ANTIOQUIA", "Core_Zonas", "VLAN82-PASO", "Paso Real"],
  ["ANTIOQUIA", "Core_Zonas", "sfp3", "Llano de Bolivar"],
  ["ANTIOQUIA", "Core_Llanadas", "VLAN37-SECTOR-A3", "Quebrada Seca"],
  ["ANTIOQUIA", "Core_MSF", "VLAN71-SECTOR-MSF-A0", "Paso Real"],
  ["ANTIOQUIA", "Core_MSF", "VLAN72-SECTOR-MSF-A1", "Espinal"],
  ["ANTIOQUIA", "Core_MSF", "VLAN73-SECTOR-MSF-A2", "Espinal"],
  ["ANTIOQUIA", "Stafe_Filadelfia", "VLAN61-SECTOR-FLP-A0", "El Tunal"],
  ["ANTIOQUIA", "Stafe_Filadelfia", "VLAN62-SECTOR-FLP-A1", "El Tunal"],
  ["ANTIOQUIA", "Stafe_Filadelfia", "bridge1", "Filadelfia"],
  ["OLAYA", "Core_Zonas", "VLAN80-OSPF-PINONES", "Piñones"],
  ["OLAYA", "Core_Zonas", "VLAN81-JOSE-PTP", "Piñones"],
  ["OLAYA", "Core_Llanadas", "CLIENTES", "Llanadas"],
  ["OLAYA", "Core_Llanadas", "VLAN31-SUCRE", "Sucre"],
  ["OLAYA", "Core_Llanadas", "VLAN35-SECTOR-A1", "El Tunal"],
  ["OLAYA", "Core_Llanadas", "VLAN38-SECTOR-120", "La playa"],
  ["OLAYA", "Core_MSF", "VLAN76-PTPFLORIDA", "La Florida"],
  ["OLAYA", "Stafe_Filadelfia", "VLAN63-SECTOR-FLP-A2", "Sucre"],
  ["OLAYA", "Stafe_Filadelfia", "VLAN65-FLORIDA", "La Florida"],
  ["SAN JERONIMO", "Core_Sanje", "CLIENTES-OUT", "San Jeronimo"],
  ["SAN JERONIMO", "Core_LH", "ether5", "Loma Hermosa"],
  ["SOPETRAN", "Core_MSF", "VLAN74-SECTOR-MSF-SN", "San Nicolas"],
  ["SOPETRAN", "Core_SN", "VLAN401-PALMAR", "San Nicolas"],
  ["SOPETRAN", "Core_SN", "VLAN402-REMOLINOS", "San Nicolas"],
  ["SOPETRAN", "Core_SN", "bridgeSn", "San Nicolas"],
  ["SOPETRAN", "Stafe_Filadelfia", "VLAN66-ARENERA", "San Nicolas"],
  ["LIBORINA", "Core_Liborina", "B-CLIENTES", "Liborina"],
  ["LIBORINA", "Core_Liborina", "B-WAN", "Liborina"],
  ["LIBORINA", "Core_Liborina", "sfp12", "Liborina"],
];

const unicos = (lista) => [...new Set(lista)];

export const municipios = () => unicos(RED.map(([m]) => m));

export const coresDe = (municipio) =>
  unicos(RED.filter(([m]) => m === municipio).map(([, c]) => c));

export const nodosDe = (core) =>
  RED.filter(([, c]) => c === core).map(([, , nodo, zona]) => ({ nodo, zona }));

export const zonaDe = (core, nodo) =>
  RED.find(([, c, n]) => c === core && n === nodo)?.[3] ?? null;

/*
  Valida la combinación Municipio + Core + Nodo y devuelve la zona.
  Respuesta: { ok: true, zona } o { ok: false, mensaje }
*/
export const validarUbicacion = ({ city, core, nodo_nap }) => {
  if (!city || !core || !nodo_nap) {
    return { ok: false, mensaje: "Seleccione Municipio, Core y Nodo" };
  }

  if (!municipios().includes(city)) {
    return { ok: false, mensaje: `El municipio ${city} no está en el catálogo de red` };
  }

  if (!coresDe(city).includes(core)) {
    return { ok: false, mensaje: `El Core ${core} no tiene nodos en ${city}` };
  }

  const zona = zonaDe(core, nodo_nap);

  if (!zona) {
    return { ok: false, mensaje: `El nodo ${nodo_nap} no pertenece al Core ${core}` };
  }

  return { ok: true, zona };
};

// Catálogo armado para el formulario
export const catalogoRed = () => ({
  municipios: municipios(),
  cores: Object.fromEntries(municipios().map((m) => [m, coresDe(m)])),
  nodos: Object.fromEntries(unicos(RED.map(([, c]) => c)).map((c) => [c, nodosDe(c)])),
});
