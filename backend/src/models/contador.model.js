import mongoose from "mongoose";

/*
  ============================================================
  CONTADORES CONSECUTIVOS
  ------------------------------------------------------------
  Ej: { _id: "recibo", valor: 14177 } = último número de recaudo.
  El número se toma con $inc atómico: dos cajas al mismo tiempo
  nunca reciben el mismo número.
  ============================================================
*/

const contadorSchema = new mongoose.Schema(
  {
    _id: { type: String, required: true },
    valor: { type: Number, required: true, default: 0 },
  },
  { versionKey: false }
);

const Contador = mongoose.model("Contador", contadorSchema);

// Primer número de RECAUDO (continúa la numeración que ya se usa)
export const RECIBO_INICIAL = 12584;

/*
  Siguiente número de recibo (RECAUDO).
  El primer recibo es RECIBO_INICIAL; después sigue de uno en uno.
*/
export const siguienteRecibo = async () => {
  const existe = await Contador.exists({ _id: "recibo" });

  if (!existe) {
    try {
      await Contador.create({ _id: "recibo", valor: RECIBO_INICIAL - 1 });
    } catch {
      // Otra caja lo creó al mismo tiempo: se sigue normal
    }
  }

  const contador = await Contador.findOneAndUpdate(
    { _id: "recibo" },
    { $inc: { valor: 1 } },
    { new: true }
  );

  return contador.valor;
};

export default Contador;
