import { validarUbicacion } from "./red.js";

/*
  ============================================================
  DATOS DE RED DE UN SERVICIO (router y antena)
  ------------------------------------------------------------
  Se usan en el modal obligatorio de Soporte:
  - cuando un técnico pide IP ("Pedir IP")
  - cuando en la ficha del cliente falta algún dato
  Al importar desde Excel NO se exige nada: estas reglas solo se
  aplican desde ese modal.

  Puerto: Soporte debe escribir algo. "0000" = no tiene puerto
  (se guarda vacío y se marca sin_puerto para no volver a pedirlo).
  ============================================================
*/

const REGEX_IPV4 =
  /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
const REGEX_MAC = /^([0-9A-F]{2}:){5}[0-9A-F]{2}$/;

const TIPOS = ["UTP", "ANTENA", "FIBRA"];

const vacio = (v) => v === null || v === undefined || String(v).trim() === "";

/* Campos que le faltan al servicio (lista de nombres para mostrar) */
export const faltanDatos = (s) => {
  const falta = [];

  if (!TIPOS.includes(s.tipo_de_conexion)) falta.push("Tipo de conexión");
  if (vacio(s.city) || vacio(s.core) || vacio(s.nodo_nap)) falta.push("Municipio / Core / Nodo");
  if (vacio(s.router)) falta.push("Marca del router");
  if (vacio(s.ip)) falta.push("IP del router");
  if (vacio(s.mac)) falta.push("MAC del router");
  if (s.puerto == null && !s.sin_puerto) falta.push("Puerto del router");
  if (vacio(s.contrasena)) falta.push("Contraseña del router");

  if (s.tipo_de_conexion === "ANTENA") {
    if (vacio(s.antena_ref)) falta.push("Referencia de la antena");
    if (vacio(s.antena_ip)) falta.push("IP de la antena");
    if (vacio(s.antena_mac)) falta.push("MAC de la antena");
    if (s.antena_puerto == null && !s.antena_sin_puerto) falta.push("Puerto de la antena");
    if (vacio(s.antena_contrasena)) falta.push("Contraseña de la antena");
  }

  return falta;
};

/* "0000" -> sin puerto; número 0..65535; otra cosa -> error */
const leerPuerto = (valor, nombre) => {
  const texto = String(valor ?? "").trim();
  if (texto === "") return { error: `Escriba el puerto ${nombre} (0000 si no tiene)` };
  if (texto === "0000") return { puerto: null, sin: true };

  const n = Number(texto);
  if (!Number.isInteger(n) || n < 0 || n > 65535) {
    return { error: `El puerto ${nombre} debe ser un número de 0 a 65535 (0000 si no tiene)` };
  }
  return { puerto: n, sin: false };
};

const texto = (v) => String(v ?? "").trim();

/*
  Valida los datos del modal. Todos son obligatorios.
  Devuelve { datos } listos para servicio.set(), o { error }.
*/
export const validarDatosRed = (body) => {
  const tipo = texto(body.tipo_de_conexion).toUpperCase();
  if (!TIPOS.includes(tipo)) return { error: "Seleccione el tipo de conexión" };

  const ubicacion = validarUbicacion({
    city: texto(body.city),
    core: texto(body.core),
    nodo_nap: texto(body.nodo_nap),
  });
  if (!ubicacion.ok) return { error: ubicacion.mensaje };

  const router = texto(body.router);
  const ip = texto(body.ip);
  const mac = texto(body.mac).toUpperCase();
  const contrasena = texto(body.contrasena);

  if (!router) return { error: "Escriba la marca del router" };
  if (router.length > 32 || contrasena.length > 32) return { error: "Máximo 32 caracteres por campo" };
  if (!REGEX_IPV4.test(ip)) return { error: "IP del router no válida" };
  if (!REGEX_MAC.test(mac)) return { error: "MAC del router no válida (00:00:00:00:00:00)" };
  if (!contrasena) return { error: "Escriba la contraseña del router" };

  const puerto = leerPuerto(body.puerto, "del router");
  if (puerto.error) return { error: puerto.error };

  const datos = {
    tipo_de_conexion: tipo,
    city: texto(body.city),
    core: texto(body.core),
    nodo_nap: texto(body.nodo_nap),
    zona: ubicacion.zona,
    router,
    ip,
    mac,
    puerto: puerto.puerto,
    sin_puerto: puerto.sin,
    contrasena,
  };

  if (tipo === "ANTENA") {
    const ref = texto(body.antena_ref);
    const aIp = texto(body.antena_ip);
    const aMac = texto(body.antena_mac).toUpperCase();
    const aClave = texto(body.antena_contrasena);

    if (!ref) return { error: "Escriba la referencia de la antena" };
    if (ref.length > 32 || aClave.length > 32) return { error: "Máximo 32 caracteres por campo" };
    if (!REGEX_IPV4.test(aIp)) return { error: "IP de la antena no válida" };
    if (!REGEX_MAC.test(aMac)) return { error: "MAC de la antena no válida (00:00:00:00:00:00)" };
    if (!aClave) return { error: "Escriba la contraseña de la antena" };

    const aPuerto = leerPuerto(body.antena_puerto, "de la antena");
    if (aPuerto.error) return { error: aPuerto.error };

    Object.assign(datos, {
      antena_ref: ref,
      antena_ip: aIp,
      antena_mac: aMac,
      antena_puerto: aPuerto.puerto,
      antena_sin_puerto: aPuerto.sin,
      antena_contrasena: aClave,
    });
  } else {
    Object.assign(datos, {
      antena_ref: "",
      antena_ip: null,
      antena_mac: null,
      antena_puerto: null,
      antena_sin_puerto: false,
      antena_contrasena: "",
    });
  }

  return { datos };
};
