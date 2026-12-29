/*
  ============================================================
  LÓGICA DE FACTURACIÓN
  ------------------------------------------------------------
  Reglas acordadas:

  - Ciclo de facturación: del 26 de un mes al 25 del siguiente.
    Un ciclo completo cobra SIEMPRE el valor del plan, sin
    importar si el mes tiene 28, 30 o 31 días.

  - Los pedazos de ciclo (instalación, suspensión, retiro, cambio
    de plan) se prorratean contando el primer y el último día:
        días  = fecha fin - fecha inicio + 1   (18 → 25 = 8 días)
        valor = plan / días del ciclo × días
    "Días del ciclo" = días del 26 al 25 al que pertenece el pedazo
    (los días del mes en que empieza el ciclo). Así, dos pedazos de
    un mismo ciclo suman exactamente el valor del plan.

  - Suspendido en el ciclo actual: la factura del último corte al día
    de la suspensión es la "fracción" (días de consumo si se va a
    retirar). No se suma a la deuda ni recibe pagos mientras siga en
    ese ciclo: si se activa con "mes completo" se borra y el ciclo
    queda completo. Si el ciclo se cierra sin activarlo, pasa a ser
    deuda normal.

  - Se factura hasta el último día 25 ya cumplido (incluye hoy
    si hoy es 25). Si el servicio tiene Billing_suspended, se
    factura hasta esa fecha.

  - Al pagar una factura completa, Service_invoicing_from pasa
    al día siguiente de su fecha fin (normalmente el 26). Nunca
    se suman 30 días, así el ciclo no se descuadra.

  - Abonos: un pago parcial queda guardado en "abono" del
    servicio y se descuenta de la factura más antigua. Exacto,
    sin convertir a días.

  - Impuesto: total = subtotal × (1 + tasa / 100). Valores en
    pesos redondeados al entero.

  Todas las fechas son texto "YYYY-MM-DD".
  ============================================================
*/

// Día de corte: el ciclo va del 26 al 25. Cambiar solo este número mueve todo el ciclo.
export const DIA_CORTE = 25;

/* ---------------------- Fechas ---------------------- */

const aUTC = (texto) => {
  const [a, m, d] = texto.split("-").map(Number);
  return Date.UTC(a, m - 1, d);
};

const aTexto = (ms) => new Date(ms).toISOString().slice(0, 10);

const partes = (texto) => {
  const [a, m, d] = texto.split("-").map(Number);
  return { a, m, d };
};

const crear = (a, m, d) => aTexto(Date.UTC(a, m - 1, d));

export const sumarDias = (texto, dias) => aTexto(aUTC(texto) + dias * 86400000);

export const diferenciaDias = (desde, hasta) =>
  Math.round((aUTC(hasta) - aUTC(desde)) / 86400000);

export const diasDelMes = (texto) => {
  const { a, m } = partes(texto);
  return new Date(Date.UTC(a, m, 0)).getUTCDate();
};

/* Fecha de hoy en Colombia (UTC-5) como "YYYY-MM-DD" */
export const hoyColombia = (ahora = new Date()) =>
  process.env.FECHA_PRUEBA || aTexto(ahora.getTime() - 5 * 3600000);

/* Día de corte (25) que cierra el ciclo al que pertenece la fecha */
export const finDeCiclo = (texto) => {
  const { a, m, d } = partes(texto);
  return d <= DIA_CORTE ? crear(a, m, DIA_CORTE) : crear(a, m + 1, DIA_CORTE);
};

/* Día (26) en que inició el ciclo al que pertenece la fecha */
export const inicioDeCiclo = (texto) => {
  const { a, m, d } = partes(texto);
  return d > DIA_CORTE ? crear(a, m, DIA_CORTE + 1) : crear(a, m - 1, DIA_CORTE + 1);
};

/* Último día de corte ya cumplido (si hoy es 25, es hoy) */
export const ultimoCorte = (hoy) => {
  const { a, m, d } = partes(hoy);
  return d >= DIA_CORTE ? crear(a, m, DIA_CORTE) : crear(a, m - 1, DIA_CORTE);
};

/* ---------------------- Valores ---------------------- */

const conImpuesto = (subtotal, tasa = 0) =>
  Math.round(subtotal * (1 + (Number(tasa) || 0) / 100));

export const valorMensual = (servicio) =>
  conImpuesto(servicio.service_individual_price, servicio.service_tax_rate_1);

/*
  Arma la factura de un pedazo de ciclo [desde, hasta].
  Devuelve null si el pedazo tiene 0 días.
*/
/* Días del ciclo (26 al 25) al que pertenece la fecha */
export const diasDelCiclo = (texto) => diasDelMes(inicioDeCiclo(texto));

/* Días de un pedazo, contando el primero y el último */
export const diasIncluidos = (desde, hasta) => diferenciaDias(desde, hasta) + 1;

const valorPedazo = (precio, desde, hasta) =>
  Math.round((precio / diasDelCiclo(desde)) * diasIncluidos(desde, hasta));

const armarFactura = (servicio, desde, hasta, precioFijo = null) => {
  const precio = precioFijo ?? (Number(servicio.service_individual_price) || 0);
  const dias = diasIncluidos(desde, hasta);
  const cicloCompleto = dias >= diasDelCiclo(desde);

  if (dias <= 0) return null;

  const subtotal = cicloCompleto ? precio : valorPedazo(precio, desde, hasta);

  const total = conImpuesto(subtotal, servicio.service_tax_rate_1);

  return {
    desde,
    hasta,
    dias: cicloCompleto ? null : dias,
    completo: cicloCompleto,
    subtotal,
    impuesto: total - subtotal,
    total,
  };
};

/*
  Genera las facturas desde "desde" hasta "limite" (incluido).
*/
const generarFacturas = (servicio, desde, limite, precioFijo = null) => {
  const facturas = [];
  let inicio = desde;

  while (inicio <= limite) {
    const fin = finDeCiclo(inicio) < limite ? finDeCiclo(inicio) : limite;
    const factura = armarFactura(servicio, inicio, fin, precioFijo);

    if (factura) facturas.push(factura);

    inicio = sumarDias(fin, 1);
  }

  return facturas;
};

/* Hasta qué fecha se le factura al servicio hoy */
export const limiteFacturacion = (servicio, hoy) =>
  servicio.billing_suspended || ultimoCorte(hoy);

/*
  ¿Tiene "fracción"? Suspendido (no retirado) dentro del ciclo actual.
  Devuelve la fecha desde la que empieza la fracción (inicio del ciclo
  actual) o null.
*/
export const inicioFraccion = (servicio, hoy) => {
  if (!servicio.billing_suspended || servicio.retirado) return null;
  const inicio = inicioDeCiclo(hoy);
  return servicio.billing_suspended >= inicio ? inicio : null;
};

/* Hasta qué fecha se puede pagar (la fracción no recibe pagos) */
const limitePago = (servicio, hoy) => {
  const fraccion = inicioFraccion(servicio, hoy);
  return fraccion ? sumarDias(fraccion, -1) : limiteFacturacion(servicio, hoy);
};

/*
  Facturas pendientes de un servicio:
  1. Facturas cerradas (deuda congelada) sin pagar.
  2. Facturas calculadas desde Service_invoicing_from.
  El abono del servicio se descuenta de la primera calculada.
*/
export const facturasPendientes = (servicio, hoy) => {
  const cerradas = (servicio.facturas_cerradas || [])
    .filter((f) => !f.pagada)
    .map((f) => ({
      _id: f._id,
      cerrada: true,
      desde: f.desde,
      hasta: f.hasta,
      dias: f.dias ?? null,
      subtotal: f.subtotal,
      impuesto: f.impuesto,
      total: f.total,
      abonado: f.abonado || 0,
      saldo: f.total - (f.abonado || 0),
    }));

  if (
    !(Number(servicio.service_individual_price) > 0) ||
    !servicio.service_invoicing_from
  ) {
    return cerradas;
  }

  const calculadas = generarFacturas(
    servicio,
    servicio.service_invoicing_from,
    limiteFacturacion(servicio, hoy)
  ).map((f, indice) => {
    const abonado = indice === 0 ? servicio.abono || 0 : 0;
    return { ...f, cerrada: false, abonado, saldo: f.total - abonado };
  });

  // Fracción de la suspensión en el ciclo actual (no es deuda todavía)
  const fraccion = inicioFraccion(servicio, hoy);
  if (fraccion) {
    for (const f of calculadas) if (f.desde >= fraccion) f.fraccion = true;
  }

  return [...cerradas, ...calculadas];
};

/* Deuda real (sin la fracción de la suspensión) */
export const deudaServicio = (servicio, hoy) =>
  facturasPendientes(servicio, hoy)
    .filter((f) => !f.fraccion)
    .reduce((suma, f) => suma + f.saldo, 0);

/* Valor de la fracción (días de consumo si se va a retirar) */
export const valorFraccion = (servicio, hoy) =>
  facturasPendientes(servicio, hoy)
    .filter((f) => f.fraccion)
    .reduce((suma, f) => suma + f.saldo, 0);

/* ------------------- Otros cobros ------------------- */
/*
  Cada otro cobro pertenece a un servicio (campo "servicio").
  Los antiguos sin servicio se cuentan en el primer servicio.
*/
const mismoId = (a, b) => a != null && b != null && String(a) === String(b);

export const servicioDelCobro = (cliente, cobro) =>
  (cliente.services || []).find((s) => mismoId(s._id, cobro.servicio)) ||
  (cliente.services || [])[0] ||
  null;

/* Otros cobros pendientes de un servicio, del más antiguo al más nuevo */
export const cobrosPendientes = (cliente, servicio) =>
  (cliente.other_charges || []).filter(
    (c) => !c.pagado && mismoId(servicioDelCobro(cliente, c)?._id, servicio._id)
  );

export const saldoCobro = (c) => Math.max(0, c.valor - (c.abonado || 0));

export const deudaCobros = (cliente, servicio) =>
  cobrosPendientes(cliente, servicio).reduce((suma, c) => suma + saldoCobro(c), 0);

/*
  Resumen para la interfaz:
  - un bloque por servicio con sus facturas, sus otros cobros y su total
  - total general
*/
export const resumenCliente = (cliente, hoy) => {
  const servicios = (cliente.services || [])
    .map((s) => {
      const facturas = facturasPendientes(s, hoy);
      const otrosCobros = cobrosPendientes(cliente, s).map((c) => ({
        _id: c._id,
        concepto: c.concepto,
        fecha: c.fecha,
        valor: c.valor,
        abonado: c.abonado || 0,
        saldo: saldoCobro(c),
      }));
      const totalFacturas = facturas.filter((f) => !f.fraccion).reduce((suma, f) => suma + f.saldo, 0);
      const totalCobros = otrosCobros.reduce((suma, c) => suma + c.saldo, 0);

      return {
        _id: s._id,
        service: s.service,
        retirado: Boolean(s.retirado),
        facturas,
        otrosCobros,
        totalFacturas,
        totalCobros,
        total: totalFacturas + totalCobros,
      };
    })
    .filter((s) => !s.retirado || s.total > 0);

  // Cobros de un cliente sin servicios (no debería pasar)
  const sinServicio = (cliente.services || []).length
    ? 0
    : (cliente.other_charges || []).filter((c) => !c.pagado).reduce((suma, c) => suma + saldoCobro(c), 0);

  const total = servicios.reduce((suma, s) => suma + s.total, 0) + sinServicio;

  return { servicios, total };
};

/* ---------------------- Pagos ---------------------- */

/*
  Aplica un valor a las facturas del servicio, de la más
  antigua a la más nueva. Modifica el servicio y devuelve:
  { aplicado, sobrante, periodoDesde, periodoHasta,
    invoicingFromAnterior, invoicingFromNuevo }

  adelantar = true permite pagar ciclos futuros (adelanto)
  cuando ya no hay deuda. Solo si el servicio está activo.
*/
export const aplicarPago = (servicio, valor, hoy, { adelantar = false } = {}) => {
  let restante = Math.round(Number(valor) || 0);
  const invoicingFromAnterior = servicio.service_invoicing_from;
  let periodoDesde = null;
  let periodoHasta = null;

  const cubrir = (desde, hasta) => {
    if (!periodoDesde) periodoDesde = desde;
    periodoHasta = hasta;
  };

  // 1. Facturas cerradas (deuda congelada)
  for (const f of servicio.facturas_cerradas || []) {
    if (f.pagada || restante <= 0) continue;

    const saldo = f.total - (f.abonado || 0);
    const pago = Math.min(saldo, restante);

    f.abonado = (f.abonado || 0) + pago;
    restante -= pago;
    cubrir(f.desde, f.hasta);

    if (f.abonado >= f.total) f.pagada = true;
  }

  // 2. Facturas calculadas (y adelantos si se permite)
  if (
    Number(servicio.service_individual_price) > 0 &&
    servicio.service_invoicing_from
  ) {
    const limite = limitePago(servicio, hoy);

    while (restante > 0) {
      const inicio = servicio.service_invoicing_from;
      const vencida = inicio <= limite;

      if (!vencida && (!adelantar || servicio.billing_suspended)) break;

      const fin = vencida
        ? finDeCiclo(inicio) < limite
          ? finDeCiclo(inicio)
          : limite
        : finDeCiclo(inicio);

      const factura = armarFactura(servicio, inicio, fin);

      if (!factura) {
        servicio.service_invoicing_from = sumarDias(fin, 1);
        continue;
      }

      const saldo = factura.total - (servicio.abono || 0);
      const pago = Math.min(saldo, restante);

      restante -= pago;
      cubrir(inicio, fin);

      if (pago >= saldo) {
        servicio.abono = 0;
        servicio.service_invoicing_from = sumarDias(fin, 1);
      } else {
        servicio.abono = (servicio.abono || 0) + pago;
      }
    }
  }

  return {
    aplicado: Math.round(Number(valor) || 0) - restante,
    sobrante: restante,
    periodoDesde,
    periodoHasta,
    invoicingFromAnterior,
    invoicingFromNuevo: servicio.service_invoicing_from,
  };
};

export const pagarOtroCobro = (cobro, valor) => {
  const saldo = cobro.valor - (cobro.abonado || 0);
  const pago = Math.min(saldo, Math.round(Number(valor) || 0));

  cobro.abonado = (cobro.abonado || 0) + pago;
  if (cobro.abonado >= cobro.valor) cobro.pagado = true;

  return { aplicado: pago, sobrante: Math.round(Number(valor) || 0) - pago };
};

/*
  Pago de un servicio con sus otros cobros (un solo botón "Pagó").
  - soloCobros = false: primero las facturas vencidas, luego los
    otros cobros (del más antiguo) y, si se permite, adelantos.
  - soloCobros = true: solo los otros cobros del servicio.
  Modifica el servicio y los cobros. Devuelve:
  { aplicado, sobrante, factura: { valor, periodoDesde, periodoHasta,
    invoicingFromAnterior, invoicingFromNuevo } | null,
    cobros: [{ cobro, valor }] }
*/
export const aplicarPagoServicio = (cliente, servicio, valor, hoy, { adelantar = false, soloCobros = false } = {}) => {
  let restante = Math.round(Number(valor) || 0);
  let factura = null;
  const cobros = [];

  const sumarFactura = (r) => {
    if (r.aplicado <= 0) return;
    factura = factura
      ? {
          ...factura,
          valor: factura.valor + r.aplicado,
          periodoHasta: r.periodoHasta,
          invoicingFromNuevo: r.invoicingFromNuevo,
        }
      : {
          valor: r.aplicado,
          periodoDesde: r.periodoDesde,
          periodoHasta: r.periodoHasta,
          invoicingFromAnterior: r.invoicingFromAnterior,
          invoicingFromNuevo: r.invoicingFromNuevo,
        };
  };

  // 1. Facturas vencidas
  if (!soloCobros) {
    const r = aplicarPago(servicio, restante, hoy, { adelantar: false });
    sumarFactura(r);
    restante = r.sobrante;
  }

  // 2. Otros cobros del servicio
  for (const cobro of cobrosPendientes(cliente, servicio)) {
    if (restante <= 0) break;
    const r = pagarOtroCobro(cobro, restante);
    if (r.aplicado > 0) cobros.push({ cobro, valor: r.aplicado });
    restante = r.sobrante;
  }

  // 3. Adelanto de meses futuros
  if (!soloCobros && adelantar && restante > 0) {
    const r = aplicarPago(servicio, restante, hoy, { adelantar: true });
    sumarFactura(r);
    restante = r.sobrante;
  }

  return {
    aplicado: Math.round(Number(valor) || 0) - restante,
    sobrante: restante,
    factura,
    cobros,
  };
};

/* ------------------ Cambios de estado ------------------ */

/*
  Congela la deuda calculada del servicio en facturas_cerradas
  (con el abono aplicado) y deja Service_invoicing_from en
  "nuevoInicio". Se usa al reactivar y al cambiar el precio.
*/
export const congelarDeuda = (servicio, hoy, nuevoInicio) => {
  const calculadas = facturasPendientes(servicio, hoy).filter((f) => !f.cerrada);

  servicio.facturas_cerradas = servicio.facturas_cerradas || [];

  for (const f of calculadas) {
    servicio.facturas_cerradas.push({
      desde: f.desde,
      hasta: f.hasta,
      dias: f.dias,
      subtotal: f.subtotal,
      impuesto: f.impuesto,
      total: f.total,
      abonado: f.abonado,
      pagada: f.saldo <= 0,
    });
  }

  // El abono pasa a la primera factura congelada. Si no se congeló
  // ninguna, sigue siendo un saldo a favor de la siguiente factura.
  if (calculadas.length > 0) servicio.abono = 0;
  servicio.service_invoicing_from = nuevoInicio;
};

export const suspender = (servicio, fecha) => {
  servicio.billing_suspended = fecha;
};

/* Retirar hoy: suspende hoy y queda debiendo hasta hoy */
export const retirar = (servicio, hoy) => {
  servicio.billing_suspended = hoy;
  servicio.retirado = hoy;
};

/*
  Reactivar un servicio suspendido.
  modo "mesCompleto" (por defecto): el periodo actual queda completo.
    - Si se suspendió en el ciclo actual, la fracción (del corte al
      día de la suspensión) se borra y factura desde el 26 en que
      inició el ciclo: la próxima factura llega completa.
    - Si se suspendió en un ciclo anterior, lo de ese ciclo se queda
      (hasta el día de la suspensión) y factura desde el 26 actual.
    - Lo abonado a la fracción no se pierde: queda como abono.
  modo "desdeHoy": la fracción queda como deuda y factura desde hoy.
  La deuda anterior (de ciclos cerrados) nunca se borra.
*/
export const reactivar = (servicio, hoy, modo = "mesCompleto") => {
  const inicioCiclo = inicioDeCiclo(hoy);
  const fraccion = inicioFraccion(servicio, hoy);

  if (modo !== "desdeHoy") {
    if (fraccion) {
      // Lo pagado de la fracción pasa a abono del ciclo completo
      const desde = servicio.service_invoicing_from;
      if (desde && desde > inicioCiclo) {
        const pagado = generarFacturas(servicio, inicioCiclo, sumarDias(desde, -1))
          .reduce((suma, f) => suma + f.total, 0);
        servicio.abono = (servicio.abono || 0) + pagado;
        servicio.service_invoicing_from = inicioCiclo;
      }
      // Solo se congela hasta el corte anterior: la fracción desaparece
      servicio.billing_suspended = sumarDias(inicioCiclo, -1);
    }

    let nuevoInicio = inicioCiclo;
    if (servicio.service_invoicing_from && servicio.service_invoicing_from > nuevoInicio) {
      nuevoInicio = servicio.service_invoicing_from; // ya tenía pagado más adelante
    }

    // Si no hay deuda anterior, no se congela nada y el abono sigue
    // descontándose del ciclo completo
    congelarDeuda(servicio, hoy, nuevoInicio);
  } else {
    // Desde hoy: todo lo facturado hasta la suspensión queda como deuda
    let nuevoInicio = hoy > servicio.billing_suspended ? hoy : sumarDias(servicio.billing_suspended, 1);
    if (servicio.service_invoicing_from && servicio.service_invoicing_from > nuevoInicio) {
      nuevoInicio = servicio.service_invoicing_from;
    }
    congelarDeuda(servicio, hoy, nuevoInicio);
  }

  servicio.billing_suspended = null;
  servicio.retirado = null;
};

/*
  Cambio del valor del plan (un solo cambio por ciclo).
  - Del último corte (o desde lo no pagado) hasta AYER se genera de
    una vez la factura con el precio anterior.
  - Desde HOY (incluido) factura con el precio nuevo.
  - Si el plan estaba en $0, empieza a cobrar desde hoy.
  - Aún no instalado: solo cambia el precio.
  Devuelve { desde, hasta, total } de la factura generada, o null.
*/
export const facturaCambioPlan = (servicio, hoy) => {
  const anterior = Number(servicio.service_individual_price) || 0;
  const desde = servicio.service_invoicing_from;
  const hasta = sumarDias(hoy, -1);

  if (!desde || anterior <= 0 || desde > hasta) return null;

  const facturas = generarFacturas(servicio, desde, hasta, anterior);
  if (facturas.length === 0) return null;

  const abono = servicio.abono || 0;
  return {
    desde,
    hasta,
    facturas,
    total: facturas.reduce((suma, f) => suma + f.total, 0) - abono,
  };
};

export const cambiarPrecio = (servicio, nuevoPrecio, hoy) => {
  const anterior = Number(servicio.service_individual_price) || 0;

  if (!servicio.service_invoicing_from) {
    // Aún no instalado: solo cambia el precio
  } else if (anterior > 0) {
    const generada = facturaCambioPlan(servicio, hoy);

    if (generada) {
      servicio.facturas_cerradas = servicio.facturas_cerradas || [];
      generada.facturas.forEach((f, i) => {
        const abonado = i === 0 ? Math.min(servicio.abono || 0, f.total) : 0;
        servicio.facturas_cerradas.push({
          desde: f.desde,
          hasta: f.hasta,
          dias: f.dias,
          subtotal: f.subtotal,
          impuesto: f.impuesto,
          total: f.total,
          abonado,
          pagada: abonado >= f.total,
        });
      });
      servicio.abono = 0;
      servicio.service_invoicing_from = hoy;
    }
  } else {
    servicio.service_invoicing_from = hoy;
    servicio.abono = 0;
  }

  servicio.service_individual_price = Number(nuevoPrecio) || 0;
  servicio.cambio_plan_ciclo = inicioDeCiclo(hoy);
};

/* Estado del servicio para mostrar en la interfaz */
export const estadoServicio = (servicio) => {
  if (servicio.retirado) return "Retirado";
  if (servicio.billing_suspended) return "Suspendido";
  if (!servicio.service_invoicing_from) return "Por instalar";
  return "Activo";
};

/* Marca el servicio como instalado: empieza a facturar "fecha" */
export const instalar = (servicio, fecha) => {
  servicio.service_invoicing_from = fecha;
  servicio.abono = 0;
};

/* ---------------------- Suspensión ---------------------- */

const REGEX_IPV4 =
  /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;

// Se suspende quien debe este valor o más
export const UMBRAL_SUSPENSION = 15000;

/*
  Servicios de UN cliente que se deben suspender hoy.
  - Solo servicios activos (instalados, sin Billing_suspended ni retiro),
    con plan mayor a $0 y sin "No suspender".
    Los planes en $0 nunca se suspenden.
  - Deuda de cada servicio = sus facturas + SUS otros cobros pendientes.
  - Se suspende si esa deuda es de $15.000 o más.
  Este cálculo solo decide la suspensión: no cambia facturas ni deudas.
  Devuelve [{ servicio, deuda }] (deuda = la usada para decidir).
*/
export const serviciosASuspender = (cliente, hoy) =>
  (cliente.services || [])
    .filter(
      (s) =>
        estadoServicio(s) === "Activo" &&
        Number(s.service_individual_price) > 0 &&
        !s.always_active
    )
    .map((servicio) => ({
      servicio,
      deuda: deudaServicio(servicio, hoy) + deudaCobros(cliente, servicio),
    }))
    .filter((x) => x.deuda >= UMBRAL_SUSPENSION);

/*
  Lista de suspensión de un Core.
  Devuelve los servicios a suspender, los que no tienen IP válida
  (no se pueden incluir en el TXT) y el texto del archivo.
*/
export const listaSuspensionCore = (clientes, core, hoy) => {
  const incluidos = [];
  const sinIp = [];

  for (const cliente of clientes) {
    for (const { servicio, deuda } of serviciosASuspender(cliente, hoy)) {
      if (servicio.core !== core) continue;

      const item = {
        clienteId: cliente._id,
        servicioId: servicio._id,
        name: cliente.name,
        service: servicio.service,
        ip: servicio.ip,
        deuda,
      };

      if (servicio.ip && REGEX_IPV4.test(servicio.ip)) incluidos.push(item);
      else sinIp.push(item);
    }
  }

  const texto =
    "/ip arp\n" +
    incluidos.map((i) => `disable [find address=${i.ip}];`).join("");

  return { incluidos, sinIp, texto };
};
