import express from "express";
import mongoose from "mongoose";
import Cliente from "../models/cliente.model.js";
import { ArpCore, IpSistema, OrdenPuente } from "../models/puente.model.js";
import { soloAdmin } from "../middleware/admin.js";
import { catalogoRed } from "../utils/red.js";
import { ipsLibres, PRIMERA_IP, ULTIMA_IP } from "../utils/redMikrotik.js";

const router = express.Router();

/*
  ============================================================
  PUENTE (programa en el computador de la oficina)
  ============================================================
  Se identifica con el encabezado "x-clave-puente", que debe ser igual
  a CLAVE_PUENTE del .env del backend.

  POST /api/puente/arp            { core, entradas: [{ ip, mac, interfaz, comentario, deshabilitada }],
                                    direcciones: [{ interfaz, address }] }
  GET  /api/puente/ordenes        → órdenes pendientes (y marca al puente en línea)
  POST /api/puente/ordenes/:id    { ok, mensaje }

  SOPORTE (modal de datos de red)
  GET  /api/puente/ips-libres?core=&interfaz=&servicioId=  → { rango, libres, fecha, puenteEnLinea }
  POST /api/puente/leer-arp       { core, autor }  → pide al puente leer el ARP de ese Core ya

  ADMIN (clave de administrador, encabezado "x-clave-admin")
  GET    /api/puente/estado                 → puente en línea y cores con su última lectura
  GET    /api/puente/ips-sin-cliente?core=  → IP habilitadas en el ARP sin servicio activo
  POST   /api/puente/ips-sistema            { core, ip, nota }
  DELETE /api/puente/ips-sistema?core=&ip=
  POST   /api/puente/ordenes                { tipo: "leer_arp" | "suspender_ip", core, ip? }
  ============================================================
*/

// Última vez que el puente preguntó por órdenes (en memoria)
let ultimoContactoPuente = null;
const PUENTE_EN_LINEA_MS = 2 * 60 * 1000;
const puenteEnLinea = () => Boolean(ultimoContactoPuente && Date.now() - ultimoContactoPuente < PUENTE_EN_LINEA_MS);

const soloPuente = (req, res, next) => {
  const clave = process.env.CLAVE_PUENTE;
  if (!clave) return res.status(503).json({ mensaje: "Falta CLAVE_PUENTE en el .env del backend" });
  if (req.get("x-clave-puente") !== clave) return res.status(401).json({ mensaje: "Clave del puente incorrecta" });
  ultimoContactoPuente = Date.now();
  next();
};

const error = (res, codigo, mensaje, detalle) => res.status(codigo).json({ mensaje, ...(detalle && { error: detalle }) });

const coresDelSistema = () => Object.keys(catalogoRed().nodos);

/* ---------------------------- Puente ---------------------------- */

router.post("/arp", soloPuente, async (req, res) => {
  try {
    const { core, entradas, direcciones } = req.body || {};
    if (!core || !Array.isArray(entradas)) return error(res, 400, "Envíe core y entradas");

    const limpias = entradas
      .filter((e) => e && e.ip)
      .map((e) => ({
        ip: String(e.ip).trim(),
        mac: String(e.mac || "").toUpperCase(),
        interfaz: String(e.interfaz || ""),
        comentario: String(e.comentario || ""),
        deshabilitada: Boolean(e.deshabilitada),
      }));

    await ArpCore.findOneAndUpdate(
      { core },
      {
        $set: {
          core,
          fecha: new Date(),
          entradas: limpias,
          // Lecturas de un puente viejo no traen direcciones: se conservan las que había
          ...(Array.isArray(direcciones) && {
            direcciones: direcciones
              .filter((d) => d && d.interfaz && d.address)
              .map((d) => ({ interfaz: String(d.interfaz), address: String(d.address) })),
          }),
        },
      },
      { upsert: true }
    );
    await OrdenPuente.updateMany(
      { tipo: "leer_arp", core, estado: "Pendiente" },
      { $set: { estado: "Hecha", hecha: new Date(), mensaje: `${limpias.length} entradas` } }
    );

    res.json({ ok: true, entradas: limpias.length });
  } catch (e) {
    error(res, 500, "No se pudo guardar el ARP", e.message);
  }
});

router.get("/ordenes", soloPuente, async (req, res) => {
  try {
    res.json(await OrdenPuente.find({ estado: "Pendiente" }).sort({ creada: 1 }).limit(50).lean());
  } catch (e) {
    error(res, 500, "No se pudieron leer las órdenes", e.message);
  }
});

router.post("/ordenes/:id", soloPuente, async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) return error(res, 400, "Orden no válida");
    const orden = await OrdenPuente.findById(req.params.id);
    if (!orden) return error(res, 404, "La orden no existe");

    const ok = Boolean(req.body?.ok);
    orden.estado = ok ? "Hecha" : "Error";
    orden.mensaje = String(req.body?.mensaje || "").slice(0, 200);
    orden.hecha = new Date();
    await orden.save();

    // La IP suspendida ya no está activa: se refleja sin esperar otra lectura
    if (ok && orden.tipo === "suspender_ip") {
      await ArpCore.updateOne(
        { core: orden.core, "entradas.ip": orden.ip },
        { $set: { "entradas.$.deshabilitada": true } }
      );
    }

    // Poner / quitar cliente: el resultado queda en el historial del cliente
    if (["poner_cliente", "quitar_cliente"].includes(orden.tipo) && orden.clienteId) {
      const cliente = await Cliente.findById(orden.clienteId);
      if (cliente) {
        const que = orden.tipo === "poner_cliente" ? "crear ARP y cola" : "borrar ARP y cola anteriores";
        const fecha = new Date().toLocaleString("es-CO", {
          timeZone: "America/Bogota",
          day: "2-digit",
          month: "2-digit",
          year: "numeric",
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
        });
        cliente.processes.push(
          `${fecha} - Soporte: Puente - MikroTik ${orden.core}: ${ok ? "OK" : "ERROR"} al ${que}. ${orden.mensaje}`.slice(0, 400)
        );
        await cliente.save();
      }
    }

    res.json({ ok: true });
  } catch (e) {
    error(res, 500, "No se pudo guardar el resultado", e.message);
  }
});

/* ---------------------------- Soporte ---------------------------- */

router.get("/ips-libres", async (req, res) => {
  try {
    const core = String(req.query.core || "");
    const interfaz = String(req.query.interfaz || "");
    if (!core || !interfaz) return error(res, 400, "Elija Core e interface");
    const servicioId = mongoose.Types.ObjectId.isValid(req.query.servicioId) ? req.query.servicioId : null;

    const r = await ipsLibres({ core, interfaz, servicioId });
    const lecturaPendiente = await OrdenPuente.exists({ core, tipo: "leer_arp", estado: "Pendiente" });
    res.json({
      ...r,
      desde: r.rango ? `${r.rango}.${PRIMERA_IP}` : null,
      hasta: r.rango ? `${r.rango}.${ULTIMA_IP}` : null,
      puenteEnLinea: puenteEnLinea(),
      lecturaPendiente: Boolean(lecturaPendiente),
    });
  } catch (e) {
    error(res, 500, "No se pudieron buscar las IP libres", e.message);
  }
});

router.post("/leer-arp", async (req, res) => {
  try {
    const core = String(req.body?.core || "");
    if (!coresDelSistema().includes(core)) return error(res, 400, "Core no válido");
    const repetida = await OrdenPuente.findOne({ tipo: "leer_arp", core, estado: "Pendiente" });
    if (repetida) return res.json(repetida);
    res.status(201).json(await OrdenPuente.create({ tipo: "leer_arp", core, autor: String(req.body?.autor || "Soporte") }));
  } catch (e) {
    error(res, 400, "No se pudo pedir la lectura", e.message);
  }
});

/* ----------------------------- Admin ----------------------------- */

router.get("/estado", soloAdmin, async (req, res) => {
  try {
    const lecturas = await ArpCore.find({}, { core: 1, fecha: 1 }).lean();
    const fechaDe = Object.fromEntries(lecturas.map((l) => [l.core, l.fecha]));
    res.json({
      puenteEnLinea: puenteEnLinea(),
      ultimoContacto: ultimoContactoPuente ? new Date(ultimoContactoPuente) : null,
      cores: coresDelSistema().map((core) => ({ core, fecha: fechaDe[core] || null })),
    });
  } catch (e) {
    error(res, 500, "No se pudo leer el estado del puente", e.message);
  }
});

router.get("/ips-sin-cliente", soloAdmin, async (req, res) => {
  try {
    const core = String(req.query.core || "");
    if (!core) return error(res, 400, "Elija un Core");

    const lectura = await ArpCore.findOne({ core }).lean();

    // Dueño de cada IP: IP del router y de la antena de todos los servicios
    const duenos = {};
    const clientes = await Cliente.find({}, { name: 1, services: 1 }).lean();
    for (const c of clientes) {
      for (const s of c.services || []) {
        for (const ip of [s.ip, s.antena_ip].filter(Boolean)) {
          duenos[String(ip).trim()] = { cliente: c.name, clienteId: c._id, plan: s.service, retirado: Boolean(s.retirado) };
        }
      }
    }

    const sistema = await IpSistema.find({ core }).lean();
    const sistemaDe = Object.fromEntries(sistema.map((s) => [s.ip, s]));
    const pendientes = await OrdenPuente.find({ core, tipo: "suspender_ip", estado: "Pendiente" }).lean();
    const ordenDe = new Set(pendientes.map((o) => o.ip));
    const lecturaPendiente = await OrdenPuente.exists({ core, tipo: "leer_arp", estado: "Pendiente" });

    const filas = [];
    for (const e of lectura?.entradas || []) {
      if (e.deshabilitada) continue;
      const dueno = duenos[e.ip];
      if (dueno && !dueno.retirado) continue; // es de un cliente con servicio

      filas.push({
        ...e,
        retirado: dueno?.retirado ? { cliente: dueno.cliente, clienteId: dueno.clienteId, plan: dueno.plan } : null,
        sistema: sistemaDe[e.ip] ? { nota: sistemaDe[e.ip].nota, autor: sistemaDe[e.ip].autor, fecha: sistemaDe[e.ip].fecha } : null,
        suspensionPendiente: ordenDe.has(e.ip),
      });
    }

    // Primero las rojas (sin cliente o retiradas), luego las del sistema; por IP
    const ipNum = (ip) => ip.split(".").reduce((n, p) => n * 256 + Number(p || 0), 0);
    filas.sort((a, b) => Number(Boolean(a.sistema)) - Number(Boolean(b.sistema)) || ipNum(a.ip) - ipNum(b.ip));

    res.json({
      core,
      fecha: lectura?.fecha || null,
      totalArp: lectura?.entradas?.length || 0,
      puenteEnLinea: puenteEnLinea(),
      lecturaPendiente: Boolean(lecturaPendiente),
      filas,
    });
  } catch (e) {
    error(res, 500, "No se pudo armar la lista", e.message);
  }
});

router.post("/ips-sistema", soloAdmin, async (req, res) => {
  try {
    const { core, ip, nota } = req.body || {};
    if (!core || !ip) return error(res, 400, "Envíe core e ip");
    await IpSistema.findOneAndUpdate(
      { core, ip },
      { $set: { core, ip, nota: String(nota || "").trim().slice(0, 60), autor: req.admin.nombre, fecha: new Date() } },
      { upsert: true }
    );
    res.json({ ok: true });
  } catch (e) {
    error(res, 400, "No se pudo marcar la IP", e.message);
  }
});

router.delete("/ips-sistema", soloAdmin, async (req, res) => {
  try {
    await IpSistema.deleteOne({ core: String(req.query.core || ""), ip: String(req.query.ip || "") });
    res.json({ ok: true });
  } catch (e) {
    error(res, 400, "No se pudo desmarcar la IP", e.message);
  }
});

router.post("/ordenes", soloAdmin, async (req, res) => {
  try {
    const { tipo, core, ip } = req.body || {};
    if (!["leer_arp", "suspender_ip"].includes(tipo)) return error(res, 400, "Orden no válida");
    if (!core) return error(res, 400, "Elija un Core");
    if (tipo === "suspender_ip" && !ip) return error(res, 400, "Falta la IP");

    const repetida = await OrdenPuente.findOne({ tipo, core, ip: ip || "", estado: "Pendiente" });
    if (repetida) return res.json(repetida);

    const orden = await OrdenPuente.create({ tipo, core, ip: ip || "", autor: req.admin.nombre });
    res.status(201).json(orden);
  } catch (e) {
    error(res, 400, "No se pudo crear la orden", e.message);
  }
});

export default router;
