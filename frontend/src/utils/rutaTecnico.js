/*
  ============================================================
  RUTA DEL TÉCNICO EN EL CELULAR (sin conexión)
  ------------------------------------------------------------
  Para configurar routers y antenas los técnicos desconectan el
  celular de internet. Por eso se guarda en el navegador:
  - la sesión del técnico (no se pierde al cerrar el navegador)
  - la última ruta cargada (tarea #1 y las siguientes)
  - las tareas finalizadas sin conexión, que se envían solas
    cuando vuelve la conexión
  La información del técnico no es confidencial.
  ============================================================
*/

const API_URL = import.meta.env.VITE_API_URL || "http://localhost:3000";

const CLAVE_USUARIO = "tecnico_usuario";
const claveRuta = (id) => `tecnico_ruta_${id}`;
const claveCola = (id) => `tecnico_pendientes_${id}`;

const leer = (clave, defecto) => {
  try {
    const texto = localStorage.getItem(clave);
    return texto ? JSON.parse(texto) : defecto;
  } catch {
    return defecto;
  }
};

const escribir = (clave, valor) => {
  try {
    localStorage.setItem(clave, JSON.stringify(valor));
  } catch {
    // almacenamiento lleno o bloqueado: se sigue sin guardar
  }
};

/* ---------------------- Sesión ---------------------- */

export const guardarSesionTecnico = (usuario) => escribir(CLAVE_USUARIO, usuario);

export const sesionTecnico = () => leer(CLAVE_USUARIO, null);

export const cerrarSesionTecnico = () => {
  try {
    localStorage.removeItem(CLAVE_USUARIO);
  } catch {
    // nada que hacer
  }
};

/* ----------------------- Ruta ----------------------- */

// lista = [tarea #1, ...siguientes] en orden
export const guardarRuta = (usuarioId, lista) =>
  escribir(claveRuta(usuarioId), { lista, fecha: new Date().toISOString() });

export const leerRuta = (usuarioId) => leer(claveRuta(usuarioId), null);

/* ----------- Finalizaciones pendientes de envío ----------- */

export const pendientes = (usuarioId) => leer(claveCola(usuarioId), []);

export const encolarFinalizacion = (usuarioId, item) =>
  escribir(claveCola(usuarioId), [
    ...pendientes(usuarioId).filter((p) => p.tareaId !== item.tareaId),
    { ...item, historialEnviado: false, fecha: new Date().toISOString() },
  ]);

// Quita de la ruta las tareas ya finalizadas en el celular
export const sinFinalizadas = (lista, usuarioId) => {
  const hechas = new Set(pendientes(usuarioId).map((p) => p.tareaId));
  return (lista || []).filter((t) => t && !hechas.has(t._id));
};

/* Error de red (sin internet), no un rechazo del servidor */
class SinConexion extends Error {}

const enviar = async (url, opciones) => {
  let respuesta;
  try {
    respuesta = await fetch(url, opciones);
  } catch {
    throw new SinConexion("Sin conexión");
  }
  return respuesta;
};

/*
  Envía las finalizaciones guardadas, en orden.
  - Sin conexión: se detiene y se reintenta después.
  - El servidor la rechaza (ej: Soporte ya borró la tarea): se descarta.
  Devuelve { enviadas, rechazadas: [texto], sinConexion }.
*/
let enviando = null;

export const sincronizar = (usuarioId) => {
  if (!enviando) {
    enviando = (async () => {
      const resultado = { enviadas: 0, rechazadas: [], sinConexion: false };

      for (const item of pendientes(usuarioId)) {
        try {
          // 1. Nota en el historial (una sola vez)
          if (!item.historialEnviado) {
            const r = await enviar(`${API_URL}/api/tareas/${item.tareaId}/historial`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ historial: item.nota, tecnico: item.tecnicoNombre }),
            });

            if (r.status >= 500) throw new SinConexion("Servidor no disponible");
            if (r.ok) {
              escribir(
                claveCola(usuarioId),
                pendientes(usuarioId).map((p) => (p.tareaId === item.tareaId ? { ...p, historialEnviado: true } : p)),
              );
            } else {
              throw new Error(`${item.cliente}: no se pudo guardar la nota (${r.status})`);
            }
          }

          // 2. Estado (Realizado / Pospuesto)
          const r = await enviar(`${API_URL}/api/tareas/${item.tareaId}`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ estado: item.estado, tecnico: null }),
          });

          if (r.status >= 500) throw new SinConexion("Servidor no disponible");
          if (!r.ok) throw new Error(`${item.cliente}: no se pudo finalizar (${r.status})`);

          resultado.enviadas += 1;
        } catch (error) {
          if (error instanceof SinConexion) {
            resultado.sinConexion = true;
            break;
          }
          resultado.rechazadas.push(error.message);
        }

        // Enviada o rechazada: sale de la cola
        escribir(
          claveCola(usuarioId),
          pendientes(usuarioId).filter((p) => p.tareaId !== item.tareaId),
        );
      }

      return resultado;
    })().finally(() => {
      enviando = null;
    });
  }

  return enviando;
};

export { SinConexion };
