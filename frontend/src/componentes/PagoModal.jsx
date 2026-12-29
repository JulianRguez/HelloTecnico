import { useEffect, useState } from "react";
import { cajaGuardada, pesos, refrescarCaja } from "../utils/clientesApi";

/*
  Registro de un pago.
  - Efectivo:      valor. Solo quien tiene una caja recibida (entra a su caja).
                   Siempre se puede elegir; se valida al registrar.
  - Transferencia: valor, referencia, fecha y hora (la hora empieza vacía)
  - Consignación:  valor, referencia, fecha y hora
  - Ajuste:        valor y nota (sin ingreso real)
  Si el valor es menor a la deuda queda como abono exacto.

  Un solo pago por servicio: primero cubre las facturas y después
  los otros cobros (Traslado, Instalación...). Con "Pagar solo otros
  cobros" el valor va únicamente a los cobros (máximo lo que se debe en ellos).
*/

const TIPOS = ["Efectivo", "Transferencia", "Consignación", "Ajuste"];

// Tipos que piden referencia y fecha/hora del comprobante
const CON_COMPROBANTE = ["Transferencia", "Consignación"];

/* ---------- Fecha DD/MM/AAAA y hora HH:MM tecleadas (sin calendario) ---------- */

const dos = (n) => String(n).padStart(2, "0");

const textoFecha = (d) => `${dos(d.getDate())}/${dos(d.getMonth() + 1)}/${d.getFullYear()}`;

// Pone los separadores solos mientras se escribe. Al borrar no los vuelve a poner.
const mascara = (nuevo, anterior, separador, cortes, maximo) => {
  const digitos = nuevo.replace(/\D/g, "").slice(0, maximo);
  const borrando = nuevo.length < anterior.length;
  let salida = "";
  let inicio = 0;

  for (const corte of cortes) {
    salida += digitos.slice(inicio, corte);
    if (digitos.length > corte || (digitos.length === corte && !borrando)) salida += separador;
    inicio = corte;
    if (digitos.length <= corte) return salida;
  }

  return salida + digitos.slice(inicio);
};

const mascaraFecha = (nuevo, anterior) => mascara(nuevo, anterior, "/", [2, 4], 8);
const mascaraHora = (nuevo, anterior) => mascara(nuevo, anterior, ":", [2], 4);

// "08/11/2026" -> Date, o null si no existe (ej: 31/02/2026)
const leerFecha = (texto) => {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(texto);
  if (!m) return null;
  const [d, mes, a] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const fecha = new Date(a, mes - 1, d);
  return fecha.getFullYear() === a && fecha.getMonth() === mes - 1 && fecha.getDate() === d ? fecha : null;
};

const horaValida = (texto) => /^([01]\d|2[0-3]):[0-5]\d$/.test(texto);

function PagoModal({ titulo, deuda, deudaCobros = 0, nombresCobros = "", permiteAdelanto, onConfirmar, onCerrar, extra }) {
  // Caja guardada en el navegador: se sabe al instante qué marcar
  const [miCaja, setMiCaja] = useState(cajaGuardada); // undefined = no se sabe, null = sin caja
  const [pago, setPago] = useState(() => ({
    tipo: cajaGuardada() ? "Efectivo" : "Transferencia",
    valor: deuda > 0 ? String(deuda) : "",
    referencia: "",
    confirmado: true,
    fechaTexto: textoFecha(new Date()),
    horaTexto: "", // se escribe la hora del comprobante
    nota: "",
    adelantar: false,
    soloCobros: false,
  }));
  const [error, setError] = useState("");
  const [guardando, setGuardando] = useState(false);
  // Se revisa por detrás sin bloquear; solo corrige la línea de la caja
  useEffect(() => {
    let activo = true;
    refrescarCaja()
      .then((caja) => activo && setMiCaja(caja))
      .catch(() => {});
    return () => {
      activo = false;
    };
  }, []);

  const cambiar = (e) => {
    const { name, value, type, checked } = e.target;
    setPago((actual) => ({ ...actual, [name]: type === "checkbox" ? checked : value }));
  };

  const valor = Math.round(Number(pago.valor) || 0);

  // Deuda a la que va el pago según la casilla
  const deudaAplicable = pago.soloCobros ? deudaCobros : deuda;

  const cambiarSoloCobros = (e) => {
    const { checked } = e.target;
    setPago((actual) => ({
      ...actual,
      soloCobros: checked,
      adelantar: checked ? false : actual.adelantar,
      valor: String(checked ? deudaCobros : deuda > 0 ? deuda : ""),
    }));
  };

  const cambiarFecha = (e) => {
    const { value } = e.target;
    setPago((actual) => ({ ...actual, fechaTexto: mascaraFecha(value, actual.fechaTexto) }));
  };

  const cambiarHora = (e) => {
    const { value } = e.target;
    setPago((actual) => ({ ...actual, horaTexto: mascaraHora(value, actual.horaTexto) }));
  };

  // Cada clic resta un día a la fecha escrita (o a hoy, si no es válida)
  const ayer = () => {
    setPago((actual) => {
      const base = leerFecha(actual.fechaTexto) || new Date();
      base.setDate(base.getDate() - 1);
      return { ...actual, fechaTexto: textoFecha(base) };
    });
  };

  // Fecha y hora del comprobante como ISO, o un mensaje de error
  const fechaComprobante = () => {
    const dia = leerFecha(pago.fechaTexto);
    if (!dia) return { error: "Fecha no válida: use DD/MM/AAAA con una fecha que exista" };
    if (!pago.horaTexto) return { error: "Escriba la hora del comprobante" };
    if (!horaValida(pago.horaTexto)) return { error: "Hora no válida: use HH:MM en 24 horas (00:00 a 23:59)" };

    const [h, m] = pago.horaTexto.split(":").map(Number);
    dia.setHours(h, m, 0, 0);

    if (dia.getTime() > Date.now() + 5 * 60000) return { error: "La fecha y hora del comprobante no pueden ser futuras" };

    return { iso: dia.toISOString() };
  };

  const enviar = async (e) => {
    e.preventDefault();
    setError("");

    if (valor <= 0) return setError("Escriba el valor");
    if (pago.tipo === "Efectivo" && miCaja === null) {
      return setError("Para recibir efectivo debe recibir una caja en Caja Diaria");
    }
    if (pago.soloCobros && valor > deudaCobros) {
      return setError(`Con "Pagar solo otros cobros" el valor máximo es ${pesos(deudaCobros)}`);
    }

    const comprobante = CON_COMPROBANTE.includes(pago.tipo) ? fechaComprobante() : {};
    if (comprobante.error) return setError(comprobante.error);

    try {
      setGuardando(true);
      await onConfirmar({
        tipo: pago.tipo,
        valor,
        fecha: comprobante.iso,
        referencia: CON_COMPROBANTE.includes(pago.tipo) ? pago.referencia : "",
        confirmado: pago.tipo === "Transferencia" ? pago.confirmado : undefined,
        nota: pago.tipo === "Ajuste" ? pago.nota : "",
        adelantar: permiteAdelanto && !pago.soloCobros && pago.adelantar,
        soloCobros: pago.soloCobros,
      });
    } catch (err) {
      setError(err.message);
      setGuardando(false);
    }
  };

  return (
    <form className="pago-modal" onSubmit={enviar}>
      <h2>{titulo}</h2>

      <p className="pago-deuda">
        Debe: <strong>{pesos(deuda)}</strong>
        {deudaCobros > 0 && <small> (otros cobros {pesos(deudaCobros)})</small>}
      </p>

      {extra}

      <div className="pago-tipos">
        {TIPOS.map((tipo) => (
          <label key={tipo} className={pago.tipo === tipo ? "activo" : ""}>
            <input type="radio" name="tipo" value={tipo} checked={pago.tipo === tipo} onChange={cambiar} />
            {tipo}
          </label>
        ))}
      </div>

      {miCaja && pago.tipo === "Efectivo" && <p className="pago-info">Entra a la {miCaja.nombre}</p>}

      <label className="cf-campo">
        <span>Valor</span>
        <input
          name="valor"
          type="number"
          min="1"
          step="1"
          max={pago.soloCobros ? deudaCobros : undefined}
          value={pago.valor}
          onChange={cambiar}
          required
          autoFocus
        />
      </label>

      {deudaCobros > 0 && (
        <label className="cf-check">
          <input type="checkbox" checked={pago.soloCobros} onChange={cambiarSoloCobros} />
          Pagar solo otros cobros ({nombresCobros})
        </label>
      )}

      {valor > 0 && valor < deudaAplicable && (
        <p className="pago-info">
          Abono: quedará debiendo {pesos(deudaAplicable - valor)}
          {pago.soloCobros ? " de otros cobros" : ""}.
        </p>
      )}

      {CON_COMPROBANTE.includes(pago.tipo) && (
        <>
          <label className="cf-campo">
            <span>Referencia</span>
            <input name="referencia" value={pago.referencia} onChange={cambiar} maxLength={32} required />
          </label>
          {pago.tipo === "Transferencia" && (
            <label className="cf-check pago-verificado">
              <input type="checkbox" name="confirmado" checked={pago.confirmado} onChange={cambiar} />
              Pago Verificado
            </label>
          )}

          <div className="pago-fecha-hora">
            <label className="cf-campo">
              <span>Fecha (DD/MM/AAAA)</span>
              <input
                value={pago.fechaTexto}
                onChange={cambiarFecha}
                inputMode="numeric"
                maxLength={10}
                placeholder="DD/MM/AAAA"
                required
              />
            </label>
            <button type="button" className="pago-ayer" onClick={ayer}>
              Ayer
            </button>
            <label className="cf-campo">
              <span>Hora (HH:MM)</span>
              <input
                value={pago.horaTexto}
                onChange={cambiarHora}
                inputMode="numeric"
                maxLength={5}
                placeholder="HH:MM"
                required
              />
            </label>
          </div>
        </>
      )}

      {pago.tipo === "Ajuste" && (
        <label className="cf-campo">
          <span>Nota (por qué se ajusta)</span>
          <input name="nota" value={pago.nota} onChange={cambiar} maxLength={32} required />
        </label>
      )}

      {permiteAdelanto && !pago.soloCobros && (
        <label className="cf-check">
          <input type="checkbox" name="adelantar" checked={pago.adelantar} onChange={cambiar} />
          Adelantar meses (si el valor supera la deuda)
        </label>
      )}

      {error && <div className="clientes-error">{error}</div>}

      <div className="cf-botones">
        <button type="button" className="boton-secundario" onClick={onCerrar} disabled={guardando}>
          Cancelar
        </button>
        <button type="submit" className="boton-primario" disabled={guardando}>
          {guardando ? "Guardando..." : "Registrar"}
        </button>
      </div>
    </form>
  );
}

export default PagoModal;
