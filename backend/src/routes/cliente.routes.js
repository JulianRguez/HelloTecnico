import { Router } from "express";
import mongoose from "mongoose";

import Cliente from "../models/cliente.model.js";
import Movimiento from "../models/movimiento.model.js";
import { soloAdmin } from "../middleware/admin.js";
import { notificarCambio as notificarCambioTareas } from "./eventos.routes.js";
import { catalogoRed, validarUbicacion } from "../utils/red.js";
import { formatearPlan } from "../utils/plan.js";
import Tarea from "../models/tarea.model.js";
import { siguienteRecibo } from "../models/contador.model.js";
import { faltanDatos, validarDatosRed } from "../utils/datosRed.js";
import { cajaDeUsuario } from "../utils/caja.js";
import { cambioNombrePermitido, MENSAJE_NOMBRE, nombreDe } from "../utils/nombre.js";

// Efectivo: solo lo recibe quien tiene una caja (Caja Diaria)
const SIN_CAJA = "Para recibir efectivo debe recibir una caja en Caja Diaria";
import {
  crearTareaCliente,
  tareasAbiertasDe,
  tareaAbiertaDelServicio,
  contarTareasAbiertas,
  eliminarTarea,
  eliminarInstalacionesDe,
  servicioDeTarea,
  quitarCobroDeTarea,
} from "../utils/tareasCliente.js";
import { entraEnvio, mensajeFactura, zonaEnvio } from "../utils/mensajeFactura.js";
import {
  hoyColombia,
  resumenCliente,
  deudaServicio,
  estadoServicio,
  aplicarPagoServicio,
  pagarOtroCobro,
  deudaCobros,
  suspender,
  retirar,
  reactivar,
  instalar,
  cambiarPrecio,
  listaSuspensionCore,
  inicioDeCiclo,
  finDeCiclo,
  sumarDias,
  facturaCambioPlan,
  valorFraccion,
} from "../utils/facturacion.js";
import { errorDocumento, limpiarDocumento } from "../utils/documento.js";
import {
  entradaArp,
  esIpDelSistema,
  ipDeCliente,
  megasDePlan,
  ordenarCambioDeCola,
  ordenarCambiosDeRed,
  ordenarRetiroDeRed,
  rangoDe,
} from "../utils/redMikrotik.js";

const router = Router();

/* ============================================================
   UTILIDADES
   ============================================================ */

const idValido = (id) => mongoose.Types.ObjectId.isValid(id);

const escaparRegex = (texto) => texto.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const pesos = (valor) =>
  "$" + Math.round(Number(valor) || 0).toLocaleString("es-CO");

// "07/12/2026, 23:30" en hora de Colombia
const fechaHora = () =>
  new Date().toLocaleString("es-CO", {
    timeZone: "America/Bogota",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });

// Agrega un registro a Processes con el mismo formato del historial
const registrarProceso = (cliente, autor, texto) => {
  cliente.processes.push(`${fechaHora()} - Soporte: ${autor || "Sin nombre"} - ${texto}`);
};

/* ---------------- Bitácora de movimientos ---------------- */

// Estado de facturación de un servicio en este momento
const foto = (servicio) =>
  servicio
    ? {
        invoicing_from: servicio.service_invoicing_from ?? null,
        billing_suspended: servicio.billing_suspended ?? null,
        abono: servicio.abono || 0,
        precio: servicio.service_individual_price || 0,
        deuda: deudaServicio(servicio, hoyColombia()),
      }
    : null;

const movimiento = (cliente, servicio, autor, datos) => ({
  dia: hoyColombia(),
  fecha: new Date(),
  cliente: cliente._id,
  clienteNombre: cliente.name,
  servicio: servicio?._id ?? null,
  servicioNombre: servicio?.service ?? "",
  core: servicio?.core ?? "",
  autor: autor || "Sin nombre",
  ...datos,
});

// Se guardan después de guardar el cliente (si falla el cliente, no queda nada)
const guardarMovimientos = async (lista) => {
  if (lista.length > 0) await Movimiento.insertMany(lista);
};

// Transferencias: confirmado salvo que Soporte desmarque la casilla. Otros tipos: null
const estadoConfirmacion = (pago) =>
  pago.tipo === "Transferencia" ? pago.confirmado !== false : null;

/*
  Datos de la tirilla de un pago en efectivo.
  Un mismo pago puede quedar repartido en facturas y otros cobros:
  todas sus partes comparten el número de recibo.
  { numero, fecha, autor, cliente, items: [{ concepto, valor }], total,
    aplicadoHasta, abonoRestante }
*/
const megasDe = (servicio) =>
  String(servicio?.service || "").match(/^\d+\s*MEGAS/)?.[0] || servicio?.service || "";

const datosRecibo = (cliente, numero) => {
  const items = [];
  let primero = null;
  let aplicadoHasta = null;
  let abonoRestante = 0;

  for (const servicio of cliente.services) {
    for (const pago of servicio.payments) {
      if (pago.recibo !== numero) continue;
      primero = primero || pago;
      items.push({ concepto: `INTERNET ${megasDe(servicio)}`, valor: pago.valor });
      aplicadoHasta = pago.aplicadoHasta;
      abonoRestante = pago.abonoRestante || 0;
    }
  }

  for (const cobro of cliente.other_charges) {
    for (const pago of cobro.payments) {
      if (pago.recibo !== numero) continue;
      primero = primero || pago;
      items.push({ concepto: String(cobro.concepto).toUpperCase(), valor: pago.valor });
    }
  }

  if (!primero) return null;

  return {
    numero,
    fecha: primero.fecha,
    autor: primero.autor,
    cliente: cliente.name,
    caja: primero.caja || "",
    items,
    total: items.reduce((suma, i) => suma + i.valor, 0),
    aplicadoHasta,
    abonoRestante,
  };
};

const error = (res, estado, mensaje, detalle) =>
  res.status(estado).json(detalle ? { mensaje, error: detalle } : { mensaje });

// Limpia los teléfonos: acepta arreglo o texto separado por comas
const limpiarTelefonos = (valor) => {
  const lista = Array.isArray(valor) ? valor : String(valor ?? "").split(/[,;/]+/);
  return [...new Set(lista.map((t) => String(t).replace(/\D/g, "")).filter(Boolean))];
};

// Campos generales que se pueden editar
const CAMPOS_GENERALES = [
  "first_name",
  "last_name",
  "company_name",
  "documento",
  "phones",
];

/*
  IP de red de un servicio (router y antena). Devuelve el mensaje de error o "".
  - No pueden estar en otro servicio no retirado (como router ni como antena).
  - La de la antena no puede ser la del router.
  - Cada IP nueva: de .3 a .250, no marcada como del sistema, del rango de
    la interface (nodo) y no en el ARP con otra MAC.
  antes: lo que el servicio tenía ({} si es nuevo).
*/
const revisarIpsDeRed = async (datos, antes = {}, servicioId = null) => {
  const ipsNuevas = [datos.ip, datos.antena_ip].filter(Boolean);
  if (!ipsNuevas.length) return "";
  if (datos.antena_ip && datos.antena_ip === datos.ip) return "La IP de la antena no puede ser la misma del router";

  const posibles = await Cliente.find({
    $or: [{ "services.ip": { $in: ipsNuevas } }, { "services.antena_ip": { $in: ipsNuevas } }],
  });
  for (const otro of posibles) {
    for (const s of otro.services) {
      if (s.retirado || (servicioId && String(s._id) === String(servicioId))) continue;
      const ipUsada = ipsNuevas.find((ip) => ip === s.ip || ip === s.antena_ip);
      if (ipUsada) {
        const como = ipUsada === s.ip ? "IP del router" : "IP de la antena";
        return `La IP ${ipUsada} ya la tiene ${otro.name} (${s.service}, ${como})`;
      }
    }
  }

  const rango = await rangoDe(datos.core, datos.nodo_nap);
  for (const [ip, mac, cual] of [
    [datos.ip, datos.mac, "del router"],
    [datos.antena_ip, datos.antena_mac, "de la antena"],
  ]) {
    if (!ip) continue;
    const nueva = antes.core !== datos.core || (ip !== antes.ip && ip !== antes.antena_ip);
    if (!nueva) continue;
    if (!ipDeCliente(ip)) return `La IP ${cual} ${ip} no es válida para un cliente: debe terminar entre .3 y .250`;
    if (await esIpDelSistema(datos.core, ip)) {
      return `La IP ${ip} está marcada como del sistema (equipo de la red) en ${datos.core}. Elija otra`;
    }
    if (rango && !ip.startsWith(`${rango}.`)) {
      return `La IP ${cual} ${ip} no es del rango de ${datos.nodo_nap} (${rango}.3 a ${rango}.250)`;
    }
    const enArp = await entradaArp(datos.core, ip);
    if (enArp && String(enArp.mac).toUpperCase() !== String(mac || "").toUpperCase()) {
      return `La IP ${ip} ya está en el ARP de ${datos.core} ("${enArp.comentario || "sin comentario"}"). Elija otra`;
    }
  }
  return "";
};

/*
  NUIP / NIT: deja solo dígitos en datos.documento, lo valida y revisa
  que no lo tenga otro cliente. Devuelve el mensaje de error o "".
*/
const revisarDocumento = async (datos, excluirId = null) => {
  datos.documento = limpiarDocumento(datos.documento);
  const mensaje = errorDocumento(datos.documento);
  if (mensaje) return mensaje;

  const otro = await Cliente.findOne({
    documento: datos.documento,
    ...(excluirId ? { _id: { $ne: excluirId } } : {}),
  }).select("name");
  if (otro) return `Ya hay un cliente con ese NUIP o NIT: ${otro.name}`;
  return "";
};

// Campos del servicio que se pueden editar directamente.
// Las fechas de facturación y el estado solo cambian con operaciones.
const CAMPOS_SERVICIO = [
  "service",
  "service_tax_name",
  "service_tax_rate_1",
  "note",
  "city",
  "country",
  "router",
  "mac",
  "ip",
  "puerto",
  "contrasena",
  "nodo_nap",
  "core",
  "tipo_de_conexion",
  "factura_electronica",
  "antena_ref",
  "antena_ip",
  "antena_mac",
  "antena_puerto",
  "antena_contrasena",
  "always_active",
  "sin_puerto", // "Sin Puerto" en la lista: puerto vacío y no se vuelve a pedir
  "antena_sin_puerto",
];

/*
  Municipio, Core y Nodo deben ser una combinación del catálogo de red.
  La zona nunca se recibe del formulario: se toma del nodo.
  "actual" = valores que ya tenía el servicio (al editar).
  Devuelve el mensaje de error o null.
*/
/*
  Servicio pendiente de instalación: solo se sabe la dirección y el municipio.
  Core, nodo, zona y los datos del router/antena los define Soporte cuando
  el técnico pide la IP. Se dejan vacíos.
*/
const EQUIPO_VACIO = {
  router: "",
  ip: null,
  mac: null,
  puerto: null,
  sin_puerto: false,
  contrasena: "",
  antena_ref: "",
  antena_ip: null,
  antena_mac: null,
  antena_puerto: null,
  antena_sin_puerto: false,
  antena_contrasena: "",
};
const ubicacionPendiente = (datos) => {
  if (!datos.city) return "Seleccione el Municipio";
  if (!catalogoRed().municipios.includes(datos.city)) return `El municipio ${datos.city} no está en el catálogo de red`;
  if (!String(datos.note || "").trim()) return "Escriba la dirección del cliente";
  Object.assign(datos, { core: "", nodo_nap: "", zona: "" }, EQUIPO_VACIO);
  return null;
};

const aplicarUbicacion = (datos, actual = {}) => {
  const ubicacion = {
    city: datos.city ?? actual.city,
    core: datos.core ?? actual.core,
    nodo_nap: datos.nodo_nap ?? actual.nodo_nap,
  };

  const resultado = validarUbicacion(ubicacion);
  if (!resultado.ok) return resultado.mensaje;

  datos.zona = resultado.zona;
  return null;
};

/*
  Servicio pendiente de instalación:
  - prepara la tarea de Instalación (se crea al guardar el cliente)
  - el costo de instalación es opcional:
      vacío o 0  -> no se crea cobro (ya pagó al solicitar, o no aplica)
      > $10.000  -> se crea el cobro "Instalación" pendiente por pagar,
                    ligado a la tarea para que el técnico sepa cuánto cobrar
  body: { pendiente: { solicitud, vence }, costoInstalacion, autor }
*/
const COSTO_MINIMO_INSTALACION = 10000;

// Tareas que no exigen escoger servicio (cliente con varios servicios)
const ACCIONES_SIN_SERVICIO = ["Instalacion", "Viabilidad"];
// Tareas que no exigen que el servicio tenga dirección
const ACCIONES_SIN_DIRECCION = ["Viabilidad", "Retiro equipos"];

const crearInstalacionPendiente = (cliente, servicio, { pendiente, costoInstalacion, autor }) => {
  const sinCosto = costoInstalacion === undefined || costoInstalacion === null || costoInstalacion === "";
  const costo = sinCosto ? 0 : Number(costoInstalacion);

  if (costo !== 0 && (!Number.isInteger(costo) || costo <= COSTO_MINIMO_INSTALACION)) {
    return {
      error: `El costo de instalación debe ser 0 (sin cobro) o un valor entero mayor a ${pesos(COSTO_MINIMO_INSTALACION)}`,
    };
  }

  let cobro = null;

  if (costo > 0) {
    cliente.other_charges.push({
      concepto: "Instalación",
      valor: costo,
      servicio: servicio._id,
      fecha: hoyColombia(),
      autor: autor || "",
    });

    cobro = cliente.other_charges[cliente.other_charges.length - 1];
  }

  // La tarea de Instalación se crea después de guardar el cliente
  const tarea = {
    accion: "Instalacion",
    solicitud: pendiente?.solicitud,
    vence: pendiente?.vence,
    autor,
    otroCobro: cobro?._id ?? null,
  };

  return { cobro, tarea };
};

const movimientoCobroInstalacion = (cliente, servicio, autor, cobro) =>
  cobro
    ? [movimiento(cliente, servicio, autor, { tipo: "Otro cobro", valor: cobro.valor, motivo: "Instalación" })]
    : [];

const tomar = (origen, campos) => {
  const resultado = {};
  for (const campo of campos) {
    if (Object.prototype.hasOwnProperty.call(origen, campo)) {
      resultado[campo] = origen[campo];
    }
  }
  return resultado;
};

// Valores vacíos del formulario -> null en los campos opcionales
const MENSAJE_PLAN = "Plan no válido: debe indicar las megas (un número entre 2 y 900)";

const normalizarServicio = (datos) => {
  const servicio = { ...datos };

  // Plan con formato fijo; si no trae las megas queda "" y no pasa la validación
  if ("service" in servicio) {
    servicio.service = formatearPlan(servicio.service);
  }

  // Los datos de antena solo existen si la conexión es por ANTENA
  if ("tipo_de_conexion" in servicio && servicio.tipo_de_conexion !== "ANTENA") {
    Object.assign(servicio, {
      antena_ref: "",
      antena_ip: null,
      antena_mac: null,
      antena_puerto: null,
      antena_contrasena: "",
    });
  }

  for (const campo of ["mac", "ip", "antena_ip", "antena_mac"]) {
    if (campo in servicio && !servicio[campo]) servicio[campo] = null;
  }

  for (const campo of ["sin_puerto", "antena_sin_puerto"]) {
    if (campo in servicio) servicio[campo] = Boolean(servicio[campo]);
  }

  for (const campo of ["puerto", "antena_puerto"]) {
    if (campo in servicio) {
      servicio[campo] =
        servicio[campo] === "" || servicio[campo] === null
          ? null
          : Number(servicio[campo]);
    }
  }

  if ("service_tax_rate_1" in servicio) {
    servicio.service_tax_rate_1 = Number(servicio.service_tax_rate_1) || 0;
  }

  return servicio;
};

// Respuesta completa de un cliente para la interfaz
const respuestaCliente = async (cliente) => {
  const hoy = hoyColombia();
  const objeto = cliente.toObject();

  // Una tarea abierta por servicio: la que tiene bloquea crear otra
  const abiertas = await Promise.all(objeto.services.map((s) => tareaAbiertaDelServicio(cliente._id, s)));

  objeto.services = objeto.services.map((s, i) => ({
    ...s,
    tareaAbierta: abiertas[i],
    estado: estadoServicio(s),
    deuda: deudaServicio(s, hoy),
    deudaCobros: deudaCobros(cliente, s),
    fraccion: valorFraccion(s, hoy), // días de consumo si se va a retirar (suspendido en el ciclo actual)
    faltanDatos: faltanDatos(s), // datos de router / antena que Soporte debe completar
  }));

  return {
    hoy,
    inicioCicloActual: inicioDeCiclo(hoy),
    cliente: objeto,
    resumen: resumenCliente(cliente, hoy),
    tareas: await tareasAbiertasDe(cliente._id), // tareas Pendientes y Pospuestas
  };
};

const buscarCliente = async (req, res) => {
  const { id } = req.params;

  if (!idValido(id)) {
    error(res, 400, "El _id del cliente no es válido");
    return null;
  }

  const cliente = await Cliente.findById(id);

  if (!cliente) {
    error(res, 404, "cliente no existe");
    return null;
  }

  return cliente;
};

/* ============================================================
   CORES Y SUSPENSIÓN
   (van antes de "/:id" para que Express no los confunda)
   ============================================================ */

/*
  CATÁLOGO DE RED para las listas del formulario
  GET /api/clientes/red
  { municipios: [...], cores: { municipio: [...] }, nodos: { core: [{ nodo, zona }] } }
*/
router.get("/red", (req, res) => {
  res.json(catalogoRed());
});

/*
  NOMBRES DE LOS CORES (para el formulario, sin clave)
  GET /api/clientes/cores/nombres
*/
router.get("/cores/nombres", async (req, res) => {
  try {
    const nombres = await Cliente.distinct("services.core");
    res.json(nombres.filter(Boolean).sort());
  } catch (e) {
    error(res, 500, "No se pudieron obtener los cores", e.message);
  }
});

/*
  LISTA DE CORES CON CANTIDAD A SUSPENDER
  GET /api/clientes/cores
*/
router.get("/cores", soloAdmin, async (req, res) => {
  try {
    const hoy = hoyColombia();
    const clientes = await Cliente.find({ "services.core": { $nin: ["", null] } });

    const cores = new Map();

    for (const cliente of clientes) {
      for (const servicio of cliente.services) {
        if (!servicio.core) continue;
        if (!cores.has(servicio.core)) cores.set(servicio.core, []);
      }
    }

    const resultado = [...cores.keys()].sort().map((core) => {
      const { incluidos, sinIp } = listaSuspensionCore(clientes, core, hoy);
      return { core, aSuspender: incluidos.length, sinIp: sinIp.length };
    });

    res.json(resultado);
  } catch (e) {
    error(res, 500, "No se pudieron obtener los cores", e.message);
  }
});

/*
  GENERAR LISTA DE SUSPENSIÓN DE UN CORE
  GET /api/clientes/cores/:core/generar
*/
router.get("/cores/:core/generar", soloAdmin, async (req, res) => {
  try {
    const { core } = req.params;
    const clientes = await Cliente.find({ "services.core": core });

    res.json({ core, hoy: hoyColombia(), ...listaSuspensionCore(clientes, core, hoyColombia()) });
  } catch (e) {
    error(res, 500, "No se pudo generar la lista", e.message);
  }
});

/*
  COPIA DE RESPALDO DE LOS CLIENTES DE UN CORE
  GET /api/clientes/cores/:core/respaldo
*/
router.get("/cores/:core/respaldo", soloAdmin, async (req, res) => {
  try {
    const { core } = req.params;
    const clientes = await Cliente.find({ "services.core": core }).lean();

    res.json({
      tipo: "respaldo-core",
      core,
      fecha: new Date().toISOString(),
      clientes,
    });
  } catch (e) {
    error(res, 500, "No se pudo generar la copia", e.message);
  }
});

/*
  SUSPENDER LOS SERVICIOS DE UN CORE
  POST /api/clientes/cores/:core/suspender
  body: { servicios: [servicioId, ...], autor }

  Solo se suspenden los servicios enviados que sigan cumpliendo
  las condiciones en este momento.
*/
router.post("/cores/:core/suspender", soloAdmin, async (req, res) => {
  try {
    const { core } = req.params;
    const { servicios = [], autor } = req.body;
    const hoy = hoyColombia();

    const pedidos = new Set(servicios.map(String));
    const clientes = await Cliente.find({ "services.core": core });
    const { incluidos } = listaSuspensionCore(clientes, core, hoy);

    let suspendidos = 0;
    const movimientos = [];

    for (const item of incluidos) {
      if (!pedidos.has(String(item.servicioId))) continue;

      const cliente = clientes.find((c) => String(c._id) === String(item.clienteId));
      const servicio = cliente.services.id(item.servicioId);
      const antes = foto(servicio);

      suspender(servicio, hoy);
      movimientos.push(
        movimiento(cliente, servicio, autor, {
          tipo: "Suspensión por Core",
          motivo: `Mora: debía ${pesos(item.deuda)}`,
          antes,
          despues: foto(servicio),
        })
      );
      registrarProceso(
        cliente,
        autor,
        `Suspendido por mora (${servicio.service}, ${core}). Debía ${pesos(item.deuda)}`
      );
      suspendidos++;
    }

    await Promise.all(clientes.filter((c) => c.isModified()).map((c) => c.save()));
    await guardarMovimientos(movimientos);

    res.json({ core, suspendidos });
  } catch (e) {
    error(res, 400, "No se pudo suspender", e.message);
  }
});

/*
  RESTAURAR UNA COPIA DE RESPALDO
  POST /api/clientes/restaurar
  body: el JSON descargado como respaldo
*/
router.post("/restaurar", soloAdmin, async (req, res) => {
  try {
    const { tipo, clientes, core, fecha } = req.body || {};

    if (tipo !== "respaldo-core" || !Array.isArray(clientes)) {
      return error(res, 400, "El archivo no es una copia de respaldo válida");
    }

    let restaurados = 0;
    const movimientos = [];

    for (const datos of clientes) {
      if (!idValido(datos._id)) continue;

      const resultado = await Cliente.replaceOne({ _id: datos._id }, datos, {
        runValidators: true,
      });

      restaurados += resultado.modifiedCount;

      if (resultado.modifiedCount > 0) {
        movimientos.push(
          movimiento({ _id: datos._id, name: datos.name }, null, req.admin?.nombre, {
            tipo: "Restauración",
            motivo: `Copia de respaldo del ${core || "Core"} (${fecha || ""})`,
          })
        );
      }
    }

    await guardarMovimientos(movimientos);

    res.json({ restaurados, total: clientes.length });
  } catch (e) {
    error(res, 400, "No se pudo restaurar la copia", e.message);
  }
});

/* ============================================================
   CLIENTES
   ============================================================ */

/*
  BUSCAR CLIENTES
  GET /api/clientes?q=texto
  Busca por nombre, teléfono, IP del router o IP de la antena.
  Sin texto devuelve los 30 modificados más recientemente.
*/
router.get("/", async (req, res) => {
  try {
    const q = String(req.query.q ?? "").trim();
    const hoy = hoyColombia();

    let filtro = {};

    if (q) {
      const patron = new RegExp(escaparRegex(q), "i");
      const digitos = q.replace(/\D/g, "");

      filtro = {
        $or: [
          { name: patron },
          { "services.ip": patron },
          { "services.antena_ip": patron },
          { "services.note": patron },
          ...(digitos.length >= 4 ? [{ phones: new RegExp(digitos) }, { documento: new RegExp(digitos) }] : []),
        ],
      };
    }

    const clientes = await Cliente.find(filtro)
      .sort(q ? { name: 1 } : { updatedAt: -1 })
      .limit(50);

    const tareasPorCliente = await contarTareasAbiertas(clientes.map((c) => c._id));

    res.json(
      clientes.map((c) => ({
        _id: c._id,
        name: c.name,
        phones: c.phones,
        pendientes: tareasPorCliente.get(String(c._id)) || 0,
        deuda: resumenCliente(c, hoy).total,
        services: c.services.map((s) => ({
          _id: s._id,
          service: s.service,
          ip: s.ip,
          core: s.core,
          estado: estadoServicio(s),
        })),
      }))
    );
  } catch (e) {
    error(res, 500, "No se pudieron buscar los clientes", e.message);
  }
});

/*
  BUSCAR CLIENTE POR NOMBRE EXACTO (para "Ceder servicio")
  GET /api/clientes/por-nombre?nombre=...
  El nombre debe estar tal cual está registrado (sin importar
  mayúsculas ni espacios de más). Devuelve [{ _id, name, phones, servicios }].
*/
const normalizarNombre = (texto) => String(texto || "").toUpperCase().trim().replace(/\s+/g, " ");

/*
  ============================================================
  FACTURAS POR WHATSAPP
  ============================================================
  GET  /api/clientes/envio-facturas?filtro=recientes|suspendidos|ninguno
       → { pendientes: [{ _id, name, zona, telefono, total }], enviados }
  POST /api/clientes/envio-facturas/reiniciar  → todos quedan pendientes
  GET  /api/clientes/:id/mensaje-factura       → { texto, total, telefono, url }
  POST /api/clientes/:id/factura-enviada { autor } → marca enviado
  ============================================================
*/
router.get("/envio-facturas", async (req, res) => {
  try {
    const hoy = hoyColombia();
    const filtro = ["recientes", "suspendidos", "ninguno"].includes(req.query.filtro) ? req.query.filtro : "recientes";
    const clientes = await Cliente.find({});
    const pendientes = [];
    let enviados = 0;

    for (const cliente of clientes) {
      if (!entraEnvio(cliente, hoy, filtro)) continue;
      if (cliente.envio_factura) {
        enviados++;
        continue;
      }
      const mensaje = mensajeFactura(cliente, hoy);
      pendientes.push({
        _id: cliente._id,
        name: cliente.name,
        zona: zonaEnvio(cliente, hoy),
        telefono: mensaje.telefono,
        total: mensaje.total,
      });
    }

    res.json({ pendientes, enviados });
  } catch (e) {
    error(res, 500, "No se pudo armar la lista de envío", e.message);
  }
});

router.post("/envio-facturas/reiniciar", async (req, res) => {
  try {
    const r = await Cliente.updateMany({ envio_factura: { $ne: null } }, { $set: { envio_factura: null } });
    res.json({ reiniciados: r.modifiedCount ?? 0 });
  } catch (e) {
    error(res, 500, "No se pudieron reiniciar los envíos", e.message);
  }
});

router.get("/por-nombre", async (req, res) => {
  try {
    const nombre = normalizarNombre(req.query.nombre);
    if (!nombre) return res.json([]);

    const clientes = await Cliente.find({ name: nombre });
    res.json(
      clientes.map((c) => ({
        _id: c._id,
        name: c.name,
        documento: c.documento,
        phones: c.phones,
        servicios: c.services.filter((s) => !s.retirado).map((s) => s.service),
      }))
    );
  } catch (e) {
    error(res, 500, "No se pudo buscar el cliente", e.message);
  }
});

/*
  OBTENER UN CLIENTE CON SU RESUMEN DE FACTURAS
  GET /api/clientes/:id
*/
router.get("/:id/mensaje-factura", async (req, res) => {
  try {
    const cliente = await buscarCliente(req, res);
    if (!cliente) return;
    const mensaje = mensajeFactura(cliente, hoyColombia());
    if (!mensaje) return error(res, 400, "El cliente no debe nada");
    if (!mensaje.telefono) return error(res, 400, "El cliente no tiene teléfono");
    res.json(mensaje);
  } catch (e) {
    error(res, 500, "No se pudo armar la factura", e.message);
  }
});

router.post("/:id/factura-enviada", async (req, res) => {
  try {
    const cliente = await buscarCliente(req, res);
    if (!cliente) return;
    const mensaje = mensajeFactura(cliente, hoyColombia());
    cliente.envio_factura = new Date();
    await cliente.save();
    res.json({ ok: true });
  } catch (e) {
    error(res, 400, "No se pudo marcar el envío", e.message);
  }
});

router.get("/:id", async (req, res) => {
  try {
    const cliente = await buscarCliente(req, res);
    if (!cliente) return;

    res.json(await respuestaCliente(cliente));
  } catch (e) {
    error(res, 500, "No se pudo obtener el cliente", e.message);
  }
});

/*
  CREAR CLIENTE
  POST /api/clientes
  body: {
    ...datos generales,
    servicio: { ...datos del servicio, service_individual_price },
    instaladoDesde: "YYYY-MM-DD" | null,  // null = queda en Instalación
    pendiente: { solicitud, vence },       // solo si instaladoDesde es null
    autor
  }
*/
router.post("/", async (req, res) => {
  try {
    const { servicio = {}, instaladoDesde, pendiente, autor } = req.body;
    const hoy = hoyColombia();

    const datos = tomar(req.body, CAMPOS_GENERALES);
    datos.phones = limpiarTelefonos(datos.phones);

    const errorDoc = await revisarDocumento(datos);
    if (errorDoc) return error(res, 400, errorDoc);

    const datosServicio = normalizarServicio(tomar(servicio, CAMPOS_SERVICIO));
    if (!datosServicio.service) return error(res, 400, MENSAJE_PLAN);

    const errorUbicacion = instaladoDesde ? aplicarUbicacion(datosServicio) : ubicacionPendiente(datosServicio);
    if (errorUbicacion) return error(res, 400, errorUbicacion);

    // Ya instalado con IP: se valida igual que al asignarla por Pedir IP
    if (instaladoDesde) {
      const errorIps = await revisarIpsDeRed(datosServicio);
      if (errorIps) return error(res, 400, errorIps);
    }

    const cliente = new Cliente(datos);

    cliente.services.push({
      ...datosServicio,
      service_individual_price: Number(servicio.service_individual_price) || 0,
      service_active_from: hoy,
      service_invoicing_from: instaladoDesde || null,
    });

    const nuevoServicio = cliente.services[0];

    let cobroInstalacion = null;
    let tareaInstalacion = null;

    if (!instaladoDesde) {
      const resultado = crearInstalacionPendiente(cliente, nuevoServicio, req.body);
      if (resultado.error) return error(res, 400, resultado.error);
      cobroInstalacion = resultado.cobro;
      tareaInstalacion = resultado.tarea;
    }

    registrarProceso(cliente, autor, `Cliente registrado (${nuevoServicio.service})`);

    await cliente.save();
    await guardarMovimientos([
      movimiento(cliente, nuevoServicio, autor, {
        tipo: "Cliente creado",
        motivo: instaladoDesde ? `Ya instalado, factura desde ${instaladoDesde}` : "Pendiente de instalación",
        despues: foto(nuevoServicio),
      }),
      ...movimientoCobroInstalacion(cliente, nuevoServicio, autor, cobroInstalacion),
    ]);

    // Nace con su tarea de Instalación, lista para asignar en Tareas
    if (tareaInstalacion) await crearTareaCliente(cliente, nuevoServicio, tareaInstalacion);

    // Ya instalado con IP y MAC: el puente crea el ARP y la cola
    if (instaladoDesde) await ordenarCambiosDeRed(cliente, nuevoServicio, {}, autor);

    res.status(201).json(await respuestaCliente(cliente));
  } catch (e) {
    error(res, 400, "No se pudo crear el cliente", e.message);
  }
});

/*
  MODIFICAR DATOS GENERALES
  PUT /api/clientes/:id
*/
router.put("/:id", async (req, res) => {
  try {
    const cliente = await buscarCliente(req, res);
    if (!cliente) return;

    const datos = tomar(req.body, CAMPOS_GENERALES);
    if ("phones" in datos) datos.phones = limpiarTelefonos(datos.phones);

    // NUIP / NIT: se puede agregar o corregir, pero no borrar
    const documentoAntes = cliente.documento || "";
    if ("documento" in datos) {
      if (!limpiarDocumento(datos.documento)) {
        if (documentoAntes) return error(res, 400, "El NUIP o NIT no se puede borrar");
        delete datos.documento;
      } else {
        const errorDoc = await revisarDocumento(datos, cliente._id);
        if (errorDoc) return error(res, 400, errorDoc);
      }
    }

    // El nombre solo cambia de a una parte (una palabra) por vez
    const antes = cliente.name || nombreDe(cliente);
    const despues = nombreDe({
      first_name: datos.first_name ?? cliente.first_name,
      last_name: datos.last_name ?? cliente.last_name,
      company_name: datos.company_name ?? cliente.company_name,
    });
    if (!cambioNombrePermitido(antes, despues)) return error(res, 400, MENSAJE_NOMBRE);

    const telefonosAntes = (cliente.phones || []).join(", ");
    cliente.set(datos);

    const nombreNuevo = despues.toUpperCase().replace(/\s+/g, " ");
    if (nombreNuevo !== String(antes).toUpperCase()) {
      registrarProceso(cliente, req.body.autor, `Nombre: ${antes} → ${nombreNuevo}`);
    }
    if ((cliente.documento || "") !== documentoAntes) {
      registrarProceso(cliente, req.body.autor, `NUIP/NIT: ${documentoAntes || "sin documento"} → ${cliente.documento}`);
    }
    const telefonosDespues = (cliente.phones || []).join(", ");
    if (telefonosDespues !== telefonosAntes) {
      registrarProceso(cliente, req.body.autor, `Teléfonos: ${telefonosAntes || "sin teléfono"} → ${telefonosDespues}`);
    }

    await cliente.save();

    res.json(await respuestaCliente(cliente));
  } catch (e) {
    error(res, 400, "No se pudo modificar el cliente", e.message);
  }
});

/*
  AGREGAR SERVICIO
  POST /api/clientes/:id/servicios
  body: { servicio, instaladoDesde, pendiente, autor }
*/
router.post("/:id/servicios", async (req, res) => {
  try {
    const cliente = await buscarCliente(req, res);
    if (!cliente) return;

    const { servicio = {}, instaladoDesde, pendiente, autor } = req.body;

    const datosServicio = normalizarServicio(tomar(servicio, CAMPOS_SERVICIO));
    if (!datosServicio.service) return error(res, 400, MENSAJE_PLAN);

    const errorUbicacion = instaladoDesde ? aplicarUbicacion(datosServicio) : ubicacionPendiente(datosServicio);
    if (errorUbicacion) return error(res, 400, errorUbicacion);

    if (instaladoDesde) {
      const errorIps = await revisarIpsDeRed(datosServicio);
      if (errorIps) return error(res, 400, errorIps);
    }

    cliente.services.push({
      ...datosServicio,
      service_individual_price: Number(servicio.service_individual_price) || 0,
      service_active_from: hoyColombia(),
      service_invoicing_from: instaladoDesde || null,
    });

    const nuevo = cliente.services[cliente.services.length - 1];

    let cobroInstalacion = null;
    let tareaInstalacion = null;

    if (!instaladoDesde) {
      const resultado = crearInstalacionPendiente(cliente, nuevo, req.body);
      if (resultado.error) return error(res, 400, resultado.error);
      cobroInstalacion = resultado.cobro;
      tareaInstalacion = resultado.tarea;
    }

    registrarProceso(cliente, autor, `Nuevo servicio (${nuevo.service})`);

    await cliente.save();
    await guardarMovimientos([
      movimiento(cliente, nuevo, autor, {
        tipo: "Servicio creado",
        motivo: instaladoDesde ? `Ya instalado, factura desde ${instaladoDesde}` : "Pendiente de instalación",
        despues: foto(nuevo),
      }),
      ...movimientoCobroInstalacion(cliente, nuevo, autor, cobroInstalacion),
    ]);

    if (tareaInstalacion) await crearTareaCliente(cliente, nuevo, tareaInstalacion);

    if (instaladoDesde) await ordenarCambiosDeRed(cliente, nuevo, {}, autor);

    res.status(201).json(await respuestaCliente(cliente));
  } catch (e) {
    error(res, 400, "No se pudo agregar el servicio", e.message);
  }
});

/*
  MODIFICAR SERVICIO
  PUT /api/clientes/:id/servicios/:servicioId
  El precio se cambia con la regla de facturación (la deuda
  causada se conserva con el precio anterior).
*/
router.put("/:id/servicios/:servicioId", async (req, res) => {
  try {
    const cliente = await buscarCliente(req, res);
    if (!cliente) return;

    const servicio = cliente.services.id(req.params.servicioId);
    if (!servicio) return error(res, 404, "servicio no existe");

    const { autor } = req.body;
    const datos = normalizarServicio(tomar(req.body, CAMPOS_SERVICIO));
    const movimientos = [];

    if ("service" in datos && !datos.service) return error(res, 400, MENSAJE_PLAN);

    // Solo se valida la ubicación si se envía alguno de sus campos
    if (["city", "core", "nodo_nap"].some((campo) => campo in datos)) {
      const errorUbicacion = aplicarUbicacion(datos, servicio);
      if (errorUbicacion) return error(res, 400, errorUbicacion);
    }

    if ("always_active" in datos && Boolean(datos.always_active) !== servicio.always_active) {
      movimientos.push(
        movimiento(cliente, servicio, autor, {
          tipo: "No suspender",
          motivo: datos.always_active ? "Activado" : "Desactivado",
        })
      );
    }

    // Cambio de plan: uno por ciclo, con aviso de la factura que se genera
    if ("service_individual_price" in req.body) {
      const nuevoPrecio = Number(req.body.service_individual_price) || 0;

      if (nuevoPrecio !== servicio.service_individual_price && servicio.service_invoicing_from) {
        const hoy = hoyColombia();
        const ciclo = inicioDeCiclo(hoy);
        const fechaCorta = (f) => f.split("-").reverse().join("/");

        if (estadoServicio(servicio) === "Suspendido") {
          return error(res, 400, "Active el servicio antes de cambiar el plan");
        }

        if (servicio.cambio_plan_ciclo === ciclo) {
          return error(
            res,
            400,
            `El plan ya se cambió en este periodo (${fechaCorta(ciclo)} – ${fechaCorta(finDeCiclo(hoy))}). ` +
              `Podrá cambiarlo de nuevo desde el ${fechaCorta(sumarDias(finDeCiclo(hoy), 1))}`
          );
        }

        if (!req.body.confirmarCambioPlan) {
          const generada = facturaCambioPlan(servicio, hoy);
          return res.status(409).json({
            requiereConfirmacion: true,
            mensaje:
              (generada
                ? `Se va a generar una factura del ${fechaCorta(generada.desde)} al ${fechaCorta(generada.hasta)} ` +
                  `por ${pesos(generada.total)} con el plan anterior (${pesos(servicio.service_individual_price)}). `
                : "") +
              `Desde hoy, ${fechaCorta(hoy)}, el servicio factura con el nuevo plan (${pesos(nuevoPrecio)}). ` +
              "No se podrá volver a cambiar el plan en este periodo.",
          });
        }
      }
    }

    const megasAntes = megasDePlan(servicio.service);
    servicio.set(datos);

    if ("service_individual_price" in req.body) {
      const nuevoPrecio = Number(req.body.service_individual_price) || 0;

      if (nuevoPrecio !== servicio.service_individual_price) {
        registrarProceso(
          cliente,
          autor,
          `${servicio.service}: precio ${pesos(servicio.service_individual_price)} → ${pesos(nuevoPrecio)}`
        );
        const antes = foto(servicio);
        cambiarPrecio(servicio, nuevoPrecio, hoyColombia());
        movimientos.push(
          movimiento(cliente, servicio, autor, {
            tipo: "Cambio de precio",
            motivo: `${pesos(antes.precio)} → ${pesos(nuevoPrecio)}`,
            antes,
            despues: foto(servicio),
          })
        );
      }
    }

    await cliente.save();
    await guardarMovimientos(movimientos);

    // Cambio de megas: el puente actualiza la velocidad de la cola
    if (!servicio.retirado && megasDePlan(servicio.service) !== megasAntes) {
      await ordenarCambioDeCola(cliente, servicio, autor);
    }

    res.json(await respuestaCliente(cliente));
  } catch (e) {
    error(res, 400, "No se pudo modificar el servicio", e.message);
  }
});

/*
  DATOS DE RED DEL SERVICIO (modal obligatorio de Soporte)
  PUT /api/clientes/:id/servicios/:servicioId/datos-red
  body: { tipo_de_conexion, city, core, nodo_nap, router, ip, mac, puerto,
          contrasena, antena_* (si es ANTENA), tareaId?, respuesta?, autor }
  Todos los campos son obligatorios. Puerto "0000" = no tiene.
  tareaId: si viene de un "Pedir IP", la solicitud queda resuelta y el
  técnico ve los datos en su tarea.
  respuesta: nota opcional de Soporte para el técnico cuando viene de
  un "Pedir IP" (máx. 100). Se guarda solo en la tarea (temporal).
*/
router.put("/:id/servicios/:servicioId/datos-red", async (req, res) => {
  try {
    const cliente = await buscarCliente(req, res);
    if (!cliente) return;

    const servicio = cliente.services.id(req.params.servicioId);
    if (!servicio) return error(res, 404, "servicio no existe");

    const { autor, tareaId } = req.body;
    if (!autor) return error(res, 400, "Falta el usuario que registra los datos");

    const { datos, error: mensaje } = validarDatosRed(req.body);
    if (mensaje) return error(res, 400, mensaje);

    // Si viene de un "Pedir IP" y otra persona de Soporte ya la respondió,
    // no se sobrescribe lo que esa persona guardó
    let tarea = null;
    if (tareaId && idValido(tareaId)) {
      tarea = await Tarea.findOne({ _id: tareaId, clienteId: cliente._id });
      if (tarea?.solicitudIp?.estado === "Resuelta") {
        return error(res, 409, `Esta solicitud ya la respondió ${tarea.solicitudIp.resueltaPor || "otra persona de Soporte"}`);
      }
    }

    // Antes de cambiar: lo que hoy tiene en el MikroTik
    const antes = {
      core: servicio.core,
      nodo_nap: servicio.nodo_nap,
      ip: servicio.ip || null,
      mac: servicio.mac || null,
      antena_ip: servicio.antena_ip || null,
      antena_mac: servicio.antena_mac || null,
    };

    const errorIps = await revisarIpsDeRed(datos, antes, servicio._id);
    if (errorIps) return error(res, 400, errorIps);

    servicio.set(datos);

    const respuesta = String(req.body.respuesta || "").trim();
    if (respuesta.length > 100) return error(res, 400, "La nota para el técnico puede tener máximo 100 caracteres");


    await cliente.save();

    // Órdenes para el puente: borrar lo anterior y crear ARP + cola
    await ordenarCambiosDeRed(cliente, servicio, antes, autor);

    if (tarea) {
      tarea.solicitudIp = {
        ...(tarea.solicitudIp?.toObject?.() ?? tarea.solicitudIp ?? {}),
        estado: "Resuelta",
        resueltaPor: autor,
        respuesta,
        fechaResuelta: new Date(),
      };
      await tarea.save();
      notificarCambioTareas("ip-resuelta", tarea._id);
    } else {
      notificarCambioTareas("modificada", null);
    }

    res.json(await respuestaCliente(cliente));
  } catch (e) {
    error(res, 400, "No se pudieron guardar los datos de red", e.message);
  }
});

/*
  CEDER SERVICIO (traspaso a otro titular)
  POST /api/clientes/:id/servicios/:servicioId/ceder
  body: { destinoId } | { nuevo: { first_name, last_name, company_name, phones } },
        autor, confirmarDeuda?
  - Si el servicio debe (facturas u otros cobros) y no viene
    confirmarDeuda -> 409 { requiereConfirmacion, deuda, mensaje }.
  - Pasa TODO lo del servicio al nuevo titular: el servicio con sus
    pagos y facturación, sus otros cobros y sus tareas.
  - Quien cede conserva sus otros servicios (o queda solo con nombre y
    teléfonos) y se le anota que cedió el servicio.
  - Cliente nuevo: nace con el servicio y su primer proceso es
    "Servicio recibido de ...".
*/
router.post("/:id/servicios/:servicioId/ceder", async (req, res) => {
  try {
    const origen = await buscarCliente(req, res);
    if (!origen) return;

    const servicio = origen.services.id(req.params.servicioId);
    if (!servicio) return error(res, 404, "servicio no existe");

    const { destinoId, nuevo, autor, confirmarDeuda } = req.body;
    if (!autor) return error(res, 400, "Falta el usuario que hace el traspaso");

    // Destino: cliente existente o uno nuevo
    let destino;
    if (destinoId) {
      if (!idValido(destinoId)) return error(res, 400, "Cliente destino no válido");
      if (String(destinoId) === String(origen._id)) return error(res, 400, "El servicio ya pertenece a ese cliente");
      destino = await Cliente.findById(destinoId);
      if (!destino) return error(res, 404, "El cliente destino no existe");
    } else if (nuevo) {
      const datos = tomar(nuevo, CAMPOS_GENERALES);
      datos.phones = limpiarTelefonos(datos.phones);
      if (!String(datos.company_name || "").trim() && (!String(datos.first_name || "").trim() || !String(datos.last_name || "").trim())) {
        return error(res, 400, "Escriba nombre y apellido, o el nombre de la empresa");
      }
      const errorDoc = await revisarDocumento(datos);
      if (errorDoc) return error(res, 400, errorDoc.startsWith("Ya hay") ? `${errorDoc}. Elíjalo en "Cliente existente".` : errorDoc);
      destino = new Cliente(datos);
      const invalido = destino.validateSync();
      if (invalido) return error(res, 400, Object.values(invalido.errors)[0]?.message || "Datos del nuevo cliente no válidos");
    } else {
      return error(res, 400, "Indique a quién se cede el servicio");
    }

    // Deuda del servicio (facturas + sus otros cobros)
    const hoy = hoyColombia();
    const deuda = (resumenCliente(origen, hoy).servicios.find((s) => String(s._id) === String(servicio._id))?.total) || 0;

    if (deuda > 0 && !confirmarDeuda) {
      return res.status(409).json({
        requiereConfirmacion: true,
        deuda,
        mensaje: `El servicio debe ${pesos(deuda)}. Esta deuda pasará al nuevo titular del servicio (${destino.name || nombreDe(destino)}). ¿Desea continuar?`,
      });
    }

    const nombreOrigen = origen.name;
    const nombreDestino = destino.name || normalizarNombre(nombreDe(destino));

    // Copia del servicio y sus otros cobros (mismos _id: tareas y recibos siguen ligados)
    const servicioCopia = servicio.toObject();
    const cobrosCopia = origen.other_charges
      .filter((c) => String(c.servicio) === String(servicio._id))
      .map((c) => c.toObject());

    destino.services.push(servicioCopia);
    for (const c of cobrosCopia) destino.other_charges.push(c);
    registrarProceso(destino, autor, `Servicio recibido de ${nombreOrigen} (${servicio.service})`);
    await destino.save();

    // Quien cede: sin ese servicio ni sus cobros
    const idsCobros = new Set(cobrosCopia.map((c) => String(c._id)));
    origen.other_charges = origen.other_charges.filter((c) => !idsCobros.has(String(c._id)));
    origen.services.pull(servicio._id);
    registrarProceso(
      origen,
      autor,
      `Cedió el servicio ${servicioCopia.service} a ${nombreDestino}${deuda > 0 ? ` con deuda de ${pesos(deuda)}` : ""}`
    );
    await origen.save();

    // Tareas del servicio pasan al nuevo titular
    await Tarea.updateMany(
      { clienteId: origen._id, servicioId: servicio._id },
      { $set: { clienteId: destino._id } }
    );
    notificarCambioTareas("modificada", null);

    const servicioNuevo = destino.services.id(servicio._id);
    await guardarMovimientos([
      movimiento(origen, servicioNuevo, autor, { tipo: "Traspaso", motivo: `Cedido a ${nombreDestino}` }),
      movimiento(destino, servicioNuevo, autor, { tipo: "Traspaso", motivo: `Recibido de ${nombreOrigen}` }),
    ]);

    res.json({ destinoId: destino._id, ...(await respuestaCliente(origen)) });
  } catch (e) {
    error(res, 400, "No se pudo ceder el servicio", e.message);
  }
});

/*
  OPERACIONES SOBRE UN SERVICIO (botones de la interfaz)
  POST /api/clientes/:id/servicios/:servicioId/operacion
  body: {
    instalar:  true,                     // Instalado hoy
    suspender: true,                     // Se suspendió
    retirar:   true,                     // Retirar hoy
    pago: { tipo, valor, fecha, referencia, tipoServicio, nota, adelantar },
    activar:   { modo: "mesCompleto" | "desdeHoy" },
    autor
  }
  Orden: instalar → suspender/retirar → pago → activar.
  Ej: "Pagó y se suspendió" = { suspender, pago }
      "Pagó y se activó"   = { pago, activar }
*/
router.post("/:id/servicios/:servicioId/operacion", async (req, res) => {
  try {
    const cliente = await buscarCliente(req, res);
    if (!cliente) return;

    const servicio = cliente.services.id(req.params.servicioId);
    if (!servicio) return error(res, 404, "servicio no existe");

    const { instalar: instalarHoy, suspender: suspenderHoy, retirar: retirarHoy, pago, activar, autor } =
      req.body;

    if (!autor) return error(res, 400, "Falta el usuario que registra la operación");

    const hoy = hoyColombia();
    const textos = [];
    const movimientos = [];
    let reciboImprimir = null; // número de recibo (pago en efectivo -> tirilla)
    let antes = foto(servicio);

    // Agrega el movimiento con la foto antes / después del paso
    const anotar = (datos) => {
      const despues = foto(servicio);
      movimientos.push(movimiento(cliente, servicio, autor, { ...datos, antes, despues }));
      antes = despues;
    };

    // 1. Instalado
    if (instalarHoy) {
      if (servicio.service_invoicing_from) {
        return error(res, 400, "El servicio ya está instalado");
      }

      instalar(servicio, hoy);
      textos.push("Instalado, factura desde hoy");
      anotar({ tipo: "Instalación", motivo: "Instalado, factura desde hoy" });
    }

    // 2. Suspender o retirar
    if (suspenderHoy || retirarHoy) {
      if (servicio.billing_suspended) {
        return error(res, 400, "El servicio ya está suspendido");
      }

      if (!servicio.service_invoicing_from) {
        return error(res, 400, "El servicio aún no está instalado");
      }

      if (retirarHoy) {
        retirar(servicio, hoy);
        textos.push("Retirado hoy");
        anotar({ tipo: "Retiro", motivo: "Retirar hoy" });
      } else {
        suspender(servicio, hoy);
        textos.push("Suspendido");
        anotar({ tipo: "Suspensión", motivo: "Se suspendió" });
      }
    }

    // 3. Pago (facturas y otros cobros del servicio)
    if (pago) {
      const valor = Math.round(Number(pago.valor) || 0);
      const soloCobros = Boolean(pago.soloCobros);

      if (valor <= 0) return error(res, 400, "El valor del pago debe ser mayor a cero");

      const debeCobros = deudaCobros(cliente, servicio);

      if (soloCobros && debeCobros <= 0) {
        return error(res, 400, "Este servicio no tiene otros cobros pendientes");
      }

      if (soloCobros && valor > debeCobros) {
        return error(res, 400, `El pago supera lo que debe en otros cobros (${pesos(debeCobros)})`);
      }

      const resultado = aplicarPagoServicio(cliente, servicio, valor, hoy, {
        adelantar: Boolean(pago.adelantar),
        soloCobros,
      });

      if (resultado.sobrante > 0) {
        return error(
          res,
          400,
          resultado.aplicado > 0
            ? `El pago supera lo que debe en ${pesos(resultado.sobrante)}. ` +
                (servicio.billing_suspended
                  ? "Un servicio suspendido no puede adelantar meses."
                  : "Marque 'Adelantar meses' si quiere pagar periodos futuros.")
            : "Este servicio no tiene deuda. Marque 'Adelantar meses' para pagar periodos futuros."
        );
      }

      // Efectivo: entra a la caja de quien registra
      // "Servicio" ya no se usa en pagos nuevos (los anteriores se conservan)
      if (pago.tipo === "Servicio") return error(res, 400, "Tipo de pago no válido");
      const caja = pago.tipo === "Efectivo" ? await cajaDeUsuario(autor) : null;
      if (pago.tipo === "Efectivo" && !caja) return error(res, 400, SIN_CAJA);
      const datosCaja = caja ? { caja: caja._id, cajaNombre: caja.nombre } : {};

      const fechaPago = pago.fecha ? new Date(pago.fecha) : new Date();
      const numeroRecibo = pago.tipo === "Efectivo" ? await siguienteRecibo() : null;
      const confirmado = estadoConfirmacion(pago);
      const repartido = Boolean(resultado.factura) + resultado.cobros.length > 1;
      const grupo = repartido ? new mongoose.Types.ObjectId() : null;
      const partesTexto = [];

      const comunes = {
        tipo: pago.tipo,
        fecha: fechaPago,
        referencia: pago.referencia || "",
        tipoServicio: pago.tipoServicio || "",
        nota: pago.nota || "",
        recibo: numeroRecibo,
        caja: caja?.nombre || "",
        confirmado,
        autor,
      };

      // Parte de las facturas
      if (resultado.factura) {
        const f = resultado.factura;

        servicio.payments.push({
          ...comunes,
          valor: f.valor,
          periodoDesde: f.periodoDesde,
          periodoHasta: f.periodoHasta,
          aplicadoHasta: f.invoicingFromNuevo ? sumarDias(f.invoicingFromNuevo, -1) : null,
          abonoRestante: servicio.abono || 0,
          invoicingFromAnterior: f.invoicingFromAnterior,
          invoicingFromNuevo: f.invoicingFromNuevo,
        });

        const pagoGuardado = servicio.payments[servicio.payments.length - 1];
        partesTexto.push(`${pesos(f.valor)} del ${f.periodoDesde} al ${f.periodoHasta}`);

        anotar({
          tipo: pago.tipo === "Ajuste" ? "Ajuste" : "Pago",
          valor: f.valor,
          medio: pago.tipo,
          referencia: pago.referencia || "",
          fechaPago,
          periodoDesde: f.periodoDesde,
          periodoHasta: f.periodoHasta,
          motivo: pago.nota || pago.tipoServicio || (pago.adelantar ? "Adelanto" : ""),
          pago: pagoGuardado._id,
          confirmado,
          recibo: numeroRecibo,
          grupo,
          ...datosCaja,
        });
      }

      // Partes de los otros cobros
      for (const { cobro, valor: valorCobro } of resultado.cobros) {
        cobro.payments.push({
          ...comunes,
          valor: valorCobro,
          periodoDesde: cobro.fecha,
          periodoHasta: cobro.fecha,
        });

        const pagoCobro = cobro.payments[cobro.payments.length - 1];
        partesTexto.push(`${pesos(valorCobro)} de ${cobro.concepto}`);

        anotar({
          tipo: pago.tipo === "Ajuste" ? "Ajuste" : "Pago otro cobro",
          valor: valorCobro,
          medio: pago.tipo,
          referencia: pago.referencia || "",
          fechaPago,
          motivo: `${cobro.concepto}${pago.nota ? ": " + pago.nota : ""}${pago.tipoServicio ? ": " + pago.tipoServicio : ""}`,
          pago: pagoCobro._id,
          cobro: cobro._id,
          confirmado,
          recibo: numeroRecibo,
          grupo,
          ...datosCaja,
        });
      }

      textos.push(
        `${pago.tipo === "Ajuste" ? "Ajuste" : "Pagó"} ${pesos(valor)} ` +
          `(${pago.tipo}${confirmado === false ? ", sin confirmar" : ""}): ${partesTexto.join(" y ")}`
      );

      if (numeroRecibo) reciboImprimir = numeroRecibo;
    }

    // 4. Activar
    const estabaRetirado = Boolean(servicio.retirado);
    if (activar) {
      if (!servicio.billing_suspended) {
        return error(res, 400, "El servicio no está suspendido");
      }

      const modo = activar.modo === "desdeHoy" ? "desdeHoy" : "mesCompleto";
      reactivar(servicio, hoy, modo);
      anotar({
        tipo: "Activación",
        motivo: modo === "desdeHoy" ? "Factura desde hoy" : "Mes completo",
      });
      textos.push(
        `Se activó, factura ${modo === "desdeHoy" ? "desde hoy" : "mes completo desde " + servicio.service_invoicing_from}`
      );
    }

    if (textos.length === 0) return error(res, 400, "No se indicó ninguna operación");

    registrarProceso(cliente, autor, `${servicio.service}: ${textos.join(". ")}`);

    await cliente.save();
    await guardarMovimientos(movimientos);

    // Instalado a mano: su tarea de Instalación ya no hace falta
    if (instalarHoy) await eliminarInstalacionesDe(cliente._id, servicio._id);

    // MikroTik: al retirar se borran el ARP y la cola; si se activa un
    // servicio retirado, se vuelven a crear
    if (retirarHoy) await ordenarRetiroDeRed(cliente, servicio, autor);
    else if (activar && estabaRetirado) await ordenarCambiosDeRed(cliente, servicio, {}, autor);

    res.json({
      ...(await respuestaCliente(cliente)),
      recibo: reciboImprimir ? datosRecibo(cliente, reciboImprimir) : null,
    });
  } catch (e) {
    error(res, 400, "No se pudo realizar la operación", e.message);
  }
});

/*
  OTROS COBROS
  POST   /api/clientes/:id/otros-cobros            { concepto, valor, servicio, autor }
  POST   /api/clientes/:id/otros-cobros/:cobroId/pago   { tipo, valor, referencia, ..., autor }
  DELETE /api/clientes/:id/otros-cobros/:cobroId   (solo si no tiene abonos)
*/
router.post("/:id/otros-cobros", async (req, res) => {
  try {
    const cliente = await buscarCliente(req, res);
    if (!cliente) return;

    const { valor, servicio, autor } = req.body;
    const concepto = String(req.body.concepto || "").trim();

    if (!concepto) return error(res, 400, "Escriba el concepto");
    if (concepto.length > 18) return error(res, 400, "El concepto puede tener máximo 18 caracteres");
    if (!(Math.round(Number(valor) || 0) > 0)) return error(res, 400, "El valor debe ser mayor a cero");

    const servicioCobro = servicio && idValido(servicio) ? cliente.services.id(servicio) : null;
    if (!servicioCobro) return error(res, 400, "Indique el servicio del cobro");

    cliente.other_charges.push({
      concepto,
      valor: Math.round(Number(valor) || 0),
      servicio: servicioCobro._id,
      fecha: hoyColombia(),
      autor: autor || "",
    });

    registrarProceso(cliente, autor, `Otro cobro (${servicioCobro.service}): ${concepto} ${pesos(valor)}`);

    await cliente.save();

    const nuevoCobro = cliente.other_charges[cliente.other_charges.length - 1];
    await guardarMovimientos([
      movimiento(cliente, cliente.services.id(nuevoCobro.servicio), autor, {
        tipo: "Otro cobro",
        valor: nuevoCobro.valor,
        motivo: nuevoCobro.concepto,
      }),
    ]);

    res.status(201).json(await respuestaCliente(cliente));
  } catch (e) {
    error(res, 400, "No se pudo agregar el cobro", e.message);
  }
});

router.post("/:id/otros-cobros/:cobroId/pago", async (req, res) => {
  try {
    const cliente = await buscarCliente(req, res);
    if (!cliente) return;

    const cobro = cliente.other_charges.id(req.params.cobroId);
    if (!cobro) return error(res, 404, "cobro no existe");

    const { autor, ...pago } = req.body;
    if (!autor) return error(res, 400, "Falta el usuario que registra el pago");

    const valor = Math.round(Number(pago.valor) || 0);
    if (valor <= 0) return error(res, 400, "El valor del pago debe ser mayor a cero");

    if (pago.tipo === "Servicio") return error(res, 400, "Tipo de pago no válido");
    const caja = pago.tipo === "Efectivo" ? await cajaDeUsuario(autor) : null;
    if (pago.tipo === "Efectivo" && !caja) return error(res, 400, SIN_CAJA);

    const resultado = pagarOtroCobro(cobro, valor);

    if (resultado.sobrante > 0) {
      return error(res, 400, `El pago supera el saldo del cobro en ${pesos(resultado.sobrante)}`);
    }

    cobro.payments.push({
      tipo: pago.tipo,
      fecha: pago.fecha ? new Date(pago.fecha) : new Date(),
      valor,
      periodoDesde: cobro.fecha,
      periodoHasta: cobro.fecha,
      referencia: pago.referencia || "",
      tipoServicio: pago.tipoServicio || "",
      nota: pago.nota || "",
      recibo: pago.tipo === "Efectivo" ? await siguienteRecibo() : null,
      caja: caja?.nombre || "",
      confirmado: estadoConfirmacion(pago),
      autor,
    });

    const pagoGuardado = cobro.payments[cobro.payments.length - 1];

    registrarProceso(cliente, autor, `Pagó ${pesos(valor)} (${pago.tipo}) de ${cobro.concepto}`);

    await cliente.save();
    await guardarMovimientos([
      movimiento(cliente, cliente.services.id(cobro.servicio), autor, {
        tipo: pago.tipo === "Ajuste" ? "Ajuste" : "Pago otro cobro",
        valor,
        medio: pago.tipo,
        referencia: pago.referencia || "",
        fechaPago: pago.fecha ? new Date(pago.fecha) : new Date(),
        motivo: `${cobro.concepto}${pago.nota ? ": " + pago.nota : ""}${pago.tipoServicio ? ": " + pago.tipoServicio : ""}`,
        pago: pagoGuardado._id,
        cobro: cobro._id,
        confirmado: pagoGuardado.confirmado,
        recibo: pagoGuardado.recibo,
        ...(caja ? { caja: caja._id, cajaNombre: caja.nombre } : {}),
      }),
    ]);

    res.json({
      ...(await respuestaCliente(cliente)),
      recibo: pagoGuardado.recibo ? datosRecibo(cliente, pagoGuardado.recibo) : null,
    });
  } catch (e) {
    error(res, 400, "No se pudo registrar el pago", e.message);
  }
});

router.delete("/:id/otros-cobros/:cobroId", async (req, res) => {
  try {
    const cliente = await buscarCliente(req, res);
    if (!cliente) return;

    const cobro = cliente.other_charges.id(req.params.cobroId);
    if (!cobro) return error(res, 404, "cobro no existe");

    if (cobro.abonado > 0) {
      return error(res, 400, "No se puede eliminar un cobro que ya tiene pagos");
    }

    registrarProceso(cliente, req.query.autor, `Eliminó el cobro ${cobro.concepto} ${pesos(cobro.valor)}`);

    const movimientoEliminado = movimiento(cliente, cliente.services.id(cobro.servicio), req.query.autor, {
      tipo: "Otro cobro eliminado",
      valor: cobro.valor,
      motivo: cobro.concepto,
    });

    cobro.deleteOne();

    await cliente.save();
    await guardarMovimientos([movimientoEliminado]);

    res.json(await respuestaCliente(cliente));
  } catch (e) {
    error(res, 400, "No se pudo eliminar el cobro", e.message);
  }
});

/*
  REIMPRIMIR LA TIRILLA DE UN PAGO EN EFECTIVO
  GET /api/clientes/:id/recibo/:pagoId
*/
router.get("/:id/recibo/:pagoId", async (req, res) => {
  try {
    const cliente = await buscarCliente(req, res);
    if (!cliente) return;

    const { pagoId } = req.params;
    const pagos = [
      ...cliente.services.flatMap((s) => s.payments),
      ...cliente.other_charges.flatMap((c) => c.payments),
    ];
    const pago = pagos.find((p) => String(p._id) === pagoId);

    if (pago?.recibo) return res.json(datosRecibo(cliente, pago.recibo));

    error(res, 404, "Ese pago no tiene recibo");
  } catch (e) {
    error(res, 400, "No se pudo obtener el recibo", e.message);
  }
});

/*
  PROCESOS
  No se escriben a mano: se agregan solos con cada operación.
*/

/*
  TAREAS DEL CLIENTE (quedan en la pantalla de Tareas para asignar)
  POST   /api/clientes/:id/pendientes
         { accion, servicio, valor?, direccionNueva?, direccionServicio?,
           solicitud, vence, detalle, autor }

  servicio: obligatorio si el cliente tiene más de un servicio
  (excepto Instalación y Viabilidad).
  direccionNueva: obligatoria en Traslado (12 a 32 caracteres). Se
  guarda en la tarea y pasa al servicio cuando queda "Realizado".
  direccionServicio: si el servicio no tiene dirección se exige
  (12 a 32 caracteres) para toda tarea excepto Viabilidad y Retiro
  de equipos (en Traslado es la dirección actual); se guarda de una
  vez en el servicio.

  valor: lo que se cobra por la tarea (opcional). Si es mayor a 0 se
  crea un otro cobro con el nombre de la acción, ligado a la tarea:
  el técnico lo cobra y Soporte registra el pago al recibir el dinero.
  DELETE /api/clientes/:id/pendientes/:tareaId

  Revisión: cada cliente tiene la suya. Las del mismo sector (3
  primeros octetos de la IP) se ven juntas en Tareas y en la ruta del
  técnico, y si el sector ya tiene técnico la nueva se le asigna a él
  (utils/sectorRevision.js).
*/
router.post("/:id/pendientes", async (req, res) => {
  try {
    const cliente = await buscarCliente(req, res);
    if (!cliente) return;

    const { accion, servicio: servicioId, solicitud, vence, detalle, autor } = req.body;
    const servicioElegido = servicioId && idValido(servicioId) ? cliente.services.id(servicioId) : null;
    const valor = req.body.valor === undefined || req.body.valor === "" ? 0 : Number(req.body.valor);
    const direccionNueva = String(req.body.direccionNueva || "").trim().toUpperCase();
    const direccionServicio = String(req.body.direccionServicio || "").trim().toUpperCase();

    if (cliente.services.length === 0) return error(res, 400, "El cliente no tiene servicios");
    if (!accion) return error(res, 400, "Seleccione la acción");

    if (servicioId && !servicioElegido) return error(res, 400, "El servicio no existe");
    if (!servicioElegido && cliente.services.length > 1 && !ACCIONES_SIN_SERVICIO.includes(accion)) {
      return error(res, 400, "Seleccione el servicio de la tarea");
    }

    const servicio = servicioElegido || servicioDeTarea(cliente, null);

    // Una sola tarea abierta por servicio
    const abierta = await tareaAbiertaDelServicio(cliente._id, servicio);
    if (abierta) {
      return error(
        res,
        400,
        `Ya tiene una tarea pendiente: ${abierta.accion}` +
          (abierta.tecnico ? ` (${abierta.tecnico})` : "") +
          ". Para crear otra, debe finalizarse o eliminarse"
      );
    }

    if (!Number.isInteger(valor) || valor < 0) {
      return error(res, 400, "El valor de la tarea debe ser un número entero, 0 o mayor");
    }

    if (accion === "Traslado" && (direccionNueva.length < 12 || direccionNueva.length > 32)) {
      return error(res, 400, "Escriba la nueva dirección del traslado (12 a 32 caracteres)");
    }

    // Servicio sin dirección: se exige antes de crear la tarea
    const pideDireccion = !String(servicio.note || "").trim() && !ACCIONES_SIN_DIRECCION.includes(accion);
    if (pideDireccion && (direccionServicio.length < 12 || direccionServicio.length > 32)) {
      return error(res, 400, "El servicio no tiene dirección: escríbala (12 a 32 caracteres)");
    }

    if (pideDireccion) servicio.note = direccionServicio;

    // Cobro de la tarea (se agrega al cliente; la tarea queda ligada a él)
    const agregarCobro = () => {
      if (valor <= 0) return null;

      cliente.other_charges.push({
        concepto: accion,
        valor,
        servicio: servicio._id,
        fecha: hoyColombia(),
        autor: autor || "",
      });

      return cliente.other_charges[cliente.other_charges.length - 1];
    };

    const movimientoCobro = (cobro) =>
      cobro ? [movimiento(cliente, servicio, autor, { tipo: "Otro cobro", valor: cobro.valor, motivo: cobro.concepto })] : [];

    // Revisión: cada cliente tiene la suya. Las del mismo sector se
    // muestran juntas en Tareas y en la ruta del técnico (no se agrupan aquí).

    const cobro = agregarCobro();

    registrarProceso(
      cliente,
      autor,
      `Nueva tarea: ${accion} (${servicio.service})${cobro ? ` por ${pesos(valor)}` : ""}` +
        (direccionNueva ? `. Traslado a "${direccionNueva}"` : "")
    );
    await cliente.save();
    await guardarMovimientos(movimientoCobro(cobro));

    await crearTareaCliente(cliente, servicio, {
      accion,
      solicitud,
      vence,
      detalle,
      autor,
      otroCobro: cobro?._id ?? null,
      direccionNueva: accion === "Traslado" ? direccionNueva : "",
    });

    res.status(201).json(await respuestaCliente(cliente));
  } catch (e) {
    error(res, 400, "No se pudo crear la tarea", e.message);
  }
});

router.delete("/:id/pendientes/:tareaId", async (req, res) => {
  try {
    const cliente = await buscarCliente(req, res);
    if (!cliente) return;

    const { tareaId } = req.params;
    const tarea = idValido(tareaId) ? await Tarea.findOne({ _id: tareaId, clienteId: cliente._id }) : null;
    if (!tarea) return error(res, 404, "tarea no existe");

    await eliminarTarea(tarea);

    // La tarea no se hizo: su cobro (si no tiene pagos) también se quita
    const cobroQuitado = quitarCobroDeTarea(cliente, tarea);

    await cliente.save();

    if (cobroQuitado) {
      await guardarMovimientos([
        movimiento(cliente, servicioDeTarea(cliente, tarea.servicioId), req.query.autor, {
          tipo: "Otro cobro eliminado",
          valor: cobroQuitado.valor,
          motivo: `${cobroQuitado.concepto} (tarea eliminada)`,
        }),
      ]);
    }

    res.json(await respuestaCliente(cliente));
  } catch (e) {
    error(res, 400, "No se pudo eliminar la tarea", e.message);
  }
});

export default router;
