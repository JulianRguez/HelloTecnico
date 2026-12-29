import Tarea from "../models/tarea.model.js";
import Cliente from "../models/cliente.model.js";
import Movimiento from "../models/movimiento.model.js";
import { notificarCambio } from "../routes/eventos.routes.js";
import { sectorDeIp } from "./sectorRevision.js";
import { hoyColombia, instalar, deudaServicio } from "./facturacion.js";

/*
  ============================================================
  TAREAS LIGADAS A CLIENTES
  ------------------------------------------------------------
  - Las tareas solo se crean desde un cliente (o al crear un
    cliente por instalar) y quedan ligadas a su cliente y servicio.
  - Los datos que muestra la tarea (nombre, teléfonos, dirección,
    zona, IP, plan) se toman EN VIVO del cliente, así un cambio en
    la ficha se ve de una vez en Soporte y en el técnico.
  - Debe / Valor de la tarea = lo que se cobra POR ESA TAREA: el saldo
    del otro cobro ligado a ella (ej: Instalación $50.000). No es el
    total que debe el cliente. Sin cobro ligado = "No debe".
  - Al quedar "Realizado": si es Instalación el servicio empieza
    a facturar ese día; se deja una nota en Procesos del cliente
    y la tarea se elimina. "Pospuesto" queda igual.
  ============================================================
*/

// Tipo de conexión del cliente -> "Instalación" de la tarea
const INSTALACION_POR_TIPO = {
  UTP: "Utp",
  FIBRA: "Fibra óptica",
  ANTENA: "Radio enlace",
};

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

export const notaProceso = (autor, texto, rol = "Soporte") =>
  `${fechaHora()} - ${rol}: ${autor || "Sin nombre"} - ${texto}`;

// Servicio de la tarea; si no tiene, el primero del cliente
export const servicioDeTarea = (cliente, servicioId) =>
  (servicioId && cliente.services.id(servicioId)) || cliente.services[0] || null;

// Saldo pendiente del otro cobro ligado a la tarea (0 si no tiene o ya se pagó)
export const saldoCobroTarea = (cliente, otroCobroId) => {
  const cobro = otroCobroId ? cliente.other_charges.id(otroCobroId) : null;
  if (!cobro || cobro.pagado) return 0;
  return Math.max(0, cobro.valor - (cobro.abonado || 0));
};

/*
  Datos de la tarea tomados del cliente, su servicio y el cobro de la tarea.
  Traslado: la dirección muestra a dónde se pasa y de dónde sale.
*/
export const datosDesdeCliente = (cliente, servicio, otroCobroId = null, direccionNueva = "") => {
  const [telefono, telefono2] = cliente.phones || [];
  const saldo = saldoCobroTarea(cliente, otroCobroId);
  const actual = [servicio?.note, servicio?.city].filter(Boolean).join(", ");

  return {
    cliente: cliente.name,
    direccion: direccionNueva ? `TRASLADO A: ${direccionNueva}${actual ? ` (ANTES: ${actual})` : ""}` : actual,
    zona: servicio?.zona || "",
    telefono: telefono || undefined,
    telefono2: telefono2 || undefined,
    ip: servicio?.ip || null,
    ip2: servicio?.antena_ip || null,
    plan: servicio?.service || "",
    instalacion: INSTALACION_POR_TIPO[servicio?.tipo_de_conexion] || "Utp",
    debe: saldo > 0,
    valor: saldo,
    // Datos de red para el técnico (se ven después de "Pedir IP")
    red: servicio
      ? {
          tipo_de_conexion: servicio.tipo_de_conexion || "",
          core: servicio.core || "",
          nodo_nap: servicio.nodo_nap || "",
          zona: servicio.zona || "",
          router: servicio.router || "",
          ip: servicio.ip || "",
          mac: servicio.mac || "",
          puerto: servicio.puerto ?? null,
          contrasena: servicio.contrasena || "",
          antena_ref: servicio.antena_ref || "",
          antena_ip: servicio.antena_ip || "",
          antena_mac: servicio.antena_mac || "",
          antena_puerto: servicio.antena_puerto ?? null,
          antena_contrasena: servicio.antena_contrasena || "",
        }
      : null,
  };
};

/* Pone los datos en vivo del cliente en una lista de tareas (objetos planos) */
export const enriquecerTareas = async (tareas) => {
  const ids = [...new Set(tareas.filter((t) => t.clienteId).map((t) => String(t.clienteId)))];
  if (ids.length === 0) return tareas;

  const clientes = new Map((await Cliente.find({ _id: { $in: ids } })).map((c) => [String(c._id), c]));

  return tareas.map((t) => {
    const cliente = t.clienteId && clientes.get(String(t.clienteId));
    if (!cliente) return t;

    return {
      ...t,
      ...datosDesdeCliente(cliente, servicioDeTarea(cliente, t.servicioId), t.otroCobro, t.direccionNueva),
    };
  });
};

export const enriquecerTarea = async (tarea) => {
  if (!tarea) return tarea;
  const plano = typeof tarea.toObject === "function" ? tarea.toObject() : tarea;
  const [resultado] = await enriquecerTareas([plano]);
  return resultado;
};

/* Crea la tarea de un cliente. El cliente ya debe estar guardado. */
export const crearTareaCliente = async (
  cliente,
  servicio,
  { accion, solicitud, vence, detalle, autor, otroCobro, direccionNueva = "" }
) => {
  // Revisión: si su sector ya tiene técnico, se le asigna a él (misma parada)
  const asignacion = accion === "Revision" ? await tecnicoDelSector(servicio?.ip) : {};

  const tarea = await Tarea.create({
    ...asignacion,
    ...datosDesdeCliente(cliente, servicio, otroCobro, direccionNueva),
    clienteId: cliente._id,
    servicioId: servicio?._id ?? null,
    otroCobro: otroCobro ?? null,
    direccionNueva: direccionNueva || "",
    accion,
    estado: "Pendiente",
    solicitud: solicitud || new Date(),
    vence: vence || new Date(),
    detalle: detalle || "",
    creador: autor || "",
  });

  notificarCambio("creada", tarea._id);
  return tarea;
};

/*
  Técnico de las revisiones abiertas del mismo sector (clientes de la
  plataforma). Devuelve { tecnico, ordenTecnico } para la nueva o {}.
*/
const tecnicoDelSector = async (ip) => {
  const sector = sectorDeIp(ip);
  if (!sector) return {};

  const abiertas = await Tarea.find({
    accion: "Revision",
    estado: { $in: ["Pendiente", "Pospuesto"] },
    clienteId: { $ne: null },
    tecnico: { $ne: null },
  }).lean();
  const conIpActual = await enriquecerTareas(abiertas);
  const delSector = conIpActual.find((t) => sectorDeIp(t.ip) === sector);
  if (!delSector) return {};

  const tecnico = delSector.tecnico?._id || delSector.tecnico;
  const ultima = await Tarea.findOne({ tecnico, ordenTecnico: { $ne: null } }).sort({ ordenTecnico: -1 });
  return { tecnico, ordenTecnico: (ultima?.ordenTecnico ?? 0) + 1 };
};

/* Tareas abiertas de un cliente (para su ficha) */
export const tareasAbiertasDe = (clienteId) =>
  Tarea.find({ clienteId, estado: { $in: ["Pendiente", "Pospuesto"] } })
    .sort({ vence: 1 })
    .populate("tecnico", "nombre")
    .lean();

/*
  Tarea abierta de un servicio (solo puede tener una a la vez).
  Cuenta también si el servicio está agrupado en la revisión de otro
  cliente (por su IP). Devuelve { accion, tecnico, agrupadaCon } o null.
*/
export const tareaAbiertaDelServicio = async (clienteId, servicio) => {
  const abiertas = await Tarea.find({ clienteId, estado: { $in: ["Pendiente", "Pospuesto"] } })
    .populate("tecnico", "nombre")
    .lean();
  const propia = abiertas.find((t) => !t.servicioId || String(t.servicioId) === String(servicio._id));
  if (propia) return { accion: propia.accion, tecnico: propia.tecnico?.nombre || "" };

  if (!servicio.ip) return null;
  const revisiones = await Tarea.find({ accion: "Revision", estado: { $in: ["Pendiente", "Pospuesto"] } })
    .populate("tecnico", "nombre")
    .lean();
  const grupo = revisiones.find((t) => (t.grupo || []).some((g) => g.ip === servicio.ip && !g.realizado));
  return grupo ? { accion: "Revision", tecnico: grupo.tecnico?.nombre || "", agrupadaCon: grupo.cliente || "" } : null;
};

/* Cantidad de tareas abiertas por cliente (para la lista) */
export const contarTareasAbiertas = async (clienteIds) => {
  const conteo = await Tarea.aggregate([
    { $match: { clienteId: { $in: clienteIds }, estado: { $in: ["Pendiente", "Pospuesto"] } } },
    { $group: { _id: "$clienteId", n: { $sum: 1 } } },
  ]);
  return new Map(conteo.map((c) => [String(c._id), c.n]));
};

/*
  Si se elimina una tarea que no se hizo, su cobro tampoco aplica:
  se quita el otro cobro ligado si todavía no tiene ningún pago.
  Devuelve el cobro quitado (o null). Modifica el cliente sin guardarlo.
*/
export const quitarCobroDeTarea = (cliente, tarea) => {
  const cobro = tarea.otroCobro ? cliente.other_charges.id(tarea.otroCobro) : null;
  if (!cobro || cobro.pagado || (cobro.abonado || 0) > 0) return null;

  const quitado = { concepto: cobro.concepto, valor: cobro.valor };
  cobro.deleteOne();
  return quitado;
};

/*
  Cambia lo que se cobra por una tarea (Debe / Valor desde Soporte).
  "saldo" = lo que queda por cobrar (lo que se ve en la tarea):
  - 0: la tarea ya no cobra nada. El cobro se borra como si no
    existiera; si ya tenía abonos, el resto se salda con un Ajuste.
  - > 0: si tiene cobro pendiente, su valor pasa a abonado + saldo;
    si no tiene (o ya se pagó), se crea uno nuevo con el nombre de la acción.
  Modifica cliente y tarea sin guardarlos. Devuelve
  { texto, movimiento: { tipo, valor, motivo, medio? } } o { error }.
*/
export const cambiarCobroTarea = (cliente, tarea, saldo, autor) => {
  const cobro = tarea.otroCobro ? cliente.other_charges.id(tarea.otroCobro) : null;
  const pendiente = cobro && !cobro.pagado ? cobro : null;
  const pesos = (v) => "$" + Math.round(Number(v) || 0).toLocaleString("es-CO");

  if (saldo === 0) {
    if (!pendiente) return { texto: null };

    if (!(pendiente.abonado > 0)) {
      const quitado = { concepto: pendiente.concepto, valor: pendiente.valor };
      pendiente.deleteOne();
      tarea.otroCobro = null;
      return {
        texto: `Tarea ${tarea.accion}: ya no se cobra, se eliminó su cobro de ${pesos(quitado.valor)}`,
        movimiento: { tipo: "Otro cobro eliminado", valor: quitado.valor, motivo: `${quitado.concepto} (tarea sin cobro)` },
      };
    }

    const resto = pendiente.valor - pendiente.abonado;
    pendiente.payments.push({
      tipo: "Ajuste",
      fecha: new Date(),
      valor: resto,
      periodoDesde: pendiente.fecha,
      periodoHasta: pendiente.fecha,
      nota: "Tarea sin cobro",
      autor: autor || "Sin nombre",
    });
    pendiente.abonado = pendiente.valor;
    pendiente.pagado = true;

    return {
      texto: `Tarea ${tarea.accion}: ya no se cobra, se ajustó el resto de ${pesos(resto)} de ${pendiente.concepto}`,
      movimiento: {
        tipo: "Ajuste",
        medio: "Ajuste",
        valor: resto,
        motivo: `${pendiente.concepto}: Tarea sin cobro`,
        pago: pendiente.payments[pendiente.payments.length - 1]._id,
        cobro: pendiente._id,
      },
    };
  }

  if (pendiente) {
    const antes = pendiente.valor - (pendiente.abonado || 0);
    if (antes === saldo) return { texto: null };

    pendiente.valor = (pendiente.abonado || 0) + saldo;
    return {
      texto: `Tarea ${tarea.accion}: cobro de ${pendiente.concepto} ${pesos(antes)} → ${pesos(saldo)}`,
      movimiento: { tipo: "Otro cobro", valor: saldo, motivo: `${pendiente.concepto}: cambio de ${pesos(antes)} a ${pesos(saldo)}` },
    };
  }

  cliente.other_charges.push({
    concepto: tarea.accion,
    valor: saldo,
    servicio: tarea.servicioId || cliente.services[0]?._id || null,
    fecha: hoyColombia(),
    autor: autor || "",
  });
  tarea.otroCobro = cliente.other_charges[cliente.other_charges.length - 1]._id;

  return {
    texto: `Tarea ${tarea.accion}: nuevo cobro de ${pesos(saldo)}`,
    movimiento: { tipo: "Otro cobro", valor: saldo, motivo: tarea.accion },
  };
};

/* Elimina una tarea y cierra el hueco en la lista de su técnico */
export const eliminarTarea = async (tarea) => {
  await Tarea.deleteOne({ _id: tarea._id });

  if (tarea.tecnico && tarea.ordenTecnico != null) {
    await Tarea.updateMany(
      { tecnico: tarea.tecnico, ordenTecnico: { $gt: tarea.ordenTecnico } },
      { $inc: { ordenTecnico: -1 } }
    );
  }

  notificarCambio("eliminada", tarea._id);
};

/* Elimina las tareas de Instalación abiertas de un servicio (al marcarlo instalado a mano) */
export const eliminarInstalacionesDe = async (clienteId, servicioId) => {
  const tareas = await Tarea.find({
    clienteId,
    servicioId,
    accion: "Instalacion",
    estado: { $in: ["Pendiente", "Pospuesto"] },
  });

  for (const tarea of tareas) await eliminarTarea(tarea);
  return tareas.length;
};

/*
  Tarea de un cliente que quedó en "Realizado":
  - Instalación: el servicio empieza a facturar hoy, o desde la fecha
    de instalación que Soporte indique (opciones.fechaInstalacion).
  - Nota en Procesos del cliente con la última nota del técnico.
  - La tarea se elimina.
*/
export const cerrarTareaRealizada = async (tarea, autor, rol = "Técnico", opciones = {}) => {
  const cliente = await Cliente.findById(tarea.clienteId);

  if (cliente) {
    const servicio = servicioDeTarea(cliente, tarea.servicioId);
    const hoy = hoyColombia();
    const ultimaNota = (tarea.historial || []).at(-1) || "";
    const notaTecnico = ultimaNota.split(" - ").slice(2).join(" - ") || ultimaNota;
    const quien = autor || ultimaNota.split(" - ")[1]?.replace(/^Técnico:\s*/, "") || "";
    let textoExtra = "";

    if (tarea.accion === "Instalacion" && servicio && !servicio.service_invoicing_from) {
      const antes = { invoicing_from: null, billing_suspended: servicio.billing_suspended ?? null, abono: 0, precio: servicio.service_individual_price, deuda: 0 };

      const desde = opciones.fechaInstalacion || hoy;
      const corta = (f) => f.split("-").reverse().join("/");
      instalar(servicio, desde);
      textoExtra =
        desde === hoy
          ? ". Instalado, factura desde hoy"
          : `. Instalado el ${corta(desde)} (registrado por ${quien || rol} el ${corta(hoy)})`;

      await Movimiento.create({
        dia: hoy,
        fecha: new Date(),
        tipo: "Instalación",
        cliente: cliente._id,
        clienteNombre: cliente.name,
        servicio: servicio._id,
        servicioNombre: servicio.service,
        core: servicio.core || "",
        motivo: desde === hoy ? "Instalación realizada por el técnico" : `Instalado el ${corta(desde)}`,
        antes,
        despues: {
          invoicing_from: servicio.service_invoicing_from,
          billing_suspended: servicio.billing_suspended ?? null,
          abono: servicio.abono || 0,
          precio: servicio.service_individual_price,
          deuda: deudaServicio(servicio, hoy),
        },
        autor: quien || rol,
      });
    }

    // Traslado: la dirección nueva pasa al servicio
    if (tarea.accion === "Traslado" && tarea.direccionNueva && servicio) {
      textoExtra += `. Dirección "${servicio.note || "sin dirección"}" → "${tarea.direccionNueva}"`;
      servicio.note = tarea.direccionNueva;
    }

    cliente.processes.push(
      notaProceso(quien, `${tarea.accion} realizada${notaTecnico ? ": " + notaTecnico : ""}${textoExtra}`, rol)
    );

    await cliente.save();
  }

  await eliminarTarea(tarea);
};
