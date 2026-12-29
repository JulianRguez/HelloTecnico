import mongoose from "mongoose";
import { errorDocumento } from "../utils/documento.js";

/*
  ============================================================
  MODELO CLIENTE
  ------------------------------------------------------------
  - Datos generales del cliente (persona o empresa).
  - Procesos (historial) y otros cobros. Las tareas están en la
    colección "tareas_clientes", ligadas al cliente.
  - Uno o varios servicios, cada uno con su plan, facturación,
    equipos y pagos.

  Los nombres de los campos siguen el formato de exportación
  (First_name, Last_name, Service, ...) en minúscula.

  FECHAS DE FACTURACIÓN:
  Se guardan como texto "YYYY-MM-DD" (sin hora) para que la zona
  horaria (Colombia UTC-5) nunca corra un día las fechas de corte.
  ============================================================
*/

/* ---------------------- Validaciones ---------------------- */

const REGEX_IPV4 =
  /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;

const REGEX_MAC = /^([0-9A-F]{2}:){5}[0-9A-F]{2}$/;

const REGEX_FECHA = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

// Letras (con tildes y ñ), espacios, punto, guion y apóstrofo. Sin números.
const REGEX_SIN_NUMEROS = /^[^\d]*$/;

const texto32 = (extra = {}) => ({
  type: String,
  trim: true,
  maxlength: [32, "Máximo 32 caracteres"],
  default: "",
  ...extra,
});

const fechaTexto = (extra = {}) => ({
  type: String,
  default: null,
  validate: {
    validator: (v) => v === null || v === undefined || REGEX_FECHA.test(v),
    message: "La fecha debe tener el formato YYYY-MM-DD",
  },
  ...extra,
});

const ipOpcional = (mensaje) => ({
  type: String,
  trim: true,
  default: null,
  validate: {
    validator: (v) => v === null || v === "" || REGEX_IPV4.test(v),
    message: mensaje,
  },
});

const macOpcional = (mensaje) => ({
  type: String,
  trim: true,
  uppercase: true,
  default: null,
  validate: {
    validator: (v) => v === null || v === "" || REGEX_MAC.test(v),
    message: mensaje,
  },
});

const puertoOpcional = {
  type: Number,
  default: null,
  min: [0, "El puerto debe estar entre 0 y 65535"],
  max: [65535, "El puerto debe estar entre 0 y 65535"],
  validate: {
    validator: (v) => v === null || Number.isInteger(v),
    message: "El puerto debe ser un número entero",
  },
};

/* ------------------------ Acciones ------------------------ */
// Las tareas viven en la colección "tareas_clientes", ligadas al cliente (clienteId)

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

/* ------------------------ Pagos --------------------------- */
/*
  Tipo obligatorio. Según el tipo se exigen campos distintos:
  - Efectivo:      fecha, valor, periodo pagado
  - Transferencia: valor, referencia, fecha y hora
  - Consignación:  valor, referencia, fecha y hora
  - Servicio:      tipo de servicio, fecha, valor
  - Ajuste:        valor y nota (sin ingreso real)
*/

const TIPOS_PAGO = ["Efectivo", "Transferencia", "Consignación", "Servicio", "Ajuste"];

const pagoSchema = new mongoose.Schema(
  {
    tipo: { type: String, required: true, enum: TIPOS_PAGO },

    fecha: { type: Date, required: true }, // fecha y hora del pago
    valor: { type: Number, required: true },

    // Periodo que cubre el pago
    periodoDesde: fechaTexto(),
    periodoHasta: fechaTexto(),

    referencia: texto32(), // Transferencia
    tipoServicio: texto32(), // Servicio
    nota: texto32(), // Ajuste

    // Recibo impreso (solo Efectivo): número de RECAUDO consecutivo
    recibo: { type: Number, default: null },
    caja: { type: String, default: "" }, // Efectivo: caja donde entró (sale en la tirilla)
    // Para reimprimir igual: último día pagado completo y abono que quedó
    aplicadoHasta: { type: String, default: null },
    abonoRestante: { type: Number, default: 0 },

    // Solo transferencias: true = el ingreso se verificó en el banco.
    // null en los demás tipos de pago.
    confirmado: { type: Boolean, default: null },

    // Fecha de inicio de facturación antes y después del pago.
    // Permite anular un pago y devolver la fecha exacta.
    invoicingFromAnterior: fechaTexto(),
    invoicingFromNuevo: fechaTexto(),

    autor: texto32({ required: true }), // usuario autenticado
  },
  { timestamps: true }
);

pagoSchema.pre("validate", function () {
  if (["Transferencia", "Consignación"].includes(this.tipo) && !this.referencia) {
    this.invalidate("referencia", `${this.tipo === "Transferencia" ? "La transferencia" : "La consignación"} requiere referencia`);
  }

  if (this.tipo === "Servicio" && !this.tipoServicio) {
    this.invalidate("tipoServicio", "Indique el tipo de servicio");
  }

  if (this.tipo === "Ajuste" && !this.nota) {
    this.invalidate("nota", "El ajuste requiere una nota");
  }

  if (
    this.tipo === "Efectivo" &&
    (!this.periodoDesde || !this.periodoHasta)
  ) {
    this.invalidate("periodoDesde", "Indique el periodo pagado");
  }

});

/* --------------------- Otros cobros ----------------------- */
/*
  Ej: Traslado 50.000. Cada cobro pertenece a un servicio: se
  muestra y se paga con ese servicio y cuenta para su suspensión.
  (Los antiguos sin servicio pasan al primer servicio al guardar.)
*/

const otroCobroSchema = new mongoose.Schema(
  {
    servicio: { type: mongoose.Schema.Types.ObjectId, default: null },
    concepto: texto32({ required: true }),
    valor: { type: Number, required: true, min: 0 },
    fecha: fechaTexto({ required: true }),
    abonado: { type: Number, default: 0, min: 0 },
    pagado: { type: Boolean, default: false },
    payments: { type: [pagoSchema], default: [] },
    autor: texto32(),
  },
  { timestamps: true }
);

/* ---------------- Facturas cerradas (deuda) --------------- */
/*
  Cuando un servicio suspendido se reactiva, la deuda vieja
  (hasta Billing_suspended) se congela aquí como facturas por
  pagar y Service_invoicing_from arranca en la fecha nueva.
  Así no se pierde la deuda ni se descuadra el ciclo.
*/

const facturaCerradaSchema = new mongoose.Schema(
  {
    desde: fechaTexto({ required: true }),
    hasta: fechaTexto({ required: true }),
    dias: { type: Number, default: null }, // null = ciclo completo
    subtotal: { type: Number, required: true, min: 0 },
    impuesto: { type: Number, default: 0, min: 0 },
    total: { type: Number, required: true, min: 0 },
    abonado: { type: Number, default: 0, min: 0 },
    pagada: { type: Boolean, default: false },
  },
  { timestamps: true }
);

/* ----------------------- Servicio ------------------------- */

const servicioSchema = new mongoose.Schema(
  {
    // Plan (col. O) con formato fijo: "20 MEGAS RESIDENCIAL URBANO - ILIMITADO"
    service: texto32({ required: true, maxlength: [48, "Máximo 48 caracteres"] }),
    service_period: { type: Number, default: 1, immutable: true },
    service_individual_price: { type: Number, required: true, min: 0 }, // col. Q

    service_active_from: fechaTexto({ required: true }), // col. R
    billing_suspended: fechaTexto(), // null = activo
    // null = pendiente de instalación (aún no factura)
    service_invoicing_from: fechaTexto(),

    // Valor ya abonado a la factura que inicia en service_invoicing_from
    abono: { type: Number, default: 0, min: 0 },

    // Fecha en que se retiró definitivamente (Retirar Hoy + Pagó)
    retirado: fechaTexto(),

    service_invoicing_type: {
      type: String,
      default: "backward",
      enum: ["backward"],
    },
    service_contract_type: { type: String, default: "open", enum: ["open"] },
    service_minimum_contract_length: { type: Number, default: 1 },

    service_tax_name: texto32(), // col. W
    service_tax_rate_1: { type: Number, default: 0, min: 0, max: 99.9 },

    // Router
    router: texto32(), // col. Y
    mac: macOpcional("MAC del router no válida (00:00:00:00:00:00)"), // col. Z
    ip: ipOpcional("IP del router no válida"), // col. AA
    puerto: puertoOpcional, // col. AB
    // Soporte escribió "0000": el router no tiene puerto (puerto queda vacío)
    sin_puerto: { type: Boolean, default: false },
    contrasena: texto32(), // col. AC

    // Ubicación del servicio (cada servicio puede estar en un lugar distinto)
    note: texto32(), // dirección (col. N)
    city: texto32(), // municipio (col. L)
    country: texto32({ default: "Colombia" }), // col. M

    nodo_nap: texto32(), // col. AD
    core: texto32(), // col. AE
    zona: texto32(), // col. AF
    // col. AG. Al importar, los valores del Excel se deben convertir a una de estas
    tipo_de_conexion: { type: String, enum: ["", "UTP", "ANTENA", "FIBRA"], default: "" },
    factura_electronica: { type: Boolean, default: false }, // col. AH

    // Antena (antena = true si antena_ip es válida, se calcula solo)
    antena: { type: Boolean, default: false },
    antena_ref: texto32(), // col. AJ
    antena_ip: ipOpcional("IP de la antena no válida"), // col. AK
    antena_mac: macOpcional("MAC de la antena no válida"), // col. AL
    antena_puerto: puertoOpcional, // col. AM
    antena_sin_puerto: { type: Boolean, default: false },
    antena_contrasena: texto32(), // col. AN

    always_active: { type: Boolean, default: false }, // "No suspender"

    facturas_cerradas: { type: [facturaCerradaSchema], default: [] },
    // Ciclo (26 en que empezó) en que se cambió el plan: un cambio por ciclo
    cambio_plan_ciclo: { type: String, default: null },
    payments: { type: [pagoSchema], default: [] },
  },
  { timestamps: true }
);

servicioSchema.pre("validate", function () {
  this.antena = Boolean(this.antena_ip && REGEX_IPV4.test(this.antena_ip));

  // Al importar: si el impuesto es IVA y no trae tasa, 19 %
  if (
    String(this.service_tax_name).toUpperCase() === "IVA" &&
    !this.service_tax_rate_1
  ) {
    this.service_tax_rate_1 = 19;
  }

});

/* ------------------------ Cliente ------------------------- */

const nombrePersona = {
  type: String,
  trim: true,
  uppercase: true,
  maxlength: [32, "Máximo 32 caracteres"],
  default: "",
  validate: {
    validator: (v) => REGEX_SIN_NUMEROS.test(v),
    message: "No puede contener números",
  },
};

const clienteSchema = new mongoose.Schema(
  {
    first_name: nombrePersona, // col. G
    last_name: nombrePersona, // col. H
    company_name: texto32({ uppercase: true }), // col. J

    // First_name + " " + Last_name, o Company_name (se calcula solo)
    name: { type: String, trim: true, uppercase: true, default: "" },

    // NUIP (cédula) o NIT, solo dígitos. Vacío solo en clientes importados
    // que aún no lo tienen; al crear un cliente es obligatorio.
    documento: {
      type: String,
      trim: true,
      default: "",
      index: true,
      validate: {
        validator: (v) => !v || !errorDocumento(v),
        message: (p) => errorDocumento(p.value),
      },
    },

    phones: {
      type: [String],
      default: [],
      validate: {
        validator: (lista) => lista.every((t) => /^\d{7,10}$/.test(t)),
        message: "Cada teléfono debe tener entre 7 y 10 dígitos",
      },
    },

    processes: { type: [String], default: [] }, // como "historial"
    // Factura enviada por WhatsApp (pantalla Facturas); null = pendiente de enviar
    envio_factura: { type: Date, default: null },
    other_charges: { type: [otroCobroSchema], default: [] },

    services: {
      type: [servicioSchema],
      default: [],
    },
  },
  { timestamps: true }
);

clienteSchema.pre("validate", function () {
  const empresa = String(this.company_name || "").trim();

  this.name = empresa
    ? empresa
    : `${this.first_name || ""} ${this.last_name || ""}`.trim();

  if (!this.name) {
    this.invalidate(
      "name",
      "Debe indicar nombre y apellido, o el nombre de la empresa"
    );
  }

  // Otros cobros sin servicio (o de un servicio que ya no existe) -> primer servicio
  if (this.services.length > 0) {
    const ids = new Set(this.services.map((s) => String(s._id)));
    for (const cobro of this.other_charges) {
      if (!cobro.servicio || !ids.has(String(cobro.servicio))) cobro.servicio = this.services[0]._id;
    }
  }

});

clienteSchema.index({ name: 1 });
clienteSchema.index({ "services.ip": 1 });
clienteSchema.index({ "services.core": 1 });

const Cliente = mongoose.model("Cliente", clienteSchema);

export { ACCIONES, TIPOS_PAGO };
export default Cliente;
