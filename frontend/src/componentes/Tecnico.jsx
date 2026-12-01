import { useEffect, useState } from "react";
import {
  RefreshCw,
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
import "./Tecnico.css";

const API_URL = import.meta.env.VITE_API_URL || "http://localhost:3000";

function Tecnico() {
  const usuario = JSON.parse(sessionStorage.getItem("usuario"));

  const [tareaSiguiente, setTareaSiguiente] = useState(null);
  const [tareas, setTareas] = useState([]);
  const [modalFinalizar, setModalFinalizar] = useState(false);
  const [cargando, setCargando] = useState(false);
  const [mensaje, setMensaje] = useState("");

  const usuarioId = usuario?._id;

  useEffect(() => {
    if (usuarioId) {
      cargarTareas();
    }
  }, [usuarioId]);

  const cargarTareas = async () => {
    if (!usuarioId) return;

    try {
      setCargando(true);
      setMensaje("");

      // Siguiente tarea
      const respuestaSiguiente = await fetch(
        `${API_URL}/api/tareas/tecnico/${usuarioId}/siguiente`,
      );

      const datosSiguiente = await respuestaSiguiente.json();

      if (!respuestaSiguiente.ok) {
        throw new Error(
          datosSiguiente.mensaje || "No se pudo obtener la siguiente tarea",
        );
      }

      setTareaSiguiente(datosSiguiente);

      // Todas las tareas del técnico
      const respuestaTareas = await fetch(
        `${API_URL}/api/tareas/tecnico/${usuarioId}`,
      );

      const datosTareas = await respuestaTareas.json();

      if (!respuestaTareas.ok) {
        throw new Error(
          datosTareas.mensaje || "No se pudieron obtener las tareas",
        );
      }

      // Las demás tareas pendientes o pospuestas
      const otrasTareas = datosTareas.filter(
        (tarea) =>
          tarea._id !== datosSiguiente?._id &&
          ["Pendiente", "Pospuesto"].includes(tarea.estado),
      );

      setTareas(otrasTareas);
    } catch (error) {
      console.error(error);
      setMensaje(error.message || "No se pudieron cargar las tareas");
    } finally {
      setCargando(false);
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

  const abrirFinalizar = () => {
    setModalFinalizar(true);
  };

  const cerrarFinalizar = () => {
    setModalFinalizar(false);
  };

  const finalizarCompletada = async () => {
    setModalFinalizar(false);

    // Vuelve a consultar:
    // 1. siguiente tarea
    // 2. lista de tareas restantes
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
  return (
    <div className="tecnico">
      <div className="tecnico-encabezado">
        <h1>
          <UserRound size={22} />
          {usuario?.nombre}
        </h1>

        <button
          type="button"
          className="tecnico-actualizar"
          onClick={cargarTareas}
          title="Actualizar"
        >
          <RefreshCw size={22} />
        </button>
      </div>

      {mensaje && <div className="tecnico-mensaje">{mensaje}</div>}

      {tareaSiguiente ? (
        <>
          <div className="tecnico-tarea">
            {esRevisionConGrupo ? (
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
                      ? `Debe: ${tareaSiguiente.valor}`
                      : "No debe"}
                  </span>
                </div>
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
        {tareas.length > 0 ? (
          tareas.map((tarea) => (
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
              onFinalizado={finalizarCompletada}
            />
          </div>
        </div>
      )}
    </div>
  );
}

export default Tecnico;
