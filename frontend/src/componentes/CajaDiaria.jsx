import { useEffect, useState } from "react";
import { Copy, X } from "lucide-react";
import { api, pesos, fecha, usuarioActual, guardarCaja } from "../utils/clientesApi";

/*
  ============================================================
  CAJA DIARIA (Soporte, sin clave)
  ------------------------------------------------------------
  - Sin caja: se ven las cajas libres con su base y "Recibir caja".
    Si alguien le entregó una caja, la ve primero y decide: recibirla
    o dejarla abierta. Mientras no decida, nadie más la puede tomar.
  - Con caja: ingresos en efectivo menos gastos de hoy, el efectivo
    que debe tener, registrar un gasto de hoy y "Cerrar caja"
    (dejarla abierta o entregarla a otro de Soporte).
  Solo quien tiene una caja puede recibir pagos en Efectivo.
  ============================================================
*/

const GASTO_VACIO = { concepto: "", valor: "" };

const MESES = [
  "enero", "febrero", "marzo", "abril", "mayo", "junio",
  "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre",
];

// "2026-05-12" -> "12 de mayo 2026"
const diaLargo = (dia) => {
  const [a, m, d] = dia.split("-");
  return `${Number(d)} de ${MESES[Number(m) - 1]} ${a}`;
};

// Texto del reporte para pegar en WhatsApp o correo
const textoReporte = (caja, d) =>
  [
    `Reporte de caja ${diaLargo(d.dia)} · ${caja}`,
    `Base inicial: ${pesos(d.baseInicial)}`,
    ...d.ingresos.map((i) => `+ Ingresos ${i.autor}: ${pesos(i.valor)}`),
    ...d.gastos.map((g) => `- ${g.concepto}: ${pesos(g.valor)}`),
    `Base final: ${pesos(d.baseFinal)}`,
  ].join("\n");

function CajaDiaria({ onCerrar }) {
  const usuario = usuarioActual();
  const [datos, setDatos] = useState(null);
  const [error, setError] = useState("");
  const [trabajando, setTrabajando] = useState(false);
  const [gasto, setGasto] = useState(GASTO_VACIO);
  const [cerrando, setCerrando] = useState(null); // null | { entregarA: "" }
  const [copiado, setCopiado] = useState(false);

  const ejecutar = async (accion) => {
    try {
      setTrabajando(true);
      setError("");
      const respuesta = await accion();
      if (respuesta && "miCaja" in respuesta) guardarCaja(respuesta.miCaja); // para "Pagó"
      setDatos(respuesta);
      return true;
    } catch (err) {
      setError(err.message);
      return false;
    } finally {
      setTrabajando(false);
    }
  };

  useEffect(() => {
    ejecutar(() => api(`?usuario=${encodeURIComponent(usuario?.nombre || "")}`, { base: "cajas" }));
  }, []);

  const recibir = (caja) =>
    ejecutar(() => api(`/${caja._id}/recibir`, { method: "POST", body: { usuario: usuario.nombre }, base: "cajas" }));

  const dejarAbierta = (caja) =>
    ejecutar(() =>
      api(`/${caja._id}/dejar-abierta`, { method: "POST", body: { usuario: usuario.nombre }, base: "cajas" }),
    );

  // Copia el reporte de hoy para enviarlo (WhatsApp, correo...)
  const copiarReporte = async () => {
    try {
      setError("");
      const r = await api(
        `/${datos.miCaja._id}/reporte-hoy?usuario=${encodeURIComponent(usuario.nombre)}`,
        { base: "cajas" },
      );
      await navigator.clipboard.writeText(textoReporte(r.caja, r.dia));
      setCopiado(true);
      setTimeout(() => setCopiado(false), 2500);
    } catch (err) {
      setError(err.message || "No se pudo copiar el reporte");
    }
  };

  const agregarGasto = async (e) => {
    e.preventDefault();
    const ok = await ejecutar(() =>
      api(`/${datos.miCaja._id}/gastos`, {
        method: "POST",
        body: { usuario: usuario.nombre, concepto: gasto.concepto, valor: Number(gasto.valor) },
        base: "cajas",
      }),
    );
    if (ok) setGasto(GASTO_VACIO);
  };

  const cerrarCaja = async (e) => {
    e.preventDefault();
    const ok = await ejecutar(() =>
      api(`/${datos.miCaja._id}/cerrar`, {
        method: "POST",
        body: { usuario: usuario.nombre, entregarA: cerrando.entregarA || null },
        base: "cajas",
      }),
    );
    if (ok) setCerrando(null);
  };

  const miCaja = datos?.miCaja;

  // A quién se puede entregar: Soporte sin caja ni caja por recibir, distinto a mí
  const conCaja = new Set(
    (datos?.cajas || []).flatMap((c) => [c.usuarioNombre, c.porRecibir?.a]).filter(Boolean),
  );
  const paraMi = (datos?.cajas || []).filter((c) => c.porRecibir?.a === usuario?.nombre);
  const receptores = (datos?.soporte || []).filter((n) => n !== usuario?.nombre && !conCaja.has(n));

  const contenido = (
    <>
        <header className="caja-encabezado">
          <h2>{miCaja ? miCaja.nombre : "Cajas"}</h2>
          {onCerrar && (
            <button type="button" className="boton-icono" onClick={onCerrar} title="Cerrar">
              <X size={20} />
            </button>
          )}
        </header>

        {!datos && !error && <p className="vacio">Cargando...</p>}

        {datos && miCaja && (
          <>
            <div className="caja-cifras">
              <div>
                <small>Ingresos en efectivo − gastos de hoy</small>
                <strong>{pesos(miCaja.hoy.neto)}</strong>
                <span>
                  {pesos(miCaja.hoy.ingresos)} − {pesos(miCaja.hoy.gastos)}
                </span>
              </div>
              <div className="caja-debe-tener">
                <small>Debe tener en efectivo</small>
                <strong>{pesos(miCaja.saldo)}</strong>
              </div>
            </div>

            <h3>Registrar gasto</h3>
            <form className="form-linea caja-gasto" onSubmit={agregarGasto}>
              <input value={fecha(datos.hoy)} disabled title="La fecha es la de hoy y no se puede cambiar" />
              <input
                placeholder="Concepto (5 a 32 caracteres)"
                value={gasto.concepto}
                onChange={(e) => setGasto({ ...gasto, concepto: e.target.value })}
                minLength={5}
                maxLength={32}
                required
              />
              <input
                type="number"
                min="1"
                max={miCaja.saldo}
                step="1"
                placeholder="Valor"
                value={gasto.valor}
                onChange={(e) => setGasto({ ...gasto, valor: e.target.value })}
                required
              />
              <button type="submit" disabled={trabajando}>
                Agregar gasto
              </button>
            </form>

            {cerrando ? (
              <form className="caja-cerrar" onSubmit={cerrarCaja}>
                <h3>Cerrar caja con {pesos(miCaja.saldo)}</h3>
                <label>
                  <input
                    type="radio"
                    checked={!cerrando.entregarA}
                    onChange={() => setCerrando({ entregarA: "" })}
                  />
                  Dejarla abierta para que cualquiera de Soporte la reciba
                </label>
                <label>
                  <input
                    type="radio"
                    checked={Boolean(cerrando.entregarA)}
                    onChange={() => setCerrando({ entregarA: receptores[0] || "" })}
                    disabled={receptores.length === 0}
                  />
                  Entregarla a
                  <select
                    value={cerrando.entregarA}
                    onChange={(e) => setCerrando({ entregarA: e.target.value })}
                    disabled={receptores.length === 0}
                  >
                    <option value="">Seleccione...</option>
                    {receptores.map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="cf-botones">
                  <button type="button" className="boton-secundario" onClick={() => setCerrando(null)}>
                    Volver
                  </button>
                  <button type="submit" className="boton-peligro" disabled={trabajando}>
                    Cerrar caja
                  </button>
                </div>
              </form>
            ) : (
              <div className="caja-acciones">
                <button type="button" className="boton-icono-texto" onClick={copiarReporte}>
                  <Copy size={15} /> {copiado ? "Reporte copiado" : "Copiar reporte"}
                </button>
                <button type="button" className="boton-peligro" onClick={() => setCerrando({ entregarA: "" })}>
                  Cerrar caja
                </button>
              </div>
            )}
          </>
        )}

        {datos && !miCaja && (
          <>
            {paraMi.map((c) => (
              <div key={c._id} className="caja-entregada">
                <p>
                  <b>{c.porRecibir.de}</b> le entregó la <b>{c.nombre}</b> con <b>{pesos(c.saldo)}</b>.
                  <br />
                  Mientras no decida, nadie más la puede tomar.
                </p>
                <div className="cf-botones">
                  <button type="button" className="boton-secundario" onClick={() => dejarAbierta(c)} disabled={trabajando}>
                    Dejarla abierta
                  </button>
                  <button type="button" className="boton-primario" onClick={() => recibir(c)} disabled={trabajando}>
                    Recibir caja
                  </button>
                </div>
              </div>
            ))}

            {paraMi.length === 0 && (
              <p className="caja-info">
                No tiene una caja. Para recibir pagos en efectivo reciba una caja libre.
              </p>
            )}
            <ul className="caja-lista">
              {datos.cajas.filter((c) => !paraMi.includes(c)).map((c) => (
                <li key={c._id}>
                  <b>{c.nombre}</b>
                  {c.usuarioNombre ? (
                    <span className="caja-ocupada">La tiene {c.usuarioNombre}</span>
                  ) : c.porRecibir ? (
                    <span className="caja-ocupada">
                      Entregada a {c.porRecibir.a}, esperando que la reciba
                    </span>
                  ) : (
                    <>
                      <span>Base: {pesos(c.saldo)}</span>
                      <button
                        type="button"
                        className="boton-primario"
                        onClick={() => recibir(c)}
                        disabled={trabajando || paraMi.length > 0}
                        title={paraMi.length > 0 ? "Primero decida sobre la caja que le entregaron" : undefined}
                      >
                        Recibir caja
                      </button>
                    </>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}

        {error && <div className="clientes-error">{error}</div>}
    </>
  );

  // Como pantalla (sin onCerrar) o como ventana encima
  return onCerrar ? (
    <div className="cl-modal">
      <div className="cl-modal-contenido caja-diaria">{contenido}</div>
    </div>
  ) : (
    <div className="caja-diaria">{contenido}</div>
  );
}

export default CajaDiaria;
