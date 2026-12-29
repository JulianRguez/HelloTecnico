import { api, usuarioActual } from "./clientesApi";

/*
  Abre WhatsApp con la factura del cliente escrita y la marca como
  enviada. La ventana se abre antes de consultar el mensaje para que
  el navegador no la bloquee. Devuelve el mensaje de error o null.
*/
export const abrirFacturaWhatsapp = async (clienteId, mensajeListo = null) => {
  const ventana = mensajeListo ? null : window.open("about:blank", "_blank");

  try {
    const mensaje = mensajeListo || (await api(`/${clienteId}/mensaje-factura`));
    if (ventana) ventana.location.href = mensaje.url;
    else window.open(mensaje.url, "_blank");

    await api(`/${clienteId}/factura-enviada`, {
      method: "POST",
      body: { autor: usuarioActual()?.nombre || "" },
    });
    return null;
  } catch (err) {
    if (ventana) ventana.close();
    return err.message || "No se pudo abrir WhatsApp";
  }
};
