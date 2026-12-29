/*
  ============================================================
  Factura por WhatsApp
  ============================================================
  Arma el mensaje que Soporte envía al cliente con todo lo que debe
  (facturas de todos sus servicios y otros cobros) y el enlace de
  WhatsApp que lo deja escrito en el chat del cliente.

  - Mes de la factura: el del último corte facturado (hasta 25 de
    enero = ENERO).
  - Fecha de pago: 12 del mes siguiente a ese corte.
  - Fecha de suspensión: 15 del mes siguiente a ese corte; no se
    muestra si todo lo que debe es de servicios ya suspendidos.
  - Cuentas vencidas: SI si debe alguna factura anterior al último
    periodo facturado.
  - Suspendido en el periodo actual: se incluyen los días de consumo
    (lo que pagaría si se retira).

  Lista de envío (pantalla "Facturas"):
  - Siempre: clientes con algún servicio activo que deben.
  - "suspendidos": además los suspendidos que deben.
  - "recientes": además los suspendidos que deben alguna factura de
    los dos periodos anteriores al actual (o días de consumo del
    periodo actual).
  - Los ya enviados (envio_factura con fecha) no se cuentan como
    pendientes hasta reiniciar los envíos.
  ============================================================
*/

import {
  cobrosPendientes,
  diasIncluidos,
  estadoServicio,
  facturasPendientes,
  finDeCiclo,
  inicioDeCiclo,
  saldoCobro,
  sumarDias,
  ultimoCorte,
} from "./facturacion.js";

const MESES = [
  "ENERO", "FEBRERO", "MARZO", "ABRIL", "MAYO", "JUNIO",
  "JULIO", "AGOSTO", "SEPTIEMBRE", "OCTUBRE", "NOVIEMBRE", "DICIEMBRE",
];

const partes = (f) => f.split("-").map(Number); // [año, mes, día]
const mesDe = (f) => MESES[partes(f)[1] - 1];
const fechaLarga = (f) => {
  const [a, m, d] = partes(f);
  return `${d} DE ${MESES[m - 1]} DE ${a}`;
};

// "DEL 26 DE DICIEMBRE AL 25 DE ENERO DE 2027" (el año del inicio solo si es otro)
const periodo = (desde, hasta) => {
  const [a1, m1, d1] = partes(desde);
  const [a2] = partes(hasta);
  return `DEL ${d1} DE ${MESES[m1 - 1]}${a1 !== a2 ? ` DE ${a1}` : ""} AL ${fechaLarga(hasta)}`;
};

// Día "dia" del mes siguiente al de la fecha
const diaMesSiguiente = (f, dia) => {
  const [a, m] = partes(f);
  const siguiente = m === 12 ? [a + 1, 1] : [a, m + 1];
  return `${siguiente[0]}-${String(siguiente[1]).padStart(2, "0")}-${String(dia).padStart(2, "0")}`;
};

const pesos = (v) => "$" + Math.round(Number(v) || 0).toLocaleString("es-CO");

/* Lo que debe cada servicio: facturas (con días de consumo) y otros cobros */
const deudaDetallada = (cliente, hoy) =>
  (cliente.services || [])
    .filter((s) => !s.retirado)
    .map((s) => {
      const facturas = facturasPendientes(s, hoy).filter((f) => f.saldo > 0);
      const cobros = cobrosPendientes(cliente, s)
        .map((c) => ({ concepto: c.concepto, saldo: saldoCobro(c) }))
        .filter((c) => c.saldo > 0);
      const total =
        facturas.reduce((suma, f) => suma + f.saldo, 0) + cobros.reduce((suma, c) => suma + c.saldo, 0);
      return { servicio: s, estado: estadoServicio(s), facturas, cobros, total };
    })
    .filter((d) => d.total > 0);

const telefonoDe = (cliente) => {
  const digitos = String((cliente.phones || [])[0] || "").replace(/\D/g, "");
  if (!digitos) return "";
  return digitos.length === 10 ? `57${digitos}` : digitos;
};

/* Mensaje y enlace de WhatsApp de un cliente (null si no debe nada) */
export const mensajeFactura = (cliente, hoy) => {
  const deudas = deudaDetallada(cliente, hoy);
  if (!deudas.length) return null;

  const total = deudas.reduce((suma, d) => suma + d.total, 0);
  const normales = deudas.flatMap((d) => d.facturas.filter((f) => !f.fraccion));
  const ultimoHasta = normales.length
    ? normales.map((f) => f.hasta).sort().at(-1)
    : ultimoCorte(hoy);
  const corte = finDeCiclo(ultimoHasta); // fin del periodo de la última factura
  const vencidas = normales.some((f) => finDeCiclo(f.hasta) < finDeCiclo(ultimoHasta));
  const hayActivos = deudas.some((d) => d.estado !== "Suspendido");

  const lineas = [
    `Apreciado cliente *${cliente.name}*, su factura del mes de *${mesDe(corte)}* fue generada por un valor de: *${pesos(total)}*` +
      ` y con fecha de pago hasta el *${fechaLarga(diaMesSiguiente(corte, 12))}*, Puede pagar su factura en nuestras oficinas` +
      " o a través de nuestra cuenta de *Ahorros Bancolombia 240-8888-1181*.",
    deudas.length > 1 ? "Información de sus servicios." : "Información de su servicio.",
  ];

  for (const d of deudas) {
    lineas.push(`• Plan: *${d.servicio.service}*`);
    lineas.push(`• Valor del plan: *${pesos(d.servicio.service_individual_price)}*`);
    d.facturas.forEach((f, i) => {
      lineas.push(
        `• Factura ${i + 1}: ${periodo(f.desde, f.hasta)} - ${pesos(f.saldo)} - Días de consumo ${diasIncluidos(f.desde, f.hasta)}` +
          ` - ${mesDe(finDeCiclo(f.hasta))}${f.fraccion ? " (días de consumo si se retira)" : ""}`
      );
    });
    for (const c of d.cobros) {
      const concepto = /^costo/i.test(c.concepto) ? c.concepto : `Costo ${c.concepto.toLowerCase()}`;
      lineas.push(`• ${concepto}: ${pesos(c.saldo)}`);
    }
  }

  lineas.push(`• Cuentas vencidas: *${vencidas ? "SI" : "NO"}*`);
  if (hayActivos) lineas.push(`• Fecha de suspensión: *${fechaLarga(diaMesSiguiente(corte, 15))}*`);

  const texto = lineas.join("\n");
  const telefono = telefonoDe(cliente);

  return {
    texto,
    total,
    telefono,
    url: telefono ? `https://api.whatsapp.com/send/?phone=${telefono}&text=${encodeURIComponent(texto)}` : "",
  };
};

/* ¿Entra el cliente a la lista de envío con este filtro? */
export const entraEnvio = (cliente, hoy, filtro = "recientes") => {
  const deudas = deudaDetallada(cliente, hoy);
  if (!deudas.length) return false;
  if (deudas.some((d) => d.estado === "Activo")) return true;

  const suspendidas = deudas.filter((d) => d.estado === "Suspendido");
  if (!suspendidas.length) return false;
  if (filtro === "suspendidos") return true;
  if (filtro !== "recientes") return false;

  // Facturas de los dos periodos anteriores al actual, o días de consumo del actual
  const inicioUltimo = inicioDeCiclo(ultimoCorte(hoy));
  const desdeReciente = inicioDeCiclo(sumarDias(inicioUltimo, -1));
  return suspendidas.some((d) => d.facturas.some((f) => f.fraccion || f.hasta >= desdeReciente));
};

/* Zona del cliente (la del primer servicio que debe) para alternar los envíos */
export const zonaEnvio = (cliente, hoy) => {
  const d = deudaDetallada(cliente, hoy)[0];
  return d?.servicio?.zona || "";
};
