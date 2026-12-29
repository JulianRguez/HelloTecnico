import Caja, { GastoCaja } from "../models/caja.model.js";
import Movimiento from "../models/movimiento.model.js";

/*
  Cálculos de caja.
  Ingresos = pagos en Efectivo registrados con esa caja.
  Gastos   = gastos registrados en esa caja.
*/

export const TIPOS_INGRESO = ["Pago", "Pago otro cobro"];

export const ingresosDe = (cajaId, filtroDia = null) =>
  Movimiento.find({
    caja: cajaId,
    medio: "Efectivo",
    tipo: { $in: TIPOS_INGRESO },
    ...(filtroDia ? { dia: filtroDia } : {}),
  }).sort({ fecha: 1 });

export const gastosDe = (cajaId, filtroDia = null) =>
  GastoCaja.find({ caja: cajaId, ...(filtroDia ? { dia: filtroDia } : {}) }).sort({ fecha: 1 });

const suma = (lista) => lista.reduce((total, x) => total + (x.valor || 0), 0);

/* Efectivo que debe haber en la caja ahora */
export const saldoCaja = async (caja) =>
  (caja.baseInicial || 0) + suma(await ingresosDe(caja._id)) - suma(await gastosDe(caja._id));

/* Caja que tiene un usuario de Soporte (por nombre) */
export const cajaDeUsuario = (nombre) => (nombre ? Caja.findOne({ usuarioNombre: nombre }) : null);

/*
  Reporte por día de una caja entre dos fechas "YYYY-MM-DD".
  [{ dia, baseInicial, ingresos: [{ autor, valor }], gastos: [{ concepto, valor, autor }],
     entregas: [...], baseFinal }]
  Solo incluye los días con movimiento.
*/
export const reporteCaja = async (caja, desde, hasta) => {
  const ingresos = await ingresosDe(caja._id);
  const gastos = await gastosDe(caja._id);
  const entregas = caja.entregas || [];

  const dias = [
    ...new Set([...ingresos.map((m) => m.dia), ...gastos.map((g) => g.dia), ...entregas.map((e) => e.dia)]),
  ]
    .filter((d) => d >= desde && d <= hasta)
    .sort();

  return dias.map((dia) => {
    const baseInicial =
      (caja.baseInicial || 0) +
      suma(ingresos.filter((m) => m.dia < dia)) -
      suma(gastos.filter((g) => g.dia < dia));

    // Ingresos agrupados por usuario, en el orden en que recibieron
    const porAutor = new Map();
    for (const m of ingresos.filter((x) => x.dia === dia)) {
      porAutor.set(m.autor, (porAutor.get(m.autor) || 0) + m.valor);
    }

    const ingresosDia = [...porAutor].map(([autor, valor]) => ({ autor, valor }));
    const gastosDia = gastos
      .filter((g) => g.dia === dia)
      .map((g) => ({ concepto: g.concepto, valor: g.valor, autor: g.autor, fecha: g.fecha }));

    return {
      dia,
      baseInicial,
      ingresos: ingresosDia,
      gastos: gastosDia,
      entregas: entregas.filter((e) => e.dia === dia),
      baseFinal: baseInicial + suma(ingresosDia) - suma(gastosDia),
    };
  });
};
