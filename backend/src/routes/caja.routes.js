import { Router } from "express";
import mongoose from "mongoose";
import Caja, { GastoCaja, asegurarCajas } from "../models/caja.model.js";
import Usuario from "../models/usuario.model.js";
import { hoyColombia } from "../utils/facturacion.js";
import { cajaDeUsuario, gastosDe, ingresosDe, reporteCaja, saldoCaja } from "../utils/caja.js";

/*
  ============================================================
  CAJA DIARIA (Soporte, sin clave de administrador)
  ------------------------------------------------------------
  GET  /api/cajas?usuario=Soporte1
       { cajas: [{ _id, nombre, usuarioNombre, saldo }],
         miCaja: { _id, nombre, saldo, hoy: { ingresos, gastos, neto } } | null,
         soporte: ["Soporte1", "Soporte2", ...], hoy }
  POST /api/cajas/:id/recibir  { usuario }            caja libre (o entregada a mí) -> la toma
  POST /api/cajas/:id/cerrar   { usuario, entregarA? } la deja abierta o la entrega
  POST /api/cajas/:id/dejar-abierta { usuario }        me la entregaron y no la recibo

  Entregar: la caja queda "por recibir" del destinatario. Mientras él
  no decida (recibirla o dejarla abierta) nadie más la puede tomar.
  POST /api/cajas/:id/gastos   { usuario, concepto, valor }  gasto de hoy
  GET  /api/cajas/:id/reporte-hoy?usuario=  reporte de hoy (solo quien tiene la caja),
       para copiarlo y enviarlo

  Reglas:
  - Una caja la tiene un solo usuario de Soporte, y un usuario tiene
    máximo una caja.
  - El gasto es de hoy (no se cambia la fecha), concepto de 5 a 32
    caracteres y nunca mayor que el efectivo de la caja.
  ============================================================
*/

const router = Router();

const error = (res, estado, mensaje) => res.status(estado).json({ mensaje });
const pesos = (v) => "$" + Math.round(Number(v) || 0).toLocaleString("es-CO");

const usuarioSoporte = (nombre) => (nombre ? Usuario.findOne({ nombre, perfil: "Soporte" }) : null);

const buscarCaja = async (req, res) => {
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
    error(res, 400, "Caja no válida");
    return null;
  }
  const caja = await Caja.findById(req.params.id);
  if (!caja) error(res, 404, "La caja no existe");
  return caja;
};

const suma = (lista) => lista.reduce((total, x) => total + (x.valor || 0), 0);

/* Estado de las cajas para el modal "Caja Diaria" */
const estadoCajas = async (nombreUsuario) => {
  await asegurarCajas();

  const hoy = hoyColombia();
  const cajas = await Caja.find({}).sort({ nombre: 1 });
  const lista = [];
  let miCaja = null;

  for (const caja of cajas) {
    const saldo = await saldoCaja(caja);
    lista.push({
      _id: caja._id,
      nombre: caja.nombre,
      usuarioNombre: caja.usuarioNombre || "",
      saldo,
      // Entrega esperando decisión: { de, a, fecha } o null
      porRecibir: caja.entregaPendiente?.a ? { de: caja.entregaPendiente.de, a: caja.entregaPendiente.a, fecha: caja.entregaPendiente.fecha } : null,
    });

    if (nombreUsuario && caja.usuarioNombre === nombreUsuario) {
      const ingresos = suma(await ingresosDe(caja._id, hoy));
      const gastos = suma(await gastosDe(caja._id, hoy));
      miCaja = { _id: caja._id, nombre: caja.nombre, saldo, hoy: { ingresos, gastos, neto: ingresos - gastos } };
    }
  }

  const soporte = (await Usuario.find({ perfil: "Soporte" }).sort({ nombre: 1 })).map((u) => u.nombre);

  return { hoy, cajas: lista, miCaja, soporte };
};

router.get("/", async (req, res) => {
  try {
    res.json(await estadoCajas(String(req.query.usuario || "")));
  } catch (e) {
    error(res, 500, `No se pudieron obtener las cajas: ${e.message}`);
  }
});

const sinPendiente = (caja) => {
  caja.entregaPendiente = { de: "", a: "", fecha: null };
};

// ¿Tiene una caja o una por recibir?
const ocupado = async (nombre) =>
  Boolean((await cajaDeUsuario(nombre)) || (await Caja.findOne({ "entregaPendiente.a": nombre })));

/* Recibir una caja libre, o la que le entregaron */
router.post("/:id/recibir", async (req, res) => {
  try {
    const caja = await buscarCaja(req, res);
    if (!caja) return;

    const usuario = await usuarioSoporte(req.body.usuario);
    if (!usuario) return error(res, 400, "Solo un usuario de Soporte puede recibir la caja");

    if (caja.usuarioNombre) return error(res, 400, `La caja ya la tiene ${caja.usuarioNombre}`);

    const pendiente = caja.entregaPendiente?.a;
    if (pendiente && pendiente !== usuario.nombre) {
      return error(res, 400, `La caja fue entregada a ${pendiente} y está esperando que la reciba`);
    }
    if (await cajaDeUsuario(usuario.nombre)) return error(res, 400, "Usted ya tiene una caja");
    if (!pendiente && (await Caja.findOne({ "entregaPendiente.a": usuario.nombre }))) {
      return error(res, 400, "Primero decida sobre la caja que le entregaron");
    }

    const saldo = await saldoCaja(caja);
    const de = caja.entregaPendiente?.de || "";
    caja.usuario = usuario._id;
    caja.usuarioNombre = usuario.nombre;
    sinPendiente(caja);
    caja.entregas.push({ dia: hoyColombia(), tipo: "Recibió", de, a: usuario.nombre, saldo });
    await caja.save();

    res.json(await estadoCajas(usuario.nombre));
  } catch (e) {
    error(res, 400, `No se pudo recibir la caja: ${e.message}`);
  }
});

/* Cerrar la caja: queda abierta para cualquiera o se entrega a alguien */
router.post("/:id/cerrar", async (req, res) => {
  try {
    const caja = await buscarCaja(req, res);
    if (!caja) return;

    const { usuario, entregarA } = req.body;
    if (!usuario || caja.usuarioNombre !== usuario) return error(res, 400, "Esta caja no la tiene usted");

    const saldo = await saldoCaja(caja);

    if (entregarA) {
      const destino = await usuarioSoporte(entregarA);
      if (!destino) return error(res, 400, "Solo se puede entregar a un usuario de Soporte");
      if (destino.nombre === usuario) return error(res, 400, "Escoja a otro usuario");
      if (await ocupado(destino.nombre)) return error(res, 400, `${destino.nombre} ya tiene una caja o una por recibir`);

      // Queda por recibir: hasta que el destinatario decida, nadie la toma
      caja.usuario = null;
      caja.usuarioNombre = "";
      caja.entregaPendiente = { de: usuario, a: destino.nombre, fecha: new Date() };
      caja.entregas.push({ dia: hoyColombia(), tipo: "Entregó", de: usuario, a: destino.nombre, saldo });
    } else {
      caja.usuario = null;
      caja.usuarioNombre = "";
      caja.entregas.push({ dia: hoyColombia(), tipo: "Dejó abierta", de: usuario, saldo });
    }

    await caja.save();
    res.json(await estadoCajas(usuario));
  } catch (e) {
    error(res, 400, `No se pudo cerrar la caja: ${e.message}`);
  }
});

/* Me entregaron la caja y no la recibo: queda abierta para cualquiera */
router.post("/:id/dejar-abierta", async (req, res) => {
  try {
    const caja = await buscarCaja(req, res);
    if (!caja) return;

    const { usuario } = req.body;
    if (!usuario || caja.entregaPendiente?.a !== usuario) {
      return error(res, 400, "Esta caja no le fue entregada a usted");
    }

    const saldo = await saldoCaja(caja);
    sinPendiente(caja);
    caja.entregas.push({ dia: hoyColombia(), tipo: "Dejó abierta", de: usuario, saldo });
    await caja.save();

    res.json(await estadoCajas(usuario));
  } catch (e) {
    error(res, 400, `No se pudo dejar abierta la caja: ${e.message}`);
  }
});

/* Reporte de hoy de la caja (para "Copiar reporte") */
router.get("/:id/reporte-hoy", async (req, res) => {
  try {
    const caja = await buscarCaja(req, res);
    if (!caja) return;

    const usuario = String(req.query.usuario || "");
    if (!usuario || caja.usuarioNombre !== usuario) return error(res, 400, "Esta caja no la tiene usted");

    const hoy = hoyColombia();
    const [dia] = await reporteCaja(caja, hoy, hoy);
    const saldo = await saldoCaja(caja);

    // Sin movimientos hoy: la base inicial es lo que hay en la caja
    res.json({
      caja: caja.nombre,
      dia: dia || { dia: hoy, baseInicial: saldo, ingresos: [], gastos: [], entregas: [], baseFinal: saldo },
    });
  } catch (e) {
    error(res, 500, `No se pudo generar el reporte: ${e.message}`);
  }
});

/* Gasto de hoy */
router.post("/:id/gastos", async (req, res) => {
  try {
    const caja = await buscarCaja(req, res);
    if (!caja) return;

    const { usuario } = req.body;
    if (!usuario || caja.usuarioNombre !== usuario) return error(res, 400, "Esta caja no la tiene usted");

    const concepto = String(req.body.concepto || "").trim();
    const valor = Number(req.body.valor);

    if (concepto.length < 5 || concepto.length > 32) {
      return error(res, 400, "El concepto debe tener entre 5 y 32 caracteres");
    }
    if (!Number.isInteger(valor) || valor <= 0) return error(res, 400, "El valor debe ser un número entero mayor a cero");

    const saldo = await saldoCaja(caja);
    if (valor > saldo) return error(res, 400, `El gasto supera el efectivo de la caja (${pesos(saldo)})`);

    await GastoCaja.create({
      caja: caja._id,
      cajaNombre: caja.nombre,
      dia: hoyColombia(),
      fecha: new Date(),
      concepto,
      valor,
      autor: usuario,
    });

    res.status(201).json(await estadoCajas(usuario));
  } catch (e) {
    error(res, 400, `No se pudo registrar el gasto: ${e.message}`);
  }
});

export default router;
