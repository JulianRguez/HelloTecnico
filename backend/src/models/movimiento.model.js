import mongoose from "mongoose";

/*
  ============================================================
  MOVIMIENTOS DE FACTURACIÓN (bitácora)
  ------------------------------------------------------------
  Cada vez que algo cambia la facturación de un cliente queda un
  registro: quién, cuándo, qué, cuánto, por qué y cómo quedaron
  las fechas antes y después. Nunca se modifica ni se borra.
  ============================================================
*/

export const TIPOS_MOVIMIENTO = [
  "Cliente creado",
  "Servicio creado",
  "Instalación",
  "Pago",
  "Ajuste",
  "Pago otro cobro",
  "Otro cobro",
  "Otro cobro eliminado",
  "Suspensión",
  "Suspensión por Core",
  "Retiro",
  "Activación",
  "Cambio de precio",
  "No suspender",
  "Restauración",
  "Traspaso", // servicio cedido a otro cliente
];

const estadoFacturacion = {
  _id: false,
  invoicing_from: { type: String, default: null },
  billing_suspended: { type: String, default: null },
  abono: { type: Number, default: 0 },
  precio: { type: Number, default: 0 },
  deuda: { type: Number, default: 0 },
};

const movimientoSchema = new mongoose.Schema(
  {
    fecha: { type: Date, default: Date.now }, // momento del registro
    dia: { type: String, required: true }, // "YYYY-MM-DD" (Colombia) del registro

    tipo: { type: String, required: true, enum: TIPOS_MOVIMIENTO },

    cliente: { type: mongoose.Schema.Types.ObjectId, ref: "Cliente", default: null },
    clienteNombre: { type: String, default: "" },
    servicio: { type: mongoose.Schema.Types.ObjectId, default: null },
    servicioNombre: { type: String, default: "" },
    core: { type: String, default: "" },

    // Pagos
    valor: { type: Number, default: 0 },
    medio: { type: String, default: "" }, // Efectivo, Transferencia, Consignación, Servicio, Ajuste
    referencia: { type: String, default: "" },
    fechaPago: { type: Date, default: null }, // fecha y hora que indica el comprobante
    recibo: { type: Number, default: null }, // número de RECAUDO (pagos en efectivo)
    periodoDesde: { type: String, default: null },
    periodoHasta: { type: String, default: null },

    motivo: { type: String, default: "" }, // por qué (nota del ajuste, mora, etc.)

    antes: { type: estadoFacturacion, default: null },
    despues: { type: estadoFacturacion, default: null },

    autor: { type: String, required: true },

    // Pago al que corresponde (para buscarlo en la ficha del cliente)
    pago: { type: mongoose.Schema.Types.ObjectId, default: null },
    cobro: { type: mongoose.Schema.Types.ObjectId, default: null }, // si fue pago de un otro cobro
    // Un mismo pago repartido (facturas + otros cobros) comparte este id:
    // al confirmar una transferencia se confirman todas sus partes.
    grupo: { type: mongoose.Schema.Types.ObjectId, default: null },
    // Pagos en Efectivo: caja donde entró el dinero
    caja: { type: mongoose.Schema.Types.ObjectId, default: null },
    cajaNombre: { type: String, default: "" },

    // Solo transferencias: si el ingreso se verificó en el banco
    confirmado: { type: Boolean, default: null },

    // Cada vez que alguien marca o desmarca "Confirmado"
    confirmaciones: {
      type: [
        {
          _id: false,
          confirmado: Boolean,
          autor: String,
          fecha: { type: Date, default: Date.now },
        },
      ],
      default: [],
    },
  },
  { timestamps: false, versionKey: false }
);

movimientoSchema.index({ dia: 1 });
movimientoSchema.index({ tipo: 1, dia: 1 });
movimientoSchema.index({ autor: 1, dia: 1 });
movimientoSchema.index({ cliente: 1, fecha: -1 });

const Movimiento = mongoose.model("Movimiento", movimientoSchema);

export default Movimiento;
