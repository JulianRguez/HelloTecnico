import { useCallback, useEffect, useState } from "react";
import { Send, SkipForward, RotateCcw } from "lucide-react";
import useAlerta from "../hooks/useAlerta";
import { api, pesos } from "../utils/clientesApi";
import { abrirFacturaWhatsapp } from "../utils/facturaWhatsapp";

/*
  Envío de facturas por WhatsApp, de a un cliente:
  - Siempre los activos que deben. "Suspendidos recientes" (por defecto)
    agrega los suspendidos que deben algo de los dos periodos anteriores;
    "Suspendidos" agrega todos los suspendidos que deben. Si ninguno
    está marcado, solo los activos.
  - "Enviar factura" abre WhatsApp con el mensaje y lo marca enviado.
  - El siguiente se elige al azar, de una zona diferente si hay.
  - "Reiniciar envíos" deja todos pendientes otra vez (pide confirmar).
*/

const FILTROS = [
  { valor: "recientes", texto: "Suspendidos recientes" },
  { valor: "suspendidos", texto: "Suspendidos" },
];

// Al azar, de una zona diferente a la anterior si se puede
const elegir = (lista, zonaAnterior, saltarId = null) => {
  const candidatos = lista.filter((c) => c._id !== saltarId);
  const base = candidatos.length ? candidatos : lista;
  const otraZona = base.filter((c) => c.zona !== zonaAnterior);
  const opciones = otraZona.length ? otraZona : base;
  return opciones.length ? opciones[Math.floor(Math.random() * opciones.length)] : null;
};

function EnvioFacturas() {
  const { alerta, confirmar } = useAlerta();
  const [filtro, setFiltro] = useState("recientes");
  const [lista, setLista] = useState([]);
  const [enviados, setEnviados] = useState(0);
  const [actual, setActual] = useState(null);
  const [mensaje, setMensaje] = useState(null);
  const [error, setError] = useState("");
  const [cargando, setCargando] = useState(true);

  const cargar = useCallback(async (filtroElegido, zonaAnterior = "") => {
    setCargando(true);
    setError("");
    try {
      const datos = await api(`/envio-facturas?filtro=${filtroElegido}`);
      setLista(datos.pendientes);
      setEnviados(datos.enviados);
      setActual(elegir(datos.pendientes, zonaAnterior));
    } catch (err) {
      setError(err.message);
    } finally {
      setCargando(false);
    }
  }, []);

  useEffect(() => {
    cargar(filtro);
  }, [filtro, cargar]);

  // El mensaje del cliente que se muestra (listo para abrir WhatsApp sin esperar)
  useEffect(() => {
    setMensaje(null);
    if (!actual) return;
    let activo = true;
    api(`/${actual._id}/mensaje-factura`)
      .then((m) => activo && setMensaje(m))
      .catch((err) => activo && setMensaje({ error: err.message }));
    return () => {
      activo = false;
    };
  }, [actual]);

  const cambiarFiltro = (valor) => setFiltro((f) => (f === valor ? "ninguno" : valor));

  const enviar = async () => {
    if (!actual || !mensaje?.url) return;
    const fallo = await abrirFacturaWhatsapp(actual._id, mensaje);
    if (fallo) return setError(fallo);

    const resto = lista.filter((c) => c._id !== actual._id);
    setLista(resto);
    setEnviados((n) => n + 1);
    setActual(elegir(resto, actual.zona));
  };

  const saltar = () => setActual(elegir(lista, actual?.zona, actual?._id));

  const reiniciar = async () => {
    const acepta = await confirmar({
      titulo: "Reiniciar envíos",
      texto: "Todos los clientes marcados como enviados quedan pendientes de enviar otra vez. ¿Desea continuar?",
      textoAceptar: "Reiniciar",
    });
    if (!acepta) return;
    try {
      await api("/envio-facturas/reiniciar", { method: "POST" });
      cargar(filtro);
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <div className="envio-facturas">
      <div className="envio-barra">
        <div className="envio-filtros">
          {FILTROS.map((f) => (
            <label key={f.valor} className={filtro === f.valor ? "activo" : ""}>
              <input type="checkbox" checked={filtro === f.valor} onChange={() => cambiarFiltro(f.valor)} />
              {f.texto}
            </label>
          ))}
        </div>
        <span className="envio-contador">
          Pendientes <b>{lista.length}</b> · Enviados <b>{enviados}</b>
        </span>
        <button type="button" className="boton-secundario" onClick={reiniciar}>
          <RotateCcw size={15} /> Reiniciar envíos
        </button>
      </div>

      {error && <p className="clientes-error">{error}</p>}

      {cargando ? (
        <p className="vacio">Cargando…</p>
      ) : !actual ? (
        <p className="vacio">No hay facturas pendientes de enviar con este filtro.</p>
      ) : (
        <section className="envio-tarjeta">
          <header>
            <div>
              <h2>{actual.name}</h2>
              <p className="servicio-ref">
                {actual.zona || "Sin zona"} · {actual.telefono ? `+${actual.telefono}` : "Sin teléfono"}
              </p>
            </div>
            <strong className="debe">{pesos(actual.total)}</strong>
          </header>

          {mensaje?.error ? (
            <p className="clientes-error">{mensaje.error}</p>
          ) : (
            <pre className="envio-mensaje">{mensaje ? mensaje.texto : "Armando el mensaje…"}</pre>
          )}

          <div className="envio-botones">
            <button type="button" className="boton-secundario" onClick={saltar} disabled={lista.length < 2}>
              <SkipForward size={15} /> Saltar
            </button>
            <button type="button" className="boton-primario" onClick={enviar} disabled={!mensaje?.url}>
              <Send size={15} /> Enviar factura
            </button>
          </div>
        </section>
      )}
      {alerta}
    </div>
  );
}

export default EnvioFacturas;
