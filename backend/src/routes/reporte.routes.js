import { Router } from "express";
import mongoose from "mongoose";

import Cliente from "../models/cliente.model.js";
import Movimiento, { TIPOS_MOVIMIENTO } from "../models/movimiento.model.js";
import { buscarAdmin, soloAdmin } from "../middleware/admin.js";
import Caja, { asegurarCajas } from "../models/caja.model.js";
import { reporteCaja } from "../utils/caja.js";
import {
  hoyColombia,
  inicioDeCiclo,
  facturasPendientes,
  deudaServicio,
  valorFraccion,
  estadoServicio,
  valorMensual,
  serviciosASuspender,
} from "../utils/facturacion.js";

const router = Router();

const TIPOS_PAGO = ["Pago", "Pago otro cobro"];
const FECHA = /^\d{4}-\d{2}-\d{2}$/;

const pesos = (valor) => "$" + Math.round(Number(valor) || 0).toLocaleString("es-CO");

const escaparRegex = (texto) => texto.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Rango de días; por defecto el mes calendario actual
const rango = (query) => {
  const hoy = hoyColombia();
  const desde = FECHA.test(query.desde || "") ? query.desde : `${hoy.slice(0, 8)}01`;
  const hasta = FECHA.test(query.hasta || "") ? query.hasta : hoy;
  return { desde, hasta, hoy };
};

const sumarEn = (mapa, clave, campos) => {
  const actual = mapa.get(clave) || {};
  for (const [campo, valor] of Object.entries(campos)) {
    actual[campo] = (actual[campo] || 0) + valor;
  }
  mapa.set(clave, actual);
};

/*
  VERIFICAR CLAVE DE ADMINISTRADOR
  POST /api/reportes/verificar   { clave }
*/
router.post("/verificar", async (req, res) => {
  try {
    const admin = await buscarAdmin(req.body?.clave);

    if (!admin) {
      return res.status(401).json({ mensaje: "Clave de administrador incorrecta" });
    }

    res.json({ ok: true, nombre: admin.nombre });
  } catch (error) {
    res.status(500).json({ mensaje: "No se pudo verificar la clave", error: error.message });
  }
});

/* Todo lo de abajo requiere la clave de administrador */
router.use(soloAdmin);

/*
  RECAUDO
  GET /api/reportes/recaudo?desde=YYYY-MM-DD&hasta=YYYY-MM-DD
  - Totales del rango: recaudado, ajustes (sin ingreso), cantidad
  - Por medio de pago, por usuario que registró y por día
  - Por mes: últimos 12 meses (sin importar el rango)
*/
router.get("/recaudo", async (req, res) => {
  try {
    const { desde, hasta, hoy } = rango(req.query);

    const movimientos = await Movimiento.find({
      tipo: { $in: [...TIPOS_PAGO, "Ajuste"] },
      dia: { $gte: desde, $lte: hasta },
    }).lean();

    const porMedio = new Map();
    const porAutor = new Map();
    const porDia = new Map();
    let recaudado = 0;
    let ajustes = 0;
    let pagos = 0;
    const sinConfirmar = { total: 0, cantidad: 0 };

    for (const m of movimientos) {
      if (m.tipo === "Ajuste") {
        ajustes += m.valor;
        sumarEn(porAutor, m.autor, { ajustes: m.valor, cantidadAjustes: 1 });
        continue;
      }

      recaudado += m.valor;
      pagos++;

      if (m.medio === "Transferencia" && m.confirmado === false) {
        sinConfirmar.total += m.valor;
        sinConfirmar.cantidad++;
      }

      sumarEn(porMedio, m.medio || "Sin medio", { total: m.valor, cantidad: 1 });
      sumarEn(porAutor, m.autor, { recaudado: m.valor, cantidad: 1 });
      sumarEn(porDia, m.dia, { total: m.valor, cantidad: 1, [m.medio || "Sin medio"]: m.valor });
    }

    // Últimos 12 meses
    const [a, mes] = hoy.split("-").map(Number);
    const inicio12 = new Date(Date.UTC(a, mes - 12, 1)).toISOString().slice(0, 10);

    const porMes = await Movimiento.aggregate([
      { $match: { tipo: { $in: [...TIPOS_PAGO, "Ajuste"] }, dia: { $gte: inicio12 } } },
      {
        $group: {
          _id: { $substrBytes: ["$dia", 0, 7] },
          recaudado: { $sum: { $cond: [{ $eq: ["$tipo", "Ajuste"] }, 0, "$valor"] } },
          ajustes: { $sum: { $cond: [{ $eq: ["$tipo", "Ajuste"] }, "$valor", 0] } },
          pagos: { $sum: { $cond: [{ $eq: ["$tipo", "Ajuste"] }, 0, 1] } },
        },
      },
      { $sort: { _id: -1 } },
    ]);

    const ordenar = (mapa, clave) =>
      [...mapa.entries()]
        .map(([nombre, datos]) => ({ [clave]: nombre, ...datos }))
        .sort((x, y) => (y.total ?? y.recaudado ?? 0) - (x.total ?? x.recaudado ?? 0));

    res.json({
      desde,
      hasta,
      recaudado,
      ajustes,
      pagos,
      promedio: pagos ? Math.round(recaudado / pagos) : 0,
      sinConfirmar,
      porMedio: ordenar(porMedio, "medio"),
      porAutor: ordenar(porAutor, "autor"),
      porDia: [...porDia.entries()]
        .map(([dia, datos]) => ({ dia, ...datos }))
        .sort((x, y) => y.dia.localeCompare(x.dia)),
      porMes: porMes.map((m) => ({ mes: m._id, recaudado: m.recaudado, ajustes: m.ajustes, pagos: m.pagos })),
    });
  } catch (error) {
    res.status(500).json({ mensaje: "No se pudo calcular el recaudo", error: error.message });
  }
});

/*
  CARTERA (lo que falta por recaudar)
  GET /api/reportes/cartera
*/
router.get("/cartera", async (req, res) => {
  try {
    const hoy = hoyColombia();
    const cicloDesde = inicioDeCiclo(hoy);
    const clientes = await Cliente.find({});

    const activos = {
      servicios: 0,
      conDeuda: 0,
      deuda: 0,
      facturacionMensual: 0,
      aSuspender: 0,
      noSuspender: 0,
      antiguedad: {
        "1 factura": { servicios: 0, deuda: 0 },
        "2 facturas": { servicios: 0, deuda: 0 },
        "3 o más": { servicios: 0, deuda: 0 },
      },
    };
    const suspendidos = { servicios: 0, deuda: 0, fraccion: 0 }; // fraccion: días de consumo si no vuelven
    const retirados = { servicios: 0, deuda: 0 };
    const porInstalar = { servicios: 0 };
    const otrosCobros = { cantidad: 0, total: 0 };
    const porCore = new Map();
    const deudores = [];
    const noSuspender = []; // servicios con "No suspender" (no retirados)
    const gratis = []; // servicios con plan en $0 (no retirados)

    for (const cliente of clientes) {
      for (const cobro of cliente.other_charges) {
        if (cobro.pagado) continue;
        otrosCobros.cantidad++;
        otrosCobros.total += cobro.valor - (cobro.abonado || 0);
      }

      // Servicios de este cliente que hoy saldrían en la lista de suspensión
      const aSuspender = new Set(serviciosASuspender(cliente, hoy).map((x) => String(x.servicio._id)));

      for (const servicio of cliente.services) {
        const estado = estadoServicio(servicio);
        const deuda = deudaServicio(servicio, hoy);
        const core = servicio.core || "Sin Core";

        const fila = {
          clienteId: cliente._id,
          servicioId: servicio._id,
          name: cliente.name,
          phones: cliente.phones,
          service: servicio.service,
          estado,
          core: servicio.core,
          ip: servicio.ip,
          deuda,
        };
        if (estado !== "Retirado" && servicio.always_active) noSuspender.push(fila);
        if (estado !== "Retirado" && !(Number(servicio.service_individual_price) > 0)) gratis.push(fila);

        if (estado === "Por instalar") {
          porInstalar.servicios++;
          continue;
        }

        if (estado === "Suspendido") {
          suspendidos.servicios++;
          suspendidos.deuda += deuda;
          suspendidos.fraccion += valorFraccion(servicio, hoy);
          sumarEn(porCore, core, { suspendidos: 1, deudaSuspendidos: deuda });
          continue;
        }

        if (estado === "Retirado") {
          retirados.servicios++;
          retirados.deuda += deuda;
          continue;
        }

        // Activos
        activos.servicios++;
        activos.facturacionMensual += valorMensual(servicio);
        if (servicio.always_active) activos.noSuspender++;
        if (aSuspender.has(String(servicio._id))) activos.aSuspender++;

        sumarEn(porCore, core, { activos: 1, deuda, conDeuda: deuda > 0 ? 1 : 0 });

        if (deuda > 0) {
          const facturas = facturasPendientes(servicio, hoy).filter((f) => f.saldo > 0 && !f.fraccion).length;
          const grupo = facturas >= 3 ? "3 o más" : facturas === 2 ? "2 facturas" : "1 factura";

          activos.conDeuda++;
          activos.deuda += deuda;
          activos.antiguedad[grupo].servicios++;
          activos.antiguedad[grupo].deuda += deuda;

          deudores.push({
            clienteId: cliente._id,
            name: cliente.name,
            service: servicio.service,
            core: servicio.core,
            ip: servicio.ip,
            facturas,
            deuda,
            noSuspender: servicio.always_active,
          });
        }
      }
    }

    // Recaudo del ciclo actual (del 28 a hoy) frente a la facturación mensual
    const [recaudoCiclo] = await Movimiento.aggregate([
      { $match: { tipo: { $in: TIPOS_PAGO }, dia: { $gte: cicloDesde, $lte: hoy } } },
      { $group: { _id: null, total: { $sum: "$valor" } } },
    ]);

    // Quién y cuándo puso "No suspender" (último movimiento de cada servicio)
    const marcas = await Movimiento.find({ tipo: "No suspender", motivo: "Activado" }).sort({ fecha: 1 });
    const ultimaMarca = new Map(marcas.map((m) => [String(m.servicio), { autor: m.autor, fecha: m.fecha }]));
    for (const f of noSuspender) Object.assign(f, ultimaMarca.get(String(f.servicioId)) || {});

    const porNombre = (a, b) => String(a.name).localeCompare(String(b.name));
    noSuspender.sort(porNombre);
    gratis.sort(porNombre);

    res.json({
      hoy,
      cicloDesde,
      noSuspender,
      gratis,
      recaudoCiclo: recaudoCiclo?.total || 0,
      activos,
      suspendidos,
      retirados,
      porInstalar,
      otrosCobros,
      porCore: [...porCore.entries()]
        .map(([core, datos]) => ({
          core,
          activos: 0,
          conDeuda: 0,
          deuda: 0,
          suspendidos: 0,
          deudaSuspendidos: 0,
          ...datos,
        }))
        .sort((x, y) => y.deuda - x.deuda),
      deudores: deudores.sort((x, y) => y.deuda - x.deuda).slice(0, 50),
    });
  } catch (error) {
    res.status(500).json({ mensaje: "No se pudo calcular la cartera", error: error.message });
  }
});

/*
  MOVIMIENTOS (bitácora)
  GET /api/reportes/movimientos?desde&hasta&tipo&medio&autor&q
*/
router.get("/movimientos", async (req, res) => {
  try {
    const { desde, hasta } = rango(req.query);
    const filtro = { dia: { $gte: desde, $lte: hasta } };

    if (req.query.tipo && TIPOS_MOVIMIENTO.includes(req.query.tipo)) filtro.tipo = req.query.tipo;
    if (req.query.medio) filtro.medio = String(req.query.medio);
    if (req.query.autor) filtro.autor = String(req.query.autor);

    // Solo transferencias sin confirmar en el banco
    if (req.query.confirmado === "no") {
      filtro.medio = "Transferencia";
      filtro.confirmado = false;
    }

    const q = String(req.query.q || "").trim();
    if (q) filtro.clienteNombre = new RegExp(escaparRegex(q), "i");

    const [movimientos, autores] = await Promise.all([
      Movimiento.find(filtro).sort({ fecha: -1 }).limit(2000).lean(),
      Movimiento.distinct("autor"),
    ]);

    res.json({
      desde,
      hasta,
      tipos: TIPOS_MOVIMIENTO,
      autores: autores.sort(),
      limitado: movimientos.length === 2000,
      movimientos,
    });
  } catch (error) {
    res.status(500).json({ mensaje: "No se pudieron obtener los movimientos", error: error.message });
  }
});

/*
  CONFIRMAR O DESCONFIRMAR UNA TRANSFERENCIA
  PATCH /api/reportes/movimientos/:id/confirmado   { confirmado: true|false, autor }
  Cambia el movimiento y el pago en la ficha del cliente, y deja
  registro de quién y cuándo. No cambia la deuda ni las facturas.
*/
router.patch("/movimientos/:id/confirmado", async (req, res) => {
  try {
    const { id } = req.params;
    const confirmado = req.body?.confirmado === true;
    const autor = String(req.body?.autor || req.admin?.nombre || "Sin nombre");

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ mensaje: "El _id del movimiento no es válido" });
    }

    const mov = await Movimiento.findById(id);

    if (!mov) return res.status(404).json({ mensaje: "movimiento no existe" });

    if (mov.medio !== "Transferencia" || !mov.pago) {
      return res.status(400).json({ mensaje: "Solo los pagos por transferencia se pueden confirmar" });
    }

    // Un pago repartido en facturas y otros cobros se confirma completo
    const partes = mov.grupo ? await Movimiento.find({ grupo: mov.grupo }) : [mov];
    const cliente = await Cliente.findById(mov.cliente);

    if (cliente) {
      let cambio = false;

      for (const parte of partes) {
        const contenedor = parte.cobro
          ? cliente.other_charges.id(parte.cobro)
          : cliente.services.id(parte.servicio);
        const pago = contenedor?.payments.id(parte.pago);
        if (pago) {
          pago.confirmado = confirmado;
          cambio = true;
        }
      }

      if (cambio) {
        const total = partes.reduce((suma, p) => suma + (p.valor || 0), 0);
        cliente.processes.push(
          `${new Date().toLocaleString("es-CO", {
            timeZone: "America/Bogota",
            day: "2-digit",
            month: "2-digit",
            year: "numeric",
            hour: "2-digit",
            minute: "2-digit",
            hour12: false,
          })} - Soporte: ${autor} - Transferencia ${pesos(total)} ref ${mov.referencia} ` +
            (confirmado ? "confirmada" : "marcada sin confirmar")
        );
        await cliente.save();
      }
    }

    for (const parte of partes) {
      parte.confirmado = confirmado;
      parte.confirmaciones.push({ confirmado, autor, fecha: new Date() });
      await parte.save();
    }

    const propio = partes.find((p) => String(p._id) === String(mov._id)) || mov;
    res.json({ ...propio.toObject(), partes: partes.map((p) => p.toObject()) });
  } catch (error) {
    res.status(400).json({ mensaje: "No se pudo cambiar la confirmación", error: error.message });
  }
});

/*
  REPORTE DE CAJA POR DÍA
  GET /api/reportes/caja?caja=<id>&desde=YYYY-MM-DD&hasta=YYYY-MM-DD
  Sin caja: lista de cajas. Por día: base inicial, ingresos en efectivo
  por usuario, gastos y base final.
*/
router.get("/caja", async (req, res) => {
  try {
    await asegurarCajas();
    const cajas = await Caja.find({}).sort({ nombre: 1 });
    const { caja: cajaId, desde, hasta } = req.query;

    const lista = cajas.map((c) => ({ _id: c._id, nombre: c.nombre, usuarioNombre: c.usuarioNombre || "" }));
    const caja = cajaId ? cajas.find((c) => String(c._id) === String(cajaId)) : null;

    if (!caja) return res.json({ cajas: lista, dias: [] });

    const hoy = hoyColombia();
    res.json({ cajas: lista, caja: caja.nombre, dias: await reporteCaja(caja, desde || hoy, hasta || hoy) });
  } catch (error) {
    res.status(500).json({ mensaje: "No se pudo generar el reporte de caja", error: error.message });
  }
});

export default router;
