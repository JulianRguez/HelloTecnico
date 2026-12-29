import { useCallback, useEffect, useRef, useState } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import {
  LogOut,
  UserRound,
  Wrench,
  MapPin,
  Phone,
  Wifi,
  FileText,
  CircleDollarSign,
  Check,
  Minus,
} from "lucide-react";

import Finalizar from "./Finalizar";
import { esRevisionPlataforma, sectorDeIp } from "../utils/sectorRevision";
import {
  cerrarSesionTecnico,
  encolarFinalizacion,
  guardarRuta,
  leerRuta,
  pendientes,
  sesionTecnico,
  sinFinalizadas,
  sincronizar,
} from "../utils/rutaTecnico";
import "./Tecnico.css";

const API_URL = import.meta.env.VITE_API_URL || "http://localhost:3000";

// Hora corta: 12:09 pm
const hora = (fecha) => {
  if (!fecha) return "";
  const d = new Date(fecha);
  const h = d.getHours();
  return `${h % 12 || 12}:${String(d.getMinutes()).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`;
};

// MAC: 00:00:00:00:00:00 mientras se escribe
const formatearMac = (valor) =>
  (valor.toUpperCase().replace(/[^0-9A-F]/g, "").slice(0, 12).match(/.{1,2}/g) || []).join(":");
const MAC_VALIDA = /^([0-9A-F]{2}:){5}[0-9A-F]{2}$/;

// Sin avisos del servidor durante este tiempo = sin conexión
const ESPERA_LATIDO = 40000;

function Tecnico() {
  const navigate = useNavigate();

  // La sesión del técnico queda en el celular aunque cierre el navegador
  const usuario = JSON.parse(sessionStorage.getItem("usuario")) || sesionTecnico();

  const [tareaSiguiente, setTareaSiguiente] = useState(null);
  const [tareas, setTareas] = useState([]);
  const [modalFinalizar, setModalFinalizar] = useState(false);
  const [mensaje, setMensaje] = useState("");
  const [conectado, setConectado] = useState(true);
  const [horaRuta, setHoraRuta] = useState(null); // cuándo se cargó la ruta que se ve
  const [porEnviar, setPorEnviar] = useState(0); // finalizadas sin conexión

  const usuarioId = usuario?._id;

  // Mientras está abierto "Finalizar" no se cambia la tarea de debajo
  const finalizarAbierto = useRef(false);
  const recargarAlCerrar = useRef(false);

  /* Muestra una ruta: [tarea #1, ...siguientes] sin las ya finalizadas */
  const mostrarRuta = useCallback(
    (lista) => {
      const visibles = sinFinalizadas(lista, usuarioId);
      setTareaSiguiente(visibles[0] || null);
      setTareas(visibles.slice(1));
      setPorEnviar(pendientes(usuarioId).length);
    },
    [usuarioId],
  );

  /* Sin conexión: se trabaja con la última ruta guardada */
  const usarRutaGuardada = useCallback(() => {
    setConectado(false);
    const guardada = leerRuta(usuarioId);
    if (guardada) {
      mostrarRuta(guardada.lista);
      setHoraRuta(guardada.fecha);
    }
  }, [usuarioId, mostrarRuta]);

  const cargarTareas = useCallback(async () => {
    if (!usuarioId) return;

    if (finalizarAbierto.current) {
      recargarAlCerrar.current = true;
      return;
    }

    try {
      // Primero se envían las tareas finalizadas sin conexión
      if (pendientes(usuarioId).length > 0) {
        const envio = await sincronizar(usuarioId);
        if (envio.rechazadas.length) setMensaje(envio.rechazadas.join(" · "));
        if (envio.sinConexion) {
          usarRutaGuardada();
          return;
        }
      }

      // Siguiente tarea
      const respuestaSiguiente = await fetch(`${API_URL}/api/tareas/tecnico/${usuarioId}/siguiente`);
      const datosSiguiente = await respuestaSiguiente.json();

      if (!respuestaSiguiente.ok) {
        throw new Error(datosSiguiente.mensaje || "No se pudo obtener la siguiente tarea");
      }

      // Todas las tareas del técnico
      const respuestaTareas = await fetch(`${API_URL}/api/tareas/tecnico/${usuarioId}`);
      const datosTareas = await respuestaTareas.json();

      if (!respuestaTareas.ok) {
        throw new Error(datosTareas.mensaje || "No se pudieron obtener las tareas");
      }

      // Las demás tareas pendientes o pospuestas
      const otrasTareas = datosTareas.filter(
        (tarea) => tarea._id !== datosSiguiente?._id && ["Pendiente", "Pospuesto"].includes(tarea.estado),
      );

      const lista = [datosSiguiente, ...otrasTareas].filter(Boolean);
      guardarRuta(usuarioId, lista);
      mostrarRuta(lista);
      setHoraRuta(new Date().toISOString());
      setConectado(true);
    } catch (error) {
      console.error(error);
      if (error instanceof TypeError) {
        // fetch sin red
        usarRutaGuardada();
      } else {
        setMensaje(error.message || "No se pudieron cargar las tareas");
      }
    }
  }, [usuarioId, mostrarRuta, usarRutaGuardada]);

  // Al abrir: primero la ruta guardada (se ve de inmediato), luego la del servidor
  useEffect(() => {
    if (!usuarioId) return;
    const guardada = leerRuta(usuarioId);
    if (guardada) {
      mostrarRuta(guardada.lista);
      setHoraRuta(guardada.fecha);
    }
    cargarTareas();
  }, [usuarioId, mostrarRuta, cargarTareas]);

  /*
    Escuchador: se actualiza solo cuando cambia algo de las tareas
    (otra tarea pasa a #1, le asignan una, Soporte responde la IP...).
    El servidor manda un latido cada 25 s: si no llega nada en 40 s
    se considera sin conexión y se reintenta.
  */
  useEffect(() => {
    if (!usuarioId) return undefined;

    let eventos = null;
    let ultimoAviso = Date.now();
    let espera = null;

    const recargarPronto = () => {
      clearTimeout(espera);
      espera = setTimeout(cargarTareas, 400);
    };

    const conectar = () => {
      eventos?.close();
      eventos = new EventSource(`${API_URL}/api/eventos`);
      ultimoAviso = Date.now();

      eventos.onopen = () => {
        ultimoAviso = Date.now();
        cargarTareas(); // al volver la conexión: envía lo pendiente y actualiza la ruta
      };
      eventos.addEventListener("latido", () => {
        ultimoAviso = Date.now();
        setConectado(true);
      });
      eventos.addEventListener("tareas", () => {
        ultimoAviso = Date.now();
        recargarPronto();
      });
      eventos.onerror = () => setConectado(false);
    };

    conectar();

    const vigilar = setInterval(() => {
      if (Date.now() - ultimoAviso > ESPERA_LATIDO) {
        setConectado(false);
        conectar();
      }
    }, 10000);

    const alVolverInternet = () => conectar();
    const alPerderInternet = () => setConectado(false);
    window.addEventListener("online", alVolverInternet);
    window.addEventListener("offline", alPerderInternet);

    return () => {
      clearInterval(vigilar);
      clearTimeout(espera);
      window.removeEventListener("online", alVolverInternet);
      window.removeEventListener("offline", alPerderInternet);
      eventos?.close();
    };
  }, [usuarioId, cargarTareas]);

  const salir = () => {
    cerrarSesionTecnico();
    sessionStorage.removeItem("usuario");
    navigate("/");
  };

  /*
    Pedir IP: solo en la tarea #1, de un cliente, y que no sea
    Viabilidad ni Retiro de equipos. A Soporte le sale un modal
    para llenar los datos de red del servicio.
  */
  // Pedir IP solo en Instalación y Traslado de clientes de la plataforma
  const puedePedirIp = (tarea) => Boolean(tarea?.clienteId) && ["Instalacion", "Traslado"].includes(tarea.accion);

  // Antes de pedir la IP: MAC del router (y de la antena si es ANTENA)
  // y "¿A qué nodo se debe agregar?" (máx. 50 caracteres)
  const [notaIp, setNotaIp] = useState("");
  const [macIp, setMacIp] = useState({ mac: "", antena_mac: "" });

  // Si ya pidió IP en esta tarea, las MAC vienen escritas con las últimas que envió
  const idTareaIp = tareaSiguiente?._id;
  const macsEnviadas = `${tareaSiguiente?.solicitudIp?.mac || ""}|${tareaSiguiente?.solicitudIp?.antena_mac || ""}`;
  useEffect(() => {
    const [mac, antena_mac] = macsEnviadas.split("|");
    setMacIp({ mac, antena_mac });
  }, [idTareaIp, macsEnviadas]);

  const esAntenaIp = tareaSiguiente?.red?.tipo_de_conexion === "ANTENA";
  const macCompleta = (texto) => MAC_VALIDA.test(texto);
  const ipListo =
    Boolean(notaIp.trim()) && macCompleta(macIp.mac) && (!esAntenaIp || macCompleta(macIp.antena_mac));

  const cambiarMacIp = (e) => {
    const { name, value } = e.target;
    setMacIp((actual) => ({ ...actual, [name]: formatearMac(value) }));
  };

  const pedirIp = async (e) => {
    e.preventDefault();
    if (!ipListo) {
      setMensaje("Escriba una MAC válida (12 caracteres, 0-9 y A-F) y la nota");
      return;
    }

    try {
      setMensaje("");
      const respuesta = await fetch(`${API_URL}/api/tareas/${tareaSiguiente._id}/pedir-ip`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          autor: usuario?.nombre || "Técnico",
          nota: notaIp.trim(),
          mac: macIp.mac,
          antena_mac: esAntenaIp ? macIp.antena_mac : "",
        }),
      });
      const datos = await respuesta.json();
      if (!respuesta.ok) throw new Error(datos.mensaje || "No se pudo pedir la IP");
      setConectado(true);
      setTareaSiguiente((actual) => ({ ...actual, solicitudIp: datos.solicitudIp }));
      setNotaIp("");
    } catch (error) {
      if (error instanceof TypeError) {
        setConectado(false);
        setMensaje("Sin conexión: conéctese a internet para pedir la IP");
      } else {
        setMensaje(error.message);
      }
    }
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

  /*
    Copia un teléfono y avisa al administrador que el técnico
    ya llamó al cliente de la tarea actual (número 1).
  */
  const copiarTelefono = async (texto) => {
    await copiar(texto);

    if (!texto || !tareaSiguiente?._id) return;

    try {
      const respuesta = await fetch(
        `${API_URL}/api/tareas/${tareaSiguiente._id}/llamado`,
        { method: "PATCH" },
      );

      if (respuesta.ok) {
        setTareaSiguiente((actual) =>
          actual ? { ...actual, llamado: true } : actual,
        );
      }
    } catch (error) {
      console.error("No se pudo registrar la llamada:", error);
    }
  };

  const alternarRealizado = async (cliente) => {
  if (!tareaSiguiente?._id || !cliente._id) return;

  try {
    const respuesta = await fetch(
      `${API_URL}/api/tareas/${tareaSiguiente._id}/grupo/${cliente._id}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ realizado: !cliente.realizado }),
      },
    );

    const datos = await respuesta.json();

    if (!respuesta.ok) {
      throw new Error(datos.mensaje || "No se pudo actualizar el cliente");
    }

    setTareaSiguiente((actual) =>
      actual ? { ...actual, grupo: datos.grupo } : actual,
    );
  } catch (error) {
    console.error(error);
    setMensaje(error.message || "No se pudo actualizar el cliente");

    setTimeout(() => {
      setMensaje("");
    }, 2000);
  }
};

  /*
    Un cliente de la parada quedó listo: se confirma, sale de la lista y
    se le quita la revisión pendiente (se envía como Realizado, también
    sin conexión).
  */
  const realizadoCliente = async (t) => {
    if (!window.confirm(`¿Marcar como realizada la revisión de ${t.cliente}?`)) return;

    encolarFinalizacion(usuarioId, {
      tareaId: t._id,
      estado: "Realizado",
      nota: "Revisión realizada en la parada del nodo", // el historial pide 20 a 80 caracteres
      cliente: t.cliente,
      tecnicoNombre: t.tecnico?.nombre || usuario?.nombre || "Técnico no identificado",
    });

    mostrarRuta([tareaSiguiente, ...tareas]);
    await cargarTareas();
  };

  const abrirFinalizar = () => {
    finalizarAbierto.current = true;
    setModalFinalizar(true);
  };

  const cerrarFinalizar = () => {
    finalizarAbierto.current = false;
    setModalFinalizar(false);
    if (recargarAlCerrar.current) {
      recargarAlCerrar.current = false;
      cargarTareas();
    }
  };

  /*
    Terminar la tarea #1: queda guardada en el celular, pasa de una vez
    a la siguiente tarea de la ruta y se envía al servidor (ahora o
    cuando vuelva la conexión).
  */
  const terminarTarea = async ({ estado, nota }) => {
    const tarea = tareaSiguiente;

    // En una parada de varios clientes, "Finalizar" aplica a todos los que quedan
    for (const t of parada || [tarea]) {
      encolarFinalizacion(usuarioId, {
        tareaId: t._id,
        estado,
        nota,
        cliente: t.cliente,
        tecnicoNombre: t.tecnico?.nombre || usuario?.nombre || "Técnico no identificado",
      });
    }

    finalizarAbierto.current = false;
    recargarAlCerrar.current = false;
    setModalFinalizar(false);

    // Siguiente tarea de la ruta guardada, sin esperar al servidor
    mostrarRuta([tarea, ...tareas]);

    await cargarTareas();
  };

  const obtenerClaseGrupo = (accion) => {
    if (["Revision", "Cambio equipo", "Cambio cable"].includes(accion)) {
      return "grupo-revision";
    }

    if (["Instalacion", "Traslado", "Reconexion"].includes(accion)) {
      return "grupo-principal";
    }

    return "grupo-otros";
  };
  const esRevisionConGrupo =
    tareaSiguiente?.accion === "Revision" &&
    Array.isArray(tareaSiguiente?.grupo) &&
    tareaSiguiente.grupo.length > 0;
  // Revisiones de la plataforma del mismo sector: una sola parada.
  // Cada cliente se finaliza por separado; los demás se ven debajo.
  const sectorParada = esRevisionPlataforma(tareaSiguiente) ? sectorDeIp(tareaSiguiente.ip) : "";
  const companerosSector = sectorParada
    ? tareas.filter((t) => esRevisionPlataforma(t) && sectorDeIp(t.ip) === sectorParada)
    : [];
  const proximas = tareas.filter((t) => !companerosSector.includes(t));
  // Parada con varios clientes: se muestran en lista, cada uno con "Realizado"
  const parada = companerosSector.length > 0 ? [tareaSiguiente, ...companerosSector] : null;
  // Nombre del nodo (todos los del rango de IP están en el mismo nodo)
  const nombreParada =
    [tareaSiguiente, ...companerosSector].map((t) => t?.red?.nodo_nap).find(Boolean) || `${sectorParada}.x`;

  // Solo técnicos: Soporte va a su pantalla, sin sesión al inicio
  if (!usuario) return <Navigate to="/" replace />;
  if (usuario.perfil && usuario.perfil !== "Tecnico") return <Navigate to="/clientes" replace />;

  return (
    <div className="tecnico">
      <div className="tecnico-encabezado">
        <h1>
          <UserRound size={22} />
          {usuario?.nombre}
        </h1>

        <button type="button" className="tecnico-actualizar" onClick={salir} title="Salir">
          <LogOut size={20} />
        </button>
      </div>

      {mensaje && <div className="tecnico-mensaje">{mensaje}</div>}

      {tareaSiguiente ? (
        <>
          <div className="tecnico-tarea">
            {parada ? (
              <>
                <div className="tecnico-fila tecnico-cliente">Revisión en {nombreParada}</div>
                <div className="tecnico-parada-sector">{parada.length} clientes sin servicio</div>

                {parada.map((t) => (
                  <div className="tecnico-cliente-grupo" key={t._id}>
                    <div className="tecnico-grupo-info">
                      <span className="tecnico-grupo-nombre">{t.cliente}:</span>
                      {t.ip && (
                        <>
                          <span className="tecnico-grupo-etiqueta"> IP: </span>
                          <button type="button" className="tecnico-grupo-dato" onClick={() => copiar(t.ip)}>
                            {t.ip}
                          </button>
                        </>
                      )}
                      {t.telefono && (
                        <>
                          <span className="tecnico-grupo-etiqueta"> Telefono: </span>
                          <button type="button" className="tecnico-grupo-dato" onClick={() => copiarTelefono(t.telefono)}>
                            {t.telefono}
                          </button>
                        </>
                      )}
                      {t.detalle && <span className="tecnico-grupo-etiqueta"> · {t.detalle}</span>}
                    </div>

                    <button
                      type="button"
                      className="tecnico-grupo-estado no"
                      onClick={() => realizadoCliente(t)}
                      title="Marcar como realizado"
                      aria-label={`Marcar como realizada la revisión de ${t.cliente}`}
                    >
                      <Check size={22} strokeWidth={3} />
                    </button>
                  </div>
                ))}
              </>
            ) : esRevisionConGrupo ? (
              <>
                {/* TÍTULO DE LA REVISIÓN */}
                <div className="tecnico-fila tecnico-cliente">
                  {tareaSiguiente.cliente}
                </div>

                {/* DETALLE */}
                {tareaSiguiente.detalle && (
                  <div className="tecnico-fila tecnico-detalle">
                    <FileText size={17} />
                    <span>{tareaSiguiente.detalle}</span>
                  </div>
                )}

                {/* CLIENTES DEL GRUPO */}
                {tareaSiguiente.grupo.map((cliente, indice) => (
  <div
    className="tecnico-cliente-grupo"
    key={cliente._id || indice}
  >
    <div className="tecnico-grupo-info">
      <span className="tecnico-grupo-nombre">{cliente.nombre}:</span>

      {cliente.ip && (
        <>
          <span className="tecnico-grupo-etiqueta"> IP: </span>
          <button
            type="button"
            className="tecnico-grupo-dato"
            onClick={() => copiar(cliente.ip)}
          >
            {cliente.ip}
          </button>
        </>
      )}

      {cliente.telefono && (
        <>
          <span className="tecnico-grupo-etiqueta"> Telefono: </span>
          <button
            type="button"
            className="tecnico-grupo-dato"
            onClick={() => copiarTelefono(cliente.telefono)}
          >
            {cliente.telefono}
          </button>
        </>
      )}
    </div>

    <button
      type="button"
      className={`tecnico-grupo-estado ${cliente.realizado ? "si" : "no"}`}
      onClick={() => alternarRealizado(cliente)}
      title={cliente.realizado ? "Marcar como pendiente" : "Marcar como realizado"}
      aria-label={cliente.realizado ? "Marcar como pendiente" : "Marcar como realizado"}
    >
      {cliente.realizado ? (
        <Check size={22} strokeWidth={3} />
      ) : (
        <Minus size={22} strokeWidth={3} />
      )}
    </button>
  </div>
))}
              </>
            ) : (
              <>
                {/* VISTA NORMAL */}
                <div className="tecnico-dato-copiar">
                  <div className="tecnico-fila tecnico-cliente">
                    {tareaSiguiente.cliente}
                  </div>

                  <button
                    type="button"
                    className="tecnico-copiar"
                    onClick={() =>
                      copiarTelefono(
                        tareaSiguiente.cliente +
                          ", " +
                          tareaSiguiente.direccion +
                          ", " +
                          tareaSiguiente.telefono +
                          ", " +
                          tareaSiguiente.accion +
                          ".",
                      )
                    }
                  >
                    Copiar
                  </button>
                </div>

                <div className="tecnico-fila">
                  <Wrench size={17} />
                  <span>{tareaSiguiente.accion}</span>
                  <span>{tareaSiguiente.instalacion}</span>
                </div>

                <div className="tecnico-fila">
                  <MapPin size={17} />
                  <span>{tareaSiguiente.zona}</span>
                  <span>{tareaSiguiente.direccion}</span>
                </div>

                {tareaSiguiente.telefono && (
                  <div className="tecnico-fila">
                    <Phone size={17} />

                    <div className="tecnico-dato-copiar">
                      <span>
                        <strong>Telefono 1:</strong> {tareaSiguiente.telefono}
                      </span>

                      <button
                        type="button"
                        className="tecnico-copiar"
                        onClick={() => copiarTelefono(tareaSiguiente.telefono)}
                      >
                        Copiar
                      </button>
                    </div>
                  </div>
                )}

                {tareaSiguiente.telefono2 && (
                  <div className="tecnico-fila">
                    <Phone size={17} />

                    <div className="tecnico-dato-copiar">
                      <span>
                        <strong>Telefono 2:</strong> {tareaSiguiente.telefono2}
                      </span>

                      <button
                        type="button"
                        className="tecnico-copiar"
                        onClick={() => copiarTelefono(tareaSiguiente.telefono2)}
                      >
                        Copiar
                      </button>
                    </div>
                  </div>
                )}

                {tareaSiguiente.ip && (
                  <div className="tecnico-fila">
                    <Wifi size={17} />

                    <div className="tecnico-dato-copiar">
                      <span>
                        <strong>IP Router:</strong> {tareaSiguiente.ip}
                      </span>

                      <button
                        type="button"
                        className="tecnico-copiar"
                        onClick={() => copiar(tareaSiguiente.ip)}
                      >
                        Copiar
                      </button>
                    </div>
                  </div>
                )}

                {tareaSiguiente.ip2 && (
                  <div className="tecnico-fila">
                    <Wifi size={17} />

                    <div className="tecnico-dato-copiar">
                      <span>
                        <strong>IP Antena:</strong> {tareaSiguiente.ip2}
                      </span>

                      <button
                        type="button"
                        className="tecnico-copiar"
                        onClick={() => copiar(tareaSiguiente.ip2)}
                      >
                        Copiar
                      </button>
                    </div>
                  </div>
                )}

                {tareaSiguiente.detalle && (
                  <div className="tecnico-fila tecnico-detalle">
                    <FileText size={17} />
                    <span>{tareaSiguiente.detalle}</span>
                  </div>
                )}

                <div className="tecnico-fila tecnico-debe">
                  <CircleDollarSign size={17} />
                  <span>
                    {tareaSiguiente.debe
                      ? `Debe: $ ${Number(tareaSiguiente.valor).toLocaleString("es-CO")}`
                      : "No debe"}
                  </span>
                </div>

                {puedePedirIp(tareaSiguiente) && (
                  <div className="tecnico-pedir-ip">
                    {tareaSiguiente.solicitudIp?.estado === "Pendiente" ? (
                      <p className="tecnico-esperando-ip">Esperando que Soporte asigne los datos...</p>
                    ) : (
                      <form className="tecnico-nota-ip" onSubmit={pedirIp}>
                        <h3>Pedir una IP</h3>
                        <label htmlFor="mac-ip">MAC del router</label>
                        <input
                          id="mac-ip"
                          name="mac"
                          value={macIp.mac}
                          onChange={cambiarMacIp}
                          maxLength={17}
                          placeholder="00:00:00:00:00:00"
                          autoCapitalize="characters"
                          required
                        />
                        {esAntenaIp && (
                          <>
                            <label htmlFor="mac-antena-ip">MAC de la antena</label>
                            <input
                              id="mac-antena-ip"
                              name="antena_mac"
                              value={macIp.antena_mac}
                              onChange={cambiarMacIp}
                              maxLength={17}
                              placeholder="00:00:00:00:00:00"
                              autoCapitalize="characters"
                              required
                            />
                          </>
                        )}
                        <label htmlFor="nota-ip">¿A qué nodo se debe agregar?</label>
                        <input
                          id="nota-ip"
                          value={notaIp}
                          onChange={(e) => setNotaIp(e.target.value)}
                          maxLength={50}
                          placeholder="Ej: Del nodo de Jesús por la glorieta"
                          required
                        />
                        <small>{notaIp.length}/50</small>
                        <button type="submit" className="tecnico-enviar-ip" disabled={!ipListo}>
                          Enviar a soporte
                        </button>
                      </form>
                    )}

                    {tareaSiguiente.solicitudIp?.estado === "Resuelta" && tareaSiguiente.red && (
                      <div className="tecnico-datos-red">
                        <span>
                          <strong>Envió: {tareaSiguiente.solicitudIp.resueltaPor}</strong>, {tareaSiguiente.red.nodo_nap} IP{" "}
                          <b>{tareaSiguiente.red.ip}</b> · MAC {tareaSiguiente.red.mac}
                          {tareaSiguiente.red.antena_ip && (
                            <>
                              {" "}· Antena IP <b>{tareaSiguiente.red.antena_ip}</b> · MAC {tareaSiguiente.red.antena_mac}
                            </>
                          )}
                        </span>
                        {tareaSiguiente.solicitudIp.respuesta && (
                          <span className="tecnico-nota-soporte">Nota: {tareaSiguiente.solicitudIp.respuesta}</span>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </div>

          <button
            type="button"
            className="tecnico-finalizar"
            onClick={abrirFinalizar}
          >
            Finalizar tarea
          </button>

        </>
      ) : (
        <div className="tecnico-sin-tarea">No tienes tareas pendientes.</div>
      )}

      <h2>Próximo procedimiento</h2>

      <div className="tecnico-lista">
        {proximas.length > 0 ? (
          proximas.map((tarea) => (
            <div
              className={`tecnico-proxima ${obtenerClaseGrupo(tarea.accion)}`}
              key={tarea._id}
            >
              <strong>
                {tarea.cliente?.split(" ").slice(0, 2).join(" ") +
                  " (" +
                  tarea.instalacion +
                  ")"}
              </strong>

              <span>{tarea.zona}</span>

              <span className="tecnico-accion">
                <span className="tecnico-punto"></span>
                {tarea.accion}
              </span>
            </div>
          ))
        ) : (
          <div className="tecnico-sin-proximas">
            No hay más procedimientos asignados.
          </div>
        )}
      </div>

      {modalFinalizar && (
        <div className="modal">
          <div className="modal-contenido">
            <Finalizar
              tarea={tareaSiguiente}
              onCerrar={cerrarFinalizar}
              onTerminar={terminarTarea}
            />
          </div>
        </div>
      )}

      {/* Estado de la conexión (abajo, discreto) */}
      <div className={`tecnico-conexion ${conectado ? "en-linea" : "sin-linea"}`}>
        {conectado
          ? "Conexión establecida con el servidor. Su ruta está actualizada"
          : `Sin conexión. Trabajarás con la ruta cargada a las ${hora(horaRuta) || "—"}`}
        {porEnviar > 0 && ` · ${porEnviar} tarea(s) por enviar`}
      </div>
    </div>
  );
}

export default Tecnico;
