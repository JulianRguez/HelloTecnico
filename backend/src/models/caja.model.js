import mongoose from "mongoose";

/*
  ============================================================
  CAJAS DE EFECTIVO
  ------------------------------------------------------------
  - Cada caja la tiene un solo usuario de Soporte a la vez (o nadie).
  - Al entregarla a alguien queda "por recibir": nadie más la puede
    tomar hasta que esa persona la reciba o la deje abierta.
  - Solo quien tiene una caja puede recibir pagos en Efectivo, y esos
    pagos quedan en su caja (en Movimientos, campo "caja").
  - Los gastos de la caja se guardan por día (GastoCaja).
  - Lo que debe haber en efectivo = baseInicial + ingresos - gastos.
  - El saldo que queda en la noche es la base del día siguiente.
  ============================================================
*/

export const CAJAS_INICIALES = ["Caja Liborina", "Caja Antioquia"];

const entregaSchema = new mongoose.Schema(
  {
    fecha: { type: Date, default: Date.now },
    dia: { type: String, required: true }, // "YYYY-MM-DD" Colombia
    tipo: { type: String, enum: ["Recibió", "Dejó abierta", "Entregó"], required: true },
    de: { type: String, default: "" }, // quien la tenía
    a: { type: String, default: "" }, // quien la recibe
    saldo: { type: Number, default: 0 }, // efectivo en ese momento
  },
  { _id: false }
);

const cajaSchema = new mongoose.Schema(
  {
    nombre: { type: String, required: true, unique: true, trim: true },
    usuario: { type: mongoose.Schema.Types.ObjectId, ref: "Usuario", default: null },
    usuarioNombre: { type: String, default: "" },
    baseInicial: { type: Number, default: 0 }, // efectivo con que se creó la caja
    // Entrega esperando que el destinatario la reciba o la deje abierta
    entregaPendiente: {
      de: { type: String, default: "" },
      a: { type: String, default: "" },
      fecha: { type: Date, default: null },
    },
    entregas: { type: [entregaSchema], default: [] },
  },
  { timestamps: true }
);

const gastoSchema = new mongoose.Schema(
  {
    caja: { type: mongoose.Schema.Types.ObjectId, ref: "Caja", required: true },
    cajaNombre: { type: String, default: "" },
    dia: { type: String, required: true }, // "YYYY-MM-DD" Colombia (no se puede cambiar)
    fecha: { type: Date, default: Date.now },
    concepto: { type: String, required: true, trim: true, minlength: 5, maxlength: 32 },
    valor: { type: Number, required: true, min: 1 },
    autor: { type: String, required: true },
  },
  { timestamps: true }
);

const Caja = mongoose.model("Caja", cajaSchema);
export const GastoCaja = mongoose.model("GastoCaja", gastoSchema, "gastos_caja");

/* Crea las cajas registradas si aún no existen (sin usuario asignado) */
export const asegurarCajas = async () => {
  for (const nombre of CAJAS_INICIALES) {
    if (!(await Caja.findOne({ nombre }))) await Caja.create({ nombre });
  }
};

export default Caja;
