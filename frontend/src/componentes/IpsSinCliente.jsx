import { useCallback, useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { api, fechaHora } from "../utils/clientesApi";

/*
  IP SIN CLIENTE (Reportes, clave de administrador)
  IP habilitadas en el ARP de un Core que no son de ningún servicio
  (IP del router ni de la antena), o que son de un servicio retirado.
  - En rojo: sin cliente o de un retirado.
  - En gris: marcadas "Es del sistema" (equipos de la red).
  - "Suspender" le pide al puente deshabilitar la IP en el ARP.
  - "Leer ARP ahora" le pide al puente una lectura nueva del Core.
  Se muestra un Core a la vez.
*/
function IpsSinCliente({ clave }) {
  const [estado, setEstado] = useState(null);
  const [core, setCore] = useState("");
  const [datos, setDatos] = useState(null);
  const [error, setError] = useState("");

  const pedir = useCallback((ruta, opciones = {}) => api(ruta, { clave, base: "puente", ...opciones }), [clave]);

  useEffect(() => {
    pedir("/estado")
      .then((e) => {
        setEstado(e);
        setCore((actual) => actual || e.cores.find((c) => c.fecha)?.core || e.cores[0]?.core || "");
      })
      .catch((err) => setError(err.message));
  }, [pedir]);

  const cargar = useCallback(() => {
    if (!core) return;
    pedir(`/ips-sin-cliente?core=${encodeURIComponent(core)}`)
      .then(setDatos)
      .catch((err) => setError(err.message));
  }, [core, pedir]);

  useEffect(() => {
    setDatos(null);
    cargar();
  }, [cargar]);

  // Mientras el puente trabaja (lectura o suspensiones pendientes), se refresca solo
  const esperando = datos && (datos.lecturaPendiente || datos.filas.some((f) => f.suspensionPendiente));
  useEffect(() => {
    if (!esperando) return undefined;
    const t = setInterval(cargar, 5000);
    return () => clearInterval(t);
  }, [esperando, cargar]);

  const orden = async (cuerpo) => {
    try {
      await pedir("/ordenes", { method: "POST", body: { core, ...cuerpo } });
      cargar();
    } catch (err) {
      setError(err.message);
    }
  };

  const marcarSistema = async (fila, marcar) => {
    try {
      if (marcar) {
        const nota = window.prompt(`¿Qué equipo es ${fila.ip}? (opcional, ej: Antena sectorial)`, fila.comentario || "");
        if (nota === null) return;
        await pedir("/ips-sistema", { method: "POST", body: { core, ip: fila.ip, nota } });
      } else {
        await pedir(`/ips-sistema?core=${encodeURIComponent(core)}&ip=${encodeURIComponent(fila.ip)}`, { method: "DELETE" });
      }
      cargar();
    } catch (err) {
      setError(err.message);
    }
  };

  const suspender = (fila) => {
    const quien = fila.retirado ? ` (retirado: ${fila.retirado.cliente})` : "";
    if (!window.confirm(`¿Suspender ${fila.ip}${quien} en ${core}? Se deshabilita su entrada en el ARP.`)) return;
    orden({ tipo: "suspender_ip", ip: fila.ip });
  };

  if (error) return <div className="clientes-error">{error}</div>;
  if (!estado) return <p className="vacio">Cargando...</p>;

  const rojas = datos ? datos.filas.filter((f) => !f.sistema).length : 0;

  return (
    <div className="ips-sin-cliente">
      <div className="ips-barra">
        <label>
          Core{" "}
          <select value={core} onChange={(e) => setCore(e.target.value)}>
            {estado.cores.map((c) => (
              <option key={c.core} value={c.core}>
                {c.core}
                {c.fecha ? "" : " (sin lectura)"}
              </option>
            ))}
          </select>
        </label>

        <span className={`ips-puente ${estado.puenteEnLinea ? "en-linea" : ""}`}>
          Puente {estado.puenteEnLinea ? "en línea" : "sin conexión"}
        </span>

        <button
          type="button"
          className="boton-secundario"
          onClick={() => orden({ tipo: "leer_arp" })}
          disabled={!core || datos?.lecturaPendiente}
          title="Le pide al puente leer otra vez el ARP de este Core"
        >
          <RefreshCw size={15} /> {datos?.lecturaPendiente ? "Leyendo ARP..." : "Leer ARP ahora"}
        </button>
      </div>

      {!datos ? (
        <p className="vacio">Cargando...</p>
      ) : !datos.fecha ? (
        <p className="vacio">Todavía no hay lectura del ARP de {core}. Use "Leer ARP ahora" con el puente encendido.</p>
      ) : (
        <>
          <p className="ips-resumen">
            Lectura del {fechaHora(datos.fecha)} · {datos.totalArp} entradas en el ARP ·{" "}
            <b className={rojas ? "ips-rojo" : ""}>{rojas} sin cliente</b>
            {datos.filas.length - rojas > 0 && ` · ${datos.filas.length - rojas} del sistema`}
          </p>

          {datos.filas.length === 0 ? (
            <p className="vacio">Todas las IP habilitadas de {core} son de clientes con servicio.</p>
          ) : (
            <table className="rep-tabla ips-tabla">
              <thead>
                <tr>
                  <th>IP</th>
                  <th>MAC</th>
                  <th>Interfaz</th>
                  <th>Comentario en el ARP</th>
                  <th>Qué es</th>
                  <th>Es del sistema</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {datos.filas.map((f) => (
                  <tr key={f.ip} className={f.sistema ? "ip-sistema" : "ip-roja"}>
                    <td>{f.ip}</td>
                    <td>{f.mac}</td>
                    <td>{f.interfaz}</td>
                    <td>{f.comentario}</td>
                    <td>
                      {f.sistema
                        ? f.sistema.nota || "Del sistema"
                        : f.retirado
                          ? `Retirado: ${f.retirado.cliente}`
                          : "Sin cliente"}
                    </td>
                    <td>
                      <input
                        type="checkbox"
                        checked={Boolean(f.sistema)}
                        onChange={(e) => marcarSistema(f, e.target.checked)}
                        title={f.sistema ? `Marcada por ${f.sistema.autor}` : "Marcar como equipo del sistema"}
                      />
                    </td>
                    <td>
                      {f.suspensionPendiente ? (
                        <span className="ips-pendiente">Suspendiendo...</span>
                      ) : (
                        <button type="button" className="boton-secundario ips-suspender" onClick={() => suspender(f)}>
                          Suspender
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
    </div>
  );
}

export default IpsSinCliente;
