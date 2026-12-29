/*
  ============================================================
  TIRILLA DE PAGO (impresora térmica de 80 mm)
  ------------------------------------------------------------
  Se imprime sola al registrar un pago en Efectivo, y se puede
  reimprimir desde los pagos del cliente.
  Para cambiar los datos de la empresa, editar EMPRESA.
  ============================================================
*/

export const EMPRESA = {
  nombre: "CLOUD MEDIA S.A.S",
  nit: "901.074.243-9",
  direccion: "CLL 13 # 7-21 LOCAL 210",
  ciudad: "Santa Fe De Antioquia.",
  caja: "CAJA 1",
  pie: "Mas Informacion: WhatsApp 3216046640 - Cuenta de ahorros Bancolombia 240-888811-81",
};

const MESES = [
  "Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio",
  "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre",
];

// "2026-11-25" -> "25 de Noviembre 2026"
const fechaLarga = (texto) => {
  const [a, m, d] = String(texto).slice(0, 10).split("-").map(Number);
  return `${d} de ${MESES[m - 1]} ${a}`;
};

// Fecha del pago en Colombia: "11/12/2026"
const fechaCorta = (valor) =>
  new Date(valor || Date.now()).toLocaleDateString("es-CO", {
    timeZone: "America/Bogota",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });

const miles = (valor) => Math.round(Number(valor) || 0).toLocaleString("es-CO");

const escapar = (texto) =>
  String(texto ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

// Ícono de señal (como el del recibo actual)
const ICONO = `<svg width="34" height="34" viewBox="0 0 34 34" aria-hidden="true">
  <circle cx="17" cy="17" r="17" fill="#000"/>
  <circle cx="17" cy="18" r="2.6" fill="#fff"/>
  <path d="M11.5 23.5a8 8 0 0 1 0-11M22.5 12.5a8 8 0 0 1 0 11" stroke="#fff" stroke-width="2.2" fill="none" stroke-linecap="round"/>
  <path d="M14 21a4.3 4.3 0 0 1 0-6M20 15a4.3 4.3 0 0 1 0 6" stroke="#fff" stroke-width="2.2" fill="none" stroke-linecap="round"/>
</svg>`;

export const htmlRecibo = (r) => {
  let aplicado = "";

  if (r.aplicadoHasta) {
    aplicado = ` Pago aplicado hasta el ${fechaLarga(r.aplicadoHasta)}.`;
    if (r.abonoRestante > 0) aplicado += ` Abono de $${miles(r.abonoRestante)} a la siguiente factura.`;
  }

  const items = r.items
    .map((i) => `<p class="item">${escapar(i.concepto)} $${Math.round(Number(i.valor) || 0)}</p>`)
    .join("");

  return `<!DOCTYPE html>
<html lang="es"><head><meta charset="utf-8"><title>Recaudo ${r.numero}</title>
<style>
  @page { size: 80mm auto; margin: 0; }
  * { box-sizing: border-box; }
  body { margin: 0; width: 80mm; padding: 3mm 4mm 6mm; font-family: Arial, Helvetica, sans-serif; color: #000; }
  .barra { height: 4px; background: #000; margin-bottom: 8px; }
  .encabezado { display: flex; align-items: center; gap: 8px; }
  .empresa { font-size: 19px; font-weight: 800; line-height: 1.1; }
  .nit { font-size: 15px; font-weight: 700; }
  .centro { text-align: center; font-size: 16px; font-weight: 700; margin: 6px 0; }
  hr { border: 0; border-top: 1.5px solid #000; margin: 6px 0; }
  .fila { display: flex; justify-content: space-between; align-items: baseline; font-size: 16px; font-weight: 700; margin: 4px 0; }
  .fila span:first-child { min-width: 26mm; }
  .fila .fecha { font-size: 15px; }
  .cliente { font-size: 17px; font-weight: 800; margin: 12px 0 10px; line-height: 1.3; }
  .item { font-size: 15px; font-weight: 700; margin: 6px 0; }
  .total { display: flex; gap: 10mm; font-size: 19px; font-weight: 800; margin: 10px 0 6px; }
  .pie { font-size: 12px; font-weight: 700; line-height: 1.35; text-align: justify; margin: 0; }
</style></head>
<body>
  <div class="barra"></div>
  <div class="encabezado">
    ${ICONO}
    <div>
      <div class="empresa">${escapar(EMPRESA.nombre)}</div>
      <div class="nit">${escapar(EMPRESA.nit)}</div>
    </div>
  </div>
  <p class="centro">${escapar(EMPRESA.direccion)}</p>
  <p class="centro">${escapar(EMPRESA.ciudad)}</p>
  <hr>
  <div class="fila"><span>RECAUDO:</span><span>${escapar(r.numero)}</span><span class="fecha">${fechaCorta(r.fecha)}</span></div>
  <div class="fila"><span>${escapar((r.caja || EMPRESA.caja).toUpperCase())}:</span><span style="flex:1">${escapar(r.autor)}</span></div>
  <hr>
  <p class="cliente">CLIENTE: ${escapar(r.cliente)}</p>
  ${items}
  <div class="total"><span>TOTAL:</span><span>$ ${miles(r.total)}</span></div>
  <p class="pie">Conserve esta tirilla como soporte de pago y objeto de reclamaciones.${aplicado} ${escapar(EMPRESA.pie)}</p>
</body></html>`;
};

/*
  Imprime la tirilla en un marco oculto, sin abrir otra ventana.
  Sale el cuadro de impresión del navegador con la impresora
  predeterminada (la térmica, si es la predeterminada).
*/
export const imprimirRecibo = (recibo) => {
  const marco = document.createElement("iframe");
  marco.setAttribute("aria-hidden", "true");
  Object.assign(marco.style, { position: "fixed", right: "0", bottom: "0", width: "0", height: "0", border: "0" });
  document.body.appendChild(marco);

  const doc = marco.contentWindow.document;
  doc.open();
  doc.write(htmlRecibo(recibo));
  doc.close();

  const quitar = () => setTimeout(() => marco.remove(), 1000);

  marco.contentWindow.onafterprint = quitar;
  setTimeout(() => {
    marco.contentWindow.focus();
    marco.contentWindow.print();
    setTimeout(quitar, 60000); // por si el navegador no avisa que terminó
  }, 250);
};
