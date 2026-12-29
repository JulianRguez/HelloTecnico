import { useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import DatosRedModal from "./DatosRedModal";
import { usuarioActual } from "../utils/clientesApi";

/*
  ============================================================
  SOLICITUDES DE IP (para todos los de Soporte)
  ------------------------------------------------------------
  Cuando un técnico da "Pedir IP", a cada Soporte conectado le sale
  el modal de datos de red, encima de lo que esté haciendo (lo de
  atrás no se pierde). No se puede cerrar: se cierra al guardar o
  cuando otro Soporte lo resuelve.
  ============================================================
*/

const API_URL = import.meta.env.VITE_API_URL || "http://localhost:3000";

function SolicitudesIp() {
  const location = useLocation();
  const usuario = usuarioActual();
  const esSoporte = usuario?.perfil === "Soporte" && location.pathname !== "/";
  const [solicitudes, setSolicitudes] = useState([]);

  useEffect(() => {
    if (!esSoporte) {
      setSolicitudes([]);
      return undefined;
    }

    let activo = true;

    const cargar = async () => {
      try {
        const respuesta = await fetch(`${API_URL}/api/tareas/solicitudes-ip`);
        const datos = await respuesta.json();
        if (activo && respuesta.ok) setSolicitudes(datos);
      } catch {
        // sin conexión: se reintenta con el siguiente aviso
      }
    };

    cargar();

    const eventos = new EventSource(`${API_URL}/api/eventos`);
    eventos.addEventListener("tareas", (e) => {
      try {
        const { tipo } = JSON.parse(e.data);
        if (["pedir-ip", "ip-resuelta", "eliminada", "modificada"].includes(tipo)) cargar();
      } catch {
        cargar();
      }
    });
    eventos.onopen = cargar;

    return () => {
      activo = false;
      eventos.close();
    };
  }, [esSoporte]);

  const actual = solicitudes[0];
  const hayModal = Boolean(esSoporte && actual);

  // Pestaña del navegador: "IP Requerida" mientras el modal está abierto
  useEffect(() => {
    if (!hayModal) return undefined;
    const tituloAnterior = document.title;
    document.title = "IP Requerida";
    return () => {
      document.title = tituloAnterior;
    };
  }, [hayModal]);

  if (!hayModal) return null;

  return (
    <DatosRedModal
      key={actual.tareaId}
      cliente={actual.cliente}
      servicio={actual.servicio}
      solicitud={actual}
      autor={usuario.nombre}
      aviso={solicitudes.length > 1 ? `Hay ${solicitudes.length - 1} solicitud(es) más esperando.` : ""}
      onGuardado={() => setSolicitudes((lista) => lista.filter((s) => s.tareaId !== actual.tareaId))}
    />
  );
}

export default SolicitudesIp;
