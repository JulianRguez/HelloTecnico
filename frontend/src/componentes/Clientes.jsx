import { useEffect, useRef, useState } from "react";
import { useNavigate, Navigate, useLocation } from "react-router-dom";
import { Search, UserPlus } from "lucide-react";
import useAlerta from "../hooks/useAlerta";
import ClienteFormulario from "./ClienteFormulario";
import ClienteDetalle from "./ClienteDetalle";
import MenuSoporte from "./MenuSoporte";
import { api, pesos, usuarioActual } from "../utils/clientesApi";
import "./Clientes.css";

const CLASE_ESTADO = {
  Activo: "estado-activo",
  Suspendido: "estado-suspendido",
  Retirado: "estado-retirado",
  "Por instalar": "estado-instalar",
};

// "40 MEGAS RESIDENCIAL URBANO - ILIMITADO" -> "40 MEGAS"
const megasDe = (plan) => String(plan || "").match(/^\d+\s*MEGAS/)?.[0] || plan;

// Filas que se muestran en la lista (con más, se pide afinar la búsqueda)
const MAX_LISTA = 30;

function Clientes() {
  const usuario = usuarioActual();
  const navigate = useNavigate();
  const { alerta, confirmar, avisar } = useAlerta();

  const [busqueda, setBusqueda] = useState("");
  const [resultados, setResultados] = useState([]);
  const [buscando, setBuscando] = useState(false);
  const [datos, setDatos] = useState(null); // cliente seleccionado + resumen
  const [formulario, setFormulario] = useState(null); // { modo, servicio }
  const [red, setRed] = useState(null); // catálogo Municipio → Core → Nodo → Zona

  const temporizador = useRef(null);

  // Desde Reportes ("Por recaudar") se puede abrir un cliente
  const location = useLocation();
  const abrirDesdeReporte = location.state?.abrir;

  const buscar = async (texto) => {
    try {
      setBuscando(true);
      setResultados(await api(`?q=${encodeURIComponent(texto)}`));
    } catch (err) {
      console.error(err);
    } finally {
      setBuscando(false);
    }
  };

  const cargarRed = async () => {
    try {
      setRed(await api("/red"));
    } catch {
      setRed(null);
    }
  };

  useEffect(() => {
    buscar("");
    cargarRed();
  }, []);

  // Cliente abierto desde Reportes → Por recaudar
  useEffect(() => {
    if (!abrirDesdeReporte) return;
    api(`/${abrirDesdeReporte}`).then(setDatos).catch(() => {});
    navigate(".", { replace: true, state: null });
  }, [abrirDesdeReporte]);

  // Busca 300 ms después de dejar de escribir (desde 3 letras, o vacío)
  useEffect(() => {
    clearTimeout(temporizador.current);

    const texto = busqueda.trim();
    if (texto.length > 0 && texto.length < 3) return;

    temporizador.current = setTimeout(() => buscar(texto), 300);
    return () => clearTimeout(temporizador.current);
  }, [busqueda]);

  if (usuario?.perfil === "Tecnico") return <Navigate to="/tecnico" replace />;
  if (!usuario || usuario.perfil !== "Soporte") {
    return <Navigate to="/" replace />;
  }

  // Abre un cliente y lo pone (o actualiza) en la lista
  const abrirCliente = async (id) => {
    try {
      actualizar(await api(`/${id}`));
    } catch (err) {
      await avisar({ titulo: "No se pudo abrir el cliente", texto: err.message });
    }
  };

  // Después de cualquier cambio: actualiza el detalle y la fila de la lista
  const actualizar = (respuesta) => {
    setDatos(respuesta);

    const c = respuesta.cliente;
    const fila = {
      _id: c._id,
      name: c.name,
      phones: c.phones,
      pendientes: respuesta.tareas?.length || 0,
      deuda: respuesta.resumen.total,
      services: c.services.map((s) => ({
        _id: s._id,
        service: s.service,
        ip: s.ip,
        core: s.core,
        estado: s.estado,
      })),
    };

    setResultados((actuales) =>
      actuales.some((r) => r._id === c._id)
        ? actuales.map((r) => (r._id === c._id ? fila : r))
        : [fila, ...actuales],
    );
  };

  const guardado = (respuesta) => {
    setFormulario(null);
    actualizar(respuesta);
  };

  return (
    <main className={`clientes clientes-pantalla ${datos ? "con-detalle" : ""}`}>
      <MenuSoporte titulo="Clientes" />

      <div className="clientes-cuerpo">
        {/* Lista y buscador */}
        <aside className="clientes-lista">
          <button type="button" className="boton-primario nuevo-cliente" onClick={() => setFormulario({ modo: "nuevo" })}>
            <UserPlus size={16} /> Nuevo cliente
          </button>

          <div className="clientes-buscador">
            <Search size={16} />
            <input
              type="text"
              value={busqueda}
              onChange={(e) => setBusqueda(e.target.value)}
              placeholder="Nombre, teléfono, IP o NUIP..."
              autoFocus
            />
          </div>

          <small className="clientes-ayuda">
            {buscando
              ? "Buscando..."
              : busqueda.trim()
                ? resultados.length > MAX_LISTA
                  ? `Más de ${MAX_LISTA} resultados`
                  : `${resultados.length} resultado(s)`
                : "Modificados recientemente"}
          </small>

          <ul>
            {resultados.slice(0, MAX_LISTA).map((r) => (
              <li key={r._id}>
                <button
                  type="button"
                  className={`cliente-fila ${datos?.cliente._id === r._id ? "seleccionado" : ""}`}
                  onClick={() => abrirCliente(r._id)}
                >
                  <span className="cliente-fila-nombre">
                    {r.name}
                    {r.deuda > 0 && <b className="debe">{pesos(r.deuda)}</b>}
                  </span>

                  <span className="cliente-fila-servicios">
                    {r.services.map((s, i) => (
                      <span key={s._id} className={`estado ${CLASE_ESTADO[s.estado]}`} title={s.service}>
                        {i + 1} SERVICIO {megasDe(s.service)}
                        {s.ip && ` · ${s.ip}`}
                      </span>
                    ))}
                    {r.pendientes > 0 && <span className="estado estado-tarea">{r.pendientes} tarea(s)</span>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {resultados.length > MAX_LISTA && <p className="clientes-afinar">Escriba más para afinar la búsqueda</p>}
        </aside>

        {/* Detalle */}
        <section className="clientes-detalle-contenedor">
          {datos && (
            <button type="button" className="volver-lista" onClick={() => setDatos(null)}>
              ← Clientes
            </button>
          )}
          {datos ? (
            <ClienteDetalle
              key={datos.cliente._id}
              datos={datos}
              onActualizar={actualizar}
              onAbrirCliente={abrirCliente}
              abrirFormulario={(modo, servicio) => setFormulario({ modo, servicio })}
              confirmar={confirmar}
              avisar={avisar}
            />
          ) : (
            <div className="clientes-vacio">Busque y seleccione un cliente, o cree uno nuevo.</div>
          )}
        </section>
      </div>

      {formulario && (
        <div className="cl-modal">
          <div className="cl-modal-contenido">
            <ClienteFormulario
              modo={formulario.modo}
              cliente={formulario.modo === "nuevo" ? null : datos?.cliente}
              servicio={formulario.servicio}
              red={red}
              onGuardado={guardado}
              onCerrar={() => setFormulario(null)}
              confirmar={confirmar}
            />
          </div>
        </div>
      )}

      {alerta}
    </main>
  );
}

export default Clientes;
