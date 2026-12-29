import { Fragment, useEffect, useMemo, useState } from "react";
import { Navigate } from "react-router-dom";
import MenuSoporte from "./MenuSoporte";
import { Star } from "lucide-react";
import Grupo from "./Grupo";
import FechaInstalacionModal from "./FechaInstalacionModal";
// TEMPORAL (migración por Core): formulario de tareas del Excel. Se quita al pasar el último Core.
import Formulario from "./Formulario";
import useAlerta from "../hooks/useAlerta";
import { agruparPorSector, esRevisionPlataforma, paradasDe, sectorDeIp } from "../utils/sectorRevision";
import "./Soporte.css";

const API_URL = import.meta.env.VITE_API_URL || "http://localhost:3000";

const ESTADOS = ["Pendiente", "Realizado", "Cancelado", "Pospuesto", "Cerrado"];

// Estados en los que la tarea todavía se puede modificar
const ESTADOS_ABIERTOS = ["Pendiente", "Pospuesto"];

// Estados que se pueden elegir en el desplegable (Cerrado ya no se usa)
const ESTADOS_CAMBIABLES = ["Pendiente", "Realizado", "Cancelado", "Pospuesto"];

const ACCIONES = [
  "Instalacion",
  "Traslado",
  "Revision",
  "Reconexion",
  "Retiro equipos",
  "Cableado interno",
  "Repetidor",
  "Viabilidad",
  "Cambio equipo",
  "Cambio cable",
];

const INSTALACIONES = ["Utp", "Fibra óptica", "Radio enlace"];

/* =========================================================
   PALETAS POR ZONA
   ========================================================= */

const PALETAS_ZONA = {
  Antioquia: ["#a8c2f1", "#cfdef5", "#bcd1fa", "#e3eef4", "#95b5e3"],

  Paso: ["#f1a8a8", "#f5cfcf", "#fabcbc", "#f4e3e3", "#e39595"],

  "San Nicolas": ["#c7cecb", "#e3e7e5", "#d5dbd9", "#f0f3f2", "#b8c2be"],

  Filadelfia: ["#f1c1a8", "#f5dfcf", "#fad1bc", "#f4ebe3", "#e3b095"],

  Tunal: ["#a8d8ce", "#cfeae5", "#bce1da", "#e3f4f1", "#95cfc3"],

  "San Jeronimo": ["#cca8f1", "#e3cff5", "#dbbcfa", "#ede3f4", "#be95e3"],

  Piñones: ["#f1eea8", "#f5f0cf", "#faf9bc", "#f4f2e3", "#e3df95"],

  Llanadas: ["#f1eea8", "#f5f0cf", "#faf9bc", "#f4f2e3", "#e3df95"],

  "Quebrada Seca": ["#f1c1a8", "#f5dfcf", "#fad1bc", "#f4ebe3", "#e3b095"],

  Sucre: ["#a8d8ce", "#cfeae5", "#bce1da", "#e3f4f1", "#95cfc3"],

  Liborina: ["#cca8f1", "#e3cff5", "#dbbcfa", "#ede3f4", "#be95e3"],
};

/*
 * Si una tarea tiene una zona que no está configurada,
 * se utiliza una paleta neutra para evitar errores.
 */
const PALETA_DEFAULT = ["#b8c2be", "#c7cecb", "#d5dbd9", "#e3e7e5", "#f0f3f2"];

/* =========================================================
   OBTENER PALETA DE UNA ZONA
   ========================================================= */

// Zonas del catálogo de red sin paleta propia: se les asigna una fija
// según su nombre, para que cada zona conserve siempre el mismo color.
const PALETAS_DISPONIBLES = Object.values(PALETAS_ZONA);

const obtenerPaletaZona = (zona) => {
  if (PALETAS_ZONA[zona]) return PALETAS_ZONA[zona];
  if (!zona) return PALETA_DEFAULT;

  let hash = 0;
  for (const letra of String(zona)) hash = (hash * 31 + letra.charCodeAt(0)) >>> 0;

  return PALETAS_DISPONIBLES[hash % PALETAS_DISPONIBLES.length] || PALETA_DEFAULT;
};

/* =========================================================
   COLOR DEL ESTADO
   5 estados = 5 tonos
   ========================================================= */

const obtenerColorEstado = (zona, estado) => {
  const paleta = obtenerPaletaZona(zona);

  const posicion = ESTADOS.indexOf(estado);

  if (posicion === -1) {
    return paleta[4];
  }

  return paleta[posicion];
};

/* =========================================================
   COLOR DE LA ACCIÓN
   10 acciones = 5 tonos
   Dos acciones por tono
   ========================================================= */

const obtenerColorAccion = (zona, accion) => {
  const paleta = obtenerPaletaZona(zona);

  const posicion = ACCIONES.indexOf(accion);

  if (posicion === -1) {
    return paleta[4];
  }

  const indiceColor = Math.floor(posicion / 2);

  return paleta[indiceColor];
};

/* =========================================================
   COLOR DEL CLIENTE
   Tono 4 de la paleta
   Texto negro
   ========================================================= */

const obtenerEstiloCliente = (zona) => {
  const paleta = obtenerPaletaZona(zona);

  return {
    backgroundColor: paleta[3],
    color: "#000000",
  };
};

/* =========================================================
   COLORES POR TÉCNICO
   Cada técnico recibe un color pastel distinto.
   El primero es el verde que ya usabas.
   ========================================================= */

const PALETA_TECNICOS = [
  { fondo: "#9fd8c8", texto: "#16866d", borde: "#b8e8dc" }, // verde
  { fondo: "#a9c8f0", texto: "#1f5fa8", borde: "#c3d9f5" }, // azul
  { fondo: "#f5e08a", texto: "#8a6a00", borde: "#f7e9a8" }, // amarillo
  { fondo: "#f7bd8a", texto: "#b25a00", borde: "#f9d0ab" }, // naranja
  { fondo: "#f4b0c8", texto: "#a8325f", borde: "#f8c8d9" }, // rosado
  { fondo: "#cfb0ec", texto: "#6a3fa0", borde: "#dcc7f2" }, // morado
  { fondo: "#9adbe8", texto: "#1a7286", borde: "#b5e5ee" }, // turquesa
  { fondo: "#f4a8a0", texto: "#a63a30", borde: "#f7c2bc" }, // coral
  { fondo: "#cfe58f", texto: "#547a0e", borde: "#ddedb0" }, // lima
  { fondo: "#b7c3d6", texto: "#445570", borde: "#ccd5e3" }, // gris azulado
];

const obtenerEstiloTecnico = (tecnicoId, tecnicos) => {
  if (!tecnicoId) return undefined;

  // Se ordenan los _id para que el color de cada técnico no cambie
  // aunque la lista llegue en otro orden. Los técnicos nuevos van al final.
  const ids = tecnicos.map((tecnico) => tecnico._id).sort();
  const posicion = ids.indexOf(tecnicoId);

  if (posicion === -1) return undefined; // usa el verde del CSS

  const color = PALETA_TECNICOS[posicion % PALETA_TECNICOS.length];

  return {
    backgroundColor: color.fondo,
    color: color.texto,
    borderColor: color.borde,
  };
};

function Soporte() {
  const usuario = JSON.parse(sessionStorage.getItem("usuario"));
  const { alerta, confirmar, avisar } = useAlerta();
  // Instalación de un cliente marcada Realizado: se pregunta desde cuándo factura
  const [instalacion, setInstalacion] = useState(null);
  // TEMPORAL: tarea del Excel abierta en el formulario ("nueva" o la tarea a editar)
  const [tareaExcel, setTareaExcel] = useState(null);

  const [tareas, setTareas] = useState([]);
  const [todasLasTareas, setTodasLasTareas] = useState([]);
  const [tecnicos, setTecnicos] = useState([]);
  const [cargando, setCargando] = useState(false);
  const [mensaje, setMensaje] = useState("");
  const [venceEditando, setVenceEditando] = useState({});
  const [busqueda, setBusqueda] = useState("");
  const [actualizandoOrden, setActualizandoOrden] = useState(false);
  const [estadosSeleccionados, setEstadosSeleccionados] = useState({
    Pendiente: true,
    Realizado: false,
    Cancelado: false,
    Pospuesto: true,
    Cerrado: false,
  });
  const [modalGrupo, setModalGrupo] = useState(false);
  const [tareaGrupo, setTareaGrupo] = useState(null);
  const [clienteTooltip, setClienteTooltip] = useState(null);
  const [valorEditando, setValorEditando] = useState({}); // Valor de tareas de cliente: { [id]: texto }
  const [detalleEditando, setDetalleEditando] = useState({}); // Detalle: { [id]: texto }
  // Cierra la sesión tras 5 minutos sin interacción
  if (usuario?.perfil === "Tecnico") return <Navigate to="/tecnico" replace />;
  if (!usuario || usuario.perfil !== "Soporte") {
    return <Navigate to="/" replace />;
  }

  /*
    Paradas de cada técnico: las revisiones del mismo sector son UNA sola
    parada (una sola posición en la lista #). { [tareaId]: { numero, total } }
  */
  const paradaDe = useMemo(() => {
    const porTecnico = {};
    for (const tarea of todasLasTareas) {
      if (tarea.tecnico?._id && tarea.ordenTecnico != null) (porTecnico[tarea.tecnico._id] ||= []).push(tarea);
    }
    const info = {};
    for (const lista of Object.values(porTecnico)) {
      const paradas = paradasDe([...lista].sort((a, b) => a.ordenTecnico - b.ordenTecnico));
      paradas.forEach((parada, i) => {
        for (const tarea of parada) info[tarea._id] = { numero: i + 1, total: paradas.length };
      });
    }
    return info;
  }, [todasLasTareas]);

  const cargarTareas = async (silencioso = false) => {
  try {
    if (!silencioso) {
      setCargando(true);
      setMensaje("");
    }

    const respuesta = await fetch(`${API_URL}/api/tareas`);
    const datos = await respuesta.json();

    if (!respuesta.ok) {
      throw new Error(datos.mensaje || "No se pudieron obtener las tareas");
    }

    setTodasLasTareas(datos);
    setTareas(datos);
  } catch (error) {
    console.error(error);
    if (!silencioso) setMensaje("No fue posible cargar las tareas");
  } finally {
    if (!silencioso) setCargando(false);
  }
};

  const cargarTecnicos = async () => {
    try {
      const respuesta = await fetch(`${API_URL}/api/usuarios/tecnicos`);
      const datos = await respuesta.json();

      if (!respuesta.ok) {
        throw new Error(datos.mensaje || "No se pudieron obtener los técnicos");
      }

      setTecnicos(datos);
    } catch (error) {
      console.error(error);
      setMensaje("No fue posible cargar los técnicos");
    }
  };

  useEffect(() => {
    cargarTareas();
    cargarTecnicos();
  }, []);

  useEffect(() => {
  const eventos = new EventSource(`${API_URL}/api/eventos`);
  let temporizador = null;
  let yaSeConecto = false;

  // Agrupa varios avisos seguidos en una sola recarga
  const recargar = () => {
    clearTimeout(temporizador);
    temporizador = setTimeout(() => cargarTareas(true), 300);
  };

  eventos.addEventListener("tareas", recargar);

  // Si la conexión se cayó y volvió, recarga por si se perdió algún aviso
  eventos.onopen = () => {
    if (yaSeConecto) recargar();
    yaSeConecto = true;
  };

  return () => {
    clearTimeout(temporizador);
    eventos.close();
  };
}, []);

  const tareasFiltradas = useMemo(() => {
    // Con búsqueda: se busca en TODOS los registros, sin importar
    // los estados chuleados. Sin búsqueda: se respeta el filtro.
    if (busqueda.length > 5) {
      const texto = busqueda.toLowerCase();

      return tareas.filter((tarea) =>
        String(tarea.cliente || "")
          .toLowerCase()
          .includes(texto),
      );
    }

    return tareas.filter((tarea) => estadosSeleccionados[tarea.estado]);
  }, [tareas, estadosSeleccionados, busqueda]);

  /*
    Revisiones de clientes de la plataforma del mismo sector (172.21.12.x):
    cada cliente tiene la suya, pero se muestran juntas y se asignan al
    mismo técnico como una sola parada.
  */
  const tareasMostradas = useMemo(() => agruparPorSector(tareasFiltradas), [tareasFiltradas]);

  const gruposSector = useMemo(() => {
    const porSector = {};
    const nodoDe = {}; // nombre del nodo (el mismo para todo el rango de IP)
    for (const tarea of tareasMostradas) {
      const sector = esRevisionPlataforma(tarea) ? sectorDeIp(tarea.ip) : "";
      if (!sector) continue;
      (porSector[sector] ||= []).push(tarea._id);
      nodoDe[sector] ||= tarea.red?.nodo_nap || "";
    }
    const info = {};
    for (const [sector, ids] of Object.entries(porSector)) {
      if (ids.length < 2) continue;
      const nombre = nodoDe[sector] || `${sector}.x`;
      ids.forEach((id, indice) => {
        info[id] = { sector, nombre, indice, total: ids.length, ids };
      });
    }
    return info;
  }, [tareasMostradas]);

      const eliminarTarea = async (tarea) => {
      try {
        const respuesta = await fetch(
          `${API_URL}/api/tareas/${tarea._id}?autor=${encodeURIComponent(usuario.nombre)}`,
          { method: "DELETE" },
        );

        const datos = await respuesta.json();

        if (!respuesta.ok) {
          throw new Error(datos.mensaje || "No se pudo eliminar la tarea");
        }

        const quitar = (actuales) =>
          actuales.filter((item) => item._id !== tarea._id);

        setTareas(quitar);
        setTodasLasTareas(quitar);
      } catch (error) {
        console.error(error);
        setMensaje("No se pudo eliminar la tarea");
      }
      };

    const cambiarEstado = async (tarea, nuevoEstado) => {
    if (nuevoEstado === "Eliminar") {
      await eliminarTarea(tarea);
      return;
    }
    if (nuevoEstado === "Realizado" && tarea.accion === "Instalacion" && tarea.clienteId) {
      setInstalacion(tarea);
      return;
    }
    await enviarEstado(tarea, nuevoEstado);
  };

  // Devuelve el mensaje de error (o null si quedó bien)
  const enviarEstado = async (tarea, nuevoEstado, extra = {}) => {
    try {
      const respuesta = await fetch(`${API_URL}/api/tareas/${tarea._id}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          estado: nuevoEstado,
          tecnico:
            nuevoEstado === "Pendiente" ? tarea.tecnico?._id || null : null,
          autor: usuario.nombre,
          ...extra,
        }),
      });

      const datos = await respuesta.json();

      if (!respuesta.ok) {
        if (extra.fechaInstalacion && datos.mensaje) return datos.mensaje;
        throw new Error(datos.mensaje || "No se pudo modificar el estado");
      }

      // Tarea de un cliente en "Realizado": se cerró en el cliente y se eliminó
      if (datos.eliminada) {
        const quitar = (actuales) => actuales.filter((item) => item._id !== tarea._id);
        setTareas(quitar);
        setTodasLasTareas(quitar);
        return null;
      }

      setTareas((actuales) =>
        actuales.map((item) => (item._id === tarea._id ? datos : item)),
      );
      return null;
    } catch (error) {
      console.error(error);
      setMensaje("No se pudo cambiar el estado");
      return "No se pudo cambiar el estado";
    }
  };

  const cambiarAccion = async (tarea, nuevaAccion) => {
    try {
      const respuesta = await fetch(`${API_URL}/api/tareas/${tarea._id}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          accion: nuevaAccion,
        }),
      });

      const datos = await respuesta.json();

      if (!respuesta.ok) {
        throw new Error(datos.mensaje || "No se pudo modificar la acción");
      }

      setTareas((actuales) =>
        actuales.map((item) => (item._id === tarea._id ? datos : item)),
      );
    } catch (error) {
      console.error(error);
      setMensaje("No se pudo cambiar la acción");
    }
  };

  const cambiarInstalacion = async (tarea, nuevaInstalacion) => {
    try {
      const respuesta = await fetch(`${API_URL}/api/tareas/${tarea._id}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          instalacion: nuevaInstalacion,
        }),
      });

      const datos = await respuesta.json();

      if (!respuesta.ok) {
        throw new Error(datos.mensaje || "No se pudo modificar la instalación");
      }

      setTareas((actuales) =>
        actuales.map((item) => (item._id === tarea._id ? datos : item)),
      );
    } catch (error) {
      console.error(error);
      setMensaje("No se pudo cambiar la instalación");
    }
  };

  // En un grupo de revisiones del mismo sector, el técnico se asigna a todas
  const cambiarTecnicoGrupo = async (tarea, tecnicoId) => {
    const grupo = gruposSector[tarea._id];
    if (!grupo) return cambiarTecnico(tarea, tecnicoId);

    try {
      for (const id of grupo.ids) {
        const respuesta = await fetch(`${API_URL}/api/tareas/${id}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ tecnico: tecnicoId || null }),
        });
        if (!respuesta.ok) throw new Error("No se pudo asignar el técnico");
      }
    } catch (error) {
      console.error(error);
      setMensaje("No se pudo cambiar el técnico de todo el grupo");
    }
    await cargarTareas();
  };

  const cambiarTecnico = async (tarea, tecnicoId) => {
    try {
      const respuesta = await fetch(`${API_URL}/api/tareas/${tarea._id}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          tecnico: tecnicoId || null,
        }),
      });

      const datos = await respuesta.json();

      if (!respuesta.ok) {
        throw new Error(datos.mensaje || "No se pudo asignar el técnico");
      }

      // Actualiza inmediatamente la tarea modificada
      setTareas((actuales) =>
        actuales.map((item) => (item._id === tarea._id ? datos : item)),
      );

      // El backend reorganiza las posiciones del técnico anterior
      // y del nuevo técnico. Recargamos todas las tareas para
      // reflejar esas posiciones inmediatamente en el frontend.
      await cargarTareas();
    } catch (error) {
      console.error(error);
      setMensaje("No se pudo cambiar el técnico");
    }
  };

  const cambiarDebe = async (tarea, nuevoDebe) => {
    try {
      const respuesta = await fetch(`${API_URL}/api/tareas/${tarea._id}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          debe: nuevoDebe,
        }),
      });

      const datos = await respuesta.json();

      if (!respuesta.ok) {
        throw new Error(datos.mensaje || "No se pudo modificar debe");
      }

      setTareas((actuales) =>
        actuales.map((item) => (item._id === tarea._id ? datos : item)),
      );
    } catch (error) {
      console.error(error);
      setMensaje("No se pudo cambiar el campo debe");
    }
  };

  /*
    Debe / Valor de una tarea de cliente = lo que se cobra por esa tarea.
    valor 0 (Debe: No) quita el cobro; un valor nuevo crea o cambia el cobro.
  */

  const cambiarCobro = async (tarea, valor) => {
    try {
      const respuesta = await fetch(`${API_URL}/api/tareas/${tarea._id}/cobro`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ valor, autor: usuario.nombre }),
      });

      const datos = await respuesta.json();

      if (!respuesta.ok) {
        throw new Error(datos.mensaje || "No se pudo cambiar el cobro");
      }

      setTareas((actuales) =>
        actuales.map((item) => (item._id === tarea._id ? datos : item)),
      );
    } catch (error) {
      console.error(error);
      setMensaje(error.message || "No se pudo cambiar el cobro de la tarea");
    } finally {
      setValorEditando((actual) => {
        const copia = { ...actual };
        delete copia[tarea._id];
        return copia;
      });
    }
  };

  // Debe en una tarea de cliente: "No" quita el cobro; "Sí" abre el valor para escribirlo
  const cambiarDebeCliente = (tarea, si) => {
    if (!si) return cambiarCobro(tarea, 0);
    setValorEditando((actual) => ({ ...actual, [tarea._id]: "" }));
  };

  const guardarValor = (tarea) => {
    const texto = valorEditando[tarea._id];
    if (texto === undefined) return;

    const valor = Math.round(Number(texto) || 0);

    if (valor === (tarea.valor || 0)) {
      setValorEditando((actual) => {
        const copia = { ...actual };
        delete copia[tarea._id];
        return copia;
      });
      return;
    }

    cambiarCobro(tarea, valor);
  };

  /* Detalle: se escribe en la misma tabla y se guarda al salir de la casilla */

  const guardarDetalle = async (tarea) => {
    const texto = detalleEditando[tarea._id];
    if (texto === undefined) return;

    const limpiar = () =>
      setDetalleEditando((actual) => {
        const copia = { ...actual };
        delete copia[tarea._id];
        return copia;
      });

    if (texto.trim() === String(tarea.detalle || "").trim()) return limpiar();

    try {
      const respuesta = await fetch(`${API_URL}/api/tareas/${tarea._id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ detalle: texto.trim() }),
      });

      const datos = await respuesta.json();

      if (!respuesta.ok) {
        throw new Error(datos.mensaje || "No se pudo modificar el detalle");
      }

      setTareas((actuales) =>
        actuales.map((item) => (item._id === tarea._id ? datos : item)),
      );
    } catch (error) {
      console.error(error);
      setMensaje(error.message || "No se pudo cambiar el detalle");
    } finally {
      limpiar();
    }
  };

  const cambiarVence = async (tarea, nuevaFecha) => {
    const fechaValidada = validarVence(nuevaFecha);

    if (!fechaValidada) {
      return;
    }

    try {
      const { dia, mes, año, horas, minutos } = fechaValidada;

      const fechaISO = new Date(
        año,
        mes - 1,
        dia,
        horas,
        minutos,
      ).toISOString();

      const respuesta = await fetch(`${API_URL}/api/tareas/${tarea._id}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          vence: fechaISO,
        }),
      });

      const datos = await respuesta.json();

      if (!respuesta.ok) {
        throw new Error(datos.mensaje || "No se pudo modificar la fecha");
      }

      setTareas((actuales) =>
        actuales.map((item) => (item._id === tarea._id ? datos : item)),
      );
    } catch (error) {
      console.error(error);
      setMensaje("No se pudo cambiar la fecha");
    }
  };

  const cambiarTextoVence = (tarea, valor) => {
    const valorFormateado = formatearEntradaVence(valor);

    setVenceEditando((actuales) => ({
      ...actuales,
      [tarea._id]: valorFormateado,
    }));
  };

  const terminarEdicionVence = async (tarea) => {
    const valor = venceEditando[tarea._id];

    if (valor === undefined) {
      return;
    }

    const fechaValidada = validarVence(valor);

    if (!fechaValidada) {
      setVenceEditando((actuales) => {
        const copia = { ...actuales };
        delete copia[tarea._id];
        return copia;
      });

      setMensaje("Fecha no válida");

      setTimeout(() => {
        setMensaje("");
      }, 2000);

      return;
    }

    await cambiarVence(tarea, valor);

    setVenceEditando((actuales) => {
      const copia = { ...actuales };
      delete copia[tarea._id];
      return copia;
    });
  };

  const formatearVence = (fecha) => {
    if (!fecha) return "";

    const fechaObj = new Date(fecha);

    const dia = String(fechaObj.getDate()).padStart(2, "0");
    const mes = String(fechaObj.getMonth() + 1).padStart(2, "0");
    const año = fechaObj.getFullYear();

    const horas = String(fechaObj.getHours()).padStart(2, "0");
    const minutos = String(fechaObj.getMinutes()).padStart(2, "0");

    return `${dia}/${mes}/${año} ${horas}:${minutos}`;
  };

  const formatearEntradaVence = (valor) => {
    const numeros = valor.replace(/\D/g, "").slice(0, 12);

    let resultado = "";

    if (numeros.length > 0) {
      resultado += numeros.slice(0, 2);
    }

    if (numeros.length >= 3) {
      resultado += "/" + numeros.slice(2, 4);
    }

    if (numeros.length >= 5) {
      resultado += "/" + numeros.slice(4, 8);
    }

    if (numeros.length >= 9) {
      resultado += " " + numeros.slice(8, 10);
    }

    if (numeros.length >= 11) {
      resultado += ":" + numeros.slice(10, 12);
    }

    return resultado;
  };

  const validarVence = (valor) => {
    const coincidencia = valor.match(
      /^(\d{2})\/(\d{2})\/(\d{4}) (\d{2}):(\d{2})$/,
    );

    if (!coincidencia) {
      return null;
    }

    const dia = Number(coincidencia[1]);
    const mes = Number(coincidencia[2]);
    const año = Number(coincidencia[3]);
    const horas = Number(coincidencia[4]);
    const minutos = Number(coincidencia[5]);

    if (año !== 2026 && año !== 2027) {
      return null;
    }

    if (mes < 1 || mes > 12) {
      return null;
    }

    if (horas < 0 || horas > 23) {
      return null;
    }

    if (minutos < 0 || minutos > 59) {
      return null;
    }

    const diasDelMes = new Date(año, mes, 0).getDate();

    if (dia < 1 || dia > diasDelMes) {
      return null;
    }

    return {
      dia,
      mes,
      año,
      horas,
      minutos,
    };
  };

  const copiar = async (texto) => {
    if (!texto) return;

    try {
      await navigator.clipboard.writeText(texto);

      setMensaje(`Copiado: ${texto}`);

      setTimeout(() => {
        setMensaje("");
      }, 1500);
    } catch (error) {
      console.error(error);
      setMensaje("No fue posible copiar");
    }
  };

  const formatearFecha = (fecha) => {
    if (!fecha) return "";

    return new Date(fecha).toLocaleString("es-CO", {
      dateStyle: "short",
      timeStyle: "short",
    });
  };

  const cambiarFiltroEstado = (estado) => {
    setEstadosSeleccionados((actuales) => ({
      ...actuales,
      [estado]: !actuales[estado],
    }));
  };

const alternarMarcado = async (tarea) => {
  const nuevoValor = !tarea.marcado;

  const aplicar = (valor) => (actuales) =>
    actuales.map((item) =>
      item._id === tarea._id ? { ...item, marcado: valor } : item,
    );

  // Cambio inmediato en pantalla
  setTareas(aplicar(nuevoValor));

  try {
    const respuesta = await fetch(
      `${API_URL}/api/tareas/${tarea._id}/marcado`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ marcado: nuevoValor }),
      },
    );

    if (!respuesta.ok) {
      throw new Error("No se pudo actualizar el marcado");
    }
  } catch (error) {
    console.error(error);

    // Si falló, vuelve al valor anterior
    setTareas(aplicar(!nuevoValor));
    setMensaje("No se pudo actualizar el marcado");
  }
};
  const abrirGrupo = (tarea) => {
    setTareaGrupo(tarea);
    setModalGrupo(true);
  };

  const formatearSoloFecha = (fecha) => {
    if (!fecha) return "";

    return new Date(fecha).toLocaleDateString("es-CO", {
      dateStyle: "short",
    });
  };

  const venceHoyOAnterior = (fecha) => {
    if (!fecha) return false;

    const fechaVence = new Date(fecha);
    const hoy = new Date();

    fechaVence.setHours(0, 0, 0, 0);
    hoy.setHours(0, 0, 0, 0);

    return fechaVence <= hoy;
  };

  const obtenerPosicionTecnico = (tarea) => {
    if (!tarea.tecnico) return "";

    const tecnicoId =
      typeof tarea.tecnico === "object" ? tarea.tecnico._id : tarea.tecnico;

    const tareasDelTecnico = tareasFiltradas
      .filter((item) => {
        if (!item.tecnico) return false;

        const itemTecnicoId =
          typeof item.tecnico === "object" ? item.tecnico._id : item.tecnico;

        return itemTecnicoId === tecnicoId;
      })
      .sort((a, b) => new Date(a.vence) - new Date(b.vence));

    const posicion = tareasDelTecnico.findIndex(
      (item) => item._id === tarea._id,
    );

    return posicion === -1 ? "" : posicion + 1;
  };

  const guardarGrupo = async (nuevoGrupo) => {
    if (!tareaGrupo) return;

    try {
      const respuesta = await fetch(`${API_URL}/api/tareas/${tareaGrupo._id}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          grupo: nuevoGrupo,
        }),
      });

      const datos = await respuesta.json();

      if (!respuesta.ok) {
        throw new Error(datos.mensaje || "No se pudo actualizar el grupo");
      }

      setTareas((actuales) =>
        actuales.map((item) => (item._id === tareaGrupo._id ? datos : item)),
      );

      setModalGrupo(false);
      setTareaGrupo(null);
    } catch (error) {
      console.error(error);
      setMensaje("No se pudo actualizar el grupo");
    }
  };
  const cambiarOrdenTecnico = async (tareaId, nuevoOrden) => {
    const orden = Number(nuevoOrden);

    if (!Number.isInteger(orden) || orden < 1) {
      return;
    }

    // Si el técnico ya llamó al cliente de su número 1, se pide
    // confirmación antes de sacarlo de esa posición, ya sea moviéndolo
    // a él o poniendo otra tarea delante. Si responde que no, todo
    // queda como estaba.
    const tareaOrden = todasLasTareas.find((item) => item._id === tareaId);

    if (tareaOrden && orden !== paradaDe[tareaId]?.numero) {
      const tecnicoId = tareaOrden.tecnico?._id;

      if (tareaOrden.llamado) {
        const acepta = await confirmar({
          titulo: "Cambiar posición",
          texto: `El técnico ya llamó a ${tareaOrden.cliente}. ¿Desea moverlo a la posición ${orden}?`,
          textoAceptar: "Mover",
        });

        if (!acepta) return;
      } else {
        const tareaLlamada = todasLasTareas.find(
          (item) =>
            item._id !== tareaId &&
            item.llamado &&
            item.tecnico?._id === tecnicoId,
        );

        if (tareaLlamada && orden <= (paradaDe[tareaLlamada._id]?.numero ?? tareaLlamada.ordenTecnico)) {
          const acepta = await confirmar({
            titulo: "Cambiar posición",
            texto: `El técnico ya llamó a ${tareaLlamada.cliente} (su número 1). ¿Desea poner a ${tareaOrden.cliente} en la posición ${orden}?`,
            textoAceptar: "Mover",
          });

          if (!acepta) return;
        }
      }
    }

    try {
      setActualizandoOrden(true);

      const respuesta = await fetch(`${API_URL}/api/tareas/${tareaId}/orden`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          ordenTecnico: orden,
        }),
      });

      const datos = await respuesta.json();

      if (!respuesta.ok) {
        throw new Error(datos.mensaje || "No se pudo cambiar la posición");
      }

      await cargarTareas();
    } catch (error) {
      console.error("Error cambiando orden:", error);
      avisar({
        titulo: "No se pudo cambiar la posición",
        texto: error.message,
      });
    } finally {
      setActualizandoOrden(false);
    }
  };

  const obtenerTextoHistorial = (registro) => {
    if (registro === null || registro === undefined) {
      return "";
    }

    if (typeof registro === "string") {
      return registro;
    }

    if (typeof registro === "object") {
      // Si el registro es un objeto, intentamos mostrar
      // su contenido de una manera legible.
      return (
        registro.detalle ||
        registro.texto ||
        registro.descripcion ||
        JSON.stringify(registro)
      );
    }

    return String(registro);
  };

  const mostrarTooltipCliente = (tarea, evento) => {
    const detalle =
      tarea.detalle !== null &&
      tarea.detalle !== undefined &&
      String(tarea.detalle).trim() !== ""
        ? String(tarea.detalle).trim()
        : "";

    const historial = Array.isArray(tarea.historial)
      ? tarea.historial
          .map(obtenerTextoHistorial)
          .map((texto) => texto.trim())
          .filter(Boolean)
      : [];

    // Si no hay nada que mostrar, no mostramos el globo.
    if (!detalle && historial.length === 0) {
      setClienteTooltip(null);
      return;
    }

    setClienteTooltip({
      tareaId: tarea._id,
      detalle,
      historial,
      x: evento.clientX + 14,
      y: evento.clientY + 14,
    });
  };

  const moverTooltipCliente = (evento) => {
    setClienteTooltip((actual) => {
      if (!actual) return null;

      return {
        ...actual,
        x: evento.clientX + 14,
        y: evento.clientY + 14,
      };
    });
  };

  const ocultarTooltipCliente = () => {
    setClienteTooltip(null);
  };

  return (
    <main className="soporte">
      {/* Las tareas se crean desde la ficha de cada cliente */}
      <MenuSoporte titulo="Tareas" />

      <section className="soporte-controles">
        <div className="filtros-estados">
          {ESTADOS.map((estado) => (
            <label key={estado} className="filtro-estado">
              <input
                type="checkbox"
                checked={estadosSeleccionados[estado]}
                onChange={() => cambiarFiltroEstado(estado)}
              />

              <span>{estado}</span>
            </label>
          ))}
        </div>

        <div className="buscador">
          <input
            type="text"
            value={busqueda}
            onChange={(e) => setBusqueda(e.target.value)}
            placeholder="Buscar por nombre del cliente..."
          />
        </div>

        {/* TEMPORAL: clientes que siguen en el Excel */}
        <button type="button" className="boton-tarea-excel" onClick={() => setTareaExcel("nueva")}>
          Tarea desde el Excel
        </button>
      </section>

      {mensaje && <div className="soporte-mensaje">{mensaje}</div>}

      <section className="tabla-contenedor">
        <table className="tabla-tareas">
          <thead>
            <tr>
              <th>Cliente</th>
              <th>Estado</th>
              <th>Acción</th>
              <th className="columna-posicion">#</th>
              <th>Técnico</th>
              <th>Zona</th>
              <th>Vence</th>
              <th>IP Router</th>
              <th>Dirección</th>
              <th>Teléfono</th>
              <th>Teléfono 2</th>
              <th>IP Antena</th>
              <th>Plan</th>
              <th>Debe</th>
              <th>Valor</th>
              <th>Solicitud</th>
              <th>Instalación</th>
              <th>Detalle</th>
              <th>Autor</th>
            </tr>
          </thead>

          <tbody>
            {tareasMostradas.map((tarea) => {
              const enGrupo = gruposSector[tarea._id];
              // Del segundo cliente del grupo en adelante solo se ve lo propio de cada uno
              const esHijo = Boolean(enGrupo && enGrupo.indice > 0);
              const telefonos = String(tarea.telefono || "")
                .split(",")
                .filter(Boolean);

              const colorEstado = obtenerColorEstado(tarea.zona, tarea.estado);

              const estadoAbierto = ESTADOS_ABIERTOS.includes(tarea.estado);

              const colorAccion = obtenerColorAccion(tarea.zona, tarea.accion);

              const estiloCliente = obtenerEstiloCliente(tarea.zona);

              const estiloTecnico = obtenerEstiloTecnico(tarea.tecnico?._id, tecnicos);

              return (
                <Fragment key={tarea._id}>
                <tr
                  className={
                    enGrupo
                      ? `fila-en-grupo${enGrupo.indice > 0 ? " fila-en-grupo-hijo" : ""}`
                      : undefined
                  }
                >
                  <td className="cliente-celda" style={estiloCliente}>
                    <button
                      type="button"
                      className={`boton-icono boton-marcado-icono ${
                        tarea.marcado ? "si" : "no"
                      }`}
                      onClick={() => alternarMarcado(tarea)}
                      title={tarea.marcado ? "Quitar prioridad" : "Marcar como prioritario"}
                      aria-label={
                        tarea.marcado
                          ? `Quitar prioridad de ${tarea.cliente}`
                          : `Marcar ${tarea.cliente} como prioritario`
                      }
                    >
                      <Star size={16} />
                    </button>

                    {Array.isArray(tarea.grupo) && tarea.grupo.length > 0 ? (
                      <button
                        type="button"
                        className="boton-cliente-grupo cliente-con-tooltip"
                        onClick={() => abrirGrupo(tarea)}
                        onMouseEnter={(e) => mostrarTooltipCliente(tarea, e)}
                        onMouseMove={moverTooltipCliente}
                        onMouseLeave={ocultarTooltipCliente}
                        title="Editar otros clientes"
                      >
                        {tarea.cliente}
                      </button>
                    ) : !tarea.clienteId ? (
                      // TEMPORAL: tarea del Excel → se edita con el formulario
                      <button
                        type="button"
                        className="boton-cliente-grupo cliente-con-tooltip"
                        onClick={() => setTareaExcel(tarea)}
                        onMouseEnter={(e) => mostrarTooltipCliente(tarea, e)}
                        onMouseMove={moverTooltipCliente}
                        onMouseLeave={ocultarTooltipCliente}
                        title="Editar tarea del Excel"
                      >
                        {tarea.cliente}
                      </button>
                    ) : (
                      <span
                        className="cliente-con-tooltip"
                        onMouseEnter={(e) => mostrarTooltipCliente(tarea, e)}
                        onMouseMove={moverTooltipCliente}
                        onMouseLeave={ocultarTooltipCliente}
                      >
                        {tarea.cliente}
                      </span>
                    )}
                    {!tarea.clienteId && <span className="etiqueta-excel">Excel</span>}
                    {enGrupo?.indice === 0 && (
                      <span className="etiqueta-grupo" title="Revisiones del mismo nodo: una sola parada para el técnico">
                        +{enGrupo.total - 1} en {enGrupo.nombre}
                      </span>
                    )}
                  </td>

                  <td>
                    <select
                        className="boton-estado"
                        style={{
                          backgroundColor: colorEstado,
                          color: "#000000",
                        }}
                        value={tarea.estado}
                        onChange={(e) => cambiarEstado(tarea, e.target.value)}
                      >
                        {(estadoAbierto ? ESTADOS_CAMBIABLES : [tarea.estado]).map((estado) => (
                          <option key={estado} value={estado}>
                            {estado}
                          </option>
                        ))}

                        <option value="Eliminar">Eliminar</option>
                      </select>
                  </td>

                  <td>
                    {esHijo ? null : (
                    <select
                      className="boton-accion"
                      style={{
                        backgroundColor: colorAccion,
                        color: "#000000",
                      }}
                      value={tarea.accion}
                      onChange={(e) => cambiarAccion(tarea, e.target.value)}
                      disabled={
                        !estadoAbierto ||
                        (Array.isArray(tarea.grupo) && tarea.grupo.length > 0)
                      }
                    >
                      {ACCIONES.map((accion) => (
                        <option key={accion} value={accion}>
                          {accion}
                        </option>
                      ))}
                    </select>
                    )}
                  </td>

                  <td className="soporte-orden">
                    {enGrupo && enGrupo.indice > 0 ? null : tarea.tecnico?._id && paradaDe[tarea._id] ? (
                      <select
                        value={paradaDe[tarea._id].numero}
                        onChange={(e) =>
                          cambiarOrdenTecnico(tarea._id, e.target.value)
                        }
                        disabled={actualizandoOrden}
                        className={`soporte-orden-select ${
                          tarea.llamado ? "llamado" : ""
                        }`}
                        title={
                          tarea.llamado
                            ? "El técnico ya llamó a este cliente"
                            : undefined
                        }
                      >
                        {Array.from(
                          { length: paradaDe[tarea._id].total },
                          (_, indice) => indice + 1,
                        ).map((numero) => (
                          <option key={numero} value={numero}>
                            {numero}
                          </option>
                        ))}
                      </select>
                    ) : null}
                  </td>

                  <td>
                    {enGrupo && enGrupo.indice > 0 ? null : (
                    <select
                      className={`boton-tecnico ${
                        tarea.tecnico ? "asignado" : "sin-asignar"
                      }`}
                      style={estiloTecnico}
                      value={tarea.tecnico?._id || ""}
                      onChange={(e) => cambiarTecnicoGrupo(tarea, e.target.value)}
                      disabled={tarea.estado !== "Pendiente"}
                    >
                      <option value="">Sin asignar</option>

                      {tecnicos.map((tecnico) => (
                        <option key={tecnico._id} value={tecnico._id}>
                          {tecnico.nombre}
                        </option>
                      ))}
                    </select>
                    )}
                  </td>

                  <td>{esHijo ? "" : tarea.zona}</td>

                  <td>
                    <span
                      className={
                        venceHoyOAnterior(tarea.vence) ? "vence-vencido" : ""
                      }
                    >
                      {formatearSoloFecha(tarea.vence)}
                    </span>
                  </td>

                  <td>
                    <button
                      type="button"
                      className={tarea.ip ? "boton-ip" : "boton-ip vacio"}
                      onClick={() => copiar(tarea.ip)}
                      disabled={!tarea.ip}
                    >
                      {tarea.ip || ""}
                    </button>
                  </td>

                  <td>{tarea.direccion}</td>

                  <td>
                    <button
                      type="button"
                      className="boton-tel"
                      onClick={() => copiar(tarea.telefono)}
                    >
                      {tarea.telefono || ""}
                    </button>
                  </td>

                  <td>
                    <button
                      type="button"
                      className={
                        tarea.telefono2 ? "boton-tel" : "boton-tel-vacio"
                      }
                      onClick={() => copiar(tarea.telefono2)}
                    >
                      {tarea.telefono2 || ""}
                    </button>
                  </td>

                  <td>
                    <button
                      type="button"
                      className={tarea.ip2 ? "boton-ip2" : "boton-ip2 vacio"}
                      onClick={() => copiar(tarea.ip2)}
                      disabled={!tarea.ip2}
                    >
                      {tarea.ip2 || ""}
                    </button>
                  </td>

                  <td>{tarea.plan}</td>

                  <td>
                    {tarea.clienteId ? (
                      <select
                        className={`boton-debe ${tarea.debe || valorEditando[tarea._id] !== undefined ? "si" : "no"}`}
                        value={tarea.debe || valorEditando[tarea._id] !== undefined ? "Si" : "No"}
                        onChange={(e) => cambiarDebeCliente(tarea, e.target.value === "Si")}
                        disabled={!estadoAbierto}
                        title="Lo que se cobra por esta tarea. No = se quita el cobro."
                      >
                        <option value="No">No</option>
                        <option value="Si">Sí</option>
                      </select>
                    ) : (
                      <select
                        className={`boton-debe ${tarea.debe ? "si" : "no"}`}
                        value={tarea.debe ? "Si" : "No"}
                        onChange={(e) =>
                          cambiarDebe(tarea, e.target.value === "Si")
                        }
                        disabled={Array.isArray(tarea.grupo) && tarea.grupo.length > 0}
                      >
                        <option value="No">No</option>
                        <option value="Si">Sí</option>
                      </select>
                    )}
                  </td>

                  <td>
                    {tarea.clienteId && estadoAbierto ? (
                      <input
                        type="number"
                        min="0"
                        step="1"
                        className="valor-tarea"
                        placeholder="$ 0"
                        value={valorEditando[tarea._id] ?? (tarea.valor ? String(tarea.valor) : "")}
                        autoFocus={valorEditando[tarea._id] === ""}
                        onChange={(e) =>
                          setValorEditando((actual) => ({ ...actual, [tarea._id]: e.target.value }))
                        }
                        onBlur={() => guardarValor(tarea)}
                        onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
                        title="Lo que se cobra por esta tarea. 0 = no se cobra."
                      />
                    ) : (
                      tarea.valor ? `$ ${Number(tarea.valor).toLocaleString("es-CO")}` : ""
                    )}
                  </td>

                  <td>{formatearSoloFecha(tarea.solicitud)}</td>

                  <td>
                    <select
                      className={`boton-instalacion ${
                        tarea.instalacion === "Fibra óptica"
                          ? "instalacion-fibra"
                          : ""
                      }`}
                      value={tarea.instalacion}
                      disabled={!estadoAbierto || Boolean(tarea.clienteId)}
                      title={tarea.clienteId ? "Se toma del tipo de conexión del cliente" : undefined}
                      onChange={(e) =>
                        cambiarInstalacion(tarea, e.target.value)
                      }
                    >
                      {INSTALACIONES.map((instalacion) => (
                        <option key={instalacion} value={instalacion}>
                          {instalacion}
                        </option>
                      ))}
                    </select>
                  </td>

                  <td>
                    {estadoAbierto ? (
                      <input
                        className="detalle-tarea"
                        value={detalleEditando[tarea._id] ?? tarea.detalle ?? ""}
                        onChange={(e) =>
                          setDetalleEditando((actual) => ({ ...actual, [tarea._id]: e.target.value }))
                        }
                        onBlur={() => guardarDetalle(tarea)}
                        onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
                        placeholder="Detalle..."
                      />
                    ) : (
                      tarea.detalle
                    )}
                  </td>

                  <td>{tarea.creador || ""}</td>
                </tr>
                </Fragment>
              );
            })}

            {clienteTooltip && (
              <div
                className="cliente-tooltip"
                style={{
                  left: `${clienteTooltip.x}px`,
                  top: `${clienteTooltip.y}px`,
                }}
              >
                {clienteTooltip.detalle && (
                  <div className="cliente-tooltip-detalle">
                    {clienteTooltip.detalle}
                  </div>
                )}

                {clienteTooltip.historial.map((registro, indice) => (
                  <div
                    key={`${clienteTooltip.tareaId}-historial-${indice}`}
                    className="cliente-tooltip-historial"
                  >
                    {registro}
                  </div>
                ))}
              </div>
            )}

            {tareasFiltradas.length === 0 && (
              <tr>
                <td colSpan="19" className="sin-resultados">
                  No hay tareas para mostrar
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </section>

      {modalGrupo && (
  <div className="modal">
    <div className="modal-contenido">
      <Grupo
        grupo={tareaGrupo?.grupo ?? []}
        tareaId={tareaGrupo?._id}
        onGuardarGrupo={guardarGrupo}
        onDescartar={() => {
          setModalGrupo(false);
          setTareaGrupo(null);
        }}
      />
    </div>
  </div>
)}

      {alerta}
      {/* TEMPORAL: formulario de tareas del Excel */}
      {tareaExcel && (
        <div className="modal">
          <div className="modal-contenido">
            <Formulario
              tarea={tareaExcel === "nueva" ? null : tareaExcel}
              tecnicos={tecnicos}
              onCerrar={() => setTareaExcel(null)}
              onGuardado={() => {
                setTareaExcel(null);
                cargarTareas(true);
              }}
            />
          </div>
        </div>
      )}
      {instalacion && (
        <FechaInstalacionModal
          tarea={instalacion}
          onCerrar={() => setInstalacion(null)}
          onConfirmar={async (fecha) => {
            const mensaje = await enviarEstado(instalacion, "Realizado", fecha ? { fechaInstalacion: fecha } : {});
            if (!mensaje) setInstalacion(null);
            return mensaje;
          }}
        />
      )}
    </main>
  );
}

export default Soporte;
