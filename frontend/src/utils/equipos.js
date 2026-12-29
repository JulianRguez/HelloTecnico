/*
  Listas de equipos que usa Soporte (Nuevo cliente, Editar servicio y
  el modal de Pedir IP / datos faltantes). La primera opción de cada
  lista es la que queda por defecto.
*/

export const ROUTERS_UTP = [
  "Ruijie Reyee EW300N",
  "Mercusys MW301R 2.0",
  "Mercusys MW302R 1.0",
  "Tenda N301 v2.0",
  "TP-Link TL-WR820N",
];

export const ROUTERS_FIBRA = [
  "C-DATA FD702XW-X-R430",
  "C-DATA FD514GS1-R550",
  "C-DATA Fd512xw-r556",
  "C-DATA 15BR",
  "C-DATA",
  "ADC 618S",
  "ADC 668",
  "TENDA N300 xPON",
];

export const ANTENAS = ["UBNT M5 AC", "UBNT M5"];
export const CLAVES_ROUTER = ["Helloisp1", "helloisp1", "Helloisp", "helloisp"];
export const CLAVES_ANTENA = ["Prodj100!", "admin", "ubnt"];
export const PUERTO_ROUTER = "2451"; // única opción además de "Sin Puerto"
export const OTRO = "__otro"; // "Otro" en contraseñas: se escribe (máx. 10)

// UTP y ANTENA usan los routers UTP; FIBRA los suyos
export const routersDe = (tipo) => (tipo === "FIBRA" ? ROUTERS_FIBRA : ROUTERS_UTP);

// Valor guardado o, si está vacío, la primera opción de la lista
export const oPrimero = (valor, lista) => (valor ? String(valor) : lista[0]);

// Agrega el valor guardado a la lista si no está en ella
export const conGuardado = (lista, actual) => (actual && !lista.includes(actual) ? [actual, ...lista] : lista);
