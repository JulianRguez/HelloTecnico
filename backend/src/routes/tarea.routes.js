import { Router } from "express";
import mongoose from "mongoose";
import { notificarCambio } from "./eventos.routes.js";

import Tarea from "../models/tarea.model.js";
import Usuario from "../models/usuario.model.js";
import Cliente from "../models/cliente.model.js";
import {
  enriquecerTareas,
  enriquecerTarea,
  cerrarTareaRealizada,
  notaProceso,
  quitarCobroDeTarea,
  cambiarCobroTarea,
  servicioDeTarea,
} from "../utils/tareasCliente.js";
import Movimiento from "../models/movimiento.model.js";
import { agruparPorSector, paradasDe } from "../utils/sectorRevision.js";
import { hoyColombia } from "../utils/facturacion.js";



function parseCSV(csv) {
  const filas = [];
  let fila = [];
  let valor = "";
  let dentroComillas = false;

  for (let i = 0; i < csv.length; i++) {
    const caracter = csv[i];
    const siguiente = csv[i + 1];

    if (caracter === '"') {
      if (dentroComillas && siguiente === '"') {
        valor += '"';
        i++;
      } else {
        dentroComillas = !dentroComillas;
      }
    } else if (caracter === "," && !dentroComillas) {
      fila.push(valor);
      valor = "";
    } else if (
      (caracter === "\n" || caracter === "\r") &&
      !dentroComillas
    ) {
      if (caracter === "\r" && siguiente === "\n") {
        i++;
      }

      fila.push(valor);
      valor = "";

      if (fila.some((celda) => celda !== "")) {
        filas.push(fila);
      }

      fila = [];
    } else {
      valor += caracter;
    }
  }

  if (valor !== "" || fila.length > 0) {
    fila.push(valor);

    if (fila.some((celda) => celda !== "")) {
      filas.push(fila);
    }
  }

  return filas;
}

const router = Router();

/*
  ============================================================
  REVISIONES: IP OBLIGATORIA Y UNA SOLA PENDIENTE POR SECTOR
  Dos IP son del mismo sector si comparten los 3 primeros octetos.
  Ejemplo: 10.70.10.4 y 10.70.10.85 sí; 10.70.11.4 no.
  ============================================================
*/

const MENSAJE_IP_REVISION =
  "La IP del router es obligatoria para una Revisión";

const mensajeSector = (cliente) =>
  `Ya hay una revisión pendiente en ese mismo sector (${cliente}). ¿Desea agruparla?`;

/*
  Respuesta cuando hay otra revisión en el mismo sector.
  Ya no es obligatorio agrupar: el frontend pregunta al usuario y,
  si decide no agrupar, reenvía la petición con
  "crearIndependiente: true" para crearla de forma independiente.
*/
const responderSector = (res, existente) =>
  res.status(409).json({
    mensaje: mensajeSector(existente.cliente),
    requiereConfirmacion: true,
    revisionSector: existente.cliente,
  });

const prefijoSector = (ip) => {
  const coincidencia = String(ip ?? "")
    .trim()
    .match(/^(\d{1,3}\.\d{1,3}\.\d{1,3})\.\d{1,3}$/);

  return coincidencia ? coincidencia[1] : null;
};

/*
  Busca una Revision Pendiente o Pospuesta cuyo IP (o el de alguno
  de sus clientes agrupados) tenga los mismos 3 primeros octetos.
*/
const buscarRevisionDelSector = async (ips, excluirId = null) => {
  const prefijos = [...new Set(ips.map(prefijoSector).filter(Boolean))];

  if (prefijos.length === 0) return null;

  const patrones = prefijos.map(
    (prefijo) => new RegExp(`^${prefijo.replace(/\./g, "\\.")}\\.`)
  );

  const filtro = {
    accion: "Revision",
    estado: { $in: ["Pendiente", "Pospuesto"] },
    clienteId: null, // solo tareas del Excel: las de la plataforma van aparte
    $or: [{ ip: { $in: patrones } }, { "grupo.ip": { $in: patrones } }],
  };

  if (excluirId) {
    filtro._id = { $ne: excluirId };
  }

  return Tarea.findOne(filtro).select("cliente");
};

/*
  ============================================================
  AVISO "EL TÉCNICO YA LLAMÓ"
  Solo puede estar en rojo la tarea número 1 del técnico
  (su primera tarea Pendiente según ordenTecnico).
  ============================================================
*/

const obtenerPrimeraDelTecnico = (tecnicoId) =>
  Tarea.findOne({
    tecnico: tecnicoId,
    estado: "Pendiente",
    ordenTecnico: { $ne: null },
  })
    .sort({ ordenTecnico: 1 })
    .select("_id");

/*
  Quita el aviso de todas las tareas del técnico que ya no son
  la número 1. La nueva número 1 queda sin aviso (blanca) hasta
  que el técnico vuelva a dar clic en "Copiar".
*/
const limpiarLlamadoTecnico = async (tecnicoId) => {
  if (!tecnicoId) return;

  const primera = await obtenerPrimeraDelTecnico(tecnicoId);

  const filtro = { tecnico: tecnicoId, llamado: true };

  if (primera) {
    filtro._id = { $ne: primera._id };
  }

  await Tarea.updateMany(filtro, { $set: { llamado: false } });
};

/*
  CREAR TAREA
  POST /api/tareas
*/
router.post("/", async (req, res) => {
  try {
    const cuerpo = { ...req.body };
    const crearIndependiente = cuerpo.crearIndependiente === true;
    delete cuerpo.crearIndependiente;
    delete cuerpo.llamado;


    /*
      ============================================================
      ASIGNACIÓN AUTOMÁTICA DE ORDEN AL CREAR LA TAREA
      ============================================================
    */

    const tecnicoNuevo = cuerpo.tecnico
      ? cuerpo.tecnico.toString()
      : null;

    if (tecnicoNuevo) {
      /*
        ----------------------------------------------------------
        Verificar que el _id del técnico sea válido
        ----------------------------------------------------------
      */

      if (!mongoose.Types.ObjectId.isValid(tecnicoNuevo)) {
        return res.status(400).json({
          mensaje: "El _id del técnico no es válido",
        });
      }

      /*
        ----------------------------------------------------------
        Verificar que el usuario exista y tenga perfil Tecnico
        ----------------------------------------------------------
      */

      const tecnico = await Usuario.findById(tecnicoNuevo).select(
        "nombre perfil"
      );

      if (!tecnico) {
        return res.status(404).json({
          mensaje: "El técnico no existe",
        });
      }

      if (tecnico.perfil !== "Tecnico") {
        return res.status(400).json({
          mensaje: "El usuario seleccionado no es un técnico",
        });
      }

      /*
        ----------------------------------------------------------
        Buscar la última posición del técnico
        ----------------------------------------------------------
      */

      const ultimaTarea = await Tarea.findOne({
        tecnico: tecnicoNuevo,
        ordenTecnico: {
          $ne: null,
        },
      }).sort({
        ordenTecnico: -1,
      });

      const ultimaPosicion = ultimaTarea?.ordenTecnico ?? 0;

      /*
        La nueva tarea queda al final.
      */
      cuerpo.tecnico = tecnicoNuevo;
      cuerpo.ordenTecnico = ultimaPosicion + 1;
    } else {
      /*
        ----------------------------------------------------------
        Si la tarea se crea sin técnico, no tiene posición.
        ----------------------------------------------------------
      */

      cuerpo.tecnico = null;
      cuerpo.ordenTecnico = null;
    }

    // REVISIÓN: IP obligatoria y una sola pendiente por sector
    if (cuerpo.accion === "Revision") {
      if (!cuerpo.ip) {
        return res.status(400).json({ mensaje: MENSAJE_IP_REVISION });
      }

      const ips = [
        cuerpo.ip,
        ...(Array.isArray(cuerpo.grupo) ? cuerpo.grupo : []).map((c) => c.ip),
      ];

      const existente = crearIndependiente
        ? null
        : await buscarRevisionDelSector(ips);

      if (existente) {
        return responderSector(res, existente);
      }
    }

    const tarea = await Tarea.create(cuerpo);
     notificarCambio("creada", tarea._id); 
    res.status(201).json(tarea);
  } catch (error) {
    res.status(400).json({
      mensaje: "No se pudo crear la tarea",
      error: error.message,
    });
  }
});

/*
  PEDIR IP (técnico)
  POST /api/tareas/:id/pedir-ip   { autor, nota, mac, antena_mac? }
  nota: respuesta a "¿A qué nodo se debe agregar?" (obligatoria, máx. 50)
  mac: MAC del router (obligatoria). antena_mac: obligatoria si el
  servicio es ANTENA. Quedan en la solicitud y llenan el modal de Soporte.
  Solo tareas de clientes de Instalación o Traslado.
  A todos los de Soporte les sale un modal obligatorio para llenar
  los datos de red del servicio.
*/
const ACCIONES_CON_IP = ["Instalacion", "Traslado"];
const REGEX_MAC = /^([0-9A-F]{2}:){5}[0-9A-F]{2}$/;

router.post("/:id/pedir-ip", async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ mensaje: "El _id de la tarea no es válido" });
    }

    const tarea = await Tarea.findById(id);
    if (!tarea) return res.status(404).json({ mensaje: "tarea no existe" });

    if (!tarea.clienteId) {
      return res.status(400).json({ mensaje: "Solo las tareas de clientes pueden pedir IP" });
    }
    if (!ACCIONES_CON_IP.includes(tarea.accion)) {
      return res.status(400).json({ mensaje: "Solo se pide IP en Instalación y Traslado" });
    }
    if (!["Pendiente", "Pospuesto"].includes(tarea.estado)) {
      return res.status(400).json({ mensaje: "La tarea ya no está abierta" });
    }

    const nota = String(req.body?.nota || "").trim();
    if (!nota) return res.status(400).json({ mensaje: "Escriba a qué nodo se debe agregar" });
    if (nota.length > 50) return res.status(400).json({ mensaje: "La nota puede tener máximo 50 caracteres" });

    // MAC del router siempre; la de la antena si el servicio es ANTENA
    const cliente = await Cliente.findById(tarea.clienteId);
    const servicio = cliente && servicioDeTarea(cliente, tarea.servicioId);
    const esAntena = servicio?.tipo_de_conexion === "ANTENA";
    const mac = String(req.body?.mac || "").trim().toUpperCase();
    const antenaMac = String(req.body?.antena_mac || "").trim().toUpperCase();

    if (!REGEX_MAC.test(mac)) return res.status(400).json({ mensaje: "Escriba una MAC del router válida (12 caracteres, 0-9 y A-F)" });
    if (esAntena && !REGEX_MAC.test(antenaMac)) {
      return res.status(400).json({ mensaje: "Escriba una MAC de la antena válida (12 caracteres, 0-9 y A-F)" });
    }

    tarea.solicitudIp = {
      estado: "Pendiente",
      tecnico: String(req.body?.autor || "Técnico"),
      nota,
      mac,
      antena_mac: esAntena ? antenaMac : "",
      fecha: new Date(),
      resueltaPor: "",
      fechaResuelta: null,
    };
    await tarea.save();

    notificarCambio("pedir-ip", id);

    res.json(await enriquecerTarea(await Tarea.findById(id).populate("tecnico", "nombre perfil")));
  } catch (error) {
    res.status(400).json({ mensaje: "No se pudo pedir la IP", error: error.message });
  }
});

/*
  SOLICITUDES DE IP PENDIENTES (para el modal de Soporte)
  GET /api/tareas/solicitudes-ip
  [{ tareaId, accion, tecnico, nota, mac, antena_mac, fecha, direccionNueva, cliente: { _id, name }, servicio }]
*/
router.get("/solicitudes-ip", async (req, res) => {
  try {
    const tareas = await Tarea.find({
      "solicitudIp.estado": "Pendiente",
      estado: { $in: ["Pendiente", "Pospuesto"] },
    }).sort({ "solicitudIp.fecha": 1 });

    const lista = [];

    for (const tarea of tareas) {
      const cliente = await Cliente.findById(tarea.clienteId);
      const servicio = cliente && servicioDeTarea(cliente, tarea.servicioId);
      if (!servicio) continue;

      lista.push({
        tareaId: tarea._id,
        accion: tarea.accion,
        tecnico: tarea.solicitudIp.tecnico,
        nota: tarea.solicitudIp.nota || "",
        mac: tarea.solicitudIp.mac || "",
        antena_mac: tarea.solicitudIp.antena_mac || "",
        fecha: tarea.solicitudIp.fecha,
        direccionNueva: tarea.direccionNueva || "",
        cliente: { _id: cliente._id, name: cliente.name },
        servicio: servicio.toObject(),
      });
    }

    res.json(lista);
  } catch (error) {
    res.status(500).json({ mensaje: "No se pudieron obtener las solicitudes de IP", error: error.message });
  }
});

/*
  MODIFICAR TAREA
  PUT /api/tareas/:id
*/
router.put("/:id", async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        mensaje: "El _id de la tarea no es válido",
      });
    }

    const tareaActual = await Tarea.findById(id);

    if (!tareaActual) {
      return res.status(404).json({
        mensaje: "tarea no existe",
      });
    }

    const cuerpo = { ...req.body };

    // Instalación cerrada por Soporte: fecha desde la que factura (o hoy)
    const fechaInstalacion = cuerpo.fechaInstalacion || null;
    delete cuerpo.fechaInstalacion;

    if (fechaInstalacion && cuerpo.estado === "Realizado" && tareaActual.accion === "Instalacion") {
      const hoy = hoyColombia();
      const creada = tareaActual.createdAt || tareaActual.solicitud;
      const diaCreada = creada ? new Date(new Date(creada).getTime() - 5 * 3600000).toISOString().slice(0, 10) : hoy;
      const minima = diaCreada < hoy ? diaCreada : hoy;
      const corta = (f) => f.split("-").reverse().join("/");

      if (!/^\d{4}-\d{2}-\d{2}$/.test(fechaInstalacion) || fechaInstalacion > hoy || fechaInstalacion < minima) {
        return res.status(400).json({
          mensaje: `La fecha de instalación debe estar entre el ${corta(minima)} y hoy (${corta(hoy)})`,
        });
      }
    }

    // El creador, el marcado y el llamado no se modifican desde la edición general
    const crearIndependiente = cuerpo.crearIndependiente === true;
    delete cuerpo.crearIndependiente;
    delete cuerpo.creador;
    delete cuerpo.marcado;
    delete cuerpo.llamado;
    delete cuerpo.solicitudIp; // solo con /pedir-ip y el modal de datos de red
    delete cuerpo.red;

    // Tarea de un cliente: estos datos salen de la ficha del cliente.
    // Debe / Valor se cambian con PATCH /:id/cobro.
    if (tareaActual.clienteId) {
      for (const campo of [
        "cliente", "direccion", "zona", "telefono", "telefono2", "ip", "ip2", "plan",
        "instalacion", "debe", "valor", "clienteId", "servicioId", "otroCobro", "direccionNueva",
      ]) {
        delete cuerpo[campo];
      }
    }

        /*
      Tareas Realizadas / Canceladas (o Cerradas antiguas):
      solo se permite cambiar "debe".
    */
    if (!["Pendiente", "Pospuesto"].includes(tareaActual.estado)) {
      const intentaCambiarOtrosCampos = Object.keys(cuerpo).some(
        (campo) => campo !== "debe"
      );

      if (intentaCambiarOtrosCampos) {
        return res.status(400).json({
          mensaje: "No puede modificar información de una tarea Finalizada",
        });
      }
    }

    /*
      ============================================================
      GRUPO: conservar "realizado" del servidor
      Los chulos solo se cambian con PATCH /:id/grupo/:clienteId.
      Si el cliente ya existe (trae _id) se respeta lo que hay en
      la base de datos; si es nuevo se toma lo que envíe (o false).
      ============================================================
    */

    if (Array.isArray(cuerpo.grupo)) {
      const realizadoActual = new Map(
        (tareaActual.grupo || []).map((cliente) => [
          String(cliente._id),
          cliente.realizado === true,
        ])
      );

      cuerpo.grupo = cuerpo.grupo.map((cliente) => {
        const clienteId = cliente._id ? String(cliente._id) : null;

        return {
          ...cliente,
          realizado:
            clienteId && realizadoActual.has(clienteId)
              ? realizadoActual.get(clienteId)
              : cliente.realizado === true,
        };
      });
    }

        // REVISIÓN: solo se valida si cambia la acción o la IP
    const accionFinal = cuerpo.accion ?? tareaActual.accion;

    const cambiaAccion =
      cuerpo.accion !== undefined && cuerpo.accion !== tareaActual.accion;

    const enviaIp = Object.prototype.hasOwnProperty.call(cuerpo, "ip");

    const cambiaIp =
      enviaIp && (cuerpo.ip || null) !== (tareaActual.ip || null);

    if (accionFinal === "Revision" && (cambiaAccion || cambiaIp)) {
      const ipFinal = enviaIp ? cuerpo.ip : tareaActual.ip;

      if (!ipFinal) {
        return res.status(400).json({ mensaje: MENSAJE_IP_REVISION });
      }

      const clientesGrupo = Array.isArray(cuerpo.grupo)
        ? cuerpo.grupo
        : tareaActual.grupo || [];

      const existente = crearIndependiente
        ? null
        : await buscarRevisionDelSector(
            [ipFinal, ...clientesGrupo.map((c) => c.ip)],
            id
          );

      if (existente) {
        return responderSector(res, existente);
      }
    }

    /*
      ============================================================
      CAMBIO DE TÉCNICO
      ============================================================
    */

    const tecnicoAnterior = tareaActual.tecnico
      ? tareaActual.tecnico.toString()
      : null;

    const tecnicoNuevo =
      Object.prototype.hasOwnProperty.call(cuerpo, "tecnico")
        ? cuerpo.tecnico
          ? cuerpo.tecnico.toString()
          : null
        : tecnicoAnterior;

    const cambioTecnico = tecnicoAnterior !== tecnicoNuevo;

    if (cambioTecnico) {
      /*
        ----------------------------------------------------------
        Si se asigna un técnico, verificamos que exista y que
        realmente tenga perfil Tecnico.
        ----------------------------------------------------------
      */

      if (tecnicoNuevo) {
        if (!mongoose.Types.ObjectId.isValid(tecnicoNuevo)) {
          return res.status(400).json({
            mensaje: "El _id del técnico no es válido",
          });
        }

        const tecnico = await Usuario.findById(tecnicoNuevo).select(
          "nombre perfil"
        );

        if (!tecnico) {
          return res.status(404).json({
            mensaje: "El técnico no existe",
          });
        }

        if (tecnico.perfil !== "Tecnico") {
          return res.status(400).json({
            mensaje: "El usuario seleccionado no es un técnico",
          });
        }
      }

      /*
        ----------------------------------------------------------
        Si la tarea ya tenía técnico, la quitamos de su posición
        actual y corremos las posiciones siguientes hacia arriba.
        ----------------------------------------------------------
      */

      if (tecnicoAnterior && tareaActual.ordenTecnico != null) {
        await Tarea.updateMany(
          {
            tecnico: tecnicoAnterior,
            ordenTecnico: {
              $gt: tareaActual.ordenTecnico,
            },
          },
          {
            $inc: {
              ordenTecnico: -1,
            },
          }
        );
      }

      /*
        ----------------------------------------------------------
        Si se asigna un nuevo técnico, la tarea se coloca al final
        de la lista de ese técnico.
        ----------------------------------------------------------
      */

      if (tecnicoNuevo) {
        const ultimaTarea = await Tarea.findOne({
          tecnico: tecnicoNuevo,
          ordenTecnico: {
            $ne: null,
          },
        }).sort({
          ordenTecnico: -1,
        });

        const ultimaPosicion = ultimaTarea?.ordenTecnico ?? 0;

        cuerpo.tecnico = tecnicoNuevo;
        cuerpo.ordenTecnico = ultimaPosicion + 1;
      } else {
        /*
          --------------------------------------------------------
          Si se quita el técnico, la tarea queda sin posición.
          --------------------------------------------------------
        */

        cuerpo.tecnico = null;
        cuerpo.ordenTecnico = null;
      }
    } else {
      /*
        ----------------------------------------------------------
        Si NO cambió el técnico, ignoramos cualquier ordenTecnico
        enviado accidentalmente desde el frontend.

        La posición será modificada posteriormente mediante
        nuestra ruta específica de orden.
        ----------------------------------------------------------
      */

      delete cuerpo.ordenTecnico;
    }

    // Si cambia el técnico o el estado, se reinicia el aviso de "ya llamó"
    if (
      cambioTecnico ||
      (cuerpo.estado !== undefined && cuerpo.estado !== tareaActual.estado)
    ) {
      cuerpo.llamado = false;
    }

    const tarea = await Tarea.findByIdAndUpdate(
      id,
      cuerpo,
      {
        new: true,
        runValidators: true,
      }
    ).populate("tecnico", "nombre perfil");

    // Ajusta el aviso de "ya llamó" de los técnicos involucrados
    await limpiarLlamadoTecnico(tecnicoAnterior);

    if (tecnicoNuevo && tecnicoNuevo !== tecnicoAnterior) {
      await limpiarLlamadoTecnico(tecnicoNuevo);
    }

    notificarCambio("modificada", id);

    // Tarea de un cliente que quedó "Realizado": instala si aplica, nota en el cliente y se elimina
    if (tarea.estado === "Realizado" && tarea.clienteId) {
      // Quién la cerró: Soporte (envía su nombre) o el técnico que la tenía asignada
      let autorCierre = req.body.autor;
      let rol = "Soporte";

      if (!autorCierre) {
        const tecnicoCierre = tareaActual.tecnico
          ? await Usuario.findById(tareaActual.tecnico).select("nombre")
          : null;
        autorCierre = tecnicoCierre?.nombre;
        rol = "Técnico";
      }

      await cerrarTareaRealizada(tarea, autorCierre, rol, { fechaInstalacion });
      return res.json({ eliminada: true, _id: tarea._id });
    }

    res.json(await enriquecerTarea(tarea));
  } catch (error) {
    res.status(400).json({
      mensaje: "No se pudo modificar la tarea",
      error: error.message,
    });
  }
});

/*
  CAMBIAR ORDEN DE UNA TAREA
  PUT /api/tareas/:id/orden
*/
router.put("/:id/orden", async (req, res) => {
  /*
    Cambia la POSICIÓN DE PARADA de una tarea en la ruta de su técnico.
    Las revisiones de la plataforma del mismo sector son una sola parada
    y se mueven juntas. Al final se renumera ordenTecnico 1..n dejando
    cada grupo seguido.
    Body: { ordenTecnico } = número de parada (1 = la primera).
  */
  try {
    const { id } = req.params;
    const { ordenTecnico } = req.body;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ mensaje: "El _id de la tarea no es válido" });
    }

    if (!Number.isInteger(ordenTecnico) || ordenTecnico < 1) {
      return res.status(400).json({ mensaje: "ordenTecnico debe ser un número entero mayor o igual a 1" });
    }

    const tarea = await Tarea.findById(id);
    if (!tarea) return res.status(404).json({ mensaje: "tarea no existe" });
    if (!tarea.tecnico) return res.status(400).json({ mensaje: "La tarea no tiene un técnico asignado" });
    if (tarea.ordenTecnico == null) return res.status(400).json({ mensaje: "La tarea no tiene una posición asignada" });

    const tecnicoId = tarea.tecnico.toString();
    const tareasDelTecnico = await Tarea.find({ tecnico: tecnicoId, ordenTecnico: { $ne: null } }).sort({ ordenTecnico: 1 });
    const paradas = paradasDe(await enriquecerTareas(tareasDelTecnico.map((t) => t.toObject())));

    if (ordenTecnico > paradas.length) {
      return res.status(400).json({ mensaje: `La posición máxima disponible es ${paradas.length}` });
    }

    const indice = paradas.findIndex((p) => p.some((t) => String(t._id) === String(id)));
    if (indice !== ordenTecnico - 1) {
      const [movida] = paradas.splice(indice, 1);
      paradas.splice(ordenTecnico - 1, 0, movida);
    }

    // Renumera 1..n (los grupos quedan seguidos)
    const nuevos = paradas.flat();
    for (let i = 0; i < nuevos.length; i++) {
      if (nuevos[i].ordenTecnico !== i + 1) {
        await Tarea.updateOne({ _id: nuevos[i]._id }, { $set: { ordenTecnico: i + 1 } });
      }
    }

    // Solo la tarea que quedó de número 1 puede conservar el aviso.
    await limpiarLlamadoTecnico(tecnicoId);

    const tareaActualizada = await Tarea.findById(id).populate("tecnico", "nombre perfil");
    notificarCambio("orden", id);
    res.json(tareaActualizada);
  } catch (error) {
    res.status(400).json({
      mensaje: "No se pudo cambiar el orden de la tarea",
      error: error.message,
    });
  }
});

/*
  AGREGAR HISTORIAL
  POST /api/tareas/:id/historial
*/
router.post("/:id/historial", async (req, res) => {
  try {
    const { id } = req.params;
    const { historial, tecnico } = req.body;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        mensaje: "El _id de la tarea no es válido"
      });
    }

if (
      typeof tecnico !== "string" ||
      !tecnico.trim()
    ) {
      return res.status(400).json({
        mensaje: "El nombre del técnico es obligatorio"
      });
    }

    if (
      typeof historial !== "string" ||
      historial.trim().length < 20 ||
      historial.trim().length > 80
    ) {
      return res.status(400).json({
        mensaje: "El historial debe tener entre 20 y 80 caracteres"
      });
    }

    const fecha = new Date();

    const fechaFormateada = fecha.toLocaleString("es-CO", {
      timeZone: "America/Bogota",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false
    });

     const nuevoHistorial = `${fechaFormateada} - Técnico: ${tecnico.trim()} - ${historial.trim()}`;

    const tarea = await Tarea.findByIdAndUpdate(
      id,
      {
        $push: {
          historial: nuevoHistorial
        }
      },
      {
        new: true,
        runValidators: true
      }
    ).populate("tecnico", "nombre perfil");

    if (!tarea) {
      return res.status(404).json({
        mensaje: "tarea no existe"
      });
    }
    notificarCambio("historial", id);
    res.json(tarea);
  } catch (error) {
    res.status(400).json({
      mensaje: "No se pudo agregar el historial",
      error: error.message
    });
  }
});

/*
  ELIMINAR TAREAS POR ESTADO
  DELETE /api/tareas/estado/:estado
*/
router.delete("/estado/:estado", async (req, res) => {
  try {
    const { estado } = req.params;

    const estadosValidos = [
      "Pendiente",
      "Realizado",
      "Cancelado",
      "Pospuesto",
      "Cerrado",
    ];

    if (!estadosValidos.includes(estado)) {
      return res.status(400).json({
        mensaje: "Estado no válido",
        estadosValidos,
      });
    }

    const resultado = await Tarea.deleteMany({
      estado,
    });
    notificarCambio("eliminadas"); 
    res.json({
      mensaje: `Se eliminaron las tareas con estado ${estado}`,
      eliminadas: resultado.deletedCount,
    });
  } catch (error) {
    res.status(500).json({
      mensaje: "No se pudieron eliminar las tareas",
      error: error.message,
    });
  }
});

/*
  COBRO DE UNA TAREA DE CLIENTE (Debe / Valor desde Soporte)
  PATCH /api/tareas/:id/cobro   { valor, autor }
  valor = lo que queda por cobrar. 0 = ya no se cobra (Debe: No).
*/
router.patch("/:id/cobro", async (req, res) => {
  try {
    const { id } = req.params;
    const valor = Number(req.body?.valor ?? 0);
    const autor = req.body?.autor || "Soporte";

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ mensaje: "El _id de la tarea no es válido" });
    }

    if (!Number.isInteger(valor) || valor < 0) {
      return res.status(400).json({ mensaje: "El valor debe ser un número entero, 0 o mayor" });
    }

    const tarea = await Tarea.findById(id);
    if (!tarea) return res.status(404).json({ mensaje: "tarea no existe" });
    if (!tarea.clienteId) {
      return res.status(400).json({ mensaje: "Solo las tareas de clientes tienen cobro" });
    }

    const cliente = await Cliente.findById(tarea.clienteId);
    if (!cliente) return res.status(404).json({ mensaje: "El cliente de la tarea no existe" });

    const resultado = cambiarCobroTarea(cliente, tarea, valor, autor);

    if (resultado.texto) {
      cliente.processes.push(notaProceso(autor, resultado.texto));
      await cliente.save();
      await tarea.save();

      const servicio = servicioDeTarea(cliente, tarea.servicioId);
      await Movimiento.create({
        dia: hoyColombia(),
        fecha: new Date(),
        cliente: cliente._id,
        clienteNombre: cliente.name,
        servicio: servicio?._id ?? null,
        servicioNombre: servicio?.service ?? "",
        core: servicio?.core ?? "",
        autor,
        ...resultado.movimiento,
      });

      notificarCambio("modificada", id);
    }

    res.json(await enriquecerTarea(await Tarea.findById(id).populate("tecnico", "nombre perfil")));
  } catch (error) {
    res.status(400).json({ mensaje: "No se pudo cambiar el cobro de la tarea", error: error.message });
  }
});

/*
  ELIMINAR TAREA
  DELETE /api/tareas/:id
*/
router.delete("/:id", async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        mensaje: "El _id de la tarea no es válido"
      });
    }

    const tarea = await Tarea.findByIdAndDelete(id);

    if (!tarea) {
      return res.status(404).json({
        mensaje: "tarea no existe"
      });
    }

    // Si es de un cliente: su cobro (si no tiene pagos) se quita y queda la nota en Procesos
    if (tarea.clienteId) {
      const cliente = await Cliente.findById(tarea.clienteId);

      if (cliente) {
        const cobroQuitado = quitarCobroDeTarea(cliente, tarea);
        const valorTexto = cobroQuitado ? ` y su cobro de $${cobroQuitado.valor.toLocaleString("es-CO")}` : "";

        cliente.processes.push(notaProceso(req.query.autor, `Tarea ${tarea.accion}${valorTexto} eliminada desde Soporte`));
        await cliente.save();

        if (cobroQuitado) {
          await Movimiento.create({
            dia: hoyColombia(),
            fecha: new Date(),
            tipo: "Otro cobro eliminado",
            cliente: cliente._id,
            clienteNombre: cliente.name,
            servicio: tarea.servicioId,
            valor: cobroQuitado.valor,
            motivo: `${cobroQuitado.concepto} (tarea eliminada desde Soporte)`,
            autor: req.query.autor || "Soporte",
          });
        }
      }
    }

    // Si tenía técnico, se cierran los huecos en su lista
    if (tarea.tecnico && tarea.ordenTecnico != null) {
      await Tarea.updateMany(
        {
          tecnico: tarea.tecnico,
          ordenTecnico: { $gt: tarea.ordenTecnico }
        },
        { $inc: { ordenTecnico: -1 } }
      );
    }

    notificarCambio("eliminada", id);

    res.json({
      mensaje: "Tarea eliminada correctamente",
      tarea
    });
  } catch (error) {
    res.status(500).json({
      mensaje: "No se pudo eliminar la tarea",
      error: error.message
    });
  }
});


/*
  OBTENER TODAS LAS TAREAS
  GET /api/tareas
*/
router.get("/", async (req, res) => {
  try {
    const tareas = await Tarea.aggregate([
      /*
        PRIORIDAD DENTRO DE CADA ZONA

        1. Revision / Cambio equipo / Cambio cable
        2. Instalacion / Traslado / Reconexion
        3. Cableado interno / Repetidor / Retiro equipos / Viabilidad
        4. Realizado
        5. Cancelado
        6. Cerrado
      */
      {
        $addFields: {
          prioridad: {
            $switch: {
              branches: [
                // Grupo 1 — Revision, Cambio equipo, Cambio cable
                {
                  case: {
                    $and: [
                      { $in: ["$estado", ["Pendiente", "Pospuesto"]] },
                      {
                        $in: [
                          "$accion",
                          [
                            "Revision",
                            "Cambio equipo",
                            "Cambio cable"
                          ]
                        ]
                      }
                    ]
                  },
                  then: 1
                },

                // Grupo 2 — Instalacion, Traslado, Reconexion
                {
                  case: {
                    $and: [
                      { $in: ["$estado", ["Pendiente", "Pospuesto"]] },
                      {
                        $in: [
                          "$accion",
                          [
                            "Instalacion",
                            "Traslado",
                            "Reconexion"
                          ]
                        ]
                      }
                    ]
                  },
                  then: 2
                },

                // Grupo 3 — Cableado interno, Repetidor, Retiro equipos, Viabilidad
                {
                  case: {
                    $and: [
                      { $in: ["$estado", ["Pendiente", "Pospuesto"]] },
                      {
                        $in: [
                          "$accion",
                          [
                            "Cableado interno",
                            "Repetidor",
                            "Retiro equipos",
                            "Viabilidad"
                          ]
                        ]
                      }
                    ]
                  },
                  then: 3
                },

                // Grupo 4 — Realizado
                {
                  case: {
                    $eq: ["$estado", "Realizado"]
                  },
                  then: 4
                },

                // Grupo 5 — Cancelado
                {
                  case: {
                    $eq: ["$estado", "Cancelado"]
                  },
                  then: 5
                },

                // Grupo 6 — Cerrado
                {
                  case: {
                    $eq: ["$estado", "Cerrado"]
                  },
                  then: 6
                }
              ],

              default: 7
            }
          }
        }
      },

      /*
        ORDEN DE LAS ZONAS
      */
      {
        $addFields: {
          zonaPrioridad: {
            $switch: {
              branches: [
                { case: { $eq: ["$zona", "Antioquia"] }, then: 1 },
                { case: { $eq: ["$zona", "Paso"] }, then: 2 },
                { case: { $eq: ["$zona", "San Nicolas"] }, then: 3 },
                { case: { $eq: ["$zona", "Filadelfia"] }, then: 4 },
                { case: { $eq: ["$zona", "Tunal"] }, then: 5 },
                { case: { $eq: ["$zona", "San Jeronimo"] }, then: 6 },
                { case: { $eq: ["$zona", "Piñones"] }, then: 7 },
                { case: { $eq: ["$zona", "Llanadas"] }, then: 8 },
                { case: { $eq: ["$zona", "Quebrada Seca"] }, then: 9 },
                { case: { $eq: ["$zona", "Sucre"] }, then: 10 },
                { case: { $eq: ["$zona", "Liborina"] }, then: 11 }
              ],

              default: 99
            }
          }
        }
      },

      /*
        FECHA DE ORDEN

        Para los grupos 1, 2 y 3:
        se ordena por "vence".

        Para Realizado, Cancelado y Cerrado:
        se conserva el orden de creación de las tareas
        mediante "createdAt".
      */
      {
        $addFields: {
          fechaOrden: {
            $cond: [
              { $lte: ["$prioridad", 3] },
              "$vence",
              "$createdAt"
            ]
          }
        }
      },

      /*
        ORDEN FINAL

        1. Zona
        2. Grupo dentro de la zona
        3. Fecha correspondiente al grupo
      */
      {
        $sort: {
          zonaPrioridad: 1,
          zona: 1, // zonas del catálogo de red, en orden alfabético
          prioridad: 1,
          fechaOrden: 1
        }
      },

      /*
        OBTENER INFORMACIÓN DEL TÉCNICO
      */
      {
        $lookup: {
          from: "usuarios",
          localField: "tecnico",
          foreignField: "_id",
          as: "tecnico"
        }
      },

      {
        $unwind: {
          path: "$tecnico",
          preserveNullAndEmptyArrays: true
        }
      },

      /*
        CAMPOS QUE NO NECESITAMOS EN LA RESPUESTA
      */
      {
        $project: {
          prioridad: 0,
          zonaPrioridad: 0,
          fechaOrden: 0,
          "tecnico.clave": 0,
          "tecnico.createdAt": 0,
          "tecnico.updatedAt": 0
        }
      }
    ]);

    res.json(await enriquecerTareas(tareas));
  } catch (error) {
    res.status(500).json({
      mensaje: "No se pudieron obtener las tareas",
      error: error.message
    });
  }
});

/*
  OBTENER TODAS LAS TAREAS DE UN TÉCNICO
  GET /api/tareas/tecnico/:usuarioId
*/
router.get("/tecnico/:usuarioId", async (req, res) => {
  try {
    const { usuarioId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(usuarioId)) {
      return res.status(400).json({
        mensaje: "El _id del usuario no es válido"
      });
    }

    const usuario = await Usuario.findById(usuarioId).select(
      "nombre perfil"
    );

    if (!usuario) {
      return res.status(404).json({
        mensaje: "usuario no existe"
      });
    }

    if (usuario.perfil !== "Tecnico") {
      return res.status(400).json({
        mensaje: "El usuario no es un tecnico"
      });
    }

    const tareas = await Tarea.find({
      tecnico: usuarioId
    })
      .sort({ ordenTecnico: 1 })
      .populate("tecnico", "nombre perfil");

    // Revisiones del mismo sector juntas (una sola parada)
    res.json(agruparPorSector(await enriquecerTareas(tareas.map((t) => t.toObject()))));
  } catch (error) {
    res.status(500).json({
      mensaje: "No se pudieron obtener las tareas del técnico",
      error: error.message
    });
  }
});

/*
  OBTENER SIGUIENTE TAREA DEL TÉCNICO
  GET /api/tareas/tecnico/:usuarioId/siguiente
*/
router.get("/tecnico/:usuarioId/siguiente", async (req, res) => {
  try {
    const { usuarioId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(usuarioId)) {
      return res.status(400).json({
        mensaje: "El _id del usuario no es válido"
      });
    }

    const usuario = await Usuario.findById(usuarioId).select(
      "nombre perfil"
    );

    if (!usuario) {
      return res.status(404).json({
        mensaje: "usuario no existe"
      });
    }

    if (usuario.perfil !== "Tecnico") {
      return res.status(400).json({
        mensaje: "El usuario no es un tecnico"
      });
    }

    // La primera pendiente de la ruta, con las revisiones del mismo sector juntas
    const abiertas = await Tarea.find({
      tecnico: usuarioId,
      estado: { $in: ["Pendiente", "Pospuesto"] }
    })
      .sort({ ordenTecnico: 1 })
      .populate("tecnico", "nombre perfil");

    const ruta = agruparPorSector(await enriquecerTareas(abiertas.map((t) => t.toObject())));
    res.json(ruta.find((t) => t.estado === "Pendiente") || null);
  } catch (error) {
    res.status(500).json({
      mensaje: "No se pudo obtener la siguiente tarea",
      error: error.message
    });
  }
});

/*
  BUSCAR TAREA POR NOMBRE EXACTO
  GET /api/tareas/cliente/:nombre
*/
router.get("/cliente/:nombre", async (req, res) => {
  try {
    const { nombre } = req.params;

    const tarea = await Tarea.findOne({
      cliente: nombre
    }).populate("tecnico", "nombre perfil");

    if (!tarea) {
      return res.status(404).json({
        mensaje: "No existe una tarea con ese nombre"
      });
    }

    res.json(tarea);
  } catch (error) {
    res.status(500).json({
      mensaje: "Error buscando tarea por nombre",
      error: error.message
    });
  }
});

/*
  BUSCAR TAREA POR CLIENTE EN GOOGLE SHEETS
  GET /api/tareas/cliente-excel/:nombre
*/

router.get("/cliente-excel/:nombre", async (req, res) => {
  try {
    const { nombre } = req.params;

    const url =
      "https://docs.google.com/spreadsheets/d/1_TuFeRtd0JJ0MduVBIxxzdCxbSOYrP_t/gviz/tq?tqx=out:csv&sheet=V2";

    const respuesta = await fetch(url);

    if (!respuesta.ok) {
      throw new Error(
        `Google Sheets respondió con estado ${respuesta.status}`,
      );
    }

    const csv = await respuesta.text();

    const filas = parseCSV(csv);

    const filaEncontrada = filas.find((fila) => fila[1] === nombre);

    if (!filaEncontrada) {
      return res.status(404).json({
        mensaje: "No existe ese cliente en Google Sheets",
      });
    }

    res.json({
      encontrado: true,
      cliente: filaEncontrada[1] ?? "",
      direccion: filaEncontrada[33] ?? "",
      telefono: filaEncontrada[21] ?? "",
      ip: filaEncontrada[2] ?? "",
      ip2: filaEncontrada[3] ?? "",
      plan: filaEncontrada[30] ?? "",
    });
  } catch (error) {
    console.error("Error consultando Google Sheets:", error);

    res.status(500).json({
      mensaje: "Error consultando Google Sheets",
      error: error.message,
    });
  }
});

/*
  BUSCAR TAREA POR _id
  GET /api/tareas/:id
*/


router.get("/:id", async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        mensaje: "El _id de la tarea no es válido"
      });
    }

    const tarea = await Tarea.findById(id).populate(
      "tecnico",
      "nombre perfil"
    );

    if (!tarea) {
      return res.status(404).json({
        mensaje: "tarea no existe"
      });
    }

    res.json(await enriquecerTarea(tarea));
  } catch (error) {
    res.status(500).json({
      mensaje: "Error buscando tarea",
      error: error.message
    });
  }
});

/*
  MARCAR / DESMARCAR UN CLIENTE DEL GRUPO
  PATCH /api/tareas/:id/grupo/:clienteId
  body: { "realizado": true | false }
*/
router.patch("/:id/grupo/:clienteId", async (req, res) => {
  try {
    const { id, clienteId } = req.params;
    const { realizado } = req.body;

    if (
      !mongoose.Types.ObjectId.isValid(id) ||
      !mongoose.Types.ObjectId.isValid(clienteId)
    ) {
      return res.status(400).json({
        mensaje: "El _id no es válido"
      });
    }

    if (typeof realizado !== "boolean") {
      return res.status(400).json({
        mensaje: "El campo realizado debe ser true o false"
      });
    }

    const tarea = await Tarea.findOneAndUpdate(
      { _id: id, "grupo._id": clienteId },
      { $set: { "grupo.$.realizado": realizado } },
      { new: true }
    ).populate("tecnico", "nombre perfil");

    if (!tarea) {
      return res.status(404).json({
        mensaje: "La tarea o el cliente del grupo no existe"
      });
    }

    notificarCambio("grupo", id);

    res.json(tarea);
  } catch (error) {
    res.status(400).json({
      mensaje: "No se pudo actualizar el cliente del grupo",
      error: error.message
    });
  }
});

/*
  MARCAR / DESMARCAR UNA TAREA
  PATCH /api/tareas/:id/marcado
  body: { "marcado": true | false }
*/
router.patch("/:id/marcado", async (req, res) => {
  try {
    const { id } = req.params;
    const { marcado } = req.body;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        mensaje: "El _id de la tarea no es válido"
      });
    }

    if (typeof marcado !== "boolean") {
      return res.status(400).json({
        mensaje: "El campo marcado debe ser true o false"
      });
    }

    const tarea = await Tarea.findByIdAndUpdate(
      id,
      { $set: { marcado } },
      { new: true }
    ).populate("tecnico", "nombre perfil");

    if (!tarea) {
      return res.status(404).json({
        mensaje: "tarea no existe"
      });
    }

    notificarCambio("marcado", id);

    res.json(tarea);
  } catch (error) {
    res.status(400).json({
      mensaje: "No se pudo actualizar el marcado",
      error: error.message
    });
  }
});

/*
  EL TÉCNICO YA LLAMÓ AL CLIENTE
  PATCH /api/tareas/:id/llamado
  Se ejecuta cuando el técnico da clic en "Copiar" el teléfono.
*/
router.patch("/:id/llamado", async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        mensaje: "El _id de la tarea no es válido"
      });
    }

    const tareaActual = await Tarea.findById(id).select("tecnico");

    if (!tareaActual) {
      return res.status(404).json({
        mensaje: "tarea no existe"
      });
    }

    // Solo se marca si en este momento es la número 1 del técnico
    const primera = tareaActual.tecnico
      ? await obtenerPrimeraDelTecnico(tareaActual.tecnico)
      : null;

    if (!primera || String(primera._id) !== String(id)) {
      return res.status(409).json({
        mensaje: "Esta tarea ya no es la número 1 del técnico"
      });
    }

    const tarea = await Tarea.findByIdAndUpdate(
      id,
      { $set: { llamado: true } },
      { new: true }
    ).populate("tecnico", "nombre perfil");

    notificarCambio("llamado", id);

    res.json(tarea);
  } catch (error) {
    res.status(400).json({
      mensaje: "No se pudo marcar la llamada",
      error: error.message
    });
  }
});

/*
  NUEVA TAREA SOBRE UN CLIENTE EXISTENTE
  PATCH /api/tareas/:id/nueva
  body: { accion, solicitud, vence }
*/
router.patch("/:id/nueva", async (req, res) => {
  try {
    const { id } = req.params;
    const { accion, solicitud, vence } = req.body;
    const crearIndependiente = req.body.crearIndependiente === true;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        mensaje: "El _id de la tarea no es válido"
      });
    }

    if (!Tarea.schema.path("accion").enumValues.includes(accion)) {
      return res.status(400).json({
        mensaje: "La acción no es válida"
      });
    }

    const fechaSolicitud = new Date(solicitud);
    const fechaVence = new Date(vence);

    if (isNaN(fechaSolicitud) || isNaN(fechaVence)) {
      return res.status(400).json({
        mensaje: "Las fechas no son válidas"
      });
    }

    const tareaActual = await Tarea.findById(id);

    if (!tareaActual) {
      return res.status(404).json({
        mensaje: "tarea no existe"
      });
    }

    if (!["Realizado", "Cancelado"].includes(tareaActual.estado)) {
      return res.status(400).json({
        mensaje: "Solo se puede crear una nueva tarea desde una tarea Realizada o Cancelada"
      });
    }

    // Revisión: se permite crear aunque el cliente no tenga IP.
    // Solo se verifica el sector si hay alguna IP registrada.
    if (accion === "Revision" && !crearIndependiente) {
      const existente = await buscarRevisionDelSector(
        [tareaActual.ip, ...(tareaActual.grupo || []).map((c) => c.ip)],
        id
      );

      if (existente) {
        return responderSector(res, existente);
      }
    }

    const tarea = await Tarea.findByIdAndUpdate(
      id,
      {
        $set: {
          accion,
          estado: "Pendiente",
          solicitud: fechaSolicitud,
          vence: fechaVence,
          tecnico: null,
          ordenTecnico: null,
          llamado: false
        },
        $push: {
          historial: "🔹🔹Nuevo Registro🔹🔹"
        }
      },
      {
        new: true,
        runValidators: true
      }
    ).populate("tecnico", "nombre perfil");

    notificarCambio("nueva", id);

    res.json(tarea);
  } catch (error) {
    res.status(400).json({
      mensaje: "No se pudo crear la nueva tarea",
      error: error.message
    });
  }
});

export default router;