const API_URL = import.meta.env.VITE_API_URL || "http://localhost:3000";

// Llama al backend y lanza un Error con el mensaje del servidor.
// "clave": clave de administrador (va en un encabezado, nunca en la URL)
// "base":  "clientes" o "reportes"
export async function api(ruta, { method = "GET", body, clave, base = "clientes" } = {}) {
  const headers = {};
  if (body) headers["Content-Type"] = "application/json";
  if (clave) headers["x-clave-admin"] = clave;

  const respuesta = await fetch(`${API_URL}/api/${base}${ruta}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });

  const texto = await respuesta.text();
  let datos = {};

  try {
    datos = texto ? JSON.parse(texto) : {};
  } catch {
    datos = {};
  }

  if (!respuesta.ok) {
    const error = new Error(
      datos.error ? `${datos.mensaje}: ${datos.error}` : datos.mensaje || "Error del servidor",
    );
    error.estado = respuesta.status; // ej: 409 = pide confirmación
    error.datos = datos;
    throw error;
  }

  return datos;
}

// $ 60.000
export const pesos = (valor) =>
  "$ " + Math.round(Number(valor) || 0).toLocaleString("es-CO");

// "2026-03-18" -> "18/03/2026"
export const fecha = (texto) => {
  if (!texto) return "";
  const [a, m, d] = String(texto).slice(0, 10).split("-");
  return `${d}/${m}/${a}`;
};

export const fechaHora = (valor) =>
  valor
    ? new Date(valor).toLocaleString("es-CO", {
        dateStyle: "short",
        timeStyle: "short",
      })
    : "";

// Descarga un texto como archivo
export function descargar(nombre, contenido, tipo = "text/plain") {
  const blob = new Blob([contenido], { type: `${tipo};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const enlace = document.createElement("a");

  enlace.href = url;
  enlace.download = nombre;
  document.body.appendChild(enlace);
  enlace.click();
  enlace.remove();
  URL.revokeObjectURL(url);
}

export const usuarioActual = () => {
  try {
    return JSON.parse(sessionStorage.getItem("usuario"));
  } catch {
    return null;
  }
};

/*
  Caja del usuario guardada en el navegador, para que "Pagó" sepa al
  instante si marcar Efectivo. Se actualiza en el menú de Soporte y en
  Caja Diaria; el servidor valida de todos modos al registrar.
  undefined = no se sabe todavía, null = no tiene caja.
*/
// Una por usuario: si otro inicia sesión en la misma pestaña no hereda la caja
const claveCaja = () => `miCaja:${usuarioActual()?.nombre || ""}`;

export const cajaGuardada = () => {
  try {
    const texto = sessionStorage.getItem(claveCaja());
    return texto === null ? undefined : JSON.parse(texto);
  } catch {
    return undefined;
  }
};

export const guardarCaja = (miCaja) => {
  sessionStorage.setItem(claveCaja(), JSON.stringify(miCaja ? { _id: miCaja._id, nombre: miCaja.nombre } : null));
};

// Consulta la caja del usuario y la guarda. Devuelve la caja o null.
export const refrescarCaja = async () => {
  const nombre = usuarioActual()?.nombre || "";
  const datos = await api(`/?usuario=${encodeURIComponent(nombre)}`, { base: "cajas" });
  guardarCaja(datos.miCaja);
  return datos.miCaja || null;
};
