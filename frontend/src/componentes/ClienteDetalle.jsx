import { useState } from "react";
import { Pencil, Plus, Trash2, Phone, MapPin, ChevronDown, ChevronUp, Printer, Repeat, Send } from "lucide-react";
import { abrirFacturaWhatsapp } from "../utils/facturaWhatsapp";
import { calcularVence, DIAS_POR_ACCION } from "../utils/fecha";
import PagoModal from "./PagoModal";
import DatosRedModal from "./DatosRedModal";
import CederServicioModal from "./CederServicioModal";
import { api, pesos, fecha, fechaHora, usuarioActual } from "../utils/clientesApi";
import { imprimirRecibo } from "../utils/recibo";
import { formatoDocumento } from "../utils/documento";

const ACCIONES = Object.keys(DIAS_POR_ACCION);

const CLASE_ESTADO = {
  Activo: "estado-activo",
  Suspendido: "estado-suspendido",
  Retirado: "estado-retirado",
  "Por instalar": "estado-instalar",
};

/* ---------------- Tarjeta de un servicio ---------------- */
/*
  Todo lo de un servicio en un solo bloque:
  datos en una línea, facturas + otros cobros en la misma tabla,
  agregar cobro, tareas del servicio y equipos / pagos.
*/

// Tareas que no piden que el servicio tenga dirección
const SIN_DIRECCION = ["Viabilidad", "Retiro equipos"];

const TAREA_VACIA = { accion: "", valor: "", direccionNueva: "", direccionServicio: "" };

function Servicio({
  servicio,
  resumen,
  datos,
  tareas,
  cobros,
  operar,
  abrirPago,
  abrirEditar,
  confirmar,
  ejecutar,
  autor,
  conDatos,
  abrirCeder,
  numero,
  total,
}) {
  const clienteId = datos.cliente._id;
  const [verEquipos, setVerEquipos] = useState(false);
  const [modo, setModo] = useState("mesCompleto");
  const [cobro, setCobro] = useState({ concepto: "", valor: "" });
  const [tarea, setTarea] = useState(TAREA_VACIA);

  const suspendido = servicio.estado === "Suspendido" || servicio.estado === "Retirado";
  const mensual = Math.round(
    servicio.service_individual_price * (1 + (servicio.service_tax_rate_1 || 0) / 100),
  );
  const facturas = resumen?.facturas || [];
  const cobrosPendientes = resumen?.otrosCobros || [];
  const totalCobros = resumen?.totalCobros || 0;
  const sinDireccion = !String(servicio.note || "").trim();
  const pideDireccion = sinDireccion && tarea.accion && !SIN_DIRECCION.includes(tarea.accion);

  // Una sola tarea abierta por servicio: mientras exista, no se crea otra
  const abierta = servicio.tareaAbierta;
  const avisoTareaAbierta = abierta
    ? `Ya tiene una tarea pendiente: ${abierta.accion}` +
      (abierta.agrupadaCon ? ` (agrupada con ${abierta.agrupadaCon})` : abierta.tecnico ? ` (${abierta.tecnico})` : "") +
      ". Para crear otra, debe finalizarse o eliminarse"
    : "";

  // Saldo del cobro ligado a una tarea (lo que el técnico debe cobrar)
  const cobroDeTarea = (t) => {
    const c = t.otroCobro && cobros.find((x) => x._id === t.otroCobro);
    return c && !c.pagado ? c.valor - (c.abonado || 0) : 0;
  };

  // Suspender y retirar son lo mismo: se suspende hoy y queda
  // debiendo hasta hoy. Después se registra el pago con "Pagó".
  const suspenderHoy = conDatos(async () => {
    if (
      await confirmar({
        titulo: "Suspender / Retirar hoy",
        texto: `Se suspende ${servicio.service} con fecha de hoy y se factura hasta hoy. Después puede registrar el pago con "Pagó".`,
        textoAceptar: "Suspender",
      })
    ) {
      await operar(servicio, { suspender: true });
    }
  });

  const seActivo = conDatos(async () => {
    const desde =
      modo === "desdeHoy"
        ? "hoy; los días de consumo de la suspensión quedan como deuda"
        : `el ${fecha(datos.inicioCicloActual)} (mes completo, sin cobrar aparte los días de la suspensión)`;

    if (
      await confirmar({
        titulo: "Activar servicio",
        texto: `Se activa ${servicio.service} y factura desde ${desde}. La deuda de periodos anteriores se conserva.`,
        textoAceptar: "Activar",
      })
    ) {
      await operar(servicio, { activar: { modo } });
    }
  });

  const cambiarNoSuspender = conDatos(async () => {
    await operar(servicio, null, { always_active: !servicio.always_active });
  });

  /* ----- Otros cobros del servicio ----- */

  const agregarCobro = (e) => {
    e.preventDefault();
    guardarCobro();
  };

  const guardarCobro = conDatos(async () => {
    const ok = await ejecutar(() =>
      api(`/${clienteId}/otros-cobros`, {
        method: "POST",
        body: { ...cobro, valor: Number(cobro.valor) || 0, servicio: servicio._id, autor },
      }),
    );
    if (ok) setCobro({ concepto: "", valor: "" });
  });

  const eliminarCobro = conDatos(async (c) => {
    if (
      await confirmar({
        titulo: "Eliminar cobro",
        texto: `¿Eliminar ${c.concepto} por ${pesos(c.valor)}?`,
        textoAceptar: "Eliminar",
      })
    ) {
      await ejecutar(() =>
        api(`/${clienteId}/otros-cobros/${c._id}?autor=${encodeURIComponent(autor)}`, { method: "DELETE" }),
      );
    }
  });

  /* ----- Tareas del servicio ----- */

  // La tarea queda en la pantalla de Tareas para asignarla a un técnico
  const agregarTarea = (e) => {
    e.preventDefault();
    if (tarea.accion) guardarTarea();
  };

  const guardarTarea = conDatos(async () => {
    const vence = await calcularVence(tarea.accion);
    const crear = (extra = {}) =>
      api(`/${clienteId}/pendientes`, {
        method: "POST",
        body: {
          accion: tarea.accion,
          valor: Number(tarea.valor) || 0,
          servicio: servicio._id,
          direccionNueva: tarea.accion === "Traslado" ? tarea.direccionNueva : "",
          direccionServicio: pideDireccion ? tarea.direccionServicio : "",
          solicitud: new Date().toISOString(),
          vence: vence.toISOString(),
          autor,
          ...extra,
        },
      });

    const ok = await ejecutar(async () => {
      try {
        return await crear();
      } catch (err) {
        // Revisión con otra pendiente en el mismo sector: preguntar
        if (err.estado !== 409 || !err.datos?.requiereConfirmacion) throw err;

        if (
          await confirmar({
            titulo: "Revisión en el mismo sector",
            texto: err.datos.mensaje,
            textoAceptar: "Agrupar",
          })
        ) {
          return crear({ agrupar: true });
        }

        if (
          await confirmar({
            titulo: "Revisión independiente",
            texto: "¿Crear esta revisión de forma independiente, sin agruparla?",
            textoAceptar: "Crear independiente",
          })
        ) {
          return crear({ crearIndependiente: true });
        }

        return null;
      }
    });
    if (ok) setTarea(TAREA_VACIA);
  });

  const eliminarTarea = conDatos(async (t) => {
    if (
      await confirmar({
        titulo: "Eliminar tarea",
        texto: cobroDeTarea(t)
          ? `¿Eliminar la tarea ${t.accion}? También se quita su cobro de ${pesos(cobroDeTarea(t))}.`
          : `¿Eliminar la tarea ${t.accion}?`,
        textoAceptar: "Eliminar",
      })
    ) {
      await ejecutar(() =>
        api(`/${clienteId}/pendientes/${t._id}?autor=${encodeURIComponent(autor)}`, { method: "DELETE" }),
      );
    }
  });

  /* ----- Pagos del servicio y de sus cobros (para ver y reimprimir) ----- */

  const pagos = [
    ...servicio.payments.map((p) => ({ ...p, periodo: `${fecha(p.periodoDesde)} – ${fecha(p.periodoHasta)}` })),
    ...cobros.flatMap((c) => c.payments.map((p) => ({ ...p, periodo: c.concepto }))),
  ].sort((x, y) => new Date(y.fecha) - new Date(x.fecha));

  const reimprimir = async (p) => {
    try {
      imprimirRecibo(await api(`/${clienteId}/recibo/${p._id}`));
    } catch (err) {
      await confirmar({ titulo: "No se pudo imprimir", texto: err.message, textoAceptar: "Aceptar" });
    }
  };

  const puedePagar = servicio.estado === "Activo" || suspendido || totalCobros > 0;

  return (
    <article className={`servicio-card borde-${CLASE_ESTADO[servicio.estado] || "estado-retirado"}`}>
      <header className="servicio-encabezado">
        {total > 1 && (
          <span className="servicio-numero">
            Servicio {numero} de {total}
          </span>
        )}
        <h3>
          {servicio.service}
          <span className="servicio-precio">{pesos(mensual)}</span>
          {servicio.service_tax_rate_1 > 0 && (
            <small className="servicio-impuesto">
              {pesos(servicio.service_individual_price)} + {servicio.service_tax_name || "imp."} {servicio.service_tax_rate_1}%
            </small>
          )}
        </h3>
      </header>

      {/* Datos del servicio en una línea (salta solo si no cabe) */}
      <div className="servicio-datos">
        <span className={`estado ${CLASE_ESTADO[servicio.estado]}`}>
          {servicio.estado}
          {servicio.billing_suspended && ` desde ${fecha(servicio.billing_suspended)}`}
        </span>
        <span className="servicio-ubicacion">
          <MapPin size={14} />
          {[servicio.note, servicio.city, servicio.country].filter(Boolean).join(", ") || "Sin dirección"}
          {servicio.zona && <> · Zona {servicio.zona}</>}
        </span>
        <span>IP: <b>{servicio.ip || "—"}</b></span>
        <span>Core: <b>{servicio.core || "—"}</b></span>
        <span>Factura desde: <b>{fecha(servicio.service_invoicing_from) || "—"}</b></span>
        <span>Activo desde: <b>{fecha(servicio.service_active_from)}</b></span>
        <label className="no-suspender">
          <input type="checkbox" checked={servicio.always_active} onChange={cambiarNoSuspender} />
          No suspender
        </label>
      </div>

      {/* Facturas pendientes y, debajo, los otros cobros del servicio */}
      {facturas.length + cobrosPendientes.length > 0 ? (
        <table className="tabla-facturas">
          <thead>
            <tr>
              <th>Periodo</th>
              <th>Días</th>
              <th>Total</th>
              <th>Abonado</th>
              <th>Saldo</th>
              <th className="col-icono"></th>
            </tr>
          </thead>
          <tbody>
            {facturas.map((f) => (
              <tr key={`${f.desde}-${f.hasta}`} className={f.fraccion ? "fila-fraccion" : ""}>
                <td>
                  {fecha(f.desde)} – {fecha(f.hasta)}
                  {f.fraccion && <small> (Días de consumo si se va a retirar)</small>}
                </td>
                <td>{f.dias ?? "Mes"}</td>
                <td>{pesos(f.total)}</td>
                <td>{f.abonado ? pesos(f.abonado) : ""}</td>
                <td><b>{pesos(f.saldo)}</b></td>
                <td></td>
              </tr>
            ))}
            {cobrosPendientes.map((c) => (
              <tr key={c._id} className="fila-cobro">
                <td>{fecha(c.fecha)} ({c.concepto})</td>
                <td></td>
                <td>{pesos(c.valor)}</td>
                <td>{c.abonado ? pesos(c.abonado) : ""}</td>
                <td><b>{pesos(c.saldo)}</b></td>
                <td className="col-icono">
                  {!c.abonado && (
                    <button type="button" className="boton-icono" onClick={() => eliminarCobro(c)} title="Eliminar cobro">
                      <Trash2 size={14} />
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan="4">Total del servicio</td>
              <td><b>{pesos(resumen.total)}</b></td>
              <td></td>
            </tr>
          </tfoot>
        </table>
      ) : (
        servicio.estado !== "Por instalar" && <p className="al-dia">Al día</p>
      )}

      {/* Botones según el estado */}
      <div className="servicio-botones">
        {servicio.estado === "Por instalar" && (
          <button type="button" className="boton-primario" onClick={conDatos(() => operar(servicio, { instalar: true }))}>
            Instalado hoy
          </button>
        )}

        {puedePagar && (
          <button type="button" className="boton-primario" onClick={() => abrirPago(servicio, resumen)}>
            Pagó
          </button>
        )}

        {servicio.estado === "Activo" && (
          <button type="button" className="boton-peligro" onClick={suspenderHoy}>
            Suspender / Retirar hoy
          </button>
        )}

        {suspendido && <button type="button" onClick={seActivo}>Se activó</button>}

        <button type="button" className="boton-icono-texto" onClick={conDatos(() => abrirEditar(servicio))}>
          <Pencil size={15} /> Editar Plan
        </button>

        <button type="button" className="boton-icono-texto" onClick={conDatos(() => abrirCeder(servicio))}>
          <Repeat size={15} /> Ceder servicio
        </button>
      </div>

      {suspendido && (
        <div className="opciones-activar">
          <label>
            <input type="radio" checked={modo === "mesCompleto"} onChange={() => setModo("mesCompleto")} />
            Facturar mes completo (continúa desde {fecha(datos.inicioCicloActual)})
          </label>
          <label>
            <input type="radio" checked={modo === "desdeHoy"} onChange={() => setModo("desdeHoy")} />
            Facturar desde hoy ({fecha(datos.hoy)})
          </label>
        </div>
      )}

      {/* Agregar otro cobro a este servicio */}
      <form className="form-linea" onSubmit={agregarCobro}>
        <input
          placeholder="Concepto (ej: Traslado)"
          value={cobro.concepto}
          onChange={(e) => setCobro({ ...cobro, concepto: e.target.value })}
          maxLength={18}
          required
        />
        <input
          type="number"
          min="1"
          placeholder="Valor"
          value={cobro.valor}
          onChange={(e) => setCobro({ ...cobro, valor: e.target.value })}
          required
        />
        <button type="submit">Agregar cobro</button>
      </form>

      {/* Tareas pendientes del servicio */}
      <div className="servicio-tareas">
        <h4>Tareas pendientes</h4>

        {tareas.length > 0 ? (
          <ul className="lista-cobros">
            {tareas.map((t) => (
              <li key={t._id}>
                <b>{t.accion}</b>
                {t.direccionNueva && <span className="servicio-ref">A: {t.direccionNueva}</span>}
                <span>Vence {fechaHora(t.vence).split(",")[0]}</span>
                <span>{t.estado}</span>
                <span className="servicio-ref">
                  {t.tecnico?.nombre ? `Técnico: ${t.tecnico.nombre}${t.ordenTecnico ? ` (#${t.ordenTecnico})` : ""}` : "Sin asignar"}
                </span>
                {cobroDeTarea(t) > 0 && <b className="debe">Cobrar {pesos(cobroDeTarea(t))}</b>}
                <button type="button" className="boton-icono" onClick={() => eliminarTarea(t)} title="Eliminar">
                  <Trash2 size={15} />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="vacio">Sin tareas pendientes</p>
        )}

        {abierta && <p className="pago-info tarea-bloqueada">{avisoTareaAbierta}</p>}
        <form className="form-linea" onSubmit={agregarTarea}>
          <select
            value={abierta ? "" : tarea.accion}
            onChange={(e) => setTarea({ ...tarea, accion: e.target.value })}
            required
            className="tarea-accion"
            disabled={Boolean(abierta)}
          >
            <option value="">Nueva tarea...</option>
            {ACCIONES.map((a) => (
              <option key={a} value={a}>{a}</option>
            ))}
          </select>
          {tarea.accion === "Traslado" && (
            <input
              placeholder="Nueva dirección (obligatoria)"
              value={tarea.direccionNueva}
              onChange={(e) => setTarea({ ...tarea, direccionNueva: e.target.value })}
              minLength={12}
              maxLength={32}
              required
              title="A dónde se pasa el servicio. Cuando la tarea quede Realizado, reemplaza la dirección del servicio."
            />
          )}
          {pideDireccion && (
            <input
              placeholder={
                tarea.accion === "Traslado" ? "Dirección actual (obligatoria)" : "Dirección del servicio (obligatoria)"
              }
              value={tarea.direccionServicio}
              onChange={(e) => setTarea({ ...tarea, direccionServicio: e.target.value })}
              minLength={12}
              maxLength={32}
              required
              title="El servicio no tiene dirección. Mínimo 12 caracteres."
            />
          )}
          <input
            type="number"
            min="0"
            step="1"
            placeholder="Valor (opcional)"
            title="Lo que se cobra por esta tarea. Queda en los cobros del servicio y el técnico lo ve en la tarea."
            value={tarea.valor}
            onChange={(e) => setTarea({ ...tarea, valor: e.target.value })}
            className="tarea-valor"
          />
          <button type="submit" disabled={Boolean(abierta)}>Crear tarea</button>
        </form>
      </div>

      {/* Equipos y pagos */}
      <button type="button" className="ver-mas" onClick={() => setVerEquipos((v) => !v)}>
        {verEquipos ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
        Equipos y pagos
      </button>

      {verEquipos && (
        <div className="servicio-extra">
          <div className="equipos">
            <div>
              <h4>Router</h4>
              <p>Marca: {servicio.router || "—"}</p>
              <p>IP: {servicio.ip || "—"}{servicio.puerto != null && `:${servicio.puerto}`}</p>
              <p>MAC: {servicio.mac || "—"}</p>
              <p>Contraseña: {servicio.contrasena || "—"}</p>
            </div>
            <div>
              <h4>Antena {servicio.antena ? "" : "(no tiene)"}</h4>
              {servicio.antena && (
                <>
                  <p>Ref: {servicio.antena_ref || "—"}</p>
                  <p>IP: {servicio.antena_ip}{servicio.antena_puerto != null && `:${servicio.antena_puerto}`}</p>
                  <p>MAC: {servicio.antena_mac || "—"}</p>
                  <p>Contraseña: {servicio.antena_contrasena || "—"}</p>
                </>
              )}
            </div>
            <div>
              <h4>Red</h4>
              <p>Nodo/NAP: {servicio.nodo_nap || "—"}</p>
              <p>Zona: {servicio.zona || "—"}</p>
              <p>Conexión: {servicio.tipo_de_conexion || "—"}</p>
              <p>Factura electrónica: {servicio.factura_electronica ? "Sí" : "No"}</p>
            </div>
          </div>

          <h4>Pagos</h4>
          {pagos.length === 0 ? (
            <p className="vacio">Sin pagos registrados</p>
          ) : (
            <ul className="lista-pagos">
              {pagos.map((p) => (
                <li key={p._id}>
                  <span>{fechaHora(p.fecha)}</span>
                  <b>{pesos(p.valor)}</b>
                  <span>
                    {p.tipo}{p.referencia && ` · Ref ${p.referencia}`}{p.tipoServicio && ` · ${p.tipoServicio}`}{p.nota && ` · ${p.nota}`}
                    {p.confirmado === false && <b className="sin-confirmar"> · Sin confirmar</b>}
                  </span>
                  <span>{p.periodo}</span>
                  <span className="autor">{p.autor}</span>
                  <span>
                    {p.recibo && (
                      <button
                        type="button"
                        className="boton-icono"
                        title={`Reimprimir recibo #${p.recibo}`}
                        onClick={() => reimprimir(p)}
                      >
                        <Printer size={15} />
                      </button>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </article>
  );
}

/* ------------------- Detalle del cliente ------------------- */

function ClienteDetalle({ datos, onActualizar, onAbrirCliente, abrirFormulario, confirmar, avisar }) {
  const usuario = usuarioActual();
  const autor = usuario?.nombre || "";
  const { cliente, resumen } = datos;

  const [pago, setPago] = useState(null); // { servicio, titulo, deuda, deudaCobros, nombresCobros, permiteAdelanto }
  const [trabajando, setTrabajando] = useState(false);
  const [pedirDatos, setPedirDatos] = useState(null); // { servicio, onGuardado }
  const [ceder, setCeder] = useState(null); // servicio a ceder

  /*
    Antes de cualquier acción sobre el cliente (excepto Pagó): si a un
    servicio activo o suspendido le falta algún dato del router (o de la
    antena si es ANTENA), se piden en un modal obligatorio (no se puede
    cerrar ni cancelar). Al guardarlos todos, la acción continúa.
  */
  const faltantes = (cli) =>
    cli.services.filter((s) => s.faltanDatos?.length > 0 && !["Por instalar", "Retirado"].includes(s.estado));

  const exigirDatos = () =>
    new Promise((resolver) => {
      const siguiente = (cli) => {
        const [servicio] = faltantes(cli);

        if (!servicio) {
          setPedirDatos(null);
          resolver(true);
          return;
        }

        setPedirDatos({
          servicio,
          onGuardado: (respuesta) => {
            onActualizar(respuesta);
            siguiente(respuesta.cliente);
          },
        });
      };

      siguiente(cliente);
    });

  const conDatos =
    (accion) =>
    async (...args) => {
      if (await exigirDatos()) return accion(...args);
      return undefined;
    };

  const ejecutar = async (accion) => {
    try {
      setTrabajando(true);
      const respuesta = await accion();
      onActualizar(respuesta);
      return respuesta;
    } catch (err) {
      await avisar({ titulo: "No se pudo completar", texto: err.message });
      return null;
    } finally {
      setTrabajando(false);
    }
  };

  // operacion: { instalar | suspender | retirar | activar | pago }
  // edicion: campos del servicio (ej: always_active)
  const operar = (servicio, operacion, edicion) =>
    ejecutar(() =>
      edicion
        ? api(`/${cliente._id}/servicios/${servicio._id}`, { method: "PUT", body: { ...edicion, autor } })
        : api(`/${cliente._id}/servicios/${servicio._id}/operacion`, {
            method: "POST",
            body: { ...operacion, autor },
          }),
    );

  const resumenDe = (servicioId) => resumen.servicios.find((s) => s._id === servicioId);

  // Un solo "Pagó" por servicio: facturas y otros cobros
  const abrirPago = (servicio, res) =>
    setPago({
      servicio,
      titulo: `Pagó · ${servicio.service}`,
      deuda: res?.total || 0,
      deudaCobros: res?.totalCobros || 0,
      nombresCobros: [...new Set((res?.otrosCobros || []).map((c) => c.concepto))].join(", "),
      permiteAdelanto: servicio.estado === "Activo",
    });

  const confirmarPago = async (datosPago) => {
    const respuesta = await api(`/${cliente._id}/servicios/${pago.servicio._id}/operacion`, {
      method: "POST",
      body: { pago: datosPago, autor },
    });

    onActualizar(respuesta);
    setPago(null);

    // Pago en efectivo: se imprime la tirilla
    if (respuesta.recibo) imprimirRecibo(respuesta.recibo);
  };

  // Tareas y cobros de cada servicio (los antiguos sin servicio van al primero)
  const primerServicio = cliente.services[0]?._id;
  const deServicio = (id, servicioId) => (id || primerServicio) === servicioId;

  return (
    <div className={`cliente-detalle ${trabajando ? "trabajando" : ""}`}>
      {/* Encabezado */}
      <header className="detalle-encabezado">
        <div>
          <h2>{cliente.name}</h2>
          <p>
            {cliente.documento ? (
              <span className="detalle-documento">NUIP/NIT {formatoDocumento(cliente.documento)}</span>
            ) : (
              <span className="detalle-documento falta">Sin NUIP/NIT</span>
            )}
            {cliente.phones.length > 0 && (
              <span><Phone size={14} /> {cliente.phones.join(" · ")}</span>
            )}
          </p>
        </div>

        <div className="detalle-total">
          <small>Debe en total</small>
          <strong className={resumen.total > 0 ? "debe" : ""}>{pesos(resumen.total)}</strong>
          <div className="detalle-acciones">
            <button type="button" onClick={conDatos(() => abrirFormulario("general"))}>
              <Pencil size={15} /> Datos
            </button>
            <button type="button" onClick={conDatos(() => abrirFormulario("servicio"))}>
              <Plus size={15} /> Servicio
            </button>
            {/* Todo lo que debe (todos los servicios y otros cobros) por WhatsApp */}
            <button
              type="button"
              disabled={!(resumen.total > 0 || cliente.services.some((s) => s.fraccion > 0))}
              onClick={async () => {
                const error = await abrirFacturaWhatsapp(cliente._id);
                if (error) avisar({ titulo: "Enviar factura", texto: error });
              }}
            >
              <Send size={15} /> Enviar factura
            </button>
          </div>
        </div>
      </header>

      {/* Servicios (cada uno con sus cobros y sus tareas) */}
      {cliente.services.map((s, i) => (
        <Servicio
          key={s._id}
          numero={i + 1}
          total={cliente.services.length}
          servicio={s}
          resumen={resumenDe(s._id)}
          datos={datos}
          tareas={(datos.tareas || []).filter((t) => deServicio(t.servicioId, s._id))}
          cobros={cliente.other_charges.filter((c) => deServicio(c.servicio, s._id))}
          operar={operar}
          ejecutar={ejecutar}
          autor={autor}
          conDatos={conDatos}
          abrirCeder={setCeder}
          confirmar={confirmar}
          abrirEditar={(servicio) => abrirFormulario("servicio", servicio)}
          abrirPago={abrirPago}
        />
      ))}

      {/* Procesos: ocupa el espacio que queda y tiene su propio scroll */}
      <section className="detalle-seccion seccion-procesos">
        <h3>Procesos</h3>

        <ul className="lista-procesos">
          {[...cliente.processes].reverse().map((p, i) => (
            <li key={i}>{p}</li>
          ))}
        </ul>
      </section>

      {ceder && (
        <CederServicioModal
          cliente={cliente}
          servicio={ceder}
          autor={autor}
          confirmar={confirmar}
          onCerrar={() => setCeder(null)}
          onHecho={async (respuesta) => {
            const cedido = ceder.service;
            setCeder(null);
            onActualizar(respuesta);
            await avisar({
              titulo: "Traspaso realizado",
              texto: `El servicio ${cedido} ya pertenece al nuevo titular. Se abre su ficha.`,
            });
            // El nuevo titular entra a la lista y queda abierto
            if (respuesta.destinoId && onAbrirCliente) onAbrirCliente(respuesta.destinoId);
          }}
        />
      )}

      {pedirDatos && (
        <DatosRedModal
          key={pedirDatos.servicio._id}
          cliente={cliente}
          servicio={pedirDatos.servicio}
          autor={autor}
          onGuardado={pedirDatos.onGuardado}
        />
      )}

      {pago && (
        <div className="cl-modal">
          <div className="cl-modal-contenido cl-modal-pequeno">
            <PagoModal
              titulo={pago.titulo}
              deuda={pago.deuda}
              deudaCobros={pago.deudaCobros}
              nombresCobros={pago.nombresCobros}
              permiteAdelanto={pago.permiteAdelanto}
              onConfirmar={confirmarPago}
              onCerrar={() => setPago(null)}
            />
          </div>
        </div>
      )}
    </div>
  );
}

export default ClienteDetalle;
