import { Fragment, useEffect, useState } from "react";
import { X, Download, RefreshCw } from "lucide-react";
import { api, pesos, fecha, fechaHora, descargar, usuarioActual } from "../utils/clientesApi";
import IpsSinCliente from "./IpsSinCliente";

// "8 MEGAS COMERCIAL URBANO - ILIMITADO" -> "8 MEGAS"
const megasDe = (plan) => String(plan || "").match(/^\d+\s*MEGAS/)?.[0] || plan;

const textoConfirmado = (m) =>
  m.medio !== "Transferencia" ? "" : m.confirmado === false ? "No" : "Sí";

/*
  REPORTES (requiere clave de administrador)
  - Recaudo:      cuánto entró, cómo, quién lo registró, por día y por mes
  - Por recaudar: cartera de los servicios activos, antigüedad, por Core
  - Movimientos:  bitácora de todo lo que cambia la facturación
*/

const MEDIOS = ["Efectivo", "Transferencia", "Consignación", "Servicio", "Ajuste"];

const NOMBRE_MES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const mesTexto = (ym) => {
  const [a, m] = ym.split("-");
  return `${NOMBRE_MES[Number(m) - 1]} ${a}`;
};

function Tarjeta({ titulo, valor, detalle, tono }) {
  return (
    <div className={`rep-tarjeta ${tono || ""}`}>
      <small>{titulo}</small>
      <strong>{valor}</strong>
      {detalle && <span>{detalle}</span>}
    </div>
  );
}

// Barra horizontal proporcional al máximo
function Barra({ valor, maximo }) {
  const ancho = maximo > 0 ? Math.max(2, Math.round((valor / maximo) * 100)) : 0;
  return (
    <span className="rep-barra">
      <span style={{ width: `${ancho}%` }} />
    </span>
  );
}

function Rango({ desde, hasta, onCambio }) {
  return (
    <div className="rep-rango">
      <label>
        Desde <input type="date" value={desde} onChange={(e) => onCambio({ desde: e.target.value, hasta })} />
      </label>
      <label>
        Hasta <input type="date" value={hasta} onChange={(e) => onCambio({ desde, hasta: e.target.value })} />
      </label>
    </div>
  );
}

/* ------------------------- Recaudo ------------------------- */

function Recaudo({ clave }) {
  // Sin fechas el servidor usa el mes actual (según su fecha, incluida FECHA_PRUEBA)
  const [filtro, setFiltro] = useState({ desde: "", hasta: "" });
  const [datos, setDatos] = useState(null);
  const [error, setError] = useState("");

  const cargar = async () => {
    try {
      setError("");
      const params = new URLSearchParams(Object.entries(filtro).filter(([, v]) => v));
      const respuesta = await api(`/recaudo?${params}`, { clave, base: "reportes" });
      setDatos(respuesta);
      if (!filtro.desde) setFiltro({ desde: respuesta.desde, hasta: respuesta.hasta });
    } catch (err) {
      setError(err.message);
    }
  };

  useEffect(() => {
    cargar();
  }, [filtro]);

  if (error) return <div className="clientes-error">{error}</div>;
  if (!datos) return <p className="vacio">Cargando...</p>;

  const maxDia = Math.max(0, ...datos.porDia.map((d) => d.total));
  const maxMes = Math.max(0, ...datos.porMes.map((m) => m.recaudado));

  return (
    <>
      <Rango desde={datos.desde} hasta={datos.hasta} onCambio={setFiltro} />

      <div className="rep-tarjetas">
        <Tarjeta titulo="Recaudado" valor={pesos(datos.recaudado)} detalle={`${datos.pagos} pago(s)`} tono="bien" />
        <Tarjeta titulo="Pago promedio" valor={pesos(datos.promedio)} />
        <Tarjeta titulo="Ajustes (sin ingreso)" valor={pesos(datos.ajustes)} tono={datos.ajustes ? "alerta" : ""} />
        <Tarjeta
          titulo="Transferencias sin confirmar"
          valor={pesos(datos.sinConfirmar?.total)}
          detalle={`${datos.sinConfirmar?.cantidad || 0} pago(s) por verificar en el banco`}
          tono={datos.sinConfirmar?.cantidad ? "alerta" : ""}
        />
      </div>

      <div className="rep-columnas">
        <section>
          <h3>Por medio de pago</h3>
          <table className="rep-tabla">
            <tbody>
              {datos.porMedio.map((m) => (
                <tr key={m.medio}>
                  <td>{m.medio}</td>
                  <td className="num">{m.cantidad}</td>
                  <td className="num"><b>{pesos(m.total)}</b></td>
                  <td className="ancho"><Barra valor={m.total} maximo={datos.recaudado} /></td>
                </tr>
              ))}
              {datos.porMedio.length === 0 && <tr><td className="vacio">Sin pagos en el rango</td></tr>}
            </tbody>
          </table>
        </section>

        <section>
          <h3>Por usuario que registró</h3>
          <table className="rep-tabla">
            <thead>
              <tr><th>Usuario</th><th className="num">Pagos</th><th className="num">Recaudado</th><th className="num">Ajustes</th></tr>
            </thead>
            <tbody>
              {datos.porAutor.map((a) => (
                <tr key={a.autor}>
                  <td>{a.autor}</td>
                  <td className="num">{a.cantidad || 0}</td>
                  <td className="num"><b>{pesos(a.recaudado)}</b></td>
                  <td className="num">{a.ajustes ? `${pesos(a.ajustes)} (${a.cantidadAjustes})` : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>

      <div className="rep-columnas">
        <section>
          <h3>Por día</h3>
          <table className="rep-tabla">
            <thead>
              <tr>
                <th>Día</th>
                <th className="num">Pagos</th>
                {MEDIOS.filter((m) => m !== "Ajuste").map((m) => <th key={m} className="num">{m}</th>)}
                <th className="num">Total</th>
              </tr>
            </thead>
            <tbody>
              {datos.porDia.map((d) => (
                <tr key={d.dia}>
                  <td>{fecha(d.dia)}</td>
                  <td className="num">{d.cantidad}</td>
                  {MEDIOS.filter((m) => m !== "Ajuste").map((m) => <td key={m} className="num">{d[m] ? pesos(d[m]) : ""}</td>)}
                  <td className="num"><b>{pesos(d.total)}</b> <Barra valor={d.total} maximo={maxDia} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>

      <section>
        <h3>Por mes (últimos 12)</h3>
        <table className="rep-tabla">
          <thead>
            <tr><th>Mes</th><th className="num">Pagos</th><th className="num">Recaudado</th><th className="num">Ajustes</th><th></th></tr>
          </thead>
          <tbody>
            {datos.porMes.map((m) => (
              <tr key={m.mes}>
                <td>{mesTexto(m.mes)}</td>
                <td className="num">{m.pagos}</td>
                <td className="num"><b>{pesos(m.recaudado)}</b></td>
                <td className="num">{m.ajustes ? pesos(m.ajustes) : ""}</td>
                <td className="ancho"><Barra valor={m.recaudado} maximo={maxMes} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}

/* ----------------------- Por recaudar ----------------------- */

function Cartera({ clave, onAbrirCliente }) {
  const [datos, setDatos] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api("/cartera", { clave, base: "reportes" }).then(setDatos).catch((err) => setError(err.message));
  }, []);

  if (error) return <div className="clientes-error">{error}</div>;
  if (!datos) return <p className="vacio">Cargando...</p>;

  const { activos } = datos;
  const avance = activos.facturacionMensual
    ? Math.round((datos.recaudoCiclo / activos.facturacionMensual) * 100)
    : 0;

  return (
    <>
      <div className="rep-tarjetas">
        <Tarjeta
          titulo="Por recaudar (activos)"
          valor={pesos(activos.deuda)}
          detalle={`${activos.conDeuda} de ${activos.servicios} servicios activos deben`}
          tono="alerta"
        />
        <Tarjeta
          titulo="Facturación mensual (activos, con IVA)"
          valor={pesos(activos.facturacionMensual)}
          detalle={`${activos.servicios} servicios activos`}
        />
        <Tarjeta
          titulo={`Recaudado en el ciclo (desde ${fecha(datos.cicloDesde)})`}
          valor={pesos(datos.recaudoCiclo)}
          detalle={`${avance} % de la facturación mensual`}
          tono="bien"
        />
        <Tarjeta
          titulo="Para suspender hoy"
          valor={activos.aSuspender}
          detalle={`${activos.noSuspender} con "No suspender"`}
        />
      </div>

      <div className="rep-columnas">
        <section>
          <h3>Antigüedad de la deuda (activos)</h3>
          <table className="rep-tabla">
            <tbody>
              {Object.entries(activos.antiguedad).map(([grupo, g]) => (
                <tr key={grupo}>
                  <td>{grupo}</td>
                  <td className="num">{g.servicios} serv.</td>
                  <td className="num"><b>{pesos(g.deuda)}</b></td>
                  <td className="ancho"><Barra valor={g.deuda} maximo={activos.deuda} /></td>
                </tr>
              ))}
            </tbody>
          </table>

          <h3>Otros estados</h3>
          <table className="rep-tabla">
            <tbody>
              <tr><td>Suspendidos / retirados</td><td className="num">{datos.suspendidos.servicios} serv.</td><td className="num">{pesos(datos.suspendidos.deuda)}</td></tr>
              {datos.suspendidos.fraccion > 0 && (
                <tr><td>Días de consumo por cobrar si no vuelven</td><td className="num"></td><td className="num">{pesos(datos.suspendidos.fraccion)}</td></tr>
              )}
              {datos.retirados.servicios > 0 && (
                <tr><td>Retirados (antiguos) con saldo</td><td className="num">{datos.retirados.servicios} serv.</td><td className="num">{pesos(datos.retirados.deuda)}</td></tr>
              )}
              <tr><td>Por instalar</td><td className="num">{datos.porInstalar.servicios} serv.</td><td></td></tr>
              <tr><td>Otros cobros pendientes</td><td className="num">{datos.otrosCobros.cantidad}</td><td className="num">{pesos(datos.otrosCobros.total)}</td></tr>
            </tbody>
          </table>
        </section>

        <section>
          <h3>Por Core</h3>
          <table className="rep-tabla">
            <thead>
              <tr><th>Core</th><th className="num">Activos</th><th className="num">Deben</th><th className="num">Por recaudar</th><th className="num">Suspendidos</th></tr>
            </thead>
            <tbody>
              {datos.porCore.map((c) => (
                <tr key={c.core}>
                  <td>{c.core}</td>
                  <td className="num">{c.activos}</td>
                  <td className="num">{c.conDeuda}</td>
                  <td className="num"><b>{pesos(c.deuda)}</b></td>
                  <td className="num">{c.suspendidos}{c.deudaSuspendidos ? ` (${pesos(c.deudaSuspendidos)})` : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>

      <div>
        <section>
          <h3>Servicios con "No suspender" ({datos.noSuspender.length})</h3>
          {datos.noSuspender.length === 0 ? (
            <p className="vacio">Ninguno.</p>
          ) : (
            <table className="rep-tabla">
              <thead>
                <tr><th>Cliente</th><th>Servicio</th><th>IP</th><th className="num">Debe</th><th>Marcado por</th></tr>
              </thead>
              <tbody>
                {datos.noSuspender.map((d) => (
                  <tr key={d.servicioId} className="rep-fila-clic" onClick={() => onAbrirCliente(d.clienteId)}>
                    <td>{d.name}</td>
                    <td>{d.service}{d.estado !== "Activo" && <span className="estado estado-tarea"> {d.estado}</span>}</td>
                    <td>{d.ip}</td>
                    <td className="num">{d.deuda ? <b>{pesos(d.deuda)}</b> : "Al día"}</td>
                    <td>{d.autor ? `${d.autor} · ${fechaHora(d.fecha)}` : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        <section>
          <h3>Servicios gratis, plan en $0 ({datos.gratis.length})</h3>
          {datos.gratis.length === 0 ? (
            <p className="vacio">Ninguno.</p>
          ) : (
            <table className="rep-tabla">
              <thead>
                <tr><th>Cliente</th><th>Servicio</th><th>Core</th><th>IP</th><th>Estado</th></tr>
              </thead>
              <tbody>
                {datos.gratis.map((d) => (
                  <tr key={d.servicioId} className="rep-fila-clic" onClick={() => onAbrirCliente(d.clienteId)}>
                    <td>{d.name}</td>
                    <td>{d.service}</td>
                    <td>{d.core}</td>
                    <td>{d.ip}</td>
                    <td>{d.estado}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>

      <section>
        <h3>Mayores deudores activos</h3>
        <table className="rep-tabla">
          <thead>
            <tr><th>Cliente</th><th>Servicio</th><th>Core</th><th>IP</th><th className="num">Facturas</th><th className="num">Debe</th></tr>
          </thead>
          <tbody>
            {datos.deudores.map((d) => (
              <tr key={`${d.clienteId}-${d.service}`} className="rep-fila-clic" onClick={() => onAbrirCliente(d.clienteId)}>
                <td>{d.name}{d.noSuspender && <span className="estado estado-tarea"> No suspender</span>}</td>
                <td>{d.service}</td>
                <td>{d.core}</td>
                <td>{d.ip}</td>
                <td className="num">{d.facturas}</td>
                <td className="num"><b>{pesos(d.deuda)}</b></td>
              </tr>
            ))}
            {datos.deudores.length === 0 && <tr><td className="vacio">Ningún servicio activo debe</td></tr>}
          </tbody>
        </table>
      </section>
    </>
  );
}

/* ------------------------ Movimientos ------------------------ */

const columnasCSV = [
  ["Fecha", (m) => fechaHora(m.fecha)],
  ["Tipo", (m) => m.tipo],
  ["Cliente", (m) => m.clienteNombre],
  ["Servicio", (m) => m.servicioNombre],
  ["Core", (m) => m.core],
  ["Medio", (m) => m.medio],
  ["Valor", (m) => m.valor || ""],
  ["Confirmado", textoConfirmado],
  ["Referencia", (m) => m.referencia],
  ["Fecha comprobante", (m) => (m.fechaPago ? fechaHora(m.fechaPago) : "")],
  ["Periodo", (m) => (m.periodoDesde ? `${m.periodoDesde} a ${m.periodoHasta}` : "")],
  ["Motivo", (m) => m.motivo],
  ["Factura desde (antes)", (m) => m.antes?.invoicing_from || ""],
  ["Factura desde (después)", (m) => m.despues?.invoicing_from || ""],
  ["Deuda antes", (m) => m.antes?.deuda ?? ""],
  ["Deuda después", (m) => m.despues?.deuda ?? ""],
  ["Registró", (m) => m.autor],
];

const aCSV = (movimientos) => {
  const celda = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const filas = [columnasCSV.map(([t]) => celda(t)).join(";")];
  for (const m of movimientos) filas.push(columnasCSV.map(([, f]) => celda(f(m))).join(";"));
  return "﻿" + filas.join("\r\n"); // BOM para que Excel lea las tildes
};

function Movimientos({ clave }) {
  const [filtro, setFiltro] = useState({ desde: "", hasta: "", tipo: "", medio: "", autor: "", q: "", confirmado: "" });
  const [datos, setDatos] = useState(null);
  const [error, setError] = useState("");
  const [abierto, setAbierto] = useState(null);

  const cargar = async () => {
    try {
      setError("");
      const params = new URLSearchParams(Object.entries(filtro).filter(([, v]) => v));
      const respuesta = await api(`/movimientos?${params}`, { clave, base: "reportes" });
      setDatos(respuesta);
      if (!filtro.desde) setFiltro((f) => ({ ...f, desde: respuesta.desde, hasta: respuesta.hasta }));
    } catch (err) {
      setError(err.message);
    }
  };

  useEffect(() => {
    const t = setTimeout(cargar, 300);
    return () => clearTimeout(t);
  }, [filtro]);

  // Marcar o desmarcar "Confirmado" en una transferencia
  const cambiarConfirmado = async (m, confirmado) => {
    const poner = (valor) =>
      setDatos((d) => ({
        ...d,
        // Un pago repartido (facturas + otros cobros) se confirma completo
        movimientos: d.movimientos.map((x) =>
          x._id === m._id || (m.grupo && x.grupo === m.grupo) ? { ...x, confirmado: valor } : x,
        ),
      }));

    poner(confirmado); // se ve al instante; si el servidor falla, se devuelve

    try {
      setError("");
      const actualizado = await api(`/movimientos/${m._id}/confirmado`, {
        method: "PATCH",
        clave,
        base: "reportes",
        body: { confirmado, autor: usuarioActual()?.nombre || "" },
      });
      const partes = actualizado.partes || [actualizado];
      setDatos((d) => ({
        ...d,
        movimientos: d.movimientos.map((x) => partes.find((p) => p._id === x._id) || x),
      }));
    } catch (err) {
      poner(m.confirmado);
      setError(err.message);
    }
  };

  const cambiar = (campo) => (e) => setFiltro((f) => ({ ...f, [campo]: e.target.value }));

  const total = (datos?.movimientos || []).reduce((s, m) => s + (m.valor || 0), 0);

  return (
    <>
      <div className="rep-filtros">
        <Rango
          desde={filtro.desde || datos?.desde || ""}
          hasta={filtro.hasta || datos?.hasta || ""}
          onCambio={(r) => setFiltro((f) => ({ ...f, ...r }))}
        />
        <select value={filtro.tipo} onChange={cambiar("tipo")}>
          <option value="">Todos los tipos</option>
          {(datos?.tipos || []).map((t) => <option key={t}>{t}</option>)}
        </select>
        <select value={filtro.medio} onChange={cambiar("medio")}>
          <option value="">Todos los medios</option>
          {MEDIOS.map((m) => <option key={m}>{m}</option>)}
        </select>
        <select value={filtro.autor} onChange={cambiar("autor")}>
          <option value="">Todos los usuarios</option>
          {(datos?.autores || []).map((a) => <option key={a}>{a}</option>)}
        </select>
        <input placeholder="Cliente..." value={filtro.q} onChange={cambiar("q")} />
        <label className="rep-check">
          <input
            type="checkbox"
            checked={filtro.confirmado === "no"}
            onChange={(e) => setFiltro((f) => ({ ...f, confirmado: e.target.checked ? "no" : "" }))}
          />
          Solo transferencias sin confirmar
        </label>
        <button
          type="button"
          onClick={() => descargar(`movimientos_${datos.desde}_${datos.hasta}.csv`, aCSV(datos.movimientos), "text/csv")}
          disabled={!datos?.movimientos.length}
        >
          <Download size={15} /> Excel (CSV)
        </button>
      </div>

      {error && <div className="clientes-error">{error}</div>}

      {datos && (
        <>
          <p className="vacio">
            {datos.movimientos.length} movimiento(s){total ? ` · valores: ${pesos(total)}` : ""}
            {datos.limitado && " · se muestran los 2.000 más recientes, reduzca el rango"}
          </p>

          <table className="rep-tabla rep-movimientos">
            <thead>
              <tr><th>Fecha</th><th>Tipo</th><th>Cliente</th><th>Servicio</th><th>Medio</th><th className="num">Valor</th><th>Confirmado</th><th>Motivo / referencia</th><th>Registró</th></tr>
            </thead>
            <tbody>
              {datos.movimientos.map((m) => (
                <Fragment key={m._id}>
                  <tr className="rep-fila-clic" onClick={() => setAbierto(abierto === m._id ? null : m._id)}>
                    <td>{fechaHora(m.fecha)}</td>
                    <td><span className={`rep-tipo rep-tipo-${m.tipo.split(" ")[0].toLowerCase()}`}>{m.tipo}</span></td>
                    <td>{m.clienteNombre}</td>
                    <td title={m.servicioNombre}>{megasDe(m.servicioNombre)}</td>
                    <td>{m.medio}</td>
                    <td className="num">{m.valor ? pesos(m.valor) : ""}</td>
                    <td onClick={(e) => e.stopPropagation()}>
                      {m.medio === "Transferencia" && m.pago && (
                        <label className={`rep-confirmado ${m.confirmado === false ? "no" : ""}`}>
                          <input
                            type="checkbox"
                            checked={m.confirmado !== false}
                            onChange={(e) => cambiarConfirmado(m, e.target.checked)}
                          />
                          {m.confirmado === false ? "No" : "Sí"}
                        </label>
                      )}
                    </td>
                    <td>{[m.motivo, m.referencia && `Ref ${m.referencia}`].filter(Boolean).join(" · ")}</td>
                    <td>{m.autor}</td>
                  </tr>
                  {abierto === m._id && (
                    <tr className="rep-detalle">
                      <td colSpan="9">
                        {m.periodoDesde && <span>Periodo pagado: {fecha(m.periodoDesde)} – {fecha(m.periodoHasta)}</span>}
                        {m.confirmaciones?.map((c, i) => (
                          <span key={i}>
                            {c.confirmado ? "Confirmada" : "Marcada sin confirmar"} por {c.autor} el {fechaHora(c.fecha)}
                          </span>
                        ))}
                        {m.fechaPago && <span>Comprobante: {fechaHora(m.fechaPago)}</span>}
                        {(m.antes || m.despues) && (
                          <span>
                            Factura desde: {fecha(m.antes?.invoicing_from) || "—"} → {fecha(m.despues?.invoicing_from) || "—"} ·
                            Suspendido: {fecha(m.antes?.billing_suspended) || "no"} → {fecha(m.despues?.billing_suspended) || "no"} ·
                            Deuda: {pesos(m.antes?.deuda)} → {pesos(m.despues?.deuda)}
                            {(m.antes?.abono || m.despues?.abono) ? ` · Abono: ${pesos(m.antes?.abono)} → ${pesos(m.despues?.abono)}` : ""}
                          </span>
                        )}
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </>
      )}
    </>
  );
}

/* ------------------------- Caja diaria ------------------------- */

const MESES_LARGOS = [
  "enero", "febrero", "marzo", "abril", "mayo", "junio",
  "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre",
];

// "2026-05-12" -> "12 de mayo 2026"
const diaLargo = (dia) => {
  const [a, m, d] = dia.split("-");
  return `${Number(d)} de ${MESES_LARGOS[Number(m) - 1]} ${a}`;
};

const hoyLocal = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Bogota" });

function CajaReporte({ clave }) {
  const [filtro, setFiltro] = useState({ caja: "", desde: hoyLocal(), hasta: hoyLocal() });
  const [datos, setDatos] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    (async () => {
      try {
        setError("");
        const params = new URLSearchParams(Object.entries(filtro).filter(([, v]) => v));
        const respuesta = await api(`/caja?${params}`, { clave, base: "reportes" });
        setDatos(respuesta);
        // Primera vez: se escoge la primera caja
        if (!filtro.caja && respuesta.cajas[0]) setFiltro((f) => ({ ...f, caja: respuesta.cajas[0]._id }));
      } catch (err) {
        setError(err.message);
      }
    })();
  }, [filtro, clave]);

  if (error) return <div className="clientes-error">{error}</div>;
  if (!datos) return <p className="vacio">Cargando...</p>;

  return (
    <>
      <div className="rep-filtros">
        <label>
          Caja
          <select value={filtro.caja} onChange={(e) => setFiltro({ ...filtro, caja: e.target.value })}>
            {datos.cajas.map((c) => (
              <option key={c._id} value={c._id}>
                {c.nombre}{c.usuarioNombre ? ` (la tiene ${c.usuarioNombre})` : " (abierta)"}
              </option>
            ))}
          </select>
        </label>
        <Rango
          desde={filtro.desde}
          hasta={filtro.hasta}
          onCambio={(r) => setFiltro({ ...filtro, ...r })}
        />
      </div>

      {datos.dias.length === 0 ? (
        <p className="vacio">Sin movimientos de caja en esas fechas.</p>
      ) : (
        datos.dias.map((d) => (
          <section key={d.dia} className="rep-caja-dia">
            <h3>Reporte de caja {diaLargo(d.dia)} · {datos.caja}</h3>
            <p>Base inicial: <b>{pesos(d.baseInicial)}</b></p>
            {d.ingresos.map((i) => (
              <p key={i.autor} className="rep-caja-mas">+ Ingresos {i.autor}: {pesos(i.valor)}</p>
            ))}
            {d.gastos.map((g, n) => (
              <p key={n} className="rep-caja-menos" title={`${g.autor} · ${fechaHora(g.fecha)}`}>
                - {g.concepto}: {pesos(g.valor)}
              </p>
            ))}
            <p className="rep-caja-final">Base final: <b>{pesos(d.baseFinal)}</b></p>
            {d.entregas.length > 0 && (
              <ul className="rep-caja-entregas">
                {d.entregas.map((e, n) => (
                  <li key={n}>
                    {fechaHora(e.fecha)} ·{" "}
                    {e.tipo === "Recibió"
                      ? `${e.a} recibió la caja${e.de ? ` que le entregó ${e.de}` : ""}`
                      : e.tipo === "Entregó"
                        ? `${e.de} se la entregó a ${e.a} (por recibir)`
                        : `${e.de} la dejó abierta`}{" "}
                    con {pesos(e.saldo)}
                  </li>
                ))}
              </ul>
            )}
          </section>
        ))
      )}
    </>
  );
}

/* ------------------------- Contenedor ------------------------- */

const PESTANAS = ["Recaudo", "Por recaudar", "Movimientos", "Caja", "IP sin cliente"];

function Reportes({ clave, onCerrar, onAbrirCliente }) {
  const [pestana, setPestana] = useState("Recaudo");
  const [version, setVersion] = useState(0);

  return (
    <div className="reportes">
      <header className="cores-encabezado">
        <h2>Reportes</h2>
        <div className="rep-acciones">
          <button type="button" className="boton-icono" onClick={() => setVersion((v) => v + 1)} title="Actualizar">
            <RefreshCw size={18} />
          </button>
          {onCerrar && (
            <button type="button" className="boton-icono" onClick={onCerrar} title="Cerrar">
              <X size={20} />
            </button>
          )}
        </div>
      </header>

      <nav className="rep-pestanas">
        {PESTANAS.map((p) => (
          <button key={p} type="button" className={pestana === p ? "activa" : ""} onClick={() => setPestana(p)}>
            {p}
          </button>
        ))}
      </nav>

      <div key={`${pestana}-${version}`}>
        {pestana === "Recaudo" && <Recaudo clave={clave} />}
        {pestana === "Por recaudar" && <Cartera clave={clave} onAbrirCliente={onAbrirCliente} />}
        {pestana === "Movimientos" && <Movimientos clave={clave} />}
        {pestana === "Caja" && <CajaReporte clave={clave} />}
        {pestana === "IP sin cliente" && <IpsSinCliente clave={clave} />}
      </div>
    </div>
  );
}

export default Reportes;
